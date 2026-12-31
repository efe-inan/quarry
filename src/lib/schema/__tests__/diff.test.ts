import { describe, expect, it } from 'vitest';
import { QuarryCrdtDoc } from '@/lib/crdt/doc';
import { computeMigrationDiff } from '../diff';

describe('computeMigrationDiff', () => {
  it('flags additive changes as safe and destructive changes with explicit warnings', () => {
    const doc = new QuarryCrdtDoc();
    const usersId = doc.addTable({ name: 'users', x: 0, y: 0 });
    const scoreId = doc.addColumn({ tableId: usersId, name: 'score', type: 'bigint', nullable: true })!;
    const legacyId = doc.addColumn({ tableId: usersId, name: 'legacy_code', type: 'text', nullable: true })!;
    const tempId = doc.addTable({ name: 'temp_notes', x: 300, y: 0 });

    const v1 = doc.saveSnapshot('v1');

    // Safe additive changes
    doc.addTable({ name: 'sessions', x: 600, y: 0, rlsEnabled: true });
    doc.addColumn({ tableId: usersId, name: 'bio', type: 'text', nullable: true });

    const additiveDiff = computeMigrationDiff(v1, doc.getState());
    expect(additiveDiff.hasChanges).toBe(true);
    expect(additiveDiff.destructiveCount).toBe(0);
    expect(additiveDiff.sql).toContain('CREATE TABLE "public"."sessions"');
    expect(additiveDiff.sql).toContain('ADD COLUMN "bio" text');

    // Destructive changes
    doc.updateColumn(scoreId, { type: 'integer', nullable: false });
    doc.deleteColumn(legacyId);
    doc.deleteTable(tempId);

    const destructiveDiff = computeMigrationDiff(v1, doc.getState());
    expect(destructiveDiff.destructiveCount).toBeGreaterThanOrEqual(4);
    expect(destructiveDiff.changes.find((c) => c.kind === 'drop_table')?.destructive).toBe(true);
    expect(destructiveDiff.changes.find((c) => c.kind === 'drop_column')?.destructive).toBe(true);
    expect(destructiveDiff.changes.find((c) => c.kind === 'alter_column_type')?.destructive).toBe(true);
    expect(destructiveDiff.changes.find((c) => c.kind === 'alter_column_nullable')?.destructive).toBe(true);

    doc.dispose();
  });
});
