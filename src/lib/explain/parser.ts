import type { ExplainPlanNode, ExplainResultPayload } from '@/lib/pg/types';

export type HeatTier = 'low' | 'medium' | 'high' | 'critical';

export interface ParsedPlanNode {
  id: string;
  parentId: string | null;
  depth: number;
  nodeType: string;
  relationName: string | null;
  alias: string | null;
  indexName: string | null;
  filter: string | null;
  indexCond: string | null;
  hashCond: string | null;
  sortKey: string[];
  sortMethod: string | null;
  sortSpaceType: string | null;
  planRows: number;
  actualRows: number;
  actualLoops: number;
  rowsRemovedByFilter: number;
  inclusiveTimeMs: number;
  selfTimeMs: number;
  costShare: number;
  sharedHitBlocks: number;
  sharedReadBlocks: number;
  totalSharedBlocks: number;
  estimationDriftRatio: number;
  hasEstimationDrift: boolean;
  heatTier: HeatTier;
  children: ParsedPlanNode[];
}

export interface ParsedExplainPlan {
  root: ParsedPlanNode;
  flatNodes: ParsedPlanNode[];
  executionTimeMs: number;
  planningTimeMs: number;
  totalSharedHitBlocks: number;
  totalSharedReadBlocks: number;
  totalSharedBlocks: number;
  heatByTable: Record<string, HeatTier>;
  primaryScanType: string;
  usedIndexes: string[];
  rawSql: string;
}

function toHeatTier(share: number): HeatTier {
  if (share >= 0.55) return 'critical';
  if (share >= 0.3) return 'high';
  if (share >= 0.12) return 'medium';
  return 'low';
}

function pickPrimaryScan(nodes: ParsedPlanNode[]): string {
  const indexNode = nodes.find(
    (n) =>
      n.nodeType === 'Index Scan' ||
      n.nodeType === 'Index Only Scan' ||
      n.nodeType === 'Bitmap Index Scan'
  );
  if (indexNode) return indexNode.nodeType;
  const seqNode = nodes.find((n) => n.nodeType === 'Seq Scan');
  if (seqNode) return seqNode.nodeType;
  return nodes[0]?.nodeType ?? 'Unknown';
}

