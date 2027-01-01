'use client';

import NumberFlow, { NumberFlowGroup } from '@number-flow/react';
import {
  ChevronDown,
  ChevronUp,
  Command,
  Compass,
  Database,
  ExternalLink,
  FileCode2,
  Keyboard,
  Languages,
  LayoutGrid,
  Moon,
  Plus,
  Redo2,
  RotateCcw,
  ShieldCheck,
  Sun,
  Table2,
  TerminalSquare,
  Undo2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { QuarryLogo } from '@/components/brand/QuarryLogo';
import { SpatialCanvas } from '@/components/canvas/SpatialCanvas';
import { ExplainTreeIcon, RlsShieldIcon } from '@/components/icons/QuarryIcons';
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
import { detectBottlenecks, type BottleneckAdvice } from '@/lib/explain/advisor';
import { parseExplainResult, type ParsedExplainPlan } from '@/lib/explain/parser';
import { RLS_PERSONA_LIST } from '@/lib/pg/personas';
import { getPreset, PRESET_LIST } from '@/lib/pg/presets';
import type {
  BootProgressMessage,
  IntrospectedSchema,
  PresetId,
  QueryResultPayload,
  RlsInspectPayload,
  RlsPersonaId,
} from '@/lib/pg/types';
import { PgRpcError, PgWorkerClient } from '@/lib/pg/worker-client';
import { CommandPalette, type PaletteCommand } from './CommandPalette';
import { ExplainPanel } from './ExplainPanel';
import { GuidedChecklist, type ChecklistProgress } from './GuidedChecklist';
import { RlsSandboxPanel } from './RlsSandboxPanel';
import { SchemaInspectorDrawer } from './SchemaInspectorDrawer';
import { SchemaToolsModal, type ToolsTab } from './SchemaToolsModal';
import { ShortcutsModal } from './ShortcutsModal';
import { SqlEditorPanel } from './SqlEditorPanel';

type DockTab = 'sql' | 'explain' | 'rls';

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
    c: state.columns.map((c) => [
      c.id,
      c.tableId,
      c.name,
      c.type,
      c.nullable,
      c.isPrimaryKey,
      c.isUnique,
    ]),
    r: state.relations.map((r) => [
      r.id,
      r.name,
      r.sourceTableId,
      r.sourceColumnId,
      r.targetTableId,
      r.targetColumnId,
      r.onDelete,
    ]),
    i: state.indexes.map((i) => [i.id, i.tableId, i.name, i.columns, i.unique, i.method]),
    p: state.policies.map((p) => [
      p.id,
      p.tableId,
      p.name,
      p.command,
      p.roles,
      p.usingExpr,
      p.withCheckExpr,
      p.enabled,
    ]),
  });
}

function splitTemplate(template: string, token: string): [string, string] {
  const idx = template.indexOf(token);
  if (idx === -1) return ['', ''];
  return [template.slice(0, idx), template.slice(idx + token.length)];
}

