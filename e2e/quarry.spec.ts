import { expect, test } from '@playwright/test';

test.describe('Quarry E2E (Real Chromium + Real PGlite WASM)', () => {
  test('landing loads zero WASM and persists TR/EN + dark/light cookies across reload', async ({
    page,
  }) => {
    const wasmRequests: string[] = [];
    const errors: string[] = [];

    page.on('request', (req) => {
      if (req.url().includes('pglite.wasm') || req.url().includes('pglite.data')) {
        wasmRequests.push(req.url());
      }
    });
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(wasmRequests).toEqual([]);

    // Toggle to Turkish + Dark theme and reload
    await page.getByTestId('landing-locale-toggle').click();
    await page.getByTestId('landing-theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'tr');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'tr');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    expect(wasmRequests).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('boots real PGlite in /studio, runs EXPLAIN ANALYZE, and applies B-Tree index speedup', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByTestId('landing-open-studio').click();
    await expect(page).toHaveURL(/\/studio/);

    // Wait for real PGlite worker boot + seeded rows (header badge shows visible/total)
    await expect(page.getByTestId('table-card-usage_events')).toBeVisible();
    await expect(page.getByTestId('table-card-usage_events')).toContainText('10000/10000');

    // Run EXPLAIN ANALYZE on unindexed hot query
    await page.getByTestId('run-explain-btn').click();
    await expect(page.locator('body')).toContainText('Seq Scan');

    // Apply advisor-generated B-Tree index
    const applyBtn = page.locator('[data-testid^="apply-index-"]').first();
    await expect(applyBtn).toBeVisible();
    await applyBtn.click();

    // Verify real Before / After Benchmark Diff card + Index Scan transition
    const diffCard = page.getByTestId('benchmark-diff-card');
    await expect(diffCard).toBeVisible();
    await expect(diffCard).toContainText(/Index Scan|Bitmap Index Scan/);
  });

  test('enforces live PostgreSQL RLS persona filtering on canvas and sandbox panel', async ({
    page,
  }) => {
    await page.goto('/studio?room=e2e-rls-check');
    await expect(page.getByTestId('table-card-invoices')).toBeVisible();
    await expect(page.getByTestId('table-card-usage_events')).toContainText('10000/10000');

    await page.getByTestId('dock-tab-rls').click();
    await page.getByTestId('rls-persona-select').selectOption('tenant_acme_member');

    await expect(page.getByTestId('table-card-usage_events')).toContainText('400/10000');
    const visLocator = page.getByTestId('rls-visible-count');
    await expect(visLocator).toHaveAttribute('data-value', /^(?!2500$)\d+$/);
    const visNum = Number((await visLocator.getAttribute('data-value')) ?? '0');
    expect(visNum).toBeGreaterThan(0);
    expect(visNum).toBeLessThan(100);
    await expect(page.getByRole('button', { name: `Visible Rows (${visNum})` })).toBeVisible();

    await page.getByTestId('rls-persona-select').selectOption('anon');
    await expect(visLocator).toHaveAttribute('data-value', '0');
    await expect(page.getByRole('button', { name: 'Visible Rows (0)' })).toBeVisible();
  });

  test('syncs two live tabs over BroadcastChannel and converges after offline partition', async ({
    context,
  }) => {
    const room = `e2e-sync-${Date.now()}`;
    const pageA = await context.newPage();
    const pageB = await context.newPage();

    await pageA.goto(`/studio?room=${room}`);
    await pageB.goto(`/studio?room=${room}`);

    await expect(pageA.getByTestId('table-card-tenants')).toBeVisible();
    await expect(pageB.getByTestId('table-card-tenants')).toBeVisible();

    // Live sync: Page A adds a table -> Page B sees it immediately.
    await pageA.getByRole('button', { name: /New Table/i }).click();
    await expect(pageB.getByTestId('table-card-new_table_6')).toBeVisible();

    // Partition Page B, create + rename table offline.
    await pageB.getByTestId('offline-toggle').click();
    await expect(pageB.getByTestId('offline-banner')).toBeVisible();

    await pageB.getByRole('button', { name: /New Table/i }).click();
    const nameInput = pageB.getByTestId('schema-inspector').locator('input').first();
    await nameInput.fill('offline_merged_tbl');
    await nameInput.press('Enter');
    await expect(pageB.getByTestId('table-card-offline_merged_tbl')).toBeVisible();

    // Verify Page A does NOT have the offline table while partitioned.
    await expect(pageA.getByTestId('table-card-offline_merged_tbl')).toHaveCount(0);

    // Reconnect Page B -> deterministic CRDT merge delivers table to Page A.
    await pageB.getByTestId('offline-toggle').click();
    await expect(pageA.getByTestId('table-card-offline_merged_tbl')).toBeVisible();

    await pageA.close();
    await pageB.close();
  });

  test('generates Migration Diff and Drizzle / Prisma exports', async ({ page }) => {
    await page.goto('/studio?room=e2e-exports');
    await expect(page.getByTestId('table-card-tenants')).toBeVisible();

    // Add a table so Migration Diff has real delta vs initial v1 snapshot
    await page.getByRole('button', { name: /New Table/i }).click();
    await page.getByTestId('open-tools-btn').click();

    await page.getByTestId('tools-tab-diff').click();
    await expect(page.locator('[role="dialog"]')).toContainText('CREATE TABLE');

    await page.getByTestId('tools-tab-export').click();
    await page.getByTestId('export-fmt-drizzle').click();
    await expect(page.getByTestId('export-code-output')).toContainText('pgTable(');

    await page.getByTestId('export-fmt-prisma').click();
    await expect(page.getByTestId('export-code-output')).toContainText('model Tenants');
  });

  test('renders 375px mobile viewport with zero horizontal overflow', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });

    await page.goto('/');
    const homeOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(homeOverflow).toBe(true);

    await page.goto('/studio?room=e2e-mobile');
    await expect(page.getByTestId('spatial-canvas')).toBeAttached();
    const studioOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(studioOverflow).toBe(true);
  });
});
