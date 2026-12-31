import type { PGlite } from '@electric-sql/pglite';

export type BootStage =
  | 'wasm_init'
  | 'schema_mount'
  | 'seed_rows'
  | 'analyze_stats'
  | 'ready';

export type PresetId = 'saas_billing' | 'ecommerce_orders' | 'blank';

export type RlsPersonaId =
  | 'postgres'
  | 'anon'
  | 'tenant_acme_member'
  | 'tenant_acme_owner'
  | 'tenant_globex_member';

export interface RlsPersonaDefinition {
  id: RlsPersonaId;
  pgRole: 'postgres' | 'anon' | 'authenticated';
  bypassRls: boolean;
  jwtClaims: Record<string, string> | null;
  labelKey: string;
}

export interface DiagnosticQuery {
  id: string;
  title: string;
  description: string;
  sql: string;
  suggestedIndexSql?: string;
}

export interface PresetDefinition {
  id: PresetId;
  name: string;
  description: string;
  schemaSql: string;
  seed: (db: PGlite) => Promise<void>;
  expectedRowCounts: Record<string, number>;
  diagnosticQueries: DiagnosticQuery[];
}

export interface IntrospectedColumn {
  name: string;
  type: string;
  nullable: boolean;
  defaultExpr: string | null;
  isPrimaryKey: boolean;
  isUnique: boolean;
  ordinal: number;
}

export interface IntrospectedForeignKey {
  name: string;
  sourceTable: string;
  sourceColumn: string;
  targetTable: string;
  targetColumn: string;
  onDelete: string;
  onUpdate: string;
}

export interface IntrospectedIndex {
  name: string;
  table: string;
  columns: string[];
  unique: boolean;
  method: string;
  definition: string;
}

export interface IntrospectedPolicy {
  name: string;
  table: string;
  command: string;
  roles: string[];
  permissive: string;
  usingExpr: string | null;
  withCheckExpr: string | null;
}

export interface IntrospectedTable {
  name: string;
  schema: string;
  rowCount: number;
  rlsEnabled: boolean;
  forceRls: boolean;
  columns: IntrospectedColumn[];
  foreignKeys: IntrospectedForeignKey[];
  indexes: IntrospectedIndex[];
  policies: IntrospectedPolicy[];
}

export interface IntrospectedSchema {
  tables: IntrospectedTable[];
  totalRows: number;
  introspectedAt: number;
}

export interface QueryResultPayload {
  columns: Array<{ name: string; dataTypeId: number }>;
  rows: Array<Record<string, unknown>>;
  rowCount: number;
  truncated: boolean;
  command: string;
  durationMs: number;
}

export interface ExplainPlanNode {
  'Node Type': string;
  'Relation Name'?: string;
  Schema?: string;
  Alias?: string;
  'Index Name'?: string;
  'Index Cond'?: string;
  'Recheck Cond'?: string;
  Filter?: string;
  'Rows Removed by Filter'?: number;
  'Join Type'?: string;
  'Hash Cond'?: string;
  'Sort Key'?: string[];
  'Sort Method'?: string;
  'Sort Space Used'?: number;
  'Sort Space Type'?: string;
  'Startup Cost'?: number;
  'Total Cost'?: number;
  'Plan Rows'?: number;
  'Plan Width'?: number;
  'Actual Startup Time'?: number;
  'Actual Total Time'?: number;
  'Actual Rows'?: number;
  'Actual Loops'?: number;
  'Shared Hit Blocks'?: number;
  'Shared Read Blocks'?: number;
  'Shared Dirtied Blocks'?: number;
  'Shared Written Blocks'?: number;
  'Temp Read Blocks'?: number;
  'Temp Written Blocks'?: number;
  Plans?: ExplainPlanNode[];
  [key: string]: unknown;
}

export interface ExplainRoot {
  Plan: ExplainPlanNode;
  'Planning Time'?: number;
  'Execution Time'?: number;
  Triggers?: unknown[];
}

export interface ExplainResultPayload {
  planJson: ExplainRoot[];
  executionTimeMs: number;
  planningTimeMs: number;
  rawSql: string;
}

export interface RlsSummaryEntry {
  table: string;
  rlsEnabled: boolean;
  totalRows: number;
  visibleRows: number;
  blockedRows: number;
  policyCount: number;
}

export interface RlsInspectPayload {
  table: string;
  persona: RlsPersonaId;
  roleApplied: string;
  jwtClaims: Record<string, unknown> | null;
  totalRows: number;
  visibleRows: number;
  blockedRows: number;
  visibleSample: Array<Record<string, unknown>>;
  blockedSample: Array<Record<string, unknown>>;
  policies: Array<{
    name: string;
    command: string;
    roles: string[];
    usingExpr: string | null;
    withCheckExpr: string | null;
  }>;
  sqlPreview: string;
}

export type WorkerRequest =
  | { id: string; type: 'BOOT'; presetId: PresetId }
  | { id: string; type: 'RESET'; presetId: PresetId }
  | {
      id: string;
      type: 'QUERY';
      sql: string;
      params?: unknown[];
      maxRows?: number;
      timeoutMs?: number;
      role?: RlsPersonaId;
    }
  | {
      id: string;
      type: 'EXPLAIN';
      sql: string;
      timeoutMs?: number;
      role?: RlsPersonaId;
    }
  | {
      id: string;
      type: 'APPLY_DDL';
      statements: string[];
      runAnalyze?: boolean;
    }
  | {
      id: string;
      type: 'IMPORT_DDL';
      sql: string;
    }
  | { id: string; type: 'INTROSPECT' }
  | {
      id: string;
      type: 'INSPECT_RLS';
      table: string;
      persona: RlsPersonaId;
      sampleLimit?: number;
    }
  | { id: string; type: 'INSPECT_RLS_SUMMARY'; persona: RlsPersonaId }
  | { id: string; type: 'CANCEL'; targetId: string };

export type WorkerPayload =
  | { kind: 'BOOT_OK'; presetId: PresetId; stats: IntrospectedSchema }
  | { kind: 'QUERY_OK'; data: QueryResultPayload }
  | { kind: 'EXPLAIN_OK'; data: ExplainResultPayload }
  | { kind: 'DDL_OK'; appliedCount: number; stats: IntrospectedSchema }
  | { kind: 'INTROSPECT_OK'; stats: IntrospectedSchema }
  | { kind: 'RLS_INSPECT_OK'; data: RlsInspectPayload }
  | { kind: 'RLS_SUMMARY_OK'; data: RlsSummaryEntry[] }
  | { kind: 'CANCEL_OK'; cancelled: boolean };

export interface BootProgressMessage {
  type: 'BOOT_PROGRESS';
  stage: BootStage;
  percent: number;
  detail?: string;
}

export type WorkerResponse =
  | {
      id: string;
      type: 'RESULT';
      payload: WorkerPayload;
      durationMs: number;
    }
  | {
      id: string;
      type: 'ERROR';
      code: string;
      message: string;
      detail?: string;
      position?: string;
    }
  | BootProgressMessage;
