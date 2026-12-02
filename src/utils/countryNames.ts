const COUNTRY_DE_MAP: Record<string, string> = {
  'america (us)': 'USA',
  'usa': 'USA',
  'us': 'USA',
  'united states': 'USA',
  'united states of america': 'USA',
  'france': 'Frankreich',
  'south korea': 'Südkorea',
  'korea': 'Südkorea',
  'germany': 'Deutschland',
  'spain': 'Spanien',
  'singapore': 'Singapur',
  'saudi arabia': 'Saudi-Arabien',
  'canada': 'Kanada',
  'uae': 'VAE',
  'united arab emirates': 'VAE',
  'india': 'Indien',
  'switzerland': 'Schweiz',
  'uk': 'Großbritannien',
  'united kingdom': 'Großbritannien',
  'great britain': 'Großbritannien',
  'netherlands': 'Niederlande',
  'the netherlands': 'Niederlande',
  'sweden': 'Schweden',
  'italy': 'Italien',
  'poland': 'Polen',
  'austria': 'Österreich',
  'russia': 'Russland',
  'australia': 'Australien',
  'brazil': 'Brasilien',
  'mexico': 'Mexiko',
  'norway': 'Norwegen',
  'denmark': 'Dänemark',
  'finland': 'Finnland',
  'belgium': 'Belgien',
  'ireland': 'Irland',
  'czechia': 'Tschechien',
  'czech republic': 'Tschechien',
  'taiwan': 'Taiwan',
  'china': 'China',
  'japan': 'Japan',
  'israel': 'Israel',
  'unknown': 'Unbekannt',
};

/**
 * Translates canonical English country labels from the Ecosystem sheet to German when lang === 'de'.
 * Keeps canonical country strings intact for filtering/matching.
 */
export function translateCountryName(country: string, lang: 'de' | 'en'): string {
  const trimmed = (country || '').trim();
  if (!trimmed) return '';
  if (lang !== 'de') return trimmed;
  return COUNTRY_DE_MAP[trimmed.toLowerCase()] ?? trimmed;
}
