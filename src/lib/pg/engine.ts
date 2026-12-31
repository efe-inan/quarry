import type { PGlite } from '@electric-sql/pglite';
import { RLS_PERSONAS } from './personas';
import { getPreset } from './presets';
import { BOOTSTRAP_ROLES_SQL, quoteIdent } from './presets/shared';
import type {
  BootProgressMessage,
  ExplainResultPayload,
  ExplainRoot,
  IntrospectedColumn,
  IntrospectedForeignKey,
  IntrospectedIndex,
  IntrospectedPolicy,
  IntrospectedSchema,
  IntrospectedTable,
  PresetId,
  QueryResultPayload,
  RlsInspectPayload,
  RlsPersonaId,
  RlsSummaryEntry,
} from './types';

const DEFAULT_MAX_ROWS = 500;
const HARD_MAX_ROWS = 500;
const MAX_CELL_BYTES = 4096;
const DEFAULT_TIMEOUT_MS = 5000;
const MAX_TIMEOUT_MS = 15000;

export type BootProgressCallback = (event: BootProgressMessage) => void;

export class QuarryEngineError extends Error {
  readonly code: string;
  readonly detail?: string;
  readonly position?: string;

  constructor(code: string, message: string, detail?: string, position?: string) {
    super(message);
    this.name = 'QuarryEngineError';
    this.code = code;
    this.detail = detail;
    this.position = position;
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.floor(value)));
}

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

function truncateUtf8(str: string, maxBytes: number): string {
  const bytes = utf8Encoder.encode(str);
  if (bytes.length <= maxBytes) return str;
  const sliced = utf8Decoder.decode(bytes.slice(0, maxBytes)).replace(/\uFFFD$/, '');
  return `${sliced}…[truncated]`;
}

function truncateCell(value: unknown): unknown {
  if (typeof value === 'string') {
    return truncateUtf8(value, MAX_CELL_BYTES);
  }
  if (value instanceof Uint8Array) {
    const preview = Array.from(value.slice(0, 32))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return `\\x${preview}${value.length > 32 ? '…' : ''}`;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (value !== null && typeof value === 'object') {
    try {
      const json = JSON.stringify(value);
      return utf8Encoder.encode(json).length <= MAX_CELL_BYTES
        ? value
        : truncateUtf8(json, MAX_CELL_BYTES);
    } catch {
      return '[unserializable]';
    }
  }
  return value;
}

function stripSqlCommentsAndStrings(sql: string): string {
  let out = '';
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
        out += '\n';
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
      if (ch === "'" && next === "'") i += 1;
      else if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '"' && next === '"') i += 1;
      else if (ch === '"') inDouble = false;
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
      out += ' ';
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      out += ' ';
      continue;
    }
    out += ch;
  }
  return out;
}

function inferSqlCommand(sql: string): string {
  const cleaned = stripSqlCommentsAndStrings(sql).trim();
  const match = cleaned.match(/^([a-zA-Z]+)/);
  return match?.[1] ? match[1].toUpperCase() : 'QUERY';
}

function hasRoleEscapeAttempt(sql: string): boolean {
  const cleaned = stripSqlCommentsAndStrings(sql);
  return /\b(RESET\s+ROLE|SET\s+(?:LOCAL\s+|SESSION\s+)?ROLE|SET\s+SESSION\s+AUTHORIZATION)\b/i.test(
    cleaned
  );
}

function normalizeRow(row: Record<string, unknown>): Record<string, unknown> {
  const normalized: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(row)) {
    normalized[key] = truncateCell(val);
  }
  return normalized;
}

/**
 * Strips trailing whitespace and a single trailing semicolon, rejecting empty
 * inputs and multi-statement SQL strings outside quotes/comments.
 */
