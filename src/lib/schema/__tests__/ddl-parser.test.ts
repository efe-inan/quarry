import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { QuarryCrdtDoc } from '@/lib/crdt/doc';
import { QuarryPgEngine } from '@/lib/pg/engine';
import { exportPostgresDdl } from '../codegen';
import { parsePostgresDdl, SAMPLE_IMPORT_DDL } from '../ddl-parser';

describe('PostgreSQL DDL Parser & Round-Trip (real PGlite)', () => {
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

  it('parses CREATE TABLE, inline/table FKs, indexes, RLS, and policies', () => {
    const parsed = parsePostgresDdl(SAMPLE_IMPORT_DDL);
    expect(parsed.tables.map((t) => t.name)).toEqual([
      'organizations',
      'projects',
      'deployments',
    ]);
    expect(parsed.relations).toHaveLength(2);
    expect(parsed.indexes).toHaveLength(2);
    expect(parsed.policies).toHaveLength(1);
    expect(parsed.tables.find((t) => t.name === 'projects')?.rlsEnabled).toBe(true);
    expect(parsed.policies[0]?.usingExpr).toContain('org_id');
  });

  it('round-trips exported DDL through parser and mounts cleanly in real PGlite', async () => {
    const doc = new QuarryCrdtDoc();
    const orgId = doc.addTable({ name: 'orgs', x: 0, y: 0, rlsEnabled: true });
    doc.addColumn({ tableId: orgId, name: 'slug', type: 'text', nullable: false, isUnique: true });

    const projId = doc.addTable({ name: 'projects', x: 300, y: 0 });
    const orgFkId = doc.addColumn({ tableId: projId, name: 'org_id', type: 'uuid', nullable: false })!;
    const orgPkId = doc.getState().columns.find((c) => c.tableId === orgId && c.isPrimaryKey)!.id;

    doc.addRelation({
      name: 'fk_projects_org',
      sourceTableId: projId,
      sourceColumnId: orgFkId,
      targetTableId: orgId,
      targetColumnId: orgPkId,
      cardinality: '1:N',
      onDelete: 'CASCADE',
      onUpdate: 'NO ACTION',
    });

    doc.addIndex({
      tableId: projId,
      name: 'idx_projects_org_id',
      columns: ['org_id'],
      unique: false,
      method: 'btree',
    });

    doc.upsertPolicy({
      tableId: orgId,
      name: 'orgs_read',
      command: 'SELECT',
      roles: ['authenticated'],
      usingExpr: "id = NULLIF(current_setting('request.jwt.claims', true)::jsonb ->> 'tenant_id', '')::uuid",
      withCheckExpr: null,
      enabled: true,
    });

    const ddl = exportPostgresDdl(doc.getState());
    const reparsed = parsePostgresDdl(ddl);

    expect(reparsed.tables.map((t) => t.name).sort()).toEqual(['orgs', 'projects']);
    expect(reparsed.relations).toHaveLength(1);
    expect(reparsed.indexes).toHaveLength(1);
    expect(reparsed.policies).toHaveLength(1);
    expect(reparsed.tables.find((t) => t.name === 'orgs')?.rlsEnabled).toBe(true);

    const mounted = await engine.importDdl(ddl);
    expect(mounted.tables.map((t) => t.name)).toEqual(['orgs', 'projects']);
    expect(mounted.tables.find((t) => t.name === 'projects')?.foreignKeys).toHaveLength(1);
    expect(mounted.tables.find((t) => t.name === 'orgs')?.policies).toHaveLength(1);

    doc.dispose();
  });
});
