'use client';

import {
  AlertTriangle,
  Camera,
  Check,
  Code2,
  Copy,
  Download,
  FileCode2,
  GitCompare,
  Upload,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatMessage, type Messages } from '@/i18n';
import type { StudioDocumentState, StudioSnapshot } from '@/lib/crdt/types';
import {
  exportDrizzleSchema,
  exportJsonSnapshot,
  exportMermaidEr,
  exportPostgresDdl,
  exportPrismaSchema,
} from '@/lib/schema/codegen';
import { parsePostgresDdl, SAMPLE_IMPORT_DDL } from '@/lib/schema/ddl-parser';
import { computeMigrationDiff } from '@/lib/schema/diff';

export type ToolsTab = 'import' | 'diff' | 'export';
type ExportFormat = 'sql' | 'drizzle' | 'prisma' | 'mermaid' | 'json';

interface SchemaToolsModalProps {
  initialTab: ToolsTab;
  docState: StudioDocumentState;
  messages: {
    tools: Messages['tools'];
    importDdl: Messages['importDdl'];
    migration: Messages['migration'];
    exports: Messages['exports'];
  };
  onClose: () => void;
  onImportDdl: (sql: string) => Promise<void>;
  onSaveSnapshot: (label: string) => StudioSnapshot;
}

function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const EXPORT_FILENAMES: Record<ExportFormat, string> = {
  sql: 'quarry-schema.sql',
  drizzle: 'schema.ts',
  prisma: 'schema.prisma',
  mermaid: 'schema.mmd',
  json: 'quarry-snapshot.json',
};

