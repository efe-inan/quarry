/// <reference lib="webworker" />

import { PGlite } from '@electric-sql/pglite';
import { QuarryEngineError, QuarryPgEngine } from '@/lib/pg/engine';
import type {
  BootProgressMessage,
  WorkerPayload,
  WorkerRequest,
  WorkerResponse,
} from '@/lib/pg/types';

declare const self: DedicatedWorkerGlobalScope;

let enginePromise: Promise<QuarryPgEngine> | null = null;
const requestQueue: WorkerRequest[] = [];
let processing = false;

function post(message: WorkerResponse): void {
  self.postMessage(message);
}

function emitProgress(event: BootProgressMessage): void {
  post(event);
}

async function getOrInitEngine(): Promise<QuarryPgEngine> {
  if (enginePromise) return enginePromise;

  enginePromise = (async () => {
    emitProgress({
      type: 'BOOT_PROGRESS',
      stage: 'wasm_init',
      percent: 10,
      detail: 'Loading PostgreSQL WASM binary',
    });

    const [wasmModule, fsBundle] = await Promise.all([
      WebAssembly.compileStreaming(fetch('/pglite/pglite.wasm')),
      fetch('/pglite/pglite.data').then((res) => {
        if (!res.ok) {
          throw new Error(`Failed to fetch /pglite/pglite.data (${res.status})`);
        }
        return res.blob();
      }),
    ]);

    const db = await PGlite.create({
      wasmModule,
      fsBundle,
    });
    await db.waitReady;

    return new QuarryPgEngine(db);
  })();

  try {
    return await enginePromise;
  } catch (err) {
    enginePromise = null;
    throw err;
  }
}

async function executeRequest(req: WorkerRequest): Promise<WorkerPayload> {
  const engine = await getOrInitEngine();

  switch (req.type) {
    case 'BOOT': {
      const stats = await engine.boot(req.presetId, emitProgress);
      return { kind: 'BOOT_OK', presetId: req.presetId, stats };
    }
    case 'RESET': {
      const stats = await engine.reset(req.presetId, emitProgress);
      return { kind: 'BOOT_OK', presetId: req.presetId, stats };
    }
    case 'QUERY': {
      const data = await engine.query({
        sql: req.sql,
        params: req.params,
        maxRows: req.maxRows,
        timeoutMs: req.timeoutMs,
        role: req.role,
      });
      return { kind: 'QUERY_OK', data };
    }
    case 'EXPLAIN': {
      const data = await engine.explain({
        sql: req.sql,
        timeoutMs: req.timeoutMs,
        role: req.role,
      });
      return { kind: 'EXPLAIN_OK', data };
    }
    case 'APPLY_DDL': {
      const result = await engine.applyDdl({
        statements: req.statements,
        runAnalyze: req.runAnalyze,
      });
      return { kind: 'DDL_OK', ...result };
    }
    case 'IMPORT_DDL': {
      const stats = await engine.importDdl(req.sql);
      return { kind: 'BOOT_OK', presetId: 'blank', stats };
    }
    case 'INTROSPECT': {
      const stats = await engine.introspect();
      return { kind: 'INTROSPECT_OK', stats };
    }
    case 'INSPECT_RLS': {
      const data = await engine.inspectRls({
        table: req.table,
        persona: req.persona,
        sampleLimit: req.sampleLimit,
      });
      return { kind: 'RLS_INSPECT_OK', data };
    }
    case 'INSPECT_RLS_SUMMARY': {
      const data = await engine.inspectRlsSummary(req.persona);
      return { kind: 'RLS_SUMMARY_OK', data };
    }
    case 'CANCEL': {
      return { kind: 'CANCEL_OK', cancelled: false };
    }
  }
}

function serializeError(err: unknown): {
  code: string;
  message: string;
  detail?: string;
  position?: string;
} {
  if (err instanceof QuarryEngineError) {
    return {
      code: err.code,
      message: err.message,
      detail: err.detail,
      position: err.position,
    };
  }
  if (err && typeof err === 'object') {
    const pgErr = err as {
      code?: unknown;
      message?: unknown;
      detail?: unknown;
      position?: unknown;
    };
    return {
      code: typeof pgErr.code === 'string' ? pgErr.code : 'PG_ERROR',
      message:
        typeof pgErr.message === 'string' ? pgErr.message : 'Unexpected PostgreSQL error',
      detail: typeof pgErr.detail === 'string' ? pgErr.detail : undefined,
      position: typeof pgErr.position === 'string' ? pgErr.position : undefined,
    };
  }
  return {
    code: 'UNKNOWN_ERROR',
    message: String(err),
  };
}

async function drainQueue(): Promise<void> {
  if (processing) return;
  processing = true;

  try {
    while (requestQueue.length > 0) {
      const req = requestQueue.shift()!;
      const start = performance.now();
      try {
        const payload = await executeRequest(req);
        post({
          id: req.id,
          type: 'RESULT',
          payload,
          durationMs: performance.now() - start,
        });
      } catch (err) {
        const info = serializeError(err);
        post({
          id: req.id,
          type: 'ERROR',
          ...info,
        });
      }
    }
  } finally {
    processing = false;
  }
}

self.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;

  if (req.type === 'CANCEL') {
    const idx = requestQueue.findIndex((item) => item.id === req.targetId);
    if (idx !== -1) {
      const [removed] = requestQueue.splice(idx, 1);
      if (removed) {
        post({
          id: removed.id,
          type: 'ERROR',
          code: 'CANCELLED',
          message: 'Request cancelled before execution.',
        });
      }
      post({
        id: req.id,
        type: 'RESULT',
        payload: { kind: 'CANCEL_OK', cancelled: true },
        durationMs: 0,
      });
      return;
    }
    post({
      id: req.id,
      type: 'RESULT',
      payload: { kind: 'CANCEL_OK', cancelled: false },
      durationMs: 0,
    });
    return;
  }

  requestQueue.push(req);
  void drainQueue();
});
