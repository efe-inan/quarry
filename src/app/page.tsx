import Link from 'next/link';

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-4xl flex-col justify-center px-6 py-20">
      <p className="font-mono text-xs tracking-wider uppercase text-[var(--ink-muted)]">
        Quarry · Phase 1 Scaffold
      </p>
      <h1 className="mt-3 text-4xl font-semibold tracking-tight text-[var(--ink-primary)] sm:text-5xl">
        Browser-Native PostgreSQL Studio
      </h1>
      <p className="mt-4 max-w-2xl text-base leading-relaxed text-[var(--ink-secondary)]">
        Real PostgreSQL compiled to WebAssembly inside a Web Worker, paired with CRDT
        multiplayer schema design, live EXPLAIN ANALYZE diagnostics, and Row-Level
        Security simulation.
      </p>
      <div className="mt-8">
        <Link
          href="/studio"
          className="inline-flex items-center border border-[var(--border-strong)] bg-[var(--ink-primary)] px-5 py-2.5 text-sm font-medium text-[var(--bg-canvas)] transition-opacity hover:opacity-90"
        >
          Open Studio
        </Link>
      </div>
    </main>
  );
}
