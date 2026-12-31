'use client';

import {
  Database,
  ExternalLink,
  Languages,
  LayoutGrid,
  Moon,
  Plus,
  Redo2,
  RotateCcw,
  ShieldCheck,
  Sun,
  Table2,
  Undo2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SpatialCanvas } from '@/components/canvas/SpatialCanvas';
import { usePreferences } from '@/components/providers/PreferencesProvider';
import { formatMessage } from '@/i18n';
import { HYDRATE_ORIGIN, QuarryCrdtDoc } from '@/lib/crdt/doc';
import { compileSchemaDelta } from '@/lib/crdt/reconciler';
import { RoomSyncManager } from '@/lib/crdt/transport';
import type {
  PeerAwarenessState,
  StudioDocumentState,
  SyncMode,
} from '@/lib/crdt/types';
import { getPreset, PRESET_LIST } from '@/lib/pg/presets';
import type {
  BootProgressMessage,
  IntrospectedSchema,
  PresetId,
} from '@/lib/pg/types';
import { PgWorkerClient } from '@/lib/pg/worker-client';
import { SchemaInspectorDrawer } from './SchemaInspectorDrawer';

function getOrCreateRoomId(): string {
  if (typeof window === 'undefined') return 'default';
  const params = new URLSearchParams(window.location.search);
  const existing = params.get('room');
  if (existing && /^[a-zA-Z0-9_-]{3,36}$/.test(existing)) {
    return existing;
  }
  const generated = `qr-${Math.random().toString(36).slice(2, 8)}`;
  params.set('room', generated);
  window.history.replaceState(null, '', `${window.location.pathname}?${params.toString()}`);
  return generated;
}

function buildRowCounts(schema: IntrospectedSchema): Record<string, number> {
  const map: Record<string, number> = {};
  for (const t of schema.tables) {
    map[t.name] = t.rowCount;
  }
  return map;
}

function structuralSignature(state: StudioDocumentState): string {
  return JSON.stringify({
    t: state.tables.map((t) => [t.id, t.name, t.rlsEnabled]),
    c: state.columns.map((c) => [c.id, c.tableId, c.name, c.type, c.nullable, c.isPrimaryKey, c.isUnique]),
    r: state.relations.map((r) => [r.id, r.name, r.sourceTableId, r.sourceColumnId, r.targetTableId, r.targetColumnId, r.onDelete]),
    i: state.indexes.map((i) => [i.id, i.tableId, i.name, i.columns, i.unique, i.method]),
    p: state.policies.map((p) => [p.id, p.tableId, p.name, p.command, p.roles, p.usingExpr, p.withCheckExpr, p.enabled]),
  });
}

