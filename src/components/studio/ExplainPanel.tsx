'use client';

import NumberFlow, { NumberFlowGroup } from '@number-flow/react';
import {
  AlertTriangle,
  ArrowRight,
  Flame,
  GitBranch,
  Pin,
  Trash2,
  Zap,
} from 'lucide-react';
import { useState } from 'react';
import { formatMessage, type Locale, type Messages } from '@/i18n';
import type { BottleneckAdvice } from '@/lib/explain/advisor';
import { compareBenchmarks } from '@/lib/explain/benchmark';
import type { HeatTier, ParsedExplainPlan } from '@/lib/explain/parser';

interface ExplainPanelProps {
  plan: ParsedExplainPlan | null;
  baselinePlan: ParsedExplainPlan | null;
  adviceList: BottleneckAdvice[];
  applyingIndexId: string | null;
  locale: Locale;
  explainMessages: Messages['explain'];
  benchmarkMessages: Messages['benchmark'];
  onHoverTable: (tableName: string | null) => void;
  onPinBaseline: () => void;
  onClearBaseline: () => void;
  onApplySuggestedIndex: (advice: BottleneckAdvice) => void;
}

function splitTemplate(template: string, token: string): [string, string] {
  const idx = template.indexOf(token);
  if (idx === -1) return ['', ''];
  return [template.slice(0, idx), template.slice(idx + token.length)];
}

const TIER_BG: Record<HeatTier, string> = {
  low: 'var(--accent-cobalt)',
  medium: '#d97706',
  high: 'var(--accent-terracotta)',
  critical: '#dc2626',
};