export function parseExplainResult(payload: ExplainResultPayload): ParsedExplainPlan {
  const firstRoot = payload.planJson[0];
  if (!firstRoot?.Plan) {
    const empty: ParsedPlanNode = {
      id: 'node_0',
      parentId: null,
      depth: 0,
      nodeType: 'Unknown',
      relationName: null,
      alias: null,
      indexName: null,
      filter: null,
      indexCond: null,
      hashCond: null,
      sortKey: [],
      sortMethod: null,
      sortSpaceType: null,
      planRows: 0,
      actualRows: 0,
      actualLoops: 1,
      rowsRemovedByFilter: 0,
      inclusiveTimeMs: 0,
      selfTimeMs: 0,
      costShare: 0,
      sharedHitBlocks: 0,
      sharedReadBlocks: 0,
      totalSharedBlocks: 0,
      estimationDriftRatio: 1,
      hasEstimationDrift: false,
      heatTier: 'low',
      children: [],
    };
    return {
      root: empty,
      flatNodes: [empty],
      executionTimeMs: payload.executionTimeMs,
      planningTimeMs: payload.planningTimeMs,
      totalSharedHitBlocks: 0,
      totalSharedReadBlocks: 0,
      totalSharedBlocks: 0,
      heatByTable: {},
      primaryScanType: 'Unknown',
      usedIndexes: [],
      rawSql: payload.rawSql,
    };
  }

  let seq = 0;
  const flatNodes: ParsedPlanNode[] = [];
  let totalSharedHitBlocks = 0;
  let totalSharedReadBlocks = 0;

  const visit = (
    raw: ExplainPlanNode,
    depth: number,
    parentId: string | null
  ): ParsedPlanNode => {
    const id = `node_${seq++}`;
    const actualLoops = Math.max(1, Number(raw['Actual Loops'] ?? 1));
    const inclusiveTimeMs = Number(raw['Actual Total Time'] ?? 0) * actualLoops;
    const planRows = Number(raw['Plan Rows'] ?? 0);
    const actualRows = Number(raw['Actual Rows'] ?? 0);
    const sharedHitBlocks = Number(raw['Shared Hit Blocks'] ?? 0);
    const sharedReadBlocks = Number(raw['Shared Read Blocks'] ?? 0);

    totalSharedHitBlocks += sharedHitBlocks;
    totalSharedReadBlocks += sharedReadBlocks;

    const children = (raw.Plans ?? []).map((child) => visit(child, depth + 1, id));
    const childrenTimeMs = children.reduce((sum, child) => sum + child.inclusiveTimeMs, 0);
    const selfTimeMs = Math.max(0, inclusiveTimeMs - childrenTimeMs);

    const driftRatio = Math.max(
      actualRows / Math.max(1, planRows),
      planRows / Math.max(1, actualRows)
    );
    const hasEstimationDrift = driftRatio >= 10 && Math.abs(actualRows - planRows) >= 25;

    const parsed: ParsedPlanNode = {
      id,
      parentId,
      depth,
      nodeType: String(raw['Node Type'] ?? 'Unknown'),
      relationName: typeof raw['Relation Name'] === 'string' ? raw['Relation Name'] : null,
      alias: typeof raw.Alias === 'string' ? raw.Alias : null,
      indexName: typeof raw['Index Name'] === 'string' ? raw['Index Name'] : null,
      filter: typeof raw.Filter === 'string' ? raw.Filter : null,
      indexCond: typeof raw['Index Cond'] === 'string' ? raw['Index Cond'] : null,
      hashCond: typeof raw['Hash Cond'] === 'string' ? raw['Hash Cond'] : null,
      sortKey: Array.isArray(raw['Sort Key']) ? raw['Sort Key'].map(String) : [],
      sortMethod: typeof raw['Sort Method'] === 'string' ? raw['Sort Method'] : null,
      sortSpaceType:
        typeof raw['Sort Space Type'] === 'string' ? raw['Sort Space Type'] : null,
      planRows,
      actualRows,
      actualLoops,
      rowsRemovedByFilter: Number(raw['Rows Removed by Filter'] ?? 0),
      inclusiveTimeMs,
      selfTimeMs,
      costShare: 0,
      sharedHitBlocks,
      sharedReadBlocks,
      totalSharedBlocks: sharedHitBlocks + sharedReadBlocks,
      estimationDriftRatio: driftRatio,
      hasEstimationDrift,
      heatTier: 'low',
      children,
    };

    flatNodes.push(parsed);
    return parsed;
  };

  const root = visit(firstRoot.Plan, 0, null);
  const execMs = payload.executionTimeMs > 0 ? payload.executionTimeMs : root.inclusiveTimeMs;
  const denom = Math.max(execMs, root.inclusiveTimeMs, 0.001);

  const tableShare = new Map<string, number>();
  const usedIndexes = new Set<string>();

  for (const node of flatNodes) {
    node.costShare = Math.min(1, Math.max(0, node.selfTimeMs / denom));
    node.heatTier = toHeatTier(node.costShare);
    if (node.relationName) {
      tableShare.set(
        node.relationName,
        Math.min(1, (tableShare.get(node.relationName) ?? 0) + node.costShare)
      );
    }
    if (node.indexName) {
      usedIndexes.add(node.indexName);
    }
  }

  // Ensure relation nodes with high buffer share still light up on canvas
  const totalSharedBlocks = totalSharedHitBlocks + totalSharedReadBlocks;
  const heatByTable: Record<string, HeatTier> = {};
  for (const [tbl, share] of tableShare.entries()) {
    const tblBlocks = flatNodes
      .filter((n) => n.relationName === tbl)
      .reduce((s, n) => s + n.totalSharedBlocks, 0);
    const bufferShare = totalSharedBlocks > 0 ? tblBlocks / totalSharedBlocks : 0;
    heatByTable[tbl] = toHeatTier(Math.max(share, bufferShare * 0.85));
  }

  // Re-order flatNodes top-down (pre-order) for crisp tree/flamegraph rendering.
  const ordered: ParsedPlanNode[] = [];
  const walk = (n: ParsedPlanNode) => {
    ordered.push(n);
    for (const c of n.children) walk(c);
  };
  walk(root);

  return {
    root,
    flatNodes: ordered,
    executionTimeMs: execMs,
    planningTimeMs: payload.planningTimeMs,
    totalSharedHitBlocks,
    totalSharedReadBlocks,
    totalSharedBlocks,
    heatByTable,
    primaryScanType: pickPrimaryScan(ordered),
    usedIndexes: Array.from(usedIndexes).sort(),
    rawSql: payload.rawSql,
  };
}
