export const FREE_JASP_API_TAG = '+free JASP API use';

const HAS_FREE_JASP_TAG_RE = /\bfree\s+jasp\s+api(?:\s+use)?\b/i;

/**
 * Matches "+free JASP API use", "now +free JASP API use", "now with free JASP API use",
 * "with free JASP API use", or bare "free JASP API use" along with surrounding joiners.
 */
const STRIP_FREE_JASP_TAG_RE =
  /(?:\s*[,;·–—-]?\s*)?(?:\bnow\s+)?(?:(?:\+|with)\s*)?\bfree\s+jasp\s+api(?:\s+use)?\b\.?/gi;

export function hasFreeJaspApiTag(storyline: string | undefined | null): boolean {
  return HAS_FREE_JASP_TAG_RE.test(String(storyline || ''));
}

/**
 * Removes any "+free JASP API use" / "with free JASP API use" clause cleanly,
 * leaving the rest of the storyline intact without stray separators.
 */
export function stripFreeJaspApiTag(storyline: string | undefined | null): string {
  let cleaned = String(storyline || '')
    .replace(STRIP_FREE_JASP_TAG_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Remove dangling joiners or standalone "now" left behind when removing e.g. "now +free JASP API use"
  cleaned = cleaned
    .replace(/^[,;·–—\-+]+\s*/g, '')
    .replace(/\s*[,;·–—\-+]+$/g, '')
    .replace(/\s+\bnow$/i, '')
    .replace(/^now$/i, '')
    .trim();

  return cleaned;
}

/**
 * Ensures "+free JASP API use" is present when `hasFreeApi` is true (preserving
 * existing phrasing like "with free JASP API use" without duplication) and cleanly
 * strips it when `hasFreeApi` is false.
 */
export function syncStorylineFreeJaspTag(
  storyline: string | undefined | null,
  hasFreeApi: boolean
): string {
  const normalized = String(storyline || '').replace(/\s+/g, ' ').trim();
  if (!hasFreeApi) {
    return stripFreeJaspApiTag(normalized);
  }
  if (hasFreeJaspApiTag(normalized)) {
    return normalized;
  }
  if (!normalized) {
    return FREE_JASP_API_TAG;
  }
  // Drop trailing period/comma/semicolon before appending "+free JASP API use",
  // while keeping emoticons like ":P" or ":)" and closing parentheses intact.
  const base = normalized.replace(/[,;]+$/, '').replace(/(?<!\.)\.$/, '').trim();
  return base ? `${base} ${FREE_JASP_API_TAG}` : FREE_JASP_API_TAG;
}

/**
 * Trims a generated base storyline to a concise house-style note (without the
 * "+free JASP API use" suffix) by stripping common AI marketing boilerplate and
 * capping cleanly at a word boundary.
 */
export function compactBaseStoryline(raw: string | undefined | null, maxLen: number = 65): string {
  let text = stripFreeJaspApiTag(raw)
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!text) return '';

  // Remove trailing period for short single-clause notes (keep if multi-sentence like "Flash is dead. Long live Hydrogen")
  if (!/[.!?].+[.!?]/.test(text)) {
    text = text.replace(/\.$/, '').trim();
  }

  if (text.length <= maxLen) {
    return text;
  }

  // Prefer cutting at a natural clause boundary before falling back to word boundary
  const slice = text.slice(0, maxLen);
  const clauseCut = Math.max(
    slice.lastIndexOf('. '),
    slice.lastIndexOf(' — '),
    slice.lastIndexOf(' - '),
    slice.lastIndexOf('; '),
    slice.lastIndexOf(', ')
  );
  if (clauseCut >= 24) {
    return slice.slice(0, clauseCut).replace(/[,;.\-—]+$/, '').trim();
  }

  const wordCut = slice.lastIndexOf(' ');
  if (wordCut >= 20) {
    return slice.slice(0, wordCut).replace(/[,;.\-—]+$/, '').trim();
  }

  return slice.trim();
}
