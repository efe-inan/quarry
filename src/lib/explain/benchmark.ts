import type { ParsedExplainPlan } from './parser';

export interface BenchmarkDiff {
  baselineMs: number;
  currentMs: number;
  speedupFactor: number;
  timeSavedMs: number;
  timeSavedPct: number;
  baselineBlocks: number;
  currentBlocks: number;
  blocksReduced: number;
  blocksReducedPct: number;
  baselineScan: string;
  currentScan: string;
  switchedToIndex: boolean;
  newIndexesUsed: string[];
}

export function compareBenchmarks(
  baselineA: ParsedExplainPlan,
  runB: ParsedExplainPlan
): BenchmarkDiff {
  const baselineMs = Math.max(baselineA.executionTimeMs, 0.001);
  const currentMs = Math.max(runB.executionTimeMs, 0.001);
  const speedupFactor = baselineMs / currentMs;
  const timeSavedMs = baselineA.executionTimeMs - runB.executionTimeMs;
  const timeSavedPct =
    baselineA.executionTimeMs > 0
      ? (timeSavedMs / baselineA.executionTimeMs) * 100
      : 0;

  const baselineBlocks = baselineA.totalSharedBlocks;
  const currentBlocks = runB.totalSharedBlocks;
  const blocksReduced = baselineBlocks - currentBlocks;
  const blocksReducedPct =
    baselineBlocks > 0 ? (blocksReduced / baselineBlocks) * 100 : 0;

  const baseIdxSet = new Set(baselineA.usedIndexes);
  const newIndexesUsed = runB.usedIndexes.filter((idx) => !baseIdxSet.has(idx));
  const switchedToIndex =
    baselineA.primaryScanType === 'Seq Scan' &&
    runB.primaryScanType.includes('Index');

  return {
    baselineMs: baselineA.executionTimeMs,
    currentMs: runB.executionTimeMs,
    speedupFactor,
    timeSavedMs,
    timeSavedPct,
    baselineBlocks,
    currentBlocks,
    blocksReduced,
    blocksReducedPct,
    baselineScan: baselineA.primaryScanType,
    currentScan: runB.primaryScanType,
    switchedToIndex,
    newIndexesUsed,
  };
}
