import type {
  StudioColumn,
  StudioDocumentState,
  StudioIndex,
  StudioPolicy,
  StudioRelation,
  StudioTable,
} from '@/lib/crdt/types';
import { quoteIdent } from '@/lib/pg/presets/shared';

export type SchemaSlice = Pick<
  StudioDocumentState,
  'tables' | 'columns' | 'relations' | 'indexes' | 'policies'
>;

export interface MigrationChange {
  id: string;
  kind:
    | 'create_table'
    | 'drop_table'
    | 'rename_table'
    | 'add_column'
    | 'drop_column'
    | 'rename_column'
    | 'alter_column_type'
    | 'alter_column_nullable'
    | 'add_fk'
    | 'drop_fk'
    | 'create_index'
    | 'drop_index'
    | 'toggle_rls'
    | 'create_policy'
    | 'drop_policy';
  target: string;
  sql: string;
  destructive: boolean;
  warningReason?: string;
}

export interface MigrationDiffResult {
  changes: MigrationChange[];
  sql: string;
  destructiveCount: number;
  hasChanges: boolean;
}

function parseVarcharLen(type: string): number | null {
  const m = type.match(/^(?:varchar|character varying)\s*\(\s*(\d+)\s*\)$/i);
  return m?.[1] ? Number(m[1]) : null;
}

function isNarrowingTypeChange(prevType: string, nextType: string): boolean {
  const from = prevType.toLowerCase().trim();
  const to = nextType.toLowerCase().trim();
  if (from === to) return false;

  // Safe PostgreSQL widening casts
  if (from === 'smallint' && (to === 'integer' || to === 'int4' || to === 'bigint' || to === 'numeric' || to === 'decimal')) {
    return false;
  }
  if ((from === 'integer' || from === 'int4' || from === 'int') && (to === 'bigint' || to === 'numeric' || to === 'decimal' || to === 'double precision')) {
    return false;
  }
  if (from === 'real' && (to === 'double precision' || to === 'numeric' || to === 'decimal')) {
    return false;
  }
  if (from === 'date' && (to === 'timestamp' || to === 'timestamptz' || to === 'timestamp with time zone' || to === 'timestamp without time zone')) {
    return false;
  }
  const fromVarchar = parseVarcharLen(from);
  const toVarchar = parseVarcharLen(to);
  if (fromVarchar !== null && to === 'text') return false;
  if (fromVarchar !== null && toVarchar !== null && toVarchar >= fromVarchar) return false;

  // Known narrowing / incompatible conversions
  if (from === 'bigint' && (to === 'integer' || to === 'smallint')) return true;
  if (from === 'integer' && to === 'smallint') return true;
  if (from === 'text' && to.startsWith('varchar')) return true;
  if (from === 'text' && to.startsWith('character varying')) return true;
  if ((from === 'text' || from === 'jsonb') && (to === 'integer' || to === 'uuid' || to === 'boolean')) {
    return true;
  }
  if (from.includes('timestamp') && to === 'date') return true;
  if (from === 'numeric' && (to === 'integer' || to === 'smallint')) return true;
  return true;
}

function colDef(c: StudioColumn): string {
  const parts = [quoteIdent(c.name), c.type];
  if (c.isPrimaryKey) parts.push('PRIMARY KEY');
  else {
    if (!c.nullable) parts.push('NOT NULL');
    if (c.isUnique) parts.push('UNIQUE');
  }
  if (c.defaultExpr) parts.push(`DEFAULT ${c.defaultExpr}`);
  return parts.join(' ');
}

