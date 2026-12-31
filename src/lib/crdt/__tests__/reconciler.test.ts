import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { QuarryPgEngine } from '@/lib/pg/engine';
import { QuarryCrdtDoc } from '../doc';
import { compileSchemaDelta } from '../reconciler';

describe('compileSchemaDelta (verified against real PGlite)', () => {
  let db: PGlite;
  let engine: QuarryPgEngine;

  beforeAll(async () => {
    db = new PGlite();
    await db.waitReady;
    engine = new QuarryPgEngine(db);
    await engine.boot('blank');
  });

  afterAll(async () => {
    await db.close();
  });

  it('compiles and executes table, column, FK, index, and RLS transitions cleanly', async () => {
    const crdt = new QuarryCrdtDoc();
    let prev = crdt.getState();

    // 1. Add two tables with columns, FK, index, and RLS
    const orgId = crdt.addTable({ name: 'orgs', x: 72, y: 72, rlsEnabled: true });
    crdt.addColumn({ tableId: orgId, name: 'name', type: 'text', nullable: false });

    const taskId = crdt.addTable({ name: 'tasks', x: 400, y: 72 });
    const orgRefColId = crdt.addColumn({
      tableId: taskId,
      name: 'org_id',
      type: 'uuid',
      nullable: false,
    })!;
    crdt.addColumn({ tableId: taskId, name: 'status', type: 'text', nullable: false });

    const orgPkColId = crdt
      .getState()
      .columns.find((c) => c.tableId === orgId && c.isPrimaryKey)!.id;

    crdt.addRelation({
      name: 'fk_tasks_org',
      sourceTableId: taskId,
      sourceColumnId: orgRefColId,
      targetTableId: orgId,
      targetColumnId: orgPkColId,
      cardinality: '1:N',
      onDelete: 'CASCADE',
      onUpdate: 'NO ACTION',
    });

    const idxId = crdt.addIndex({
      tableId: taskId,
      name: 'idx_tasks_org_status',
      columns: ['org_id', 'status'],
      unique: false,
      method: 'btree',
    });

    let next = crdt.getState();
    let statements = compileSchemaDelta(prev, next);
    expect(statements.length).toBeGreaterThan(0);

    let res = await engine.applyDdl({ statements, runAnalyze: true });
    expect(res.stats.tables.map((t) => t.name)).toEqual(['orgs', 'tasks']);
    const tasksTable = res.stats.tables.find((t) => t.name === 'tasks')!;
    expect(tasksTable.foreignKeys).toHaveLength(1);
    expect(tasksTable.indexes.some((i) => i.name === 'idx_tasks_org_status')).toBe(true);
    expect(res.stats.tables.find((t) => t.name === 'orgs')?.rlsEnabled).toBe(true);

    // 2. Drop index, rename table, toggle RLS
    prev = next;
    crdt.deleteIndex(idxId);
    crdt.updateTable(taskId, { name: 'work_items', rlsEnabled: true });

    next = crdt.getState();
    statements = compileSchemaDelta(prev, next);
    res = await engine.applyDdl({ statements, runAnalyze: true });

    expect(res.stats.tables.map((t) => t.name)).toEqual(['orgs', 'work_items']);
    const workItems = res.stats.tables.find((t) => t.name === 'work_items')!;
    expect(workItems.rlsEnabled).toBe(true);
    expect(workItems.indexes.some((i) => i.name === 'idx_tasks_org_status')).toBe(false);

    // 3. Drop table
    prev = next;
    crdt.deleteTable(taskId);
    next = crdt.getState();
    statements = compileSchemaDelta(prev, next);
    res = await engine.applyDdl({ statements, runAnalyze: true });
    expect(res.stats.tables.map((t) => t.name)).toEqual(['orgs']);

    crdt.dispose();
  });
});
