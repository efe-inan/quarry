import type { StudioColumn, StudioDocumentState, StudioTable } from '@/lib/crdt/types';
import { quoteIdent } from '@/lib/pg/presets/shared';

function toPascalCase(snake: string): string {
  return snake
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
    .join('');
}

function toCamelCase(snake: string): string {
  const pascal = toPascalCase(snake);
  return pascal.charAt(0).toLowerCase() + pascal.slice(1);
}

function groupColumnsByTable(cols: StudioColumn[]): Map<string, StudioColumn[]> {
  const map = new Map<string, StudioColumn[]>();
  for (const c of cols) {
    const list = map.get(c.tableId) ?? [];
    list.push(c);
    map.set(c.tableId, list);
  }
  for (const list of map.values()) {
    list.sort((a, b) => a.ordinal - b.ordinal);
  }
  return map;
}

export function exportPostgresDdl(state: StudioDocumentState): string {
  const colsByTable = groupColumnsByTable(state.columns);
  const tableById = new Map<string, StudioTable>(state.tables.map((t) => [t.id, t]));
  const colById = new Map<string, StudioColumn>(state.columns.map((c) => [c.id, c]));

  const blocks: string[] = [];

  for (const tbl of state.tables) {
    const cols = colsByTable.get(tbl.id) ?? [];
    const lines = cols.map((c) => {
      const parts = [quoteIdent(c.name), c.type];
      if (c.isPrimaryKey) parts.push('PRIMARY KEY');
      else {
        if (!c.nullable) parts.push('NOT NULL');
        if (c.isUnique) parts.push('UNIQUE');
      }
      if (c.defaultExpr) parts.push(`DEFAULT ${c.defaultExpr}`);
      return `  ${parts.join(' ')}`;
    });

    blocks.push(`CREATE TABLE public.${quoteIdent(tbl.name)} (\n${lines.join(',\n')}\n);`);
  }

  for (const rel of state.relations) {
    const srcTbl = tableById.get(rel.sourceTableId);
    const tgtTbl = tableById.get(rel.targetTableId);
    const srcCol = colById.get(rel.sourceColumnId);
    const tgtCol = colById.get(rel.targetColumnId);
    if (!srcTbl || !tgtTbl || !srcCol || !tgtCol) continue;
    blocks.push(
      `ALTER TABLE public.${quoteIdent(srcTbl.name)} ADD CONSTRAINT ${quoteIdent(rel.name)} FOREIGN KEY (${quoteIdent(srcCol.name)}) REFERENCES public.${quoteIdent(tgtTbl.name)} (${quoteIdent(tgtCol.name)}) ON DELETE ${rel.onDelete || 'NO ACTION'};`
    );
  }

  for (const idx of state.indexes) {
    const tbl = tableById.get(idx.tableId);
    if (!tbl || idx.columns.length === 0) continue;
    const uq = idx.unique ? 'UNIQUE ' : '';
    const colSql = idx.columns.map(quoteIdent).join(', ');
    blocks.push(
      `CREATE ${uq}INDEX ${quoteIdent(idx.name)} ON public.${quoteIdent(tbl.name)} USING ${idx.method} (${colSql});`
    );
  }

  for (const tbl of state.tables) {
    if (tbl.rlsEnabled) {
      blocks.push(`ALTER TABLE public.${quoteIdent(tbl.name)} ENABLE ROW LEVEL SECURITY;`);
    }
  }

  for (const pol of state.policies) {
    const tbl = tableById.get(pol.tableId);
    if (!tbl || !pol.enabled) continue;
    const roles = pol.roles.length > 0 ? pol.roles.join(', ') : 'public';
    const parts = [
      `CREATE POLICY ${quoteIdent(pol.name)} ON public.${quoteIdent(tbl.name)}`,
      `FOR ${pol.command}`,
      `TO ${roles}`,
    ];
    if (pol.usingExpr) parts.push(`USING (${pol.usingExpr})`);
    if (pol.withCheckExpr) parts.push(`WITH CHECK (${pol.withCheckExpr})`);
    blocks.push(`${parts.join(' ')};`);
  }

  return blocks.join('\n\n') + (blocks.length > 0 ? '\n' : '');
}

