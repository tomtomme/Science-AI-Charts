/**
 * Price formatting and whole-number rounding helpers.
 * Ensures all USD ($) and EUR (€) amounts across the app display rounded whole currency units
 * and eliminates psychological "-1" pricing endings (e.g. 99€ -> 100€, $199 -> $200, 219€ -> 220€).
 */

function roundCurrencyNumber(num: number): number {
  if (!Number.isFinite(num)) return num;
  const rounded = Math.round(num);
  // Eliminate psychological "-1" marketing endings (9, 19, 29, ..., 99, 199, 219, ...)
  if (rounded >= 9 && rounded % 10 === 9) {
    return rounded + 1;
  }
  return rounded;
}

function roundNumericToken(rawNum: string): string {
  const normalized = rawNum.replace(',', '.');
  const num = parseFloat(normalized);
  if (!Number.isFinite(num)) return rawNum;
  return String(roundCurrencyNumber(num));
}

function normalizeCurrencyRanges(text: string): string {
  let out = text;
  // Normalize same-currency slash/dash ranges (e.g. "$100 / $200" -> "$100-200", "90€ / 180€" -> "90-180€")
  out = out.replace(
    /\$\s*(\d+)\s*(?:\/|[-–—])\s*\$\s*(\d+)(\+?)/g,
    (_m, a, b, plus) => `$${a}-${b}${plus || ''}`
  );
  out = out.replace(
    /(\d+)\s*€\s*(?:\/|[-–—])\s*(\d+)\s*€(\+?)/g,
    (_m, a, b, plus) => `${a}-${b}€${plus || ''}`
  );
  out = out.replace(
    /(\d+)\s*\/\s*(\d+)\s*€(\+?)/g,
    (_m, a, b, plus) => `${a}-${b}€${plus || ''}`
  );
  out = out.replace(
    /\$\s*(\d+)\s*\/\s*(\d+)(\+?)/g,
    (_m, a, b, plus) => `$${a}-${b}${plus || ''}`
  );
  return out;
}

export function roundCurrencyString(raw: string | undefined | null): string {
  if (!raw) return '';
  const trimmed = String(raw).trim();
  if (!trimmed) return '';

  const hasCurrencyMarker = /[$€]|\b(?:usd|eur|dolar|dollar|euro)s?\b/i.test(trimmed);
  const isPurePriceExpr =
    hasCurrencyMarker &&
    /^[\s~≈<>+\-–—$€0-9.,/]+(?:\s*(?:usd|eur|dolar|dollar|euro)s?)?$/i.test(trimmed);

  if (isPurePriceExpr) {
    const rounded = trimmed.replace(/\d+(?:[.,]\d{1,2})?\b/g, (numStr) =>
      roundNumericToken(numStr)
    );
    return normalizeCurrencyRanges(rounded);
  }

  return roundCurrencyTokensInText(trimmed);
}

export function roundCurrencyTokensInText(text: string | undefined | null): string {
  if (!text) return '';
  let out = String(text);

  // Prefix currency tokens & optional range: $4.99, $99, $99-199, ~€99, $17.50-19.99
  out = out.replace(
    /([$€]\s*~?\s*)(\d+(?:[.,]\d{1,2})?)(\s*[-–—]\s*\d+(?:[.,]\d{1,2})?)?\b/g,
    (_m, prefix, headNum, rangeTail) => {
      const roundedHead = roundNumericToken(headNum);
      const roundedTail = rangeTail
        ? String(rangeTail).replace(/\d+(?:[.,]\d{1,2})?/g, (n) => roundNumericToken(n))
        : '';
      return `${prefix}${roundedHead}${roundedTail}`;
    }
  );

  // Suffix currency tokens & optional range: 4.99€, 99€, 99-219€, 19.99 USD
  out = out.replace(
    /\b(\d+(?:[.,]\d{1,2})?(?:\s*[-–—]\s*\d+(?:[.,]\d{1,2})?)?)(\s*(?:€|\$|\b(?:eur|usd|euro|dollar|dolar)s?\b))/gi,
    (_m, numExpr, suffix) => {
      const roundedExpr = String(numExpr).replace(/\d+(?:[.,]\d{1,2})?/g, (n) =>
        roundNumericToken(n)
      );
      return `${roundedExpr}${suffix}`;
    }
  );

  return normalizeCurrencyRanges(out);
}

