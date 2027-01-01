'use client';

import { ShieldCheck, Table2 } from 'lucide-react';
import { memo } from 'react';
import {
  COLUMN_ROW_HEIGHT,
  HEADER_HEIGHT,
  TABLE_WIDTH,
  type LodLevel,
} from '@/lib/canvas/geometry';
import type {
  StudioColumn,
  StudioIndex,
  StudioTable,
} from '@/lib/crdt/types';

interface TableCardProps {
  table: StudioTable;
  columns: StudioColumn[];
  indexes: StudioIndex[];
  fkColumnIds: Set<string>;
  rowCount: number | null;
  rlsVisibleRows?: number | null;
  lod: LodLevel;
  selected: boolean;
  heatLevel?: 'low' | 'medium' | 'high' | 'critical' | null;
  focusedByExplain?: boolean;
  peerSelections: Array<{ name: string; color: string }>;
  highlightedColumnKeys: Set<string>;
  rlsOnLabel: string;
  onPointerDown: (e: React.PointerEvent, tableId: string) => void;
  onHoverColumn: (key: string | null) => void;
}

const HEAT_COLORS = {
  low: 'var(--accent-cobalt)',
  medium: '#d97706',
  high: 'var(--accent-terracotta)',
  critical: '#dc2626',
} as const;

