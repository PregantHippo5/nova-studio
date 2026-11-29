// lib/novaia/tasks.ts
//
// Planning de NovaIA : types, lecture d'une phrase (« rappelle-moi demain à 18h de faire l'exo 5 »), dates en français.
// Tout est fait par du code (pas de GPU, pas de quota) : le modèle n'invente jamais une date.
// Fonctions pures, testables.

export type Kind = 'todo' | 'rappel' | 'devoir' | 'suivi';
export type Task = {
  id: string;
  title: string;
  kind: Kind;
  subject: string | null;
  due_at: string | null;
  done: boolean;
  notify: boolean;
  notified_at: string | null;
  follow_query: string | null;
  follow_every: 'daily' | 'weekly' | null;
  follow_day: number | null;
  follow_time: number | null;
  follow_watch: boolean;
  last_result: string | null;
  last_run: string | null;
  created_at: string;
};

export type Draft = {
  kind: Kind;
  title: string;
  subject?: string;
  due?: Date;
  hasTime?: boolean;
  notify: boolean;
  follow?: { query: string; every: 'daily' | 'weekly'; day?: number; time?: number; watch?: boolean };
};

export type Intent = { type: 'add'; draft: Draft } | { type: 'open' } | { type: 'ask'; text: string };

const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MONTHS = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'];
const SUBJECTS: [RegExp, string][] = [
  [/\bmaths?\b|\bmathematiques\b/, 'Maths'], [/\bphysique\b|\bphy\b/, 'Physique'], [/\bchimie\b/, 'Chimie'],
  [/\bsi\b|sciences? de l'ingenieur/, 'SI'], [/\binfo(?:rmatique)?\b/, 'Info'], [/\banglais\b/, 'Anglais'],
  [/\bfrancais\b|\blettres\b/, 'Français'], [/\bphilo(?:sophie)?\b/, 'Philo'], [/\bhistoire\b/, 'Histoire'], [/\bespagnol\b/, 'Espagnol'],
];

export function norm(t: string): string {
  return t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’]/g, "'");
}

function atTime(d: Date, h: number, m = 0): Date {
  const x = new Date(d);
  x.setHours(h, m, 0, 0);
  return x;
}

