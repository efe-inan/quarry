import { computeAutoLayout } from '@/lib/canvas/layout';
import { stableEntityId } from '@/lib/crdt/doc';
import type {
  StudioColumn,
  StudioIndex,
  StudioPolicy,
  StudioRelation,
  StudioTable,
} from '@/lib/crdt/types';

export interface ParsedDdlResult {
  tables: StudioTable[];
  columns: StudioColumn[];
  relations: StudioRelation[];
  indexes: StudioIndex[];
  policies: StudioPolicy[];
  statementCount: number;
  warnings: string[];
}

export const SAMPLE_IMPORT_DDL = `CREATE TABLE public.organizations (
  id uuid PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.projects (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.deployments (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL,
  commit_sha text NOT NULL,
  region text NOT NULL,
  duration_ms integer,
  CONSTRAINT fk_deployments_project FOREIGN KEY (project_id) REFERENCES public.projects(id) ON DELETE CASCADE
);

CREATE INDEX idx_projects_org_status ON public.projects (org_id, status);
CREATE UNIQUE INDEX idx_deployments_project_sha ON public.deployments (project_id, commit_sha);

ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;

CREATE POLICY projects_org_isolation ON public.projects
  FOR SELECT TO authenticated
  USING (org_id = (current_setting('request.jwt.claims', true)::jsonb ->> 'org_id')::uuid);
`;

function unquoteIdent(raw: string): string {
  const parts = raw.trim().split('.');
  const last = parts[parts.length - 1] ?? raw;
  return last.replace(/^"|"$/g, '').replaceAll('""', '"').trim();
}

function splitStatements(sql: string): string[] {
  const out: string[] = [];
  let buf = '';
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i]!;
    const next = sql[i + 1] ?? '';

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        buf += '\n';
      }
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (inSingle) {
      buf += ch;
      if (ch === "'" && next === "'") {
        buf += next;
        i += 1;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      buf += ch;
      if (ch === '"' && next === '"') {
        buf += next;
        i += 1;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }

    if (ch === '-' && next === '-') {
      inLineComment = true;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 1;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      buf += ch;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      buf += ch;
      continue;
    }
    if (ch === ';') {
      const trimmed = buf.trim();
      if (trimmed) out.push(trimmed);
      buf = '';
      continue;
    }
    buf += ch;
  }

  const tail = buf.trim();
  if (tail) out.push(tail);
  return out;
}

function splitTopLevelCommas(body: string): string[] {
  const parts: string[] = [];
  let buf = '';
  let depth = 0;
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i]!;
    const next = body[i + 1] ?? '';

    if (inSingle) {
      buf += ch;
      if (ch === "'" && next === "'") {
        buf += next;
        i += 1;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      buf += ch;
      if (ch === '"' && next === '"') {
        buf += next;
        i += 1;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      buf += ch;
    } else if (ch === '"') {
      inDouble = true;
      buf += ch;
    } else if (ch === '(') {
      depth += 1;
      buf += ch;
    } else if (ch === ')') {
      depth = Math.max(0, depth - 1);
      buf += ch;
    } else if (ch === ',' && depth === 0) {
      const trimmed = buf.trim();
      if (trimmed) parts.push(trimmed);
      buf = '';
    } else {
      buf += ch;
    }
  }

  const tail = buf.trim();
  if (tail) parts.push(tail);
  return parts;
}

function extractBalancedParens(text: string, openIndex: number): { content: string; endIndex: number } | null {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;

  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text[i]!;
    const next = text[i + 1] ?? '';
    if (inSingle) {
      if (ch === "'" && next === "'") i += 1;
      else if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '"' && next === '"') i += 1;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) {
        return { content: text.slice(openIndex + 1, i), endIndex: i };
      }
    }
  }
  return null;
}

function normalizeMethod(raw?: string): StudioIndex['method'] {
  const lower = (raw ?? 'btree').toLowerCase();
  if (lower === 'hash' || lower === 'gin' || lower === 'gist') return lower;
  return 'btree';
}

