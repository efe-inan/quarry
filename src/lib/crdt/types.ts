import type { PresetId, RlsPersonaId } from '@/lib/pg/types';

export interface StudioMeta {
  schemaVersion: number;
  presetId: PresetId;
  name: string;
  updatedAt: number;
}

export interface StudioTable {
  id: string;
  name: string;
  schema: string;
  x: number;
  y: number;
  rlsEnabled: boolean;
  forceRls: boolean;
  comment: string;
}

export interface StudioColumn {
  id: string;
  tableId: string;
  name: string;
  type: string;
  nullable: boolean;
  defaultExpr: string | null;
  isPrimaryKey: boolean;
  isUnique: boolean;
  ordinal: number;
}

export interface StudioRelation {
  id: string;
  name: string;
  sourceTableId: string;
  sourceColumnId: string;
  targetTableId: string;
  targetColumnId: string;
  cardinality: '1:N' | '1:1';
  onDelete: string;
  onUpdate: string;
}

export interface StudioIndex {
  id: string;
  tableId: string;
  name: string;
  columns: string[];
  unique: boolean;
  method: 'btree' | 'hash' | 'gin' | 'gist';
}

export interface StudioPolicy {
  id: string;
  tableId: string;
  name: string;
  command: 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE' | 'ALL';
  roles: string[];
  usingExpr: string | null;
  withCheckExpr: string | null;
  enabled: boolean;
}

export interface StudioNote {
  id: string;
  x: number;
  y: number;
  text: string;
  authorName: string;
  colorToken: string;
}

export interface StudioSavedQuery {
  id: string;
  title: string;
  sql: string;
  ordinal: number;
}

export interface StudioSnapshot {
  id: string;
  label: string;
  createdAt: number;
  tables: StudioTable[];
  columns: StudioColumn[];
  relations: StudioRelation[];
  indexes: StudioIndex[];
  policies: StudioPolicy[];
}

export interface StudioDocumentState {
  meta: StudioMeta;
  tables: StudioTable[];
  columns: StudioColumn[];
  relations: StudioRelation[];
  indexes: StudioIndex[];
  policies: StudioPolicy[];
  notes: StudioNote[];
  savedQueries: StudioSavedQuery[];
  snapshots: StudioSnapshot[];
}

export interface PeerAwarenessState {
  user: {
    id: string;
    name: string;
    color: string;
  };
  cursor: { x: number; y: number } | null;
  selectedTableIds: string[];
  activeTableId: string | null;
  activePersona: RlsPersonaId;
  updatedAt: number;
}

export type SyncMode = 'local' | 'supabase' | 'offline';
