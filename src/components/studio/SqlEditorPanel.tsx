'use client';

import { Activity, AlertTriangle, Play } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { formatMessage, type Messages } from '@/i18n';
import type { StudioColumn, StudioTable } from '@/lib/crdt/types';
import type { DiagnosticQuery, QueryResultPayload } from '@/lib/pg/types';

const SQL_KEYWORDS = [
  'SELECT',
  'FROM',
  'WHERE',
  'JOIN',
  'LEFT JOIN',
  'INNER JOIN',
  'ON',
  'AND',
  'OR',
  'ORDER BY',
  'GROUP BY',
  'HAVING',
  'LIMIT',
  'OFFSET',
  'AS',
  'COUNT(*)',
  'SUM(',
  'AVG(',
  'DESC',
  'ASC',
  'NOW()',
  'INTERVAL',
] as const;

interface SqlEditorPanelProps {
  sql: string;
  onSqlChange: (next: string) => void;
  diagnosticQueries: DiagnosticQuery[];
  tables: StudioTable[];
  columns: StudioColumn[];
  result: QueryResultPayload | null;
  error: { code?: string; message: string; detail?: string } | null;
  running: boolean;
  messages: Messages['sql'];
  onRunSql: () => void;
  onRunExplain: () => void;
}

function getCurrentToken(text: string, caret: number): { token: string; start: number } {
  const before = text.slice(0, caret);
  const match = before.match(/[a-zA-Z_][a-zA-Z0-9_]*$/);
  if (!match || match.index === undefined) return { token: '', start: caret };
  return { token: match[0], start: match.index };
}

