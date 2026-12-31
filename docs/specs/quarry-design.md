# Quarry — Architecture & Engineering Design Spec

> **Status:** Draft (Phase 0 — Awaiting Approval)  
> **Owner:** `efeinan.dev` (`#02` Flagship Portfolio Project, complementing **Rota**)  
> **Last Updated:** 2027-01-01

---

## 1. Executive Summary

**Quarry** is a browser-native PostgreSQL (WebAssembly) workbench combining local-first CRDT multiplayer editing, a custom 60fps infinite spatial schema canvas, live `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` diagnostics, and real PostgreSQL Row-Level Security (RLS) persona simulation.

While **Rota** proves server-side multi-tenant SaaS architecture (PostgreSQL 17 RLS, Shadow DOM SDK, HMAC webhooks), **Quarry** proves the complementary client-distributed stack: **in-browser WASM database execution, conflict-free collaborative state, zero-re-render spatial rendering, and live query-plan/security diagnostics** — with zero signup, zero API keys, and zero mandatory backend infrastructure.

### Core Invariant: Zero Mocks / Zero Fakes
Every query result, row count, execution plan tree, buffer hit/read counter, B-Tree index speedup factor, and RLS row-visibility filter must execute live inside real PostgreSQL (`@electric-sql/pglite`) running in a dedicated Web Worker. No SQL parser, query planner, or RLS evaluator is ever simulated in JavaScript.

### Verified Local Environment & Target Runtime Matrix

| Layer | Version / Status | Verification |
| --- | --- | --- |
| Node.js | `v24.16.0` | Verified locally (`node -v`) |
| npm | `11.13.0` | Verified locally (`npm -v`) |
| Git / GitHub CLI | `2.55.0.windows.5` / `gh 2.92.0` | Verified locally |
| Workspace state | Empty directory (no `package.json`, no `.git`) | Verified locally |
| `next` | `16.5.3` | Verified via `npm view` |
| `react` / `react-dom` | `19.3.1` | Verified via `npm view` |
| `tailwindcss` | `4.3.5` | Verified via `npm view` |
| `@electric-sql/pglite` | `0.6.4` | Verified via `npm view` |
| `yjs` | `13.6.33` | Verified via `npm view` |
| `y-indexeddb` | `9.0.12` | Verified via `npm view` |
| `@supabase/supabase-js` | `2.121.0` | Verified via `npm view` |
| `vitest` | `5.1.2` | Verified via `npm view` |
| `@playwright/test` | `1.66.1` | Verified via `npm view` |

> **Next.js 16 Conventions Gate (Phase 1 First Step):** Because `node_modules` does not exist yet in Phase 0, the very first action after installing dependencies in Phase 1 is reading `node_modules/next/dist/docs/` to confirm exact Next.js 16.5 conventions (`proxy.ts` replacing `middleware.ts`, async `cookies()` / `headers()` / `params` / `searchParams`, explicit `'use cache'` / `cacheComponents`, and Turbopack worker handling) before writing routes.

---

## 2. System Architecture

