'use client';

import { Command, Search, Table2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Messages } from '@/i18n';
import type { StudioTable } from '@/lib/crdt/types';

export interface PaletteCommand {
  id: string;
  label: string;
  shortcut?: string;
  onRun: () => void;
}

interface CommandPaletteProps {
  commands: PaletteCommand[];
  tables: StudioTable[];
  messages: Messages['palette'];
  onSelectTable: (tableId: string) => void;
  onClose: () => void;
}

export function CommandPalette({
  commands,
  tables,
  messages,
  onSelectTable,
  onClose,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matchedCmds = commands
      .filter((c) => !q || c.label.toLowerCase().includes(q))
      .map((c) => ({ kind: 'command' as const, id: c.id, label: c.label, shortcut: c.shortcut, onRun: c.onRun }));

    const matchedTables = tables
      .filter((t) => !q || t.name.toLowerCase().includes(q))
      .map((t) => ({
        kind: 'table' as const,
        id: `tbl-${t.id}`,
        label: `public.${t.name}`,
        shortcut: undefined,
        onRun: () => onSelectTable(t.id),
      }));

    return [...matchedCmds, ...matchedTables];
  }, [query, commands, tables, onSelectTable]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (items.length > 0 ? (prev + 1) % items.length : 0));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        items.length > 0 ? (prev - 1 + items.length) % items.length : 0
      );
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const target = items[activeIndex];
      if (target) {
        target.onRun();
        onClose();
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 px-4 pt-[14vh] backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="quarry-shadow-lg w-full max-w-lg overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-2.5 border-b border-[var(--border-hairline)] px-3.5 py-2.5">
          <Search className="h-4 w-4 text-[var(--ink-muted)]" />
          <input
            autoFocus
            data-testid="command-palette-input"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            placeholder={messages.placeholder}
            className="w-full bg-transparent font-mono text-xs text-[var(--ink-primary)] focus:outline-none"
          />
          <kbd className="quarry-kbd rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[9.5px] text-[var(--ink-muted)]">
            ESC
          </kbd>
        </div>

        <div className="max-h-72 overflow-y-auto p-1.5">
          {items.length === 0 ? (
            <p className="px-3 py-6 text-center font-mono text-[11px] text-[var(--ink-muted)]">
              {messages.noResults}
            </p>
          ) : (
            items.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => {
                  item.onRun();
                  onClose();
                }}
                className={`flex w-full items-center justify-between px-2.5 py-2 text-left font-mono text-[11.5px] ${
                  idx === activeIndex
                    ? 'bg-[var(--accent-cobalt)]/12 text-[var(--accent-cobalt)]'
                    : 'text-[var(--ink-primary)]'
                }`}
              >
                <span className="flex items-center gap-2 truncate">
                  {item.kind === 'table' ? (
                    <Table2 className="h-3.5 w-3.5 text-[var(--ink-muted)]" />
                  ) : (
                    <Command className="h-3.5 w-3.5 text-[var(--ink-muted)]" />
                  )}
                  <span className="truncate">{item.label}</span>
                </span>
                {item.shortcut && (
                  <kbd className="quarry-kbd rounded border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[9.5px] text-[var(--ink-muted)]">
                    {item.shortcut}
                  </kbd>
                )}
              </button>
            ))
          )}
        </div>

        <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)]/60 px-3 py-1.5 font-mono text-[9.5px] text-[var(--ink-muted)]">
          {messages.shortcutsHint}
        </div>
      </div>
    </div>
  );
}
