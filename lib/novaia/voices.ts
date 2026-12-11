/**
 * Voix au choix (Piper, sur le Space). Les identifiants doivent rester identiques à ceux de CATALOGUE dans Space/voix.py.
 * Le choix est gardé sur l'appareil (localStorage) : aucune donnée envoyée, aucun compte nécessaire.
 */
export type VoiceLang = 'fr' | 'en';
export type VoiceInfo = { id: string; label: string; hint: { fr: string; en: string } };

export const VOICES: Record<VoiceLang, VoiceInfo[]> = {
  fr: [
    { id: 'siwis', label: 'Siwis', hint: { fr: 'Femme, claire (par défaut)', en: 'Woman, clear (default)' } },
    { id: 'tom', label: 'Tom', hint: { fr: 'Homme, posé', en: 'Man, calm' } },
    { id: 'gilles', label: 'Gilles', hint: { fr: 'Homme, plus léger (qualité plus basse)', en: 'Man, lighter (lower quality)' } },
  ],
  en: [
    { id: 'lessac', label: 'Lessac', hint: { fr: 'Femme, américaine (par défaut)', en: 'Woman, American (default)' } },
    { id: 'ryan', label: 'Ryan', hint: { fr: 'Homme, américain', en: 'Man, American' } },
    { id: 'alba', label: 'Alba', hint: { fr: 'Femme, britannique', en: 'Woman, British' } },
  ],
};

export const DEFAULT_VOICE: Record<VoiceLang, string> = { fr: 'siwis', en: 'lessac' };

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
