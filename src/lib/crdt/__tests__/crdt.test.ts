import { describe, expect, it } from 'vitest';
import { QuarryCrdtDoc } from '../doc';
import { InMemoryBus, InMemoryBusTransport, RoomSyncManager } from '../transport';
import type { IntrospectedSchema } from '@/lib/pg/types';

function createPeerPair() {
  const bus = new InMemoryBus();
  const docA = new QuarryCrdtDoc();
  const docB = new QuarryCrdtDoc();

  const syncA = new RoomSyncManager({
    roomId: 'test-room',
    crdt: docA,
    user: { id: 'peer_a', name: 'Alice', color: '#1d4ed8' },
    transports: [new InMemoryBusTransport(bus, 'peer_a')],
    enableIndexedDb: false,
  });

  const syncB = new RoomSyncManager({
    roomId: 'test-room',
    crdt: docB,
    user: { id: 'peer_b', name: 'Bob', color: '#047857' },
    transports: [new InMemoryBusTransport(bus, 'peer_b')],
    enableIndexedDb: false,
  });

  return { docA, docB, syncA, syncB };
}

describe('Quarry CRDT Multiplayer & Offline Partition', () => {
  it('syncs table creation and edits between peers in real time', () => {
    const { docA, docB, syncA, syncB } = createPeerPair();

    const tableId = docA.addTable({ name: 'projects', x: 120, y: 96, rlsEnabled: true });
    docA.addColumn({ tableId, name: 'title', type: 'text', nullable: false });

    const stateB = docB.getState();
    expect(stateB.tables).toHaveLength(1);
    expect(stateB.tables[0]?.name).toBe('projects');
    expect(stateB.tables[0]?.rlsEnabled).toBe(true);
    expect(stateB.columns.map((c) => c.name)).toEqual(['id', 'title']);

    syncA.dispose();
    syncB.dispose();
    docA.dispose();
    docB.dispose();
  });

  it('converges deterministically after offline partition and conflicting concurrent edits', () => {
    const { docA, docB, syncA, syncB } = createPeerPair();

    const tableId = docA.addTable({ name: 'orders', x: 100, y: 100 });
    expect(docB.getState().tables).toHaveLength(1);

    // Partition Peer B from the network.
    syncB.setPartitioned(true);
    expect(syncB.getSyncMode()).toBe('offline');

    // Conflicting edits on the same table + distinct additions on both sides.
    docA.updateTable(tableId, { x: 480, y: 240, rlsEnabled: true });
    docA.addColumn({ tableId, name: 'total_cents', type: 'integer', nullable: false });
    docA.addTable({ name: 'audit_logs', x: 72, y: 320 });

    docB.updateTable(tableId, { x: 640, y: 120, comment: 'offline note' });
    docB.addColumn({ tableId, name: 'currency', type: 'text', nullable: false });
    docB.addTable({ name: 'shipments', x: 380, y: 360 });

    // Confirm partition isolated Peer B.
    expect(docB.getState().tables.map((t) => t.name).sort()).toEqual(['orders', 'shipments']);
    expect(docA.getState().tables.map((t) => t.name).sort()).toEqual(['audit_logs', 'orders']);

    // Reconnect triggers sync-step-1 / sync-step-2 handshake.
    syncB.setPartitioned(false);
    expect(syncB.getSyncMode()).toBe('local');

    const stateA = docA.getState();
    const stateB = docB.getState();

    // Both peers converge to identical deterministic state.
    expect(stateA.tables.map((t) => t.name)).toEqual(stateB.tables.map((t) => t.name));
    expect(stateA.tables.map((t) => t.name)).toEqual(['audit_logs', 'orders', 'shipments']);

    const ordersA = stateA.tables.find((t) => t.name === 'orders')!;
    const ordersB = stateB.tables.find((t) => t.name === 'orders')!;
    expect(ordersA).toEqual(ordersB);

    const orderColsA = stateA.columns
      .filter((c) => c.tableId === tableId)
      .map((c) => c.name)
      .sort();
    const orderColsB = stateB.columns
      .filter((c) => c.tableId === tableId)
      .map((c) => c.name)
      .sort();
    expect(orderColsA).toEqual(['currency', 'id', 'total_cents']);
    expect(orderColsA).toEqual(orderColsB);

    syncA.dispose();
    syncB.dispose();
    docA.dispose();
    docB.dispose();
  });

  it('scopes Y.UndoManager strictly to local user origin', () => {
    const { docA, docB, syncA, syncB } = createPeerPair();

    docA.addTable({ name: 'alpha', x: 72, y: 72 });
    docB.addTable({ name: 'beta', x: 380, y: 72 });

    expect(docA.getState().tables.map((t) => t.name)).toEqual(['alpha', 'beta']);

    // Alice undoes her own action — Bob's concurrent table 'beta' must stay!
    expect(docA.undo()).toBe(true);
    expect(docA.getState().tables.map((t) => t.name)).toEqual(['beta']);
    expect(docB.getState().tables.map((t) => t.name)).toEqual(['beta']);

    // Alice redoes her own action.
    expect(docA.redo()).toBe(true);
    expect(docA.getState().tables.map((t) => t.name)).toEqual(['alpha', 'beta']);

    syncA.dispose();
    syncB.dispose();
    docA.dispose();
    docB.dispose();
  });

  it('avoids duplicate tables when two peers hydrate the same preset concurrently', () => {
    const { docA, docB, syncA, syncB } = createPeerPair();

    const mockSchema: IntrospectedSchema = {
      totalRows: 10,
      introspectedAt: Date.now(),
      tables: [
        {
          name: 'tenants',
          schema: 'public',
          rowCount: 10,
          rlsEnabled: true,
          forceRls: false,
          columns: [
            {
              name: 'id',
              type: 'uuid',
              nullable: false,
              defaultExpr: null,
              isPrimaryKey: true,
              isUnique: false,
              ordinal: 1,
            },
          ],
          foreignKeys: [],
          indexes: [],
          policies: [],
        },
      ],
    };

    docA.hydrateFromIntrospectedSchema('saas_billing', mockSchema, []);
    docB.hydrateFromIntrospectedSchema('saas_billing', mockSchema, []);

    expect(docA.getState().tables).toHaveLength(1);
    expect(docB.getState().tables).toHaveLength(1);
    expect(docA.getState().tables[0]?.id).toBe(docB.getState().tables[0]?.id);

    syncA.dispose();
    syncB.dispose();
    docA.dispose();
    docB.dispose();
  });
});