/**
 * Returns true if a price cell explicitly indicates a free tier with an optional starter range
 * (e.g. "0-8€", "$0-8", "0-18€", "$0-20", "0€", "$0", "free", "gratis").
 */
export function isFreeStarterPriceValue(raw: string | undefined | null): boolean {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return false;
  return (
    /^(?:[~≈]\s*)?(?:[$€£¥]\s*)?0(?:\s*[-–—]\s*\d+(?:[.,]\d+)?)?(?:\s*[€$£¥])?$/i.test(trimmed) ||
    /^(?:free|gratis|kostenlos)\b/i.test(trimmed)
  );
}

/**
 * Returns true if a single regional price cell contains a positive paid subscription price
 * (e.g. "23€", "$20", "14-22€", "$100-500", "no chat, 50 bucks for coders"),
 * excluding empty cells, "US only" markers without a number, and free-starter ranges ("0-8€", "$0-5").
 */
export function isPaidPriceValue(raw: string | undefined | null): boolean {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return false;
  if (isFreeStarterPriceValue(trimmed)) return false;
  return (
    /(?:^|[^\d.,])[1-9]\d*(?:[.,]\d+)?\s*(?:[-–—]\s*\d+(?:[.,]\d+)?)?\s*[€$£¥]/.test(trimmed) ||
    /[€$£¥]\s*[1-9]\d*/.test(trimmed) ||
    /\b[1-9]\d*(?:[.,]\d+)?\s*(?:bucks|usd|eur|euro|euros|dollar|dollars)\b/i.test(trimmed)
  );
}

/**
 * Determines whether a model requires a paid subscription based strictly on its DE/US price cells
 * (Columns T & U) rather than legacy "paid" text in the chat-link column or manual badges.
 */
export function hasPaidChatPrice(
  priceDe?: string | null,
  priceUs?: string | null
): boolean {
  return isPaidPriceValue(priceDe) || isPaidPriceValue(priceUs);
}

/**
 * Returns true if a DE/US price cell explicitly marks a model as paid-API-only or legacy/discontinued
 * without a current monthly chat subscription price (e.g. "API", "nur API", "API only", "Legacy", "eingestellt").
 * Cells containing an actual currency amount (e.g. "API 50€") are handled by hasPaidChatPrice instead.
 */
export function isExplicitApiOrLegacyPriceMarker(
  priceDe?: string | null,
  priceUs?: string | null
): boolean {
  const checkSingle = (raw?: string | null): boolean => {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return false;
    if (isPaidPriceValue(trimmed) || isFreeStarterPriceValue(trimmed)) return false;
    return /^(?:nur\s+)?(?:api(?:\s*only)?|paid[\s-]*api|legacy|archived?|archiviert|retired|discontinued|eingestellt|abgel[öo]st|deprecated|offline)$/i.test(
      trimmed
    );
  };
  return checkSingle(priceDe) || checkSingle(priceUs);
}

const PAID_CONSOLE_OR_ARCHIVE_HOSTS = new Set([
  'platform.openai.com',
  'developers.openai.com',
  'platform.claude.com',
  'console.anthropic.com',
  'console.x.ai',
  'console.aws.amazon.com',
  'console.bce.baidu.com',
  'platform.xiaomimimo.com',
  'console.cloud.google.com',
  'portal.azure.com',
  'ai.azure.com',
  'platform.deepseek.com',
  'dashscope.console.aliyun.com',
  'platform.moonshot.ai',
  'open.bigmodel.cn',
  'platform.minimax.io',
  'platform.stepfun.com',
  'platform.inceptionlabs.ai',
  'console.volcengine.com',
  'cloud.tencent.com',
  'platform.reka.ai',
  'dev.writer.com',
  'arxiv.org',
]);

