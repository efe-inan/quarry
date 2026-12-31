'use client';

import { memo, useMemo } from 'react';
import {
  computeConnectorPath,
  getColumnAnchorY,
  getTableHeight,
  TABLE_WIDTH,
  type LodLevel,
  type Rect,
} from '@/lib/canvas/geometry';
import type { StudioColumn, StudioRelation, StudioTable } from '@/lib/crdt/types';

interface ConnectorLayerProps {
  tables: StudioTable[];
  columnsByTable: Map<string, StudioColumn[]>;
  relations: StudioRelation[];
  positionsOverride: Map<string, { x: number; y: number }> | null;
  lod: LodLevel;
  hoveredColumnKey: string | null;
  hoveredRelationId: string | null;
  onHoverRelation: (id: string | null) => void;
}

export const ConnectorLayer = memo(function ConnectorLayer({
  tables,
  columnsByTable,
  relations,
  positionsOverride,
  lod,
  hoveredColumnKey,
  hoveredRelationId,
  onHoverRelation,
}: ConnectorLayerProps) {
  const renderedEdges = useMemo(() => {
    const tableMap = new Map<string, { table: StudioTable; rect: Rect }>();
    for (const t of tables) {
      const override = positionsOverride?.get(t.id);
      const x = override ? override.x : t.x;
      const y = override ? override.y : t.y;
      const cols = columnsByTable.get(t.id) ?? [];
      tableMap.set(t.id, {
        table: t,
        rect: {
          id: t.id,
          x,
          y,
          width: TABLE_WIDTH,
          height: getTableHeight(cols.length, lod),
        },
      });
    }

    return relations
      .map((rel) => {
        const src = tableMap.get(rel.sourceTableId);
        const tgt = tableMap.get(rel.targetTableId);
        if (!src || !tgt) return null;

        const srcCols = columnsByTable.get(rel.sourceTableId) ?? [];
        const tgtCols = columnsByTable.get(rel.targetTableId) ?? [];
        const srcY = getColumnAnchorY(src.rect.y, srcCols, rel.sourceColumnId, lod);
        const tgtY = getColumnAnchorY(tgt.rect.y, tgtCols, rel.targetColumnId, lod);
        const geom = computeConnectorPath(src.rect, tgt.rect, srcY, tgtY);

        const isHighlighted =
          hoveredRelationId === rel.id ||
          hoveredColumnKey === `${rel.sourceTableId}:${rel.sourceColumnId}` ||
          hoveredColumnKey === `${rel.targetTableId}:${rel.targetColumnId}`;

        return {
          rel,
          geom,
          isHighlighted,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [
    tables,
    columnsByTable,
    relations,
    positionsOverride,
    lod,
    hoveredColumnKey,
    hoveredRelationId,
  ]);

  const anyHighlight = renderedEdges.some((e) => e.isHighlighted);

  return (
    <svg
      className="pointer-events-none absolute top-0 left-0 overflow-visible"
      style={{ width: 1, height: 1 }}
      aria-hidden="true"
    >
      <defs>
        <marker
          id="quarry-dot-start"
          viewBox="0 0 8 8"
          refX="4"
          refY="4"
          markerWidth="6"
          markerHeight="6"
        >
          <circle cx="4" cy="4" r="2.5" fill="var(--border-strong)" />
        </marker>
        <marker
          id="quarry-dot-start-active"
          viewBox="0 0 8 8"
          refX="4"
          refY="4"
          markerWidth="6"
          markerHeight="6"
        >
          <circle cx="4" cy="4" r="3" fill="var(--accent-cobalt)" />
        </marker>
      </defs>

      {renderedEdges.map(({ rel, geom, isHighlighted }) => {
        const strokeColor = isHighlighted
          ? 'var(--accent-cobalt)'
          : 'var(--border-strong)';
        const opacity = anyHighlight ? (isHighlighted ? 1 : 0.25) : 0.85;
        const strokeWidth = isHighlighted ? 2 : 1.35;

        const targetOffset = geom.endSide === 'right' ? 8 : -8;
        const footTop = geom.endY - 5;
        const footBottom = geom.endY + 5;
        const crowsFoot =
          rel.cardinality === '1:N'
            ? `M ${geom.startX + (geom.startSide === 'right' ? 8 : -8)} ${geom.startY} L ${geom.startX} ${geom.startY - 5} M ${geom.startX + (geom.startSide === 'right' ? 8 : -8)} ${geom.startY} L ${geom.startX} ${geom.startY + 5}`
            : '';

        return (
          <g
            key={rel.id}
            style={{ opacity, transition: 'opacity 120ms ease' }}
            className="pointer-events-auto"
            onMouseEnter={() => onHoverRelation(rel.id)}
            onMouseLeave={() => onHoverRelation(null)}
          >
            {/* Invisible hit area for effortless hovering */}
            <path d={geom.path} fill="none" stroke="transparent" strokeWidth={12} />
            <path
              d={geom.path}
              fill="none"
              stroke={strokeColor}
              strokeWidth={strokeWidth}
            />
            {crowsFoot && (
              <path
                d={crowsFoot}
                fill="none"
                stroke={strokeColor}
                strokeWidth={strokeWidth}
              />
            )}
            {/* One-side perpendicular bar marker */}
            <line
              x1={geom.endX + targetOffset}
              y1={footTop}
              x2={geom.endX + targetOffset}
              y2={footBottom}
              stroke={strokeColor}
              strokeWidth={strokeWidth}
            />
            <circle cx={geom.endX} cy={geom.endY} r={2.2} fill={strokeColor} />
          </g>
        );
      })}
    </svg>
  );
});
