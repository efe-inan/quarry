'use client';

import {
  Hand,
  LayoutGrid,
  Maximize2,
  Minus,
  MousePointer2,
  Plus,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  clampZoom,
  computeSnapGuides,
  getLodLevel,
  getTableHeight,
  GRID_SIZE,
  TABLE_WIDTH,
  type LodLevel,
  type Rect,
  type SnapGuide,
} from '@/lib/canvas/geometry';
import type {
  PeerAwarenessState,
  StudioColumn,
  StudioIndex,
  StudioRelation,
  StudioTable,
} from '@/lib/crdt/types';
import { CanvasMinimap } from './CanvasMinimap';
import { ConnectorLayer } from './ConnectorLayer';
import { TableCard } from './TableCard';

type ToolMode = 'select' | 'pan';

interface Camera {
  x: number;
  y: number;
  zoom: number;
}

interface SpatialCanvasProps {
  tables: StudioTable[];
  columns: StudioColumn[];
  relations: StudioRelation[];
  indexes: StudioIndex[];
  rowCounts: Record<string, number>;
  rlsVisibleCounts?: Record<string, number>;
  heatByTable?: Record<string, 'low' | 'medium' | 'high' | 'critical'>;
  focusedTableName?: string | null;
  selectedIds: Set<string>;
  peers: PeerAwarenessState[];
  labels: {
    selectTool: string;
    panTool: string;
    zoomIn: string;
    zoomOut: string;
    fitView: string;
    autoLayout: string;
    minimap: string;
    rlsOn: string;
    emptyTitle: string;
    emptyHint: string;
  };
  onSelectionChange: (ids: Set<string>) => void;
  onMoveTables: (updates: Array<{ id: string; x: number; y: number }>, commit: boolean) => void;
  onCursorMove: (cursor: { x: number; y: number } | null) => void;
  onAutoLayout: () => void;
}

