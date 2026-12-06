/**
 * Détecte, dans un message de la personne, une phrase sur elle-même qui mérite peut-être d'être retenue
 * (« je suis en PTSI », « j'habite à Lyon », « mon sport, c'est le foot US »). Aucun modèle, aucun serveur : un simple filtre.
 * Rien n'est enregistré sans que la personne confirme, avec sa propre phrase. Les sujets sensibles ne sont jamais proposés.
 */
const START = /^(i am|i['’]m|i live|i study|i play|i work|i like|i love|i prefer|i have|i['’]ve|i do|my |je suis|j['’]ai|j['’]habite|je vis|je m['’]appelle|je fais|je joue|je pratique|j['’]étudie|je travaille|je prépare|j['’]adore|j['’]aime|je préfère|mon |ma |mes |ma passion|mon but)/i;
const SENSITIVE_RE = /(health|sick|depress|password|credit card|phone number|salary|religio|politic|suicid|santé|malad|dépress|anxi|cancer|handicap|mot de passe|mdp|password|carte (bancaire|bleue)|iban|rib\b|adresse|téléphone|numéro|suicid|drogue|religi|politi|vote|orientation|salaire|dettes?|argent|@|https?:|\d{6,})/i;
const PASSING = /(tired|hungry|thirsty|happy right|sad|angry|stressed|late|right now|tonight|today|tomorrow|fatigu|faim|soif|content|triste|énervé|stress|pas bien|mal à|en retard|ici|maintenant|ce soir|aujourd|demain|là\b|ennui)/i;

/** Vrai si la phrase touche à un sujet qu'on ne garde jamais en mémoire (santé, mots de passe, adresse, argent, opinions...). */
export const isSensitiveFact = (t: string): boolean => SENSITIVE_RE.test(t);

export function detectFact(text: string, known: string[] = []): string | null {
  const sentences = text.replace(/\s+/g, ' ').split(/(?<=[.!])\s+|\n/);
  for (const raw of sentences) {
    const s = raw.trim().replace(/[.!\s]+$/, '');
    if (s.length < 8 || s.length > 160 || s.includes('?')) continue;
    if (!START.test(s) || SENSITIVE_RE.test(s) || PASSING.test(s)) continue;
    const key = s.toLowerCase();
    if (known.some((k) => k.toLowerCase() === key)) continue;
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  return null;
}
