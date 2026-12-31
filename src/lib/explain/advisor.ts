import type { StudioColumn, StudioTable } from '@/lib/crdt/types';
import { quoteIdent } from '@/lib/pg/presets/shared';
import type { ParsedExplainPlan, ParsedPlanNode } from './parser';

export interface BottleneckAdvice {
  id: string;
  severity: 'high' | 'medium' | 'low';
  kind: 'seq_scan' | 'disk_sort' | 'nested_loop' | 'row_drift';
  nodeId: string;
  tableName?: string;
  summary: string;
  suggestedIndexSql?: string;
  suggestedIndex?: {
    tableName: string;
    indexName: string;
    columns: string[];
  };
}

interface ExtractedColumnKey {
  name: string;
  direction?: 'ASC' | 'DESC';
}

const PG_FILTER_KEYWORDS = new Set([
  'and',
  'or',
  'not',
  'is',
  'null',
  'true',
  'false',
  'any',
  'all',
  'now',
  'interval',
  'text',
  'uuid',
  'date',
  'timestamp',
  'timestamptz',
  'integer',
  'bigint',
  'numeric',
  'boolean',
  'jsonb',
]);

function normalizeColToken(raw: string): string | null {
  const trimmed = raw.trim().replaceAll('"', '');
  const parts = trimmed.split('.');
  const col = (parts[parts.length - 1] ?? '').trim();
  if (!/^[a-z_][a-z0-9_]*$/i.test(col)) return null;
  if (PG_FILTER_KEYWORDS.has(col.toLowerCase())) return null;
  return col.toLowerCase();
}

function extractFilterColumns(
  filter: string,
  validCols: Set<string> | null
): { equality: string[]; range: string[] } {
  const equality: string[] = [];
  const range: string[] = [];

  const eqRegex = /(?:\b[a-z_][a-z0-9_]*\.)?"?([a-z_][a-z0-9_]*)"?\s*=\s*(?!>)/gi;
  for (const match of filter.matchAll(eqRegex)) {
    const col = normalizeColToken(match[1] ?? '');
    if (!col) continue;
    if (validCols && !validCols.has(col)) continue;
    if (!equality.includes(col)) equality.push(col);
  }

  const rangeRegex = /(?:\b[a-z_][a-z0-9_]*\.)?"?([a-z_][a-z0-9_]*)"?\s*(?:>=|<=|>|<)/gi;
  for (const match of filter.matchAll(rangeRegex)) {
    const col = normalizeColToken(match[1] ?? '');
    if (!col) continue;
    if (validCols && !validCols.has(col)) continue;
    if (!equality.includes(col) && !range.includes(col)) range.push(col);
  }

  return { equality, range };
}

function extractSortKeys(
  sortKey: string[],
  validCols: Set<string> | null
): ExtractedColumnKey[] {
  const keys: ExtractedColumnKey[] = [];
  for (const raw of sortKey) {
    const isDesc = /\bDESC\b/i.test(raw);
    const cleaned = raw.replace(/\b(DESC|ASC|NULLS\s+FIRST|NULLS\s+LAST)\b/gi, '').trim();
    const col = normalizeColToken(cleaned);
    if (!col) continue;
    if (validCols && !validCols.has(col)) continue;
    if (!keys.some((k) => k.name === col)) {
      keys.push({ name: col, direction: isDesc ? 'DESC' : undefined });
    }
  }
  return keys;
}

function buildIndexAdvice(
  tableName: string,
  keys: ExtractedColumnKey[]
): { sql: string; indexName: string; columns: string[] } {
  const limited = keys.slice(0, 4);
  const shortCols = limited.map((k) => k.name);
  const rawName = `idx_${tableName}_${shortCols.join('_')}`.slice(0, 60);
  const keySql = limited
    .map((k) => (k.direction === 'DESC' ? `${quoteIdent(k.name)} DESC` : quoteIdent(k.name)))
    .join(', ');
  const sql = `CREATE INDEX IF NOT EXISTS ${quoteIdent(rawName)} ON "public".${quoteIdent(tableName)} (${keySql});`;
  return { sql, indexName: rawName, columns: shortCols };
}

function getValidColumnsForTable(
  tableName: string,
  tables?: StudioTable[],
  columns?: StudioColumn[]
): Set<string> | null {
  if (!tables || !columns) return null;
  const tbl = tables.find((t) => t.name === tableName);
  if (!tbl) return null;
  return new Set(columns.filter((c) => c.tableId === tbl.id).map((c) => c.name.toLowerCase()));
}