/** Cherche une date/heure dans la phrase normalisée. Renvoie la date, si une heure précise a été donnée, et le texte restant. */
export function findWhen(raw: string, now: Date): { due?: Date; hasTime: boolean; rest: string } {
  let s = ' ' + norm(raw) + ' ';
  let day: Date | undefined;
  let h: number | undefined;
  let m = 0;
  const cut = (re: RegExp) => {
    s = s.replace(re, ' ');
  };

  let r: RegExpMatchArray | null;
  if ((r = s.match(/\bdans (\d{1,3}|une|un|deux|trois) ?(minutes?|min|heures?|h|jours?|j|semaines?)\b/))) {
    const n = ({ une: 1, un: 1, deux: 2, trois: 3 } as Record<string, number>)[r[1]] ?? Number(r[1]);
    const u = r[2];
    const due = new Date(now);
    if (u.startsWith('m')) due.setMinutes(due.getMinutes() + n);
    else if (u.startsWith('h')) due.setHours(due.getHours() + n);
    else if (u.startsWith('s')) due.setDate(due.getDate() + 7 * n);
    else due.setDate(due.getDate() + n);
    cut(r[0].startsWith(' ') ? new RegExp(r[0]) : /\bdans (\d{1,3}|une|un|deux|trois) ?(minutes?|min|heures?|h|jours?|j|semaines?)\b/);
    const exact = !u.startsWith('j') && !u.startsWith('s');
    return { due, hasTime: exact, rest: s.replace(/\s+/g, ' ').trim() };
  }

  if ((r = s.match(/\bapres[- ]demain\b/))) {
    day = new Date(now);
    day.setDate(day.getDate() + 2);
    cut(/\bapres[- ]demain\b/);
  } else if ((r = s.match(/\bdemain\b/))) {
    day = new Date(now);
    day.setDate(day.getDate() + 1);
    cut(/\bdemain\b/);
  } else if ((r = s.match(/\b(aujourd'?hui|ce soir|ce matin|cet apres-midi|tonight|today)\b/))) {
    day = new Date(now);
    if (r[1] === 'ce soir' || r[1] === 'tonight') h = 20;
    else if (r[1] === 'ce matin') h = 9;
    else if (r[1] === 'cet apres-midi') h = 15;
    cut(/\b(aujourd'?hui|ce soir|ce matin|cet apres-midi|tonight|today)\b/);
  } else if ((r = s.match(new RegExp(`\\b(?:ce |le |pour |avant |d'ici )?(${DAYS.join('|')})(?: prochain)?\\b`)))) {
    const target = DAYS.indexOf(r[1]);
    day = new Date(now);
    let add = (target - day.getDay() + 7) % 7;
    if (add === 0) add = 7;
    day.setDate(day.getDate() + add);
    cut(new RegExp(`\\b(?:ce |le |pour |avant |d'ici )?(${DAYS.join('|')})(?: prochain)?\\b`));
  } else if ((r = s.match(new RegExp(`\\b(?:le |pour |avant |d'ici )?(\\d{1,2}) (${MONTHS.join('|')})(?: (\\d{4}))?\\b`)))) {
    day = new Date(now.getFullYear(), MONTHS.indexOf(r[2]), Number(r[1]));
    if (r[3]) day.setFullYear(Number(r[3]));
    else if (day.getTime() < now.getTime() - 86_400_000) day.setFullYear(day.getFullYear() + 1);
    cut(new RegExp(`\\b(?:le |pour |avant |d'ici )?(\\d{1,2}) (${MONTHS.join('|')})(?: (\\d{4}))?\\b`));
  } else if ((r = s.match(/\b(?:le |pour |avant )?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/))) {
    day = new Date(now.getFullYear(), Number(r[2]) - 1, Number(r[1]));
    if (r[3]) day.setFullYear(r[3].length === 2 ? 2000 + Number(r[3]) : Number(r[3]));
    else if (day.getTime() < now.getTime() - 86_400_000) day.setFullYear(day.getFullYear() + 1);
    cut(/\b(?:le |pour |avant )?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  }

  if ((r = s.match(/\b(?:a |vers )?(\d{1,2}) ?(?:h|:) ?(\d{2})?\b/))) {
    const hh = Number(r[1]);
    if (hh <= 24) {
      h = hh === 24 ? 0 : hh;
      m = r[2] ? Number(r[2]) : 0;
      cut(/\b(?:a |vers )?(\d{1,2}) ?(?:h|:) ?(\d{2})?\b/);
    }
  }
  if (/\b(du soir|pm)\b/.test(s) && h !== undefined && h < 12) {
    h += 12;
    cut(/\b(du soir|pm)\b/);
  }

  if (!day && h === undefined) return { hasTime: false, rest: s.replace(/\s+/g, ' ').trim() };
  const base = day ?? new Date(now);
  let due = atTime(base, h ?? 9, m);
  if (!day && due.getTime() <= now.getTime()) due = new Date(due.getTime() + 86_400_000); // « à 18h » déjà passé : demain
  return { due, hasTime: h !== undefined, rest: s.replace(/\s+/g, ' ').trim() };
}

const LIVE = /\b(score|match|resultat|prix|cours|bitcoin|btc|ethereum|eth|solana|action|bourse|nasdaq|cac ?40|meteo|classement|f1|formule ?1)\b/;

function cleanTitle(t: string): string {
  const x = t
    .replace(/^(?:de |d'|que |to |que je |qu'il faut |qu'on )\s*/i, '')
    .replace(/\b(?:s'il (?:te|vous) plait|stp|svp|please)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:de |d'|que )\s*/i, '');
  return x.charAt(0).toUpperCase() + x.slice(1);
}

/** Retire du texte ORIGINAL les parties qui ont servi (verbe déclencheur, date) en gardant l'orthographe et les accents. */
function titleFromOriginal(original: string, strip: RegExp[]): string {
  let t = original;
  for (const re of strip) t = t.replace(re, ' ');
  return cleanTitle(t);
}

const DATE_WORDS_ORIG = new RegExp(
  [
    "\\bapr[eè]s[- ]demain\\b", '\\bdemain\\b', "\\b(?:aujourd'?hui|ce soir|ce matin|cet apr[eè]s-midi)\\b",
    `\\b(?:ce |le |pour |avant |d'ici )?(?:${DAYS.join('|')})(?: prochain)?\\b`,
    `\\b(?:le |pour |avant |d'ici )?\\d{1,2} (?:janvier|f[eé]vrier|mars|avril|mai|juin|juillet|ao[uû]t|septembre|octobre|novembre|d[eé]cembre)(?: \\d{4})?\\b`,
    '\\b(?:le |pour |avant )?\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?\\b', '\\bdans (?:\\d{1,3}|une?|deux|trois) ?(?:minutes?|min|heures?|h|jours?|j|semaines?)\\b',
    '\\b(?:[àa] |vers )?\\d{1,2} ?(?:h|:) ?\\d{0,2}\\b', '\\b(?:du soir)\\b',
  ].join('|'),
  'gi'
);

/** Une phrase de l'utilisateur est-elle une demande de planning ? Sinon null (la phrase part au modèle comme d'habitude). */
export function parseIntent(message: string, now: Date = new Date()): Intent | null {
  const msg = message.trim();
  if (msg.length < 6 || msg.length > 280 || msg.split(/\s+/).length > 40) return null;
  const n = norm(msg);

  if (/\b(montre|affiche|ouvre|voir|quelles?|what|show|open)\b.*\b(mes? (?:taches?|planning|rappels?|liste|suivis?|devoirs?)|my (?:tasks|planning|reminders))\b/.test(n) || /^(?:mes? taches?|mon planning|my tasks)\s*\??$/.test(n)) {
    return { type: 'open' };
  }

  // --- suivi automatique : « suis le score des Vikings chaque dimanche », « préviens-moi du prix du BTC tous les soirs »
  const suit = /\b(suis|suivre|surveille|previens[- ]moi|tiens[- ]moi (?:au courant|informe)|follow|track)\b/.test(n);
  const every = n.match(/\b(chaque|tous les|toutes les|every)\b ?(jours?|soirs?|matins?|semaines?|dimanches?|lundis?|mardis?|mercredis?|jeudis?|vendredis?|samedis?|day|week)?/);
  if ((suit || every) && LIVE.test(n) && !/\brappelle/.test(n)) {
    const dayIdx = every ? DAYS.findIndex((d) => (every[2] ?? '').startsWith(d)) : -1;
    const weekly = dayIdx >= 0 || /\bsemaine|week\b/.test(every?.[2] ?? '');
    const hm = n.match(/\b(?:a |vers )?(\d{1,2}) ?h ?(\d{2})?\b/);
    const time = hm && Number(hm[1]) < 24 ? Number(hm[1]) * 60 + (hm[2] ? Number(hm[2]) : 0) : undefined;
    const watch = /\b(change|changement|bouge|evolue|nouveau|dès que|des que)\b/.test(n);
    const ping = /\b(previens|tiens[- ]moi|notifie|notif|alerte)\b/.test(n);
    const q = msg
      .replace(/\b(?:[àa] |vers )?\d{1,2} ?h ?\d{0,2}\b/gi, ' ')
      .replace(/\b(?:et )?(?:(?:d[èe]s que|quand|si) )?(?:[çc]a |il |le r[ée]sultat )?(?:change|bouge|[ée]volue)\b/gi, ' ')
      .replace(/\b(?:suis|suivre|surveille|pr[ée]viens[- ]moi(?: (?:de|du|des|d'))?|tiens[- ]moi (?:au courant|inform[ée])(?: (?:de|du|des|d'))?)\b/gi, ' ')
      .replace(/\b(?:chaque|tous les|toutes les)\b ?(?:jours?|soirs?|matins?|semaines?|dimanches?|lundis?|mardis?|mercredis?|jeudis?|vendredis?|samedis?)?/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/(?:\s+(?:[àa]|et|de|du|le|la|les))+$/i, '')
      .trim();
    if (q.length < 4) return { type: 'ask', text: 'Que veux-tu que je suive ? Par exemple « suis le score des Vikings chaque dimanche ».' };
    const title = cleanTitle(q);
    return { type: 'add', draft: { kind: 'suivi', title, notify: ping || watch || time !== undefined, follow: { query: q, every: weekly ? 'weekly' : 'daily', ...(dayIdx >= 0 ? { day: dayIdx } : {}), time: time ?? 9 * 60, watch } } };
  }

  // --- rappel
  const rappel = /\b(rappelle[- ]moi|rappel(?:er)? moi|rappelle|remind me|programme un rappel|mets? un rappel)\b/.test(n);
  // --- ajout à la liste / planning
  const ajout = /\b(ajoute|ajouter|note|noter|mets|mettre|enregistre|planifie|programme|add)\b/.test(n) && /\b(liste|taches?|todo|to-?do|planning|agenda|devoirs?|a faire|tasks?)\b/.test(n);
  if (!rappel && !ajout) return null;

  const { due, hasTime } = findWhen(msg, now);
  const strip = [
    /\b(?:rappelle[- ]moi|rappel(?:er)? moi|remind me(?: to)?|programme un rappel|mets? un rappel)\b/gi,
    /\b(?:ajoute|ajouter|note|noter|mets|mettre|enregistre|planifie|programme|add)\b/gi,
    /(?:^|\s)(?:[àa]|dans|sur|to|on)\s+(?:ma|mon|my)\s+(?:liste(?: de t[âa]ches)?|todo|to-?do|planning|agenda|t[âa]ches?|devoirs)\b/gi,
    /(?:^|\s)(?:[àa]|vers)\s+(?=\d{1,2}\s?(?:h|:))/gi,
    /\b(?:la t[âa]che|le rappel|la chose|le devoir)\s*:?/gi,
    DATE_WORDS_ORIG,
  ];
  const title = titleFromOriginal(msg, strip).replace(/^[:,\-–\s]+|[:,\-–\s]+$/g, '');
  if (title.length < 2) return { type: 'ask', text: 'Quoi exactement ? Par exemple « rappelle-moi demain à 18h de faire l\'exo 5 ».' };

  const subject = SUBJECTS.find(([re]) => re.test(n))?.[1];
  const devoir = /\b(dm|ds|devoir|devoirs|colle|tp|controle|exam(?:en)?|concours)\b/.test(n);
  const kind: Kind = devoir ? 'devoir' : rappel || due ? 'rappel' : 'todo';
  if (rappel && !due) return { type: 'ask', text: 'Pour quand ? Par exemple « demain à 18h », « lundi », « dans 2 heures ».' };

  return { type: 'add', draft: { kind, title, ...(subject ? { subject } : {}), ...(due ? { due, hasTime } : {}), notify: kind === 'rappel' || (kind === 'devoir' && !!due && hasTime) } };
}

export function fmtDue(iso: string | null, locale: 'fr' | 'en' = 'fr', now: Date = new Date()): string {
  if (!iso) return '';
  const d = new Date(iso);
  const day0 = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day0(d) - day0(now)) / 86_400_000);
  const hasTime = !(d.getHours() === 9 && d.getMinutes() === 0) || false;
  const hh = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const fr = locale === 'fr';
  const label =
    diff === 0 ? (fr ? "aujourd'hui" : 'today') : diff === 1 ? (fr ? 'demain' : 'tomorrow') : diff === -1 ? (fr ? 'hier' : 'yesterday') :
      d.toLocaleDateString(fr ? 'fr-FR' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  return hasTime ? `${label} · ${hh}` : label;
}

/** Un suivi doit-il être rafraîchi maintenant ? daily : pas encore fait aujourd'hui ; weekly : jour choisi, pas encore fait aujourd'hui. */
export function followStale(t: Task, now: Date = new Date()): boolean {
  if (t.kind !== 'suivi' || t.done || !t.follow_query) return false;
  if (!t.last_run) return true;
  const last = new Date(t.last_run);
  const today0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (last.getTime() >= today0) return false; // déjà fait aujourd'hui
  if (t.follow_every === 'weekly' && t.follow_day !== null) return now.getDay() === t.follow_day || now.getTime() - last.getTime() > 7 * 86_400_000;
  return true;
}

export function confirmText(d: Draft, locale: 'fr' | 'en' = 'fr'): string {
  const when = d.due ? fmtDue(d.due.toISOString(), locale) : '';
  const nm = d.kind === 'suivi' ? 'Suivi' : d.kind === 'rappel' ? 'Rappel' : d.kind === 'devoir' ? 'Devoir' : 'Tâche';
  let t = `✅ ${nm} ajouté : « ${d.title} »${d.subject ? ` (${d.subject})` : ''}${when ? ` — ${when}` : ''}.`;
  if (d.kind === 'suivi' && d.follow) {
    const dn = d.follow.day !== undefined ? DAYS[d.follow.day] : '';
    t += d.follow.every === 'weekly' ? ` Je le mets à jour chaque ${dn || 'semaine'}.` : ' Je le mets à jour chaque jour.';
    if (d.notify && d.follow.time !== undefined) t += ` Notification à ${String(Math.floor(d.follow.time / 60)).padStart(2, '0')}:${String(d.follow.time % 60).padStart(2, '0')}${d.follow.watch ? ' et dès que ça change' : ''}.`;
  } else if (d.notify) t += ' Je te préviendrai.';
  return t + '\n\nTon planning est dans le bouton « Tâches » en haut.';
}