export function StudioWorkbench() {
  const { locale, theme, messages, toggleLocale, toggleTheme } = usePreferences();
  const numberLocale = locale === 'tr' ? 'tr-TR' : 'en-US';
  const [tableCountPrefix, tableCountSuffix] = splitTemplate(messages.canvas.tableCount, '{count}');
  const [totalRowsPrefix, totalRowsSuffix] = splitTemplate(messages.canvas.totalRows, '{count}');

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
  const [watchdogBanner, setWatchdogBanner] = useState<string | null>(null);

  const [docState, setDocState] = useState<StudioDocumentState | null>(null);
  const [rowCounts, setRowCounts] = useState<Record<string, number>>({});
  const [rlsVisibleCounts, setRlsVisibleCounts] = useState<Record<string, number>>({});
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

  // Phase 3: SQL, EXPLAIN, Benchmark Diff & RLS Sandbox state
  const [dockOpen, setDockOpen] = useState(true);
  const [dockTab, setDockTab] = useState<DockTab>('sql');
  const [sql, setSql] = useState(getPreset('saas_billing').diagnosticQueries[0]?.sql ?? '');
  const [queryRunning, setQueryRunning] = useState(false);
  const [queryResult, setQueryResult] = useState<QueryResultPayload | null>(null);
  const [queryError, setQueryError] = useState<{
    code?: string;
    message: string;
    detail?: string;
  } | null>(null);
  const [explainPlan, setExplainPlan] = useState<ParsedExplainPlan | null>(null);
  const [baselinePlan, setBaselinePlan] = useState<ParsedExplainPlan | null>(null);
  const [focusedTableName, setFocusedTableName] = useState<string | null>(null);
  const [applyingIndexId, setApplyingIndexId] = useState<string | null>(null);

  const [activePersona, setActivePersona] = useState<RlsPersonaId>('postgres');
  const [rlsTable, setRlsTable] = useState<string>('invoices');
  const [rlsInspection, setRlsInspection] = useState<RlsInspectPayload | null>(null);

  // Phase 4: Tools Modal, Command Palette, Shortcuts & 60s Guided Checklist
  const [toolsModalTab, setToolsModalTab] = useState<ToolsTab | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [checklistVisible, setChecklistVisible] = useState(true);
  const [checklistProgress, setChecklistProgress] = useState<ChecklistProgress>({
    ranExplain: false,
    appliedIndex: false,
    switchedRls: false,
    testedMultiplayer: false,
  });

  const activePersonaRef = useRef<RlsPersonaId>('postgres');
  const rlsTableRef = useRef<string>('invoices');

  const refreshRlsData = useCallback(async (persona: RlsPersonaId, tableOverride?: string) => {
    const client = workerRef.current;
    if (!client) return;

    try {
      const summary = await client.inspectRlsSummary(persona);
      const visMap: Record<string, number> = {};
      for (const entry of summary) {
        visMap[entry.table] = entry.visibleRows;
      }
      setRlsVisibleCounts(visMap);

      const candidate =
        tableOverride ??
        (summary.some((s) => s.table === rlsTableRef.current)
          ? rlsTableRef.current
          : summary.find((s) => s.rlsEnabled)?.table ?? summary[0]?.table);

      if (candidate) {
        rlsTableRef.current = candidate;
        setRlsTable(candidate);
        const detail = await client.inspectRls(candidate, persona, 25);
        setRlsInspection(detail);
      } else {
        setRlsInspection(null);
      }
    } catch {
      // Transient schema states during rapid editing do not crash workbench.
    }
  }, []);

  const scheduleDdlReconcile = useCallback(
    (nextState: StudioDocumentState) => {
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
          void refreshRlsData(activePersonaRef.current);
        } catch (err) {
          setDdlStatus('error');
          setDdlError(err instanceof Error ? err.message : String(err));
        }
      }, 150);
    },
    [refreshRlsData]
  );

  const bootPreset = useCallback(
    async (targetPreset: PresetId, forceReplace = false) => {
      const client = workerRef.current;
      const crdt = crdtRef.current;
      if (!client || !crdt) return;

      setBootReady(false);
      setBootError(null);
      setPresetId(targetPreset);
      setExplainPlan(null);
      setBaselinePlan(null);
      setQueryResult(null);
      setQueryError(null);

      try {
        const schema = forceReplace
          ? await client.reset(targetPreset)
          : await client.boot(targetPreset);

        const preset = getPreset(targetPreset);
        const hadPersistedDoc = !forceReplace && crdt.tables.size > 0;

        if (hadPersistedDoc) {
          // Reconcile persisted Y.Doc edits on top of the freshly booted preset DB.
          const baseDoc = new QuarryCrdtDoc();
          baseDoc.hydrateFromIntrospectedSchema(targetPreset, schema, preset.diagnosticQueries, {
            forceReplace: true,
          });
          const persistedState = crdt.getState();
          const replayStatements = compileSchemaDelta(baseDoc.getState(), persistedState);
          baseDoc.dispose();
          if (replayStatements.length > 0) {
            const replayed = await client.applyDdl(replayStatements, true);
            setRowCounts(buildRowCounts(replayed.stats));
            setTotalRows(replayed.stats.totalRows);
          } else {
            setRowCounts(buildRowCounts(schema));
            setTotalRows(schema.totalRows);
          }
        } else {
          crdt.hydrateFromIntrospectedSchema(targetPreset, schema, preset.diagnosticQueries, {
            forceReplace,
          });
          setRowCounts(buildRowCounts(schema));
          setTotalRows(schema.totalRows);
        }

        if (forceReplace || crdt.getState().snapshots.length === 0) {
          crdt.saveSnapshot(messages.migration.initialLabel);
        }

        const currentState = crdt.getState();
        lastAppliedStateRef.current = currentState;
        lastStructSigRef.current = structuralSignature(currentState);
        setDocState(currentState);
        setSql(preset.diagnosticQueries[0]?.sql ?? 'SELECT 1;');
        setCanUndo(crdt.canUndo());
        setCanRedo(crdt.canRedo());
        setBootReady(true);

        const preferredTable =
          schema.tables.find((t) => t.name === 'invoices')?.name ??
          schema.tables.find((t) => t.rlsEnabled)?.name ??
          schema.tables[0]?.name ??
          '';
        void refreshRlsData(activePersonaRef.current, preferredTable || undefined);
      } catch (err) {
        setBootError(err instanceof Error ? err.message : String(err));
      }
    },
    [refreshRlsData, messages.migration.initialLabel]
  );

  useEffect(() => {
    const resolvedRoomId = getOrCreateRoomId();
    queueMicrotask(() => {
      setRoomId(resolvedRoomId);
      try {
        if (localStorage.getItem('quarry_checklist_dismissed') === '1') {
          setChecklistVisible(false);
        }
      } catch {
        // Ignore storage errors in sandboxed tabs.
      }
    });

    const crdt = new QuarryCrdtDoc();
    crdtRef.current = crdt;

    const sync = new RoomSyncManager({
      roomId: resolvedRoomId,
      crdt,
      enableIndexedDb: true,
      onPeersChange: (nextPeers) => {
        setPeers(nextPeers);
        if (nextPeers.length > 0) {
          setChecklistProgress((prev) =>
            prev.testedMultiplayer ? prev : { ...prev, testedMultiplayer: true }
          );
        }
      },
      onModeChange: (mode) => setSyncMode(mode),
      onIndexedDbSynced: () => setIdbPersisted(true),
    });
    syncRef.current = sync;

    const worker = new PgWorkerClient();
    workerRef.current = worker;

    const unsubProgress = worker.onBootProgress((evt) => {
      setBootState(evt);
    });

    const unsubRecovery = worker.onWatchdogRecovery(async ({ presetId: recoveredPreset }) => {
      try {
        const schema = await worker.introspect();
        const preset = getPreset(recoveredPreset);
        const baseDoc = new QuarryCrdtDoc();
        baseDoc.hydrateFromIntrospectedSchema(recoveredPreset, schema, preset.diagnosticQueries, {
          forceReplace: true,
        });
        const delta = compileSchemaDelta(baseDoc.getState(), crdt.getState());
        baseDoc.dispose();
        if (delta.length > 0) {
          const applied = await worker.applyDdl(delta, true);
          setRowCounts(buildRowCounts(applied.stats));
          setTotalRows(applied.stats.totalRows);
        }
        lastAppliedStateRef.current = crdt.getState();
        lastStructSigRef.current = structuralSignature(crdt.getState());
        void refreshRlsData(activePersonaRef.current);
      } catch {
        // Recovery banner still surfaces even if custom DDL replay requires manual adjustment.
      }
      setWatchdogBanner(messages.boot.watchdogRecovered);
    });

    const unsubDoc = crdt.subscribe((nextState, origin) => {
      setDocState(nextState);
      setCanUndo(crdt.canUndo());
      setCanRedo(crdt.canRedo());
      if (origin !== HYDRATE_ORIGIN) {
        scheduleDdlReconcile(nextState);
      }
    });

    let cancelled = false;
    void sync.waitForIndexedDbSync(600).then(() => {
      if (cancelled) return;
      const persistedPreset =
        crdt.tables.size > 0 ? crdt.getState().meta.presetId : 'saas_billing';
      void bootPreset(persistedPreset, false);
    });

    return () => {
      cancelled = true;
      if (ddlTimerRef.current) clearTimeout(ddlTimerRef.current);
      unsubProgress();
      unsubRecovery();
      unsubDoc();
      sync.dispose();
      crdt.dispose();
      worker.dispose();
    };
  }, [bootPreset, scheduleDdlReconcile, refreshRlsData, messages.boot.watchdogRecovered]);

  // Global shortcuts: Cmd/Ctrl+K (Palette), ? (Shortcuts), Cmd/Ctrl+Z (Local Undo/Redo)
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
        return;
      }

      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((prev) => !prev);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) crdtRef.current?.redo();
        else crdtRef.current?.undo();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  const handlePersonaChange = useCallback(
    (next: RlsPersonaId) => {
      activePersonaRef.current = next;
      setActivePersona(next);
      syncRef.current?.updateAwareness({ activePersona: next });
      if (next !== 'postgres') {
        setChecklistProgress((prev) =>
          prev.switchedRls ? prev : { ...prev, switchedRls: true }
        );
      }
      if (bootReady) {
        void refreshRlsData(next);
      }
    },
    [bootReady, refreshRlsData]
  );

  const handleRlsTableChange = useCallback(
    (nextTable: string) => {
      rlsTableRef.current = nextTable;
      setRlsTable(nextTable);
      if (bootReady) {
        void refreshRlsData(activePersonaRef.current, nextTable);
      }
    },
    [bootReady, refreshRlsData]
  );

  const handleRunSql = useCallback(async () => {
    const client = workerRef.current;
    if (!client || !bootReady) return;
    setQueryRunning(true);
    setQueryError(null);
    setDockOpen(true);
    setDockTab('sql');
    try {
      const res = await client.query({
        sql,
        maxRows: 500,
        timeoutMs: 5000,
        role: activePersonaRef.current,
      });
      setQueryResult(res);
    } catch (err) {
      if (err instanceof PgRpcError) {
        setQueryError({ code: err.code, message: err.message, detail: err.detail });
      } else {
        setQueryError({ message: err instanceof Error ? err.message : String(err) });
      }
    } finally {
      setQueryRunning(false);
    }
  }, [sql, bootReady]);

  const handleRunExplain = useCallback(async () => {
    const client = workerRef.current;
    if (!client || !bootReady) return;
    setQueryRunning(true);
    setQueryError(null);
    setDockOpen(true);
    setDockTab('explain');
    try {
      const raw = await client.explain({
        sql,
        timeoutMs: 5000,
        role: activePersonaRef.current,
      });
      const parsed = parseExplainResult(raw);
      setExplainPlan(parsed);
      setChecklistProgress((prev) =>
        prev.ranExplain ? prev : { ...prev, ranExplain: true }
      );
    } catch (err) {
      setDockTab('sql');
      if (err instanceof PgRpcError) {
        setQueryError({ code: err.code, message: err.message, detail: err.detail });
      } else {
        setQueryError({ message: err instanceof Error ? err.message : String(err) });
      }
    } finally {
      setQueryRunning(false);
    }
  }, [sql, bootReady]);

  const handleApplySuggestedIndex = useCallback(
    async (advice: BottleneckAdvice) => {
      const client = workerRef.current;
      const crdt = crdtRef.current;
      if (!client || !crdt || !advice.suggestedIndexSql || !bootReady) return;

      setApplyingIndexId(advice.id);
      try {
        if (explainPlan && !baselinePlan) {
          setBaselinePlan(explainPlan);
        }

        const res = await client.applyDdl([advice.suggestedIndexSql], true);
        setRowCounts(buildRowCounts(res.stats));
        setTotalRows(res.stats.totalRows);

        if (advice.suggestedIndex) {
          const targetTable = crdt
            .getState()
            .tables.find((t) => t.name === advice.suggestedIndex!.tableName);
          if (targetTable) {
            const exists = crdt
              .getState()
              .indexes.some((i) => i.name === advice.suggestedIndex!.indexName);
            if (!exists) {
              crdt.addIndex({
                tableId: targetTable.id,
                name: advice.suggestedIndex.indexName,
                columns: advice.suggestedIndex.columns,
                unique: false,
                method: 'btree',
              });
              const updatedState = crdt.getState();
              lastAppliedStateRef.current = updatedState;
              lastStructSigRef.current = structuralSignature(updatedState);
            }
          }
        }

        const afterRaw = await client.explain({
          sql,
          timeoutMs: 5000,
          role: activePersonaRef.current,
        });
        setExplainPlan(parseExplainResult(afterRaw));
        setChecklistProgress((prev) => ({
          ...prev,
          ranExplain: true,
          appliedIndex: true,
        }));
      } catch (err) {
        setQueryError({ message: err instanceof Error ? err.message : String(err) });
      } finally {
        setApplyingIndexId(null);
      }
    },
    [bootReady, explainPlan, baselinePlan, sql]
  );

  const adviceList = useMemo(() => {
    if (!explainPlan) return [];
    return detectBottlenecks(explainPlan, docState?.tables, docState?.columns);
  }, [explainPlan, docState]);

  const handleSelectionChange = useCallback((ids: Set<string>) => {
    setSelectedIds(ids);
    const first = ids.values().next().value ?? null;
    syncRef.current?.updateAwareness({
      selectedTableIds: Array.from(ids),
      activeTableId: first,
    });
  }, []);

  const handleMoveTables = useCallback(
    (updates: Array<{ id: string; x: number; y: number }>) => {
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

  const handleSplitPeer = useCallback(() => {
    if (typeof window === 'undefined') return;
    setChecklistProgress((prev) =>
      prev.testedMultiplayer ? prev : { ...prev, testedMultiplayer: true }
    );
    const url = new URL(window.location.href);
    url.searchParams.set('room', roomId);
    url.searchParams.set('peer', String(Date.now()).slice(-4));
    window.open(url.toString(), '_blank', 'noopener');
  }, [roomId]);

  const handleToggleOffline = useCallback(() => {
    const sync = syncRef.current;
    if (!sync) return;
    setChecklistProgress((prev) =>
      prev.testedMultiplayer ? prev : { ...prev, testedMultiplayer: true }
    );
    sync.setPartitioned(!sync.isPartitioned());
  }, []);

  const handleImportDdl = useCallback(
    async (rawSql: string) => {
      const client = workerRef.current;
      const crdt = crdtRef.current;
      if (!client || !crdt) return;

      const schema = await client.importDdl(rawSql);
      crdt.hydrateFromIntrospectedSchema('blank', schema, [], { forceReplace: true });
      crdt.saveSnapshot(messages.migration.initialLabel);
      const currentState = crdt.getState();
      lastAppliedStateRef.current = currentState;
      lastStructSigRef.current = structuralSignature(currentState);
      setPresetId('blank');
      setDocState(currentState);
      setRowCounts(buildRowCounts(schema));
      setTotalRows(schema.totalRows);
      setSelectedIds(new Set());
      void refreshRlsData(activePersonaRef.current, schema.tables[0]?.name);
    },
    [messages.migration.initialLabel, refreshRlsData]
  );

  const handleDismissChecklist = useCallback(() => {
    setChecklistVisible(false);
    try {
      localStorage.setItem('quarry_checklist_dismissed', '1');
    } catch {
      // Ignore storage errors.
    }
  }, []);

  const paletteCommands = useMemo<PaletteCommand[]>(
    () => [
      { id: 'run-sql', label: messages.palette.actions.runSql, shortcut: '⌘↵', onRun: () => void handleRunSql() },
      { id: 'run-explain', label: messages.palette.actions.runExplain, shortcut: '⌘⇧↵', onRun: () => void handleRunExplain() },
      {
        id: 'open-rls',
        label: messages.palette.actions.openRls,
        onRun: () => {
          setDockOpen(true);
          setDockTab('rls');
        },
      },
      { id: 'open-import', label: messages.palette.actions.openImport, onRun: () => setToolsModalTab('import') },
      { id: 'open-diff', label: messages.palette.actions.openDiff, onRun: () => setToolsModalTab('diff') },
      { id: 'open-export', label: messages.palette.actions.openExport, onRun: () => setToolsModalTab('export') },
      { id: 'new-table', label: messages.palette.actions.newTable, onRun: handleAddTable },
      { id: 'auto-layout', label: messages.palette.actions.autoLayout, onRun: () => crdtRef.current?.applyAutoLayout() },
      { id: 'split-peer', label: messages.palette.actions.splitPeer, onRun: handleSplitPeer },
      { id: 'toggle-offline', label: messages.palette.actions.toggleOffline, onRun: handleToggleOffline },
      { id: 'undo', label: messages.palette.actions.undo, shortcut: '⌘Z', onRun: () => crdtRef.current?.undo() },
      { id: 'redo', label: messages.palette.actions.redo, shortcut: '⌘⇧Z', onRun: () => crdtRef.current?.redo() },
      { id: 'reset-db', label: messages.palette.actions.resetDb, onRun: () => void bootPreset(presetId, true) },
      { id: 'toggle-theme', label: messages.palette.actions.toggleTheme, onRun: toggleTheme },
      { id: 'toggle-locale', label: messages.palette.actions.toggleLocale, onRun: toggleLocale },
      { id: 'shortcuts', label: messages.palette.actions.shortcuts, shortcut: '?', onRun: () => setShortcutsOpen(true) },
    ],
    [
      messages.palette.actions,
      handleRunSql,
      handleRunExplain,
      handleAddTable,
      handleSplitPeer,
      handleToggleOffline,
      bootPreset,
      presetId,
      toggleTheme,
      toggleLocale,
    ]
  );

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
  const presetQueries = getPreset(presetId).diagnosticQueries;
  const activeRlsTableObj = docState?.tables.find((t) => t.name === rlsTable);

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
      {/* Top Toolbar */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-strong)] bg-[var(--bg-surface)] px-3">
        <div className="flex min-w-0 items-center gap-2">
          <Link
            href="/"
            className="flex shrink-0 items-center gap-1.5 font-mono text-sm font-semibold tracking-tight text-[var(--ink-primary)]"
          >
            <QuarryLogo className="h-6 w-6 text-[var(--ink-primary)]" />
            <span className="hidden sm:inline">{messages.brand.name}</span>
          </Link>

          <span className="hidden h-4 w-px bg-[var(--border-hairline)] sm:block" />

          <select
            value={presetId}
            aria-label={messages.presets.label}
            onChange={(e) => void bootPreset(e.target.value as PresetId, true)}
            className="max-w-[125px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1 font-mono text-[11px] text-[var(--ink-primary)] sm:max-w-none"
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
            className="hidden items-center gap-1 border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1 font-mono text-[11px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] xl:inline-flex"
          >
            <RotateCcw className="h-3 w-3" />
            {messages.presets.resetDb}
          </button>

          <button
            type="button"
            onClick={handleAddTable}
            className="quarry-press inline-flex items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--ink-primary)] ps-2 pe-2.5 py-1 font-mono text-[11px] font-medium text-[var(--bg-canvas)] hover:opacity-90"
          >
            <Plus className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
            <span className="hidden sm:inline">{messages.toolbar.addTable}</span>
          </button>

          <button
            type="button"
            onClick={() => crdtRef.current?.applyAutoLayout()}
            title={messages.toolbar.autoLayout}
            className="hidden items-center gap-1 border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1 font-mono text-[11px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] xl:inline-flex"
          >
            <LayoutGrid className="h-3 w-3" />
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

          {/* RLS Persona Switcher */}
          <div className="hidden items-center gap-1 rounded border border-[var(--accent-emerald)]/45 bg-[var(--accent-emerald)]/8 px-2 py-0.5 md:flex">
            <RlsShieldIcon className="h-4 w-4 text-[var(--accent-emerald)]" />
            <select
              data-testid="rls-persona-select"
              aria-label={messages.workbench.personaLabel}
              value={activePersona}
              onChange={(e) => handlePersonaChange(e.target.value as RlsPersonaId)}
              className="bg-transparent font-mono text-[10.5px] font-medium text-[var(--accent-emerald)] focus:outline-none"
            >
              {RLS_PERSONA_LIST.map((p) => (
                <option key={p.id} value={p.id} className="bg-[var(--bg-elevated)] text-[var(--ink-primary)]">
                  {messages.rls.personas[p.id]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <span
            className="hidden items-center gap-1 border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 py-1 font-mono text-[10.5px] tabular-nums text-[var(--ink-secondary)] 2xl:inline-flex"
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
              {isOffline ? messages.toolbar.reconnectSync : messages.toolbar.simulateOffline}
            </span>
          </button>

          <button
            type="button"
            onClick={handleSplitPeer}
            data-testid="split-peer-btn"
            className="hidden items-center gap-1 border border-[var(--accent-cobalt)]/50 bg-[var(--accent-cobalt)]/10 px-2 py-1 font-mono text-[11px] font-medium text-[var(--accent-cobalt)] hover:bg-[var(--accent-cobalt)]/20 md:inline-flex"
          >
            <ExternalLink className="h-3 w-3" />
            <span className="hidden xl:inline">{messages.toolbar.splitPeer}</span>
          </button>

          <button
            type="button"
            onClick={() => setToolsModalTab('export')}
            data-testid="open-tools-btn"
            className="hidden items-center gap-1 border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1 font-mono text-[11px] text-[var(--ink-primary)] hover:bg-[var(--bg-canvas)] sm:inline-flex"
          >
            <FileCode2 className="h-3 w-3" />
            <span className="hidden lg:inline">{messages.tools.openButton}</span>
          </button>

          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            data-testid="open-palette-btn"
            aria-label={messages.palette.placeholder}
            className="quarry-press hidden h-7 items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 font-mono text-[10.5px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] md:inline-flex"
          >
            <Command className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
            <kbd className="quarry-kbd rounded-[2px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1 text-[9.5px]">K</kbd>
          </button>

          <button
            type="button"
            onClick={() => setShortcutsOpen(true)}
            aria-label={messages.shortcuts.title}
            className="hidden h-7 w-7 items-center justify-center border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] xl:inline-flex"
          >
            <Keyboard className="h-3.5 w-3.5" />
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

      {/* Watchdog Recovery Banner */}
      {watchdogBanner && (
        <div
          data-testid="watchdog-banner"
          className="flex items-center justify-between gap-3 border-b border-amber-600/40 bg-amber-500/10 px-4 py-1.5 font-mono text-[11px] text-amber-800 dark:text-amber-300"
        >
          <span>{watchdogBanner}</span>
          <button
            type="button"
            onClick={() => setWatchdogBanner(null)}
            className="shrink-0 border border-current px-2 py-0.5 text-[10.5px] font-semibold"
          >
            {messages.tools.close}
          </button>
        </div>
      )}

      {/* Boot Progress Strip */}
      {!bootReady && (
        <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2">
          <div className="flex items-center justify-between gap-4 font-mono text-[11px]">
            <span className="text-[var(--ink-primary)]">
              {bootError
                ? `${messages.boot.failed}: ${bootError}`
                : `${messages.boot.title} — ${stageLabel}`}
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
            <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-[var(--border-hairline)]">
              <div
                className="h-full w-full origin-left bg-[var(--accent-cobalt)] transition-transform duration-200 ease-out"
                style={{ transform: `scaleX(${bootState.percent / 100})` }}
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

      {/* Main Split Area: Canvas + Right Inspector */}
      <main className="relative flex min-h-0 flex-1 overflow-hidden">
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
            rlsVisibleCounts={rlsVisibleCounts}
            heatByTable={explainPlan?.heatByTable}
            focusedTableName={focusedTableName}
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

          {checklistVisible && !selectedTable && (
            <GuidedChecklist
              progress={checklistProgress}
              messages={messages.checklist}
              onDismiss={handleDismissChecklist}
              onJumpExplain={() => void handleRunExplain()}
              onJumpRls={() => {
                setDockOpen(true);
                setDockTab('rls');
              }}
              onJumpMultiplayer={handleSplitPeer}
            />
          )}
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
          <div className="quarry-drawer-enter absolute inset-y-0 right-0 z-30 w-full md:static md:w-auto">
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

      {/* Bottom Diagnostics Dock: SQL / EXPLAIN ANALYZE / RLS Sandbox */}
      <section
        className={`flex shrink-0 flex-col border-t border-[var(--border-strong)] bg-[var(--bg-surface)] ${
          dockOpen ? 'h-[310px] sm:h-[320px]' : 'h-9'
        }`}
      >
        <div className="flex h-9 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] px-2">
          <div className="flex items-center gap-0.5 overflow-x-auto font-mono text-[11px]">
            <button
              type="button"
              data-testid="dock-tab-sql"
              onClick={() => {
                setDockOpen(true);
                setDockTab('sql');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 ${
                dockOpen && dockTab === 'sql'
                  ? 'border-b-2 border-[var(--accent-cobalt)] font-semibold text-[var(--ink-primary)]'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              <TerminalSquare className="h-3.5 w-3.5" />
              {messages.workbench.tabs.sql}
            </button>
            <button
              type="button"
              data-testid="dock-tab-explain"
              onClick={() => {
                setDockOpen(true);
                setDockTab('explain');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 ${
                dockOpen && dockTab === 'explain'
                  ? 'border-b-2 border-[var(--accent-cobalt)] font-semibold text-[var(--ink-primary)]'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              <ExplainTreeIcon className="h-4 w-4" />
              {messages.workbench.tabs.explain}
              {adviceList.length > 0 && (
                <span className="rounded-[2px] bg-[var(--accent-terracotta)]/15 px-1.5 text-[9.5px] font-semibold tabular-nums text-[var(--accent-terracotta)]">
                  {adviceList.length}
                </span>
              )}
            </button>
            <button
              type="button"
              data-testid="dock-tab-rls"
              onClick={() => {
                setDockOpen(true);
                setDockTab('rls');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 ${
                dockOpen && dockTab === 'rls'
                  ? 'border-b-2 border-[var(--accent-emerald)] font-semibold text-[var(--ink-primary)]'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              <RlsShieldIcon className="h-4 w-4" />
              {messages.workbench.tabs.rls}
            </button>
          </div>

          <button
            type="button"
            onClick={() => setDockOpen((prev) => !prev)}
            aria-label={dockOpen ? messages.workbench.collapseDock : messages.workbench.openDock}
            className="flex h-7 w-7 items-center justify-center text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
          >
            {dockOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
          </button>
        </div>

        {dockOpen && (
          <div className="min-h-0 flex-1 overflow-hidden">
            {dockTab === 'sql' && (
              <SqlEditorPanel
                sql={sql}
                onSqlChange={setSql}
                diagnosticQueries={presetQueries}
                tables={docState?.tables ?? []}
                columns={docState?.columns ?? []}
                result={queryResult}
                error={queryError}
                running={queryRunning}
                messages={messages.sql}
                onRunSql={() => void handleRunSql()}
                onRunExplain={() => void handleRunExplain()}
              />
            )}
            {dockTab === 'explain' && (
              <ExplainPanel
                plan={explainPlan}
                baselinePlan={baselinePlan}
                adviceList={adviceList}
                applyingIndexId={applyingIndexId}
                locale={locale}
                explainMessages={messages.explain}
                benchmarkMessages={messages.benchmark}
                onHoverTable={setFocusedTableName}
                onPinBaseline={() => explainPlan && setBaselinePlan(explainPlan)}
                onClearBaseline={() => setBaselinePlan(null)}
                onApplySuggestedIndex={(adv) => void handleApplySuggestedIndex(adv)}
              />
            )}
            {dockTab === 'rls' && (
              <RlsSandboxPanel
                tables={docState?.tables ?? []}
                activeTable={rlsTable}
                activePersona={activePersona}
                inspection={rlsInspection}
                policies={
                  activeRlsTableObj && docState
                    ? docState.policies.filter((p) => p.tableId === activeRlsTableObj.id)
                    : []
                }
                locale={locale}
                messages={messages.rlsSandbox}
                personaLabels={messages.rls.personas}
                onChangeTable={handleRlsTableChange}
                onChangePersona={handlePersonaChange}
                onAddPolicy={(pol) => crdtRef.current?.upsertPolicy(pol)}
                onTogglePolicy={(id, enabled) => {
                  const existing = docState?.policies.find((p) => p.id === id);
                  if (existing) crdtRef.current?.upsertPolicy({ ...existing, enabled });
                }}
                onDeletePolicy={(id) => crdtRef.current?.deletePolicy(id)}
              />
            )}
          </div>
        )}
      </section>

      {/* Bottom Status Bar */}
      <footer className="flex h-7 shrink-0 items-center justify-between gap-3 border-t border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 font-mono text-[10.5px] tabular-nums text-[var(--ink-secondary)]">
        <div className="flex min-w-0 items-center gap-3">
          <NumberFlowGroup>
            <span className="inline-flex items-center gap-1.5">
              <Database className="h-3 w-3 text-[var(--accent-emerald)]" />
              <span>
                <NumberFlow
                  value={docState?.tables.length ?? 0}
                  locales={numberLocale}
                  prefix={tableCountPrefix}
                  suffix={tableCountSuffix}
                />
              </span>
              <span className="text-[var(--border-strong)]">·</span>
              <span>
                <NumberFlow
                  value={totalRows}
                  locales={numberLocale}
                  prefix={totalRowsPrefix}
                  suffix={totalRowsSuffix}
                />
              </span>
            </span>
          </NumberFlowGroup>
          <span className="hidden text-[var(--border-strong)] sm:inline">|</span>
          <span className="hidden truncate sm:inline">
            {messages.toolbar.roomLabel}:{' '}
            <strong className="text-[var(--ink-primary)]">{roomId}</strong>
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
          {!checklistVisible && (
            <button
              type="button"
              onClick={() => setChecklistVisible(true)}
              className="inline-flex items-center gap-1 text-[var(--accent-cobalt)] hover:underline"
            >
              <Compass className="h-3 w-3" />
              {messages.checklist.reopen}
            </button>
          )}
          <span className="text-[var(--ink-primary)]">{messages.sync[syncMode]}</span>
        </div>
      </footer>

      {toolsModalTab && docState && (
        <SchemaToolsModal
          initialTab={toolsModalTab}
          docState={docState}
          messages={{
            tools: messages.tools,
            importDdl: messages.importDdl,
            migration: messages.migration,
            exports: messages.exports,
          }}
          onClose={() => setToolsModalTab(null)}
          onImportDdl={handleImportDdl}
          onSaveSnapshot={(label) => crdtRef.current!.saveSnapshot(label)}
        />
      )}

      {paletteOpen && (
        <CommandPalette
          commands={paletteCommands}
          tables={docState?.tables ?? []}
          messages={messages.palette}
          onSelectTable={(tid) => handleSelectionChange(new Set([tid]))}
          onClose={() => setPaletteOpen(false)}
        />
      )}

      {shortcutsOpen && (
        <ShortcutsModal
          messages={messages.shortcuts}
          onClose={() => setShortcutsOpen(false)}
        />
      )}
    </div>
  );
}
