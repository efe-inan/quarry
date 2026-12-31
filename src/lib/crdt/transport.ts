import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import { REMOTE_ORIGIN, type QuarryCrdtDoc } from './doc';
import type { PeerAwarenessState, SyncMode } from './types';

export type SyncMessage =
  | {
      type: 'sync-step-1';
      senderId: string;
      stateVector: Uint8Array;
      requestReverse?: boolean;
    }
  | { type: 'sync-step-2'; senderId: string; targetId?: string; update: Uint8Array }
  | { type: 'update'; senderId: string; update: Uint8Array }
  | { type: 'awareness'; senderId: string; state: PeerAwarenessState }
  | { type: 'awareness-leave'; senderId: string }
  | { type: 'awareness-query'; senderId: string };

type SerializedSyncMessage =
  | {
      type: 'sync-step-1';
      senderId: string;
      stateVector: string;
      requestReverse?: boolean;
    }
  | { type: 'sync-step-2'; senderId: string; targetId?: string; update: string }
  | { type: 'update'; senderId: string; update: string }
  | { type: 'awareness'; senderId: string; state: PeerAwarenessState }
  | { type: 'awareness-leave'; senderId: string }
  | { type: 'awareness-query'; senderId: string };

export interface SyncTransportAdapter {
  readonly kind: 'local' | 'supabase';
  send: (message: SyncMessage) => void;
  onMessage: (handler: (message: SyncMessage) => void) => () => void;
  close: () => void;
}

function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function base64ToUint8(base64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(base64, 'base64'));
  }
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function serializeSyncMessage(msg: SyncMessage): SerializedSyncMessage {
  switch (msg.type) {
    case 'sync-step-1':
      return {
        type: 'sync-step-1',
        senderId: msg.senderId,
        stateVector: uint8ToBase64(msg.stateVector),
        requestReverse: msg.requestReverse,
      };
    case 'sync-step-2':
      return {
        type: 'sync-step-2',
        senderId: msg.senderId,
        targetId: msg.targetId,
        update: uint8ToBase64(msg.update),
      };
    case 'update':
      return {
        type: 'update',
        senderId: msg.senderId,
        update: uint8ToBase64(msg.update),
      };
    default:
      return msg;
  }
}

export function deserializeSyncMessage(raw: SerializedSyncMessage): SyncMessage {
  switch (raw.type) {
    case 'sync-step-1':
      return {
        type: 'sync-step-1',
        senderId: raw.senderId,
        stateVector: base64ToUint8(raw.stateVector),
        requestReverse: raw.requestReverse,
      };
    case 'sync-step-2':
      return {
        type: 'sync-step-2',
        senderId: raw.senderId,
        targetId: raw.targetId,
        update: base64ToUint8(raw.update),
      };
    case 'update':
      return {
        type: 'update',
        senderId: raw.senderId,
        update: base64ToUint8(raw.update),
      };
    default:
      return raw;
  }
}

/**
 * Deterministic offline partition simulator wrapping any transport adapter.
 * Drops outbound & inbound messages while partitioned, then triggers a
 * state-vector handshake on reconnect.
 */
export class NetworkPartitionGate implements SyncTransportAdapter {
  readonly kind: 'local' | 'supabase';
  private readonly inner: SyncTransportAdapter;
  private partitioned = false;
  private readonly onReconnect?: () => void;

  constructor(inner: SyncTransportAdapter, onReconnect?: () => void) {
    this.inner = inner;
    this.kind = inner.kind;
    this.onReconnect = onReconnect;
  }

  isPartitioned(): boolean {
    return this.partitioned;
  }

  setPartitioned(next: boolean): void {
    const wasPartitioned = this.partitioned;
    this.partitioned = next;
    if (wasPartitioned && !next) {
      this.onReconnect?.();
    }
  }

  send(message: SyncMessage): void {
    if (this.partitioned) return;
    this.inner.send(message);
  }

  onMessage(handler: (message: SyncMessage) => void): () => void {
    return this.inner.onMessage((msg) => {
      if (this.partitioned) return;
      handler(msg);
    });
  }

