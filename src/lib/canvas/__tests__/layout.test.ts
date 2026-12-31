import { describe, expect, it } from 'vitest';
import {
  computeConnectorPath,
  computeSnapGuides,
  getLodLevel,
  GRID_SIZE,
  TABLE_WIDTH,
} from '../geometry';
import { computeAutoLayout } from '../layout';

describe('Canvas Geometry & Auto-Layout', () => {
  it('computes deterministic, grid-snapped, left-to-right layered positions', () => {
    const tables = [
      { id: 'tenants', name: 'tenants' },
      { id: 'users', name: 'users' },
      { id: 'events', name: 'events' },
    ];
    const columns = [
      { tableId: 'tenants' },
      { tableId: 'users' },
      { tableId: 'users' },
      { tableId: 'events' },
      { tableId: 'events' },
      { tableId: 'events' },
    ];
    const relations = [
      { sourceTableId: 'users', targetTableId: 'tenants' },
      { sourceTableId: 'events', targetTableId: 'users' },
    ];

    const first = computeAutoLayout(tables, columns, relations);
    const second = computeAutoLayout([...tables].reverse(), columns, relations);

    expect(first).toEqual(second);
    expect(first.tenants!.x).toBeLessThan(first.users!.x);
    expect(first.users!.x).toBeLessThan(first.events!.x);

    for (const pos of Object.values(first)) {
      expect(pos.x % GRID_SIZE).toBe(0);
      expect(pos.y % GRID_SIZE).toBe(0);
    }
  });

  it('handles cycles deterministically without infinite loops', () => {
    const tables = [
      { id: 'a', name: 'a' },
      { id: 'b', name: 'b' },
    ];
    const relations = [
      { sourceTableId: 'a', targetTableId: 'b' },
      { sourceTableId: 'b', targetTableId: 'a' },
    ];
    const result = computeAutoLayout(tables, [], relations);
    expect(Object.keys(result).sort()).toEqual(['a', 'b']);
  });

  it('returns correct LOD bands and bezier connectors', () => {
    expect(getLodLevel(1.0)).toBe('full');
    expect(getLodLevel(0.65)).toBe('full');
    expect(getLodLevel(0.5)).toBe('compact');
    expect(getLodLevel(0.35)).toBe('compact');
    expect(getLodLevel(0.25)).toBe('macro');

    const path = computeConnectorPath(
      { id: 's', x: 400, y: 100, width: TABLE_WIDTH, height: 140 },
      { id: 't', x: 40, y: 100, width: TABLE_WIDTH, height: 140 },
      160,
      140
    );
    expect(path.startSide).toBe('left');
    expect(path.endSide).toBe('right');
    expect(path.path).toMatch(/^M /);
  });

  it('snaps dragged rectangles within threshold and emits guides', () => {
    const snap = computeSnapGuides(
      [{ id: 'drag', x: 104, y: 196, width: TABLE_WIDTH, height: 120 }],
      [{ id: 'ref', x: 100, y: 40, width: TABLE_WIDTH, height: 120 }],
      8
    );
    expect(snap.dx).toBe(-4);
    expect(snap.guides.some((g) => g.orientation === 'vertical' && g.position === 100)).toBe(
      true
    );
  });
});
