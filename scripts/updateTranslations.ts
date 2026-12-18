import * as fs from 'fs';
import * as path from 'path';
import { parseCsvRows, translateHeaderToDe, extractHeaderMetadata, extractCsvNotesMetadata } from '../src/utils/csvParser';
import { fetchLabsGridFromPublishedHtml } from '../server/labsGrid';
import { fetchLivePricingSnapshot } from '../server/pricingMonitor';
import { fetchLiveAaLeaderboard } from '../server/aaMonitor';
import { parseLabRows, parseLabCsv } from '../src/services/labDataService';
import { RAW_LAB_CSV_URL, DIRECT_EXPORT_LAB_CSV_URL } from '../src/data/rawLabCsvFallback';
import type { LabEntry } from '../src/types';

const RAW_CSV_URL = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vR8QbYqPYx_PnohNVTT-hAU-NkOt9hVh-INeH_SJPwoYJpoRsBUGdmanYRZiz3ll1J0scf5U_vju3nG/pub?gid=170267419&single=true&output=csv';
const DIRECT_EXPORT_CSV_URL = 'https://docs.google.com/spreadsheets/d/1Meep9uT4Q2qRWaBM1Bwu4ZnYNB0J51ib-hP1OsOOCuI/export?format=csv&gid=170267419';

async function fetchLiveCsv(): Promise<string> {
  console.log('Fetching live CSV from Google Sheets...');
  try {
    const res = await fetch(`${RAW_CSV_URL}&_t=${Date.now()}`, {
      headers: {
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        Pragma: 'no-cache',
      },
    });
    if (res.ok) {
      const text = await res.text();
      if (text.length > 500) return text;
    }
  } catch (err) {
    console.warn('Failed to fetch from published CSV URL, trying direct export...', err);
  }

  const resDirect = await fetch(`${DIRECT_EXPORT_CSV_URL}&_t=${Date.now()}`, {
    headers: {
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      Pragma: 'no-cache',
    },
  });
  if (!resDirect.ok) {
    throw new Error(`Direct CSV fetch failed with status: ${resDirect.status}`);
  }
  return await resDirect.text();
}

async function fetchLiveEcosystemLabs(): Promise<{ entries: LabEntry[]; source: 'pubhtml' | 'csv' }> {
  console.log('Fetching live Ecosystem/Labs sheet (with cell green formatting)...');
  try {
    const grid = await fetchLabsGridFromPublishedHtml(true);
    const parsed = parseLabRows(grid.rows, grid.greenMask);
    if (parsed.length >= 20) {
      return { entries: parsed, source: 'pubhtml' };
    }
  } catch (err) {
    console.warn('Failed to fetch published Labs HTML grid, falling back to CSV...', err);
  }

  for (const url of [`${RAW_LAB_CSV_URL}&_t=${Date.now()}`, `${DIRECT_EXPORT_LAB_CSV_URL}&_t=${Date.now()}`]) {
    try {
      const res = await fetch(url, {
        headers: {
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          Pragma: 'no-cache',
        },
      });
      if (!res.ok) continue;
      const text = await res.text();
      if (!text.includes('<HTML>') && !text.includes('<!DOCTYPE') && text.length >= 200) {
        const parsed = parseLabCsv(text);
        if (parsed.length >= 20) {
          return { entries: parsed, source: 'csv' };
        }
      }
    } catch (err) {
      console.warn(`Failed fetching Labs CSV from ${url}:`, err);
    }
  }

  throw new Error('Could not fetch live Ecosystem/Labs sheet from Google Sheets.');
}