export const TableCard = memo(function TableCard({
  table,
  columns,
  indexes,
  fkColumnIds,
  rowCount,
  rlsVisibleRows,
  lod,
  selected,
  heatLevel,
  focusedByExplain,
  peerSelections,
  highlightedColumnKeys,
  rlsOnLabel,
  onPointerDown,
  onHoverColumn,
}: TableCardProps) {
  const indexedColNames = new Set(indexes.flatMap((idx) => idx.columns));
  const firstPeer = peerSelections[0];

  const borderColor = focusedByExplain
    ? heatLevel
      ? HEAT_COLORS[heatLevel]
      : 'var(--accent-terracotta)'
    : selected
      ? 'var(--accent-cobalt)'
      : firstPeer
        ? firstPeer.color
        : 'var(--border-strong)';

  const boxShadow = focusedByExplain
    ? `0 0 0 3px color-mix(in srgb, ${heatLevel ? HEAT_COLORS[heatLevel] : 'var(--accent-terracotta)'} 35%, transparent), 0 12px 28px -8px rgba(0,0,0,0.22)`
    : selected
      ? '0 0 0 2px color-mix(in srgb, var(--accent-cobalt) 25%, transparent), 0 8px 24px -8px rgba(0,0,0,0.14)'
      : firstPeer
        ? `0 0 0 2px ${firstPeer.color}40, 0 4px 14px -6px rgba(0,0,0,0.12)`
        : '0 2px 6px -2px rgba(0,0,0,0.08)';

  if (lod === 'macro') {
    return (
      <div
        data-table-id={table.id}
        data-testid={`table-card-${table.name}`}
        onPointerDown={(e) => onPointerDown(e, table.id)}
        className="absolute flex cursor-grab flex-col justify-between overflow-hidden rounded-md border bg-[var(--bg-elevated)] px-3.5 py-2.5 select-none active:cursor-grabbing"
        style={{
          width: TABLE_WIDTH,
          height: 72,
          left: table.x,
          top: table.y,
          borderColor,
          boxShadow,
        }}
      >
        {heatLevel && (
          <div
            className="absolute top-0 right-0 left-0 h-1"
            style={{ backgroundColor: HEAT_COLORS[heatLevel] }}
          />
        )}
        <div className="flex items-center justify-between gap-2">
          <span className="truncate font-mono text-base font-semibold text-[var(--ink-primary)]">
            {table.name}
          </span>
          {table.rlsEnabled && (
            <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--accent-emerald)]" />
          )}
        </div>
        <div className="flex items-center justify-between font-mono text-xs tabular-nums text-[var(--ink-muted)]">
          <span>{columns.length} cols</span>
          {rowCount !== null && <span>{rowCount.toLocaleString()} rows</span>}
        </div>
      </div>
    );
  }

  const visibleColumns =
    lod === 'compact'
      ? [...columns]
          .sort((a, b) => {
            const aKey = a.isPrimaryKey || fkColumnIds.has(a.id) || a.isUnique ? 0 : 1;
            const bKey = b.isPrimaryKey || fkColumnIds.has(b.id) || b.isUnique ? 0 : 1;
            return aKey - bKey || a.ordinal - b.ordinal;
          })
          .slice(0, 4)
      : columns;

  return (
    <div
      data-table-id={table.id}
      data-testid={`table-card-${table.name}`}
      onPointerDown={(e) => onPointerDown(e, table.id)}
      className="absolute cursor-grab overflow-hidden rounded-md border bg-[var(--bg-elevated)] select-none active:cursor-grabbing"
      style={{
        width: TABLE_WIDTH,
        left: table.x,
        top: table.y,
        borderColor,
        boxShadow,
      }}
    >
      {firstPeer && (
        <div
          className="pointer-events-none absolute -top-5 left-0 px-1.5 py-0.5 font-mono text-[10px] font-medium text-white"
          style={{ backgroundColor: firstPeer.color }}
        >
          {firstPeer.name}
        </div>
      )}

      {heatLevel && (
        <div
          className="h-1 w-full"
          style={{ backgroundColor: HEAT_COLORS[heatLevel] }}
          aria-hidden="true"
        />
      )}

      {/* Header */}
      <div
        className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3"
        style={{ height: HEADER_HEIGHT }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <Table2 className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" />
          <span className="truncate font-mono text-[13px] font-semibold tracking-tight text-[var(--ink-primary)]">
            {table.name}
          </span>
        </div>
        {table.rlsEnabled && (
          <span
            className="inline-flex shrink-0 items-center gap-1 rounded-[3px] border border-[var(--accent-emerald)]/35 bg-[var(--accent-emerald)]/10 px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-[var(--accent-emerald)]"
            title={rlsOnLabel}
          >
            <ShieldCheck className="h-2.5 w-2.5" />
            {rlsVisibleRows !== null && rlsVisibleRows !== undefined && rowCount !== null
              ? `${rlsVisibleRows}/${rowCount}`
              : rlsOnLabel}
          </span>
        )}
      </div>

      {/* Columns */}
      <div className="divide-y divide-[var(--border-hairline)]/60">
        {visibleColumns.map((col) => {
          const colKey = `${table.id}:${col.id}`;
          const isFk = fkColumnIds.has(col.id);
          const isIdx = indexedColNames.has(col.name);
          const isHighlighted = highlightedColumnKeys.has(colKey);

          return (
            <div
              key={col.id}
              onMouseEnter={() => onHoverColumn(colKey)}
              onMouseLeave={() => onHoverColumn(null)}
              className="flex items-center justify-between gap-2 px-3 text-xs transition-colors"
              style={{
                height: COLUMN_ROW_HEIGHT,
                backgroundColor: isHighlighted
                  ? 'color-mix(in srgb, var(--accent-cobalt) 10%, transparent)'
                  : undefined,
              }}
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="truncate font-mono text-[11.5px] text-[var(--ink-primary)]">
                  {col.name}
                </span>
                {col.isPrimaryKey && (
                  <span className="rounded-[2px] border border-amber-600/35 bg-amber-500/10 px-1 font-mono text-[9px] font-semibold text-amber-700 dark:text-amber-400">
                    PK
                  </span>
                )}
                {isFk && (
                  <span className="rounded-[2px] border border-[var(--accent-cobalt)]/35 bg-[var(--accent-cobalt)]/10 px-1 font-mono text-[9px] font-semibold text-[var(--accent-cobalt)]">
                    FK
                  </span>
                )}
                {col.isUnique && !col.isPrimaryKey && (
                  <span className="rounded-[2px] border border-[var(--border-strong)] px-1 font-mono text-[9px] font-medium text-[var(--ink-secondary)]">
                    UQ
                  </span>
                )}
                {isIdx && (
                  <span className="rounded-[2px] border border-[var(--accent-emerald)]/35 bg-[var(--accent-emerald)]/10 px-1 font-mono text-[9px] font-semibold text-[var(--accent-emerald)]">
                    IDX
                  </span>
                )}
              </div>
              <span className="shrink-0 font-mono text-[10px] text-[var(--ink-muted)]">
                {col.type.replace('timestamp with time zone', 'timestamptz')}
                {col.nullable ? '?' : ''}
              </span>
            </div>
          );
        })}
      </div>

      {/* Footer (full LOD only) */}
      {lod === 'full' && (
        <div className="flex h-[28px] items-center justify-between border-t border-[var(--border-hairline)] bg-[var(--bg-surface)]/70 px-3 font-mono text-[10px] tabular-nums text-[var(--ink-muted)]">
          <span>{indexes.length > 0 ? `${indexes.length} idx` : '0 idx'}</span>
          <span>{rowCount !== null ? `${rowCount.toLocaleString()} rows` : '—'}</span>
        </div>
      )}
    </div>
  );
});
