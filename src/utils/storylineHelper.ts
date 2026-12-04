import { useSyncExternalStore } from 'react';
import storylinesTranslationSnapshot from '../data/storylinesTranslationSnapshot.json';
import type { StorylineTranslationMap } from '../services/translationService';

/**
 * Storyline Translation Helper for Column O of the Benchmark CSV.
 * Combines weekly Gemini-synced translations from the backend with a static fallback dictionary.
 */

const initialBundledMap: StorylineTranslationMap =
  (storylinesTranslationSnapshot as { translations?: StorylineTranslationMap })?.translations ?? {};

let dynamicStorylineTranslations: StorylineTranslationMap = { ...initialBundledMap };
const storylineListeners = new Set<() => void>();

export function registerDynamicStorylineTranslations(map: StorylineTranslationMap): void {
  if (!map || typeof map !== 'object' || Object.keys(map).length === 0) return;
  let changed = false;
  for (const [key, val] of Object.entries(map)) {
    const existing = dynamicStorylineTranslations[key];
    if (!existing || existing.de !== val.de || existing.en !== val.en) {
      changed = true;
      break;
    }
  }
  if (!changed) return;
  dynamicStorylineTranslations = {
    ...dynamicStorylineTranslations,
    ...map,
  };
  storylineListeners.forEach((listener) => listener());
}

function subscribeStorylineTranslations(listener: () => void): () => void {
  storylineListeners.add(listener);
  return () => {
    storylineListeners.delete(listener);
  };
}

function getStorylineTranslationsSnapshot(): StorylineTranslationMap {
  return dynamicStorylineTranslations;
}

export function useStorylineTranslations(): StorylineTranslationMap {
  return useSyncExternalStore(
    subscribeStorylineTranslations,
    getStorylineTranslationsSnapshot,
    getStorylineTranslationsSnapshot
  );
}

