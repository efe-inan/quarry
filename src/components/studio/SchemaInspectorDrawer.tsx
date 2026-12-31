'use client';

import { KeyRound, Link2, Plus, ShieldCheck, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import type { Messages } from '@/i18n';
import type {
  StudioColumn,
  StudioIndex,
  StudioPolicy,
  StudioRelation,
  StudioTable,
} from '@/lib/crdt/types';

const PG_TYPES = [
  'uuid',
  'text',
  'integer',
  'bigint',
  'boolean',
  'numeric',
  'jsonb',
  'timestamptz',
  'date',
] as const;

interface SchemaInspectorDrawerProps {
  table: StudioTable;
  allTables: StudioTable[];
  columns: StudioColumn[];
  allColumns: StudioColumn[];
  relations: StudioRelation[];
  indexes: StudioIndex[];
  policies: StudioPolicy[];
  messages: Messages['inspector'];
  onClose: () => void;
  onUpdateTable: (
    id: string,
    patch: Partial<Pick<StudioTable, 'name' | 'rlsEnabled'>>
  ) => void;
  onDeleteTable: (id: string) => void;
  onAddColumn: (input: {
    tableId: string;
    name: string;
    type: string;
    nullable: boolean;
    isUnique: boolean;
    isPrimaryKey: boolean;
  }) => void;
  onUpdateColumn: (
    id: string,
    patch: Partial<Pick<StudioColumn, 'nullable' | 'isUnique'>>
  ) => void;
  onDeleteColumn: (id: string) => void;
  onAddRelation: (input: Omit<StudioRelation, 'id'>) => void;
  onDeleteRelation: (id: string) => void;
  onAddIndex: (input: Omit<StudioIndex, 'id'>) => void;
  onDeleteIndex: (id: string) => void;
  onDeletePolicy: (id: string) => void;
}

export function SchemaInspectorDrawer({
  table,
  allTables,
  columns,
  allColumns,
  relations,
  indexes,
  policies,
  messages,
  onClose,
  onUpdateTable,
  onDeleteTable,
  onAddColumn,
  onUpdateColumn,
  onDeleteColumn,
  onAddRelation,
  onDeleteRelation,
  onAddIndex,
  onDeleteIndex,
  onDeletePolicy,
}: SchemaInspectorDrawerProps) {
  const [tableNameDraft, setTableNameDraft] = useState(table.name);
  const [newColName, setNewColName] = useState('');
  const [newColType, setNewColType] = useState<string>('text');
  const [newColNullable, setNewColNullable] = useState(true);
  const [newColUnique, setNewColUnique] = useState(false);

  const [fkSourceColId, setFkSourceColId] = useState(columns[0]?.id ?? '');
  const [fkTargetTableId, setFkTargetTableId] = useState(
    allTables.find((t) => t.id !== table.id)?.id ?? table.id
  );
  const targetCols = allColumns.filter((c) => c.tableId === fkTargetTableId);
  const [fkTargetColId, setFkTargetColId] = useState(targetCols[0]?.id ?? '');

  const [newIdxCol, setNewIdxCol] = useState(columns[0]?.name ?? '');
  const [newIdxUnique, setNewIdxUnique] = useState(false);

  const handleRenameSubmit = () => {
    const clean = tableNameDraft.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
    if (clean && clean !== table.name) {
      onUpdateTable(table.id, { name: clean });
    }
  };

  const handleAddCol = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newColName.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
    if (!clean) return;
    onAddColumn({
      tableId: table.id,
      name: clean,
      type: newColType,
      nullable: newColNullable,
      isUnique: newColUnique,
      isPrimaryKey: false,
    });
    setNewColName('');
    setNewColUnique(false);
  };

  const handleAddFk = (e: React.FormEvent) => {
    e.preventDefault();
    const srcCol = columns.find((c) => c.id === fkSourceColId) ?? columns[0];
    const tgtTbl = allTables.find((t) => t.id === fkTargetTableId);
    const tgtCol =
      targetCols.find((c) => c.id === fkTargetColId) ??
      targetCols.find((c) => c.isPrimaryKey) ??
      targetCols[0];
    if (!srcCol || !tgtTbl || !tgtCol) return;

    onAddRelation({
      name: `fk_${table.name}_${srcCol.name}`,
      sourceTableId: table.id,
      sourceColumnId: srcCol.id,
      targetTableId: tgtTbl.id,
      targetColumnId: tgtCol.id,
      cardinality: '1:N',
      onDelete: 'NO ACTION',
      onUpdate: 'NO ACTION',
    });
  };

  const handleAddIdx = (e: React.FormEvent) => {
    e.preventDefault();
    const colName = newIdxCol || columns[0]?.name;
    if (!colName) return;
    onAddIndex({
      tableId: table.id,
      name: `idx_${table.name}_${colName}_${Date.now().toString(36).slice(-3)}`,
      columns: [colName],
      unique: newIdxUnique,
      method: 'btree',
    });
    setNewIdxUnique(false);
  };

  return (
    <aside
      data-testid="schema-inspector"
      className="flex h-full w-full flex-col border-l border-[var(--border-strong)] bg-[var(--bg-surface)] md:w-80 lg:w-96"
    >
      <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-3">
        <div>
          <p className="font-mono text-[10px] tracking-wider uppercase text-[var(--ink-muted)]">
            {messages.title}
          </p>
          <p className="font-mono text-sm font-semibold text-[var(--ink-primary)]">
            public.{table.name}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={messages.close}
          className="flex h-7 w-7 items-center justify-center border border-[var(--border-hairline)] text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto p-4 text-xs">
        {/* Table name & RLS */}
        <section className="space-y-3">
          <div>
            <label className="mb-1 block font-mono text-[10px] tracking-wider uppercase text-[var(--ink-muted)]">
              {messages.tableName}
            </label>
            <div className="flex gap-1.5">
              <input
                value={tableNameDraft}
                onChange={(e) => setTableNameDraft(e.target.value)}
                onBlur={handleRenameSubmit}
                onKeyDown={(e) => e.key === 'Enter' && handleRenameSubmit()}
                className="min-w-0 flex-1 border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-xs text-[var(--ink-primary)] focus:border-[var(--accent-cobalt)] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => onDeleteTable(table.id)}
                title={messages.deleteTable}
                aria-label={messages.deleteTable}
                className="flex items-center justify-center border border-[var(--border-strong)] px-2.5 text-[var(--accent-terracotta)] hover:bg-[var(--accent-terracotta)]/10"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onUpdateTable(table.id, { rlsEnabled: !table.rlsEnabled })}
            className={`flex w-full items-center justify-between border px-3 py-2 font-mono text-xs transition-colors ${
              table.rlsEnabled
                ? 'border-[var(--accent-emerald)]/50 bg-[var(--accent-emerald)]/10 text-[var(--accent-emerald)]'
                : 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)]'
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5" />
              {messages.rlsLabel}
            </span>
            <span className="font-semibold uppercase">
              {table.rlsEnabled ? messages.rlsEnabled : messages.rlsDisabled}
            </span>
          </button>
        </section>

        {/* Columns */}
        <section className="space-y-2 border-t border-[var(--border-hairline)] pt-4">
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-1.5 font-mono text-[10px] font-semibold tracking-wider uppercase text-[var(--ink-muted)]">
              <KeyRound className="h-3 w-3" />
              {messages.columnsTitle} ({columns.length})
            </h3>
          </div>

          <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] bg-[var(--bg-elevated)]">
            {columns.map((col) => (
              <div key={col.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-1">
                    <span className="truncate font-mono text-[11.5px] font-medium text-[var(--ink-primary)]">
                      {col.name}
                    </span>
                    {col.isPrimaryKey && (
                      <span className="font-mono text-[9px] font-semibold text-amber-700 dark:text-amber-400">
                        PK
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-[10px] text-[var(--ink-muted)]">
                    {col.type}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {!col.isPrimaryKey && (
                    <>
                      <button
                        type="button"
                        onClick={() => onUpdateColumn(col.id, { nullable: !col.nullable })}
                        className={`border px-1 py-0.5 font-mono text-[9px] ${
                          col.nullable
                            ? 'border-[var(--border-strong)] text-[var(--ink-primary)]'
                            : 'border-[var(--border-hairline)] text-[var(--ink-muted)]'
                        }`}
                        title={messages.nullable}
                      >
                        NULL
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateColumn(col.id, { isUnique: !col.isUnique })}
                        className={`border px-1 py-0.5 font-mono text-[9px] ${
                          col.isUnique
                            ? 'border-[var(--accent-cobalt)] text-[var(--accent-cobalt)]'
                            : 'border-[var(--border-hairline)] text-[var(--ink-muted)]'
                        }`}
                        title={messages.unique}
                      >
                        UQ
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteColumn(col.id)}
                        aria-label={`${messages.delete} ${col.name}`}
                        className="p-0.5 text-[var(--ink-muted)] hover:text-[var(--accent-terracotta)]"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>

          <form onSubmit={handleAddCol} className="space-y-1.5 pt-1">
            <div className="flex gap-1.5">
              <input
                value={newColName}
                onChange={(e) => setNewColName(e.target.value)}
                placeholder={messages.columnName}
                className="min-w-0 flex-1 border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1 font-mono text-[11px] text-[var(--ink-primary)] focus:border-[var(--accent-cobalt)] focus:outline-none"
              />
              <select
                value={newColType}
                onChange={(e) => setNewColType(e.target.value)}
                aria-label={messages.columnType}
                className="border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-1.5 py-1 font-mono text-[11px] text-[var(--ink-primary)]"
              >
                {PG_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-3 text-[11px] text-[var(--ink-secondary)]">
                <label className="inline-flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={newColNullable}
                    onChange={(e) => setNewColNullable(e.target.checked)}
                  />
                  {messages.nullable}
                </label>
                <label className="inline-flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={newColUnique}
                    onChange={(e) => setNewColUnique(e.target.checked)}
                  />
                  {messages.unique}
                </label>
              </div>
              <button
                type="submit"
                className="inline-flex items-center gap-1 border border-[var(--border-strong)] bg-[var(--ink-primary)] px-2.5 py-1 font-mono text-[11px] font-medium text-[var(--bg-canvas)] hover:opacity-90"
              >
                <Plus className="h-3 w-3" />
                {messages.add}
              </button>
            </div>
          </form>
        </section>

        {/* Foreign Keys */}
        <section className="space-y-2 border-t border-[var(--border-hairline)] pt-4">
          <h3 className="flex items-center gap-1.5 font-mono text-[10px] font-semibold tracking-wider uppercase text-[var(--ink-muted)]">
            <Link2 className="h-3 w-3" />
            {messages.foreignKeysTitle} ({relations.length})
          </h3>
          {relations.length === 0 ? (
            <p className="text-[11px] text-[var(--ink-muted)]">{messages.noForeignKeys}</p>
          ) : (
            <div className="space-y-1">
              {relations.map((rel) => {
                const srcCol = columns.find((c) => c.id === rel.sourceColumnId)?.name ?? '?';
                const tgtTbl = allTables.find((t) => t.id === rel.targetTableId)?.name ?? '?';
                const tgtCol = allColumns.find((c) => c.id === rel.targetColumnId)?.name ?? '?';
                return (
                  <div
                    key={rel.id}
                    className="flex items-center justify-between gap-2 border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-[10.5px]"
                  >
                    <span className="truncate text-[var(--ink-primary)]">
                      {srcCol} → {tgtTbl}.{tgtCol}
                    </span>
                    <button
                      type="button"
                      onClick={() => onDeleteRelation(rel.id)}
                      aria-label={`${messages.delete} ${rel.name}`}
                      className="text-[var(--ink-muted)] hover:text-[var(--accent-terracotta)]"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {allTables.length > 0 && columns.length > 0 && (
            <form onSubmit={handleAddFk} className="grid grid-cols-2 gap-1.5 pt-1">
              <select
                value={fkSourceColId}
                onChange={(e) => setFkSourceColId(e.target.value)}
                aria-label={messages.sourceColumn}
                className="border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-1.5 py-1 font-mono text-[10.5px]"
              >
                {columns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select
                value={fkTargetTableId}
                onChange={(e) => {
                  const nextTid = e.target.value;
                  setFkTargetTableId(nextTid);
                  const first = allColumns.find((c) => c.tableId === nextTid);
                  setFkTargetColId(first?.id ?? '');
                }}
                aria-label={messages.targetTable}
                className="border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-1.5 py-1 font-mono text-[10.5px]"
              >
                {allTables.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
              <select
                value={fkTargetColId}
                onChange={(e) => setFkTargetColId(e.target.value)}
                aria-label={messages.targetColumn}
                className="border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-1.5 py-1 font-mono text-[10.5px]"
              >
                {targetCols.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1 font-mono text-[10.5px] font-medium hover:bg-[var(--ink-primary)] hover:text-[var(--bg-canvas)]"
              >
                + {messages.addForeignKey}
              </button>
            </form>
          )}
        </section>

        {/* Indexes */}
        <section className="space-y-2 border-t border-[var(--border-hairline)] pt-4">
          <h3 className="font-mono text-[10px] font-semibold tracking-wider uppercase text-[var(--ink-muted)]">
            {messages.indexesTitle} ({indexes.length})
          </h3>
          {indexes.length === 0 ? (
            <p className="text-[11px] text-[var(--ink-muted)]">{messages.noIndexes}</p>
          ) : (
            <div className="space-y-1">
              {indexes.map((idx) => (
                <div
                  key={idx.id}
                  className="flex items-center justify-between gap-2 border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-mono text-[10.5px]"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-[var(--ink-primary)]">
                      {idx.name}
                    </div>
                    <div className="truncate text-[10px] text-[var(--ink-muted)]">
                      {idx.unique ? 'UNIQUE ' : ''}
                      {idx.method} ({idx.columns.join(', ')})
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteIndex(idx.id)}
                    aria-label={`${messages.delete} ${idx.name}`}
                    className="text-[var(--ink-muted)] hover:text-[var(--accent-terracotta)]"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {columns.length > 0 && (
            <form onSubmit={handleAddIdx} className="flex items-center gap-1.5 pt-1">
              <select
                value={newIdxCol}
                onChange={(e) => setNewIdxCol(e.target.value)}
                aria-label={messages.indexName}
                className="min-w-0 flex-1 border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-1.5 py-1 font-mono text-[10.5px]"
              >
                {columns.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
              <label className="inline-flex shrink-0 items-center gap-1 text-[10.5px] text-[var(--ink-secondary)]">
                <input
                  type="checkbox"
                  checked={newIdxUnique}
                  onChange={(e) => setNewIdxUnique(e.target.checked)}
                />
                UQ
              </label>
              <button
                type="submit"
                className="shrink-0 border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1 font-mono text-[10.5px] font-medium hover:bg-[var(--ink-primary)] hover:text-[var(--bg-canvas)]"
              >
                + {messages.addIndex}
              </button>
            </form>
          )}
        </section>

        {/* Policies summary */}
        <section className="space-y-2 border-t border-[var(--border-hairline)] pt-4">
          <h3 className="font-mono text-[10px] font-semibold tracking-wider uppercase text-[var(--ink-muted)]">
            {messages.policiesTitle} ({policies.length})
          </h3>
          {policies.length === 0 ? (
            <p className="text-[11px] text-[var(--ink-muted)]">{messages.noPolicies}</p>
          ) : (
            <div className="space-y-1.5">
              {policies.map((pol) => (
                <div
                  key={pol.id}
                  className="border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-2 font-mono text-[10px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-semibold text-[var(--ink-primary)]">
                      {pol.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => onDeletePolicy(pol.id)}
                      aria-label={`${messages.delete} ${pol.name}`}
                      className="text-[var(--ink-muted)] hover:text-[var(--accent-terracotta)]"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                  <p className="mt-0.5 text-[var(--ink-muted)]">
                    FOR {pol.command} TO {pol.roles.join(', ')}
                  </p>
                  {pol.usingExpr && (
                    <p className="mt-1 break-words text-[var(--ink-secondary)]">
                      USING ({pol.usingExpr})
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        <p className="border-t border-[var(--border-hairline)] pt-3 text-[11px] text-[var(--ink-muted)]">
          {messages.viewSqlNote}
        </p>
      </div>
    </aside>
  );
}
