/**
 * Validates that a dynamic URL string uses an explicit http: or https: scheme.
 * Blocks javascript:, data:, vbscript:, and malformed URLs before rendering in href attributes.
 */
export function toSafeHttpUrl(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}