```mermaid
flowchart TD
    subgraph Landing["Route: / (Static Server Component)"]
        L1["Landing Showcase (0 KB WASM, 0 KB Yjs, 0 KB Canvas)"]
    end

    subgraph Studio["Route: /studio (Main UI Thread)"]
        Canvas["Custom 60fps Spatial Canvas (Ref CSS Transform + SVG FK)"]
        Editor["SQL Editor + EXPLAIN Tree / Flamegraph + Benchmark Diff"]
        RLS["RLS Persona Toolbar + Visible vs Blocked Inspector"]
        Workflows["DDL Importer + Migration Differ + Drizzle / Prisma / Mermaid"]
        Reconciler["Schema Reconciler (Debounced 150ms Delta DDL)"]
        YDoc["Yjs Y.Doc (Flat UUID Maps) + Y.UndoManager (Local Origin)"]
        IDB["y-indexeddb Local Persistence"]
        Mux["Sync Multiplexer + NetworkPartitionGate"]
    end

    subgraph Transports["Zero-Cost Multiplayer Transports"]
        BC["BroadcastChannel (Same-Origin Split Peer Tab)"]
        SB["Supabase Realtime Broadcast (Optional ?room=<id>)"]
    end

    subgraph Worker["Dedicated Web Worker (src/workers/pg.worker.ts)"]
        RPC["Serialized Request Queue + Guardrails"]
        PG["Real PostgreSQL (@electric-sql/pglite)"]
        Assets["/pglite/pglite.wasm (compileStreaming) + /pglite/pglite.data"]
    end

    L1 -->|"1-Click Enter"| Studio
    Canvas <-->|"Mutate / Observe"| YDoc
    Editor <-->|"Save Queries / Apply Index"| YDoc
    Workflows <-->|"Import / Snapshot"| YDoc
    YDoc <--> IDB
    YDoc <--> Mux
    Mux <--> BC
    Mux <--> SB
    YDoc -->|"Structural Delta"| Reconciler
    Reconciler -->|"APPLY_DDL"| RPC
    Editor -->|"QUERY / EXPLAIN"| RPC
    RLS -->|"INSPECT_RLS / SUMMARY"| RPC
    Canvas -->|"Row Counts / RLS Badges"| RPC
    Assets --> PG
    RPC <--> PG
```

### Static PGlite Asset Strategy
Next.js bundlers (Turbopack/Webpack) can break on `import.meta.url` asset resolution for PGlite internals inside Web Workers. To keep builds deterministic:
1. A script `scripts/copy-pglite-assets.mjs` (wired to `postinstall` and `prebuild`) copies `pglite.wasm` and `pglite.data` from `node_modules/@electric-sql/pglite/dist/` into `public/pglite/`.
2. `src/workers/pg.worker.ts` loads them explicitly via `WebAssembly.compileStreaming(fetch('/pglite/pglite.wasm'))` and `fetch('/pglite/pglite.data').then((r) => r.blob())`, passing `wasmModule` and `fsBundle` to `PGlite.create(...)`.
3. `public/pglite/` is only ever fetched by `/studio`'s lazy worker — `/` never downloads a single byte of WASM or database data.

---

## 3. Web Worker RPC Contract (`src/lib/pg/rpc.ts`)

```ts
export type BootStage =
  | 'wasm_init'
  | 'schema_mount'
  | 'seed_rows'
  | 'analyze_stats'
  | 'ready';

export type PresetId = 'saas_billing' | 'ecommerce_orders' | 'blank';

export type RlsPersonaId =
  | 'postgres'
  | 'anon'
  | 'tenant_acme_member'
  | 'tenant_acme_owner'
  | 'tenant_globex_member';

export interface QueryCellLimits {
  maxRows: number; // default: 500
  maxCellBytes: number; // default: 4096
}

export type WorkerRequest =
  | { id: string; type: 'BOOT'; presetId: PresetId }
  | { id: string; type: 'RESET'; presetId: PresetId }
  | {
      id: string;
      type: 'QUERY';
      sql: string;
      params?: unknown[];
      maxRows?: number; // capped at 500
      timeoutMs?: number; // default: 5000
      role?: RlsPersonaId;
    }
  | {
      id: string;
      type: 'EXPLAIN';
      sql: string;
      timeoutMs?: number; // default: 5000
      role?: RlsPersonaId;
    }
  | {
      id: string;
      type: 'APPLY_DDL';
      statements: string[];
      runAnalyze?: boolean;
    }
  | { id: string; type: 'INTROSPECT' }
  | {
      id: string;
      type: 'INSPECT_RLS';
      table: string;
      persona: RlsPersonaId;
      sampleLimit?: number; // default: 25
    }
  | { id: string; type: 'INSPECT_RLS_SUMMARY'; persona: RlsPersonaId }
  | { id: string; type: 'CANCEL'; targetId: string };

export interface QueryResultPayload {
  columns: Array<{ name: string; dataTypeId: number }>;
  rows: Array<Record<string, unknown>>;
  rowCount: number;
  truncated: boolean;
  command: string;
  durationMs: number;
}

export interface ExplainResultPayload {
  planJson: ExplainRoot[];
  executionTimeMs: number;
  planningTimeMs: number;
  rawSql: string;
}

export interface RlsSummaryEntry {
  table: string;
  rlsEnabled: boolean;
  totalRows: number;
  visibleRows: number;
  blockedRows: number;
  policyCount: number;
}

export interface RlsInspectPayload {
  table: string;
  persona: RlsPersonaId;
  roleApplied: string;
  jwtClaims: Record<string, unknown> | null;
  totalRows: number;
  visibleRows: number;
  blockedRows: number;
  visibleSample: Array<Record<string, unknown>>;
  blockedSample: Array<Record<string, unknown>>;
  policies: Array<{
    name: string;
    command: string;
    roles: string[];
    usingExpr: string | null;
    withCheckExpr: string | null;
  }>;
  sqlPreview: string;
}

export type WorkerPayload =
  | { kind: 'BOOT_OK'; presetId: PresetId; stats: IntrospectedSchema }
  | { kind: 'QUERY_OK'; data: QueryResultPayload }
  | { kind: 'EXPLAIN_OK'; data: ExplainResultPayload }
  | { kind: 'DDL_OK'; appliedCount: number; stats: IntrospectedSchema }
  | { kind: 'INTROSPECT_OK'; stats: IntrospectedSchema }
  | { kind: 'RLS_INSPECT_OK'; data: RlsInspectPayload }
  | { kind: 'RLS_SUMMARY_OK'; data: RlsSummaryEntry[] }
  | { kind: 'CANCEL_OK'; cancelled: boolean };

export type WorkerResponse =
  | {
      id: string;
      type: 'RESULT';
      payload: WorkerPayload;
      durationMs: number;
    }
  | {
      id: string;
      type: 'ERROR';
      code: string;
      message: string;
      detail?: string;
      position?: string;
    }
  | {
      type: 'BOOT_PROGRESS';
      stage: BootStage;
      percent: number;
      detail?: string;
    };
```