export const STORYLINE_TRANSLATIONS: Record<string, { de: string; en: string }> = {
  'impressive; for now available for cyber-defenders only': {
    de: 'Beeindruckend; vorerst nur für Cyber-Verteidiger verfügbar',
    en: 'Impressive; for now available for cyber-defenders only',
  },
  'New non-hallu-leader': {
    de: 'Neuer Spitzenreiter bei Non-Halluzination',
    en: 'New non-hallucination leader',
  },
  'Und erreicht damit die Spitzengruppe': {
    de: 'Und erreicht damit die Spitzengruppe',
    en: 'Reaching the top tier group',
  },
  'Unholy jump into Opus territory costs many tokens': {
    de: 'Unheimlicher Sprung ins Opus-Territorium kostet viele Tokens',
    en: 'Unholy jump into Opus territory costs many tokens',
  },
  'Fable can start packing': {
    de: 'Fable kann einpacken',
    en: 'Fable can start packing',
  },
  'Best ChatGPT non-hallucination-rate since 2024': {
    de: 'Beste ChatGPT Non-Halluzinationsrate seit 2024',
    en: 'Best ChatGPT non-hallucination rate since 2024',
  },
  'ChatGPT-6.0 Sol wurde nur eine Woche alt': {
    de: 'ChatGPT-6.0 Sol wurde nur eine Woche alt',
    en: 'ChatGPT-6.0 Sol lasted only one week',
  },
  'Metas traut sich wieder große Modelle': {
    de: 'Meta traut sich wieder an große Modelle',
    en: 'Meta ventures back into large models',
  },
  'Stagnation bei X': {
    de: 'Stagnation bei X',
    en: 'Stagnation at X',
  },
  'name confirmed => PI decodes to kimi 3.1:': {
    de: 'Name bestätigt => PI dekodiert zu Kimi 3.1:',
    en: 'Name confirmed => PI decodes to Kimi 3.1:',
  },
  'Hallucinating much?': {
    de: 'Viel am Halluzinieren?',
    en: 'Hallucinating much?',
  },
  'GPT 6 series continues with less hallucinations!': {
    de: 'GPT-6-Serie setzt sich mit weniger Halluzinationen fort!',
    en: 'GPT 6 series continues with less hallucinations!',
  },
  'Not in chat app yet; Muse agent app is US/CA only': {
    de: 'Noch nicht in Chat-App; Muse Agenten-App nur US/CA',
    en: 'Not in chat app yet; Muse agent app is US/CA only',
  },
  'September-Update von Chinas Amazon': {
    de: 'September-Update von Chinas Amazon',
    en: "September update from China's Amazon",
  },
  'Chat über AI-Studio +free JASP API use': {
    de: 'Chat über AI Studio + kostenlose JASP API-Nutzung',
    en: 'Chat via AI Studio + free JASP API use',
  },
  'MiniClaude beats biggest european: Mistral Large 4': {
    de: 'MiniClaude schlägt größten Europäer: Mistral Large 4',
    en: 'MiniClaude beats biggest European: Mistral Large 4',
  },
  'GLM rivals Kimi': {
    de: 'GLM macht Kimi Konkurrenz',
    en: 'GLM rivals Kimi',
  },
  'Auch OpenWeight Fans werden beglückt': {
    de: 'Auch OpenWeight-Fans werden beglückt',
    en: 'OpenWeight fans are also pleased',
  },
  'The french now with free JASP API use': {
    de: 'Die Franzosen nun mit kostenloser JASP API-Nutzung',
    en: 'The French now with free JASP API use',
  },
  'Derzeit über Microsoft CoPilot kostenlos': {
    de: 'Derzeit über Microsoft CoPilot kostenlos',
    en: 'Currently free via Microsoft Copilot',
  },
  'Step in the right direction :P +free JASP API use': {
    de: 'Schritt in die richtige Richtung :P + kostenlose JASP API-Nutzung',
    en: 'Step in the right direction :P + free JASP API use',
  },
  'Vergleich mit sparsamen mittlerem Reasoning': {
    de: 'Vergleich mit sparsamem mittlerem Reasoning',
    en: 'Comparison with economical medium reasoning',
  },
  'lokal ab 24GB VRAM nutzbar +free JASP API use': {
    de: 'Lokal ab 24 GB VRAM nutzbar + kostenlose JASP API-Nutzung',
    en: 'Locally usable from 24GB VRAM + free JASP API use',
  },
  'Should roll out today to chat free tier, see link': {
    de: 'Sollte heute im kostenlosen Chat-Tier starten, siehe Link',
    en: 'Should roll out today to chat free tier, see link',
  },
  'o1 Nachfolger halluziniert härter': {
    de: 'o1-Nachfolger halluziniert härter',
    en: 'o1 successor hallucinates harder',
  },
  'Reasoning wird bezahlbar; auf GPT-4 Niveau': {
    de: 'Reasoning wird bezahlbar; auf GPT-4-Niveau',
    en: 'Reasoning becomes affordable; at GPT-4 level',
  },
  'Starkes Finish von Chatti hinter Bezahlschranke': {
    de: 'Starkes Finish von Chatti hinter Bezahlschranke',
    en: 'Strong finish by ChatGPT behind paywall',
  },
  'ChatGPT silently updated to fight Sonnet': {
    de: 'ChatGPT heimlich aktualisiert im Kampf gegen Sonnet',
    en: 'ChatGPT silently updated to fight Sonnet',
  },
  'Erstes Mini-GPT': {
    de: 'Erstes Mini-GPT',
    en: 'First Mini-GPT',
  },
  'Erstes verbreitetes Vision-Modell': {
    de: 'Erstes verbreitetes Vision-Modell',
    en: 'First widely used vision model',
  },
  'Erstes nützliches Textmodell, aber noch blind': {
    de: 'Erstes nützliches Textmodell, aber noch blind',
    en: 'First useful text model, but still blind',
  },
  'It begins: Talking to computers like Jean-Luc Picard': {
    de: 'Es beginnt: Mit Computern sprechen wie Jean-Luc Picard',
    en: 'It begins: Talking to computers like Jean-Luc Picard',
  },
  'Gegründet von Ex-OpenAI-Forschern': {
    de: 'Gegründet von Ex-OpenAI-Forschern',
    en: 'Founded by ex-OpenAI researchers',
  },
  'Spektakulär gescheiterterter Windows-Assistent': {
    de: 'Spektakulär gescheiterter Windows-Assistent',
    en: 'Spectacularly failed Windows assistant',
  },
  'Kölner Start-up deklassiert Google Translate': {
    de: 'Kölner Start-up deklassiert Google Translate',
    en: 'Cologne start-up outclasses Google Translate',
  },
  'Erster regelbasierter Chatbot; Einsatz Psychotherapie': {
    de: 'Erster regelbasierter Chatbot; Einsatz Psychotherapie',
    en: 'First rule-based chatbot; used in psychotherapy',
  },
  'Erstes Transformer-LLM; Proteinfaltung gelöst': {
    de: 'Erstes Transformer-LLM; Proteinfaltung gelöst',
    en: 'First Transformer LLM; protein folding solved',
  },
  'Schlau, aber träge': {
    de: 'Schlau, aber träge',
    en: 'Smart, but sluggish',
  },
  'Halluziniert weniger als die großen Geminis': {
    de: 'Halluziniert weniger als die großen Geminis',
    en: 'Hallucinates less than the large Geminis',
  },
  'GLM wird immer besser': {
    de: 'GLM wird immer besser',
    en: 'GLM keeps getting better',
  },
  'Bester Halluzinationswert': {
    de: 'Bester Halluzinationswert',
    en: 'Best hallucination score',
  },
  'Alibabas mittleres Modell erreicht Sonnet-Klasse': {
    de: 'Alibabas mittleres Modell erreicht Sonnet-Klasse',
    en: "Alibaba's medium model reaches Sonnet class",
  },
  'Alibaba erreicht Gemini Pro': {
    de: 'Alibaba erreicht Gemini Pro',
    en: 'Alibaba reaches Gemini Pro',
  },
  'Blauwal mit Reasoning; kostenlos & schnell': {
    de: 'Blauwal mit Reasoning; kostenlos & schnell',
    en: 'Blue whale with reasoning; free & fast',
  },
  'OpenAI wills nochmal wissen': {
    de: 'OpenAI will es nochmal wissen',
    en: 'OpenAI wants to prove itself again',
  },
  'Trotz Verbesserungen weiter im Rückstand': {
    de: 'Trotz Verbesserungen weiter im Rückstand',
    en: 'Still lagging behind despite improvements',
  },
  'GPT stagniert': {
    de: 'GPT stagniert',
    en: 'GPT stagnates',
  },
  'Spezial-GPT zum Coden': {
    de: 'Spezial-GPT zum Coden',
    en: 'Specialized GPT for coding',
  },
  'Hallus are back. Ein Chatti-Feature?': {
    de: 'Halluzinationen sind zurück. Ein Chatti-Feature?',
    en: 'Hallucinations are back. A ChatGPT feature?',
  },
  'Selten gesehen: Chatti mit weniger Hallus': {
    de: 'Selten gesehen: Chatti mit weniger Hallus',
    en: 'Rarely seen: ChatGPT with fewer hallucinations',
  },
  'Claude schließt die Lücke zu Googles Flash': {
    de: 'Claude schließt die Lücke zu Googles Flash',
    en: "Claude closes the gap to Google's Flash",
  },
  'Anthropic schlägt sich selbst im Monatstakt': {
    de: 'Anthropic schlägt sich selbst im Monatstakt',
    en: 'Anthropic outdoes itself month by month',
  },
  'Blauwal weiter unspektakulär & billig': {
    de: 'Blauwal weiter unspektakulär & billig',
    en: 'Blue whale remains unspectacular & cheap',
  },
  'Googles Flash-Modell erstaunlich stark': {
    de: 'Googles Flash-Modell erstaunlich stark',
    en: "Google's Flash model remarkably strong",
  },
};