export function ExplainPanel({
  plan,
  baselinePlan,
  adviceList,
  applyingIndexId,
  locale,
  explainMessages,
  benchmarkMessages,
  onHoverTable,
  onPinBaseline,
  onClearBaseline,
  onApplySuggestedIndex,
}: ExplainPanelProps) {
  const [view, setView] = useState<'tree' | 'flame'>('tree');
  const numberLocale = locale === 'tr' ? 'tr-TR' : 'en-US';

  if (!plan) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-6 text-center">
        <p className="font-mono text-xs font-medium text-[var(--ink-primary)]">
          {explainMessages.emptyTitle}
        </p>
        <p className="mt-1 max-w-md text-[11px] text-[var(--ink-secondary)]">
          {explainMessages.emptyHint}
        </p>
      </div>
    );
  }

  const diff = baselinePlan ? compareBenchmarks(baselinePlan, plan) : null;
  const maxInclusive = Math.max(plan.root.inclusiveTimeMs, plan.executionTimeMs, 0.01);
  const [fasterPrefix, fasterSuffix] = splitTemplate(benchmarkMessages.faster, '{ratio}');
  const [slowerPrefix, slowerSuffix] = splitTemplate(benchmarkMessages.slower, '{ratio}');

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 p-3 lg:flex-row">
      {/* Left: Plan Tree / Flamegraph */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col border border-[var(--border-strong)] bg-[var(--bg-elevated)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-[10.5px] tabular-nums">
          <div className="flex items-center gap-3">
            <span>
              {explainMessages.executionTime}:{' '}
              <strong className="text-[var(--ink-primary)]">
                <NumberFlow
                  value={plan.executionTimeMs}
                  locales={numberLocale}
                  format={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }}
                  suffix=" ms"
                />
              </strong>
            </span>
            <span className="text-[var(--ink-muted)]">
              {explainMessages.planningTime}:{' '}
              <NumberFlow
                value={plan.planningTimeMs}
                locales={numberLocale}
                format={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }}
                suffix=" ms"
              />
            </span>
            <span className="hidden text-[var(--ink-muted)] sm:inline">
              {explainMessages.sharedBuffers}:{' '}
              {formatMessage(explainMessages.hitReadMeta, {
                hit: plan.totalSharedHitBlocks,
                read: plan.totalSharedReadBlocks,
              })}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onPinBaseline}
              className="quarry-press inline-flex items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[10px] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
            >
              <Pin className="h-2.5 w-2.5" strokeWidth={1.75} aria-hidden="true" />
              {benchmarkMessages.pinBaseline}
            </button>
            <div className="flex overflow-hidden rounded border border-[var(--border-strong)]">
              <button
                type="button"
                onClick={() => setView('tree')}
                className={`quarry-press inline-flex items-center gap-1 px-2 py-0.5 text-[10px] ${
                  view === 'tree'
                    ? 'bg-[var(--ink-primary)] text-[var(--bg-canvas)]'
                    : 'text-[var(--ink-secondary)]'
                }`}
              >
                <GitBranch className="h-2.5 w-2.5" strokeWidth={1.75} aria-hidden="true" />
                {explainMessages.treeView}
              </button>
              <button
                type="button"
                onClick={() => setView('flame')}
                className={`quarry-press inline-flex items-center gap-1 px-2 py-0.5 text-[10px] ${
                  view === 'flame'
                    ? 'bg-[var(--ink-primary)] text-[var(--bg-canvas)]'
                    : 'text-[var(--ink-secondary)]'
                }`}
              >
                <Flame className="h-2.5 w-2.5" strokeWidth={1.75} aria-hidden="true" />
                {explainMessages.flameView}
              </button>
            </div>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-auto p-2.5">
          {view === 'tree' ? (
            <div className="space-y-1">
              {plan.flatNodes.map((node) => (
                <div
                  key={node.id}
                  onMouseEnter={() => onHoverTable(node.relationName)}
                  onMouseLeave={() => onHoverTable(null)}
                  className="border border-[var(--border-hairline)] bg-[var(--bg-surface)]/50 px-2.5 py-1.5 font-mono text-[11px] transition-colors hover:border-[var(--accent-cobalt)] hover:bg-[var(--accent-cobalt)]/5"
                  style={{ marginLeft: Math.min(node.depth * 18, 90) }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-2 w-2 shrink-0"
                        style={{ backgroundColor: TIER_BG[node.heatTier] }}
                      />
                      <span className="font-semibold text-[var(--ink-primary)]">
                        {node.nodeType}
                      </span>
                      {node.relationName && (
                        <span className="text-[var(--accent-cobalt)]">
                          on {node.relationName}
                        </span>
                      )}
                      {node.indexName && (
                        <span className="border border-[var(--accent-emerald)]/40 bg-[var(--accent-emerald)]/10 px-1 py-0.2 text-[9.5px] text-[var(--accent-emerald)]">
                          {node.indexName}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2.5 text-[10px] tabular-nums text-[var(--ink-secondary)]">
                      <span>{formatMessage(explainMessages.selfTime, { ms: node.selfTimeMs.toFixed(2) })}</span>
                      <span className="text-[var(--ink-muted)]">
                        {formatMessage(explainMessages.totalTime, { ms: node.inclusiveTimeMs.toFixed(2) })}
                      </span>
                      <span>
                        {node.sharedHitBlocks}/{node.sharedReadBlocks} blk
                      </span>
                    </div>
                  </div>

                  <div className="mt-1 flex flex-wrap items-center gap-3 text-[10px] tabular-nums text-[var(--ink-muted)]">
                    <span>
                      {formatMessage(explainMessages.planVsActual, {
                        plan: node.planRows.toLocaleString(),
                        actual: node.actualRows.toLocaleString(),
                      })}
                    </span>
                    {node.actualLoops > 1 && (
                      <span>{formatMessage(explainMessages.loops, { count: node.actualLoops })}</span>
                    )}
                    {node.rowsRemovedByFilter > 0 && (
                      <span className="text-[var(--accent-terracotta)]">
                        {formatMessage(explainMessages.removedByFilter, {
                          count: node.rowsRemovedByFilter.toLocaleString(),
                        })}
                      </span>
                    )}
                    {node.hasEstimationDrift && (
                      <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                        <AlertTriangle className="h-2.5 w-2.5" />
                        {formatMessage(explainMessages.driftWarning, {
                          ratio: node.estimationDriftRatio.toFixed(1),
                        })}
                      </span>
                    )}
                  </div>

                  {node.filter && (
                    <div className="mt-1 truncate text-[10px] text-[var(--ink-secondary)]">
                      Filter: {node.filter}
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-1.5">
              {plan.flatNodes.map((node) => {
                const widthPct = Math.max(4, (node.inclusiveTimeMs / maxInclusive) * 100);
                return (
                  <div
                    key={node.id}
                    onMouseEnter={() => onHoverTable(node.relationName)}
                    onMouseLeave={() => onHoverTable(null)}
                    className="space-y-0.5 font-mono text-[10.5px]"
                  >
                    <div className="flex items-center justify-between text-[var(--ink-secondary)]">
                      <span className="truncate">
                        {node.nodeType}
                        {node.relationName ? ` · ${node.relationName}` : ''}
                      </span>
                      <span className="tabular-nums">
                        {node.inclusiveTimeMs.toFixed(2)} ms ({(node.costShare * 100).toFixed(0)}% self)
                      </span>
                    </div>
                    <div className="h-4 w-full overflow-hidden rounded-[2px] bg-[var(--border-hairline)]/45">
                      <div
                        className="h-full w-full origin-left transition-transform duration-150 ease-out"
                        style={{
                          transform: `scaleX(${widthPct / 100})`,
                          backgroundColor: TIER_BG[node.heatTier],
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Right: Benchmark Diff + Bottleneck Advisor */}
      <div className="flex min-h-0 w-full flex-col gap-2.5 overflow-y-auto lg:w-96">
        {diff && baselinePlan && (
          <div
            data-testid="benchmark-diff-card"
            className="quarry-shadow-sm rounded-md border border-[var(--accent-emerald)]/45 bg-[var(--accent-emerald)]/8 p-3 font-mono text-[11px]"
          >
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-semibold text-[var(--accent-emerald)]">
                {benchmarkMessages.title}
              </span>
              <button
                type="button"
                onClick={onClearBaseline}
                aria-label={benchmarkMessages.clearBaseline}
                className="text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>

            <NumberFlowGroup>
              <div className="mt-2 flex items-center justify-between tabular-nums">
                <div>
                  <p className="text-[10px] text-[var(--ink-muted)]">
                    {benchmarkMessages.baselineA}
                  </p>
                  <p className="text-sm font-semibold text-[var(--ink-primary)]">
                    <NumberFlow
                      value={diff.baselineMs}
                      locales={numberLocale}
                      format={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }}
                      suffix=" ms"
                    />
                  </p>
                </div>
                <ArrowRight className="h-4 w-4 text-[var(--accent-emerald)]" />
                <div>
                  <p className="text-[10px] text-[var(--ink-muted)]">
                    {benchmarkMessages.runB}
                  </p>
                  <p className="text-sm font-semibold text-[var(--accent-emerald)]">
                    <NumberFlow
                      value={diff.currentMs}
                      locales={numberLocale}
                      format={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }}
                      suffix=" ms"
                    />
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xs font-bold text-[var(--accent-emerald)]">
                    {diff.speedupFactor >= 1.15 ? (
                      <NumberFlow
                        value={diff.speedupFactor}
                        locales={numberLocale}
                        format={{ minimumFractionDigits: 1, maximumFractionDigits: 1 }}
                        prefix={fasterPrefix}
                        suffix={fasterSuffix}
                      />
                    ) : diff.speedupFactor <= 0.85 ? (
                      <NumberFlow
                        value={1 / diff.speedupFactor}
                        locales={numberLocale}
                        format={{ minimumFractionDigits: 1, maximumFractionDigits: 1 }}
                        prefix={slowerPrefix}
                        suffix={slowerSuffix}
                      />
                    ) : (
                      benchmarkMessages.unchanged
                    )}
                  </p>
                </div>
              </div>
            </NumberFlowGroup>

            <div className="mt-2 space-y-0.5 border-t border-[var(--accent-emerald)]/25 pt-2 text-[10.5px] tabular-nums text-[var(--ink-secondary)]">
              <p>
                {formatMessage(benchmarkMessages.scanTransition, {
                  before: diff.baselineScan,
                  after: diff.currentScan,
                })}
              </p>
              <p>
                {formatMessage(benchmarkMessages.blocksMeta, {
                  before: diff.baselineBlocks,
                  after: diff.currentBlocks,
                })}{' '}
                ({diff.blocksReduced >= 0 ? '-' : '+'}
                {Math.abs(diff.blocksReducedPct).toFixed(0)}%)
              </p>
              {diff.switchedToIndex && (
                <p className="font-semibold text-[var(--accent-emerald)]">
                  {benchmarkMessages.switchedToIndex}
                </p>
              )}
            </div>
          </div>
        )}

        <div className="quarry-shadow-sm rounded-md border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3">
          <h3 className="flex items-center gap-1.5 font-mono text-[10.5px] font-semibold text-[var(--ink-muted)]">
            <Zap className="h-3 w-3 text-[var(--accent-terracotta)]" strokeWidth={1.75} aria-hidden="true" />
            {explainMessages.advisorTitle} ({adviceList.length})
          </h3>

          {adviceList.length === 0 ? (
            <p className="mt-2 font-mono text-[11px] text-[var(--ink-muted)]">
              {explainMessages.noBottlenecks}
            </p>
          ) : (
            <div className="mt-2 space-y-2">
              {adviceList.map((adv) => (
                <div
                  key={adv.id}
                  onMouseEnter={() => onHoverTable(adv.tableName ?? null)}
                  onMouseLeave={() => onHoverTable(null)}
                  className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 font-mono text-[10.5px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`px-1.5 py-0.5 text-[9.5px] font-semibold ${
                        adv.severity === 'high'
                          ? 'bg-[var(--accent-terracotta)]/15 text-[var(--accent-terracotta)]'
                          : adv.severity === 'medium'
                            ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                            : 'bg-[var(--accent-cobalt)]/15 text-[var(--accent-cobalt)]'
                      }`}
                    >
                      {explainMessages.severity[adv.severity]}
                    </span>
                    {adv.tableName && (
                      <span className="text-[10px] text-[var(--ink-muted)]">
                        {adv.tableName}
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 leading-relaxed text-[var(--ink-primary)]">
                    {adv.summary}
                  </p>
                  {adv.suggestedIndexSql && (
                    <div className="mt-2 space-y-1.5">
                      <pre className="overflow-x-auto border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-2 text-[10px] text-[var(--ink-secondary)]">
                        {adv.suggestedIndexSql}
                      </pre>
                      <button
                        type="button"
                        data-testid={`apply-index-${adv.id}`}
                        disabled={applyingIndexId !== null}
                        onClick={() => onApplySuggestedIndex(adv)}
                        className="quarry-press w-full rounded border border-[var(--accent-emerald)] bg-[var(--accent-emerald)] px-2.5 py-1.5 text-[10.5px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
                      >
                        {applyingIndexId === adv.id
                          ? explainMessages.applyingIndex
                          : explainMessages.applyIndex}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
