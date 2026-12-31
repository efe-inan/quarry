# Quarry — Architecture & Engineering Design Spec (As-Built)

> **Status:** As-Built (Phases 1–5 shipped and verified; hardened via EGM audit on `fix/egm-audit-hardening`)  
> **Owner:** `efeinan.dev` (Portfolio Project #02, complementing **Rota**)  
> **Last Updated:** 2027-01-01

---

## 1. Problem Statement, Goals & Non-Goals

### Problem Statement
Developers testing PostgreSQL query plans, B-Tree indexes, and Row-Level Security (RLS) policies normally have to spin up Docker containers, provision cloud sandboxes, or rely on static diagram tools that cannot run real SQL.

### Goals
- Execute real PostgreSQL queries, `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)`, index speedups, and RLS policies entirely in the browser via `@electric-sql/pglite` in a Web Worker.
- Support local-first collaborative schema editing via Yjs CRDT (`y-indexeddb` + `BroadcastChannel`, plus optional Supabase Realtime Broadcast).
- Provide a custom drafting-style spatial canvas with column-anchored foreign-key connectors, alignment snap guides, auto-layout, and minimap.
- Ship TR/EN bilingual parity, dual themes (`Limestone Vellum` / `Obsidian Slate`), and zero-WASM download on the `/` landing showcase.

### Core Invariant: No Simulated Database Engine
Every query result, row count, execution plan tree, buffer counter, index speedup, and RLS visibility evaluation executes inside `@electric-sql/pglite`. JavaScript implements **no** query executor, query planner, or RLS evaluator. The DDL parser (`src/lib/schema/ddl-parser.ts`) only provides live pre-import canvas preview; actual schema mounting runs inside PGlite via `IMPORT_DDL`.

### Non-Goals
- No user accounts, passwords, or server-side database storage.
- No remote arbitrary PostgreSQL connection proxy.
- No paid infrastructure (Supabase Realtime Broadcast is an optional ephemeral free-tier relay with zero database reads/writes and silent fallback to local `BroadcastChannel`).
- No full PL/pgSQL AST parser or automatic reverse-sync from arbitrary SQL Editor DDL into `Y.Doc`.

### Verified Runtime Matrix (`package.json`)

| Package / Runtime | Version |
| --- | --- |
| Node.js / npm | `v24.16.0` / `11.13.0` |
| `next` | `16.5.3` |
| `react` / `react-dom` | `19.3.1` |
| `tailwindcss` | `4.3.5` |
| `@electric-sql/pglite` | `0.6.4` |
| `yjs` / `y-indexeddb` | `13.6.33` / `9.0.12` |
| `@supabase/supabase-js` | `2.121.0` |
| `lucide-react` | `1.98.0` |
| `vitest` / `@playwright/test` | `5.1.2` / `1.66.1` |

---

## 2. System Architecture

```mermaid
flowchart TD
    subgraph Origin["Static Origin Assets (public/pglite/)"]
        Assets["pglite.wasm + pglite.data (copied on postinstall/prebuild)"]
    end

    subgraph Landing["Route: / (Zero-WASM SSR with cookie locale/theme)"]
        L1["Landing Showcase (0 KB WASM, 0 KB Yjs, 0 KB Canvas)"]
    end

    subgraph Studio["Route: /studio (Main UI Thread)"]
        Canvas["Custom Spatial Canvas (src/components/canvas/)"]
        Editor["SQL Editor + EXPLAIN Panel + Benchmark Diff"]
        RLS["RLS Persona Toolbar + Sandbox Inspector"]
        Workflows["DDL Importer + Migration Differ + Codegen"]
        Reconciler["Schema Reconciler (150ms debounced DDL delta)"]
        YDoc["Yjs Y.Doc + Y.UndoManager (LOCAL_ORIGIN)"]
        IDB["y-indexeddb Local Persistence"]
        Mux["RoomSyncManager + NetworkPartitionGate"]
    end

    subgraph Transports["Zero-Cost Multiplayer Transports"]
        BC["BroadcastChannel (Split Peer Tab)"]
        SB["Supabase Realtime Broadcast (Optional room=id)"]
    end

    subgraph Worker["Dedicated Web Worker (src/workers/pg.worker.ts)"]
        RPC["FIFO Request Queue + Guardrails"]
        PG["Real PostgreSQL (@electric-sql/pglite)"]
    end

    L1 -->|"Open Live Studio"| Studio
    Canvas <-->|"Mutate / Observe"| YDoc
    Editor <-->|"Apply Index"| YDoc
    Workflows <-->|"Import / Snapshot"| YDoc
    YDoc <--> IDB
    YDoc <--> Mux
    Mux <--> BC
    Mux <--> SB
    YDoc -->|"Structural Delta"| Reconciler
    Reconciler -->|"APPLY_DDL"| RPC
    Editor -->|"QUERY / EXPLAIN"| RPC
    RLS <-->|"INSPECT_RLS / SUMMARY"| RPC
    Canvas <-->|"INTROSPECT / RLS_SUMMARY"| RPC
    Assets -.->|"compileStreaming fetch"| PG
    RPC <--> PG
```

---

## 3. Web Worker RPC Contract

Canonical TypeScript types live in `src/lib/pg/types.ts`, engine execution in `src/lib/pg/engine.ts`, persona definitions in `src/lib/pg/personas.ts`, worker handler in `src/workers/pg.worker.ts`, and main-thread RPC client in `src/lib/pg/worker-client.ts`.

| Request Type | Purpose | Guarantees & Limits |
| --- | --- | --- |
| `BOOT` / `RESET` | Drops/recreates `public`, creates non-superuser roles, mounts preset DDL, seeds rows, runs `ANALYZE` | Emits `BOOT_PROGRESS` (`wasm_init`, `schema_mount`, `seed_rows`, `analyze_stats`, `ready`) |
| `QUERY` | Executes SQL under active persona (`postgres` default) | `timeoutMs` clamped `100..15000` (default `5000`), `maxRows` capped at `500`, UTF-8 cell truncation at `4096` bytes (strings & JSON objects), real leading SQL command tag, blocks `RESET ROLE` / `SET ROLE` / `SET SESSION AUTHORIZATION` under non-bypass personas |
| `EXPLAIN` | Runs `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` inside `BEGIN; ...; ROLLBACK;` | Single-statement check rejects multi-statement inputs outside quotes/comments |
| `APPLY_DDL` | Runs structural DDL statements and optional `ANALYZE` | Atomic `BEGIN ... COMMIT` (rolls back on error) except `CONCURRENTLY` / `VACUUM` |
| `IMPORT_DDL` | Drops/recreates `public`, bootstraps roles, executes pasted DDL, grants role privileges, runs `ANALYZE` | Returns `BOOT_OK` with introspected schema |
| `INTROSPECT` | Queries `pg_class` joined to `pg_namespace` (`nspname = 'public'`) for tables, columns, FKs, indexes, policies, row counts | Single-column FK key extraction (`conkey[1]`) |
| `INSPECT_RLS` | Evaluates visible vs blocked counts & samples inside rolled-back persona transaction | Targeted single-table metadata lookup; uses `ctid::text` exclusion so PK-less tables return exact disjoint `blockedSample` rows |
| `INSPECT_RLS_SUMMARY` | Counts visible rows across all `public` tables in one rolled-back persona transaction | Feeds live canvas `visible/total` badges |
| `CANCEL` | Removes queued requests from FIFO worker queue | Does **not** preempt in-flight blocking WASM execution; running hangs are recovered by the main-thread watchdog |

### Watchdog Recovery
If a `QUERY` or `EXPLAIN` exceeds `timeoutMs + 1500 ms`, `PgWorkerClient` calls `worker.terminate()`, spawns a new worker, re-boots the active preset, invokes `onWatchdogRecovery` listeners so `StudioWorkbench` replays the current `Y.Doc` DDL delta, and displays a dismissible recovery banner.

### Seeded Presets (`src/lib/pg/presets/`)
- `saas_billing` (default): `tenants` (25), `users` (250), `subscriptions` (250), `invoices` (2,500), `usage_events` (10,000) — **13,025 rows**. Intentionally unindexed hot queries and tenant-isolation RLS policies.
- `ecommerce_orders`: `customers` (500), `products` (200), `orders` (4,000), `order_items` (10,000), `inventory_logs` (2,000) — **16,700 rows**.
- `blank`: Empty `public` schema with `anon`/`authenticated` roles bootstrapped.

---

## 4. Yjs CRDT Schema & Multiplayer Transport (`src/lib/crdt/`)

- **Entity Maps (`doc.ts`):** Flat `Y.Map` collections (`meta`, `tables`, `columns`, `relations`, `indexes`, `policies`, `notes`, `savedQueries`) plus `snapshots: Y.Array`. Preset/DDL hydration uses deterministic keys (`stableEntityId(prefix, key)`) so concurrent cold starts in two tabs merge cleanly without duplicating tables. User-created ad-hoc entities use random prefixed IDs (`tbl_<12hex>`).
- **Note on Unwired Maps:** `notes` and `savedQueries` exist in `QuarryCrdtDoc` for schema completeness, while the current `/studio` UI reads preset diagnostic queries directly and does not expose canvas sticky notes.
- **Persistence & Startup Sync (`transport.ts`):** `StudioWorkbench` awaits `sync.waitForIndexedDbSync(600)` before calling `bootPreset`. If persisted tables exist in `Y.Doc`, PGlite boots the matching preset and replays the `compileSchemaDelta` diff cleanly on top.
- **Transports:** `BroadcastChannel('quarry-sync-${roomId}')` (always on) and optional `SupabaseBroadcastTransport` (when both env vars exist). `NetworkPartitionGate` drops inbound/outbound frames while active and executes a bidirectional `sync-step-1` (`requestReverse: true`) handshake on reconnect.
- **Undo/Redo:** `Y.UndoManager` tracks `[tables, columns, relations, indexes, policies, notes]` scoped to `LOCAL_ORIGIN`.
- **Reconciler (`reconciler.ts`):** Debounced `150 ms` DDL delta compiler handling tables, columns, FKs (`ON DELETE`), `btree`/`hash`/`gin`/`gist` indexes (`IF NOT EXISTS`), RLS toggle, and policies.

---

## 5. Custom Spatial Canvas (`src/components/canvas/`)

- **Rendering Strategy:** Pan and cursor-centered wheel zoom drive a single world DOM container (`transform: translate3d(x, y, 0) scale(z)`) and grid background position inside `requestAnimationFrame`. Card dragging, marquee boxes, minimap camera sync, and remote peer cursors currently commit lightweight React state updates for simplicity and correctness.
- **LOD Bands (`geometry.ts`):** `full` (`>= 0.65`), `compact` (`0.35–0.64`, prioritizes `PK`/`FK`/`UQ` key columns up to 4), `macro` (`< 0.35`).
- **Interactions:** `V`/`H` tools, `Space+Drag`, wheel zoom, marquee multi-select, `8 px` snap guides, arrow-key nudge (`8 px` / `Shift` `24 px`), Kahn topological + barycenter auto-layout (`layout.ts`, deterministic cycle breaking, `24 px` grid), interactive minimap, crow's-foot `1:N`/`1:1` FK connectors.

---

## 6. SQL Editor, `EXPLAIN ANALYZE` & Benchmark Diff (`src/lib/explain/`)

- **SQL Editor (`SqlEditorPanel.tsx`):** Curated diagnostic tabs, schema-aware autocomplete (`tables`, `columns`, SQL keywords), `Cmd/Ctrl+Enter` (run) and `Cmd/Ctrl+Shift+Enter` (explain).
- **Parser (`parser.ts`):** Computes `inclusiveTimeMs`, recursive `selfTimeMs`, `costShare`, `heatTier`, and `hasEstimationDrift` (`ratio >= 10 && |actual - plan| >= 25`).
- **Advisor (`advisor.ts`):** Detects expensive `Seq Scan` with `Filter` (emits runnable `CREATE INDEX IF NOT EXISTS ...` SQL), disk/heavy `Sort` (prose advice), `Nested Loop` with `actualLoops >= 50` (prose advice), and row drift.
- **Visualizer (`ExplainPanel.tsx`):** Plan Tree and proportional horizontal bar view; hover highlights matching table card on canvas.
- **1-Click Benchmark Diff (`benchmark.ts`):** Applying a suggested index auto-pins Baseline A (if unpinned), runs DDL + `ANALYZE`, records the index in `Y.Doc`, re-runs `EXPLAIN` as Run B, and displays speedup factor, buffer block delta, and scan transition.

---

## 7. Real PostgreSQL RLS Mechanics (`src/lib/pg/personas.ts`, `engine.ts`)

- Preset bootstrap creates non-superuser roles `anon` and `authenticated` (`NOLOGIN`), grants schema/table/sequence privileges, enables RLS, and attaches policies using `NULLIF(current_setting('request.jwt.claims', true)::jsonb ->> 'tenant_id', '')::uuid` (avoiding `tenant_id::text` casts so UUID B-Tree indexes remain usable).
- `invoices_role_scoped_read` additionally limits `member` role to `status = 'paid'`, while `owner` sees all tenant invoices and `anon` sees `0`.
- Inspection executes inside a rolled-back transaction (`BEGIN; SET LOCAL statement_timeout; set_config('request.jwt.claims', ...); SET LOCAL ROLE ...; ROLLBACK;`) validated against `pg_class` joined with `pg_namespace` (`n.nspname = 'public'`).

---

## 8. Developer Workflows (`src/lib/schema/`)

- **DDL Parser (`ddl-parser.ts`):** Supports `CREATE TABLE`, inline/table/`ALTER` single-column FKs, `CREATE [UNIQUE] INDEX`, `ENABLE ROW LEVEL SECURITY`, and `CREATE POLICY` for live pre-import canvas preview. Actual mounting runs inside PGlite via `IMPORT_DDL`.
- **Migration Diff (`diff.ts`):** Emits executable SQL comparing snapshots to current schema. Safe widening casts (`integer → bigint`, `varchar(n) → text`, `smallint → integer`, `date → timestamptz`, `real → double precision`) are marked `SAFE`; drops, renames, narrowing casts, `SET NOT NULL`, and policy drops are marked `DESTRUCTIVE`.
- **Codegen Exporters (`codegen.ts`):** PostgreSQL DDL, Drizzle ORM (`pgTable`), Prisma (`schema.prisma`), Mermaid `erDiagram`, and JSON snapshot.

---

## 9. Design System, Dual Theme & Bilingual Parity

- **Aesthetic:** *Limestone Vellum* (light) & *Obsidian Slate* (dark), `IBM Plex Sans` + `JetBrains Mono` (`tabular-nums`), hairline `1 px` borders, WCAG 2.2 AA contrast, `:focus-visible`, `prefers-reduced-motion`.
- **Cookie Persistence:** `src/app/layout.tsx` reads `NEXT_LOCALE` and `NEXT_THEME` via `await cookies()` for FOUC-free first-byte rendering. Because root `cookies()` opts routes into dynamic SSR (`ƒ /` and `ƒ /studio`), `/` is **zero-WASM dynamic SSR** rather than static HTML prerendered.
- **Shortcuts & Tour:** `Cmd/Ctrl+K` command palette, `?` shortcut modal, dismissible 4-step 60-second checklist (`quarry_checklist_dismissed` in `localStorage`).

---

## 10. Security Headers & CSP (`next.config.ts`)

| Route | CSP `script-src` | Notes |
| --- | --- | --- |
| `/(.*)` | `'self' 'unsafe-inline'` | Zero `'unsafe-eval'`, zero `'wasm-unsafe-eval'` on `/` |
| `/studio`, `/studio/:path*` | `'self' 'unsafe-inline' 'wasm-unsafe-eval'` | Adds `worker-src 'self' blob:` |
| `/_next/static/:path*` | `'self' 'unsafe-inline' 'wasm-unsafe-eval'` | Required because Chromium Dedicated Workers inherit CSP from their script response header |

`connect-src` stays `'self'` unless both `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are configured. `'unsafe-eval'` is emitted only when `NODE_ENV === 'development'` for React 19 dev callstack debugging, never in production. Additional headers: `Strict-Transport-Security`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, plus top-level `poweredByHeader: false`.

---

## 11. Alternatives Considered

| Choice | Alternative Rejected | Rationale |
| --- | --- | --- |
| `@electric-sql/pglite` in Web Worker | SQLite-WASM / DuckDB-WASM / remote Postgres | Only option delivering authentic PostgreSQL RLS, `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)`, and B-Tree planner semantics with zero backend |
| Custom DOM/SVG Spatial Canvas | React Flow / Konva | Proves bespoke drafting aesthetics, column-anchored crow's-foot SVG routing, and zero graph-library bloat |
| Single PGlite Worker + watchdog | Dual workers / `SharedArrayBuffer` | Avoids 2× WASM memory, inter-DB state sync bugs, and COOP/COEP header restrictions |
| Subset JS DDL preview parser | Server/PGlite-only parse on keystroke | Enables instant zero-latency import summary preview while PGlite validates & mounts on submit |

---

## 12. Risks, Failure Modes & Limits

- **Raw SQL Editor DDL Drift:** DDL run directly in the SQL Editor mutates PGlite without reverse-syncing back into `Y.Doc`. Canvas editing should remain the primary schema source of truth.
- **Isolated-Tab DML State:** Each browser tab runs its own PGlite instance; schema syncs over CRDT, whereas `INSERT`/`UPDATE`/`DELETE` rows remain local per tab.
- **Blocking WASM Queries:** `CANCEL` only drops queued calls; in-flight tight loops rely on the watchdog (`worker.terminate()` + DDL replay).
- **Monotonic `snapshots` `Y.Array`:** Full schema snapshots stay inside `Y.Doc` with no automatic compaction; heavy snapshot usage grows `y-indexeddb`.
- **Untrusted Rooms & Rate Limits:** Optional Supabase rooms carry no auth wall; room IDs are validated against `/^[a-zA-Z0-9_-]{3,36}$/`.
- **Single-Column Tooling Limits:** Inspector, DDL parser, and engine FK introspection focus on single-column FKs and standard `btree` indexes.

---

## 13. Verified Quality Gates

See `README.md` for latest measured Vitest, Playwright E2E, production build, and Lighthouse Desktop/Mobile scores (`100 / 100 / 100 / 100`).
