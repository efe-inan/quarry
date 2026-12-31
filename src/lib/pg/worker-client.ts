import type {
  BootProgressMessage,
  ExplainResultPayload,
  IntrospectedSchema,
  PresetId,
  QueryResultPayload,
  RlsInspectPayload,
  RlsPersonaId,
  RlsSummaryEntry,
  WorkerPayload,
  WorkerRequest,
  WorkerResponse,
} from './types';

export class PgRpcError extends Error {
  readonly code: string;
  readonly detail?: string;
  readonly position?: string;

  constructor(code: string, message: string, detail?: string, position?: string) {
    super(message);
    this.name = 'PgRpcError';
    this.code = code;
    this.detail = detail;
    this.position = position;
  }
}

interface PendingCall {
  resolve: (value: WorkerPayload) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
}

type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;

export class PgWorkerClient {
  private worker: Worker | null = null;
  private pending = new Map<string, PendingCall>();
  private progressListeners = new Set<(event: BootProgressMessage) => void>();
  private recoveryListeners = new Set<(info: { presetId: PresetId }) => void>();
  private seq = 0;
  private lastPreset: PresetId = 'saas_billing';

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;

    const worker = new Worker(new URL('../../workers/pg.worker.ts', import.meta.url), {
      type: 'module',
    });

    worker.addEventListener('message', (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      if (msg.type === 'BOOT_PROGRESS') {
        for (const listener of this.progressListeners) {
          listener(msg);
        }
        return;
      }

      const call = this.pending.get(msg.id);
      if (!call) return;
      this.pending.delete(msg.id);
      if (call.timer) clearTimeout(call.timer);

      if (msg.type === 'ERROR') {
        call.reject(new PgRpcError(msg.code, msg.message, msg.detail, msg.position));
      } else {
        call.resolve(msg.payload);
      }
    });

    worker.addEventListener('error', (event) => {
      const error = new PgRpcError('WORKER_CRASH', event.message || 'Web Worker crashed');
      this.rejectAll(error);
      this.worker = null;
    });