/**
 * Returns the localized storyline for a model based on the active language.
 * Prefers weekly Gemini-synced translations (live Sheet sync), falling back to the bundled
 * dictionary and finally the live Sheet string.
 */
export function translateStoryline(
  raw: string | undefined,
  lang: 'de' | 'en',
  dynamicMap?: StorylineTranslationMap
): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';

  const activeDynamic = dynamicMap ?? dynamicStorylineTranslations;
  const directDynamic = activeDynamic[trimmed];
  if (directDynamic) {
    const val = lang === 'de' ? directDynamic.de : directDynamic.en;
    if (val) return val;
  }

  const lower = trimmed.toLowerCase();
  for (const [key, trans] of Object.entries(activeDynamic)) {
    if (key.toLowerCase() === lower) {
      const val = lang === 'de' ? trans.de : trans.en;
      if (val) return val;
    }
  }

  // Static dictionary fallback (case-insensitive)
  for (const [key, trans] of Object.entries(STORYLINE_TRANSLATIONS)) {
    if (key.toLowerCase() === lower) {
      return lang === 'de' ? trans.de : trans.en;
    }
  }

  // Handle explicit bilingual separator: e.g. "DE Text / EN Text" or "DE Text // EN Text"
  if (trimmed.includes(' // ') || trimmed.includes(' / ')) {
    const parts = trimmed.split(/\s*\/\/?\s*/);
    if (parts.length >= 2) {
      return lang === 'de' ? parts[0].trim() : parts[1].trim();
    }
  }

  // Fallback directly to the live Google Sheet string
  return trimmed;
}

