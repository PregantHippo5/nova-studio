/**
 * Mémoire de NovaIA, côté code (aucun GPU) :
 *  - commandes dites en toutes lettres : « souviens-toi que… », « oublie que… », « que sais-tu de moi ? » (FR / EN) ;
 *  - choix des souvenirs utiles à la question (au lieu d'envoyer toujours les 10 premiers).
 * Rien n'est enregistré sans l'accord de la personne (la mémoire doit être activée) et les sujets sensibles sont toujours refusés.
 */
export type MemoryIntent =
  | { type: 'mem-remember'; text: string }
  | { type: 'mem-forget'; query: string; all?: boolean }
  | { type: 'mem-list' };

const clean = (s: string): string => s.replace(/\s+/g, ' ').replace(/^[\s:,;-]+|[\s.!]+$/g, '').trim();

const REMEMBER =
  /^(?:s['’]il te pla[iî]t[, ]*|please[, ]*)?(?:souviens[- ]toi|rappelle[- ]toi|retiens(?: bien)?|m[ée]morise|n['’]oublie pas|remember|keep in mind|note)\s*(?:que\s+|qu['’]\s*|that\s+|:\s*)(.+)$/i;
const FORGET = /^(?:s['’]il te pla[iî]t[, ]*|please[, ]*)?(?:oublie|efface|supprime|forget)\s+(?:de ta m[ée]moire\s+)?(?:que\s+|qu['’]\s*|le fait que\s+|ce que je t['’]ai dit (?:sur|a propos de|à propos de)\s+|that\s+|about\s+|what i said about\s+)?(.+)$/i;
const FORGET_ALL = /^(?:oublie|efface|supprime|forget)\s+(?:tout|everything|all)\b/i;
const LIST =
  /(?:que sais[- ]tu|qu['’]est[- ]ce que tu sais|qu['’]as[- ]tu (?:retenu|en m[ée]moire)|dis[- ]moi ce que tu sais)\s*(?:de|sur)?\s*moi|what do you (?:know|remember) about me|what have you (?:saved|remembered)|show (?:me )?my memory|^(?:ma|ta) m[ée]moire\s*\??$/i;

export function parseMemoryIntent(message: string): MemoryIntent | null {
  const m = message.replace(/\s+/g, ' ').trim();
  if (m.length < 6 || m.length > 260 || m.includes('?') && !LIST.test(m)) return null;
  if (LIST.test(m)) return { type: 'mem-list' };
  if (FORGET_ALL.test(m)) return { type: 'mem-forget', query: '', all: true };
  const r = m.match(REMEMBER);
  if (r) {
    const text = clean(r[1]);
    if (text.length >= 4 && text.length <= 200) return { type: 'mem-remember', text: text.charAt(0).toUpperCase() + text.slice(1) };
  }
  const f = m.match(FORGET);
  if (f && !/^n['’]oublie pas/i.test(m)) {
    const query = clean(f[1]);
    if (query.length >= 2) return { type: 'mem-forget', query };
  }
  return null;
}

const STOP = new Set(
  ('le la les un une des de du d l et ou en au aux a à je tu il elle on nous vous ils mon ma mes ton ta tes son sa ses ce cet cette ces que qui quoi ' +
    'est suis es sont ai as avons pour pas ne se sur dans avec the a an of and or to in on at my your i you is are am it that this with for')
    .split(' ')
);
const norm = (s: string): string => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const tokens = (s: string): string[] => (norm(s).match(/[a-z0-9]{3,}/g) ?? []).filter((w) => !STOP.has(w));
const stem = (w: string): string => w.replace(/(s|x|e|es)$/, '');

/** Souvenirs qui parlent de ce que dit la question (mots en commun), puis les plus récents ; l'identité (prénom) passe toujours. */
export function pickFacts(facts: string[], message: string, k = 8): string[] {
  if (facts.length <= k) return facts;
  const q = new Set(tokens(message).map(stem));
  const scored = facts.map((f, i) => {
    const t = tokens(f).map(stem);
    const overlap = t.filter((w) => q.has(w)).length;
    const id = /^(je m['’]appelle|mon pr[ée]nom|my name|i am called|appelle-moi|call me)/i.test(f) ? 2 : 0;
    return { f, i, score: overlap * 3 + id };
  });
  scored.sort((a, b) => b.score - a.score || a.i - b.i); // à score égal : le plus récent d'abord (la liste est triée récent -> ancien)
  return scored.slice(0, k).map((x) => x.f);
}

/** Souvenirs qui correspondent à ce que la personne veut faire oublier, du plus proche au moins proche. */
export function matchFacts<T extends { content: string }>(facts: T[], query: string): T[] {
  const q = tokens(query).map(stem);
  if (q.length === 0) return [];
  const scored = facts
    .map((f) => {
      const t = new Set(tokens(f.content).map(stem));
      return { f, n: q.filter((w) => t.has(w)).length };
    })
    .filter((x) => x.n > 0 && x.n >= Math.min(q.length, 2));
  const best = Math.max(0, ...scored.map((x) => x.n));
  return scored.filter((x) => x.n === best).map((x) => x.f); // seulement les meilleurs : une égalité = on demande de préciser
}