### Runtime Guardrails
1. **Per-Query Timeout:** Every user `QUERY` and `EXPLAIN` runs inside a transaction with `SET LOCAL statement_timeout = '5000ms'`.
2. **Structured-Clone & OOM Protection:** Returned rows are capped at `maxRows = 500` with `truncated: boolean`, and individual string/JSON cells exceeding `4096` bytes are safely truncated for preview. Accidental Cartesian joins cannot freeze the UI thread.
3. **Serialized Execution Queue:** Single PGlite connection processes one request at a time in FIFO order; `CANCEL` removes queued requests immediately and triggers Postgres cancellation/watchdog recovery for in-flight calls.
4. **Main-Thread Watchdog:** If a request exceeds `timeoutMs + 1500ms` (e.g., tight WASM execution ignoring statement timeout), the RPC client calls `worker.terminate()`, spawns a fresh worker, re-boots the current preset/DDL snapshot, and surfaces a recoverable error banner.
5. **Planner Statistics Hygiene:** `ANALYZE;` executes automatically after bulk preset seeding (`analyze_stats` boot stage) and after every `CREATE INDEX` applied via `APPLY_DDL` so `pg_statistic` stays current and the planner immediately switches from `Seq Scan` to `Index Scan`.

### Seeded Presets (Deterministic PRNG, Instant Switch & Reset)

| Preset ID | Tables & Row Counts | Total Rows | Purpose |
| --- | --- | --- | --- |
| `saas_billing` *(default)* | `tenants` (25), `users` (250), `subscriptions` (250), `invoices` (2,500), `usage_events` (10,000) | **13,025** | Intentionally unindexed hot queries on `usage_events(tenant_id, event_type, created_at)` and `invoices(tenant_id, status, due_date)` + real tenant-isolation RLS policies |
| `ecommerce_orders` | `customers` (500), `products` (200), `orders` (4,000), `order_items` (10,000), `inventory_logs` (2,000) | **16,700** | Multi-table joins, aggregations, and composite index tuning |
| `blank` | Empty `public` schema | **0** | Greenfield visual design or pasting existing SQL DDL |

---

## 4. Yjs CRDT `Y.Doc` Schema & Multiplayer Transport (`src/lib/crdt/`)

