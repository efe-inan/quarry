import { describe, expect, it } from 'vitest';
import { QuarryCrdtDoc } from '@/lib/crdt/doc';
import {
  exportDrizzleSchema,
  exportJsonSnapshot,
  exportMermaidEr,
  exportPrismaSchema,
} from '../codegen';

describe('Schema Codegen Exporters', () => {
  it('emits valid Drizzle ORM, Prisma, Mermaid ER, and JSON exports', () => {
    const doc = new QuarryCrdtDoc();
    const accountsId = doc.addTable({ name: 'accounts', x: 0, y: 0 });
    doc.addColumn({ tableId: accountsId, name: 'email', type: 'text', nullable: false, isUnique: true });

    const billsId = doc.addTable({ name: 'billing_items', x: 300, y: 0 });
    const accountFkId = doc.addColumn({
      tableId: billsId,
      name: 'account_id',
      type: 'uuid',
      nullable: false,
    })!;
    doc.addColumn({ tableId: billsId, name: 'amount_cents', type: 'integer', nullable: false });

    const accPkId = doc.getState().columns.find((c) => c.tableId === accountsId && c.isPrimaryKey)!.id;
    doc.addRelation({
      name: 'fk_billing_account',
      sourceTableId: billsId,
      sourceColumnId: accountFkId,
      targetTableId: accountsId,
      targetColumnId: accPkId,
      cardinality: '1:N',
      onDelete: 'CASCADE',
      onUpdate: 'NO ACTION',
    });
    doc.addIndex({
      tableId: billsId,
      name: 'idx_billing_account',
      columns: ['account_id'],
      unique: false,
      method: 'btree',
    });

    const state = doc.getState();

    const drizzle = exportDrizzleSchema(state);
    expect(drizzle).toContain("from 'drizzle-orm/pg-core'");
    expect(drizzle).toContain("pgTable('accounts'");
    expect(drizzle).toContain('.primaryKey()');
    expect(drizzle).toContain('.references(() => accounts.id)');
    expect(drizzle).toContain("index('idx_billing_account').on(table.accountId)");

    const prisma = exportPrismaSchema(state);
    expect(prisma).toContain('model Accounts {');
    expect(prisma).toContain('model BillingItems {');
    expect(prisma).toContain('@id');
    expect(prisma).toContain('@unique');
    expect(prisma).toContain('@relation(fields: [accountId], references: [id])');
    expect(prisma).toContain('@@index([accountId], map: "idx_billing_account")');

    const mermaid = exportMermaidEr(state);
    expect(mermaid).toContain('erDiagram');
    expect(mermaid).toContain('accounts ||--o{ billing_items : "fk_billing_account"');

    const json = JSON.parse(exportJsonSnapshot(state)) as {
      format: string;
      tables: unknown[];
    };
    expect(json.format).toBe('quarry-schema-v1');
    expect(json.tables).toHaveLength(2);

    doc.dispose();
  });
});
