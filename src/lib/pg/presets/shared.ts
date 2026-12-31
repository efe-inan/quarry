import type { PGlite } from '@electric-sql/pglite';

export const BOOTSTRAP_ROLES_SQL = `
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO anon, authenticated;
`;

export function quoteIdent(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

/**
 * Inserts rows in parameterized multi-row batches, staying well below
 * PostgreSQL's 65,535 bind-parameter limit per statement.
 */
export async function insertBatch(
  db: PGlite,
  table: string,
  columns: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<unknown>>,
  maxBatchRows = 500
): Promise<void> {
  if (rows.length === 0) return;

  const colCount = columns.length;
  const safeBatchSize = Math.max(1, Math.min(maxBatchRows, Math.floor(60000 / colCount)));
  const quotedTable = quoteIdent(table);
  const quotedCols = columns.map(quoteIdent).join(', ');

  for (let offset = 0; offset < rows.length; offset += safeBatchSize) {
    const chunk = rows.slice(offset, offset + safeBatchSize);
    const params: unknown[] = [];
    const valueTuples: string[] = [];

    for (let r = 0; r < chunk.length; r += 1) {
      const row = chunk[r]!;
      const placeholders: string[] = [];
      for (let c = 0; c < colCount; c += 1) {
        params.push(row[c]);
        placeholders.push(`$${params.length}`);
      }
      valueTuples.push(`(${placeholders.join(', ')})`);
    }

    const sql = `INSERT INTO public.${quotedTable} (${quotedCols}) VALUES ${valueTuples.join(', ')};`;
    await db.query(sql, params);
  }
}