function mapDrizzleType(pgType: string, colName: string): { fn: string; expr: string } {
  const lower = pgType.toLowerCase();
  if (lower.includes('uuid')) return { fn: 'uuid', expr: `uuid('${colName}')` };
  if (lower.includes('bigint')) return { fn: 'bigint', expr: `bigint('${colName}', { mode: 'number' })` };
  if (lower.includes('integer') || lower === 'int4' || lower === 'int') {
    return { fn: 'integer', expr: `integer('${colName}')` };
  }
  if (lower.includes('boolean') || lower === 'bool') {
    return { fn: 'boolean', expr: `boolean('${colName}')` };
  }
  if (lower.includes('numeric') || lower.includes('decimal')) {
    return { fn: 'numeric', expr: `numeric('${colName}')` };
  }
  if (lower.includes('jsonb')) return { fn: 'jsonb', expr: `jsonb('${colName}')` };
  if (lower.includes('timestamp')) {
    return { fn: 'timestamp', expr: `timestamp('${colName}', { withTimezone: true })` };
  }
  if (lower === 'date') return { fn: 'date', expr: `date('${colName}')` };
  return { fn: 'text', expr: `text('${colName}')` };
}

export function exportDrizzleSchema(state: StudioDocumentState): string {
  const colsByTable = groupColumnsByTable(state.columns);
  const tableById = new Map<string, StudioTable>(state.tables.map((t) => [t.id, t]));
  const colById = new Map<string, StudioColumn>(state.columns.map((c) => [c.id, c]));

  const imports = new Set<string>(['pgTable']);
  const relBySrcCol = new Map<string, { targetVar: string; targetColProp: string }>();

  for (const rel of state.relations) {
    const tgtTbl = tableById.get(rel.targetTableId);
    const tgtCol = colById.get(rel.targetColumnId);
    if (!tgtTbl || !tgtCol) continue;
    relBySrcCol.set(rel.sourceColumnId, {
      targetVar: toCamelCase(tgtTbl.name),
      targetColProp: toCamelCase(tgtCol.name),
    });
  }

  const tableBlocks: string[] = [];

  for (const tbl of state.tables) {
    const cols = colsByTable.get(tbl.id) ?? [];
    const tableVar = toCamelCase(tbl.name);
    const tblIdxs = state.indexes.filter((i) => i.tableId === tbl.id);

    const colLines = cols.map((c) => {
      const mapped = mapDrizzleType(c.type, c.name);
      imports.add(mapped.fn);
      let chain = mapped.expr;
      if (c.isPrimaryKey) chain += '.primaryKey()';
      else {
        if (!c.nullable) chain += '.notNull()';
        if (c.isUnique) chain += '.unique()';
      }
      const fk = relBySrcCol.get(c.id);
      if (fk) chain += `.references(() => ${fk.targetVar}.${fk.targetColProp})`;
      return `    ${toCamelCase(c.name)}: ${chain},`;
    });

    if (tblIdxs.length === 0) {
      tableBlocks.push(
        `export const ${tableVar} = pgTable('${tbl.name}', {\n${colLines.join('\n')}\n});`
      );
    } else {
      const idxLines = tblIdxs.map((idx) => {
        const helper = idx.unique ? 'uniqueIndex' : 'index';
        imports.add(helper);
        const onCols = idx.columns.map((cn) => `table.${toCamelCase(cn)}`).join(', ');
        return `    ${helper}('${idx.name}').on(${onCols}),`;
      });
      tableBlocks.push(
        `export const ${tableVar} = pgTable(\n  '${tbl.name}',\n  {\n${colLines.join('\n')}\n  },\n  (table) => [\n${idxLines.join('\n')}\n  ]\n);`
      );
    }
  }

  const importHeader = `import {\n  ${Array.from(imports).sort().join(',\n  ')},\n} from 'drizzle-orm/pg-core';`;
  return `${importHeader}\n\n${tableBlocks.join('\n\n')}\n`;
}

function mapPrismaType(pgType: string): string {
  const lower = pgType.toLowerCase();
  if (lower.includes('uuid')) return 'String';
  if (lower.includes('bigint')) return 'BigInt';
  if (lower.includes('integer') || lower === 'int4' || lower === 'int') return 'Int';
  if (lower.includes('boolean') || lower === 'bool') return 'Boolean';
  if (lower.includes('numeric') || lower.includes('decimal')) return 'Decimal';
  if (lower.includes('json')) return 'Json';
  if (lower.includes('timestamp') || lower === 'date') return 'DateTime';
  return 'String';
}