### Flat UUID-Keyed Entity Maps
All collaborative entities live in flat `Y.Map` collections keyed by stable UUIDs (never deeply nested arrays). Concurrent edits to different columns, card positions, or RLS policies merge deterministically with zero lost updates.

| Root Key | Yjs Type | Fields |
| --- | --- | --- |
| `meta` | `Y.Map` | `schemaVersion: number`, `presetId: PresetId`, `name: string`, `updatedAt: number` |
| `tables` | `Y.Map<Y.Map>` | `id`, `name`, `schema`, `x`, `y`, `rlsEnabled`, `forceRls`, `comment` |
| `columns` | `Y.Map<Y.Map>` | `id`, `tableId`, `name`, `type`, `nullable`, `defaultExpr`, `isPrimaryKey`, `isUnique`, `ordinal` |
| `relations` | `Y.Map<Y.Map>` | `id`, `name`, `sourceTableId`, `sourceColumnId`, `targetTableId`, `targetColumnId`, `cardinality` (`'1:N' \| '1:1'`), `onDelete`, `onUpdate` |
| `indexes` | `Y.Map<Y.Map>` | `id`, `tableId`, `name`, `columns: string[]`, `unique`, `method` (`'btree' \| 'hash' \| 'gin' \| 'gist'`) |
| `policies` | `Y.Map<Y.Map>` | `id`, `tableId`, `name`, `command` (`'SELECT' \| 'INSERT' \| 'UPDATE' \| 'DELETE' \| 'ALL'`), `roles: string[]`, `usingExpr`, `withCheckExpr`, `enabled` |
| `notes` | `Y.Map<Y.Map>` | `id`, `x`, `y`, `text`, `authorName`, `colorToken` |
| `savedQueries` | `Y.Map<Y.Map>` | `id`, `title`, `sql`, `ordinal` |
| `snapshots` | `Y.Array<SerializedSnapshot>` | Immutable schema snapshots (`v1`, `v2`, ...) used by Migration Differ |

### Yjs Awareness State
```ts
export interface PeerAwarenessState {
  user: { id: string; name: string; color: string };
  cursor: { x: number; y: number } | null; // world coordinates
  selectedTableIds: string[];
  activeTableId: string | null;
  activePersona: RlsPersonaId;
}
```
- Outbound pointer updates are throttled to `30 Hz` (`~33ms`).
- Inbound peer cursors are interpolated directly onto DOM cursor elements via `transform: translate3d(x, y, 0)` without triggering React re-renders.