export function normalizeSingleStatement(rawSql: string): string {
  const sql = rawSql.trim();
  if (!sql) {
    throw new QuarryEngineError('EMPTY_SQL', 'SQL statement cannot be empty.');
  }

  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;
  const semicolons: number[] = [];

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i]!;
    const next = sql[i + 1] ?? '';

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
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
      if (ch === "'" && next === "'") {
        i += 1;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === '"' && next === '"') {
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
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === ';') {
      semicolons.push(i);
    }
  }

  if (semicolons.length > 1) {
    throw new QuarryEngineError(
      'MULTI_STATEMENT_NOT_ALLOWED',
      'EXPLAIN accepts a single SQL statement at a time.'
    );
  }

  if (semicolons.length === 1) {
    const idx = semicolons[0]!;
    const trailing = sql.slice(idx + 1).trim();
    if (trailing.length > 0 && !trailing.startsWith('--')) {
      throw new QuarryEngineError(
        'MULTI_STATEMENT_NOT_ALLOWED',
        'EXPLAIN accepts a single SQL statement at a time.'
      );
    }
    return sql.slice(0, idx).trim();
  }

  return sql;
}

function buildPersonaSqlPreview(personaId: RlsPersonaId, table: string): string {
  const persona = RLS_PERSONAS[personaId];
  const quotedTable = `"public".${quoteIdent(table)}`;
  const lines = ['BEGIN;', "SET LOCAL statement_timeout = '5000ms';"];
  if (persona.jwtClaims) {
    lines.push(
      `SELECT set_config('request.jwt.claims', '${JSON.stringify(persona.jwtClaims)}', true);`
    );
  }
  if (!persona.bypassRls) {
    lines.push(`SET LOCAL ROLE ${persona.pgRole};`);
  }
  lines.push(`SELECT count(*)::int AS visible_count FROM ${quotedTable};`);
  lines.push(`SELECT * FROM ${quotedTable} LIMIT 25;`);
  lines.push('ROLLBACK;');
  return lines.join('\n');
}

function toStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw === 'string' && raw.startsWith('{') && raw.endsWith('}')) {
    const inner = raw.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(',').map((item) => item.replace(/^"|"$/g, ''));
  }
  return [];
}

function parseIndexColumns(indexDef: string): string[] {
  const match = indexDef.match(/\(([^)]+)\)/);
  if (!match || !match[1]) return [];
  return match[1]
    .split(',')
    .map((part) => part.trim().replaceAll('"', ''))
    .filter(Boolean);
}

export class QuarryPgEngine {
  private readonly db: PGlite;

  constructor(db: PGlite) {
    this.db = db;
  }

