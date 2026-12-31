import * as Y from 'yjs';
import { computeAutoLayout } from '@/lib/canvas/layout';
import type { DiagnosticQuery, IntrospectedSchema, PresetId } from '@/lib/pg/types';
import type {
  StudioColumn,
  StudioDocumentState,
  StudioIndex,
  StudioMeta,
  StudioNote,
  StudioPolicy,
  StudioRelation,
  StudioSavedQuery,
  StudioSnapshot,
  StudioTable,
} from './types';

export const LOCAL_ORIGIN = 'quarry-local';
export const REMOTE_ORIGIN = 'quarry-remote';
export const HYDRATE_ORIGIN = 'quarry-hydrate';

function randomId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
}

/**
 * Produces deterministic entity IDs during preset hydration so concurrent
 * initializations in multiple tabs merge into identical Y.Map keys instead
 * of duplicating tables.
 */
export function stableEntityId(prefix: string, key: string): string {
  const safe = key.toLowerCase().replace(/[^a-z0-9_.:-]+/g, '_');
  return `${prefix}:${safe}`;
}

function setMapFields(map: Y.Map<unknown>, fields: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(fields)) {
    map.set(key, value);
  }
}

function createEntityMap(fields: Record<string, unknown>): Y.Map<unknown> {
  const map = new Y.Map<unknown>();
  setMapFields(map, fields);
  return map;
}

function readString(map: Y.Map<unknown>, key: string, fallback = ''): string {
  const val = map.get(key);
  return typeof val === 'string' ? val : fallback;
}