### Persistence & Dual Transport Multiplexer
1. **Local Persistence:** `y-indexeddb` bound to `quarry-room-${roomId}` so reloads and offline edits persist immediately.
2. **Same-Origin Zero-Config Transport (Always On):** `BroadcastChannel('quarry-sync-${roomId}')` carries binary Yjs protocol messages (`sync-step-1` state vector, `sync-step-2` diff update, incremental `update`, and `awareness`). Powers the 1-click **"Open Split Peer Tab"** button (`/studio?room=<id>&peer=1`).
3. **Optional Cross-Device Transport:** **Supabase Realtime Broadcast** on channel `quarry:${roomId}` activates only when `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are configured. It relays base64-encoded Yjs frames with zero database reads/writes and falls back silently to `BroadcastChannel` when env vars are absent.

### Offline Partition Simulator (`NetworkPartitionGate`)
A toolbar toggle wraps the transport multiplexer. When enabled:
- Outbound binary updates and awareness frames are dropped before reaching `BroadcastChannel` / Supabase.
- Inbound frames from peers are dropped.
- Local mutations continue committing to `Y.Doc` and `y-indexeddb`.
- Disabling the toggle immediately sends a `sync-step-1` state vector handshake, triggering peer `sync-step-2` diffs so both tabs converge deterministically with zero manual conflict resolution.

### Per-User `Y.UndoManager`
- Tracks `[tables, columns, relations, indexes, policies, notes]`.
- Configured with `trackedOrigins: new Set([LOCAL_ORIGIN])`.
- Remote peer updates apply with `REMOTE_ORIGIN`, ensuring `Cmd/Ctrl+Z` and `Cmd/Ctrl+Shift+Z` undo/redo strictly the local user's edits without reverting a peer's concurrent work.

### CRDT → PGlite Schema Reconciler
- Observes structural maps (`tables`, `columns`, `relations`, `indexes`, `policies`). Ignores pure layout updates (`x`, `y`, `notes`, `cursor`).
- Debounces `150ms`, computes the minimal DDL delta from the last successfully applied schema snapshot, and dispatches `APPLY_DDL` to the Web Worker.
- Transient invalid edits (e.g., typing an incomplete policy expression) emit a non-blocking diagnostic toast/indicator without rolling back or corrupting `Y.Doc`.

---

## 5. Custom 60fps Infinite Spatial Canvas (`src/components/canvas/`)

### Zero-Re-Render Viewport Engine
- Mutable `cameraRef = { x, y, zoom }` clamped to `zoom ∈ [0.2, 2.0]`.
- Pan, cursor-centered wheel/pinch zoom, and card drags update a single world layer (`transform: translate3d(x, y, 0) scale(z)`) and synchronized dot-grid CSS custom properties (`--grid-x`, `--grid-y`, `--grid-size`) inside `requestAnimationFrame`.
- **Target: 0 React re-renders per pan/zoom/drag frame.** React state updates only when:
  - Crossing a discrete Level-of-Detail (LOD) threshold:
    - `full` (`zoom >= 0.65`): full column rows, types, badges, row counts, RLS pills.
    - `compact` (`0.35 <= zoom < 0.65`): table header, key columns, RLS badge, row count.
    - `macro` (`zoom < 0.35`): simplified architectural block with table name and cost/RLS accent bar.
  - Structural schema changes or selection commits occur.

### Spatial Interactions & Visual Craft
- **Navigation:** Cursor-centered wheel/trackpad zoom, `Space + Drag` / middle-click pan, `+`/`-`/`0` zoom controls, arrow-key nudge for selected tables.
- **Selection & Guides:** Rubber-band marquee multi-select, multi-card dragging, 8px smart alignment snap guides (left/center/right/top/middle/bottom edges).
- **Table Cards:** Header (schema-qualified name, `tabular-nums` row count, `RLS ON` + `visible / total` indicator, optional `EXPLAIN` cost heat bar), columns list with `PK` / `FK` / `UQ` / `IDX` micro-badges.
- **FK Connectors:** SVG overlay anchored precisely to source/target column rows; smooth cubic bezier or orthogonal routing; `1:N` / `1:1` crow's-foot cardinality markers; hovering a column or connector dims unrelated edges and highlights the connected pair.
- **Auto-Layout:** Deterministic topological layered layout using Kahn's algorithm + barycenter crossing minimization, snapped to a `24px` drafting grid.
- **Minimap & Responsive Fallback:** Interactive viewport minimap in desktop corner; on narrow mobile viewports (`375px`), studio transitions gracefully to a stacked inspect/query layout with zero horizontal overflow.

---

## 6. Live `EXPLAIN ANALYZE` Visualizer & Benchmark Diff (`src/lib/explain/`)

### Execution Plan Parser
Executes `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) <sql>` inside PGlite (under the active persona and `statement_timeout = '5000ms'`). Extracts per node:
- `Node Type`, `Relation Name`, `Alias`, `Index Name`, `Filter`, `Index Cond`, `Sort Method`, `Sort Key`
- `Plan Rows`, `Actual Rows`, `Actual Startup Time`, `Actual Total Time`, `Actual Loops`
- `Shared Hit Blocks`, `Shared Read Blocks`, `Temp Read Blocks`, `Temp Written Blocks`

Derived metrics per node:
- `inclusiveTime = actualTotalTime * actualLoops`
- `selfTime = max(0, inclusiveTime - sum(child.inclusiveTime))`
- `costShare = totalExecutionTime > 0 ? selfTime / totalExecutionTime : 0`
- `estimationDriftRatio = max(actualRows / max(1, planRows), planRows / max(1, actualRows))` — warning badge triggers when `>= 10`.

### Automated Bottleneck Detector
Inspects parsed plan nodes and generates concrete, runnable SQL advice:
- **Expensive `Seq Scan` with `Filter`:** When `actualRows` or `rowsRemovedByFilter` is large relative to table size, extracts equality/range columns from `Filter` and emits `CREATE INDEX idx_<table>_<cols> ON public.<table> (<cols>);`.
- **External / Heavy `Sort`:** When `Sort Method` includes `external` or self-time dominates, suggests a matching composite B-Tree index ordered by `Sort Key`.
- **`Nested Loop` Amplification:** Flags inner scans with high `actualLoops` (`>= 100`) and suggests indexing the join foreign key column.

### Bi-Directional Heatmap Sync & Before/After Benchmark Diff
- Hovering any node in the Execution Plan Tree or Cost Flamegraph highlights the corresponding table card on the spatial canvas with its cost-share heat tier (`low` / `medium` / `high` / `critical`).
- **Benchmark Workflow:**
  1. Run unindexed hot query and click **Pin Baseline A**.
  2. Click **Apply Suggested B-Tree Index** — runs `CREATE INDEX` + `ANALYZE` inside PGlite, updates Yjs `indexes` map (syncing live to peer tabs and canvas `IDX` badges).
  3. Re-run query as **Run B** — displays side-by-side execution time, speedup factor (`A / B`), shared buffer delta, and scan transition (e.g., `Seq Scan` → `Index Scan`).

---

## 7. Real PostgreSQL RLS Transaction Mechanics (`src/lib/pg/rls.ts`)

### Solving the Superuser Trap
PGlite initializes its default session as superuser `postgres`, which unconditionally bypasses PostgreSQL Row-Level Security. Preset bootstrap explicitly:
1. Creates non-superuser roles `anon` and `authenticated` (`NOLOGIN`).
2. Grants schema and table privileges (`GRANT USAGE ON SCHEMA public TO anon, authenticated; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon, authenticated; ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ...`).
3. Enables RLS (`ALTER TABLE ... ENABLE ROW LEVEL SECURITY`) on tenant-scoped tables.
4. Creates real policies evaluating `current_setting('request.jwt.claims', true)::jsonb` (e.g., `tenant_id::text = (current_setting('request.jwt.claims', true)::jsonb ->> 'tenant_id')`).

### Simulated Personas

| Persona ID | PostgreSQL Role | JWT Claims (`request.jwt.claims`) |
| --- | --- | --- |
| `postgres` | `postgres` (bypass) | `null` |
| `anon` | `anon` | `null` |
| `tenant_acme_member` | `authenticated` | `{"sub":"user_acme_01","tenant_id":"<acme-uuid>","role":"member"}` |
| `tenant_acme_owner` | `authenticated` | `{"sub":"owner_acme_01","tenant_id":"<acme-uuid>","role":"owner"}` |
| `tenant_globex_member` | `authenticated` | `{"sub":"user_globex_01","tenant_id":"<globex-uuid>","role":"member"}` |

### Rolled-Back Inspection Transaction
All table identifiers are validated against live `pg_class` introspection (`schemaname = 'public'`) and double-quoted before SQL interpolation.

```sql
BEGIN;
SET LOCAL statement_timeout = '5000ms';
SELECT set_config('request.jwt.claims', $1, true);
SET LOCAL ROLE authenticated; -- or anon; skipped for postgres bypass
SELECT count(*)::int AS visible_count FROM "public"."invoices";
SELECT * FROM "public"."invoices" LIMIT 25;
ROLLBACK;
```

Comparing the superuser row set against the persona-scoped row set inside the worker yields exact `totalRows`, `visibleRows`, `blockedRows`, `visibleSample`, and `blockedSample` for both canvas badges (`RLS ON · 4 / 12`) and the side-by-side inspector.

---

## 8. Developer Workflows: DDL Import, Migration Diff & Codegen (`src/lib/schema/`)

- **SQL DDL Parser (`ddl-parser.ts`):** Deterministic tokenizer + recursive-descent subset parser supporting `CREATE TABLE`, column constraints (`PRIMARY KEY`, `UNIQUE`, `NOT NULL`, `DEFAULT`, inline `REFERENCES`), `ALTER TABLE ... ADD CONSTRAINT ... FOREIGN KEY`, `CREATE [UNIQUE] INDEX`, `ALTER TABLE ... ENABLE ROW LEVEL SECURITY`, and `CREATE POLICY`. Round-trip verified against our DDL emitter.
- **Snapshot Migration Differ (`diff.ts`):** Compares any immutable snapshot `v1` against current schema `v2` and emits ordered migration SQL (`CREATE TABLE`, `ALTER TABLE ... ADD/ALTER/DROP COLUMN`, `ADD/DROP CONSTRAINT`, `CREATE/DROP INDEX`, `ENABLE/DISABLE RLS`, `CREATE/DROP POLICY`). Explicitly flags destructive operations (`DROP TABLE`, `DROP COLUMN`, narrowing type casts) with severity tags.
- **1-Click Codegen Exporters (`codegen/`):**
  - PostgreSQL DDL (`schema.sql`)
  - Drizzle ORM (`pgTable`, `uuid`, `text`, `integer`, `timestamp`, `index`, `uniqueIndex`)
  - Prisma (`schema.prisma` models, `@id`, `@unique`, `@relation`, `@@index`)
  - Mermaid `erDiagram`
  - Portable JSON snapshot (for backup/share)

---

## 9. Design System, Dual Theme & Bilingual Parity (TR / EN)

### Aesthetic Direction: Precision Drafting & Geological Workbench
Inspired by Linear, Raycast, and Swiss architectural/geological survey plates:
- **Light Theme (*Limestone Vellum*):** Warm stone-paper base, micro-dot grid, crisp hairline `1px` borders, deep charcoal ink, calibrated cobalt / terracotta / emerald semantic accents.
- **Dark Theme (*Obsidian Slate*):** Warm carbon/graphite layered surfaces, hairline `1px` borders, balanced syntax highlighting and plan-cost heat scales.
- **Typography:** `Plus Jakarta Sans` (or `IBM Plex Sans`) for UI + `JetBrains Mono` with `tabular-nums` for latencies, buffer counts, row totals, and SQL (loaded via `next/font`).
- **Strictly Forbidden:** Purple/indigo neon gradients, glowing backdrop blobs, emoji clutter in UI chrome/buttons, fake paywalls/upgrade prompts, cookie-cutter SaaS cards.

### FOUC-Free Theme & Locale Persistence
- `NEXT_THEME` (`light` | `dark`) and `NEXT_LOCALE` (`tr` | `en`) cookies are read via `await cookies()` in `src/app/layout.tsx` (Server Component) so `<html lang={locale} data-theme={theme}>` renders accurately on the very first byte with zero flash.
- Switching locale or theme updates the cookie and refreshes React context without dropping the active `?room=<id>` parameter or database session.
- **Compile-Time + Test Parity:** `src/i18n/en.ts` defines the canonical `Messages` type; `src/i18n/tr.ts` enforces `satisfies Messages`. A Vitest suite asserts exact recursive key parity and non-empty string values.

### Accessibility & Onboarding
- WCAG 2.2 AA contrast targets across both themes.
- Full `prefers-reduced-motion` support.
- `Cmd/Ctrl+K` Command Palette & `?` Keyboard Shortcut cheat sheet.
- Dismissible 4-step floating **60-Second Guided Checklist** on first `/studio` visit:
  1. Run slow unindexed query
  2. Apply suggested B-Tree index & inspect speedup
  3. Switch RLS persona & observe live row filtering
  4. Open Split Peer Tab & test live CRDT sync

---

## 10. Security & Performance Budgets

### Route-Scoped HTTP Security Headers (`next.config.ts`)
Applied via `next.config.ts` `headers()` rather than global middleware so `/` stays 100% static/prerendered:
- **Global (`/(.*)`):**
  - `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`
  - `X-Frame-Options: DENY`
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `poweredByHeader: false`
  - Strict CSP **with no `'unsafe-eval'`**: `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data:; connect-src 'self' https://*.supabase.co wss://*.supabase.co; frame-ancestors 'none';`