  async boot(
    presetId: PresetId,
    onProgress?: BootProgressCallback
  ): Promise<IntrospectedSchema> {
    const preset = getPreset(presetId);

    onProgress?.({
      type: 'BOOT_PROGRESS',
      stage: 'schema_mount',
      percent: 30,
      detail: `Mounting ${preset.name} schema`,
    });

    await this.db.exec('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
    await this.db.exec(BOOTSTRAP_ROLES_SQL);

    if (preset.schemaSql.trim().length > 0) {
      await this.db.exec(preset.schemaSql);
    }

    onProgress?.({
      type: 'BOOT_PROGRESS',
      stage: 'seed_rows',
      percent: 60,
      detail: `Seeding ${preset.name} rows`,
    });

    await preset.seed(this.db);

    onProgress?.({
      type: 'BOOT_PROGRESS',
      stage: 'analyze_stats',
      percent: 85,
      detail: 'Running ANALYZE for planner statistics',
    });

    await this.db.exec('ANALYZE;');

    const stats = await this.introspect();

    onProgress?.({
      type: 'BOOT_PROGRESS',
      stage: 'ready',
      percent: 100,
      detail: `${stats.tables.length} tables, ${stats.totalRows} rows ready`,
    });

    return stats;
  }

  async reset(
    presetId: PresetId,
    onProgress?: BootProgressCallback
  ): Promise<IntrospectedSchema> {
    return this.boot(presetId, onProgress);
  }

  async query(input: {
    sql: string;
    params?: unknown[];
    maxRows?: number;
    timeoutMs?: number;
    role?: RlsPersonaId;
  }): Promise<QueryResultPayload> {
    const maxRows = clamp(input.maxRows ?? DEFAULT_MAX_ROWS, 1, HARD_MAX_ROWS);
    const timeoutMs = clamp(input.timeoutMs ?? DEFAULT_TIMEOUT_MS, 100, MAX_TIMEOUT_MS);
    const roleId = input.role ?? 'postgres';
    const persona = RLS_PERSONAS[roleId];

    const start = performance.now();

    if (!persona.bypassRls) {
      if (hasRoleEscapeAttempt(input.sql)) {
        throw new QuarryEngineError(
          'ROLE_ESCAPE_BLOCKED',
          'Role-switching statements (RESET ROLE / SET ROLE / SET SESSION AUTHORIZATION) are blocked while simulating an RLS persona.'
        );
      }

      let result: Awaited<ReturnType<PGlite['query']>>;
      await this.db.exec('BEGIN;');
      try {
        await this.db.exec(`SET LOCAL statement_timeout = '${timeoutMs}ms';`);
        if (persona.jwtClaims) {
          await this.db.query(`SELECT set_config('request.jwt.claims', $1, true);`, [
            JSON.stringify(persona.jwtClaims),
          ]);
        }
        await this.db.exec(`SET LOCAL ROLE ${persona.pgRole};`);
        result = await this.db.query(input.sql, input.params);
      } finally {
        await this.db.exec('ROLLBACK;').catch(() => {});
      }

      const durationMs = performance.now() - start;
      const allRows = result.rows as Array<Record<string, unknown>>;
      const truncated = allRows.length > maxRows;

      return {
        columns: result.fields.map((f) => ({
          name: f.name,
          dataTypeId: f.dataTypeID,
        })),
        rows: allRows.slice(0, maxRows).map(normalizeRow),
        rowCount: allRows.length,
        truncated,
        command: inferSqlCommand(input.sql),
        durationMs,
      };
    }

    await this.db.exec(`SET statement_timeout = '${timeoutMs}ms';`);
    try {
      const result = await this.db.query(input.sql, input.params);
      const durationMs = performance.now() - start;
      const allRows = result.rows as Array<Record<string, unknown>>;
      const truncated = allRows.length > maxRows;

      return {
        columns: result.fields.map((f) => ({
          name: f.name,
          dataTypeId: f.dataTypeID,
        })),
        rows: allRows.slice(0, maxRows).map(normalizeRow),
        rowCount: allRows.length,
        truncated,
        command: inferSqlCommand(input.sql),
        durationMs,
      };
    } finally {
      await this.db.exec('RESET statement_timeout;').catch(() => {});
    }
  }

  async explain(input: {
    sql: string;
    timeoutMs?: number;
    role?: RlsPersonaId;
  }): Promise<ExplainResultPayload> {
    const cleanSql = normalizeSingleStatement(input.sql);
    const timeoutMs = clamp(input.timeoutMs ?? DEFAULT_TIMEOUT_MS, 100, MAX_TIMEOUT_MS);
    const persona = RLS_PERSONAS[input.role ?? 'postgres'];

    await this.db.exec('BEGIN;');
    try {
      await this.db.exec(`SET LOCAL statement_timeout = '${timeoutMs}ms';`);
      if (!persona.bypassRls) {
        if (persona.jwtClaims) {
          await this.db.query(`SELECT set_config('request.jwt.claims', $1, true);`, [
            JSON.stringify(persona.jwtClaims),
          ]);
        }
        await this.db.exec(`SET LOCAL ROLE ${persona.pgRole};`);
      }

      const res = await this.db.query<{ 'QUERY PLAN': ExplainRoot[] }>(
        `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${cleanSql}`
      );
      const rawPlan = res.rows[0]?.['QUERY PLAN'];
      const planJson = Array.isArray(rawPlan) ? rawPlan : [];
      const firstRoot = planJson[0];

      return {
        planJson,
        executionTimeMs: Number(firstRoot?.['Execution Time'] ?? 0),
        planningTimeMs: Number(firstRoot?.['Planning Time'] ?? 0),
        rawSql: cleanSql,
      };
    } finally {
      await this.db.exec('ROLLBACK;').catch(() => {});
    }
  }

  async applyDdl(input: {
    statements: string[];
    runAnalyze?: boolean;
  }): Promise<{ appliedCount: number; stats: IntrospectedSchema }> {
    const statements = input.statements.map((s) => s.trim()).filter(Boolean);
    const hasNonTxStmt = statements.some((s) => /\b(CONCURRENTLY|VACUUM)\b/i.test(s));

    if (hasNonTxStmt) {
      await this.db.exec(`SET statement_timeout = '${MAX_TIMEOUT_MS}ms';`);
      try {
        for (const stmt of statements) {
          await this.db.exec(stmt);
        }
        if (input.runAnalyze !== false) {
          await this.db.exec('ANALYZE;');
        }
      } finally {
        await this.db.exec('RESET statement_timeout;').catch(() => {});
      }
    } else if (statements.length > 0) {
      await this.db.exec('BEGIN;');
      try {
        await this.db.exec(`SET LOCAL statement_timeout = '${MAX_TIMEOUT_MS}ms';`);
        for (const stmt of statements) {
          await this.db.exec(stmt);
        }
        if (input.runAnalyze !== false) {
          await this.db.exec('ANALYZE;');
        }
        await this.db.exec('COMMIT;');
      } catch (err) {
        await this.db.exec('ROLLBACK;').catch(() => {});
        throw err;
      }
    }

    const stats = await this.introspect();
    return { appliedCount: statements.length, stats };
  }

  async importDdl(sql: string): Promise<IntrospectedSchema> {
    const trimmed = sql.trim();
    if (!trimmed) {
      throw new QuarryEngineError('EMPTY_DDL', 'DDL SQL cannot be empty.');
    }

    await this.db.exec(`SET statement_timeout = '${MAX_TIMEOUT_MS}ms';`);
    try {
      await this.db.exec('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
      await this.db.exec(BOOTSTRAP_ROLES_SQL);
      await this.db.exec(trimmed);
      await this.db.exec(
        'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon, authenticated;'
      );
      await this.db.exec('ANALYZE;');
    } finally {
      await this.db.exec('RESET statement_timeout;').catch(() => {});
    }

    return this.introspect();
  }

  async introspect(): Promise<IntrospectedSchema> {
    const tablesRes = await this.db.query<{
      name: string;
      rls_enabled: boolean;
      force_rls: boolean;
    }>(`
      SELECT
        c.relname AS name,
        c.relrowsecurity AS rls_enabled,
        c.relforcerowsecurity AS force_rls
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relkind IN ('r', 'p')
      ORDER BY c.relname;
    `);

    const colsRes = await this.db.query<{
      table_name: string;
      col_name: string;
      col_type: string;
      not_null: boolean;
      default_expr: string | null;
      ordinal: number;
      is_pk: boolean;
      is_unique: boolean;
    }>(`
      SELECT
        c.relname AS table_name,
        a.attname AS col_name,
        pg_catalog.format_type(a.atttypid, a.atttypmod) AS col_type,
        a.attnotnull AS not_null,
        pg_get_expr(ad.adbin, ad.adrelid) AS default_expr,
        a.attnum::int AS ordinal,
        EXISTS (
          SELECT 1 FROM pg_constraint con
          WHERE con.conrelid = c.oid
            AND con.contype = 'p'
            AND a.attnum = ANY(con.conkey)
        ) AS is_pk,
        EXISTS (
          SELECT 1 FROM pg_constraint con
          WHERE con.conrelid = c.oid
            AND con.contype = 'u'
            AND array_length(con.conkey, 1) = 1
            AND a.attnum = ANY(con.conkey)
        ) AS is_unique
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      LEFT JOIN pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
      WHERE n.nspname = 'public'
        AND c.relkind IN ('r', 'p')
        AND a.attnum > 0
        AND NOT a.attisdropped
      ORDER BY c.relname, a.attnum;
    `);

    const fksRes = await this.db.query<{
      name: string;
      source_table: string;
      source_column: string;
      target_table: string;
      target_column: string;
      on_delete: string;
      on_update: string;
    }>(`
      SELECT
        con.conname AS name,
        src.relname AS source_table,
        sa.attname AS source_column,
        tgt.relname AS target_table,
        ta.attname AS target_column,
        con.confdeltype::text AS on_delete,
        con.confupdtype::text AS on_update
      FROM pg_constraint con
      JOIN pg_class src ON src.oid = con.conrelid
      JOIN pg_namespace sn ON sn.oid = src.relnamespace
      JOIN pg_class tgt ON tgt.oid = con.confrelid
      JOIN pg_attribute sa ON sa.attrelid = src.oid AND sa.attnum = con.conkey[1]
      JOIN pg_attribute ta ON ta.attrelid = tgt.oid AND ta.attnum = con.confkey[1]
      WHERE sn.nspname = 'public'
        AND con.contype = 'f'
      ORDER BY src.relname, con.conname;
    `);

    const idxRes = await this.db.query<{
      table_name: string;
      index_name: string;
      is_unique: boolean;
      method: string;
      definition: string;
    }>(`
      SELECT
        t.relname AS table_name,
        i.relname AS index_name,
        ix.indisunique AS is_unique,
        am.amname AS method,
        pg_get_indexdef(i.oid) AS definition
      FROM pg_index ix
      JOIN pg_class t ON t.oid = ix.indrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      JOIN pg_class i ON i.oid = ix.indexrelid
      JOIN pg_am am ON am.oid = i.relam
      WHERE n.nspname = 'public'
        AND t.relkind IN ('r', 'p')
      ORDER BY t.relname, i.relname;
    `);

    const polRes = await this.db.query<{
      table_name: string;
      policy_name: string;
      command: string;
      roles: unknown;
      permissive: string;
      using_expr: string | null;
      with_check_expr: string | null;
    }>(`
      SELECT
        tablename AS table_name,
        policyname AS policy_name,
        cmd AS command,
        roles,
        permissive,
        qual AS using_expr,
        with_check AS with_check_expr
      FROM pg_policies
      WHERE schemaname = 'public'
      ORDER BY tablename, policyname;
    `);

    const fkActionMap: Record<string, string> = {
      a: 'NO ACTION',
      r: 'RESTRICT',
      c: 'CASCADE',
      n: 'SET NULL',
      d: 'SET DEFAULT',
    };

    const colsByTable = new Map<string, IntrospectedColumn[]>();
    for (const row of colsRes.rows) {
      const list = colsByTable.get(row.table_name) ?? [];
      list.push({
        name: row.col_name,
        type: row.col_type,
        nullable: !row.not_null,
        defaultExpr: row.default_expr,
        isPrimaryKey: row.is_pk,
        isUnique: row.is_unique,
        ordinal: row.ordinal,
      });
      colsByTable.set(row.table_name, list);
    }

    const fksByTable = new Map<string, IntrospectedForeignKey[]>();
    for (const row of fksRes.rows) {
      const list = fksByTable.get(row.source_table) ?? [];
      list.push({
        name: row.name,
        sourceTable: row.source_table,
        sourceColumn: row.source_column,
        targetTable: row.target_table,
        targetColumn: row.target_column,
        onDelete: fkActionMap[row.on_delete] ?? 'NO ACTION',
        onUpdate: fkActionMap[row.on_update] ?? 'NO ACTION',
      });
      fksByTable.set(row.source_table, list);
    }

    const idxByTable = new Map<string, IntrospectedIndex[]>();
    for (const row of idxRes.rows) {
      const list = idxByTable.get(row.table_name) ?? [];
      list.push({
        name: row.index_name,
        table: row.table_name,
        columns: parseIndexColumns(row.definition),
        unique: row.is_unique,
        method: row.method,
        definition: row.definition,
      });
      idxByTable.set(row.table_name, list);
    }

    const polByTable = new Map<string, IntrospectedPolicy[]>();
    for (const row of polRes.rows) {
      const list = polByTable.get(row.table_name) ?? [];
      list.push({
        name: row.policy_name,
        table: row.table_name,
        command: row.command,
        roles: toStringArray(row.roles),
        permissive: row.permissive,
        usingExpr: row.using_expr,
        withCheckExpr: row.with_check_expr,
      });
      polByTable.set(row.table_name, list);
    }

    const tables: IntrospectedTable[] = [];
    let totalRows = 0;

    for (const t of tablesRes.rows) {
      const countRes = await this.db.query<{ cnt: number }>(
        `SELECT count(*)::int AS cnt FROM "public".${quoteIdent(t.name)};`
      );
      const rowCount = Number(countRes.rows[0]?.cnt ?? 0);
      totalRows += rowCount;

      tables.push({
        name: t.name,
        schema: 'public',
        rowCount,
        rlsEnabled: t.rls_enabled,
        forceRls: t.force_rls,
        columns: colsByTable.get(t.name) ?? [],
        foreignKeys: fksByTable.get(t.name) ?? [],
        indexes: idxByTable.get(t.name) ?? [],
        policies: polByTable.get(t.name) ?? [],
      });
    }

    return {
      tables,
      totalRows,
      introspectedAt: Date.now(),
    };
  }

  private async getSingleTableMeta(table: string): Promise<{
    pkCol: string | null;
    policies: IntrospectedPolicy[];
  }> {
    const existsRes = await this.db.query<{ oid: number }>(
      `SELECT c.oid
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public'
         AND c.relkind IN ('r', 'p')
         AND c.relname = $1;`,
      [table]
    );
    const tableOid = existsRes.rows[0]?.oid;
    if (!tableOid) {
      throw new QuarryEngineError(
        'INVALID_TABLE',
        `Table "public"."${table}" does not exist.`
      );
    }

    const pkRes = await this.db.query<{ col_name: string }>(
      `SELECT a.attname AS col_name
       FROM pg_constraint con
       JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = con.conkey[1]
       WHERE con.conrelid = $1
         AND con.contype = 'p'
       LIMIT 1;`,
      [tableOid]
    );

    const polRes = await this.db.query<{
      policy_name: string;
      command: string;
      roles: unknown;
      permissive: string;
      using_expr: string | null;
      with_check_expr: string | null;
    }>(
      `SELECT
         policyname AS policy_name,
         cmd AS command,
         roles,
         permissive,
         qual AS using_expr,
         with_check AS with_check_expr
       FROM pg_policies
       WHERE schemaname = 'public' AND tablename = $1
       ORDER BY policyname;`,
      [table]
    );

    return {
      pkCol: pkRes.rows[0]?.col_name ?? null,
      policies: polRes.rows.map((row) => ({
        name: row.policy_name,
        table,
        command: row.command,
        roles: toStringArray(row.roles),
        permissive: row.permissive,
        usingExpr: row.using_expr,
        withCheckExpr: row.with_check_expr,
      })),
    };
  }

  async inspectRls(input: {
    table: string;
    persona: RlsPersonaId;
    sampleLimit?: number;
  }): Promise<RlsInspectPayload> {
    const tableMeta = await this.getSingleTableMeta(input.table);
    const persona = RLS_PERSONAS[input.persona];
    const sampleLimit = clamp(input.sampleLimit ?? 25, 1, 100);
    const quotedTable = `"public".${quoteIdent(input.table)}`;
    const pkCol = tableMeta.pkCol;
    const orderClause = pkCol ? ` ORDER BY ${quoteIdent(pkCol)}` : '';

    const totalRes = await this.db.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM ${quotedTable};`
    );
    const totalRows = Number(totalRes.rows[0]?.cnt ?? 0);

    let visibleRows = totalRows;
    let visibleSampleRows: Array<Record<string, unknown>> = [];
    let visibleCtids: string[] = [];

    if (persona.bypassRls) {
      const allSampleRes = await this.db.query<Record<string, unknown>>(
        `SELECT * FROM ${quotedTable}${orderClause} LIMIT ${sampleLimit};`
      );
      visibleSampleRows = allSampleRes.rows;
    } else {
      await this.db.exec('BEGIN;');
      try {
        await this.db.exec(`SET LOCAL statement_timeout = '${DEFAULT_TIMEOUT_MS}ms';`);
        if (persona.jwtClaims) {
          await this.db.query(`SELECT set_config('request.jwt.claims', $1, true);`, [
            JSON.stringify(persona.jwtClaims),
          ]);
        }
        await this.db.exec(`SET LOCAL ROLE ${persona.pgRole};`);

        const visCountRes = await this.db.query<{ cnt: number }>(
          `SELECT count(*)::int AS cnt FROM ${quotedTable};`
        );
        visibleRows = Number(visCountRes.rows[0]?.cnt ?? 0);

        const visSampleRes = await this.db.query<Record<string, unknown>>(
          `SELECT * FROM ${quotedTable}${orderClause} LIMIT ${sampleLimit};`
        );
        visibleSampleRows = visSampleRes.rows;

        if (visibleRows > 0 && visibleRows < totalRows) {
          const visCtidRes = await this.db.query<{ _ctid: string }>(
            `SELECT ctid::text AS _ctid FROM ${quotedTable};`
          );
          visibleCtids = visCtidRes.rows.map((r) => r._ctid);
        }
      } finally {
        await this.db.exec('ROLLBACK;').catch(() => {});
      }
    }

    const blockedRows = Math.max(0, totalRows - visibleRows);
    let blockedSampleRows: Array<Record<string, unknown>> = [];

    if (!persona.bypassRls && blockedRows > 0) {
      if (visibleRows === 0 || visibleCtids.length === 0) {
        const res = await this.db.query<Record<string, unknown>>(
          `SELECT * FROM ${quotedTable}${orderClause} LIMIT ${sampleLimit};`
        );
        blockedSampleRows = res.rows;
      } else {
        const res = await this.db.query<Record<string, unknown>>(
          `SELECT * FROM ${quotedTable} WHERE NOT (ctid::text = ANY($1::text[]))${orderClause} LIMIT ${sampleLimit};`,
          [visibleCtids]
        );
        blockedSampleRows = res.rows;
      }
    }

    return {
      table: input.table,
      persona: input.persona,
      roleApplied: persona.pgRole,
      jwtClaims: persona.jwtClaims,
      totalRows,
      visibleRows,
      blockedRows,
      visibleSample: visibleSampleRows.map(normalizeRow),
      blockedSample: blockedSampleRows.map(normalizeRow),
      policies: tableMeta.policies.map((p) => ({
        name: p.name,
        command: p.command,
        roles: p.roles,
        usingExpr: p.usingExpr,
        withCheckExpr: p.withCheckExpr,
      })),
      sqlPreview: buildPersonaSqlPreview(input.persona, input.table),
    };
  }

  async inspectRlsSummary(personaId: RlsPersonaId): Promise<RlsSummaryEntry[]> {
    const schema = await this.introspect();
    const persona = RLS_PERSONAS[personaId];

    if (persona.bypassRls || schema.tables.length === 0) {
      return schema.tables.map((t) => ({
        table: t.name,
        rlsEnabled: t.rlsEnabled,
        totalRows: t.rowCount,
        visibleRows: t.rowCount,
        blockedRows: 0,
        policyCount: t.policies.length,
      }));
    }

    const visibleMap = new Map<string, number>();

    await this.db.exec('BEGIN;');
    try {
      await this.db.exec(`SET LOCAL statement_timeout = '${DEFAULT_TIMEOUT_MS}ms';`);
      if (persona.jwtClaims) {
        await this.db.query(`SELECT set_config('request.jwt.claims', $1, true);`, [
          JSON.stringify(persona.jwtClaims),
        ]);
      }
      await this.db.exec(`SET LOCAL ROLE ${persona.pgRole};`);

      for (const table of schema.tables) {
        const res = await this.db.query<{ cnt: number }>(
          `SELECT count(*)::int AS cnt FROM "public".${quoteIdent(table.name)};`
        );
        visibleMap.set(table.name, Number(res.rows[0]?.cnt ?? 0));
      }
    } finally {
      await this.db.exec('ROLLBACK;').catch(() => {});
    }

    return schema.tables.map((t) => {
      const visibleRows = visibleMap.get(t.name) ?? 0;
      return {
        table: t.name,
        rlsEnabled: t.rlsEnabled,
        totalRows: t.rowCount,
        visibleRows,
        blockedRows: Math.max(0, t.rowCount - visibleRows),
        policyCount: t.policies.length,
      };
    });
  }
}
