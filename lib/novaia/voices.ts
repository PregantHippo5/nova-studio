/**
 * Voix au choix (Piper, sur le Space). Les identifiants doivent rester identiques à ceux de CATALOGUE dans Space/voix.py.
 * Le choix est gardé sur l'appareil (localStorage) : aucune donnée envoyée, aucun compte nécessaire.
 */
export type VoiceLang = 'fr' | 'en';
export type VoiceInfo = { id: string; label: string; hint: { fr: string; en: string } };

export const VOICES: Record<VoiceLang, VoiceInfo[]> = {
  fr: [
    { id: 'gilles', label: 'Gilles', hint: { fr: 'Homme, voix boostée (par défaut)', en: 'Man, boosted voice (default)' } },
    { id: 'siwis', label: 'Siwis', hint: { fr: 'Femme, claire', en: 'Woman, clear' } },
    { id: 'tom', label: 'Tom', hint: { fr: 'Homme, posé', en: 'Man, calm' } },
  ],
  en: [
    { id: 'lessac', label: 'Lessac', hint: { fr: 'Femme, américaine (par défaut)', en: 'Woman, American (default)' } },
    { id: 'ryan', label: 'Ryan', hint: { fr: 'Homme, américain', en: 'Man, American' } },
    { id: 'alba', label: 'Alba', hint: { fr: 'Femme, britannique', en: 'Woman, British' } },
  ],
};

export const DEFAULT_VOICE: Record<VoiceLang, string> = { fr: 'gilles', en: 'lessac' };

export const voiceIdOk = (lang: VoiceLang, id: unknown): id is string => typeof id === 'string' && VOICES[lang].some((v) => v.id === id);

const KEY = (lang: VoiceLang) => `novaia.voice.${lang}`;

export function getVoice(lang: VoiceLang): string {
  try {
    const v = window.localStorage.getItem(KEY(lang));
    if (voiceIdOk(lang, v)) return v;
  } catch {
    /* stockage indisponible : voix par défaut */
  }
  return DEFAULT_VOICE[lang];
}

export function setVoice(lang: VoiceLang, id: string): void {
  if (!voiceIdOk(lang, id)) return;
  try {
    window.localStorage.setItem(KEY(lang), id);
  } catch {
    /* sans effet : la voix par défaut restera utilisée */
  }
}

const EN_W = /\b(the|and|is|are|was|were|you|your|that|this|with|for|have|has|not|but|what|it's|i'm|here's|here|there|don't|can|will|would|could|should|of|to|in|a|an|i|it|sure|yes|no|okay|so|about|how|why|when|who|my|me|we|they|he|she|do|does|did|be|been|on|at|by|from|or|if|as|just|some|any|let|know|think|like|really|also)\b/gi;
const FR_W = /\b(le|la|les|des|une|un|et|est|sont|que|qui|pour|dans|pas|vous|tu|je|il|elle|ce|cette|avec|sur|mais|du|au|en|de|ne|oui|non|bien|voici|alors|donc|ou|où|ça|c'est|j'ai|n'est|mon|ma|mes|ton|nous|ils|on|se|si|plus|très|comme|aussi|bien sûr)\b/gi;

/** Langue du texte à lire (la réponse peut être en anglais alors que l'interface est en français, et inversement). */
export function guessLang(text: string, fallback: VoiceLang): VoiceLang {
  return guessLangOrNull(text) ?? fallback;
}

/** null = pas assez de mots pour décider. */
export function guessLangOrNull(text: string): VoiceLang | null {
  const t = text.replace(/```[\s\S]*?```/g, ' ').slice(0, 600);
  const en = (t.match(EN_W) || []).length;
  const fr = (t.match(FR_W) || []).length + (t.match(/[àâçéèêëîïôùûœ]/gi) || []).length;
  if (en + fr < 3) return null;
  if (en > fr * 1.3) return 'en';
  if (fr > en * 1.3) return 'fr';
  return null;
}
