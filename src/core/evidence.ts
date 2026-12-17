import type { Evidence } from "../types/model";
import type { CognitiveFunction } from "../types/enums";

export function evidenceCounts(rows: readonly Evidence[]): Map<CognitiveFunction, number> {
  const counts = new Map<CognitiveFunction, number>();
  for (const row of rows) counts.set(row.function, (counts.get(row.function) ?? 0) + 1);
  return counts;
}

// Valid historical records can contain duplicates. An edit cannot introduce or increase them.
export function evidenceLimit(original: ReadonlyMap<CognitiveFunction, number>, fn: CognitiveFunction): number {
  return Math.max(1, original.get(fn) ?? 0);
}

export function checkEvidenceMultiplicity(rows: Evidence[], original: Evidence[] = []): void {
  const previous = evidenceCounts(original);
  for (const [fn, count] of evidenceCounts(rows)) {
    if (count > evidenceLimit(previous, fn)) throw new Error(`${fn} 已有认知功能证据。每种功能最多新增一条。`);
  }
}
