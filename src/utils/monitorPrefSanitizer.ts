import type { ManualRowMapping } from '../types/integrityMonitor';

const MAX_PREF_STRING_LEN = 160;
const MAX_PREF_ITEMS = 500;
const FORBIDDEN_MAP_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function sanitizeIgnoredIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const clean = String(item || '').trim();
    if (clean && clean.length <= MAX_PREF_STRING_LEN && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
      if (out.length >= MAX_PREF_ITEMS) break;
    }
  }
  return out;
}

export function sanitizeManualMappings(raw: unknown): Record<string, ManualRowMapping> {
  const out: Record<string, ManualRowMapping> = Object.create(null);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [rawKey, v] of Object.entries(raw as Record<string, unknown>)) {
    const k = String(rawKey || '').trim().slice(0, MAX_PREF_STRING_LEN);
    if (!k || FORBIDDEN_MAP_KEYS.has(k)) continue;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const rec = v as Partial<ManualRowMapping>;
      if (
        typeof rec.sheetRowNumber === 'number' &&
        Number.isInteger(rec.sheetRowNumber) &&
        rec.sheetRowNumber >= 2 &&
        rec.sheetRowNumber <= 100_000
      ) {
        const cleanModelId =
          typeof rec.matchedModelId === 'string'
            ? rec.matchedModelId.trim().slice(0, MAX_PREF_STRING_LEN)
            : '';
        const cleanDisplayName =
          typeof rec.matchedDisplayName === 'string'
            ? rec.matchedDisplayName.trim().slice(0, MAX_PREF_STRING_LEN)
            : '';
        out[k] = {
          sheetRowNumber: rec.sheetRowNumber,
          ...(cleanModelId ? { matchedModelId: cleanModelId } : {}),
          ...(cleanDisplayName ? { matchedDisplayName: cleanDisplayName } : {}),
        };
        if (Object.keys(out).length >= MAX_PREF_ITEMS) break;
      }
    }
  }
  return out;
}

export function formatExactScore(val: number, minDecimals?: number): string {
  const str = String(val);
  if (typeof minDecimals === 'number' && minDecimals > 0) {
    const dot = str.indexOf('.');
    const curDec = dot !== -1 ? str.length - dot - 1 : 0;
    if (curDec < minDecimals) {
      return val.toFixed(minDecimals);
    }
  }
  return str;
}