function readNumber(map: Y.Map<unknown>, key: string, fallback = 0): number {
  const val = map.get(key);
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

function readBoolean(map: Y.Map<unknown>, key: string, fallback = false): boolean {
  const val = map.get(key);
  return typeof val === 'boolean' ? val : fallback;
}

function readNullableString(map: Y.Map<unknown>, key: string): string | null {
  const val = map.get(key);
  return typeof val === 'string' ? val : null;
}

function readStringArray(map: Y.Map<unknown>, key: string): string[] {
  const val = map.get(key);
  return Array.isArray(val) ? val.map(String) : [];
}

function normalizeMethod(raw: string): StudioIndex['method'] {
  if (raw === 'hash' || raw === 'gin' || raw === 'gist') return raw;
  return 'btree';
}

function normalizeCommand(raw: string): StudioPolicy['command'] {
  if (raw === 'SELECT' || raw === 'INSERT' || raw === 'UPDATE' || raw === 'DELETE') {
    return raw;
  }
  return 'ALL';
}

export class QuarryCrdtDoc {
  readonly doc: Y.Doc;
  readonly meta: Y.Map<unknown>;
  readonly tables: Y.Map<Y.Map<unknown>>;
  readonly columns: Y.Map<Y.Map<unknown>>;
  readonly relations: Y.Map<Y.Map<unknown>>;
  readonly indexes: Y.Map<Y.Map<unknown>>;
  readonly policies: Y.Map<Y.Map<unknown>>;
  readonly notes: Y.Map<Y.Map<unknown>>;
  readonly savedQueries: Y.Map<Y.Map<unknown>>;
  readonly snapshots: Y.Array<StudioSnapshot>;
  readonly undoManager: Y.UndoManager;

  private listeners = new Set<(state: StudioDocumentState, origin: unknown) => void>();
  private cachedState: StudioDocumentState;
  private handleUpdate: (update: Uint8Array, origin: unknown) => void;

  constructor(existingDoc?: Y.Doc) {
    this.doc = existingDoc ?? new Y.Doc();
    this.meta = this.doc.getMap<unknown>('meta');
    this.tables = this.doc.getMap<Y.Map<unknown>>('tables');
    this.columns = this.doc.getMap<Y.Map<unknown>>('columns');
    this.relations = this.doc.getMap<Y.Map<unknown>>('relations');
    this.indexes = this.doc.getMap<Y.Map<unknown>>('indexes');
    this.policies = this.doc.getMap<Y.Map<unknown>>('policies');
    this.notes = this.doc.getMap<Y.Map<unknown>>('notes');
    this.savedQueries = this.doc.getMap<Y.Map<unknown>>('savedQueries');
    this.snapshots = this.doc.getArray<StudioSnapshot>('snapshots');

    this.undoManager = new Y.UndoManager(
      [this.tables, this.columns, this.relations, this.indexes, this.policies, this.notes],
      {
        trackedOrigins: new Set([LOCAL_ORIGIN]),
        captureTimeout: 400,
      }
    );

    this.cachedState = this.readState();

    this.handleUpdate = (_update, origin) => {
      this.cachedState = this.readState();
      for (const listener of this.listeners) {
        listener(this.cachedState, origin);
      }
    };

    this.doc.on('update', this.handleUpdate);
  }

  private touchMeta(presetId?: PresetId): void {
    if (presetId) this.meta.set('presetId', presetId);
    if (!this.meta.has('schemaVersion')) this.meta.set('schemaVersion', 1);
    this.meta.set('updatedAt', Date.now());
  }

  private clearStructuralMaps(): void {
    for (const key of Array.from(this.tables.keys())) this.tables.delete(key);
    for (const key of Array.from(this.columns.keys())) this.columns.delete(key);
    for (const key of Array.from(this.relations.keys())) this.relations.delete(key);
    for (const key of Array.from(this.indexes.keys())) this.indexes.delete(key);
    for (const key of Array.from(this.policies.keys())) this.policies.delete(key);
    for (const key of Array.from(this.savedQueries.keys())) this.savedQueries.delete(key);
  }

  hydrateFromIntrospectedSchema(
    presetId: PresetId,
    schema: IntrospectedSchema,
    queries: ReadonlyArray<DiagnosticQuery> = [],
    options: { forceReplace?: boolean } = {}
  ): void {
    if (!options.forceReplace && this.tables.size > 0) {
      return;
    }

    const layoutInputTables = schema.tables.map((t) => ({
      id: stableEntityId('tbl', `${presetId}:${t.name}`),
      name: t.name,
    }));
    const layoutInputCols = schema.tables.flatMap((t) =>
      t.columns.map(() => ({ tableId: stableEntityId('tbl', `${presetId}:${t.name}`) }))
    );
    const layoutInputRels = schema.tables.flatMap((t) =>
      t.foreignKeys.map((fk) => ({
        sourceTableId: stableEntityId('tbl', `${presetId}:${fk.sourceTable}`),
        targetTableId: stableEntityId('tbl', `${presetId}:${fk.targetTable}`),
      }))
    );

    const positions = computeAutoLayout(layoutInputTables, layoutInputCols, layoutInputRels);

    this.doc.transact(() => {
      if (options.forceReplace) {
        this.clearStructuralMaps();
      }

      this.meta.set('schemaVersion', 1);
      this.meta.set('presetId', presetId);
      this.meta.set('name', presetId);
      this.meta.set('updatedAt', Date.now());

      const colIdLookup = new Map<string, string>();
      const tableIdLookup = new Map<string, string>();

      for (const table of schema.tables) {
        const tableId = stableEntityId('tbl', `${presetId}:${table.name}`);
        tableIdLookup.set(table.name, tableId);
        const pos = positions[tableId] ?? { x: 72, y: 72 };

        this.tables.set(
          tableId,
          createEntityMap({
            id: tableId,
            name: table.name,
            schema: table.schema,
            x: pos.x,
            y: pos.y,
            rlsEnabled: table.rlsEnabled,
            forceRls: table.forceRls,
            comment: '',
          })
        );

        for (const col of table.columns) {
          const colId = stableEntityId('col', `${presetId}:${table.name}.${col.name}`);
          colIdLookup.set(`${table.name}.${col.name}`, colId);
          this.columns.set(
            colId,
            createEntityMap({
              id: colId,
              tableId,
              name: col.name,
              type: col.type,
              nullable: col.nullable,
              defaultExpr: col.defaultExpr,
              isPrimaryKey: col.isPrimaryKey,
              isUnique: col.isUnique,
              ordinal: col.ordinal,
            })
          );
        }

        for (const idx of table.indexes) {
          // Skip auto-generated PK backing indexes; show explicit secondary/unique indexes.
          if (idx.name.endsWith('_pkey')) continue;
          const idxId = stableEntityId('idx', `${presetId}:${table.name}.${idx.name}`);
          this.indexes.set(
            idxId,
            createEntityMap({
              id: idxId,
              tableId,
              name: idx.name,
              columns: idx.columns,
              unique: idx.unique,
              method: normalizeMethod(idx.method),
            })
          );
        }

        for (const pol of table.policies) {
          const polId = stableEntityId('pol', `${presetId}:${table.name}.${pol.name}`);
          this.policies.set(
            polId,
            createEntityMap({
              id: polId,
              tableId,
              name: pol.name,
              command: normalizeCommand(pol.command),
              roles: pol.roles,
              usingExpr: pol.usingExpr,
              withCheckExpr: pol.withCheckExpr,
              enabled: true,
            })
          );
        }
      }

      for (const table of schema.tables) {
        for (const fk of table.foreignKeys) {
          const sourceTableId = tableIdLookup.get(fk.sourceTable);
          const targetTableId = tableIdLookup.get(fk.targetTable);
          const sourceColumnId = colIdLookup.get(`${fk.sourceTable}.${fk.sourceColumn}`);
          const targetColumnId = colIdLookup.get(`${fk.targetTable}.${fk.targetColumn}`);
          if (!sourceTableId || !targetTableId || !sourceColumnId || !targetColumnId) {
            continue;
          }
          const relId = stableEntityId('rel', `${presetId}:${fk.sourceTable}.${fk.name}`);
          this.relations.set(
            relId,
            createEntityMap({
              id: relId,
              name: fk.name,
              sourceTableId,
              sourceColumnId,
              targetTableId,
              targetColumnId,
              cardinality: '1:N',
              onDelete: fk.onDelete,
              onUpdate: fk.onUpdate,
            })
          );
        }
      }

      queries.forEach((q, idx) => {
        const qId = stableEntityId('qry', `${presetId}:${q.id}`);
        this.savedQueries.set(
          qId,
          createEntityMap({
            id: qId,
            title: q.title,
            sql: q.sql,
            ordinal: idx + 1,
          })
        );
      });
    }, HYDRATE_ORIGIN);

    if (options.forceReplace) {
      this.undoManager.clear();
    }
  }

  addTable(input: { name: string; x: number; y: number; rlsEnabled?: boolean }): string {
    const id = randomId('tbl');
    const pkId = randomId('col');

    this.doc.transact(() => {
      this.tables.set(
        id,
        createEntityMap({
          id,
          name: input.name,
          schema: 'public',
          x: Math.round(input.x),
          y: Math.round(input.y),
          rlsEnabled: input.rlsEnabled ?? false,
          forceRls: false,
          comment: '',
        })
      );
      this.columns.set(
        pkId,
        createEntityMap({
          id: pkId,
          tableId: id,
          name: 'id',
          type: 'uuid',
          nullable: false,
          defaultExpr: null,
          isPrimaryKey: true,
          isUnique: false,
          ordinal: 1,
        })
      );
      this.touchMeta();
    }, LOCAL_ORIGIN);

    return id;
  }

  updateTable(
    id: string,
    patch: Partial<Pick<StudioTable, 'name' | 'x' | 'y' | 'rlsEnabled' | 'forceRls' | 'comment'>>
  ): void {
    const target = this.tables.get(id);
    if (!target) return;

    this.doc.transact(() => {
      setMapFields(target, patch);
      this.touchMeta();
    }, LOCAL_ORIGIN);
  }

  moveTables(updates: ReadonlyArray<{ id: string; x: number; y: number }>): void {
    if (updates.length === 0) return;
    this.doc.transact(() => {
      for (const item of updates) {
        const target = this.tables.get(item.id);
        if (!target) continue;
        target.set('x', Math.round(item.x));
        target.set('y', Math.round(item.y));
      }
    }, LOCAL_ORIGIN);
  }

  deleteTable(id: string): void {
    if (!this.tables.has(id)) return;

    this.doc.transact(() => {
      this.tables.delete(id);
      for (const [colId, colMap] of this.columns.entries()) {
        if (colMap.get('tableId') === id) this.columns.delete(colId);
      }
      for (const [relId, relMap] of this.relations.entries()) {
        if (relMap.get('sourceTableId') === id || relMap.get('targetTableId') === id) {
          this.relations.delete(relId);
        }
      }
      for (const [idxId, idxMap] of this.indexes.entries()) {
        if (idxMap.get('tableId') === id) this.indexes.delete(idxId);
      }
      for (const [polId, polMap] of this.policies.entries()) {
        if (polMap.get('tableId') === id) this.policies.delete(polId);
      }
      this.touchMeta();
    }, LOCAL_ORIGIN);
  }

  addColumn(input: {
    tableId: string;
    name: string;
    type: string;
    nullable?: boolean;
    isPrimaryKey?: boolean;
    isUnique?: boolean;
    defaultExpr?: string | null;
  }): string | null {
    if (!this.tables.has(input.tableId)) return null;

    const id = randomId('col');
    let maxOrdinal = 0;
    for (const colMap of this.columns.values()) {
      if (colMap.get('tableId') === input.tableId) {
        const ord = readNumber(colMap, 'ordinal', 0);
        if (ord > maxOrdinal) maxOrdinal = ord;
      }
    }

    this.doc.transact(() => {
      this.columns.set(
        id,
        createEntityMap({
          id,
          tableId: input.tableId,
          name: input.name,
          type: input.type,
          nullable: input.isPrimaryKey ? false : (input.nullable ?? true),
          defaultExpr: input.defaultExpr ?? null,
          isPrimaryKey: input.isPrimaryKey ?? false,
          isUnique: input.isUnique ?? false,
          ordinal: maxOrdinal + 1,
        })
      );
      this.touchMeta();
    }, LOCAL_ORIGIN);

    return id;
  }

  updateColumn(
    id: string,
    patch: Partial<
      Pick<
        StudioColumn,
        'name' | 'type' | 'nullable' | 'defaultExpr' | 'isPrimaryKey' | 'isUnique' | 'ordinal'
      >
    >
  ): void {
    const target = this.columns.get(id);
    if (!target) return;

    this.doc.transact(() => {
      setMapFields(target, patch);
      this.touchMeta();
    }, LOCAL_ORIGIN);
  }

  deleteColumn(id: string): void {
    if (!this.columns.has(id)) return;

    this.doc.transact(() => {
      this.columns.delete(id);
      for (const [relId, relMap] of this.relations.entries()) {
        if (relMap.get('sourceColumnId') === id || relMap.get('targetColumnId') === id) {
          this.relations.delete(relId);
        }
      }
      this.touchMeta();
    }, LOCAL_ORIGIN);
  }

  addRelation(input: Omit<StudioRelation, 'id'>): string {
    const id = randomId('rel');
    this.doc.transact(() => {
      this.relations.set(id, createEntityMap({ id, ...input }));
      this.touchMeta();
    }, LOCAL_ORIGIN);
    return id;
  }

  deleteRelation(id: string): void {
    if (!this.relations.has(id)) return;
    this.doc.transact(() => {
      this.relations.delete(id);
      this.touchMeta();
    }, LOCAL_ORIGIN);
  }

  addIndex(input: Omit<StudioIndex, 'id'>): string {
    const id = randomId('idx');
    this.doc.transact(() => {
      this.indexes.set(id, createEntityMap({ id, ...input }));
      this.touchMeta();
    }, LOCAL_ORIGIN);
    return id;
  }

  deleteIndex(id: string): void {
    if (!this.indexes.has(id)) return;
    this.doc.transact(() => {
      this.indexes.delete(id);
      this.touchMeta();
    }, LOCAL_ORIGIN);
  }

  upsertPolicy(policy: Omit<StudioPolicy, 'id'> & { id?: string }): string {
    const id = policy.id ?? randomId('pol');
    this.doc.transact(() => {
      this.policies.set(id, createEntityMap({ ...policy, id }));
      this.touchMeta();
    }, LOCAL_ORIGIN);
    return id;
  }

  deletePolicy(id: string): void {
    if (!this.policies.has(id)) return;
    this.doc.transact(() => {
      this.policies.delete(id);
      this.touchMeta();
    }, LOCAL_ORIGIN);
  }

  addNote(input: Omit<StudioNote, 'id'>): string {
    const id = randomId('note');
    this.doc.transact(() => {
      this.notes.set(id, createEntityMap({ id, ...input }));
      this.touchMeta();
    }, LOCAL_ORIGIN);
    return id;
  }

  updateNote(id: string, patch: Partial<Omit<StudioNote, 'id'>>): void {
    const target = this.notes.get(id);
    if (!target) return;
    this.doc.transact(() => {
      setMapFields(target, patch);
      this.touchMeta();
    }, LOCAL_ORIGIN);
  }

  deleteNote(id: string): void {
    if (!this.notes.has(id)) return;
    this.doc.transact(() => {
      this.notes.delete(id);
      this.touchMeta();
    }, LOCAL_ORIGIN);
  }

  applyAutoLayout(): void {
    const state = this.getState();
    const positions = computeAutoLayout(state.tables, state.columns, state.relations);
    const updates = Object.entries(positions).map(([id, pos]) => ({
      id,
      x: pos.x,
      y: pos.y,
    }));
    this.moveTables(updates);
  }

  saveSnapshot(label: string): StudioSnapshot {
    const state = this.getState();
    const snapshot: StudioSnapshot = {
      id: randomId('snap'),
      label,
      createdAt: Date.now(),
      tables: state.tables,
      columns: state.columns,
      relations: state.relations,
      indexes: state.indexes,
      policies: state.policies,
    };
    this.doc.transact(() => {
      this.snapshots.push([snapshot]);
    }, LOCAL_ORIGIN);
    return snapshot;
  }

  undo(): boolean {
    if (!this.canUndo()) return false;
    this.undoManager.undo();
    return true;
  }

  redo(): boolean {
    if (!this.canRedo()) return false;
    this.undoManager.redo();
    return true;
  }

  canUndo(): boolean {
    return this.undoManager.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.undoManager.redoStack.length > 0;
  }

  encodeStateVector(): Uint8Array {
    return Y.encodeStateVector(this.doc);
  }

  encodeStateAsUpdate(targetStateVector?: Uint8Array): Uint8Array {
    return Y.encodeStateAsUpdate(this.doc, targetStateVector);
  }

  applyRemoteUpdate(update: Uint8Array): void {
    Y.applyUpdate(this.doc, update, REMOTE_ORIGIN);
  }

  getState(): StudioDocumentState {
    return this.cachedState;
  }

  private readState(): StudioDocumentState {
    const rawPreset = readString(this.meta, 'presetId', 'saas_billing');
    const presetId: PresetId =
      rawPreset === 'ecommerce_orders' || rawPreset === 'blank' ? rawPreset : 'saas_billing';

    const meta: StudioMeta = {
      schemaVersion: readNumber(this.meta, 'schemaVersion', 1),
      presetId,
      name: readString(this.meta, 'name', presetId),
      updatedAt: readNumber(this.meta, 'updatedAt', 0),
    };

    const tables: StudioTable[] = [];
    for (const m of this.tables.values()) {
      tables.push({
        id: readString(m, 'id'),
        name: readString(m, 'name'),
        schema: readString(m, 'schema', 'public'),
        x: readNumber(m, 'x', 0),
        y: readNumber(m, 'y', 0),
        rlsEnabled: readBoolean(m, 'rlsEnabled', false),
        forceRls: readBoolean(m, 'forceRls', false),
        comment: readString(m, 'comment', ''),
      });
    }
    tables.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

    const columns: StudioColumn[] = [];
    for (const m of this.columns.values()) {
      columns.push({
        id: readString(m, 'id'),
        tableId: readString(m, 'tableId'),
        name: readString(m, 'name'),
        type: readString(m, 'type', 'text'),
        nullable: readBoolean(m, 'nullable', true),
        defaultExpr: readNullableString(m, 'defaultExpr'),
        isPrimaryKey: readBoolean(m, 'isPrimaryKey', false),
        isUnique: readBoolean(m, 'isUnique', false),
        ordinal: readNumber(m, 'ordinal', 0),
      });
    }
    columns.sort((a, b) => a.ordinal - b.ordinal || a.name.localeCompare(b.name));

    const relations: StudioRelation[] = [];
    for (const m of this.relations.values()) {
      relations.push({
        id: readString(m, 'id'),
        name: readString(m, 'name'),
        sourceTableId: readString(m, 'sourceTableId'),
        sourceColumnId: readString(m, 'sourceColumnId'),
        targetTableId: readString(m, 'targetTableId'),
        targetColumnId: readString(m, 'targetColumnId'),
        cardinality: readString(m, 'cardinality', '1:N') === '1:1' ? '1:1' : '1:N',
        onDelete: readString(m, 'onDelete', 'NO ACTION'),
        onUpdate: readString(m, 'onUpdate', 'NO ACTION'),
      });
    }
    relations.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

    const indexes: StudioIndex[] = [];
    for (const m of this.indexes.values()) {
      indexes.push({
        id: readString(m, 'id'),
        tableId: readString(m, 'tableId'),
        name: readString(m, 'name'),
        columns: readStringArray(m, 'columns'),
        unique: readBoolean(m, 'unique', false),
        method: normalizeMethod(readString(m, 'method', 'btree')),
      });
    }
    indexes.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

    const policies: StudioPolicy[] = [];
    for (const m of this.policies.values()) {
      policies.push({
        id: readString(m, 'id'),
        tableId: readString(m, 'tableId'),
        name: readString(m, 'name'),
        command: normalizeCommand(readString(m, 'command', 'ALL')),
        roles: readStringArray(m, 'roles'),
        usingExpr: readNullableString(m, 'usingExpr'),
        withCheckExpr: readNullableString(m, 'withCheckExpr'),
        enabled: readBoolean(m, 'enabled', true),
      });
    }
    policies.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

    const notes: StudioNote[] = [];
    for (const m of this.notes.values()) {
      notes.push({
        id: readString(m, 'id'),
        x: readNumber(m, 'x', 0),
        y: readNumber(m, 'y', 0),
        text: readString(m, 'text', ''),
        authorName: readString(m, 'authorName', ''),
        colorToken: readString(m, 'colorToken', 'stone'),
      });
    }

    const savedQueries: StudioSavedQuery[] = [];
    for (const m of this.savedQueries.values()) {
      savedQueries.push({
        id: readString(m, 'id'),
        title: readString(m, 'title', ''),
        sql: readString(m, 'sql', ''),
        ordinal: readNumber(m, 'ordinal', 0),
      });
    }
    savedQueries.sort((a, b) => a.ordinal - b.ordinal);

    return {
      meta,
      tables,
      columns,
      relations,
      indexes,
      policies,
      notes,
      savedQueries,
      snapshots: this.snapshots.toArray(),
    };
  }

  subscribe(listener: (state: StudioDocumentState, origin: unknown) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    this.doc.off('update', this.handleUpdate);
    this.undoManager.destroy();
    this.listeners.clear();
  }
}
