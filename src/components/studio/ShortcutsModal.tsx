'use client';

import { Keyboard, X } from 'lucide-react';
import type { Messages } from '@/i18n';

interface ShortcutsModalProps {
  messages: Messages['shortcuts'];
  onClose: () => void;
}

export function ShortcutsModal({ messages, onClose }: ShortcutsModalProps) {
  const rows: Array<{ keys: string; label: string }> = [
    { keys: '⌘/Ctrl + K', label: messages.items.commandPalette },
    { keys: '⌘/Ctrl + Enter', label: messages.items.runSql },
    { keys: '⌘/Ctrl + Shift + Enter', label: messages.items.explainSql },
    { keys: '⌘/Ctrl + Z', label: messages.items.undo },
    { keys: '⌘/Ctrl + Shift + Z', label: messages.items.redo },
    { keys: 'V', label: messages.items.selectTool },
    { keys: 'H / Space', label: messages.items.panTool },
    { keys: '0', label: messages.items.fitView },
    { keys: '+', label: messages.items.zoomIn },
    { keys: '-', label: messages.items.zoomOut },
    { keys: '?', label: messages.items.showShortcuts },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="quarry-shadow-lg quarry-modal-enter w-full max-w-md overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-3">
          <h2 className="flex items-center gap-2 font-mono text-sm font-semibold text-[var(--ink-primary)]">
            <Keyboard className="h-4 w-4 text-[var(--accent-cobalt)]" />
            {messages.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={messages.close}
            className="flex h-7 w-7 items-center justify-center border border-[var(--border-hairline)] text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="divide-y divide-[var(--border-hairline)] px-4 py-1 font-mono text-[11.5px]">
          {rows.map((row) => (
            <div key={row.keys} className="flex items-center justify-between gap-4 py-2">
              <span className="text-[var(--ink-secondary)]">{row.label}</span>
              <kbd className="quarry-kbd shrink-0 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[10px] font-medium text-[var(--ink-primary)]">
                {row.keys}
              </kbd>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