export function computeMigrationDiff(
  from: SchemaSlice,
  to: SchemaSlice
): MigrationDiffResult {
  const changes: MigrationChange[] = [];
  let seq = 0;
  const nextId = () => `mig_${++seq}`;

  const fromTables = new Map<string, StudioTable>(from.tables.map((t) => [t.id, t]));
  const toTables = new Map<string, StudioTable>(to.tables.map((t) => [t.id, t]));

  const fromCols = new Map<string, StudioColumn>(from.columns.map((c) => [c.id, c]));
  const toCols = new Map<string, StudioColumn>(to.columns.map((c) => [c.id, c]));

  const fromRels = new Map<string, StudioRelation>(from.relations.map((r) => [r.id, r]));
  const toRels = new Map<string, StudioRelation>(to.relations.map((r) => [r.id, r]));

  const fromIdxs = new Map<string, StudioIndex>(from.indexes.map((i) => [i.id, i]));
  const toIdxs = new Map<string, StudioIndex>(to.indexes.map((i) => [i.id, i]));

  const fromPols = new Map<string, StudioPolicy>(from.policies.map((p) => [p.id, p]));
  const toPols = new Map<string, StudioPolicy>(to.policies.map((p) => [p.id, p]));

  // Drop policies
  for (const [id, pol] of fromPols.entries()) {
    const tbl = fromTables.get(pol.tableId);
    const nextPol = toPols.get(id);
    if (!tbl || !toTables.has(pol.tableId)) continue;
    const changed =
      !nextPol ||
      !nextPol.enabled ||
      nextPol.name !== pol.name ||
      nextPol.command !== pol.command ||
      nextPol.usingExpr !== pol.usingExpr ||
      nextPol.roles.join(',') !== pol.roles.join(',');
    if (changed && pol.enabled) {
      changes.push({
        id: nextId(),
        kind: 'drop_policy',
        target: `${tbl.name}.${pol.name}`,
        sql: `DROP POLICY IF EXISTS ${quoteIdent(pol.name)} ON "public".${quoteIdent(tbl.name)};`,
        destructive: true,
        warningReason: 'Removing an RLS policy may widen or block table row access.',
      });
    }
  }

  // Drop indexes
  for (const [id, idx] of fromIdxs.entries()) {
    const nextIdx = toIdxs.get(id);
    if (!toTables.has(idx.tableId)) continue;
    const changed =
      !nextIdx ||
      nextIdx.name !== idx.name ||
      nextIdx.unique !== idx.unique ||
      nextIdx.columns.join(',') !== idx.columns.join(',');
    if (changed) {
      changes.push({
        id: nextId(),
        kind: 'drop_index',
        target: idx.name,
        sql: `DROP INDEX IF EXISTS "public".${quoteIdent(idx.name)};`,
        destructive: false,
      });
    }
  }

  // Drop FKs
  for (const [id, rel] of fromRels.entries()) {
    const srcTbl = fromTables.get(rel.sourceTableId);
    const nextRel = toRels.get(id);
    if (!srcTbl || !toTables.has(rel.sourceTableId)) continue;
    const changed =
      !nextRel ||
      nextRel.name !== rel.name ||
      nextRel.sourceColumnId !== rel.sourceColumnId ||
      nextRel.targetTableId !== rel.targetTableId ||
      nextRel.targetColumnId !== rel.targetColumnId;
    if (changed) {
      changes.push({
        id: nextId(),
        kind: 'drop_fk',
        target: `${srcTbl.name}.${rel.name}`,
        sql: `ALTER TABLE "public".${quoteIdent(srcTbl.name)} DROP CONSTRAINT IF EXISTS ${quoteIdent(rel.name)};`,
        destructive: false,
      });
    }
  }

  // Drop tables
  for (const [id, tbl] of fromTables.entries()) {
    if (!toTables.has(id)) {
      changes.push({
        id: nextId(),
        kind: 'drop_table',
        target: tbl.name,
        sql: `DROP TABLE IF EXISTS "public".${quoteIdent(tbl.name)} CASCADE;`,
        destructive: true,
        warningReason: 'Permanently drops table and all stored rows.',
      });
    }
  }

  // Rename tables
  for (const [id, nextTbl] of toTables.entries()) {
    const prevTbl = fromTables.get(id);
    if (prevTbl && prevTbl.name !== nextTbl.name) {
      changes.push({
        id: nextId(),
        kind: 'rename_table',
        target: `${prevTbl.name} → ${nextTbl.name}`,
        sql: `ALTER TABLE "public".${quoteIdent(prevTbl.name)} RENAME TO ${quoteIdent(nextTbl.name)};`,
        destructive: true,
        warningReason: 'Renaming a table breaks queries referencing the old name.',
      });
    }
  }

  // Create tables
  for (const [id, nextTbl] of toTables.entries()) {
    if (fromTables.has(id)) continue;
    const cols = to.columns
      .filter((c) => c.tableId === id)
      .sort((a, b) => a.ordinal - b.ordinal);
    const body = cols.map((c) => `  ${colDef(c)}`).join(',\n');
    changes.push({
      id: nextId(),
      kind: 'create_table',
      target: nextTbl.name,
      sql: `CREATE TABLE "public".${quoteIdent(nextTbl.name)} (\n${body}\n);`,
      destructive: false,
    });
    if (nextTbl.rlsEnabled) {
      changes.push({
        id: nextId(),
        kind: 'toggle_rls',
        target: nextTbl.name,
        sql: `ALTER TABLE "public".${quoteIdent(nextTbl.name)} ENABLE ROW LEVEL SECURITY;`,
        destructive: false,
      });
    }
  }

  // Alter existing tables
  for (const [id, nextTbl] of toTables.entries()) {
    const prevTbl = fromTables.get(id);
    if (!prevTbl) continue;
    const ref = `"public".${quoteIdent(nextTbl.name)}`;

    for (const [colId, pCol] of fromCols.entries()) {
      if (pCol.tableId !== id) continue;
      if (!toCols.has(colId)) {
        changes.push({
          id: nextId(),
          kind: 'drop_column',
          target: `${nextTbl.name}.${pCol.name}`,
          sql: `ALTER TABLE ${ref} DROP COLUMN IF EXISTS ${quoteIdent(pCol.name)};`,
          destructive: true,
          warningReason: 'Permanently drops column and deletes its data.',
        });
      }
    }

    for (const [colId, nCol] of toCols.entries()) {
      if (nCol.tableId !== id) continue;
      const pCol = fromCols.get(colId);
      if (!pCol) {
        changes.push({
          id: nextId(),
          kind: 'add_column',
          target: `${nextTbl.name}.${nCol.name}`,
          sql: `ALTER TABLE ${ref} ADD COLUMN ${colDef(nCol)};`,
          destructive: false,
        });
        continue;
      }

      if (pCol.name !== nCol.name) {
        changes.push({
          id: nextId(),
          kind: 'rename_column',
          target: `${nextTbl.name}.${pCol.name} → ${nCol.name}`,
          sql: `ALTER TABLE ${ref} RENAME COLUMN ${quoteIdent(pCol.name)} TO ${quoteIdent(nCol.name)};`,
          destructive: true,
          warningReason: 'Renaming a column may break active application queries.',
        });
      }
      if (pCol.type.toLowerCase() !== nCol.type.toLowerCase()) {
        const narrowing = isNarrowingTypeChange(pCol.type, nCol.type);
        changes.push({
          id: nextId(),
          kind: 'alter_column_type',
          target: `${nextTbl.name}.${nCol.name} (${pCol.type} → ${nCol.type})`,
          sql: `ALTER TABLE ${ref} ALTER COLUMN ${quoteIdent(nCol.name)} TYPE ${nCol.type} USING ${quoteIdent(nCol.name)}::${nCol.type};`,
          destructive: narrowing,
          warningReason: narrowing
            ? 'Type cast may fail or truncate existing data.'
            : undefined,
        });
      }
      if (pCol.nullable !== nCol.nullable) {
        const settingNotNull = !nCol.nullable;
        changes.push({
          id: nextId(),
          kind: 'alter_column_nullable',
          target: `${nextTbl.name}.${nCol.name}`,
          sql: `ALTER TABLE ${ref} ALTER COLUMN ${quoteIdent(nCol.name)} ${settingNotNull ? 'SET' : 'DROP'} NOT NULL;`,
          destructive: settingNotNull,
          warningReason: settingNotNull
            ? 'SET NOT NULL fails if existing rows contain NULL values.'
            : undefined,
        });
      }
    }

    if (prevTbl.rlsEnabled !== nextTbl.rlsEnabled) {
      changes.push({
        id: nextId(),
        kind: 'toggle_rls',
        target: nextTbl.name,
        sql: `ALTER TABLE ${ref} ${nextTbl.rlsEnabled ? 'ENABLE' : 'DISABLE'} ROW LEVEL SECURITY;`,
        destructive: !nextTbl.rlsEnabled,
        warningReason: !nextTbl.rlsEnabled
          ? 'Disabling RLS exposes all rows to authorized roles.'
          : undefined,
      });
    }
  }

  // Add FKs
  for (const [id, rel] of toRels.entries()) {
    const prevRel = fromRels.get(id);
    const changed =
      !prevRel ||
      prevRel.name !== rel.name ||
      prevRel.sourceColumnId !== rel.sourceColumnId ||
      prevRel.targetTableId !== rel.targetTableId ||
      prevRel.targetColumnId !== rel.targetColumnId;
    if (!changed) continue;
    const srcTbl = toTables.get(rel.sourceTableId);
    const tgtTbl = toTables.get(rel.targetTableId);
    const srcCol = toCols.get(rel.sourceColumnId);
    const tgtCol = toCols.get(rel.targetColumnId);
    if (!srcTbl || !tgtTbl || !srcCol || !tgtCol) continue;
    changes.push({
      id: nextId(),
      kind: 'add_fk',
      target: `${srcTbl.name}.${rel.name}`,
      sql: `ALTER TABLE "public".${quoteIdent(srcTbl.name)} ADD CONSTRAINT ${quoteIdent(rel.name)} FOREIGN KEY (${quoteIdent(srcCol.name)}) REFERENCES "public".${quoteIdent(tgtTbl.name)} (${quoteIdent(tgtCol.name)}) ON DELETE ${rel.onDelete || 'NO ACTION'};`,
      destructive: false,
    });
  }

  // Create indexes
  for (const [id, idx] of toIdxs.entries()) {
    const prevIdx = fromIdxs.get(id);
    const tbl = toTables.get(idx.tableId);
    if (!tbl || idx.columns.length === 0) continue;
    const changed =
      !prevIdx ||
      prevIdx.name !== idx.name ||
      prevIdx.unique !== idx.unique ||
      prevIdx.columns.join(',') !== idx.columns.join(',');
    if (changed) {
      const uq = idx.unique ? 'UNIQUE ' : '';
      const colsSql = idx.columns.map(quoteIdent).join(', ');
      changes.push({
        id: nextId(),
        kind: 'create_index',
        target: `${tbl.name}.${idx.name}`,
        sql: `CREATE ${uq}INDEX IF NOT EXISTS ${quoteIdent(idx.name)} ON "public".${quoteIdent(tbl.name)} USING ${idx.method} (${colsSql});`,
        destructive: false,
      });
    }
  }

  // Create policies
  for (const [id, pol] of toPols.entries()) {
    const prevPol = fromPols.get(id);
    const tbl = toTables.get(pol.tableId);
    if (!tbl || !pol.enabled) continue;
    const changed =
      !prevPol ||
      !prevPol.enabled ||
      prevPol.name !== pol.name ||
      prevPol.command !== pol.command ||
      prevPol.usingExpr !== pol.usingExpr ||
      prevPol.roles.join(',') !== pol.roles.join(',');
    if (changed) {
      const roles = pol.roles.length > 0 ? pol.roles.join(', ') : 'public';
      const usingClause = pol.usingExpr ? ` USING (${pol.usingExpr})` : '';
      changes.push({
        id: nextId(),
        kind: 'create_policy',
        target: `${tbl.name}.${pol.name}`,
        sql: `CREATE POLICY ${quoteIdent(pol.name)} ON "public".${quoteIdent(tbl.name)} FOR ${pol.command} TO ${roles}${usingClause};`,
        destructive: false,
      });
    }
  }

  const destructiveCount = changes.filter((c) => c.destructive).length;
  return {
    changes,
    sql: changes.map((c) => c.sql).join('\n'),
    destructiveCount,
    hasChanges: changes.length > 0,
  };
}
