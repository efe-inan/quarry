'use client';

import NumberFlow, { NumberFlowGroup } from '@number-flow/react';
import { Plus, ShieldOff, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { RlsShieldIcon } from '@/components/icons/QuarryIcons';
import { formatMessage, type Locale, type Messages } from '@/i18n';
import type { StudioPolicy, StudioTable } from '@/lib/crdt/types';
import { RLS_PERSONA_LIST } from '@/lib/pg/personas';
import type { RlsInspectPayload, RlsPersonaId } from '@/lib/pg/types';

interface RlsSandboxPanelProps {
  tables: StudioTable[];
  activeTable: string;
  activePersona: RlsPersonaId;
  inspection: RlsInspectPayload | null;
  policies: StudioPolicy[];
  locale: Locale;
  messages: Messages['rlsSandbox'];
  personaLabels: Messages['rls']['personas'];
  onChangeTable: (table: string) => void;
  onChangePersona: (persona: RlsPersonaId) => void;
  onAddPolicy: (input: Omit<StudioPolicy, 'id'>) => void;
  onTogglePolicy: (id: string, enabled: boolean) => void;
  onDeletePolicy: (id: string) => void;
}

function renderCell(val: unknown): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

export function RlsSandboxPanel({
  tables,
  activeTable,
  activePersona,
  inspection,
  policies,
  locale,
  messages,
  personaLabels,
  onChangeTable,
  onChangePersona,
  onAddPolicy,
  onTogglePolicy,
  onDeletePolicy,
}: RlsSandboxPanelProps) {
  const numberLocale = locale === 'tr' ? 'tr-TR' : 'en-US';
  const [sampleTab, setSampleTab] = useState<'visible' | 'blocked'>('visible');
  const [polName, setPolName] = useState('');
  const [polCmd, setPolCmd] = useState<StudioPolicy['command']>('SELECT');
  const [polRoles, setPolRoles] = useState('authenticated');
  const [polUsing, setPolUsing] = useState(
    "tenant_id = NULLIF(current_setting('request.jwt.claims', true)::jsonb ->> 'tenant_id', '')::uuid"
  );

  if (tables.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-6 font-mono text-xs text-[var(--ink-muted)]">
        {messages.emptyTables}
      </div>
    );
  }

  const activeTableObj = tables.find((t) => t.name === activeTable);
  const sampleRows =
    sampleTab === 'visible'
      ? (inspection?.visibleSample ?? [])
      : (inspection?.blockedSample ?? []);
  const sampleCols = sampleRows[0] ? Object.keys(sampleRows[0]) : [];

  const handleCreatePolicy = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTableObj) return;
    const cleanName = polName.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
    if (!cleanName) return;
    onAddPolicy({
      tableId: activeTableObj.id,
      name: cleanName,
      command: polCmd,
      roles: polRoles
        .split(',')
        .map((r) => r.trim())
        .filter(Boolean),
      usingExpr: polUsing.trim() || null,
      withCheckExpr: null,
      enabled: true,
    });
    setPolName('');
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 p-3 lg:flex-row">
      {/* Left: Controls + Transaction Preview + Policy Editor */}
      <div className="flex min-h-0 w-full flex-col gap-2.5 overflow-y-auto lg:w-[42%]">
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="mb-1 block font-mono text-[10px] text-[var(--ink-muted)]">
              {messages.tableLabel}
            </label>
            <select
              value={activeTable}
              onChange={(e) => onChangeTable(e.target.value)}
              className="w-full rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1 font-mono text-[11px]"
            >
              {tables.map((t) => (
                <option key={t.id} value={t.name}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block font-mono text-[10px] text-[var(--ink-muted)]">
              {messages.personaLabel}
            </label>
            <select
              value={activePersona}
              onChange={(e) => onChangePersona(e.target.value as RlsPersonaId)}
              className="w-full rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1 font-mono text-[11px]"
            >
              {RLS_PERSONA_LIST.map((p) => (
                <option key={p.id} value={p.id}>
                  {personaLabels[p.id]}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Summary Counters */}
        {inspection && (
          <NumberFlowGroup>
            <div className="quarry-shadow-sm grid grid-cols-3 divide-x divide-[var(--border-hairline)] overflow-hidden rounded-md border border-[var(--border-hairline)] bg-[var(--bg-elevated)] font-mono tabular-nums">
              <div className="p-2">
                <p className="text-[10px] text-[var(--ink-muted)]">
                  {messages.totalRows}
                </p>
                <p
                  data-value={inspection.totalRows}
                  className="text-sm font-semibold text-[var(--ink-primary)]"
                >
                  <NumberFlow value={inspection.totalRows} locales={numberLocale} />
                </p>
              </div>
              <div className="p-2">
                <p className="text-[10px] text-[var(--accent-emerald)]">
                  {messages.visibleRows}
                </p>
                <p
                  data-testid="rls-visible-count"
                  data-value={inspection.visibleRows}
                  className="text-sm font-semibold text-[var(--accent-emerald)]"
                >
                  <NumberFlow value={inspection.visibleRows} locales={numberLocale} />
                </p>
              </div>
              <div className="p-2">
                <p className="text-[10px] text-[var(--accent-terracotta)]">
                  {messages.blockedRows}
                </p>
                <p
                  data-value={inspection.blockedRows}
                  className="text-sm font-semibold text-[var(--accent-terracotta)]"
                >
                  <NumberFlow value={inspection.blockedRows} locales={numberLocale} />
                </p>
              </div>
            </div>
          </NumberFlowGroup>
        )}

        {/* Rolled-back TX preview */}
        {inspection && (
          <div>
            <p className="mb-1 font-mono text-[10px] text-[var(--ink-muted)]">
              {messages.transactionPreview}
            </p>
            <pre className="overflow-x-auto rounded-md border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-2 font-mono text-[10px] leading-relaxed text-[var(--ink-secondary)]">
              {inspection.sqlPreview}
            </pre>
          </div>
        )}

        {/* Live Policy Editor */}
        <div className="quarry-shadow-sm space-y-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-2.5">
          <h3 className="flex items-center gap-1.5 font-mono text-[10.5px] font-semibold text-[var(--ink-muted)]">
            <RlsShieldIcon className="h-4 w-4 text-[var(--accent-emerald)]" />
            {messages.policyEditorTitle} ({policies.length})
          </h3>

          {policies.length === 0 ? (
            <p className="font-mono text-[10.5px] text-[var(--ink-muted)]">
              {messages.noPolicies}
            </p>
          ) : (
            <div className="space-y-1.5">
              {policies.map((pol) => (
                <div
                  key={pol.id}
                  className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 font-mono text-[10px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-semibold text-[var(--ink-primary)]">
                      {pol.name}
                    </span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onTogglePolicy(pol.id, !pol.enabled)}
                        className={`border px-1.5 py-0.5 text-[9.5px] ${
                          pol.enabled
                            ? 'border-[var(--accent-emerald)]/40 text-[var(--accent-emerald)]'
                            : 'border-[var(--border-strong)] text-[var(--ink-muted)]'
                        }`}
                      >
                        {pol.enabled ? messages.disable : messages.enable}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeletePolicy(pol.id)}
                        aria-label={messages.delete}
                        className="text-[var(--ink-muted)] hover:text-[var(--accent-terracotta)]"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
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

          <form onSubmit={handleCreatePolicy} className="space-y-1.5 border-t border-[var(--border-hairline)] pt-2">
            <div className="grid grid-cols-3 gap-1.5">
              <input
                value={polName}
                onChange={(e) => setPolName(e.target.value)}
                placeholder={messages.policyName}
                className="col-span-2 border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 font-mono text-[10.5px]"
              />
              <select
                value={polCmd}
                onChange={(e) => setPolCmd(e.target.value as StudioPolicy['command'])}
                className="border border-[var(--border-strong)] bg-[var(--bg-surface)] px-1.5 py-1 font-mono text-[10.5px]"
              >
                <option value="SELECT">SELECT</option>
                <option value="INSERT">INSERT</option>
                <option value="UPDATE">UPDATE</option>
                <option value="DELETE">DELETE</option>
                <option value="ALL">ALL</option>
              </select>
            </div>
            <div className="flex gap-1.5">
              <input
                value={polRoles}
                onChange={(e) => setPolRoles(e.target.value)}
                placeholder={messages.roles}
                className="w-28 border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 font-mono text-[10.5px]"
              />
              <input
                value={polUsing}
                onChange={(e) => setPolUsing(e.target.value)}
                placeholder={messages.usingExpr}
                className="min-w-0 flex-1 border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 font-mono text-[10.5px]"
              />
              <button
                type="submit"
                className="quarry-press inline-flex shrink-0 items-center gap-1 rounded border border-[var(--accent-emerald)] bg-[var(--accent-emerald)] ps-2 pe-2.5 py-1 font-mono text-[10.5px] font-medium text-white hover:opacity-90"
              >
                <Plus className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
                {messages.addPolicy}
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* Right: Visible vs Blocked Row Preview */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col border border-[var(--border-strong)] bg-[var(--bg-elevated)]">
        <div className="flex border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] font-mono text-[10.5px]">
          <button
            type="button"
            onClick={() => setSampleTab('visible')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 ${
              sampleTab === 'visible'
                ? 'border-b-2 border-[var(--accent-emerald)] font-semibold text-[var(--accent-emerald)]'
                : 'text-[var(--ink-secondary)]'
            }`}
          >
            <RlsShieldIcon className="h-3.5 w-3.5" />
            {formatMessage(messages.visibleTab, {
              count: inspection?.visibleRows ?? 0,
            })}
          </button>
          <button
            type="button"
            onClick={() => setSampleTab('blocked')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 ${
              sampleTab === 'blocked'
                ? 'border-b-2 border-[var(--accent-terracotta)] font-semibold text-[var(--accent-terracotta)]'
                : 'text-[var(--ink-secondary)]'
            }`}
          >
            <ShieldOff className="h-3 w-3" />
            {formatMessage(messages.blockedTab, {
              count: inspection?.blockedRows ?? 0,
            })}
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-auto">
          {sampleRows.length === 0 ? (
            <div className="flex h-full items-center justify-center p-4 font-mono text-[11px] text-[var(--ink-muted)]">
              {sampleTab === 'visible' ? messages.noVisibleRows : messages.noBlockedRows}
            </div>
          ) : (
            <table className="w-full border-collapse text-left font-mono text-[11px] tabular-nums">
              <thead className="sticky top-0 bg-[var(--bg-surface)]">
                <tr>
                  {sampleCols.map((col) => (
                    <th
                      key={col}
                      className="border-r border-b border-[var(--border-hairline)] px-2.5 py-1.5 font-semibold whitespace-nowrap text-[var(--ink-primary)]"
                    >
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]/60">
                {sampleRows.map((row, rIdx) => (
                  <tr key={rIdx} className="hover:bg-[var(--bg-surface)]/50">
                    {sampleCols.map((col) => (
                      <td
                        key={col}
                        className="border-r border-[var(--border-hairline)]/50 px-2.5 py-1 whitespace-nowrap text-[var(--ink-primary)]"
                      >
                        {renderCell(row[col])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