export function StudioWorkbench() {
  const { theme, messages, toggleLocale, toggleTheme } = usePreferences();

  const crdtRef = useRef<QuarryCrdtDoc | null>(null);
  const syncRef = useRef<RoomSyncManager | null>(null);
  const workerRef = useRef<PgWorkerClient | null>(null);
  const lastAppliedStateRef = useRef<StudioDocumentState | null>(null);
  const lastStructSigRef = useRef<string>('');
  const ddlTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [roomId, setRoomId] = useState<string>('...');
  const [presetId, setPresetId] = useState<PresetId>('saas_billing');
  const [bootState, setBootState] = useState<BootProgressMessage>({
    type: 'BOOT_PROGRESS',
    stage: 'wasm_init',
    percent: 5,
  });
  const [bootReady, setBootReady] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);

  const [docState, setDocState] = useState<StudioDocumentState | null>(null);
  const [rowCounts, setRowCounts] = useState<Record<string, number>>({});
  const [totalRows, setTotalRows] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [peers, setPeers] = useState<PeerAwarenessState[]>([]);
  const [syncMode, setSyncMode] = useState<SyncMode>('local');
  const [idbPersisted, setIdbPersisted] = useState(false);
  const [ddlStatus, setDdlStatus] = useState<'idle' | 'syncing' | 'error'>('idle');
  const [ddlError, setDdlError] = useState<string | null>(null);
  const [mobileView, setMobileView] = useState<'canvas' | 'tables'>('canvas');
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);

  const scheduleDdlReconcile = useCallback((nextState: StudioDocumentState) => {
    const sig = structuralSignature(nextState);
    if (sig === lastStructSigRef.current) return;

    if (ddlTimerRef.current) clearTimeout(ddlTimerRef.current);
    ddlTimerRef.current = setTimeout(async () => {
      const client = workerRef.current;
      const prevState = lastAppliedStateRef.current;
      if (!client || !prevState) return;

      const statements = compileSchemaDelta(prevState, nextState);
      if (statements.length === 0) {
        lastAppliedStateRef.current = nextState;
        lastStructSigRef.current = sig;
        return;
      }

      setDdlStatus('syncing');
      setDdlError(null);
      try {
        const res = await client.applyDdl(statements, true);
        lastAppliedStateRef.current = nextState;
        lastStructSigRef.current = sig;
        setRowCounts(buildRowCounts(res.stats));
        setTotalRows(res.stats.totalRows);
        setDdlStatus('idle');
      } catch (err) {
        setDdlStatus('error');
        setDdlError(err instanceof Error ? err.message : String(err));
      }
    }, 150);
  }, []);

  const bootPreset = useCallback(async (targetPreset: PresetId, forceReplace = false) => {
    const client = workerRef.current;
    const crdt = crdtRef.current;
    if (!client || !crdt) return;

    setBootReady(false);
    setBootError(null);
    setPresetId(targetPreset);

    try {
      const schema = forceReplace
        ? await client.reset(targetPreset)
        : await client.boot(targetPreset);

      const preset = getPreset(targetPreset);
      crdt.hydrateFromIntrospectedSchema(targetPreset, schema, preset.diagnosticQueries, {
        forceReplace,
      });

      const currentState = crdt.getState();
      lastAppliedStateRef.current = currentState;
      lastStructSigRef.current = structuralSignature(currentState);
      setDocState(currentState);
      setRowCounts(buildRowCounts(schema));
      setTotalRows(schema.totalRows);
      setCanUndo(crdt.canUndo());
      setCanRedo(crdt.canRedo());
      setBootReady(true);
    } catch (err) {
      setBootError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    const resolvedRoomId = getOrCreateRoomId();
    queueMicrotask(() => setRoomId(resolvedRoomId));

    const crdt = new QuarryCrdtDoc();
    crdtRef.current = crdt;

    const sync = new RoomSyncManager({
      roomId: resolvedRoomId,
      crdt,
      enableIndexedDb: true,
      onPeersChange: (nextPeers) => setPeers(nextPeers),
      onModeChange: (mode) => setSyncMode(mode),
      onIndexedDbSynced: () => setIdbPersisted(true),
    });
    syncRef.current = sync;

    const worker = new PgWorkerClient();
    workerRef.current = worker;

    const unsubProgress = worker.onBootProgress((evt) => {
      setBootState(evt);
    });

    const unsubDoc = crdt.subscribe((nextState, origin) => {
      setDocState(nextState);
      setCanUndo(crdt.canUndo());
      setCanRedo(crdt.canRedo());
      if (origin !== HYDRATE_ORIGIN) {
        scheduleDdlReconcile(nextState);
      }
    });

    void bootPreset('saas_billing', false);

    return () => {
      if (ddlTimerRef.current) clearTimeout(ddlTimerRef.current);
      unsubProgress();
      unsubDoc();
      sync.dispose();
      crdt.dispose();
      worker.dispose();
    };
  }, [bootPreset, scheduleDdlReconcile]);

  // Global Undo/Redo keyboard shortcuts (strictly local user origin via Y.UndoManager)
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) crdtRef.current?.redo();
        else crdtRef.current?.undo();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  const handleSelectionChange = useCallback((ids: Set<string>) => {
    setSelectedIds(ids);
    const first = ids.values().next().value ?? null;
    syncRef.current?.updateAwareness({
      selectedTableIds: Array.from(ids),
      activeTableId: first,
    });
  }, []);

  const handleMoveTables = useCallback(
    (updates: Array<{ id: string; x: number; y: number }>, commit: boolean) => {
      if (!commit) {
        // Throttled live movement syncs to peer tabs via Yjs.
        crdtRef.current?.moveTables(updates);
        return;
      }
      crdtRef.current?.moveTables(updates);
    },
    []
  );

  const handleCursorMove = useCallback((cursor: { x: number; y: number } | null) => {
    syncRef.current?.updateAwareness({ cursor }, true);
  }, []);

  const handleAddTable = useCallback(() => {
    const crdt = crdtRef.current;
    if (!crdt) return;
    const count = crdt.getState().tables.length + 1;
    const id = crdt.addTable({
      name: `new_table_${count}`,
      x: 96 + (count % 4) * 48,
      y: 96 + (count % 4) * 48,
    });
    handleSelectionChange(new Set([id]));
  }, [handleSelectionChange]);

  const handleSplitPeer = () => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    url.searchParams.set('room', roomId);
    url.searchParams.set('peer', String(Date.now()).slice(-4));
    window.open(url.toString(), '_blank', 'noopener');
  };

  const handleToggleOffline = () => {
    const sync = syncRef.current;
    if (!sync) return;
    sync.setPartitioned(!sync.isPartitioned());
  };

  const selectedTable = useMemo(() => {
    if (!docState || selectedIds.size !== 1) return null;
    const id = selectedIds.values().next().value;
    return docState.tables.find((t) => t.id === id) ?? null;
  }, [docState, selectedIds]);

  const stageLabel =
    bootState.stage === 'wasm_init'
      ? messages.boot.wasm_init
      : bootState.stage === 'schema_mount'
        ? messages.boot.schema_mount
        : bootState.stage === 'seed_rows'
          ? messages.boot.seed_rows
          : bootState.stage === 'analyze_stats'
            ? messages.boot.analyze_stats
            : messages.boot.ready;

  const isOffline = syncMode === 'offline';

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
      {/* Top Toolbar */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-strong)] bg-[var(--bg-surface)] px-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <Link
            href="/"
            className="flex shrink-0 items-center gap-2 font-mono text-sm font-semibold tracking-tight text-[var(--ink-primary)]"
          >
            <span className="flex h-6 w-6 items-center justify-center border border-[var(--border-strong)] bg-[var(--ink-primary)] text-[11px] font-bold text-[var(--bg-canvas)]">
              Q
            </span>
            <span className="hidden sm:inline">{messages.brand.name}</span>
          </Link>

          <span className="hidden h-4 w-px bg-[var(--border-hairline)] sm:block" />

          <select
            value={presetId}
            aria-label={messages.presets.label}
            onChange={(e) => void bootPreset(e.target.value as PresetId, true)}
            className="max-w-[140px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1 font-mono text-[11px] text-[var(--ink-primary)] sm:max-w-none"
          >
            {PRESET_LIST.map((p) => (
              <option key={p.id} value={p.id}>
                {messages.presets[p.id]}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => void bootPreset(presetId, true)}
            title={messages.presets.resetDb}
            className="hidden items-center gap-1 border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1 font-mono text-[11px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] md:inline-flex"
          >
            <RotateCcw className="h-3 w-3" />
            {messages.presets.resetDb}
          </button>

          <button
            type="button"
            onClick={handleAddTable}
            className="inline-flex items-center gap-1 border border-[var(--border-strong)] bg-[var(--ink-primary)] px-2.5 py-1 font-mono text-[11px] font-medium text-[var(--bg-canvas)] hover:opacity-90"
          >
            <Plus className="h-3 w-3" />
            <span className="hidden sm:inline">{messages.toolbar.addTable}</span>
          </button>

          <button
            type="button"
            onClick={() => crdtRef.current?.applyAutoLayout()}
            title={messages.toolbar.autoLayout}
            className="hidden items-center gap-1 border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1 font-mono text-[11px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] lg:inline-flex"
          >
            <LayoutGrid className="h-3 w-3" />
            {messages.toolbar.autoLayout}
          </button>

          <div className="hidden items-center border border-[var(--border-strong)] bg-[var(--bg-elevated)] sm:flex">
            <button
              type="button"
              onClick={() => crdtRef.current?.undo()}
              disabled={!canUndo}
              title={messages.toolbar.undo}
              aria-label={messages.toolbar.undo}
              className="flex h-7 w-7 items-center justify-center border-r border-[var(--border-hairline)] text-[var(--ink-secondary)] disabled:opacity-35"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => crdtRef.current?.redo()}
              disabled={!canRedo}
              title={messages.toolbar.redo}
              aria-label={messages.toolbar.redo}
              className="flex h-7 w-7 items-center justify-center text-[var(--ink-secondary)] disabled:opacity-35"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <span
            className="hidden items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 py-1 font-mono text-[10.5px] tabular-nums text-[var(--ink-secondary)] xl:inline-flex"
            data-testid="peer-count-badge"
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                isOffline ? 'bg-[var(--accent-terracotta)]' : 'bg-[var(--accent-emerald)]'
              }`}
            />
            {formatMessage(messages.toolbar.peersOnline, { count: peers.length + 1 })}
          </span>

          <button
            type="button"
            onClick={handleToggleOffline}
            data-testid="offline-toggle"
            className={`inline-flex items-center gap-1 border px-2 py-1 font-mono text-[11px] font-medium transition-colors ${
              isOffline
                ? 'border-[var(--accent-terracotta)] bg-[var(--accent-terracotta)]/15 text-[var(--accent-terracotta)]'
                : 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            {isOffline ? <WifiOff className="h-3 w-3" /> : <Wifi className="h-3 w-3" />}
            <span className="hidden lg:inline">
              {isOffline
                ? messages.toolbar.reconnectSync
                : messages.toolbar.simulateOffline}
            </span>
          </button>

          <button
            type="button"
            onClick={handleSplitPeer}
            data-testid="split-peer-btn"
            className="hidden items-center gap-1 border border-[var(--accent-cobalt)]/50 bg-[var(--accent-cobalt)]/10 px-2.5 py-1 font-mono text-[11px] font-medium text-[var(--accent-cobalt)] hover:bg-[var(--accent-cobalt)]/20 md:inline-flex"
          >
            <ExternalLink className="h-3 w-3" />
            {messages.toolbar.splitPeer}
          </button>

          <button
            type="button"
            onClick={toggleLocale}
            aria-label={messages.preferences.switchLocale}
            className="inline-flex h-7 items-center gap-1 border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 font-mono text-[10.5px] font-semibold text-[var(--ink-primary)]"
          >
            <Languages className="h-3 w-3" />
            {messages.preferences.localeCode}
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={
              theme === 'light'
                ? messages.preferences.switchToDark
                : messages.preferences.switchToLight
            }
            className="inline-flex h-7 w-7 items-center justify-center border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--ink-primary)]"
          >
            {theme === 'light' ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
          </button>
        </div>
      </header>

      {/* Offline Partition Banner */}
      {isOffline && (
        <div
          data-testid="offline-banner"
          className="flex items-center justify-between gap-3 border-b border-[var(--accent-terracotta)]/40 bg-[var(--accent-terracotta)]/10 px-4 py-1.5 font-mono text-[11px] text-[var(--accent-terracotta)]"
        >
          <span>{messages.toolbar.offlineBanner}</span>
          <button
            type="button"
            onClick={handleToggleOffline}
            className="shrink-0 border border-[var(--accent-terracotta)] px-2 py-0.5 text-[10.5px] font-semibold hover:bg-[var(--accent-terracotta)] hover:text-white"
          >
            {messages.toolbar.reconnectSync}
          </button>
        </div>
      )}

      {/* Boot Progress Strip */}
      {!bootReady && (
        <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2">
          <div className="flex items-center justify-between gap-4 font-mono text-[11px]">
            <span className="text-[var(--ink-primary)]">
              {bootError ? `${messages.boot.failed}: ${bootError}` : `${messages.boot.title} — ${stageLabel}`}
            </span>
            {bootError ? (
              <button
                type="button"
                onClick={() => void bootPreset(presetId, false)}
                className="border border-[var(--border-strong)] px-2 py-0.5 text-[var(--ink-primary)]"
              >
                {messages.boot.retry}
              </button>
            ) : (
              <span className="tabular-nums text-[var(--ink-muted)]">{bootState.percent}%</span>
            )}
          </div>
          {!bootError && (
            <div className="mt-1.5 h-1 w-full bg-[var(--border-hairline)]">
              <div
                className="h-full bg-[var(--accent-cobalt)] transition-all duration-200"
                style={{ width: `${bootState.percent}%` }}
              />
            </div>
          )}
        </div>
      )}

      {/* Mobile View Switch */}
      <div className="flex border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] md:hidden">
        <button
          type="button"
          onClick={() => setMobileView('canvas')}
          className={`flex-1 py-2 font-mono text-[11px] font-medium ${
            mobileView === 'canvas'
              ? 'border-b-2 border-[var(--accent-cobalt)] text-[var(--ink-primary)]'
              : 'text-[var(--ink-muted)]'
          }`}
        >
          {messages.canvas.mobileSwitchCanvas}
        </button>
        <button
          type="button"
          onClick={() => setMobileView('tables')}
          className={`flex-1 py-2 font-mono text-[11px] font-medium ${
            mobileView === 'tables'
              ? 'border-b-2 border-[var(--accent-cobalt)] text-[var(--ink-primary)]'
              : 'text-[var(--ink-muted)]'
          }`}
        >
          {messages.canvas.mobileSwitchTables} ({docState?.tables.length ?? 0})
        </button>
      </div>

      {/* Main Workspace */}
      <main className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Desktop Canvas (or Mobile canvas tab) */}
        <div
          className={`relative min-w-0 flex-1 ${
            mobileView === 'tables' ? 'hidden md:block' : 'block'
          }`}
        >
          <SpatialCanvas
            tables={docState?.tables ?? []}
            columns={docState?.columns ?? []}
            relations={docState?.relations ?? []}
            indexes={docState?.indexes ?? []}
            rowCounts={rowCounts}
            selectedIds={selectedIds}
            peers={peers}
            labels={{
              selectTool: messages.canvas.selectTool,
              panTool: messages.canvas.panTool,
              zoomIn: messages.canvas.zoomIn,
              zoomOut: messages.canvas.zoomOut,
              fitView: messages.canvas.fitView,
              autoLayout: messages.canvas.autoLayout,
              minimap: messages.canvas.minimap,
              rlsOn: messages.canvas.rlsOn,
              emptyTitle: messages.canvas.emptyTitle,
              emptyHint: messages.canvas.emptyHint,
            }}
            onSelectionChange={handleSelectionChange}
            onMoveTables={handleMoveTables}
            onCursorMove={handleCursorMove}
            onAutoLayout={() => crdtRef.current?.applyAutoLayout()}
          />
        </div>

        {/* Mobile Table Inspect List */}
        {mobileView === 'tables' && (
          <div className="w-full space-y-2 overflow-y-auto p-3 md:hidden">
            {(docState?.tables ?? []).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => handleSelectionChange(new Set([t.id]))}
                className="flex w-full items-center justify-between border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2.5 text-left font-mono text-xs"
              >
                <span className="flex items-center gap-2 font-semibold text-[var(--ink-primary)]">
                  <Table2 className="h-3.5 w-3.5 text-[var(--ink-muted)]" />
                  {t.name}
                </span>
                <span className="flex items-center gap-2 tabular-nums text-[var(--ink-muted)]">
                  {t.rlsEnabled && (
                    <ShieldCheck className="h-3.5 w-3.5 text-[var(--accent-emerald)]" />
                  )}
                  {(rowCounts[t.name] ?? 0).toLocaleString()}
                </span>
              </button>
            ))}
          </div>
        )}

        {/* Right Schema Inspector Drawer */}
        {selectedTable && docState && (
          <div className="absolute inset-y-0 right-0 z-30 w-full md:static md:w-auto">
            <SchemaInspectorDrawer
              key={selectedTable.id}
              table={selectedTable}
              allTables={docState.tables}
              columns={docState.columns.filter((c) => c.tableId === selectedTable.id)}
              allColumns={docState.columns}
              relations={docState.relations.filter((r) => r.sourceTableId === selectedTable.id)}
              indexes={docState.indexes.filter((i) => i.tableId === selectedTable.id)}
              policies={docState.policies.filter((p) => p.tableId === selectedTable.id)}
              messages={messages.inspector}
              onClose={() => handleSelectionChange(new Set())}
              onUpdateTable={(id, patch) => crdtRef.current?.updateTable(id, patch)}
              onDeleteTable={(id) => {
                crdtRef.current?.deleteTable(id);
                handleSelectionChange(new Set());
              }}
              onAddColumn={(input) => crdtRef.current?.addColumn(input)}
              onUpdateColumn={(id, patch) => crdtRef.current?.updateColumn(id, patch)}
              onDeleteColumn={(id) => crdtRef.current?.deleteColumn(id)}
              onAddRelation={(input) => crdtRef.current?.addRelation(input)}
              onDeleteRelation={(id) => crdtRef.current?.deleteRelation(id)}
              onAddIndex={(input) => crdtRef.current?.addIndex(input)}
              onDeleteIndex={(id) => crdtRef.current?.deleteIndex(id)}
              onDeletePolicy={(id) => crdtRef.current?.deletePolicy(id)}
            />
          </div>
        )}
      </main>

      {/* Bottom Status Bar */}
      <footer className="flex h-7 shrink-0 items-center justify-between gap-3 border-t border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 font-mono text-[10.5px] tabular-nums text-[var(--ink-secondary)]">
        <div className="flex min-w-0 items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <Database className="h-3 w-3 text-[var(--accent-emerald)]" />
            <span>
              {formatMessage(messages.canvas.tableCount, {
                count: docState?.tables.length ?? 0,
              })}
            </span>
            <span className="text-[var(--border-strong)]">·</span>
            <span>
              {formatMessage(messages.canvas.totalRows, {
                count: totalRows.toLocaleString(),
              })}
            </span>
          </span>
          <span className="hidden text-[var(--border-strong)] sm:inline">|</span>
          <span className="hidden truncate sm:inline">
            {messages.toolbar.roomLabel}: <strong className="text-[var(--ink-primary)]">{roomId}</strong>
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-3">
          {ddlStatus === 'syncing' && (
            <span className="text-[var(--accent-cobalt)]">{messages.sync.ddlSyncing}</span>
          )}
          {ddlStatus === 'error' && (
            <span
              className="max-w-[200px] truncate text-[var(--accent-terracotta)]"
              title={ddlError ?? undefined}
            >
              {messages.sync.ddlError}
            </span>
          )}
          {ddlStatus === 'idle' && (
            <span className="hidden text-[var(--ink-muted)] sm:inline">
              {messages.sync.ddlSynced}
            </span>
          )}
          {idbPersisted && (
            <span className="hidden text-[var(--ink-muted)] lg:inline">
              {messages.sync.persisted}
            </span>
          )}
          <span className="text-[var(--ink-primary)]">{messages.sync[syncMode]}</span>
        </div>
      </footer>
    </div>
  );
}
