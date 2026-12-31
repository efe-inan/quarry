'use client';

import { memo, useMemo } from 'react';
import { getTableHeight, TABLE_WIDTH } from '@/lib/canvas/geometry';
import type { StudioColumn, StudioTable } from '@/lib/crdt/types';

interface CanvasMinimapProps {
  tables: StudioTable[];
  columnsByTable: Map<string, StudioColumn[]>;
  camera: { x: number; y: number; zoom: number };
  viewportSize: { width: number; height: number };
  selectedIds: Set<string>;
  label: string;
  onNavigate: (worldX: number, worldY: number) => void;
}

const MAP_W = 180;
const MAP_H = 112;
const PAD = 10;

export const CanvasMinimap = memo(function CanvasMinimap({
  tables,
  columnsByTable,
  camera,
  viewportSize,
  selectedIds,
  label,
  onNavigate,
}: CanvasMinimapProps) {
  const bounds = useMemo(() => {
    if (tables.length === 0) {
      return { minX: 0, minY: 0, maxX: 1200, maxY: 720 };
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const t of tables) {
      const h = getTableHeight((columnsByTable.get(t.id) ?? []).length, 'full');
      minX = Math.min(minX, t.x);
      minY = Math.min(minY, t.y);
      maxX = Math.max(maxX, t.x + TABLE_WIDTH);
      maxY = Math.max(maxY, t.y + h);
    }
    return {
      minX: minX - 120,
      minY: minY - 120,
      maxX: maxX + 120,
      maxY: maxY + 120,
    };
  }, [tables, columnsByTable]);

  const spanX = Math.max(bounds.maxX - bounds.minX, 1);
  const spanY = Math.max(bounds.maxY - bounds.minY, 1);
  const scale = Math.min((MAP_W - PAD * 2) / spanX, (MAP_H - PAD * 2) / spanY);

  const toMapX = (wx: number) => PAD + (wx - bounds.minX) * scale;
  const toMapY = (wy: number) => PAD + (wy - bounds.minY) * scale;

  const viewWorldX = -camera.x / camera.zoom;
  const viewWorldY = -camera.y / camera.zoom;
  const viewWorldW = viewportSize.width / camera.zoom;
  const viewWorldH = viewportSize.height / camera.zoom;

  const handleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const wx = (mx - PAD) / scale + bounds.minX;
    const wy = (my - PAD) / scale + bounds.minY;
    onNavigate(wx, wy);
  };

  return (
    <div
      className="pointer-events-auto hidden border border-[var(--border-strong)] bg-[var(--bg-surface)]/95 shadow-sm backdrop-blur-xs md:block"
      aria-label={label}
    >
      <svg
        width={MAP_W}
        height={MAP_H}
        className="block cursor-crosshair"
        onClick={handleClick}
      >
        {tables.map((t) => {
          const h = getTableHeight((columnsByTable.get(t.id) ?? []).length, 'full');
          const active = selectedIds.has(t.id);
          return (
            <rect
              key={t.id}
              x={toMapX(t.x)}
              y={toMapY(t.y)}
              width={Math.max(4, TABLE_WIDTH * scale)}
              height={Math.max(4, h * scale)}
              fill={active ? 'var(--accent-cobalt)' : 'var(--border-strong)'}
              opacity={active ? 0.85 : 0.65}
            />
          );
        })}
        <rect
          x={toMapX(viewWorldX)}
          y={toMapY(viewWorldY)}
          width={Math.max(8, viewWorldW * scale)}
          height={Math.max(8, viewWorldH * scale)}
          fill="none"
          stroke="var(--accent-cobalt)"
          strokeWidth={1.2}
        />
      </svg>
    </div>
  );
});