export function SpatialCanvas({
  tables,
  columns,
  relations,
  indexes,
  rowCounts,
  rlsVisibleCounts,
  heatByTable,
  focusedTableName,
  selectedIds,
  peers,
  labels,
  onSelectionChange,
  onMoveTables,
  onCursorMove,
  onAutoLayout,
}: SpatialCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const worldRef = useRef<HTMLDivElement | null>(null);
  const zoomLabelRef = useRef<HTMLSpanElement | null>(null);

  const cameraRef = useRef<Camera>({ x: 48, y: 48, zoom: 0.9 });
  const rafRef = useRef<number | null>(null);
  const lodRef = useRef<LodLevel>('full');
  const spaceDownRef = useRef(false);

  const [lod, setLod] = useState<LodLevel>('full');
  const [tool, setTool] = useState<ToolMode>('select');
  const [spaceDown, setSpaceDown] = useState(false);
  const [minimapCamera, setMinimapCamera] = useState<Camera>({ x: 48, y: 48, zoom: 0.9 });
  const [viewportSize, setViewportSize] = useState({ width: 1200, height: 720 });
  const [hoveredColumnKey, setHoveredColumnKey] = useState<string | null>(null);
  const [hoveredRelationId, setHoveredRelationId] = useState<string | null>(null);
  const [snapGuides, setSnapGuides] = useState<SnapGuide[]>([]);
  const [marquee, setMarquee] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);

  const dragStateRef = useRef<
    | {
        mode: 'pan';
        startClientX: number;
        startClientY: number;
        originX: number;
        originY: number;
      }
    | {
        mode: 'cards';
        startWorldX: number;
        startWorldY: number;
        origins: Map<string, { x: number; y: number }>;
        lastEmitMs: number;
      }
    | {
        mode: 'marquee';
        startWorldX: number;
        startWorldY: number;
      }
    | null
  >(null);

  const [dragPositions, setDragPositions] = useState<Map<string, { x: number; y: number }> | null>(
    null
  );

  const columnsByTable = useMemo(() => {
    const map = new Map<string, StudioColumn[]>();
    for (const c of columns) {
      const list = map.get(c.tableId) ?? [];
      list.push(c);
      map.set(c.tableId, list);
    }
    return map;
  }, [columns]);

  const indexesByTable = useMemo(() => {
    const map = new Map<string, StudioIndex[]>();
    for (const idx of indexes) {
      const list = map.get(idx.tableId) ?? [];
      list.push(idx);
      map.set(idx.tableId, list);
    }
    return map;
  }, [indexes]);

  const fkColumnIds = useMemo(() => {
    const set = new Set<string>();
    for (const rel of relations) {
      set.add(rel.sourceColumnId);
    }
    return set;
  }, [relations]);

  const highlightedColumnKeys = useMemo(() => {
    const set = new Set<string>();
    if (hoveredColumnKey) set.add(hoveredColumnKey);
    if (hoveredRelationId) {
      const rel = relations.find((r) => r.id === hoveredRelationId);
      if (rel) {
        set.add(`${rel.sourceTableId}:${rel.sourceColumnId}`);
        set.add(`${rel.targetTableId}:${rel.targetColumnId}`);
      }
    }
    return set;
  }, [hoveredColumnKey, hoveredRelationId, relations]);

  const peerSelectionsByTable = useMemo(() => {
    const map = new Map<string, Array<{ name: string; color: string }>>();
    for (const peer of peers) {
      for (const tid of peer.selectedTableIds) {
        const list = map.get(tid) ?? [];
        list.push({ name: peer.user.name, color: peer.user.color });
        map.set(tid, list);
      }
    }
    return map;
  }, [peers]);

  const applyCameraToDom = useCallback(() => {
    const cam = cameraRef.current;
    if (worldRef.current) {
      worldRef.current.style.transform = `translate3d(${cam.x}px, ${cam.y}px, 0) scale(${cam.zoom})`;
    }
    if (containerRef.current) {
      const step = Math.max(10, GRID_SIZE * cam.zoom);
      containerRef.current.style.backgroundSize = `${step}px ${step}px`;
      containerRef.current.style.backgroundPosition = `${cam.x}px ${cam.y}px`;
    }
    if (zoomLabelRef.current) {
      zoomLabelRef.current.textContent = `${Math.round(cam.zoom * 100)}%`;
    }

    const nextLod = getLodLevel(cam.zoom);
    if (nextLod !== lodRef.current) {
      lodRef.current = nextLod;
      setLod(nextLod);
    }
  }, []);

  const scheduleCameraFlush = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      applyCameraToDom();
    });
  }, [applyCameraToDom]);

  const screenToWorld = useCallback((clientX: number, clientY: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    const cam = cameraRef.current;
    const lx = rect ? clientX - rect.left : clientX;
    const ly = rect ? clientY - rect.top : clientY;
    return {
      x: (lx - cam.x) / cam.zoom,
      y: (ly - cam.y) / cam.zoom,
    };
  }, []);

  const zoomAt = useCallback(
    (nextZoomRaw: number, clientX?: number, clientY?: number) => {
      const rect = containerRef.current?.getBoundingClientRect();
      const cam = cameraRef.current;
      const nextZoom = clampZoom(nextZoomRaw);
      const cx = clientX !== undefined && rect ? clientX - rect.left : (rect?.width ?? 800) / 2;
      const cy = clientY !== undefined && rect ? clientY - rect.top : (rect?.height ?? 600) / 2;

      const worldX = (cx - cam.x) / cam.zoom;
      const worldY = (cy - cam.y) / cam.zoom;

      cam.zoom = nextZoom;
      cam.x = cx - worldX * nextZoom;
      cam.y = cy - worldY * nextZoom;
      scheduleCameraFlush();
      setMinimapCamera({ ...cam });
    },
    [scheduleCameraFlush]
  );

  const fitView = useCallback(() => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || tables.length === 0) return;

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

    const pad = 72;
    const contentW = Math.max(maxX - minX, 200);
    const contentH = Math.max(maxY - minY, 160);
    const zoom = clampZoom(
      Math.min((rect.width - pad * 2) / contentW, (rect.height - pad * 2) / contentH, 1.1)
    );

    cameraRef.current = {
      x: (rect.width - contentW * zoom) / 2 - minX * zoom,
      y: (rect.height - contentH * zoom) / 2 - minY * zoom,
      zoom,
    };
    applyCameraToDom();
    setMinimapCamera({ ...cameraRef.current });
  }, [tables, columnsByTable, applyCameraToDom]);

  // Initial DOM sync & resize observer
  useEffect(() => {
    applyCameraToDom();
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      setViewportSize({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      });
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [applyCameraToDom]);

  // Fit once when tables first appear
  const hasFittedRef = useRef(false);
  useEffect(() => {
    if (!hasFittedRef.current && tables.length > 0) {
      hasFittedRef.current = true;
      fitView();
    }
  }, [tables.length, fitView]);

  // Wheel listener (non-passive so Ctrl/trackpad zoom never zooms the whole browser)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) >= 4) {
        const factor = e.deltaY > 0 ? 0.92 : 1.08;
        zoomAt(cameraRef.current.zoom * factor, e.clientX, e.clientY);
      } else {
        cameraRef.current.x -= e.deltaX;
        cameraRef.current.y -= e.deltaY;
        scheduleCameraFlush();
      }
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [zoomAt, scheduleCameraFlush]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const isInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (e.code === 'Space' && !isInput) {
        spaceDownRef.current = true;
        setSpaceDown(true);
      }
      if (isInput) return;

      if (e.key === 'v' || e.key === 'V') setTool('select');
      if (e.key === 'h' || e.key === 'H') setTool('pan');
      if (e.key === '=' || e.key === '+') zoomAt(cameraRef.current.zoom * 1.15);
      if (e.key === '-') zoomAt(cameraRef.current.zoom / 1.15);
      if (e.key === '0') fitView();

      if (
        selectedIds.size > 0 &&
        (e.key === 'ArrowUp' ||
          e.key === 'ArrowDown' ||
          e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight')
      ) {
        e.preventDefault();
        const step = e.shiftKey ? GRID_SIZE : 8;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        const updates = tables
          .filter((t) => selectedIds.has(t.id))
          .map((t) => ({ id: t.id, x: t.x + dx, y: t.y + dy }));
        if (updates.length > 0) {
          onMoveTables(updates, true);
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        spaceDownRef.current = false;
        setSpaceDown(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [zoomAt, fitView, selectedIds, tables, onMoveTables]);

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const isMiddle = e.button === 1;
    if (tool === 'pan' || spaceDownRef.current || isMiddle) {
      e.currentTarget.setPointerCapture(e.pointerId);
      dragStateRef.current = {
        mode: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        originX: cameraRef.current.x,
        originY: cameraRef.current.y,
      };
      return;
    }

    if (e.target === e.currentTarget || e.target === worldRef.current) {
      const pt = screenToWorld(e.clientX, e.clientY);
      e.currentTarget.setPointerCapture(e.pointerId);
      if (!e.shiftKey) onSelectionChange(new Set());
      dragStateRef.current = {
        mode: 'marquee',
        startWorldX: pt.x,
        startWorldY: pt.y,
      };
      setMarquee({ x: pt.x, y: pt.y, width: 0, height: 0 });
    }
  };

  const handleTablePointerDown = useCallback(
    (e: React.PointerEvent, tableId: string) => {
      if (tool === 'pan' || spaceDownRef.current || e.button === 1) return;
      e.stopPropagation();

      const nextSelected = new Set(selectedIds);
      if (e.shiftKey) {
        if (nextSelected.has(tableId)) nextSelected.delete(tableId);
        else nextSelected.add(tableId);
      } else if (!nextSelected.has(tableId)) {
        nextSelected.clear();
        nextSelected.add(tableId);
      }
      onSelectionChange(nextSelected);

      const pt = screenToWorld(e.clientX, e.clientY);
      const origins = new Map<string, { x: number; y: number }>();
      for (const t of tables) {
        if (nextSelected.has(t.id)) {
          origins.set(t.id, { x: t.x, y: t.y });
        }
      }

      containerRef.current?.setPointerCapture(e.pointerId);
      dragStateRef.current = {
        mode: 'cards',
        startWorldX: pt.x,
        startWorldY: pt.y,
        origins,
        lastEmitMs: 0,
      };
    },
    [tool, selectedIds, onSelectionChange, screenToWorld, tables]
  );

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const worldPt = screenToWorld(e.clientX, e.clientY);
    onCursorMove(worldPt);

    const drag = dragStateRef.current;
    if (!drag) return;

    if (drag.mode === 'pan') {
      cameraRef.current.x = drag.originX + (e.clientX - drag.startClientX);
      cameraRef.current.y = drag.originY + (e.clientY - drag.startClientY);
      scheduleCameraFlush();
      return;
    }

    if (drag.mode === 'marquee') {
      const x = Math.min(drag.startWorldX, worldPt.x);
      const y = Math.min(drag.startWorldY, worldPt.y);
      const width = Math.abs(worldPt.x - drag.startWorldX);
      const height = Math.abs(worldPt.y - drag.startWorldY);
      setMarquee({ x, y, width, height });
      return;
    }

    if (drag.mode === 'cards') {
      const rawDx = worldPt.x - drag.startWorldX;
      const rawDy = worldPt.y - drag.startWorldY;

      const proposedRects: Rect[] = [];
      const otherRects: Rect[] = [];

      for (const t of tables) {
        const height = getTableHeight((columnsByTable.get(t.id) ?? []).length, lodRef.current);
        const orig = drag.origins.get(t.id);
        if (orig) {
          proposedRects.push({
            id: t.id,
            x: orig.x + rawDx,
            y: orig.y + rawDy,
            width: TABLE_WIDTH,
            height,
          });
        } else {
          otherRects.push({ id: t.id, x: t.x, y: t.y, width: TABLE_WIDTH, height });
        }
      }

      const snap = computeSnapGuides(proposedRects, otherRects);
      setSnapGuides(snap.guides);

      const nextOverride = new Map<string, { x: number; y: number }>();
      const updates: Array<{ id: string; x: number; y: number }> = [];

      for (const [id, orig] of drag.origins.entries()) {
        const nx = Math.round(orig.x + rawDx + snap.dx);
        const ny = Math.round(orig.y + rawDy + snap.dy);
        nextOverride.set(id, { x: nx, y: ny });
        updates.push({ id, x: nx, y: ny });
      }
      setDragPositions(nextOverride);

      const now = performance.now();
      if (now - drag.lastEmitMs >= 33) {
        drag.lastEmitMs = now;
        onMoveTables(updates, false);
      }
    }
  };

  const handlePointerUp = () => {
    const drag = dragStateRef.current;
    dragStateRef.current = null;

    if (!drag) return;

    if (drag.mode === 'pan') {
      setMinimapCamera({ ...cameraRef.current });
      return;
    }

    if (drag.mode === 'marquee' && marquee) {
      const nextSelected = new Set<string>();
      for (const t of tables) {
        const h = getTableHeight((columnsByTable.get(t.id) ?? []).length, lodRef.current);
        const intersects =
          t.x < marquee.x + marquee.width &&
          t.x + TABLE_WIDTH > marquee.x &&
          t.y < marquee.y + marquee.height &&
          t.y + h > marquee.y;
        if (intersects) nextSelected.add(t.id);
      }
      onSelectionChange(nextSelected);
      setMarquee(null);
      return;
    }

    if (drag.mode === 'cards' && dragPositions) {
      const finalUpdates = Array.from(dragPositions.entries()).map(([id, pos]) => ({
        id,
        x: pos.x,
        y: pos.y,
      }));
      onMoveTables(finalUpdates, true);
      setDragPositions(null);
      setSnapGuides([]);
    }
  };

  const handleMinimapNavigate = useCallback(
    (worldX: number, worldY: number) => {
      const cam = cameraRef.current;
      cam.x = viewportSize.width / 2 - worldX * cam.zoom;
      cam.y = viewportSize.height / 2 - worldY * cam.zoom;
      applyCameraToDom();
      setMinimapCamera({ ...cam });
    },
    [viewportSize, applyCameraToDom]
  );

  return (
    <div
      ref={containerRef}
      data-testid="spatial-canvas"
      className="relative h-full w-full overflow-hidden select-none touch-none"
      style={{
        backgroundColor: 'var(--bg-canvas)',
        backgroundImage: 'radial-gradient(var(--grid-dot) 1.1px, transparent 1.1px)',
        backgroundSize: `${GRID_SIZE}px ${GRID_SIZE}px`,
        cursor: tool === 'pan' || spaceDown ? 'grab' : 'default',
      }}
      onPointerDown={handleCanvasPointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={() => onCursorMove(null)}
    >
      {/* Transformed world layer */}
      <div
        ref={worldRef}
        className="pointer-events-none absolute top-0 left-0 origin-top-left will-change-transform"
        style={{ transform: 'translate3d(48px, 48px, 0) scale(0.9)' }}
      >
        <ConnectorLayer
          tables={tables}
          columnsByTable={columnsByTable}
          relations={relations}
          positionsOverride={dragPositions}
          lod={lod}
          hoveredColumnKey={hoveredColumnKey}
          hoveredRelationId={hoveredRelationId}
          onHoverRelation={setHoveredRelationId}
        />

        {/* Alignment snap guides */}
        {snapGuides.length > 0 && (
          <svg
            className="pointer-events-none absolute top-0 left-0 overflow-visible"
            style={{ width: 1, height: 1 }}
            aria-hidden="true"
          >
            {snapGuides.map((g, i) =>
              g.orientation === 'vertical' ? (
                <line
                  key={`v-${i}`}
                  x1={g.position}
                  y1={g.from}
                  x2={g.position}
                  y2={g.to}
                  stroke="var(--accent-cobalt)"
                  strokeWidth={1}
                  strokeDasharray="4 3"
                />
              ) : (
                <line
                  key={`h-${i}`}
                  x1={g.from}
                  y1={g.position}
                  x2={g.to}
                  y2={g.position}
                  stroke="var(--accent-cobalt)"
                  strokeWidth={1}
                  strokeDasharray="4 3"
                />
              )
            )}
          </svg>
        )}

        {/* Table cards */}
        <div className="pointer-events-auto">
          {tables.map((t) => {
            const override = dragPositions?.get(t.id);
            const displayTable = override ? { ...t, x: override.x, y: override.y } : t;
            return (
              <TableCard
                key={t.id}
                table={displayTable}
                columns={columnsByTable.get(t.id) ?? []}
                indexes={indexesByTable.get(t.id) ?? []}
                fkColumnIds={fkColumnIds}
                rowCount={rowCounts[t.name] ?? null}
                rlsVisibleRows={rlsVisibleCounts?.[t.name] ?? null}
                lod={lod}
                selected={selectedIds.has(t.id)}
                heatLevel={heatByTable?.[t.name] ?? null}
                focusedByExplain={focusedTableName === t.name}
                peerSelections={peerSelectionsByTable.get(t.id) ?? []}
                highlightedColumnKeys={highlightedColumnKeys}
                rlsOnLabel={labels.rlsOn}
                onPointerDown={handleTablePointerDown}
                onHoverColumn={setHoveredColumnKey}
              />
            );
          })}
        </div>

        {/* Marquee selection box */}
        {marquee && (
          <div
            className="pointer-events-none absolute border border-[var(--accent-cobalt)] bg-[var(--accent-cobalt)]/10"
            style={{
              left: marquee.x,
              top: marquee.y,
              width: marquee.width,
              height: marquee.height,
            }}
          />
        )}

        {/* Remote multiplayer peer cursors */}
        {peers.map((peer) => {
          if (!peer.cursor) return null;
          return (
            <div
              key={peer.user.id}
              data-testid={`peer-cursor-${peer.user.id}`}
              className="pointer-events-none absolute top-0 left-0 z-30 will-change-transform"
              style={{
                transform: `translate3d(${peer.cursor.x}px, ${peer.cursor.y}px, 0)`,
              }}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                <path
                  d="M1 1L13.5 6.2L7.7 8.1L5.8 14L1 1Z"
                  fill={peer.user.color}
                  stroke="#fff"
                  strokeWidth="1.2"
                />
              </svg>
              <span
                className="ml-3 -mt-1 inline-block px-1.5 py-0.5 font-mono text-[10px] font-medium whitespace-nowrap text-white shadow-xs"
                style={{ backgroundColor: peer.user.color }}
              >
                {peer.user.name}
              </span>
            </div>
          );
        })}
      </div>

      {/* Empty canvas state */}
      {tables.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
          <div className="border border-[var(--border-strong)] bg-[var(--bg-surface)]/95 px-6 py-5 text-center">
            <p className="font-mono text-sm font-medium text-[var(--ink-primary)]">
              {labels.emptyTitle}
            </p>
            <p className="mt-1.5 max-w-xs text-xs text-[var(--ink-secondary)]">
              {labels.emptyHint}
            </p>
          </div>
        </div>
      )}

      {/* Floating drafting control dock */}
      <div className="pointer-events-auto absolute bottom-3 left-3 z-20 flex items-center border border-[var(--border-strong)] bg-[var(--bg-surface)]/95 shadow-sm backdrop-blur-xs">
        <button
          type="button"
          onClick={() => setTool('select')}
          title={labels.selectTool}
          aria-label={labels.selectTool}
          className={`flex h-8 w-8 items-center justify-center border-r border-[var(--border-hairline)] transition-colors ${
            tool === 'select'
              ? 'bg-[var(--ink-primary)] text-[var(--bg-canvas)]'
              : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)]'
          }`}
        >
          <MousePointer2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setTool('pan')}
          title={labels.panTool}
          aria-label={labels.panTool}
          className={`flex h-8 w-8 items-center justify-center border-r border-[var(--border-hairline)] transition-colors ${
            tool === 'pan'
              ? 'bg-[var(--ink-primary)] text-[var(--bg-canvas)]'
              : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)]'
          }`}
        >
          <Hand className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => zoomAt(cameraRef.current.zoom / 1.15)}
          title={labels.zoomOut}
          aria-label={labels.zoomOut}
          className="flex h-8 w-8 items-center justify-center border-r border-[var(--border-hairline)] text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)]"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <span
          ref={zoomLabelRef}
          className="w-12 border-r border-[var(--border-hairline)] text-center font-mono text-[11px] tabular-nums text-[var(--ink-primary)]"
        >
          90%
        </span>
        <button
          type="button"
          onClick={() => zoomAt(cameraRef.current.zoom * 1.15)}
          title={labels.zoomIn}
          aria-label={labels.zoomIn}
          className="flex h-8 w-8 items-center justify-center border-r border-[var(--border-hairline)] text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)]"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={fitView}
          title={labels.fitView}
          aria-label={labels.fitView}
          className="flex h-8 w-8 items-center justify-center border-r border-[var(--border-hairline)] text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)]"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onAutoLayout}
          title={labels.autoLayout}
          aria-label={labels.autoLayout}
          className="flex h-8 w-8 items-center justify-center text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)]"
        >
          <LayoutGrid className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Minimap */}
      <div className="absolute right-3 bottom-3 z-20">
        <CanvasMinimap
          tables={tables}
          columnsByTable={columnsByTable}
          camera={minimapCamera}
          viewportSize={viewportSize}
          selectedIds={selectedIds}
          label={labels.minimap}
          onNavigate={handleMinimapNavigate}
        />
      </div>
    </div>
  );
}
