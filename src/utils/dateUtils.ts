/**
 * Safari-safe ISO date parser (YYYY-MM-DD -> UTC midnight timestamp in ms).
 * Avoids browser-dependent Date(string) parsing quirks on Safari / WebKit.
 */
export function parseIsoDateToUtcMs(dateStr: string | null | undefined): number {
  if (!dateStr) return NaN;
  const trimmed = dateStr.trim();
  const ymd = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:$|T|\s)/);
  if (ymd) {
    const year = Number(ymd[1]);
    const month = Number(ymd[2]);
    const day = Number(ymd[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return NaN;
    const ms = Date.UTC(year, month - 1, day);
    const verify = new Date(ms);
    if (
      verify.getUTCFullYear() !== year ||
      verify.getUTCMonth() !== month - 1 ||
      verify.getUTCDate() !== day
    ) {
      return NaN;
    }
    return ms;
  }

  // Fallback for German DD.MM.YYYY if ever encountered
  const dmy = trimmed.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const year = Number(dmy[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return NaN;
    return Date.UTC(year, month - 1, day);
  }

  return NaN;
}

/**
 * Returns 'auto' when the user prefers reduced motion, otherwise 'smooth'.
 */
export function getPreferredScrollBehavior(): ScrollBehavior {
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    return 'auto';
  }
  return 'smooth';
}

/**
 * Formats an ISO release date (YYYY-MM-DD or YYYY-MM) for German (DD.MM.YYYY / MM.YYYY)
 * while keeping ISO format in English.
 */
export function formatReleaseDateLocalized(
  dateStr: string | null | undefined,
  lang: 'de' | 'en'
): string {
  if (!dateStr) return '';
  const trimmed = dateStr.trim();
  if (lang !== 'de') return trimmed;

  const ymd = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:$|T|\s)/);
  if (ymd) {
    const [, year, month, day] = ymd;
    return `${day.padStart(2, '0')}.${month.padStart(2, '0')}.${year}`;
  }

  const ym = trimmed.match(/^(\d{4})-(\d{1,2})$/);
  if (ym) {
    const [, year, month] = ym;
    return `${month.padStart(2, '0')}.${year}`;
  }

  return trimmed;
}
