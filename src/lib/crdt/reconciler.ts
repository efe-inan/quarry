import { quoteIdent } from '@/lib/pg/presets/shared';
import type {
  StudioColumn,
  StudioDocumentState,
  StudioIndex,
  StudioPolicy,
  StudioRelation,
  StudioTable,
} from './types';

function formatColumnDef(col: StudioColumn): string {
  const parts: string[] = [quoteIdent(col.name), col.type];
  if (col.isPrimaryKey) {
    parts.push('PRIMARY KEY');
  } else {
    if (!col.nullable) parts.push('NOT NULL');
    if (col.isUnique) parts.push('UNIQUE');
  }
  if (col.defaultExpr && col.defaultExpr.trim().length > 0) {
    parts.push(`DEFAULT ${col.defaultExpr}`);
  }
  return parts.join(' ');
}

function buildCreateTableSql(table: StudioTable, columns: StudioColumn[]): string[] {
  const sortedCols = [...columns].sort((a, b) => a.ordinal - b.ordinal);
  const colLines =
    sortedCols.length > 0
      ? sortedCols.map((c) => `  ${formatColumnDef(c)}`).join(',\n')
      : '  "id" uuid PRIMARY KEY';

  const tblRef = `"public".${quoteIdent(table.name)}`;
  const statements: string[] = [
    `CREATE TABLE ${tblRef} (\n${colLines}\n);`,
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ${tblRef} TO anon, authenticated;`,
  ];

  if (table.rlsEnabled) {
    statements.push(`ALTER TABLE ${tblRef} ENABLE ROW LEVEL SECURITY;`);
  }
  return statements;
}

function buildCreateIndexSql(table: StudioTable, idx: StudioIndex): string {
  const uniqueKw = idx.unique ? 'UNIQUE ' : '';
  const colsSql = idx.columns.map(quoteIdent).join(', ');
  return `CREATE ${uniqueKw}INDEX IF NOT EXISTS ${quoteIdent(idx.name)} ON "public".${quoteIdent(table.name)} USING ${idx.method} (${colsSql});`;
}

function buildCreatePolicySql(table: StudioTable, pol: StudioPolicy): string {
  const roles = pol.roles.length > 0 ? pol.roles.join(', ') : 'public';
  const parts = [
    `CREATE POLICY ${quoteIdent(pol.name)} ON "public".${quoteIdent(table.name)}`,
    `FOR ${pol.command}`,
    `TO ${roles}`,
  ];
  if (pol.usingExpr) parts.push(`USING (${pol.usingExpr})`);
  if (pol.withCheckExpr) parts.push(`WITH CHECK (${pol.withCheckExpr})`);
  return `${parts.join(' ')};`;
}

function buildAddFkSql(
  rel: StudioRelation,
  tableById: Map<string, StudioTable>,
  colById: Map<string, StudioColumn>
): string | null {
  const srcTable = tableById.get(rel.sourceTableId);
  const tgtTable = tableById.get(rel.targetTableId);
  const srcCol = colById.get(rel.sourceColumnId);
  const tgtCol = colById.get(rel.targetColumnId);
  if (!srcTable || !tgtTable || !srcCol || !tgtCol) return null;

  return `ALTER TABLE "public".${quoteIdent(srcTable.name)} ADD CONSTRAINT ${quoteIdent(rel.name)} FOREIGN KEY (${quoteIdent(srcCol.name)}) REFERENCES "public".${quoteIdent(tgtTable.name)} (${quoteIdent(tgtCol.name)}) ON DELETE ${rel.onDelete || 'NO ACTION'};`;
}

/**
 * Pure deterministic SQL DDL delta compiler mapping CRDT schema transitions
 * (prev -> next) into executable PostgreSQL statements.
 */
export function compileSchemaDelta(
  prev: StudioDocumentState,
  next: StudioDocumentState
): string[] {
  const statements: string[] = [];

  const prevTables = new Map(prev.tables.map((t) => [t.id, t]));
  const nextTables = new Map(next.tables.map((t) => [t.id, t]));
  const prevCols = new Map(prev.columns.map((c) => [c.id, c]));
  const nextCols = new Map(next.columns.map((c) => [c.id, c]));
  const prevRels = new Map(prev.relations.map((r) => [r.id, r]));
  const nextRels = new Map(next.relations.map((r) => [r.id, r]));
  const prevIdxs = new Map(prev.indexes.map((i) => [i.id, i]));
  const nextIdxs = new Map(next.indexes.map((i) => [i.id, i]));
  const prevPols = new Map(prev.policies.map((p) => [p.id, p]));
  const nextPols = new Map(next.policies.map((p) => [p.id, p]));

  // 1. Drop removed policies first.
  for (const [id, pol] of prevPols.entries()) {
    const nextPol = nextPols.get(id);
    const tbl = prevTables.get(pol.tableId);
    if (!tbl || !nextTables.has(pol.tableId)) continue;
    const changed =
      !nextPol ||
      !nextPol.enabled ||
      nextPol.name !== pol.name ||
      nextPol.command !== pol.command ||
      nextPol.usingExpr !== pol.usingExpr ||
      nextPol.withCheckExpr !== pol.withCheckExpr ||
      nextPol.roles.join(',') !== pol.roles.join(',');
    if (changed && pol.enabled) {
      statements.push(
        `DROP POLICY IF EXISTS ${quoteIdent(pol.name)} ON "public".${quoteIdent(tbl.name)};`
      );
    }
  }

  // 2. Drop removed/modified indexes.
  for (const [id, idx] of prevIdxs.entries()) {
    const nextIdx = nextIdxs.get(id);
    if (!nextTables.has(idx.tableId)) continue;
    const changed =
      !nextIdx ||
      nextIdx.name !== idx.name ||
      nextIdx.unique !== idx.unique ||
      nextIdx.method !== idx.method ||
      nextIdx.columns.join(',') !== idx.columns.join(',');
    if (changed) {
      statements.push(`DROP INDEX IF EXISTS "public".${quoteIdent(idx.name)};`);
    }
  }

  // 3. Drop removed/modified foreign keys.
  for (const [id, rel] of prevRels.entries()) {
    const nextRel = nextRels.get(id);
    const srcTbl = prevTables.get(rel.sourceTableId);
    if (!srcTbl || !nextTables.has(rel.sourceTableId)) continue;
    const changed =
      !nextRel ||
      nextRel.name !== rel.name ||
      nextRel.sourceColumnId !== rel.sourceColumnId ||
      nextRel.targetTableId !== rel.targetTableId ||
      nextRel.targetColumnId !== rel.targetColumnId ||
      nextRel.onDelete !== rel.onDelete;
    if (changed) {
      statements.push(
        `ALTER TABLE "public".${quoteIdent(srcTbl.name)} DROP CONSTRAINT IF EXISTS ${quoteIdent(rel.name)};`
      );
    }
  }

  // 4. Drop removed tables.
  for (const [id, tbl] of prevTables.entries()) {
    if (!nextTables.has(id)) {
      statements.push(`DROP TABLE IF EXISTS "public".${quoteIdent(tbl.name)} CASCADE;`);
    }
  }

  // 5. Rename existing tables before column alterations.
  for (const [id, nextTbl] of nextTables.entries()) {
    const prevTbl = prevTables.get(id);
    if (prevTbl && prevTbl.name !== nextTbl.name) {
      statements.push(
        `ALTER TABLE "public".${quoteIdent(prevTbl.name)} RENAME TO ${quoteIdent(nextTbl.name)};`
      );
    }
  }

  // 6. Create newly added tables.
  for (const [id, nextTbl] of nextTables.entries()) {
    if (prevTables.has(id)) continue;
    const tblCols = next.columns.filter((c) => c.tableId === id);
    statements.push(...buildCreateTableSql(nextTbl, tblCols));
  }

  // 7. Alter existing tables (columns + RLS toggles).
  for (const [id, nextTbl] of nextTables.entries()) {
    const prevTbl = prevTables.get(id);
    if (!prevTbl) continue;

    const tblRef = `"public".${quoteIdent(nextTbl.name)}`;

    // Drop columns
    for (const [colId, pCol] of prevCols.entries()) {
      if (pCol.tableId !== id) continue;
      if (!nextCols.has(colId)) {
        statements.push(`ALTER TABLE ${tblRef} DROP COLUMN IF EXISTS ${quoteIdent(pCol.name)};`);
      }
    }

    // Add columns
    for (const [colId, nCol] of nextCols.entries()) {
      if (nCol.tableId !== id) continue;
      if (!prevCols.has(colId)) {
        statements.push(`ALTER TABLE ${tblRef} ADD COLUMN ${formatColumnDef(nCol)};`);
      }
    }

    // Modify columns
    for (const [colId, nCol] of nextCols.entries()) {
      if (nCol.tableId !== id) continue;
      const pCol = prevCols.get(colId);
      if (!pCol) continue;

      if (pCol.name !== nCol.name) {
        statements.push(
          `ALTER TABLE ${tblRef} RENAME COLUMN ${quoteIdent(pCol.name)} TO ${quoteIdent(nCol.name)};`
        );
      }
      if (pCol.type.toLowerCase() !== nCol.type.toLowerCase()) {
        statements.push(
          `ALTER TABLE ${tblRef} ALTER COLUMN ${quoteIdent(nCol.name)} TYPE ${nCol.type} USING ${quoteIdent(nCol.name)}::${nCol.type};`
        );
      }
      if (pCol.nullable !== nCol.nullable) {
        statements.push(
          `ALTER TABLE ${tblRef} ALTER COLUMN ${quoteIdent(nCol.name)} ${nCol.nullable ? 'DROP' : 'SET'} NOT NULL;`
        );
      }
      if (pCol.defaultExpr !== nCol.defaultExpr) {
        statements.push(
          nCol.defaultExpr
            ? `ALTER TABLE ${tblRef} ALTER COLUMN ${quoteIdent(nCol.name)} SET DEFAULT ${nCol.defaultExpr};`
            : `ALTER TABLE ${tblRef} ALTER COLUMN ${quoteIdent(nCol.name)} DROP DEFAULT;`
        );
      }
    }

    if (prevTbl.rlsEnabled !== nextTbl.rlsEnabled) {
      statements.push(
        `ALTER TABLE ${tblRef} ${nextTbl.rlsEnabled ? 'ENABLE' : 'DISABLE'} ROW LEVEL SECURITY;`
      );
    }
  }

  // 8. Add new/modified foreign keys.
  for (const [id, rel] of nextRels.entries()) {
    const prevRel = prevRels.get(id);
    const changed =
      !prevRel ||
      prevRel.name !== rel.name ||
      prevRel.sourceColumnId !== rel.sourceColumnId ||
      prevRel.targetTableId !== rel.targetTableId ||
      prevRel.targetColumnId !== rel.targetColumnId ||
      prevRel.onDelete !== rel.onDelete;
    if (!changed) continue;
    const sql = buildAddFkSql(rel, nextTables, nextCols);
    if (sql) statements.push(sql);
  }

  // 9. Add new/modified indexes.
  for (const [id, idx] of nextIdxs.entries()) {
    const prevIdx = prevIdxs.get(id);
    const tbl = nextTables.get(idx.tableId);
    if (!tbl || idx.columns.length === 0) continue;
    const changed =
      !prevIdx ||
      prevIdx.name !== idx.name ||
      prevIdx.unique !== idx.unique ||
      prevIdx.method !== idx.method ||
      prevIdx.columns.join(',') !== idx.columns.join(',');
    if (changed) {
      statements.push(buildCreateIndexSql(tbl, idx));
    }
  }

  // 10. Add new/modified policies.
  for (const [id, pol] of nextPols.entries()) {
    const prevPol = prevPols.get(id);
    const tbl = nextTables.get(pol.tableId);
    if (!tbl || !pol.enabled) continue;
    const changed =
      !prevPol ||
      !prevPol.enabled ||
      prevPol.name !== pol.name ||
      prevPol.command !== pol.command ||
      prevPol.usingExpr !== pol.usingExpr ||
      prevPol.withCheckExpr !== pol.withCheckExpr ||
      prevPol.roles.join(',') !== pol.roles.join(',');
    if (changed) {
      statements.push(buildCreatePolicySql(tbl, pol));
    }
  }

  return statements;
}
