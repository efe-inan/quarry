import type { PGlite } from '@electric-sql/pglite';
import { createPrng, deterministicUuid } from '../prng';
import type { PresetDefinition } from '../types';
import { insertBatch } from './shared';

const CUSTOMER_COUNT = 500;
const PRODUCT_COUNT = 200;
const ORDER_COUNT = 4000;
const ORDER_ITEM_COUNT = 10000;
const INVENTORY_LOG_COUNT = 2000;

const CATEGORIES = ['hardware', 'apparel', 'office', 'audio', 'lighting'] as const;
const ORDER_STATUSES = ['pending', 'paid', 'shipped', 'delivered', 'refunded'] as const;
const LOG_REASONS = ['restock', 'sale', 'return', 'adjustment'] as const;
const COUNTRIES = ['TR', 'DE', 'GB', 'US', 'NL', 'FR'] as const;

const ECOMMERCE_SCHEMA_SQL = `
CREATE TABLE public.customers (
  id UUID PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  country_code TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE public.products (
  id UUID PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  price_cents INTEGER NOT NULL,
  stock_qty INTEGER NOT NULL
);

CREATE TABLE public.orders (
  id UUID PRIMARY KEY,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  total_cents INTEGER NOT NULL,
  placed_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE public.order_items (
  id UUID PRIMARY KEY,
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL,
  unit_price_cents INTEGER NOT NULL
);

CREATE TABLE public.inventory_logs (
  id UUID PRIMARY KEY,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  delta INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon, authenticated;
`;

async function seedEcommerceOrders(db: PGlite): Promise<void> {
  const rng = createPrng(99123);
  const baseMs = Date.now();
  const dayMs = 86_400_000;

  const customerRows: unknown[][] = [];
  const customerIds: string[] = [];
  for (let i = 1; i <= CUSTOMER_COUNT; i += 1) {
    const id = deterministicUuid('a1000000', i);
    customerIds.push(id);
    customerRows.push([
      id,
      `customer${i}@store.example`,
      `Customer ${i}`,
      rng.pick(COUNTRIES),
      new Date(baseMs - rng.int(10, 400) * dayMs).toISOString(),
    ]);
  }

  const productRows: unknown[][] = [];
  const productIds: string[] = [];
  const productPrices: number[] = [];
  for (let i = 1; i <= PRODUCT_COUNT; i += 1) {
    const id = deterministicUuid('a2000000', i);
    const price = rng.int(12, 650) * 100;
    productIds.push(id);
    productPrices.push(price);
    productRows.push([
      id,
      `SKU-${String(i).padStart(4, '0')}`,
      `Product ${i}`,
      rng.pick(CATEGORIES),
      price,
      rng.int(0, 400),
    ]);
  }

  const orderRows: unknown[][] = [];
  const orderIds: string[] = [];
  for (let i = 1; i <= ORDER_COUNT; i += 1) {
    const id = deterministicUuid('a3000000', i);
    orderIds.push(id);
    orderRows.push([
      id,
      rng.pick(customerIds),
      rng.pick(ORDER_STATUSES),
      rng.int(25, 1900) * 100,
      new Date(baseMs - rng.int(0, 180) * dayMs).toISOString(),
    ]);
  }

  const orderItemRows: unknown[][] = [];
  for (let i = 1; i <= ORDER_ITEM_COUNT; i += 1) {
    const pIndex = rng.int(0, PRODUCT_COUNT - 1);
    orderItemRows.push([
      deterministicUuid('a4000000', i),
      orderIds[(i - 1) % ORDER_COUNT]!,
      productIds[pIndex]!,
      rng.int(1, 5),
      productPrices[pIndex]!,
    ]);
  }

  const logRows: unknown[][] = [];
  for (let i = 1; i <= INVENTORY_LOG_COUNT; i += 1) {
    const reason = rng.pick(LOG_REASONS);
    const delta = reason === 'sale' ? -rng.int(1, 8) : rng.int(1, 40);
    logRows.push([
      deterministicUuid('a5000000', i),
      rng.pick(productIds),
      delta,
      reason,
      new Date(baseMs - rng.int(0, 90) * dayMs).toISOString(),
    ]);
  }

  await insertBatch(
    db,
    'customers',
    ['id', 'email', 'full_name', 'country_code', 'created_at'],
    customerRows
  );
  await insertBatch(
    db,
    'products',
    ['id', 'sku', 'name', 'category', 'price_cents', 'stock_qty'],
    productRows
  );
  await insertBatch(
    db,
    'orders',
    ['id', 'customer_id', 'status', 'total_cents', 'placed_at'],
    orderRows
  );
  await insertBatch(
    db,
    'order_items',
    ['id', 'order_id', 'product_id', 'quantity', 'unit_price_cents'],
    orderItemRows
  );
  await insertBatch(
    db,
    'inventory_logs',
    ['id', 'product_id', 'delta', 'reason', 'created_at'],
    logRows
  );
}

export const ECOMMERCE_ORDERS_PRESET: PresetDefinition = {
  id: 'ecommerce_orders',
  name: 'E-Commerce High-Traffic Orders',
  description:
    'Retail orders schema with 16,700 rows tailored for multi-table joins, aggregations, and composite index tuning.',
  schemaSql: ECOMMERCE_SCHEMA_SQL,
  seed: seedEcommerceOrders,
  expectedRowCounts: {
    customers: 500,
    products: 200,
    orders: 4000,
    order_items: 10000,
    inventory_logs: 2000,
  },
  diagnosticQueries: [
    {
      id: 'recent-shipped-orders',
      title: 'Recent Shipped Orders Lookup',
      description: 'Filters orders by status and placed_at window without a composite index.',
      sql: `SELECT id, customer_id, status, total_cents, placed_at
FROM public.orders
WHERE status = 'shipped'
  AND placed_at >= NOW() - INTERVAL '30 days'
ORDER BY placed_at DESC;`,
      suggestedIndexSql:
        'CREATE INDEX idx_orders_status_placed_at ON public.orders (status, placed_at DESC);',
    },
    {
      id: 'category-revenue',
      title: 'Revenue by Product Category',
      description: 'Joins order_items, products, and orders for paid revenue aggregation.',
      sql: `SELECT p.category, COUNT(*)::int AS line_items, SUM(oi.quantity * oi.unit_price_cents)::bigint AS revenue_cents
FROM public.order_items oi
JOIN public.products p ON p.id = oi.product_id
JOIN public.orders o ON o.id = oi.order_id
WHERE o.status IN ('paid', 'shipped', 'delivered')
GROUP BY p.category
ORDER BY revenue_cents DESC;`,
    },
  ],
};