function findAncestorSort(
  node: ParsedPlanNode,
  byId: Map<string, ParsedPlanNode>
): ParsedPlanNode | null {
  let cursor: ParsedPlanNode | null = node.parentId ? (byId.get(node.parentId) ?? null) : null;
  let hops = 0;
  while (cursor && hops < 3) {
    if (cursor.nodeType === 'Sort' && cursor.sortKey.length > 0) {
      return cursor;
    }
    cursor = cursor.parentId ? (byId.get(cursor.parentId) ?? null) : null;
    hops += 1;
  }
  return null;
}

export function detectBottlenecks(
  plan: ParsedExplainPlan,
  tables?: StudioTable[],
  columns?: StudioColumn[]
): BottleneckAdvice[] {
  const advice: BottleneckAdvice[] = [];
  const byId = new Map(plan.flatNodes.map((n) => [n.id, n]));

  for (const node of plan.flatNodes) {
    // 1. Expensive Seq Scan with Filter
    if (
      node.nodeType === 'Seq Scan' &&
      node.relationName &&
      node.filter &&
      (node.rowsRemovedByFilter >= 100 || node.actualRows >= 500 || node.costShare >= 0.25)
    ) {
      const validCols = getValidColumnsForTable(node.relationName, tables, columns);
      const { equality, range } = extractFilterColumns(node.filter, validCols);
      const parentSort = findAncestorSort(node, byId);
      const sortKeys = parentSort ? extractSortKeys(parentSort.sortKey, validCols) : [];

      const orderedKeys: ExtractedColumnKey[] = [];
      for (const eqCol of equality) {
        orderedKeys.push({ name: eqCol });
      }
      for (const rCol of range) {
        const sortMatch = sortKeys.find((s) => s.name === rCol);
        orderedKeys.push({ name: rCol, direction: sortMatch?.direction });
      }
      for (const sKey of sortKeys) {
        if (!orderedKeys.some((k) => k.name === sKey.name)) {
          orderedKeys.push(sKey);
        }
      }

      if (orderedKeys.length > 0) {
        const built = buildIndexAdvice(node.relationName, orderedKeys);
        advice.push({
          id: `seq_${node.id}`,
          severity: node.rowsRemovedByFilter >= 1000 || node.costShare >= 0.4 ? 'high' : 'medium',
          kind: 'seq_scan',
          nodeId: node.id,
          tableName: node.relationName,
          summary: `Sequential scan on "${node.relationName}" filtered out ${node.rowsRemovedByFilter.toLocaleString()} rows across ${node.totalSharedBlocks} shared buffer blocks.`,
          suggestedIndexSql: built.sql,
          suggestedIndex: {
            tableName: node.relationName,
            indexName: built.indexName,
            columns: built.columns,
          },
        });
      }
    }

    // 2. External Disk Sort or heavy Sort
    if (
      node.nodeType === 'Sort' &&
      (node.sortSpaceType === 'Disk' ||
        node.sortMethod?.toLowerCase().includes('external') ||
        (node.costShare >= 0.3 && node.actualRows >= 200))
    ) {
      advice.push({
        id: `sort_${node.id}`,
        severity: node.sortSpaceType === 'Disk' ? 'high' : 'medium',
        kind: 'disk_sort',
        nodeId: node.id,
        summary:
          node.sortSpaceType === 'Disk'
            ? `Sort spilled to disk (${node.sortMethod ?? 'external'}). Add an index matching (${node.sortKey.join(', ')}).`
            : `Heavy in-memory sort consuming ${(node.costShare * 100).toFixed(0)}% of self time on (${node.sortKey.join(', ')}).`,
      });
    }

    // 3. Nested Loop amplification
    if (node.nodeType === 'Nested Loop' && node.actualLoops >= 50) {
      const innerSeq = node.children.find((c) => c.nodeType === 'Seq Scan' && c.relationName);
      if (innerSeq && innerSeq.relationName) {
        advice.push({
          id: `nl_${node.id}`,
          severity: 'high',
          kind: 'nested_loop',
          nodeId: node.id,
          tableName: innerSeq.relationName,
          summary: `Nested Loop executes ${node.actualLoops.toLocaleString()} iterations against an unindexed Seq Scan on "${innerSeq.relationName}". Index the join key.`,
        });
      }
    }

    // 4. Severe planner row-estimation drift
    if (node.hasEstimationDrift) {
      advice.push({
        id: `drift_${node.id}`,
        severity: 'low',
        kind: 'row_drift',
        nodeId: node.id,
        tableName: node.relationName ?? undefined,
        summary: `${node.nodeType} estimated ${node.planRows.toLocaleString()} rows but returned ${node.actualRows.toLocaleString()} (${node.estimationDriftRatio.toFixed(1)}x drift). Run ANALYZE to refresh statistics.`,
      });
    }
  }

  return advice;
}
