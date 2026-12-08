/**
 * PERMANENT GEMINI API POLICY FOR SCIENCE-AI-CHARTS
 * =================================================
 *
 * 1. NEVER enable Google Search Grounding (`tools: [{ googleSearch: {} }]`).
 *    The application owner does NOT have a paid Google Search Grounding
 *    subscription and will NOT purchase one. Calling `googleSearch` only
 *    triggers HTTP 429 / 403 quota failures and stalls server endpoints.
 *
 * 2. All live external data (official pricing pages, RSS/Atom feeds, Hacker News,
 *    Reddit, GitHub PRs, OpenRouter catalog, benchmark leaderboards) MUST be
 *    fetched directly via server-side HTTP requests and passed as plain text
 *    context to free-tier Gemini models when LLM extraction/synthesis is needed.
 *
 * 3. Preferred free-tier Gemini model order (no paid grounding tools):
 *    - Primary fast JSON/text extraction: `gemini-3.1-flash-lite`
 *    - Secondary fallback:                `gemini-4-hydrogen`
 */

export const GOOGLE_SEARCH_GROUNDING_ENABLED = false as const;

export const FREE_TIER_GEMINI_MODELS = [
  'gemini-3.1-flash-lite',
  'gemini-4-hydrogen',
] as const;

export type FreeTierGeminiModel = (typeof FREE_TIER_GEMINI_MODELS)[number];
