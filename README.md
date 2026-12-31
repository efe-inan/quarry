# Quarry

**Browser-Native PostgreSQL (WebAssembly) + CRDT Multiplayer Visual Schema, `EXPLAIN ANALYZE` & RLS Studio.**

**Live Demo:** [https://quarry.efeinan.dev](https://quarry.efeinan.dev) · [Open Studio](https://quarry.efeinan.dev/studio)

Quarry is the **#02 flagship portfolio project** for `efeinan.dev`, designed to complement **Rota** (server-side multi-tenant SaaS, PostgreSQL 17 RLS, Shadow DOM SDK, SSRF-safe HMAC webhooks) by proving the opposite side of the engineering stack:

- **Real In-Browser PostgreSQL Engine** (`@electric-sql/pglite` in a dedicated Web Worker)
- **Local-First CRDT Multiplayer & Offline Partition Merge** (`yjs`, `y-indexeddb`, `BroadcastChannel` + optional Supabase Realtime Broadcast)
- **Custom 60fps Infinite Spatial Canvas** (ref-driven CSS transform matrix, column-anchored FK connectors, LOD simplification, minimap)
- **Live `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` Visualizer & Before/After Index Benchmark Diff**
- **Real PostgreSQL Row-Level Security (RLS) Persona Simulator** (`BEGIN … SET LOCAL ROLE … ROLLBACK`)
- **Zero Signup, Zero API Keys, Zero Mocks, 100% Free-Tier Forever**

---

## System Architecture

```mermaid
flowchart TD
    Landing["/ Landing Showcase (0 KB WASM, 4x100 Lighthouse)"]
    subgraph Studio["/studio Workbench (Main UI Thread)"]
        Canvas["Custom 60fps Spatial Canvas (Ref Matrix + SVG FK)"]
        Explain["SQL Editor + EXPLAIN Tree / Flamegraph + Benchmark Diff"]
        RLS["RLS Persona Toolbar + Visible vs Blocked Inspector"]
        Workflows["DDL Importer + Migration Differ + Drizzle / Prisma / Mermaid"]
        YDoc["Yjs Y.Doc (Flat UUID Maps) + Y.UndoManager (Local Origin)"]
        IDB["y-indexeddb Local Persistence"]
        Mux["Sync Multiplexer + NetworkPartitionGate"]
    end
    subgraph Transports["Zero-Cost Multiplayer Transports"]
        BC["BroadcastChannel (Split Peer Tab)"]
        SB["Supabase Realtime Broadcast (Optional ?room=<id>)"]
    end
    subgraph Worker["Dedicated Web Worker (src/workers/pg.worker.ts)"]
        PG["Real PostgreSQL (@electric-sql/pglite)"]
        Assets["/pglite/pglite.wasm + /pglite/pglite.data"]
    end

    Landing -->|"1-Click Enter"| Studio
    Canvas <--> YDoc
    Explain <--> YDoc
    Workflows <--> YDoc
    YDoc <--> IDB
    YDoc <--> Mux
    Mux <--> BC
    Mux <--> SB
    YDoc -->|"Debounced Delta DDL"| PG
    Explain -->|"QUERY / EXPLAIN"| PG
    RLS -->|"Rolled-Back TX"| PG
    Assets --> PG
```

---

## Key Capabilities

### 1. Real In-Browser PostgreSQL (`src/lib/pg/`, `src/workers/pg.worker.ts`)
- Copies `pglite.wasm` and `pglite.data` into `public/pglite/` via `scripts/copy-pglite-assets.mjs` (`postinstall` & `prebuild`) and compiles inside a dedicated module Web Worker using `WebAssembly.compileStreaming`.
- Serialized FIFO RPC queue with correlation IDs, `CANCEL`, `statement_timeout = '5000ms'`, `500`-row / `4096`-byte UI caps, and a main-thread watchdog that restarts the worker cleanly on hang.
- Three instant-switch deterministic presets:
  - **SaaS Multi-Tenant Billing (default):** `13,025` rows (`tenants`, `users`, `subscriptions`, `invoices`, `usage_events`), intentionally unindexed hot queries, and live PostgreSQL RLS policies.
  - **E-Commerce High-Traffic Orders:** `16,700` rows (`customers`, `products`, `orders`, `order_items`, `inventory_logs`).
  - **Blank Canvas:** Clean `public` schema ready for modeling or DDL import.

### 2. Custom 60fps Infinite Spatial Canvas (`src/components/canvas/`)
- Ref-driven camera loop (`cameraRef` + `requestAnimationFrame` + CSS `translate3d`/`scale`) for smooth pan/zoom, with lightweight React state updates for card drags, marquee selection, minimap viewport box, and remote cursors.
- Cursor-centered wheel/pinch zoom (`0.2`–`2.0`), `Space+Drag` / Hand tool panning, arrow-key nudge (`8px` / `Shift` `24px`), rubber-band marquee multi-select, `8px` smart alignment snap guides, Kahn topological layered auto-layout, interactive minimap, and 3-band LOD (`full` / `compact` prioritizing key columns / `macro`).
- Column-anchored cubic bezier Foreign Key connectors with `1:N` / `1:1` markers and connected-column hover highlighting.

### 3. Local-First CRDT Multiplayer (`src/lib/crdt/`)
- Entire collaborative schema lives in flat Yjs `Y.Map` collections persisted via `y-indexeddb` (awaited before preset boot so reloads preserve edits).
- Deterministic entity keys (`stableEntityId`) prevent duplicate tables when two tabs boot the same room simultaneously; ad-hoc entities use random prefixed IDs.
- **Open Split Peer Tab** syncs instantaneously over `BroadcastChannel`. Optional cross-device rooms activate automatically when `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are set.
- **Simulate Offline** (`NetworkPartitionGate`) drops inbound/outbound frames while local edits persist; reconnecting executes a bidirectional `sync-step-1` / `sync-step-2` handshake for deterministic convergence.
- Per-user `Y.UndoManager` tracks strictly `LOCAL_ORIGIN`, so `Cmd/Ctrl+Z` never reverts a peer's concurrent edits.

### 4. Live `EXPLAIN ANALYZE` & Bottleneck Benchmark Diff (`src/lib/explain/`)
- Parses real `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` into interactive **Plan Tree** and proportional bar views with recursive `selfTimeMs`, shared buffer hits/reads, and estimation-drift warnings (`ratio >= 10` and `|actual - plan| >= 25`).
- Automated bottleneck detector flags expensive `Seq Scan` filters (emitting runnable `CREATE INDEX IF NOT EXISTS ...` SQL), disk/heavy `Sort`s, `Nested Loop` amplifications (`>= 50` loops), and row drift.
- Hovering any plan node highlights the corresponding table card on the spatial canvas.
- **Apply Suggested B-Tree Index** pins Baseline A, executes real DDL + `ANALYZE` in PGlite, syncs the index into Yjs, re-runs EXPLAIN as Run B, and displays speedup factor, buffer reduction, and scan transition.

### 5. Real PostgreSQL RLS Persona Simulator (`src/lib/pg/personas.ts`, `src/lib/pg/engine.ts`, `RlsSandboxPanel.tsx`)
- Creates non-superuser roles `anon` and `authenticated` during preset bootstrap so PostgreSQL enforces RLS instead of superuser bypass.
- Inspects every table inside a rolled-back transaction (`BEGIN; SET LOCAL statement_timeout; set_config('request.jwt.claims', ...); SET LOCAL ROLE ...; ROLLBACK;`) using `ctid` exclusion for exact disjoint visible/blocked samples even on PK-less tables.
- Canvas table cards update live with exact `visible / total` counts across `postgres (bypass)`, `anon`, `tenant_acme_member`, `tenant_acme_owner`, and `tenant_globex_member`.

### 6. Developer Workflows (`src/lib/schema/`)
- **SQL DDL Importer:** Deterministic subset parser for live pre-import preview (`CREATE TABLE`, inline/table/ALTER `FOREIGN KEY`, `CREATE [UNIQUE] INDEX`, `ENABLE ROW LEVEL SECURITY`, `CREATE POLICY`) — mounted straight into live PGlite via `IMPORT_DDL`.
- **Migration Diff:** Compares saved snapshots against the current schema, distinguishing safe widening casts from `DESTRUCTIVE` changes (drops, renames, narrowing casts, `SET NOT NULL`, policy drops).
- **1-Click Codegen:** PostgreSQL DDL, Drizzle ORM (`pgTable`), Prisma (`schema.prisma`), Mermaid `erDiagram`, and JSON snapshot.
- **Bilingual & Theme Parity:** Full TR / EN dictionaries (`NEXT_LOCALE` cookie) and Limestone Vellum / Obsidian Slate themes (`NEXT_THEME` cookie), `Cmd/Ctrl+K` command palette, `?` shortcuts sheet, and a 4-step 60-second guided tour.

---

## Security & CSP Headers

Configured via `next.config.ts` `headers()`:

| Route Pattern | CSP `script-src` | Notes |
| --- | --- | --- |
| `/(.*)` (incl. `/`) | `'self' 'unsafe-inline'` | Zero `'unsafe-eval'`, zero `'wasm-unsafe-eval'` on landing HTML |
| `/studio`, `/studio/:path*` | `'self' 'unsafe-inline' 'wasm-unsafe-eval'` | Adds `worker-src 'self' blob:` for PGlite Web Worker |
| `/_next/static/:path*` | `'self' 'unsafe-inline' 'wasm-unsafe-eval'` | Required because Chromium Dedicated Workers inherit CSP from their script response header |

Additional headers on all responses: `Strict-Transport-Security`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, and `poweredByHeader: false`. (`'unsafe-eval'` is appended strictly when `NODE_ENV === 'development'` for React 19 dev callstack debugging and is never emitted in production.)

---

## Verified Quality Metrics

All numbers below were measured directly in this workspace against the committed code (zero fabricated values):

| Gate | Command | Result |
| --- | --- | --- |
| TypeScript (`strict`) | `npm run typecheck` | `0` errors |
| ESLint (flat config) | `npm run lint` | `0` errors, `0` warnings |
| Vitest (Unit + Real PGlite + CRDT) | `npm test` | **23 / 23 passed** (`9` test files) |
| Playwright E2E (Real Chromium) | `npm run test:e2e` | **6 / 6 passed** (`41.6s`) |
| Production Build | `npm run build` | Clean Next.js `16.5.3` Turbopack build |

### Measured Lighthouse Scores on `/` (`next start -p 3101`)

| Profile | Performance | Accessibility | Best Practices | SEO |
| --- | --- | --- | --- | --- |
| **Desktop** | **100** | **100** | **100** | **100** |
| **Mobile** | **99** | **100** | **100** | **100** |

Zero `pglite.wasm` or `pglite.data` network requests occur on `/` (verified automatically in `e2e/quarry.spec.ts`).

---

## Local Development

```bash
npm install          # Copies pglite.wasm & pglite.data -> public/pglite/
npm run dev          # Starts Next.js 16 dev server
npm run typecheck    # tsc --noEmit
npm run lint         # eslint .
npm test             # Vitest unit + real PGlite integration suite
npm run build        # Production build
npm run test:e2e     # Playwright E2E against next start
```

### Optional Cross-Device Multiplayer (Free Tier)
Without any environment variables, Quarry syncs tabs locally via `BroadcastChannel` and persists via `y-indexeddb`. To enable cross-device shareable rooms (`/studio?room=<id>`) via Supabase Realtime Broadcast (zero database reads/writes):

```env
NEXT_PUBLIC_SUPABASE_URL=https://<project>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon-key>
```

---

## Architecture Spec

Full engineering specification: [`docs/specs/quarry-design.md`](docs/specs/quarry-design.md).
