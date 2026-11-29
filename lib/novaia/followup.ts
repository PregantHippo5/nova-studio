// lib/novaia/followup.ts
//
// Suivis envoyés par push (côté serveur, appelé chaque minute) : quand notifier, et « est-ce que ça a vraiment changé ? ».
// Fonctions pures (heure de Paris), testées à part. Règles :
//  - heure fixe : une fois par jour (ou le jour choisi), dans les 3 h qui suivent l'heure demandée ;
//  - changement : vérifié toutes les 15 min ; seuls les vrais changements comptent (score, état du match, classement,
//    prix qui bouge d'au moins 1 %, météo qui change de ciel ou de 3° ou plus), pas l'horloge d'un match ni une décimale.

export type FollowTask = {
  id: string;
  title: string;
  follow_query: string | null;
  follow_every: 'daily' | 'weekly' | null;
  follow_day: number | null;
  follow_time: number | null;
  follow_watch: boolean;
  last_sig: string | null;
  last_check: string | null;
  last_push: string | null;
  created_at: string;
};

export type Paris = { ymd: string; minutes: number; weekday: number };

export function paris(d: Date): Paris {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false });
  const p: Record<string, string> = {};
  for (const x of f.formatToParts(d)) p[x.type] = x.value;
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  return { ymd: `${p.year}-${p.month}-${p.day}`, minutes: (Number(p.hour) % 24) * 60 + Number(p.minute), weekday: wd };
}

/** L'heure fixe du suivi est-elle arrivée (et pas déjà envoyée aujourd'hui) ? */
export function scheduledDue(t: FollowTask, now: Date): boolean {
  if (t.follow_time === null) return false;
  const n = paris(now);
  if (t.last_push && paris(new Date(t.last_push)).ymd === n.ymd) return false;
  if (t.follow_every === 'weekly') {
    const day = t.follow_day ?? paris(new Date(t.created_at)).weekday;
    if (n.weekday !== day) return false;
  }
  return n.minutes >= t.follow_time && n.minutes <= t.follow_time + 180;
}

export function watchDue(t: FollowTask, now: Date): boolean {
  if (!t.follow_watch) return false;
  return !t.last_check || now.getTime() - new Date(t.last_check).getTime() >= 15 * 60_000;
}

type Card = Record<string, unknown>;
export function cards(text: string): Card[] {
  const out: Card[] = [];
  for (const m of text.matchAll(/```nova-card\s*([\s\S]*?)```/g)) {
    try {
      const o = JSON.parse(m[1]);
      if (o && typeof o === 'object') out.push(o as Card);
    } catch {
      /* carte illisible : ignorée */
    }
  }
  return out;
}

const num = (s: unknown): number | null => {
  if (typeof s !== 'string') return null;
  const n = Number(s.replace(/[^\d,.-]/g, '').replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

/** Empreinte courte de ce qui compte dans une carte (sert à détecter un changement). */
export function signature(text: string): string {
  const parts: string[] = [];
  for (const c of cards(text)) {
    const k = String(c.k);
    if (k === 'sport') {
      const h = c.home as Record<string, unknown>;
      const a = c.away as Record<string, unknown>;
      parts.push(`sport|${c.state}|${h?.n}|${h?.s}|${a?.n}|${a?.s}`);
    } else if (k === 'classement') {
      const rows = (c.rows as string[][] | undefined) ?? [];
      parts.push('rank|' + rows.slice(0, 3).map((r) => `${r[1]}:${r[3]}`).join(','));
    } else if (k === 'crypto' || k === 'bourse') parts.push(`px|${c.name}|${num(c.price) ?? ''}`);
    else if (k === 'meteo') parts.push(`wx|${c.desc}|${c.temp}`);
  }
  return parts.length ? parts.join(' ; ') : text.replace(/\s+/g, ' ').slice(0, 300);
}

/** Entre deux empreintes : un vrai changement ? */
export function changed(prev: string | null, next: string): boolean {
  if (prev === null) return false; // première mesure : on mémorise sans alerter
  if (prev === next) return false;
  const a = prev.split(' ; ');
  const b = next.split(' ; ');
  if (a.length !== b.length) return true;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    const pa = a[i].split('|');
    const pb = b[i].split('|');
    if (pa[0] === 'px' && pb[0] === 'px') {
      const x = Number(pa[2]);
      const y = Number(pb[2]);
      if (pa[1] === pb[1] && x > 0 && Math.abs(y - x) / x < 0.01) continue; // moins de 1 % : on ignore
    }
    if (pa[0] === 'wx' && pb[0] === 'wx' && pa[1] === pb[1] && Math.abs(Number(pa[2]) - Number(pb[2])) < 3) continue;
    return true;
  }
  return false;
}

/** Phrase courte pour la notification : première ligne utile du résultat. */
export function summary(text: string): string {
  const line = text.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('```') && !l.startsWith('Source'));
  return (line ?? '').replace(/\*\*/g, '').slice(0, 140);
}