  close(): void {
    this.inner.close();
  }
}

/**
 * Lightweight in-memory message bus for deterministic multi-tab Vitest tests.
 */
export class InMemoryBus {
  private peers = new Map<string, Set<(msg: SyncMessage) => void>>();

  subscribe(peerId: string, handler: (msg: SyncMessage) => void): () => void {
    const set = this.peers.get(peerId) ?? new Set();
    set.add(handler);
    this.peers.set(peerId, set);
    return () => {
      set.delete(handler);
      if (set.size === 0) this.peers.delete(peerId);
    };
  }

  broadcast(senderId: string, msg: SyncMessage): void {
    for (const [peerId, handlers] of this.peers.entries()) {
      if (peerId === senderId) continue;
      for (const handler of handlers) {
        handler(msg);
      }
    }
  }
}

export class InMemoryBusTransport implements SyncTransportAdapter {
  readonly kind = 'local' as const;
  private readonly bus: InMemoryBus;
  private readonly peerId: string;

  constructor(bus: InMemoryBus, peerId: string) {
    this.bus = bus;
    this.peerId = peerId;
  }

  send(message: SyncMessage): void {
    this.bus.broadcast(this.peerId, message);
  }

  onMessage(handler: (message: SyncMessage) => void): () => void {
    return this.bus.subscribe(this.peerId, handler);
  }

  close(): void {}
}

export class BroadcastChannelTransport implements SyncTransportAdapter {
  readonly kind = 'local' as const;
  private readonly channel: BroadcastChannel;

  constructor(roomId: string) {
    this.channel = new BroadcastChannel(`quarry-sync-${roomId}`);
  }

  send(message: SyncMessage): void {
    this.channel.postMessage(message);
  }

  onMessage(handler: (message: SyncMessage) => void): () => void {
    const listener = (event: MessageEvent<SyncMessage>) => {
      if (!event.data || typeof event.data !== 'object') return;
      handler(event.data);
    };
    this.channel.addEventListener('message', listener);
    return () => {
      this.channel.removeEventListener('message', listener);
    };
  }

  close(): void {
    this.channel.close();
  }
}

export function isSupabaseRealtimeAvailable(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
}

export class SupabaseBroadcastTransport implements SyncTransportAdapter {
  readonly kind = 'supabase' as const;
  private readonly client: SupabaseClient;
  private readonly channel: RealtimeChannel;
  private handlers = new Set<(message: SyncMessage) => void>();

  constructor(roomId: string) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
    this.client = createClient(url, anonKey, {
      realtime: { params: { eventsPerSecond: 30 } },
    });
    this.channel = this.client.channel(`quarry:${roomId}`, {
      config: { broadcast: { self: false } },
    });

    this.channel.on('broadcast', { event: 'crdt' }, (payload) => {
      const data = payload.payload as SerializedSyncMessage | undefined;
      if (!data) return;
      const msg = deserializeSyncMessage(data);
      for (const handler of this.handlers) {
        handler(msg);
      }
    });

    this.channel.subscribe();
  }

  send(message: SyncMessage): void {
    void this.channel.send({
      type: 'broadcast',
      event: 'crdt',
      payload: serializeSyncMessage(message),
    });
  }

  onMessage(handler: (message: SyncMessage) => void): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  close(): void {
    void this.client.removeChannel(this.channel);
    this.handlers.clear();
  }
}

const PEER_COLORS = [
  '#1d4ed8',
  '#047857',
  '#c2410c',
  '#0f766e',
  '#b45309',
  '#be123c',
] as const;

export function createLocalPeerIdentity(): PeerAwarenessState['user'] {
  const rand = Math.floor(Math.random() * 10000);
  const color = PEER_COLORS[rand % PEER_COLORS.length]!;
  return {
    id: `peer_${Date.now().toString(36)}_${rand.toString(36)}`,
    name: `Engineer-${String(rand % 97).padStart(2, '0')}`,
    color,
  };
}

