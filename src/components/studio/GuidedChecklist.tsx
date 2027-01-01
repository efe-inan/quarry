'use client';

import { ArrowUpRight, CheckCircle2, Circle, Compass, X } from 'lucide-react';
import { formatMessage, type Messages } from '@/i18n';

export interface ChecklistProgress {
  ranExplain: boolean;
  appliedIndex: boolean;
  switchedRls: boolean;
  testedMultiplayer: boolean;
}

interface GuidedChecklistProps {
  progress: ChecklistProgress;
  messages: Messages['checklist'];
  onDismiss: () => void;
  onJumpExplain: () => void;
  onJumpRls: () => void;
  onJumpMultiplayer: () => void;
}

export function GuidedChecklist({
  progress,
  messages,
  onDismiss,
  onJumpExplain,
  onJumpRls,
  onJumpMultiplayer,
}: GuidedChecklistProps) {
  const steps = [
    { id: 'explain', done: progress.ranExplain, label: messages.steps.explain, action: onJumpExplain },
    { id: 'index', done: progress.appliedIndex, label: messages.steps.index, action: onJumpExplain },
    { id: 'rls', done: progress.switchedRls, label: messages.steps.rls, action: onJumpRls },
    {
      id: 'multiplayer',
      done: progress.testedMultiplayer,
      label: messages.steps.multiplayer,
      action: onJumpMultiplayer,
    },
  ];
  const doneCount = steps.filter((s) => s.done).length;

  return (
    <aside
      data-testid="guided-checklist"
      className="quarry-shadow-md pointer-events-auto absolute top-3 right-3 z-20 hidden w-72 overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 backdrop-blur-xs sm:block"
    >
      <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-3 py-2">
        <div className="flex items-center gap-1.5 font-mono text-[10.5px] font-semibold text-[var(--ink-primary)]">
          <Compass className="h-3.5 w-3.5 text-[var(--accent-cobalt)]" />
          <span>{messages.title}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="font-mono text-[9.5px] tabular-nums text-[var(--ink-muted)]">
            {formatMessage(messages.completed, { done: doneCount })}
          </span>
          <button
            type="button"
            onClick={onDismiss}
            aria-label={messages.dismiss}
            className="text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="divide-y divide-[var(--border-hairline)]/70">
        {steps.map((step) => (
          <button
            key={step.id}
            type="button"
            onClick={step.action}
            className="flex w-full items-start gap-2 px-3 py-2 text-left transition-colors hover:bg-[var(--bg-elevated)]"
          >
            {step.done ? (
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent-emerald)]" />
            ) : (
              <Circle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--border-strong)]" />
            )}
            <span
              className={`flex-1 font-mono text-[10.5px] leading-snug ${
                step.done ? 'line-through text-[var(--ink-muted)]' : 'text-[var(--ink-primary)]'
              }`}
            >
              {step.label}
            </span>
            {!step.done && (
              <ArrowUpRight className="mt-0.5 h-3 w-3 shrink-0 text-[var(--ink-muted)]" />
            )}
          </button>
        ))}
      </div>

      <div className="h-1 w-full bg-[var(--border-hairline)]">
        <div
          className="h-full origin-left bg-[var(--accent-emerald)] transition-transform duration-300 ease-out"
          style={{ transform: `scaleX(${doneCount / 4})` }}
        />
      </div>
    </aside>
  );
}