function formatCellValue(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function SqlEditorPanel({
  sql,
  onSqlChange,
  diagnosticQueries,
  tables,
  columns,
  result,
  error,
  running,
  messages,
  onRunSql,
  onRunExplain,
}: SqlEditorPanelProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [caretPos, setCaretPos] = useState(0);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [activeSugIdx, setActiveSugIdx] = useState(0);

  const suggestions = useMemo(() => {
    const { token } = getCurrentToken(sql, caretPos);
    if (token.length < 2) return [];
    const lower = token.toLowerCase();

    const pool: Array<{ label: string; kind: 'table' | 'column' | 'keyword' }> = [];
    const seen = new Set<string>();

    for (const t of tables) {
      if (!seen.has(t.name) && t.name.toLowerCase().startsWith(lower)) {
        seen.add(t.name);
        pool.push({ label: t.name, kind: 'table' });
      }
    }
    for (const c of columns) {
      if (!seen.has(c.name) && c.name.toLowerCase().startsWith(lower)) {
        seen.add(c.name);
        pool.push({ label: c.name, kind: 'column' });
      }
    }
    for (const kw of SQL_KEYWORDS) {
      if (!seen.has(kw) && kw.toLowerCase().startsWith(lower)) {
        seen.add(kw);
        pool.push({ label: kw, kind: 'keyword' });
      }
    }
    return pool.slice(0, 7);
  }, [sql, caretPos, tables, columns]);

  const applySuggestion = (label: string) => {
    const { start } = getCurrentToken(sql, caretPos);
    const nextSql = `${sql.slice(0, start)}${label}${sql.slice(caretPos)}`;
    const nextCaret = start + label.length;
    onSqlChange(nextSql);
    setShowSuggestions(false);
    setActiveSugIdx(0);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextCaret, nextCaret);
      }
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) onRunExplain();
      else onRunSql();
      return;
    }

    if (showSuggestions && suggestions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveSugIdx((prev) => (prev + 1) % suggestions.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveSugIdx((prev) => (prev - 1 + suggestions.length) % suggestions.length);
        return;
      }
      if (e.key === 'Tab' || e.key === 'Enter') {
        const picked = suggestions[activeSugIdx];
        if (picked) {
          e.preventDefault();
          applySuggestion(picked.label);
        }
        return;
      }
      if (e.key === 'Escape') {
        setShowSuggestions(false);
      }
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-2.5 p-3 lg:flex-row">
      {/* Left: Editor + Diagnostic Tabs */}
      <div className="flex min-w-0 flex-col gap-2 lg:w-[46%]">
        {diagnosticQueries.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <span className="shrink-0 font-mono text-[10px] tracking-wider uppercase text-[var(--ink-muted)]">
              {messages.queriesLabel}:
            </span>
            {diagnosticQueries.map((dq) => (
              <button
                key={dq.id}
                type="button"
                onClick={() => onSqlChange(dq.sql)}
                className={`shrink-0 border px-2 py-0.5 font-mono text-[10.5px] transition-colors ${
                  sql.trim() === dq.sql.trim()
                    ? 'border-[var(--accent-cobalt)] bg-[var(--accent-cobalt)]/10 text-[var(--accent-cobalt)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {dq.title}
              </button>
            ))}
          </div>
        )}

        <div className="relative flex min-h-[120px] flex-1 flex-col border border-[var(--border-strong)] bg-[var(--bg-elevated)]">
          <textarea
            ref={textareaRef}
            data-testid="sql-editor-input"
            value={sql}
            onChange={(e) => {
              onSqlChange(e.target.value);
              setCaretPos(e.target.selectionStart ?? e.target.value.length);
              setShowSuggestions(true);
              setActiveSugIdx(0);
            }}
            onClick={(e) => setCaretPos(e.currentTarget.selectionStart ?? 0)}
            onKeyDown={handleKeyDown}
            onBlur={() => setTimeout(() => setShowSuggestions(false), 120)}
            placeholder={messages.placeholder}
            spellCheck={false}
            className="min-h-0 flex-1 resize-none bg-transparent p-2.5 font-mono text-[12px] leading-relaxed text-[var(--ink-primary)] focus:outline-none"
          />

          {showSuggestions && suggestions.length > 0 && (
            <div className="absolute bottom-9 left-2.5 z-30 w-60 border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-md">
              <div className="border-b border-[var(--border-hairline)] px-2 py-1 font-mono text-[9.5px] uppercase tracking-wider text-[var(--ink-muted)]">
                {messages.autocompleteHint}
              </div>
              {suggestions.map((sug, idx) => (
                <button
                  key={`${sug.kind}-${sug.label}`}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applySuggestion(sug.label);
                  }}
                  className={`flex w-full items-center justify-between px-2 py-1 text-left font-mono text-[11px] ${
                    idx === activeSugIdx
                      ? 'bg-[var(--accent-cobalt)]/15 text-[var(--accent-cobalt)]'
                      : 'text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)]'
                  }`}
                >
                  <span className="truncate">{sug.label}</span>
                  <span className="text-[9.5px] uppercase text-[var(--ink-muted)]">
                    {sug.kind}
                  </span>
                </button>
              ))}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5">
            <span className="hidden truncate font-mono text-[10px] text-[var(--ink-muted)] sm:inline">
              {messages.shortcutHint}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="run-sql-btn"
                disabled={running}
                onClick={onRunSql}
                className="inline-flex items-center gap-1 border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 font-mono text-[11px] font-medium text-[var(--ink-primary)] hover:bg-[var(--ink-primary)] hover:text-[var(--bg-canvas)] disabled:opacity-50"
              >
                <Play className="h-3 w-3" />
                {running ? messages.running : messages.run}
              </button>
              <button
                type="button"
                data-testid="run-explain-btn"
                disabled={running}
                onClick={onRunExplain}
                className="inline-flex items-center gap-1 border border-[var(--accent-cobalt)] bg-[var(--accent-cobalt)] px-2.5 py-1 font-mono text-[11px] font-medium text-white hover:opacity-90 disabled:opacity-50"
              >
                <Activity className="h-3 w-3" />
                {messages.explain}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Right: Results Grid */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col border border-[var(--border-strong)] bg-[var(--bg-elevated)]">
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-[10.5px] tabular-nums">
          <span className="text-[var(--ink-secondary)]">
            {result
              ? formatMessage(messages.rowsMeta, {
                  count: result.rowCount.toLocaleString(),
                  ms: result.durationMs.toFixed(2),
                })
              : '—'}
          </span>
          {result?.truncated && (
            <span className="inline-flex items-center gap-1 text-[var(--accent-terracotta)]">
              <AlertTriangle className="h-3 w-3" />
              {messages.truncatedBanner}
            </span>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-auto">
          {error ? (
            <div className="m-3 border border-[var(--accent-terracotta)]/50 bg-[var(--accent-terracotta)]/10 p-3 font-mono text-[11px] text-[var(--accent-terracotta)]">
              <p className="font-semibold">
                {messages.errorPrefix}
                {error.code ? ` [${error.code}]` : ''}
              </p>
              <p className="mt-1">{error.message}</p>
              {error.detail && <p className="mt-1 opacity-85">{error.detail}</p>}
            </div>
          ) : !result || result.rows.length === 0 ? (
            <div className="flex h-full items-center justify-center p-4 font-mono text-[11px] text-[var(--ink-muted)]">
              {messages.noRows}
            </div>
          ) : (
            <table className="w-full border-collapse text-left font-mono text-[11px] tabular-nums">
              <thead className="sticky top-0 bg-[var(--bg-surface)]">
                <tr>
                  {result.columns.map((col) => (
                    <th
                      key={col.name}
                      className="border-r border-b border-[var(--border-hairline)] px-2.5 py-1.5 font-semibold whitespace-nowrap text-[var(--ink-primary)]"
                    >
                      {col.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]/60">
                {result.rows.map((row, rIdx) => (
                  <tr key={rIdx} className="hover:bg-[var(--bg-surface)]/60">
                    {result.columns.map((col) => {
                      const val = row[col.name];
                      return (
                        <td
                          key={col.name}
                          className={`border-r border-[var(--border-hairline)]/50 px-2.5 py-1 whitespace-nowrap ${
                            val === null
                              ? 'italic text-[var(--ink-muted)]'
                              : 'text-[var(--ink-primary)]'
                          }`}
                        >
                          {formatCellValue(val)}
                        </td>
                      );
                    })}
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
