export const TABLE_WIDTH = 276;
export const HEADER_HEIGHT = 44;
export const COLUMN_ROW_HEIGHT = 28;
export const CARD_FOOTER_HEIGHT = 28;
export const GRID_SIZE = 24;
export const SNAP_THRESHOLD = 8;
export const MIN_ZOOM = 0.2;
export const MAX_ZOOM = 2.0;

export type LodLevel = 'full' | 'compact' | 'macro';

export interface Rect {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SnapGuide {
  orientation: 'horizontal' | 'vertical';
  position: number;
  from: number;
  to: number;
}

export interface ConnectorPathResult {
  path: string;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  startSide: 'left' | 'right';
  endSide: 'left' | 'right';
}

export function clampZoom(zoom: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
}

export function snapToGrid(value: number, grid = GRID_SIZE): number {
  return Math.round(value / grid) * grid;
}

export function getLodLevel(zoom: number): LodLevel {
  if (zoom >= 0.65) return 'full';
  if (zoom >= 0.35) return 'compact';
  return 'macro';
}

export function getTableHeight(columnCount: number, lod: LodLevel = 'full'): number {
  if (lod === 'macro') return 72;
  if (lod === 'compact') {
    const visibleCols = Math.min(Math.max(columnCount, 1), 4);
    return HEADER_HEIGHT + visibleCols * COLUMN_ROW_HEIGHT + 8;
  }
  const visibleCols = Math.max(columnCount, 1);
  return HEADER_HEIGHT + visibleCols * COLUMN_ROW_HEIGHT + CARD_FOOTER_HEIGHT;
}

export function getColumnAnchorY(
  tableY: number,
  columns: ReadonlyArray<{ id: string; ordinal: number; isPrimaryKey?: boolean }>,
  columnId: string,
  lod: LodLevel = 'full'
): number {
  if (lod === 'macro') {
    return tableY + 36;
  }
  const sorted = [...columns].sort((a, b) => a.ordinal - b.ordinal);
  const idx = sorted.findIndex((c) => c.id === columnId);
  if (idx === -1) return tableY + HEADER_HEIGHT / 2;
  if (lod === 'compact') {
    const cappedIdx = Math.min(idx, 3);
    return tableY + HEADER_HEIGHT + cappedIdx * COLUMN_ROW_HEIGHT + COLUMN_ROW_HEIGHT / 2;
  }
  return tableY + HEADER_HEIGHT + idx * COLUMN_ROW_HEIGHT + COLUMN_ROW_HEIGHT / 2;
}

export function computeConnectorPath(
  sourceRect: Rect,
  targetRect: Rect,
  sourceY: number,
  targetY: number
): ConnectorPathResult {
  const srcCenterX = sourceRect.x + sourceRect.width / 2;
  const tgtCenterX = targetRect.x + targetRect.width / 2;

  let startSide: 'left' | 'right' = 'right';
  let endSide: 'left' | 'right' = 'left';

  if (sourceRect.x + sourceRect.width + 24 < targetRect.x) {
    startSide = 'right';
    endSide = 'left';
  } else if (targetRect.x + targetRect.width + 24 < sourceRect.x) {
    startSide = 'left';
    endSide = 'right';
  } else if (srcCenterX <= tgtCenterX) {
    startSide = 'right';
    endSide = 'right';
  } else {
    startSide = 'left';
    endSide = 'left';
  }

  const startX = startSide === 'right' ? sourceRect.x + sourceRect.width : sourceRect.x;
  const endX = endSide === 'right' ? targetRect.x + targetRect.width : targetRect.x;

  const horizontalSpan = Math.abs(endX - startX);
  const handleOffset =
    startSide === endSide
      ? Math.max(52, horizontalSpan * 0.5)
      : Math.max(44, Math.min(160, horizontalSpan * 0.5));

  const cp1x = startSide === 'right' ? startX + handleOffset : startX - handleOffset;
  const cp2x = endSide === 'right' ? endX + handleOffset : endX - handleOffset;

  const path = `M ${startX} ${sourceY} C ${cp1x} ${sourceY}, ${cp2x} ${targetY}, ${endX} ${targetY}`;

  return { path, startX, startY: sourceY, endX, endY: targetY, startSide, endSide };
}

export function computeSnapGuides(
  proposedRects: ReadonlyArray<Rect>,
  otherRects: ReadonlyArray<Rect>,
  threshold = SNAP_THRESHOLD
): { dx: number; dy: number; guides: SnapGuide[] } {
  if (proposedRects.length === 0 || otherRects.length === 0) {
    return { dx: 0, dy: 0, guides: [] };
  }

  let bestDx = 0;
  let bestDxDist = threshold + 1;
  let bestVGuide: SnapGuide | null = null;

  let bestDy = 0;
  let bestDyDist = threshold + 1;
  let bestHGuide: SnapGuide | null = null;

  for (const drag of proposedRects) {
    const dragXs = [drag.x, drag.x + drag.width / 2, drag.x + drag.width];
    const dragYs = [drag.y, drag.y + drag.height / 2, drag.y + drag.height];

    for (const target of otherRects) {
      const targetXs = [target.x, target.x + target.width / 2, target.x + target.width];
      const targetYs = [target.y, target.y + target.height / 2, target.y + target.height];

      for (const dxPoint of dragXs) {
        for (const txPoint of targetXs) {
          const dist = Math.abs(txPoint - dxPoint);
          if (dist < bestDxDist && dist <= threshold) {
            bestDxDist = dist;
            bestDx = txPoint - dxPoint;
            bestVGuide = {
              orientation: 'vertical',
              position: txPoint,
              from: Math.min(drag.y, target.y) - 16,
              to: Math.max(drag.y + drag.height, target.y + target.height) + 16,
            };
          }
        }
      }

      for (const dyPoint of dragYs) {
        for (const tyPoint of targetYs) {
          const dist = Math.abs(tyPoint - dyPoint);
          if (dist < bestDyDist && dist <= threshold) {
            bestDyDist = dist;
            bestDy = tyPoint - dyPoint;
            bestHGuide = {
              orientation: 'horizontal',
              position: tyPoint,
              from: Math.min(drag.x, target.x) - 16,
              to: Math.max(drag.x + drag.width, target.x + target.width) + 16,
            };
          }
        }
      }
    }
  }

  const guides: SnapGuide[] = [];
  if (bestVGuide) guides.push(bestVGuide);
  if (bestHGuide) guides.push(bestHGuide);

  return { dx: bestDx, dy: bestDy, guides };
}