export function SchemaToolsModal({
  initialTab,
  docState,
  messages,
  onClose,
  onImportDdl,
  onSaveSnapshot,
}: SchemaToolsModalProps) {
  const [tab, setTab] = useState<ToolsTab>(initialTab);
  const [ddlInput, setDdlInput] = useState(SAMPLE_IMPORT_DDL);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const [snapshotLabel, setSnapshotLabel] = useState('');
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<string>(
    docState.snapshots[0]?.id ?? ''
  );

  const [exportFormat, setExportFormat] = useState<ExportFormat>('drizzle');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const parsedPreview = useMemo(() => parsePostgresDdl(ddlInput), [ddlInput]);

  const activeSnapshot = useMemo(
    () =>
      docState.snapshots.find((s) => s.id === selectedSnapshotId) ??
      docState.snapshots[0] ??
      null,
    [docState.snapshots, selectedSnapshotId]
  );

  const diffResult = useMemo(() => {
    if (!activeSnapshot) return null;
    return computeMigrationDiff(activeSnapshot, docState);
  }, [activeSnapshot, docState]);

  const exportContent = useMemo(() => {
    switch (exportFormat) {
      case 'sql':
        return exportPostgresDdl(docState);
      case 'drizzle':
        return exportDrizzleSchema(docState);
      case 'prisma':
        return exportPrismaSchema(docState);
      case 'mermaid':
        return exportMermaidEr(docState);
      case 'json':
        return exportJsonSnapshot(docState);
    }
  }, [exportFormat, docState]);

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
    } catch {
      // Clipboard API can fail in restricted iframes.
    }
  };

  const handleImportSubmit = async () => {
    setImporting(true);
    setImportError(null);
    try {
      await onImportDdl(ddlInput);
      onClose();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : String(err));
    } finally {
      setImporting(false);
    }
  };

  const handleCreateSnapshot = (e: React.FormEvent) => {
    e.preventDefault();
    const label =
      snapshotLabel.trim() || `v${docState.snapshots.length + 1} (${new Date().toLocaleTimeString()})`;
    const created = onSaveSnapshot(label);
    setSelectedSnapshotId(created.id);
    setSnapshotLabel('');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 backdrop-blur-xs sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={messages.tools.modalTitle}
    >
      <div className="quarry-shadow-lg quarry-modal-enter flex h-[82vh] max-h-[680px] w-full max-w-4xl flex-col overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-3">
          <div className="flex items-center gap-3">
            <FileCode2 className="h-4 w-4 text-[var(--accent-cobalt)]" />
            <h2 className="font-mono text-sm font-semibold text-[var(--ink-primary)]">
              {messages.tools.modalTitle}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={messages.tools.close}
            className="quarry-press flex h-7 w-7 items-center justify-center rounded border border-[var(--border-hairline)] text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)]"
          >
            <X className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 font-mono text-[11px]">
          <button
            type="button"
            data-testid="tools-tab-import"
            onClick={() => setTab('import')}
            className={`inline-flex items-center gap-1.5 px-4 py-2 ${
              tab === 'import'
                ? 'border-b-2 border-[var(--accent-cobalt)] font-semibold text-[var(--ink-primary)]'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <Upload className="h-3.5 w-3.5" />
            {messages.tools.tabs.import}
          </button>
          <button
            type="button"
            data-testid="tools-tab-diff"
            onClick={() => setTab('diff')}
            className={`inline-flex items-center gap-1.5 px-4 py-2 ${
              tab === 'diff'
                ? 'border-b-2 border-[var(--accent-cobalt)] font-semibold text-[var(--ink-primary)]'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <GitCompare className="h-3.5 w-3.5" />
            {messages.tools.tabs.diff}
            {diffResult && diffResult.changes.length > 0 && (
              <span className="bg-[var(--accent-cobalt)]/15 px-1.5 text-[9.5px] tabular-nums text-[var(--accent-cobalt)]">
                {diffResult.changes.length}
              </span>
            )}
          </button>
          <button
            type="button"
            data-testid="tools-tab-export"
            onClick={() => setTab('export')}
            className={`inline-flex items-center gap-1.5 px-4 py-2 ${
              tab === 'export'
                ? 'border-b-2 border-[var(--accent-cobalt)] font-semibold text-[var(--ink-primary)]'
                : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
            }`}
          >
            <Code2 className="h-3.5 w-3.5" />
            {messages.tools.tabs.export}
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-hidden p-4">
          {tab === 'import' && (
            <div className="flex h-full flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="max-w-2xl text-xs text-[var(--ink-secondary)]">
                  {messages.importDdl.hint}
                </p>
                <button
                  type="button"
                  onClick={() => setDdlInput(SAMPLE_IMPORT_DDL)}
                  className="border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 font-mono text-[10.5px] text-[var(--ink-primary)]"
                >
                  {messages.importDdl.loadSample}
                </button>
              </div>

              <textarea
                data-testid="import-ddl-textarea"
                value={ddlInput}
                onChange={(e) => setDdlInput(e.target.value)}
                spellCheck={false}
                className="min-h-0 flex-1 resize-none border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3 font-mono text-[11.5px] leading-relaxed text-[var(--ink-primary)] focus:border-[var(--accent-cobalt)] focus:outline-none"
              />

              {importError && (
                <div className="border border-[var(--accent-terracotta)]/50 bg-[var(--accent-terracotta)]/10 p-2.5 font-mono text-[11px] text-[var(--accent-terracotta)]">
                  {messages.importDdl.errorPrefix}: {importError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                <span className="tabular-nums text-[var(--ink-secondary)]">
                  {formatMessage(messages.importDdl.parseSummary, {
                    tables: parsedPreview.tables.length,
                    relations: parsedPreview.relations.length,
                    indexes: parsedPreview.indexes.length,
                    policies: parsedPreview.policies.length,
                  })}
                </span>
                <button
                  type="button"
                  data-testid="import-ddl-submit"
                  disabled={importing || parsedPreview.tables.length === 0}
                  onClick={() => void handleImportSubmit()}
                  className="quarry-press inline-flex items-center gap-1.5 rounded border border-[var(--accent-cobalt)] bg-[var(--accent-cobalt)] ps-3 pe-3.5 py-1.5 font-semibold text-white hover:opacity-90 disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {importing ? messages.importDdl.importing : messages.importDdl.submit}
                </button>
              </div>
            </div>
          )}

          {tab === 'diff' && (
            <div className="flex h-full flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-mono text-[11px]">
                  <span className="text-[var(--ink-muted)]">{messages.migration.compareLabel}:</span>
                  <select
                    value={activeSnapshot?.id ?? ''}
                    onChange={(e) => setSelectedSnapshotId(e.target.value)}
                    className="border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px]"
                  >
                    {docState.snapshots.map((snap) => (
                      <option key={snap.id} value={snap.id}>
                        {snap.label}
                      </option>
                    ))}
                  </select>
                  <span className="text-[var(--ink-secondary)]">{messages.migration.toCurrent}</span>
                </div>

                <form onSubmit={handleCreateSnapshot} className="flex items-center gap-1.5">
                  <input
                    value={snapshotLabel}
                    onChange={(e) => setSnapshotLabel(e.target.value)}
                    placeholder={messages.migration.snapshotPlaceholder}
                    className="w-40 border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1 font-mono text-[11px]"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1 border border-[var(--border-strong)] bg-[var(--ink-primary)] px-2.5 py-1 font-mono text-[11px] font-medium text-[var(--bg-canvas)]"
                  >
                    <Camera className="h-3 w-3" />
                    {messages.migration.saveSnapshot}
                  </button>
                </form>
              </div>

              {diffResult && diffResult.destructiveCount > 0 && (
                <div className="flex items-center gap-2 border border-[var(--accent-terracotta)]/50 bg-[var(--accent-terracotta)]/10 px-3 py-2 font-mono text-[11px] text-[var(--accent-terracotta)]">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>
                    {formatMessage(messages.migration.destructiveBanner, {
                      count: diffResult.destructiveCount,
                    })}
                  </span>
                </div>
              )}

              {!diffResult || !diffResult.hasChanges ? (
                <div className="flex flex-1 items-center justify-center border border-[var(--border-hairline)] bg-[var(--bg-elevated)] font-mono text-xs text-[var(--ink-muted)]">
                  {messages.migration.noChanges}
                </div>
              ) : (
                <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-2">
                  <div className="space-y-1.5 overflow-y-auto border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-2.5">
                    {diffResult.changes.map((c) => (
                      <div
                        key={c.id}
                        className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 font-mono text-[10.5px]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-semibold text-[var(--ink-primary)]">
                            {c.target}
                          </span>
                          <span
                            className={`shrink-0 px-1.5 py-0.5 text-[9px] font-semibold ${
                              c.destructive
                                ? 'bg-[var(--accent-terracotta)]/15 text-[var(--accent-terracotta)]'
                                : 'bg-[var(--accent-emerald)]/15 text-[var(--accent-emerald)]'
                            }`}
                          >
                            {c.destructive
                              ? messages.migration.destructiveTag
                              : messages.migration.safeTag}
                          </span>
                        </div>
                        {c.warningReason && (
                          <p className="mt-1 text-[10px] text-[var(--accent-terracotta)]">
                            {c.warningReason}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="flex min-h-0 flex-col border border-[var(--border-strong)] bg-[var(--bg-elevated)]">
                    <div className="flex items-center justify-end gap-1.5 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5">
                      <button
                        type="button"
                        onClick={() => void handleCopy('mig', diffResult.sql)}
                        className="inline-flex items-center gap-1 border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[10px]"
                      >
                        {copiedKey === 'mig' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        {copiedKey === 'mig' ? messages.migration.copied : messages.migration.copySql}
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadTextFile('migration.sql', diffResult.sql)}
                        className="inline-flex items-center gap-1 border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[10px]"
                      >
                        <Download className="h-3 w-3" />
                        {messages.migration.downloadSql}
                      </button>
                    </div>
                    <pre className="min-h-0 flex-1 overflow-auto p-3 font-mono text-[11px] leading-relaxed text-[var(--ink-primary)]">
                      {diffResult.sql}
                    </pre>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'export' && (
            <div className="flex h-full flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1 font-mono text-[10.5px]">
                  {(['sql', 'drizzle', 'prisma', 'mermaid', 'json'] as ExportFormat[]).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      data-testid={`export-fmt-${fmt}`}
                      onClick={() => setExportFormat(fmt)}
                      className={`border px-2.5 py-1 transition-colors ${
                        exportFormat === fmt
                          ? 'border-[var(--accent-cobalt)] bg-[var(--accent-cobalt)] text-white'
                          : 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      {messages.exports.formats[fmt]}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5 font-mono text-[10.5px]">
                  <button
                    type="button"
                    onClick={() => void handleCopy(exportFormat, exportContent)}
                    className="inline-flex items-center gap-1 border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1"
                  >
                    {copiedKey === exportFormat ? (
                      <Check className="h-3 w-3 text-[var(--accent-emerald)]" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    {copiedKey === exportFormat ? messages.exports.copied : messages.exports.copy}
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadTextFile(EXPORT_FILENAMES[exportFormat], exportContent)}
                    className="inline-flex items-center gap-1 border border-[var(--border-strong)] bg-[var(--ink-primary)] px-2.5 py-1 text-[var(--bg-canvas)]"
                  >
                    <Download className="h-3 w-3" />
                    {messages.exports.download}
                  </button>
                </div>
              </div>

              <pre
                data-testid="export-code-output"
                className="min-h-0 flex-1 overflow-auto border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3 font-mono text-[11px] leading-relaxed text-[var(--ink-primary)]"
              >
                {exportContent}
              </pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