/**
 * Returns true when the Sheet's Chat-Link cell indicates that the model does NOT have a free consumer web chat
 * (empty cell, discontinued/superseded note, Wikipedia/arXiv reference, paid developer API console, or
 * openrouter.ai without an explicit :free / openrouter/free model target).
 */
export function isNonFreeChatLinkOrText(
  chatLinkRaw?: string | null,
  parsedChatLink?: string | null
): boolean {
  const raw = String(chatLinkRaw || '').trim();
  if (!raw) return true;
  const low = raw.toLowerCase();
  if (
    low.includes('discontinued') ||
    low.includes('better') ||
    low.includes('eingestellt') ||
    low.includes('legacy') ||
    /\b(?:paid\s*only|api\s*only|nur\s*api)\b/i.test(low)
  ) {
    return true;
  }

  const urlStr = String(parsedChatLink || '').trim();
  if (!urlStr) return true;

  try {
    const parsed = new URL(urlStr);
    const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
    if (PAID_CONSOLE_OR_ARCHIVE_HOSTS.has(host)) {
      return true;
    }
    if (host.endsWith('.wikipedia.org') || host === 'wikipedia.org') {
      return true;
    }
    // OpenRouter playground requires paid credits unless targeting a :free model or openrouter/free
    if (host === 'openrouter.ai') {
      const fullPathAndQuery = decodeURIComponent(`${parsed.pathname}${parsed.search}`).toLowerCase();
      const isExplicitFreeOpenRouter =
        /:free(?:$|[&#,\s/])/.test(fullPathAndQuery) ||
        /openrouter\/free(?:$|[&#,\s/])/.test(fullPathAndQuery);
      return !isExplicitFreeOpenRouter;
    }
    // Generic vendor /api landing pages without chat/playground
    if (
      /\/api(?:[/?#]|$)/i.test(parsed.pathname) &&
      !/(?:chat|playground|free)/i.test(`${parsed.pathname}${parsed.search}`)
    ) {
      return true;
    }
  } catch {
    return true;
  }

  return false;
}

/**
 * Returns true when the Chat-Link cell points specifically to a paid developer API console,
 * paid OpenRouter model page, or explicit paid/API-only marker (excluding empty/"-" cells,
 * Wikipedia, and arXiv). Used so former paid models outside the Top 30 (whose historical
 * monthly price was cleared) still appear under "Bezahlmodelle" when "Vergangenheit" is enabled.
 */
export function isPaidApiConsoleChatLink(
  chatLinkRaw?: string | null,
  parsedChatLink?: string | null
): boolean {
  const raw = String(chatLinkRaw || '').trim();
  if (!raw || raw === '-' || raw === '—') return false;
  if (/\b(?:paid\s*only|api\s*only|nur\s*api)\b/i.test(raw)) {
    return true;
  }

  const urlStr = String(parsedChatLink || '').trim();
  if (!urlStr) return false;

  try {
    const parsed = new URL(urlStr);
    const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
    if (host === 'arxiv.org' || host.endsWith('.wikipedia.org') || host === 'wikipedia.org') {
      return false;
    }
    if (PAID_CONSOLE_OR_ARCHIVE_HOSTS.has(host)) {
      return true;
    }
    if (host === 'openrouter.ai') {
      const fullPathAndQuery = decodeURIComponent(`${parsed.pathname}${parsed.search}`).toLowerCase();
      const isExplicitFreeOpenRouter =
        /:free(?:$|[&#,\s/])/.test(fullPathAndQuery) ||
        /openrouter\/free(?:$|[&#,\s/])/.test(fullPathAndQuery);
      return !isExplicitFreeOpenRouter;
    }
    if (
      /\/api(?:[/?#]|$)/i.test(parsed.pathname) &&
      !/(?:chat|playground|free)/i.test(`${parsed.pathname}${parsed.search}`)
    ) {
      return true;
    }
  } catch {
    return false;
  }

  return false;
}



