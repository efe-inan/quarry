import type { PGlite } from '@electric-sql/pglite';
import { ACME_TENANT_ID, GLOBEX_TENANT_ID } from '../personas';
import { createPrng, deterministicUuid } from '../prng';
import type { PresetDefinition } from '../types';
import { insertBatch } from './shared';

const TENANT_COUNT = 25;
const USERS_PER_TENANT = 10;
const INVOICES_PER_TENANT = 100;
const EVENTS_PER_TENANT = 400;

const TENANT_NAMES = [
  'Acme Corp',
  'Globex Industries',
  'Initech Systems',
  'Soylent Cloud',
  'Umbrella Data',
  'Stark Labs',
  'Wayne Logistics',
  'Hooli Compute',
  'Massive Dynamic',
  'Cyberdyne Ops',
  'Tyrell Analytics',
  'Aperture Science',
  'Black Mesa',
  'Wonka Goods',
  'Northwind Trade',
  'Contoso Energy',
  'Fabrikam Retail',
  'Kestrel Health',
  'Meridian Rail',
  'Quasar Bio',
  'Solstice Solar',
  'Vanguard Freight',
  'Stratos Security',
  'Boreal Telecom',
  'Cinder Robotics',
] as const;

const PLANS = ['starter', 'growth', 'enterprise'] as const;
const INVOICE_STATUSES = ['paid', 'paid', 'paid', 'open', 'overdue', 'draft'] as const;
const EVENT_TYPES = [
  'api_request',
  'webhook_delivery',
  'query_exec',
  'export_job',
  'auth_token',
] as const;
const REGIONS = ['eu-central-1', 'us-east-1', 'us-west-2', 'ap-southeast-1'] as const;

const SAAS_BILLING_SCHEMA_SQL = `
CREATE TABLE public.tenants (
  id UUID PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  plan TEXT NOT NULL,
  region TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE public.users (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE public.subscriptions (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  plan TEXT NOT NULL,
  status TEXT NOT NULL,
  monthly_cents INTEGER NOT NULL,
  current_period_end TIMESTAMPTZ NOT NULL
);

CREATE TABLE public.invoices (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  subscription_id UUID NOT NULL REFERENCES public.subscriptions(id) ON DELETE CASCADE,
  invoice_number TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  due_date TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE public.usage_events (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  latency_ms INTEGER NOT NULL,
  region TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon, authenticated;

-- Real PostgreSQL Row-Level Security policies
ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usage_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenants_isolation ON public.tenants
  FOR SELECT TO authenticated
  USING (id = NULLIF(current_setting('request.jwt.claims', true)::jsonb ->> 'tenant_id', '')::uuid);

CREATE POLICY users_isolation ON public.users
  FOR SELECT TO authenticated
  USING (tenant_id = NULLIF(current_setting('request.jwt.claims', true)::jsonb ->> 'tenant_id', '')::uuid);

CREATE POLICY subscriptions_isolation ON public.subscriptions
  FOR SELECT TO authenticated
  USING (tenant_id = NULLIF(current_setting('request.jwt.claims', true)::jsonb ->> 'tenant_id', '')::uuid);

CREATE POLICY invoices_role_scoped_read ON public.invoices
  FOR SELECT TO authenticated
  USING (
    tenant_id = NULLIF(current_setting('request.jwt.claims', true)::jsonb ->> 'tenant_id', '')::uuid
    AND (
      (current_setting('request.jwt.claims', true)::jsonb ->> 'role') = 'owner'
      OR status = 'paid'
    )
  );

CREATE POLICY usage_events_isolation ON public.usage_events
  FOR SELECT TO authenticated
  USING (tenant_id = NULLIF(current_setting('request.jwt.claims', true)::jsonb ->> 'tenant_id', '')::uuid);
`;