    this.worker = worker;
    return worker;
  }

  private rejectAll(error: Error): void {
    for (const call of this.pending.values()) {
      if (call.timer) clearTimeout(call.timer);
      call.reject(error);
    }
    this.pending.clear();
  }

  private restartAfterWatchdog(timedOutId: string): void {
    const timedOut = this.pending.get(timedOutId);
    if (timedOut) {
      this.pending.delete(timedOutId);
      timedOut.reject(
        new PgRpcError(
          'WATCHDOG_TIMEOUT',
          'PostgreSQL worker exceeded timeout and was restarted cleanly.'
        )
      );
    }

    this.rejectAll(new PgRpcError('WORKER_RESTARTED', 'Worker restarted after timeout.'));
    this.worker?.terminate();
    this.worker = null;
    const presetToRestore = this.lastPreset;
    void this.boot(presetToRestore)
      .then(() => {
        for (const listener of this.recoveryListeners) {
          listener({ presetId: presetToRestore });
        }
      })
      .catch(() => {});
  }

  private send<T extends WorkerPayload>(
    request: DistributiveOmit<WorkerRequest, 'id'>,
    watchdogMs?: number
  ): Promise<T> {
    const worker = this.ensureWorker();
    const id = `pg_${Date.now()}_${++this.seq}`;

    return new Promise<T>((resolve, reject) => {
      const timer =
        watchdogMs && watchdogMs > 0
          ? setTimeout(() => this.restartAfterWatchdog(id), watchdogMs)
          : null;

      this.pending.set(id, {
        resolve: (payload) => resolve(payload as T),
        reject,
        timer,
      });

      worker.postMessage({ ...request, id } as WorkerRequest);
    });
  }

  onBootProgress(listener: (event: BootProgressMessage) => void): () => void {
    this.progressListeners.add(listener);
    return () => {
      this.progressListeners.delete(listener);
    };
  }

  onWatchdogRecovery(listener: (info: { presetId: PresetId }) => void): () => void {
    this.recoveryListeners.add(listener);
    return () => {
      this.recoveryListeners.delete(listener);
    };
  }

  async boot(presetId: PresetId): Promise<IntrospectedSchema> {
    this.lastPreset = presetId;
    const res = await this.send<Extract<WorkerPayload, { kind: 'BOOT_OK' }>>({
      type: 'BOOT',
      presetId,
    });
    return res.stats;
  }

  async reset(presetId: PresetId): Promise<IntrospectedSchema> {
    this.lastPreset = presetId;
    const res = await this.send<Extract<WorkerPayload, { kind: 'BOOT_OK' }>>({
      type: 'RESET',
      presetId,
    });
    return res.stats;
  }

  async query(input: {
    sql: string;
    params?: unknown[];
    maxRows?: number;
    timeoutMs?: number;
    role?: RlsPersonaId;
  }): Promise<QueryResultPayload> {
    const timeoutMs = input.timeoutMs ?? 5000;
    const res = await this.send<Extract<WorkerPayload, { kind: 'QUERY_OK' }>>(
      {
        type: 'QUERY',
        sql: input.sql,
        params: input.params,
        maxRows: input.maxRows,
        timeoutMs,
        role: input.role,
      },
      timeoutMs + 1500
    );
    return res.data;
  }

  async explain(input: {
    sql: string;
    timeoutMs?: number;
    role?: RlsPersonaId;
  }): Promise<ExplainResultPayload> {
    const timeoutMs = input.timeoutMs ?? 5000;
    const res = await this.send<Extract<WorkerPayload, { kind: 'EXPLAIN_OK' }>>(
      {
        type: 'EXPLAIN',
        sql: input.sql,
        timeoutMs,
        role: input.role,
      },
      timeoutMs + 1500
    );
    return res.data;
  }

  async applyDdl(
    statements: string[],
    runAnalyze = true
  ): Promise<{ appliedCount: number; stats: IntrospectedSchema }> {
    const res = await this.send<Extract<WorkerPayload, { kind: 'DDL_OK' }>>({
      type: 'APPLY_DDL',
      statements,
      runAnalyze,
    });
    return { appliedCount: res.appliedCount, stats: res.stats };
  }

  async importDdl(sql: string): Promise<IntrospectedSchema> {
    const res = await this.send<Extract<WorkerPayload, { kind: 'BOOT_OK' }>>({
      type: 'IMPORT_DDL',
      sql,
    });
    return res.stats;
  }

  async introspect(): Promise<IntrospectedSchema> {
    const res = await this.send<Extract<WorkerPayload, { kind: 'INTROSPECT_OK' }>>({
      type: 'INTROSPECT',
    });
    return res.stats;
  }

  async inspectRls(
    table: string,
    persona: RlsPersonaId,
    sampleLimit = 25
  ): Promise<RlsInspectPayload> {
    const res = await this.send<Extract<WorkerPayload, { kind: 'RLS_INSPECT_OK' }>>({
      type: 'INSPECT_RLS',
      table,
      persona,
      sampleLimit,
    });
    return res.data;
  }

  async inspectRlsSummary(persona: RlsPersonaId): Promise<RlsSummaryEntry[]> {
    const res = await this.send<Extract<WorkerPayload, { kind: 'RLS_SUMMARY_OK' }>>({
      type: 'INSPECT_RLS_SUMMARY',
      persona,
    });
    return res.data;
  }

  async cancel(targetId: string): Promise<boolean> {
    const res = await this.send<Extract<WorkerPayload, { kind: 'CANCEL_OK' }>>({
      type: 'CANCEL',
      targetId,
    });
    return res.cancelled;
  }

  dispose(): void {
    this.rejectAll(new PgRpcError('CLIENT_DISPOSED', 'PG worker client disposed.'));
    this.worker?.terminate();
    this.worker = null;
    this.progressListeners.clear();
    this.recoveryListeners.clear();
  }
}
