import { getTableHeight, snapToGrid, TABLE_WIDTH } from './geometry';

export interface LayoutTableInput {
  id: string;
  name: string;
}

export interface LayoutColumnInput {
  tableId: string;
}

export interface LayoutRelationInput {
  sourceTableId: string;
  targetTableId: string;
}

const LAYER_X_GAP = 132;
const LAYER_Y_GAP = 48;
const ORIGIN_X = 72;
const ORIGIN_Y = 72;

/**
 * Deterministic layered auto-layout using Kahn topological layering
 * (referenced parent tables placed left-to-right) with barycenter ordering
 * to minimize foreign-key edge crossings, snapped to the 24px drafting grid.
 */
export function computeAutoLayout(
  tables: ReadonlyArray<LayoutTableInput>,
  columns: ReadonlyArray<LayoutColumnInput>,
  relations: ReadonlyArray<LayoutRelationInput>
): Record<string, { x: number; y: number }> {
  const result: Record<string, { x: number; y: number }> = {};
  if (tables.length === 0) return result;

  const sortedTables = [...tables].sort((a, b) => a.name.localeCompare(b.name));
  const tableIds = new Set(sortedTables.map((t) => t.id));

  const colCountByTable = new Map<string, number>();
  for (const col of columns) {
    colCountByTable.set(col.tableId, (colCountByTable.get(col.tableId) ?? 0) + 1);
  }

  // Edge direction for visual layering: referenced parent -> referencing child
  const parents = new Map<string, Set<string>>();
  const children = new Map<string, Set<string>>();
  const inDegree = new Map<string, number>();

  for (const t of sortedTables) {
    parents.set(t.id, new Set());
    children.set(t.id, new Set());
    inDegree.set(t.id, 0);
  }

  for (const rel of relations) {
    if (
      rel.sourceTableId === rel.targetTableId ||
      !tableIds.has(rel.sourceTableId) ||
      !tableIds.has(rel.targetTableId)
    ) {
      continue;
    }
    const parentId = rel.targetTableId;
    const childId = rel.sourceTableId;
    if (!children.get(parentId)!.has(childId)) {
      children.get(parentId)!.add(childId);
      parents.get(childId)!.add(parentId);
      inDegree.set(childId, (inDegree.get(childId) ?? 0) + 1);
    }
  }

  const remaining = new Set(sortedTables.map((t) => t.id));
  const layerById = new Map<string, number>();
  const queue: string[] = sortedTables
    .filter((t) => (inDegree.get(t.id) ?? 0) === 0)
    .map((t) => t.id);

  while (remaining.size > 0) {
    if (queue.length === 0) {
      // Break cycles deterministically by lowest remaining in-degree, then name.
      const fallback = sortedTables
        .filter((t) => remaining.has(t.id))
        .sort((a, b) => (inDegree.get(a.id) ?? 0) - (inDegree.get(b.id) ?? 0))[0]!;
      queue.push(fallback.id);
    }

    const current = queue.shift()!;
    if (!remaining.has(current)) continue;
    remaining.delete(current);

    let maxParentLayer = -1;
    for (const p of parents.get(current) ?? []) {
      const pLayer = layerById.get(p);
      if (pLayer !== undefined && pLayer > maxParentLayer) {
        maxParentLayer = pLayer;
      }
    }
    layerById.set(current, maxParentLayer + 1);

    for (const child of children.get(current) ?? []) {
      if (!remaining.has(child)) continue;
      const nextDeg = (inDegree.get(child) ?? 1) - 1;
      inDegree.set(child, nextDeg);
      if (nextDeg === 0) {
        queue.push(child);
      }
    }
  }

  const layers = new Map<number, string[]>();
  for (const t of sortedTables) {
    const layer = layerById.get(t.id) ?? 0;
    const list = layers.get(layer) ?? [];
    list.push(t.id);
    layers.set(layer, list);
  }

  const sortedLayerIndices = [...layers.keys()].sort((a, b) => a - b);
  const orderIndex = new Map<string, number>();

  for (const layerIdx of sortedLayerIndices) {
    const nodes = layers.get(layerIdx)!;
    if (layerIdx > 0) {
      nodes.sort((a, b) => {
        const aParents = [...(parents.get(a) ?? [])].filter((p) => orderIndex.has(p));
        const bParents = [...(parents.get(b) ?? [])].filter((p) => orderIndex.has(p));
        const aScore =
          aParents.length > 0
            ? aParents.reduce((s, p) => s + (orderIndex.get(p) ?? 0), 0) / aParents.length
            : Number.MAX_SAFE_INTEGER;
        const bScore =
          bParents.length > 0
            ? bParents.reduce((s, p) => s + (orderIndex.get(p) ?? 0), 0) / bParents.length
            : Number.MAX_SAFE_INTEGER;
        if (aScore !== bScore) return aScore - bScore;
        return a.localeCompare(b);
      });
    }
    nodes.forEach((id, i) => orderIndex.set(id, i));
  }

  // Balance vertical alignment around the tallest layer center.
  const layerHeights = sortedLayerIndices.map((idx) => {
    const nodes = layers.get(idx)!;
    return nodes.reduce(
      (sum, id, i) =>
        sum + getTableHeight(colCountByTable.get(id) ?? 1, 'full') + (i > 0 ? LAYER_Y_GAP : 0),
      0
    );
  });
  const maxLayerHeight = Math.max(...layerHeights, 0);

  sortedLayerIndices.forEach((layerIdx, colPos) => {
    const nodes = layers.get(layerIdx)!;
    const totalH = layerHeights[colPos] ?? 0;
    const x = snapToGrid(ORIGIN_X + colPos * (TABLE_WIDTH + LAYER_X_GAP));
    let yCursor = ORIGIN_Y + Math.max(0, (maxLayerHeight - totalH) / 2);

    for (const id of nodes) {
      result[id] = {
        x,
        y: snapToGrid(yCursor),
      };
      yCursor += getTableHeight(colCountByTable.get(id) ?? 1, 'full') + LAYER_Y_GAP;
    }
  });

  return result;
}