function normalizeCommand(raw?: string): StudioPolicy['command'] {
  const upper = (raw ?? 'ALL').toUpperCase();
  if (upper === 'SELECT' || upper === 'INSERT' || upper === 'UPDATE' || upper === 'DELETE') {
    return upper;
  }
  return 'ALL';
}

function extractPolicyClause(stmt: string, keyword: 'USING' | 'WITH CHECK'): string | null {
  const regex = new RegExp(`\\b${keyword.replace(' ', '\\s+')}\\s*\\(`, 'i');
  const match = regex.exec(stmt);
  if (!match) return null;
  const openIdx = stmt.indexOf('(', match.index);
  if (openIdx === -1) return null;
  const extracted = extractBalancedParens(stmt, openIdx);
  return extracted ? extracted.content.trim() : null;
}

const CONSTRAINT_KEYWORDS = [
  'PRIMARY KEY',
  'NOT NULL',
  'NULL',
  'UNIQUE',
  'DEFAULT',
  'REFERENCES',
  'CHECK',
  'CONSTRAINT',
  'GENERATED',
];

function parseColumnDefinition(raw: string): {
  name: string;
  type: string;
  nullable: boolean;
  isPrimaryKey: boolean;
  isUnique: boolean;
  defaultExpr: string | null;
  ref?: { targetTable: string; targetColumn: string; onDelete: string };
} | null {
  const nameMatch = raw.match(/^("([^"]|"")+"|[a-zA-Z_][a-zA-Z0-9_]*)\s+([\s\S]+)$/);
  if (!nameMatch) return null;

  const name = unquoteIdent(nameMatch[1]!);
  const rest = nameMatch[3]!.trim();

  // Locate where type ends and column constraints begin.
  let constraintStart = rest.length;
  for (const kw of CONSTRAINT_KEYWORDS) {
    const regex = new RegExp(`\\b${kw.replace(' ', '\\s+')}\\b`, 'i');
    const m = regex.exec(rest);
    if (m && m.index < constraintStart) {
      constraintStart = m.index;
    }
  }

  const type = rest.slice(0, constraintStart).trim() || 'text';
  const constraints = rest.slice(constraintStart);

  const isPrimaryKey = /\bPRIMARY\s+KEY\b/i.test(constraints);
  const isUnique = /\bUNIQUE\b/i.test(constraints);
  const notNull = /\bNOT\s+NULL\b/i.test(constraints);
  const nullable = isPrimaryKey ? false : !notNull;

  let defaultExpr: string | null = null;
  const defaultMatch = constraints.match(/\bDEFAULT\s+/i);
  if (defaultMatch && defaultMatch.index !== undefined) {
    const tail = constraints.slice(defaultMatch.index + defaultMatch[0].length).trim();
    const nextKw = tail.search(/\b(PRIMARY\s+KEY|NOT\s+NULL|NULL|UNIQUE|REFERENCES|CHECK|CONSTRAINT)\b/i);
    defaultExpr = (nextKw === -1 ? tail : tail.slice(0, nextKw)).trim() || null;
  }

  let ref: { targetTable: string; targetColumn: string; onDelete: string } | undefined;
  const refMatch = constraints.match(
    /\bREFERENCES\s+("?(?:[a-zA-Z_][a-zA-Z0-9_]*\.)?[a-zA-Z_][a-zA-Z0-9_]*"?)\s*\(\s*("?[a-zA-Z_][a-zA-Z0-9_]*"?)\s*\)(?:\s+ON\s+DELETE\s+(CASCADE|SET\s+NULL|SET\s+DEFAULT|RESTRICT|NO\s+ACTION))?/i
  );
  if (refMatch) {
    ref = {
      targetTable: unquoteIdent(refMatch[1]!),
      targetColumn: unquoteIdent(refMatch[2]!),
      onDelete: (refMatch[3] ?? 'NO ACTION').toUpperCase().replace(/\s+/g, ' '),
    };
  }

  return { name, type, nullable, isPrimaryKey, isUnique, defaultExpr, ref };
}