async function main() {
  const csvText = await fetchLiveCsv();
  console.log(`Fetched main benchmark CSV successfully (${csvText.length} bytes).`);

  // 1. Update src/data/rawCsvFallback.ts
  const fbPath = path.resolve(process.cwd(), 'src/data/rawCsvFallback.ts');
  if (fs.existsSync(fbPath)) {
    const fbContent = fs.readFileSync(fbPath, 'utf8');
    const escaped = csvText.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$/g, '\\$');
    const updated = fbContent.replace(
      /export const FALLBACK_CSV_CONTENT = `[\s\S]*?`;/,
      `export const FALLBACK_CSV_CONTENT = \`${escaped}\`;`
    );
    fs.writeFileSync(fbPath, updated, 'utf8');
    console.log('Updated src/data/rawCsvFallback.ts with latest CSV.');
  }

  // 2. Sync Ecosystem / Labs tab (gid=355721692) incl. green-cell OpenWeights/Hybrid detection
  const { entries: labEntries, source: labSource } = await fetchLiveEcosystemLabs();
  const labFbPath = path.resolve(process.cwd(), 'src/data/rawLabCsvFallback.ts');
  const labFbContent = [
    "import { LabEntry } from '../types';",
    '',
    `export const RAW_LAB_CSV_URL = ${JSON.stringify(RAW_LAB_CSV_URL)};`,
    '',
    `export const DIRECT_EXPORT_LAB_CSV_URL = ${JSON.stringify(DIRECT_EXPORT_LAB_CSV_URL)};`,
    '',
    `export const FALLBACK_LAB_ENTRIES: LabEntry[] = ${JSON.stringify(labEntries, null, 2)};`,
    '',
  ].join('\n');
  fs.writeFileSync(labFbPath, labFbContent, 'utf8');
  console.log(
    `Updated src/data/rawLabCsvFallback.ts with ${labEntries.length} labs (source: ${labSource}).`
  );

  // 3. Extract Title (cell A1) and Subtitle (cell C1)
  const headerMeta = extractHeaderMetadata(csvText);
  const rows = parseCsvRows(csvText);
  const cellA1 = (rows[0]?.[0] || '').trim();
  const cellC1 = (rows[0]?.[2] || '').trim();

  console.log(`Extracted Cell A1 (Title): "${cellA1}"`);
  console.log(`Extracted Cell C1 (Subtitle): "${cellC1}"`);

  const { titleDe, subtitleDe } = translateHeaderToDe(
    cellA1 || headerMeta.combinedTitle,
    cellC1 || headerMeta.subtitle
  );
  console.log(`Translated Title (DE): "${titleDe}"`);
  console.log(`Translated Subtitle (DE): "${subtitleDe}"`);

  // 4. Update src/utils/i18n.ts with translated title & subtitle
  const i18nPath = path.resolve(process.cwd(), 'src/utils/i18n.ts');
  if (fs.existsSync(i18nPath) && cellA1) {
    let i18nContent = fs.readFileSync(i18nPath, 'utf8');

    // Escape quotes for TS single-quoted string literals
    const safeTitleDe = titleDe.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const safeSubtitleDe = subtitleDe.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const safeTitleEn = cellA1.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const safeSubtitleEn = cellC1.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

    // Update DE title & subtitle
    i18nContent = i18nContent.replace(
      /(\bde:\s*\{[\s\S]*?\btitle:\s*)'[^']*'/,
      `$1'${safeTitleDe}'`
    );
    i18nContent = i18nContent.replace(
      /(\bde:\s*\{[\s\S]*?\bsubtitle:\s*)'[^']*'/,
      `$1'${safeSubtitleDe}'`
    );

    // Update EN title & subtitle
    i18nContent = i18nContent.replace(
      /(\ben:\s*\{[\s\S]*?\btitle:\s*)'[^']*'/,
      `$1'${safeTitleEn}'`
    );
    if (safeSubtitleEn) {
      i18nContent = i18nContent.replace(
        /(\ben:\s*\{[\s\S]*?\bsubtitle:\s*)'[^']*'/,
        `$1'${safeSubtitleEn}'`
      );
    }

    fs.writeFileSync(i18nPath, i18nContent, 'utf8');
    console.log('Updated src/utils/i18n.ts with latest Title & Subtitle in EN and DE.');
  }

  // 5. Notes metadata check
  const notesMeta = extractCsvNotesMetadata(csvText);
  if (notesMeta.section1Content || notesMeta.section2Content) {
    console.log('Notes metadata verified from sheet:', {
      section1Title: notesMeta.section1Title,
      section1ContentLength: notesMeta.section1Content.length,
      section2Title: notesMeta.section2Title,
      section2ContentLength: notesMeta.section2Content.length,
    });
  }

  // 6. Sync live 12-lab consumer chat plans + OpenRouter API token prices + AA Cost-per-Task into src/data/pricingSnapshotData.ts
  //    Uses the EXACT SAME shared pricing engine as the live Pricing Checker so App, Checker, and GitHub Pages stay 100% in sync.
  console.log('Fetching live 12-lab pricing plans, OpenRouter API token prices, and AA Cost-per-Task...');
  try {
    const liveAa = await fetchLiveAaLeaderboard([]).catch(() => null);
    const livePricing = await fetchLivePricingSnapshot({
      aaModels: liveAa?.models,
    });
    if (livePricing.labs.length > 0 && livePricing.apiTokenPrices.length > 0) {
      const pricingSnapshotPath = path.resolve(process.cwd(), 'src/data/pricingSnapshotData.ts');
      const pricingContent = [
        '// AUTO-GENERATED by scripts/updateTranslations.ts (shared live pricing snapshot for App & GitHub Pages).',
        '// Do not edit manually; update lab metadata in src/data/pricingPlansFallback.ts.',
        "import type { ApiTokenPriceItem, GroundingSource, LabPlanInfo } from '../types/pricingMonitor';",
        '',
        `export const DEFAULT_PRICING_SNAPSHOT_DATE = ${JSON.stringify(livePricing.checkedAt)};`,
        `export const DEFAULT_API_TOKEN_SNAPSHOT_DATE = ${JSON.stringify(livePricing.apiTokenPricesCheckedAt)};`,
        '',
        `export const DEFAULT_LAB_PLANS: LabPlanInfo[] = ${JSON.stringify(livePricing.labs, null, 2)};`,
        '',
        `export const DEFAULT_PRICING_SOURCES: GroundingSource[] = ${JSON.stringify(livePricing.sources, null, 2)};`,
        '',
        `export const DEFAULT_API_TOKEN_PRICES: ApiTokenPriceItem[] = ${JSON.stringify(livePricing.apiTokenPrices, null, 2)};`,
        '',
      ].join('\n');
      fs.writeFileSync(pricingSnapshotPath, pricingContent, 'utf8');
      console.log(
        `Updated src/data/pricingSnapshotData.ts: ${livePricing.labs.length} plans across 12 labs ` +
          `(${livePricing.directVerifiedLabs.length} direct-verified), ${livePricing.apiTokenPrices.length} API token prices, ` +
          `${livePricing.sources.length} sources (AA models: ${liveAa?.models.length ?? 0}).`
      );
    } else {
      console.warn('Live pricing snapshot returned empty data; preserving existing src/data/pricingSnapshotData.ts.');
    }
  } catch (err) {
    console.warn(
      'Live pricing snapshot sync warning (preserving existing src/data/pricingSnapshotData.ts):',
      err instanceof Error ? err.message : err
    );
  }

  console.log('Automated Sheet, Ecosystem, Pricing & Translation sync complete!');
}

main().catch((err) => {
  console.error('Error running update script:', err);
  process.exit(1);
});
