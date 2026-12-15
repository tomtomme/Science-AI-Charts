export interface SheetFingerprintSnapshot {
  id: string;
  sheetRowNumber: number;
  displayName?: string;
  name?: string;
  aaModelName?: string;
}

function fnv1a32(input: string, seed: number): string {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * Computes a fast, deterministic fingerprint of the Sheet's model rows (row numbers, IDs, names,
 * and optional Column AH AA-model-name overrides). Identical in browser and Node so cached
 * monitor reports automatically re-diff whenever rows are added, deleted, renamed, or re-mapped.
 */
export function computeSheetSnapshotsFingerprint(
  snapshots: ReadonlyArray<SheetFingerprintSnapshot>
): string {
  const parts: string[] = new Array(snapshots.length);
  for (let i = 0; i < snapshots.length; i++) {
    const s = snapshots[i];
    parts[i] = `${s.sheetRowNumber}|${s.id}|${s.displayName ?? ''}|${s.name ?? ''}|${s.aaModelName ?? ''}`;
  }
  const payload = parts.join('\n');
  const h1 = fnv1a32(payload, 0x811c9dc5);
  const h2 = fnv1a32(`${snapshots.length}\n${payload}`, 0x9e3779b1);
  return `v1:${snapshots.length}:${h1}${h2}`;
}
