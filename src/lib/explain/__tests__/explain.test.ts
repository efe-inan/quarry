import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { QuarryPgEngine } from '@/lib/pg/engine';
import { SAAS_BILLING_PRESET } from '@/lib/pg/presets/saas-billing';
import { detectBottlenecks } from '../advisor';
import { compareBenchmarks } from '../benchmark';
import { parseExplainResult } from '../parser';

describe('EXPLAIN Analyzer, Bottleneck Advisor & Benchmark Diff', () => {
  let db: PGlite;
  let engine: QuarryPgEngine;

  beforeAll(async () => {
    db = new PGlite();
    await db.waitReady;
    engine = new QuarryPgEngine(db);
    await engine.boot('saas_billing');
  });

  afterAll(async () => {
    await db.close();
  });

  it('executes advisor-generated B-Tree index in real PGlite and proves Index Scan speedup', async () => {
    const hotQuery = SAAS_BILLING_PRESET.diagnosticQueries[0]!;

    const rawBefore = await engine.explain({ sql: hotQuery.sql });
    const planBefore = parseExplainResult(rawBefore);

    expect(planBefore.primaryScanType).toBe('Seq Scan');
    expect(planBefore.heatByTable.usage_events).toBeDefined();

    const advice = detectBottlenecks(planBefore);
    const seqAdvice = advice.find(
      (a) => a.kind === 'seq_scan' && a.tableName === 'usage_events' && a.suggestedIndexSql
    );
    expect(seqAdvice).toBeDefined();

    // Execute the exact SQL emitted by the bottleneck detector (not hardcoded).
    await engine.applyDdl({
      statements: [seqAdvice!.suggestedIndexSql!],
      runAnalyze: true,
    });

    const rawAfter = await engine.explain({ sql: hotQuery.sql });
    const planAfter = parseExplainResult(rawAfter);
    const diff = compareBenchmarks(planBefore, planAfter);

    expect(diff.switchedToIndex).toBe(true);
    expect(diff.blocksReduced).toBeGreaterThan(0);
    expect(planAfter.usedIndexes).toContain(seqAdvice!.suggestedIndex!.indexName);
  });

  it('computes recursive self-time, estimation drift, disk sort, and nested loop flags', () => {
    const synthetic = parseExplainResult({
      rawSql: 'SELECT * FROM orders',
      planningTimeMs: 0.4,
      executionTimeMs: 120,
      planJson: [
        {
          'Planning Time': 0.4,
          'Execution Time': 120,
          Plan: {
            'Node Type': 'Sort',
            'Sort Key': ['created_at DESC'],
            'Sort Method': 'external merge Disk',
            'Sort Space Type': 'Disk',
            'Plan Rows': 10,
            'Actual Rows': 2500,
            'Actual Total Time': 115,
            'Actual Loops': 1,
            'Shared Hit Blocks': 12,
            'Shared Read Blocks': 8,
            Plans: [
              {
                'Node Type': 'Nested Loop',
                'Plan Rows': 10,
                'Actual Rows': 2500,
                'Actual Total Time': 60,
                'Actual Loops': 100,
                'Shared Hit Blocks': 40,
                'Shared Read Blocks': 0,
                Plans: [
                  {
                    'Node Type': 'Seq Scan',
                    'Relation Name': 'order_items',
                    Filter: "(status = 'open'::text)",
                    'Rows Removed by Filter': 1200,
                    'Plan Rows': 10,
                    'Actual Rows': 25,
                    'Actual Total Time': 0.4,
                    'Actual Loops': 100,
                    'Shared Hit Blocks': 400,
                    'Shared Read Blocks': 0,
                  },
                ],
              },
            ],
          },
        },
      ],
    });

    const sortNode = synthetic.root;
    expect(sortNode.hasEstimationDrift).toBe(true);
    expect(sortNode.selfTimeMs).toBe(0); // capped at 0 because child loops exceed parent total

    const advice = detectBottlenecks(synthetic);
    expect(advice.some((a) => a.kind === 'disk_sort')).toBe(true);
    expect(advice.some((a) => a.kind === 'nested_loop' && a.tableName === 'order_items')).toBe(
      true
    );
    expect(advice.some((a) => a.kind === 'row_drift')).toBe(true);
  });
});