export function exportPrismaSchema(state: StudioDocumentState): string {
  const colsByTable = groupColumnsByTable(state.columns);
  const tableById = new Map<string, StudioTable>(state.tables.map((t) => [t.id, t]));
  const colById = new Map<string, StudioColumn>(state.columns.map((c) => [c.id, c]));

  const header = `generator client {\n  provider = "prisma-client-js"\n}\n\ndatasource db {\n  provider = "postgresql"\n  url      = env("DATABASE_URL")\n}`;
  const modelBlocks: string[] = [];

  for (const tbl of state.tables) {
    const modelName = toPascalCase(tbl.name);
    const cols = colsByTable.get(tbl.id) ?? [];
    const lines: string[] = [];

    for (const c of cols) {
      const prop = toCamelCase(c.name);
      const pType = mapPrismaType(c.type);
      const attrs: string[] = [];
      if (c.isPrimaryKey) attrs.push('@id');
      if (c.isUnique && !c.isPrimaryKey) attrs.push('@unique');
      if (prop !== c.name) attrs.push(`@map("${c.name}")`);
      if (c.type.toLowerCase().includes('uuid')) attrs.push('@db.Uuid');
      const opt = c.nullable && !c.isPrimaryKey ? '?' : '';
      lines.push(`  ${prop} ${pType}${opt}${attrs.length > 0 ? ` ${attrs.join(' ')}` : ''}`);
    }

    const outgoing = state.relations.filter((r) => r.sourceTableId === tbl.id);
    for (const rel of outgoing) {
      const tgt = tableById.get(rel.targetTableId);
      const srcCol = colById.get(rel.sourceColumnId);
      const tgtCol = colById.get(rel.targetColumnId);
      if (!tgt || !srcCol || !tgtCol) continue;
      lines.push(
        `  ${toCamelCase(tgt.name)}Ref ${toPascalCase(tgt.name)} @relation(fields: [${toCamelCase(srcCol.name)}], references: [${toCamelCase(tgtCol.name)}])`
      );
    }

    const tblIdxs = state.indexes.filter((i) => i.tableId === tbl.id);
    for (const idx of tblIdxs) {
      const fields = idx.columns.map(toCamelCase).join(', ');
      lines.push(`  ${idx.unique ? '@@unique' : '@@index'}([${fields}], map: "${idx.name}")`);
    }

    if (modelName.toLowerCase() !== tbl.name.toLowerCase() || tbl.name.includes('_')) {
      lines.push(`  @@map("${tbl.name}")`);
    }

    modelBlocks.push(`model ${modelName} {\n${lines.join('\n')}\n}`);
  }

  return `${header}\n\n${modelBlocks.join('\n\n')}\n`;
}

export function exportMermaidEr(state: StudioDocumentState): string {
  const colsByTable = groupColumnsByTable(state.columns);
  const tableById = new Map<string, StudioTable>(state.tables.map((t) => [t.id, t]));
  const lines: string[] = ['erDiagram'];

  for (const tbl of state.tables) {
    const cols = colsByTable.get(tbl.id) ?? [];
    lines.push(`  ${tbl.name} {`);
    for (const c of cols) {
      const cleanType = c.type.replace(/\s+/g, '_').replace(/[^a-zA-Z0-9_]/g, '');
      const marker = c.isPrimaryKey ? ' PK' : c.isUnique ? ' UK' : '';
      lines.push(`    ${cleanType} ${c.name}${marker}`);
    }
    lines.push('  }');
  }

  for (const rel of state.relations) {
    const srcTbl = tableById.get(rel.sourceTableId);
    const tgtTbl = tableById.get(rel.targetTableId);
    if (!srcTbl || !tgtTbl) continue;
    const arrow = rel.cardinality === '1:1' ? '||--||' : '||--o{';
    lines.push(`  ${tgtTbl.name} ${arrow} ${srcTbl.name} : "${rel.name}"`);
  }

  return `${lines.join('\n')}\n`;
}

export function exportJsonSnapshot(state: StudioDocumentState): string {
  return JSON.stringify(
    {
      format: 'quarry-schema-v1',
      exportedAt: new Date().toISOString(),
      meta: state.meta,
      tables: state.tables,
      columns: state.columns,
      relations: state.relations,
      indexes: state.indexes,
      policies: state.policies,
    },
    null,
    2
  );
}
