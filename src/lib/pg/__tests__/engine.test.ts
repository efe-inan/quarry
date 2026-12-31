import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { QuarryEngineError, QuarryPgEngine, normalizeSingleStatement } from '../engine';
import { ACME_TENANT_ID, GLOBEX_TENANT_ID } from '../personas';
import { SAAS_BILLING_PRESET } from '../presets/saas-billing';
import type { BootStage, ExplainPlanNode } from '../types';

function collectPlanNodes(node: ExplainPlanNode, acc: ExplainPlanNode[] = []): ExplainPlanNode[] {
  acc.push(node);
  if (Array.isArray(node.Plans)) {
    for (const child of node.Plans) {
      collectPlanNodes(child, acc);
    }
  }
  return acc;
}

function sumSharedBuffers(node: ExplainPlanNode): number {
  const selfHits = Number(node['Shared Hit Blocks'] ?? 0);
  const selfReads = Number(node['Shared Read Blocks'] ?? 0);
  const childSum = (node.Plans ?? []).reduce((sum, child) => sum + sumSharedBuffers(child), 0);
  return selfHits + selfReads + childSum;
}

describe('QuarryPgEngine (real PGlite WASM)', () => {
  let db: PGlite;
  let engine: QuarryPgEngine;

  beforeAll(async () => {
    db = new PGlite();
    await db.waitReady;
    engine = new QuarryPgEngine(db);
  });

  afterAll(async () => {
    await db.close();
  });

  it('boots saas_billing preset with exact row counts and progress stages', async () => {
    const stages: BootStage[] = [];
    const schema = await engine.boot('saas_billing', (evt) => {
      stages.push(evt.stage);
    });

    expect(stages).toEqual(['schema_mount', 'seed_rows', 'analyze_stats', 'ready']);
    expect(schema.tables.map((t) => t.name)).toEqual([
      'invoices',
      'subscriptions',
      'tenants',
      'usage_events',
      'users',
    ]);

    const countByTable = Object.fromEntries(schema.tables.map((t) => [t.name, t.rowCount]));
    expect(countByTable).toEqual({
      tenants: 25,
      users: 250,
      subscriptions: 250,
      invoices: 2500,
      usage_events: 10000,
    });
    expect(schema.totalRows).toBe(13025);
  });

  it('proves real Seq Scan -> CREATE INDEX -> Index Scan transition via EXPLAIN ANALYZE', async () => {
    const hotQuery = SAAS_BILLING_PRESET.diagnosticQueries[0]!;
    expect(hotQuery.suggestedIndexSql).toBeTruthy();

    const before = await engine.explain({ sql: hotQuery.sql });
    expect(before.planJson.length).toBe(1);
    const beforeNodes = collectPlanNodes(before.planJson[0]!.Plan);
    const beforeScan = beforeNodes.find(
      (n) => n['Relation Name'] === 'usage_events' && n['Node Type'] === 'Seq Scan'
    );
    expect(beforeScan).toBeDefined();
    expect(beforeNodes.some((n) => n['Node Type'].includes('Index'))).toBe(false);
    const beforeBuffers = sumSharedBuffers(before.planJson[0]!.Plan);

    const ddlRes = await engine.applyDdl({
      statements: [hotQuery.suggestedIndexSql!],
      runAnalyze: true,
    });
    expect(ddlRes.appliedCount).toBe(1);

    const after = await engine.explain({ sql: hotQuery.sql });
    const afterNodes = collectPlanNodes(after.planJson[0]!.Plan);
    const afterIndexNode = afterNodes.find(
      (n) =>
        n['Index Name'] === 'idx_usage_events_tenant_type_created' &&
        (n['Node Type'] === 'Index Scan' || n['Node Type'] === 'Bitmap Index Scan')
    );
    expect(afterIndexNode).toBeDefined();
    const afterBuffers = sumSharedBuffers(after.planJson[0]!.Plan);
    expect(afterBuffers).toBeLessThan(beforeBuffers);
  });

  it('enforces real PostgreSQL RLS row isolation across all 5 personas', async () => {
    const asPostgres = await engine.inspectRls({
      table: 'invoices',
      persona: 'postgres',
      sampleLimit: 25,
    });
    expect(asPostgres.totalRows).toBe(2500);
    expect(asPostgres.visibleRows).toBe(2500);
    expect(asPostgres.blockedRows).toBe(0);

    const asAnon = await engine.inspectRls({
      table: 'invoices',
      persona: 'anon',
      sampleLimit: 25,
    });
    expect(asAnon.totalRows).toBe(2500);
    expect(asAnon.visibleRows).toBe(0);
    expect(asAnon.blockedRows).toBe(2500);
    expect(asAnon.visibleSample).toHaveLength(0);
    expect(asAnon.blockedSample.length).toBeGreaterThan(0);

    const asAcmeOwner = await engine.inspectRls({
      table: 'invoices',
      persona: 'tenant_acme_owner',
      sampleLimit: 25,
    });
    expect(asAcmeOwner.visibleRows).toBe(100);
    expect(asAcmeOwner.blockedRows).toBe(2400);
    expect(asAcmeOwner.visibleSample.every((r) => r.tenant_id === ACME_TENANT_ID)).toBe(true);

    const asAcmeMember = await engine.inspectRls({
      table: 'invoices',
      persona: 'tenant_acme_member',
      sampleLimit: 25,
    });
    expect(asAcmeMember.visibleRows).toBeGreaterThan(0);
    expect(asAcmeMember.visibleRows).toBeLessThan(100);
    expect(
      asAcmeMember.visibleSample.every(
        (r) => r.tenant_id === ACME_TENANT_ID && r.status === 'paid'
      )
    ).toBe(true);

    const asGlobexMember = await engine.inspectRls({
      table: 'invoices',
      persona: 'tenant_globex_member',
      sampleLimit: 25,
    });
    expect(asGlobexMember.visibleRows).toBeGreaterThan(0);
    expect(asGlobexMember.visibleRows).toBeLessThan(100);
    expect(
      asGlobexMember.visibleSample.every(
        (r) => r.tenant_id === GLOBEX_TENANT_ID && r.status === 'paid'
      )
    ).toBe(true);
    expect(
      asGlobexMember.visibleSample.some((r) => r.tenant_id === ACME_TENANT_ID)
    ).toBe(false);

    const summary = await engine.inspectRlsSummary('tenant_acme_member');
    expect(summary).toHaveLength(5);
    const usageSummary = summary.find((s) => s.table === 'usage_events')!;
    expect(usageSummary.totalRows).toBe(10000);
    expect(usageSummary.visibleRows).toBe(400);
    expect(usageSummary.blockedRows).toBe(9600);
    expect(usageSummary.rlsEnabled).toBe(true);
    expect(usageSummary.policyCount).toBe(1);
  });

  it('applies row-cap guardrails and rejects unsafe inputs', async () => {
    const capped = await engine.query({
      sql: 'SELECT id, event_type FROM public.usage_events;',
      maxRows: 10,
    });
    expect(capped.rows).toHaveLength(10);
    expect(capped.truncated).toBe(true);
    expect(capped.rowCount).toBe(10000);

    await expect(
      engine.explain({ sql: 'SELECT 1; SELECT 2;' })
    ).rejects.toThrow(QuarryEngineError);

    expect(normalizeSingleStatement("SELECT ';' AS semi;")).toBe("SELECT ';' AS semi");

    await expect(
      engine.inspectRls({
        table: 'invoices; DROP TABLE tenants; --',
        persona: 'anon',
      })
    ).rejects.toThrow(QuarryEngineError);
  });

  it('switches cleanly to ecommerce_orders (16,700 rows) and blank (0 rows)', async () => {
    const ecommerce = await engine.reset('ecommerce_orders');
    expect(ecommerce.tables.map((t) => t.name)).toEqual([
      'customers',
      'inventory_logs',
      'order_items',
      'orders',
      'products',
    ]);
    expect(ecommerce.totalRows).toBe(16700);

    const blank = await engine.reset('blank');
    expect(blank.tables).toEqual([]);
    expect(blank.totalRows).toBe(0);
  });

  it('enforces atomic applyDdl rollback, role-escape guard, UTF-8/JSON truncation, and PK-less inspectRls', async () => {
    await engine.reset('blank');

    // Atomic DDL rollback: valid CREATE TABLE + invalid SQL must roll back the table.
    await expect(
      engine.applyDdl({
        statements: [
          'CREATE TABLE public.should_rollback (id integer);',
          'THIS IS INVALID SQL;',
        ],
        runAnalyze: false,
      })
    ).rejects.toThrow();
    const afterRollback = await engine.introspect();
    expect(afterRollback.tables).toEqual([]);

    // PK-less table with RLS policy: visibleSample and blockedSample must be strictly disjoint.
    await engine.applyDdl({
      statements: [
        `CREATE TABLE public.audit_events (
           tenant_id text NOT NULL,
           payload jsonb NOT NULL
         );`,
        'GRANT SELECT ON public.audit_events TO authenticated;',
        'ALTER TABLE public.audit_events ENABLE ROW LEVEL SECURITY;',
        `CREATE POLICY audit_tenant_read ON public.audit_events
           FOR SELECT TO authenticated
           USING (tenant_id = (current_setting('request.jwt.claims', true)::jsonb ->> 'tenant_id'));`,
        `INSERT INTO public.audit_events (tenant_id, payload) VALUES
           ('${ACME_TENANT_ID}', jsonb_build_object('blob', repeat('ş', 3000))),
           ('${GLOBEX_TENANT_ID}', '{"blob":"globex"}'::jsonb);`,
      ],
      runAnalyze: true,
    });

    const pklessRls = await engine.inspectRls({
      table: 'audit_events',
      persona: 'tenant_acme_member',
      sampleLimit: 10,
    });
    expect(pklessRls.totalRows).toBe(2);
    expect(pklessRls.visibleRows).toBe(1);
    expect(pklessRls.blockedRows).toBe(1);
    expect(pklessRls.visibleSample[0]?.tenant_id).toBe(ACME_TENANT_ID);
    expect(pklessRls.blockedSample[0]?.tenant_id).toBe(GLOBEX_TENANT_ID);
    expect(String(pklessRls.visibleSample[0]?.payload)).toContain('[truncated]');

    // Real SQL command tag & role-escape block under non-bypass persona.
    const selectRes = await engine.query({
      sql: '/* leading comment */ SELECT count(*)::int AS cnt FROM public.audit_events;',
      role: 'tenant_acme_member',
    });
    expect(selectRes.command).toBe('SELECT');
    expect(selectRes.rows[0]?.cnt).toBe(1);

    await expect(
      engine.query({
        sql: 'RESET ROLE; SELECT count(*) FROM public.audit_events;',
        role: 'anon',
      })
    ).rejects.toThrow(QuarryEngineError);
  });
});