- **`/studio` override:**
  - Adds **`'wasm-unsafe-eval'`** strictly in `script-src` (minimum directive required by browsers for `WebAssembly.compileStreaming` of PGlite — never `'unsafe-eval'`).
  - Adds **`worker-src 'self' blob:`** for the dedicated PGlite Web Worker.
  - Note: If Supabase env vars are unused, `connect-src` still remains restricted to `'self'` (Supabase domains are appended only when configured).

### Performance Budgets

| Route / Metric | Budget |
| --- | --- |
| `/` PGlite WASM downloaded | `0 KB` |
| `/` Yjs & Canvas JS downloaded | `0 KB` |
| `/` First Load JS (gzip) | `< 120 KB` |
| `/` Lighthouse targets | `100 / 100 / 100 / 100` (measured on `next start`, never fabricated) |
| `/studio` pan/zoom/drag React re-renders | `0` per frame |
| `/studio` warm worker boot (cached WASM) | `< 2.5 s` target |

---

## 11. Explicit Non-Goals

- No user accounts, passwords, or authentication flows.
- No server-side database storage or paid infrastructure (no managed Postgres, no Redis, no paid SMTP).
- No remote arbitrary PostgreSQL connection proxy (all SQL runs locally in WASM).
- No full PL/pgSQL AST parser (only schema DDL subset is parsed for visual sync; arbitrary SQL still executes directly in PGlite).
- No fake demo fallbacks if PGlite fails — surface clear diagnostics and a 1-click Reset/Retry action.