export interface RoomSyncOptions {
  roomId: string;
  crdt: QuarryCrdtDoc;
  user?: PeerAwarenessState['user'];
  transports?: SyncTransportAdapter[];
  enableIndexedDb?: boolean;
  onPeersChange?: (peers: PeerAwarenessState[]) => void;
  onModeChange?: (mode: SyncMode) => void;
  onIndexedDbSynced?: () => void;
}

export class RoomSyncManager {
  readonly roomId: string;
  readonly user: PeerAwarenessState['user'];
  private readonly crdt: QuarryCrdtDoc;
  private readonly gates: NetworkPartitionGate[];
  private readonly peerStates = new Map<string, PeerAwarenessState>();
  private readonly cleanups: Array<() => void> = [];
  private readonly onPeersChange?: (peers: PeerAwarenessState[]) => void;
  private readonly onModeChange?: (mode: SyncMode) => void;
  private localAwareness: PeerAwarenessState;
  private lastCursorEmitMs = 0;
  private idbProvider: { destroy: () => Promise<void> | void } | null = null;
  private idbSynced = false;
  private idbSyncPromise: Promise<boolean>;
  private resolveIdbSync: ((synced: boolean) => void) | null = null;
  private disposed = false;

  constructor(options: RoomSyncOptions) {
    this.roomId = options.roomId;
    this.crdt = options.crdt;
    this.user = options.user ?? createLocalPeerIdentity();
    this.onPeersChange = options.onPeersChange;
    this.onModeChange = options.onModeChange;

    this.localAwareness = {
      user: this.user,
      cursor: null,
      selectedTableIds: [],
      activeTableId: null,
      activePersona: 'postgres',
      updatedAt: Date.now(),
    };

    const baseTransports = options.transports ?? this.createDefaultTransports(options.roomId);
    this.gates = baseTransports.map(
      (adapter) =>
        new NetworkPartitionGate(adapter, () => {
          this.initiateSyncHandshake();
        })
    );

    const handleDocUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin === REMOTE_ORIGIN) return;
      this.broadcast({
        type: 'update',
        senderId: this.user.id,
        update,
      });
    };

    this.crdt.doc.on('update', handleDocUpdate);
    this.cleanups.push(() => {
      this.crdt.doc.off('update', handleDocUpdate);
    });

    for (const gate of this.gates) {
      const unsub = gate.onMessage((msg) => this.handleMessage(msg, gate));
      this.cleanups.push(unsub);
    }

    if (options.enableIndexedDb && typeof window !== 'undefined') {
      this.idbSyncPromise = new Promise<boolean>((resolve) => {
        this.resolveIdbSync = resolve;
      });
      void this.attachIndexedDb(options.onIndexedDbSynced);
    } else {
      this.idbSyncPromise = Promise.resolve(false);
    }

    this.initiateSyncHandshake();
    this.emitMode();
  }

  private createDefaultTransports(roomId: string): SyncTransportAdapter[] {
    const list: SyncTransportAdapter[] = [];
    if (typeof BroadcastChannel !== 'undefined') {
      list.push(new BroadcastChannelTransport(roomId));
    }
    if (typeof window !== 'undefined' && isSupabaseRealtimeAvailable()) {
      list.push(new SupabaseBroadcastTransport(roomId));
    }
    return list;
  }

  private async attachIndexedDb(onSynced?: () => void): Promise<void> {
    try {
      const mod = await import('y-indexeddb');
      if (this.disposed) return;
      const persistence = new mod.IndexeddbPersistence(
        `quarry-room-${this.roomId}`,
        this.crdt.doc
      );
      this.idbProvider = persistence;
      persistence.once('synced', () => {
        this.idbSynced = true;
        this.resolveIdbSync?.(true);
        this.resolveIdbSync = null;
        if (!this.disposed) {
          onSynced?.();
          this.initiateSyncHandshake();
        }
      });
    } catch {
      this.resolveIdbSync?.(false);
      this.resolveIdbSync = null;
      // IndexedDB can be restricted in certain private-browsing sandboxes.
    }
  }

  async waitForIndexedDbSync(timeoutMs = 600): Promise<boolean> {
    if (this.idbSynced) return true;
    return Promise.race([
      this.idbSyncPromise,
      new Promise<boolean>((resolve) => {
        setTimeout(() => resolve(false), timeoutMs);
      }),
    ]);
  }

  private broadcast(msg: SyncMessage): void {
    for (const gate of this.gates) {
      gate.send(msg);
    }
  }

  private handleMessage(msg: SyncMessage, sourceGate: NetworkPartitionGate): void {
    if (msg.senderId === this.user.id) return;

    switch (msg.type) {
      case 'sync-step-1': {
        const diff = this.crdt.encodeStateAsUpdate(msg.stateVector);
        sourceGate.send({
          type: 'sync-step-2',
          senderId: this.user.id,
          targetId: msg.senderId,
          update: diff,
        });
        if (msg.requestReverse) {
          sourceGate.send({
            type: 'sync-step-1',
            senderId: this.user.id,
            stateVector: this.crdt.encodeStateVector(),
            requestReverse: false,
          });
        }
        sourceGate.send({
          type: 'awareness',
          senderId: this.user.id,
          state: this.localAwareness,
        });
        break;
      }
      case 'sync-step-2': {
        if (msg.targetId && msg.targetId !== this.user.id) return;
        this.crdt.applyRemoteUpdate(msg.update);
        break;
      }
      case 'update': {
        this.crdt.applyRemoteUpdate(msg.update);
        break;
      }
      case 'awareness': {
        this.peerStates.set(msg.senderId, msg.state);
        this.onPeersChange?.(this.getPeers());
        break;
      }
      case 'awareness-leave': {
        if (this.peerStates.delete(msg.senderId)) {
          this.onPeersChange?.(this.getPeers());
        }
        break;
      }
      case 'awareness-query': {
        sourceGate.send({
          type: 'awareness',
          senderId: this.user.id,
          state: this.localAwareness,
        });
        break;
      }
    }
  }

  initiateSyncHandshake(): void {
    const stateVector = this.crdt.encodeStateVector();
    this.broadcast({
      type: 'sync-step-1',
      senderId: this.user.id,
      stateVector,
      requestReverse: true,
    });
    this.broadcast({
      type: 'awareness-query',
      senderId: this.user.id,
    });
    this.broadcast({
      type: 'awareness',
      senderId: this.user.id,
      state: this.localAwareness,
    });
  }

  isPartitioned(): boolean {
    return this.gates.length > 0 && this.gates.every((g) => g.isPartitioned());
  }

  setPartitioned(next: boolean): void {
    for (const gate of this.gates) {
      gate.setPartitioned(next);
    }
    this.emitMode();
    if (next) {
      this.peerStates.clear();
      this.onPeersChange?.([]);
    }
  }

  getSyncMode(): SyncMode {
    if (this.isPartitioned()) return 'offline';
    if (this.gates.some((g) => g.kind === 'supabase')) return 'supabase';
    return 'local';
  }

  private emitMode(): void {
    this.onModeChange?.(this.getSyncMode());
  }

  updateAwareness(
    patch: Partial<
      Pick<
        PeerAwarenessState,
        'cursor' | 'selectedTableIds' | 'activeTableId' | 'activePersona'
      >
    >,
    throttleCursor = false
  ): void {
    this.localAwareness = {
      ...this.localAwareness,
      ...patch,
      updatedAt: Date.now(),
    };

    if (throttleCursor) {
      const now = Date.now();
      if (now - this.lastCursorEmitMs < 33) return;
      this.lastCursorEmitMs = now;
    }

    this.broadcast({
      type: 'awareness',
      senderId: this.user.id,
      state: this.localAwareness,
    });
  }

  getPeers(): PeerAwarenessState[] {
    return Array.from(this.peerStates.values());
  }

  dispose(): void {
    this.disposed = true;
    this.broadcast({
      type: 'awareness-leave',
      senderId: this.user.id,
    });
    for (const cleanup of this.cleanups) cleanup();
    for (const gate of this.gates) gate.close();
    if (this.idbProvider) {
      void this.idbProvider.destroy();
    }
    this.peerStates.clear();
  }
}
