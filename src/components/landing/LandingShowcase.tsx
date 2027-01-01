'use client';

import {
  ArrowRight,
  Languages,
  Layers,
  Moon,
  Sun,
} from 'lucide-react';
import Link from 'next/link';
import { QuarryLogo } from '@/components/brand/QuarryLogo';
import {
  CrdtSyncIcon,
  ExplainTreeIcon,
  RlsShieldIcon,
  WasmEngineIcon,
} from '@/components/icons/QuarryIcons';
import { usePreferences } from '@/components/providers/PreferencesProvider';

export function LandingShowcase() {
  const { theme, messages, toggleLocale, toggleTheme } = usePreferences();
  const t = messages.landing;

  const pillars = [
    { icon: WasmEngineIcon, ...t.pillars.wasm },
    { icon: CrdtSyncIcon, ...t.pillars.crdt },
    { icon: ExplainTreeIcon, ...t.pillars.explain },
    { icon: RlsShieldIcon, ...t.pillars.rls },
  ];

  const steps = [
    { num: '01', title: t.walkthrough.step1Title, body: t.walkthrough.step1Body },
    { num: '02', title: t.walkthrough.step2Title, body: t.walkthrough.step2Body },
    { num: '03', title: t.walkthrough.step3Title, body: t.walkthrough.step3Body },
    { num: '04', title: t.walkthrough.step4Title, body: t.walkthrough.step4Body },
  ];

  const workflows = [t.workflows.ddl, t.workflows.diff, t.workflows.export];

  return (
    <div className="min-h-dvh bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
      {/* Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-[var(--border-strong)] bg-[var(--bg-surface)]/95 backdrop-blur-xs">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-5">
          <Link
            href="/"
            className="flex shrink-0 items-center gap-2 font-mono text-sm font-semibold tracking-tight"
          >
            <QuarryLogo className="h-7 w-7 text-[var(--ink-primary)]" />
            <span>{messages.brand.name}</span>
          </Link>

          <nav className="hidden items-center gap-6 font-mono text-xs text-[var(--ink-secondary)] md:flex">
            <a href="#architecture" className="hover:text-[var(--ink-primary)]">
              {t.navArchitecture}
            </a>
            <a href="#walkthrough" className="hover:text-[var(--ink-primary)]">
              {t.navWalkthrough}
            </a>
            <a href="#workflows" className="hover:text-[var(--ink-primary)]">
              {t.navWorkflows}
            </a>
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              data-testid="landing-locale-toggle"
              onClick={toggleLocale}
              aria-label={messages.preferences.switchLocale}
              className="quarry-press inline-flex h-8 items-center gap-1.5 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] ps-2.5 pe-3 font-mono text-[11px] font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-canvas)]"
            >
              <Languages className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
              {messages.preferences.localeCode}
            </button>
            <button
              type="button"
              data-testid="landing-theme-toggle"
              onClick={toggleTheme}
              aria-label={
                theme === 'light'
                  ? messages.preferences.switchToDark
                  : messages.preferences.switchToLight
              }
              className="quarry-press inline-flex h-8 w-8 items-center justify-center rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--ink-primary)] hover:bg-[var(--bg-canvas)]"
            >
              {theme === 'light' ? (
                <Moon className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <Sun className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              )}
            </button>
            <Link
              href="/studio"
              className="quarry-press hidden h-8 items-center gap-1.5 rounded border border-[var(--border-strong)] bg-[var(--ink-primary)] px-3.5 font-mono text-[11px] font-medium text-[var(--bg-canvas)] hover:opacity-90 sm:inline-flex"
            >
              {t.openStudio}
            </Link>
          </div>
        </div>
      </header>

      <main>
        {/* Hero Section */}
        <section
          className="border-b border-[var(--border-hairline)]"
          style={{
            backgroundImage: 'radial-gradient(var(--grid-dot) 1px, transparent 1px)',
            backgroundSize: '24px 24px',
          }}
        >
          <div className="mx-auto grid max-w-6xl gap-10 px-5 py-16 lg:grid-cols-12 lg:items-center lg:py-24">
            <div className="lg:col-span-7">
              <p className="inline-flex items-center gap-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] ps-2.5 pe-3 py-1 font-mono text-[11px] font-medium text-[var(--ink-secondary)]">
                <Layers className="h-3.5 w-3.5 text-[var(--accent-cobalt)]" strokeWidth={1.75} aria-hidden="true" />
                {t.heroEyebrow}
              </p>

              <h1 className="mt-5 text-3xl font-semibold tracking-tight text-[var(--ink-primary)] sm:text-5xl sm:leading-[1.12]">
                {t.heroTitle}
              </h1>

              <p className="mt-5 max-w-2xl text-base leading-relaxed text-[var(--ink-secondary)]">
                {t.heroSubtitle}
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Link
                  href="/studio"
                  data-testid="landing-open-studio"
                  className="group quarry-press inline-flex items-center gap-2 rounded border border-[var(--border-strong)] bg-[var(--ink-primary)] ps-5 pe-4 py-3 font-mono text-xs font-semibold text-[var(--bg-canvas)] hover:opacity-90"
                >
                  {t.openStudio}
                  <ArrowRight className="quarry-cta-arrow h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
                </Link>
                <a
                  href="#architecture"
                  className="quarry-press inline-flex items-center gap-2 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] px-5 py-3 font-mono text-xs font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)]"
                >
                  {t.viewDocs}
                </a>
              </div>

              <p className="mt-4 font-mono text-[11px] text-[var(--ink-muted)]">
                {t.zeroWasmNote}
              </p>
            </div>

            {/* Pure CSS/SVG Architectural Blueprint Plate (0 KB WASM) */}
            <div className="lg:col-span-5">
              <div className="quarry-shadow-lg rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
                <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3 font-mono text-[11px] text-[var(--ink-muted)]">
                  <span>{t.plateIndex}</span>
                  <span className="text-[var(--accent-emerald)]">{t.blueprint.badge}</span>
                </div>

                <p className="mt-3 font-mono text-[11px] text-[var(--ink-secondary)]">
                  {t.blueprint.title}
                </p>

                <div className="mt-4 space-y-2">
                  <div className="rounded border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3">
                    <div className="flex items-center justify-between font-mono text-xs font-semibold text-[var(--ink-primary)]">
                      <span className="inline-flex items-center gap-2">
                        <span className="h-1.5 w-1.5 rounded-full bg-[var(--ink-primary)]" aria-hidden="true" />
                        {t.blueprint.uiLayer}
                      </span>
                      <span className="text-[10.5px] tabular-nums text-[var(--accent-cobalt)]">60 fps</span>
                    </div>
                    <p className="mt-1 font-mono text-[11px] text-[var(--ink-muted)]">
                      {t.blueprint.uiDesc}
                    </p>
                  </div>

                  <div className="flex justify-center">
                    <div className="h-3 w-px bg-[var(--border-strong)]" />
                  </div>

                  <div className="rounded border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3">
                    <div className="flex items-center justify-between font-mono text-xs font-semibold text-[var(--ink-primary)]">
                      <span className="inline-flex items-center gap-2">
                        <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent-cobalt)]" aria-hidden="true" />
                        {t.blueprint.crdtLayer}
                      </span>
                      <span className="text-[10.5px] text-[var(--accent-cobalt)]">Y.Doc</span>
                    </div>
                    <p className="mt-1 font-mono text-[11px] text-[var(--ink-secondary)]">
                      {t.blueprint.crdtDesc}
                    </p>
                  </div>

                  <div className="flex justify-center">
                    <div className="h-3 w-px bg-[var(--border-strong)]" />
                  </div>

                  <div className="rounded border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3">
                    <div className="flex items-center justify-between font-mono text-xs font-semibold text-[var(--ink-primary)]">
                      <span className="inline-flex items-center gap-2">
                        <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent-emerald)]" aria-hidden="true" />
                        {t.blueprint.workerLayer}
                      </span>
                      <span className="text-[10.5px] text-[var(--accent-emerald)]">WASM</span>
                    </div>
                    <p className="mt-1 font-mono text-[11px] text-[var(--ink-secondary)]">
                      {t.blueprint.workerDesc}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Metrics Strip */}
          <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-surface)]">
            <div className="mx-auto grid max-w-6xl grid-cols-2 divide-x divide-y divide-[var(--border-hairline)] sm:grid-cols-4 sm:divide-y-0">
              {[
                { val: t.stats.rows, label: t.stats.rowsLabel },
                { val: t.stats.csp, label: t.stats.cspLabel },
                { val: t.stats.peers, label: t.stats.peersLabel },
                { val: t.stats.fps, label: t.stats.fpsLabel },
              ].map((stat) => (
                <div key={stat.label} className="px-5 py-5">
                  <p className="font-mono text-2xl font-semibold tabular-nums text-[var(--ink-primary)]">
                    {stat.val}
                  </p>
                  <p className="mt-1 font-mono text-[11px] text-[var(--ink-muted)]">
                    {stat.label}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Architecture Pillars */}
        <section id="architecture" className="mx-auto max-w-6xl px-5 py-16">
          <h2 className="text-2xl font-semibold tracking-tight text-[var(--ink-primary)] sm:text-3xl">
            {t.pillarsTitle}
          </h2>

          <div className="mt-8 grid gap-4 md:grid-cols-2">
            {pillars.map((pillar) => {
              const Icon = pillar.icon;
              return (
                <article
                  key={pillar.tag}
                  className="quarry-shadow-sm rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[11px] font-medium tabular-nums text-[var(--ink-muted)]">
                      {pillar.tag}
                    </span>
                    <Icon className="h-5 w-5 text-[var(--accent-cobalt)]" />
                  </div>
                  <h3 className="mt-3 text-lg font-semibold tracking-tight text-[var(--ink-primary)]">
                    {pillar.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-[var(--ink-secondary)]">
                    {pillar.body}
                  </p>
                </article>
              );
            })}
          </div>
        </section>

        {/* 60-Second Walkthrough */}
        <section
          id="walkthrough"
          className="border-y border-[var(--border-hairline)] bg-[var(--bg-surface)] py-16"
        >
          <div className="mx-auto max-w-6xl px-5">
            <h2 className="text-2xl font-semibold tracking-tight text-[var(--ink-primary)] sm:text-3xl">
              {t.walkthroughTitle}
            </h2>

            <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {steps.map((step) => (
                <div
                  key={step.num}
                  className="quarry-shadow-sm rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-5"
                >
                  <span className="font-mono text-xs font-semibold tabular-nums text-[var(--accent-cobalt)]">
                    {step.num}
                  </span>
                  <h3 className="mt-2 font-mono text-sm font-semibold text-[var(--ink-primary)]">
                    {step.title}
                  </h3>
                  <p className="mt-2 text-xs leading-relaxed text-[var(--ink-secondary)]">
                    {step.body}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Developer Workflows */}
        <section id="workflows" className="mx-auto max-w-6xl px-5 py-16">
          <h2 className="text-2xl font-semibold tracking-tight text-[var(--ink-primary)] sm:text-3xl">
            {t.workflowsTitle}
          </h2>

          <div className="mt-8 grid gap-4 md:grid-cols-3">
            {workflows.map((wf) => (
              <div
                key={wf.title}
                className="quarry-shadow-sm rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5"
              >
                <h3 className="font-mono text-sm font-semibold text-[var(--ink-primary)]">
                  {wf.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-[var(--ink-secondary)]">
                  {wf.body}
                </p>
              </div>
            ))}
          </div>

          {/* Closing CTA */}
          <div className="quarry-shadow-md mt-12 flex flex-col items-start justify-between gap-6 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 sm:flex-row sm:items-center">
            <div>
              <h2 className="text-xl font-semibold tracking-tight text-[var(--ink-primary)]">
                {t.ctaTitle}
              </h2>
              <p className="mt-1 text-sm text-[var(--ink-secondary)]">{t.ctaBody}</p>
            </div>
            <Link
              href="/studio"
              className="group quarry-press inline-flex shrink-0 items-center gap-2 rounded border border-[var(--border-strong)] bg-[var(--ink-primary)] ps-5 pe-4 py-3 font-mono text-xs font-semibold text-[var(--bg-canvas)] hover:opacity-90"
            >
              {t.openStudio}
              <ArrowRight className="quarry-cta-arrow h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] py-8">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-3 px-5 font-mono text-xs text-[var(--ink-muted)] sm:flex-row sm:items-center">
          <span>{t.footerNote}</span>
          <div className="flex items-center gap-4">
            <a
              href="https://efeinan.dev"
              target="_blank"
              rel="noopener noreferrer"
              className="transition-colors hover:text-[var(--ink-primary)]"
            >
              efeinan.dev
            </a>
            <a
              href="https://github.com/efe-inan/quarry"
              target="_blank"
              rel="noopener noreferrer"
              className="transition-colors hover:text-[var(--ink-primary)]"
            >
              GitHub
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