---

## 12. Phased Delivery Roadmap & Automated Quality Gates

After the initial scaffold commit on `main`, every phase develops on a dedicated branch (`feat/...` or `fix/...`) with PR discipline.

| Phase | Branch | Deliverables | Gate |
| --- | --- | --- | --- |
| **Phase 1** | `feat/pglite-worker-core` | Read `node_modules/next/dist/docs/`, Next.js 16 scaffold, `copy-pglite-assets.mjs`, `pg.worker.ts` + typed RPC, 3 seeded presets (`13,025` / `16,700` / `0` rows), Vitest real-PGlite integration tests | `lint`, `typecheck`, `test` |
| **Phase 2** | `feat/spatial-canvas-crdt` | Custom 60fps spatial canvas, table cards, FK connectors, auto-layout, minimap, Yjs `Y.Doc` + `y-indexeddb`, `BroadcastChannel` + optional Supabase transport, offline partition simulator, `Y.UndoManager`, schema reconciler | `lint`, `typecheck`, `test` |
| **Phase 3** | `feat/explain-rls-sandbox` | SQL editor + schema autocomplete, `EXPLAIN ANALYZE` tree & flamegraph, bottleneck detector, canvas heatmap sync, Before/After benchmark diff, real PostgreSQL RLS persona simulator | `lint`, `typecheck`, `test` |
| **Phase 4** | `feat/dev-workflows-polish` | SQL DDL importer, Snapshot Migration Differ, Drizzle/Prisma/Mermaid/JSON exporters, `Cmd+K` palette, `?` shortcuts, 4-step 60s checklist, full TR/EN + Light/Dark parity | `lint`, `typecheck`, `test` |
| **Phase 5** | `feat/landing-hardening-e2e` | Zero-WASM `/` showcase, hardened security headers, Playwright E2E (incl. 2 real tabs CRDT sync + offline partition + `375px` mobile), `next build`, real Lighthouse measurement on `/`, portfolio `README.md` | Full suite + build + Lighthouse |

### Final Quality Gate Commands
1. `npm run lint` → 0 errors, 0 warnings.
2. `npm run typecheck` (`tsc --noEmit`) → 0 errors.
3. `npm test` (Vitest unit + real PGlite + Yjs CRDT + TR/EN parity).
4. `npm run test:e2e` (Playwright real Chromium: landing, studio benchmark, RLS switch, 2-tab CRDT + offline partition, exports, `375px` mobile).
5. `npm run build` + measured Lighthouse run against `next start`, recorded honestly in `README.md`.