export function parsePostgresDdl(sql: string): ParsedDdlResult {
  const statements = splitStatements(sql);
  const tables: StudioTable[] = [];
  const columns: StudioColumn[] = [];
  const pendingFks: Array<{
    name: string;
    sourceTable: string;
    sourceColumn: string;
    targetTable: string;
    targetColumn: string;
    onDelete: string;
  }> = [];
  const indexes: StudioIndex[] = [];
  const policies: StudioPolicy[] = [];
  const warnings: string[] = [];

  const tableByName = new Map<string, StudioTable>();

  for (const stmt of statements) {
    // CREATE TABLE
    const createTableMatch = stmt.match(
      /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:"?[a-zA-Z_][a-zA-Z0-9_]*"?\.)?"?[a-zA-Z_][a-zA-Z0-9_]*"?)\s*\(/i
    );
    if (createTableMatch) {
      const tableName = unquoteIdent(createTableMatch[1]!);
      const openIdx = stmt.indexOf('(');
      const bodyExtracted = extractBalancedParens(stmt, openIdx);
      if (!bodyExtracted) {
        warnings.push(`Could not parse body for table "${tableName}".`);
        continue;
      }

      const tableId = stableEntityId('tbl', `ddl:${tableName}`);
      const table: StudioTable = {
        id: tableId,
        name: tableName,
        schema: 'public',
        x: 72,
        y: 72,
        rlsEnabled: false,
        forceRls: false,
        comment: '',
      };
      tables.push(table);
      tableByName.set(tableName, table);

      const items = splitTopLevelCommas(bodyExtracted.content);
      let ordinal = 1;

      for (const item of items) {
        // Table-level PRIMARY KEY
        const pkMatch = item.match(/^(?:CONSTRAINT\s+"?[a-zA-Z0-9_]+"?\s+)?PRIMARY\s+KEY\s*\(([^)]+)\)/i);
        if (pkMatch) {
          const pkCols = pkMatch[1]!.split(',').map(unquoteIdent);
          for (const col of columns) {
            if (col.tableId === tableId && pkCols.includes(col.name)) {
              col.isPrimaryKey = true;
              col.nullable = false;
            }
          }
          continue;
        }

        // Table-level UNIQUE
        const uqMatch = item.match(/^(?:CONSTRAINT\s+"?[a-zA-Z0-9_]+"?\s+)?UNIQUE\s*\(([^)]+)\)/i);
        if (uqMatch) {
          const uqCols = uqMatch[1]!.split(',').map(unquoteIdent);
          if (uqCols.length === 1) {
            const col = columns.find((c) => c.tableId === tableId && c.name === uqCols[0]);
            if (col) col.isUnique = true;
          }
          continue;
        }

        // Table-level FOREIGN KEY
        const fkMatch = item.match(
          /^(?:CONSTRAINT\s+("?[a-zA-Z0-9_]+"?)\s+)?FOREIGN\s+KEY\s*\(([^)]+)\)\s+REFERENCES\s+((?:"?[a-zA-Z0-9_]+"?\.)?"?[a-zA-Z0-9_]+"?)\s*\(([^)]+)\)(?:\s+ON\s+DELETE\s+(CASCADE|SET\s+NULL|SET\s+DEFAULT|RESTRICT|NO\s+ACTION))?/i
        );
        if (fkMatch) {
          const srcCol = unquoteIdent(fkMatch[2]!.split(',')[0]!);
          const tgtTable = unquoteIdent(fkMatch[3]!);
          const tgtCol = unquoteIdent(fkMatch[4]!.split(',')[0]!);
          pendingFks.push({
            name: fkMatch[1] ? unquoteIdent(fkMatch[1]) : `fk_${tableName}_${srcCol}`,
            sourceTable: tableName,
            sourceColumn: srcCol,
            targetTable: tgtTable,
            targetColumn: tgtCol,
            onDelete: (fkMatch[5] ?? 'NO ACTION').toUpperCase().replace(/\s+/g, ' '),
          });
          continue;
        }

        if (/^(?:CONSTRAINT\s+|CHECK\s*\()/i.test(item)) {
          continue;
        }

        const parsedCol = parseColumnDefinition(item);
        if (!parsedCol) {
          warnings.push(`Skipped unrecognized clause in "${tableName}": ${item.slice(0, 60)}`);
          continue;
        }

        const colId = stableEntityId('col', `ddl:${tableName}.${parsedCol.name}`);
        columns.push({
          id: colId,
          tableId,
          name: parsedCol.name,
          type: parsedCol.type,
          nullable: parsedCol.nullable,
          defaultExpr: parsedCol.defaultExpr,
          isPrimaryKey: parsedCol.isPrimaryKey,
          isUnique: parsedCol.isUnique,
          ordinal: ordinal++,
        });

        if (parsedCol.ref) {
          pendingFks.push({
            name: `fk_${tableName}_${parsedCol.name}`,
            sourceTable: tableName,
            sourceColumn: parsedCol.name,
            targetTable: parsedCol.ref.targetTable,
            targetColumn: parsedCol.ref.targetColumn,
            onDelete: parsedCol.ref.onDelete,
          });
        }
      }
      continue;
    }

    // ALTER TABLE ... ENABLE ROW LEVEL SECURITY
    const rlsMatch = stmt.match(
      /^ALTER\s+TABLE\s+(?:ONLY\s+)?((?:"?[a-zA-Z0-9_]+"?\.)?"?[a-zA-Z0-9_]+"?)\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY/i
    );
    if (rlsMatch) {
      const tbl = tableByName.get(unquoteIdent(rlsMatch[1]!));
      if (tbl) tbl.rlsEnabled = true;
      continue;
    }

    // ALTER TABLE ... ADD [CONSTRAINT ...] FOREIGN KEY
    const alterFkMatch = stmt.match(
      /^ALTER\s+TABLE\s+(?:ONLY\s+)?((?:"?[a-zA-Z0-9_]+"?\.)?"?[a-zA-Z0-9_]+"?)\s+ADD\s+(?:CONSTRAINT\s+("?[a-zA-Z0-9_]+"?)\s+)?FOREIGN\s+KEY\s*\(([^)]+)\)\s+REFERENCES\s+((?:"?[a-zA-Z0-9_]+"?\.)?"?[a-zA-Z0-9_]+"?)\s*\(([^)]+)\)(?:\s+ON\s+DELETE\s+(CASCADE|SET\s+NULL|SET\s+DEFAULT|RESTRICT|NO\s+ACTION))?/i
    );
    if (alterFkMatch) {
      const srcTable = unquoteIdent(alterFkMatch[1]!);
      const srcCol = unquoteIdent(alterFkMatch[3]!.split(',')[0]!);
      const tgtTable = unquoteIdent(alterFkMatch[4]!);
      const tgtCol = unquoteIdent(alterFkMatch[5]!.split(',')[0]!);
      pendingFks.push({
        name: alterFkMatch[2] ? unquoteIdent(alterFkMatch[2]) : `fk_${srcTable}_${srcCol}`,
        sourceTable: srcTable,
        sourceColumn: srcCol,
        targetTable: tgtTable,
        targetColumn: tgtCol,
        onDelete: (alterFkMatch[6] ?? 'NO ACTION').toUpperCase().replace(/\s+/g, ' '),
      });
      continue;
    }

    // CREATE [UNIQUE] INDEX
    const idxMatch = stmt.match(
      /^CREATE\s+(UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?("?[a-zA-Z0-9_]+"?)\s+ON\s+((?:"?[a-zA-Z0-9_]+"?\.)?"?[a-zA-Z0-9_]+"?)(?:\s+USING\s+([a-zA-Z]+))?\s*\(([^)]+)\)/i
    );
    if (idxMatch) {
      const idxName = unquoteIdent(idxMatch[2]!);
      const tblName = unquoteIdent(idxMatch[3]!);
      const tbl = tableByName.get(tblName);
      if (tbl) {
        const cols = idxMatch[5]!
          .split(',')
          .map((part) => part.trim().replace(/\s+(ASC|DESC|NULLS\s+FIRST|NULLS\s+LAST)$/i, ''))
          .map(unquoteIdent)
          .filter(Boolean);
        indexes.push({
          id: stableEntityId('idx', `ddl:${tblName}.${idxName}`),
          tableId: tbl.id,
          name: idxName,
          columns: cols,
          unique: Boolean(idxMatch[1]),
          method: normalizeMethod(idxMatch[4]),
        });
      }
      continue;
    }

    // CREATE POLICY
    const polMatch = stmt.match(
      /^CREATE\s+POLICY\s+("?[a-zA-Z0-9_]+"?)\s+ON\s+((?:"?[a-zA-Z0-9_]+"?\.)?"?[a-zA-Z0-9_]+"?)(?:\s+FOR\s+(ALL|SELECT|INSERT|UPDATE|DELETE))?(?:\s+TO\s+([a-zA-Z0-9_,\s"]+))?/i
    );
    if (polMatch) {
      const polName = unquoteIdent(polMatch[1]!);
      const tblName = unquoteIdent(polMatch[2]!);
      const tbl = tableByName.get(tblName);
      if (tbl) {
        const rawRoles = polMatch[4]
          ? polMatch[4]
              .replace(/\b(USING|WITH)\b[\s\S]*$/i, '')
              .split(',')
              .map(unquoteIdent)
              .filter(Boolean)
          : ['public'];

        policies.push({
          id: stableEntityId('pol', `ddl:${tblName}.${polName}`),
          tableId: tbl.id,
          name: polName,
          command: normalizeCommand(polMatch[3]),
          roles: rawRoles,
          usingExpr: extractPolicyClause(stmt, 'USING'),
          withCheckExpr: extractPolicyClause(stmt, 'WITH CHECK'),
          enabled: true,
        });
      }
    }
  }

  // Resolve foreign keys against parsed tables/columns.
  const relations: StudioRelation[] = [];
  for (const fk of pendingFks) {
    const srcTbl = tableByName.get(fk.sourceTable);
    const tgtTbl = tableByName.get(fk.targetTable);
    if (!srcTbl || !tgtTbl) {
      warnings.push(`Unresolved FK "${fk.name}": missing table.`);
      continue;
    }
    const srcCol = columns.find((c) => c.tableId === srcTbl.id && c.name === fk.sourceColumn);
    const tgtCol = columns.find((c) => c.tableId === tgtTbl.id && c.name === fk.targetColumn);
    if (!srcCol || !tgtCol) {
      warnings.push(`Unresolved FK "${fk.name}": missing column.`);
      continue;
    }
    relations.push({
      id: stableEntityId('rel', `ddl:${fk.sourceTable}.${fk.name}`),
      name: fk.name,
      sourceTableId: srcTbl.id,
      sourceColumnId: srcCol.id,
      targetTableId: tgtTbl.id,
      targetColumnId: tgtCol.id,
      cardinality: '1:N',
      onDelete: fk.onDelete,
      onUpdate: 'NO ACTION',
    });
  }

  const positions = computeAutoLayout(tables, columns, relations);
  for (const t of tables) {
    const pos = positions[t.id];
    if (pos) {
      t.x = pos.x;
      t.y = pos.y;
    }
  }

  return {
    tables,
    columns,
    relations,
    indexes,
    policies,
    statementCount: statements.length,
    warnings,
  };
}