async function seedSaasBilling(db: PGlite): Promise<void> {
  const rng = createPrng(42026);
  const baseMs = Date.now();
  const dayMs = 86_400_000;

  const tenantIds: string[] = [];
  const tenantRows: unknown[][] = [];

  for (let i = 0; i < TENANT_COUNT; i += 1) {
    const id =
      i === 0
        ? ACME_TENANT_ID
        : i === 1
          ? GLOBEX_TENANT_ID
          : deterministicUuid('10000000', i + 1);
    tenantIds.push(id);
    const name = TENANT_NAMES[i] ?? `Tenant ${i + 1}`;
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    tenantRows.push([
      id,
      slug,
      name,
      rng.pick(PLANS),
      rng.pick(REGIONS),
      new Date(baseMs - rng.int(120, 420) * dayMs).toISOString(),
    ]);
  }

  const userRows: unknown[][] = [];
  const userIdsByTenant: string[][] = [];
  const subRows: unknown[][] = [];
  const subIdsByTenant: string[][] = [];

  let userSeq = 1;
  let subSeq = 1;

  for (let t = 0; t < TENANT_COUNT; t += 1) {
    const tenantId = tenantIds[t]!;
    const slug = String(tenantRows[t]![1]);
    const tUsers: string[] = [];
    const tSubs: string[] = [];

    for (let u = 0; u < USERS_PER_TENANT; u += 1) {
      const uid = deterministicUuid('20000000', userSeq);
      const sid = deterministicUuid('30000000', subSeq);
      const role = u === 0 ? 'owner' : 'member';
      tUsers.push(uid);
      tSubs.push(sid);

      userRows.push([
        uid,
        tenantId,
        `user${u + 1}@${slug}.example`,
        `${role === 'owner' ? 'Owner' : 'Engineer'} ${u + 1} (${TENANT_NAMES[t]})`,
        role,
        new Date(baseMs - rng.int(30, 360) * dayMs).toISOString(),
      ]);

      const plan = rng.pick(PLANS);
      const monthlyCents = plan === 'enterprise' ? 49900 : plan === 'growth' ? 14900 : 4900;
      subRows.push([
        sid,
        tenantId,
        uid,
        plan,
        u % 7 === 0 ? 'past_due' : 'active',
        monthlyCents,
        new Date(baseMs + rng.int(1, 30) * dayMs).toISOString(),
      ]);

      userSeq += 1;
      subSeq += 1;
    }

    userIdsByTenant.push(tUsers);
    subIdsByTenant.push(tSubs);
  }

  const invoiceRows: unknown[][] = [];
  let invoiceSeq = 1;

  for (let t = 0; t < TENANT_COUNT; t += 1) {
    const tenantId = tenantIds[t]!;
    const tSubs = subIdsByTenant[t]!;

    for (let inv = 0; inv < INVOICES_PER_TENANT; inv += 1) {
      const status =
        inv < 55
          ? 'paid'
          : inv < 75
            ? 'open'
            : inv < 90
              ? 'overdue'
              : rng.pick(INVOICE_STATUSES);
      const createdDaysAgo = rng.int(1, 180);
      invoiceRows.push([
        deterministicUuid('40000000', invoiceSeq),
        tenantId,
        rng.pick(tSubs),
        `INV-${String(invoiceSeq).padStart(6, '0')}`,
        status,
        rng.int(49, 980) * 100,
        new Date(baseMs - (createdDaysAgo - 30) * dayMs).toISOString(),
        new Date(baseMs - createdDaysAgo * dayMs).toISOString(),
      ]);
      invoiceSeq += 1;
    }
  }

  const usageRows: unknown[][] = [];
  let eventSeq = 1;

  for (let t = 0; t < TENANT_COUNT; t += 1) {
    const tenantId = tenantIds[t]!;
    const tUsers = userIdsByTenant[t]!;

    for (let e = 0; e < EVENTS_PER_TENANT; e += 1) {
      const ageMs = rng.int(0, 90 * dayMs);
      usageRows.push([
        deterministicUuid('50000000', eventSeq),
        tenantId,
        rng.pick(tUsers),
        rng.pick(EVENT_TYPES),
        rng.int(1, 50),
        rng.int(4, 340),
        rng.pick(REGIONS),
        new Date(baseMs - ageMs).toISOString(),
      ]);
      eventSeq += 1;
    }
  }

  await insertBatch(db, 'tenants', ['id', 'slug', 'name', 'plan', 'region', 'created_at'], tenantRows);
  await insertBatch(
    db,
    'users',
    ['id', 'tenant_id', 'email', 'full_name', 'role', 'created_at'],
    userRows
  );
  await insertBatch(
    db,
    'subscriptions',
    ['id', 'tenant_id', 'user_id', 'plan', 'status', 'monthly_cents', 'current_period_end'],
    subRows
  );
  await insertBatch(
    db,
    'invoices',
    [
      'id',
      'tenant_id',
      'subscription_id',
      'invoice_number',
      'status',
      'amount_cents',
      'due_date',
      'created_at',
    ],
    invoiceRows
  );
  await insertBatch(
    db,
    'usage_events',
    ['id', 'tenant_id', 'user_id', 'event_type', 'quantity', 'latency_ms', 'region', 'created_at'],
    usageRows
  );
}

export const SAAS_BILLING_PRESET: PresetDefinition = {
  id: 'saas_billing',
  name: 'SaaS Multi-Tenant Billing',
  description:
    'Multi-tenant billing schema with 13,025 rows, intentionally unindexed hot queries, and live PostgreSQL RLS policies.',
  schemaSql: SAAS_BILLING_SCHEMA_SQL,
  seed: seedSaasBilling,
  expectedRowCounts: {
    tenants: 25,
    users: 250,
    subscriptions: 250,
    invoices: 2500,
    usage_events: 10000,
  },
  diagnosticQueries: [
    {
      id: 'hot-usage-events',
      title: 'Unindexed Tenant Usage Lookup',
      description: 'Filters 10,000 usage_events rows by tenant, event type, and recent window.',
      sql: `SELECT id, event_type, quantity, latency_ms, created_at
FROM public.usage_events
WHERE tenant_id = '${ACME_TENANT_ID}'
  AND event_type = 'webhook_delivery'
  AND created_at >= NOW() - INTERVAL '14 days'
ORDER BY created_at DESC;`,
      suggestedIndexSql:
        'CREATE INDEX idx_usage_events_tenant_type_created ON public.usage_events (tenant_id, event_type, created_at DESC);',
    },
    {
      id: 'overdue-invoices-join',
      title: 'Overdue Invoices Join',
      description: 'Joins invoices and tenants to locate overdue balances above $250.',
      sql: `SELECT i.invoice_number, t.name AS tenant_name, i.status, i.amount_cents, i.due_date
FROM public.invoices i
JOIN public.tenants t ON t.id = i.tenant_id
WHERE i.tenant_id = '${ACME_TENANT_ID}'
  AND i.status = 'overdue'
  AND i.amount_cents >= 25000
ORDER BY i.due_date ASC;`,
      suggestedIndexSql:
        'CREATE INDEX idx_invoices_tenant_status_due ON public.invoices (tenant_id, status, due_date ASC);',
    },
    {
      id: 'usage-aggregation',
      title: 'Tenant Usage Aggregation',
      description: 'Aggregates quantity and p95-like max latency grouped by event type.',
      sql: `SELECT event_type, COUNT(*)::int AS events, SUM(quantity)::int AS total_units, AVG(latency_ms)::int AS avg_latency_ms
FROM public.usage_events
WHERE tenant_id = '${ACME_TENANT_ID}'
GROUP BY event_type
ORDER BY events DESC;`,
    },
  ],
};
