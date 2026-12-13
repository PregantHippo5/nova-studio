// lib/novaia/card.ts
//
// Un bloc ```nova-card``` contient un JSON fabriqué par le serveur du Space à partir de services publics (météo, cours, scores).
// On le revalide ici comme tout ce qui vient d'ailleurs : textes tronqués, nombres finis, listes plafonnées. Jamais de HTML.

export type Row = [string, string];
export type Icon = 'sun' | 'cloud-sun' | 'cloud' | 'rain' | 'snow' | 'storm' | 'fog';
const ICONS: readonly Icon[] = ['sun', 'cloud-sun', 'cloud', 'rain', 'snow', 'storm', 'fog'];

export type PriceCard = { k: 'crypto' | 'bourse'; name: string; sym: string; price: string; chg?: number; rows: Row[]; spark?: number[]; sugg: string[] };
export type WeatherCard = {
  k: 'meteo';
  place: string;
  temp: number;
  desc: string;
  icon: Icon;
  rows: Row[];
  days: { d: string; min: number; max: number; icon: Icon; p?: number }[];
  sugg: string[];
};
export type Side = { n: string; a: string; s: string | null; logo?: string };
export type SportCard = { k: 'sport'; league: string; home: Side; away: Side; state: 'pre' | 'live' | 'final'; detail: string; sugg: string[] };
export type RankCard = { k: 'classement'; title: string; rows: string[][]; sugg: string[] };
export type FicheCard = { k: 'fiche'; title: string; desc: string; text: string; img?: string; url?: string; sugg: string[] };
export type PistesCard = { k: 'pistes'; title: string; sugg: string[] };
export type CardData = PriceCard | WeatherCard | SportCard | RankCard | FicheCard | PistesCard;

const str = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : '');
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const icon = (v: unknown): Icon => (ICONS as readonly string[]).includes(v as string) ? (v as Icon) : 'cloud';

function rows(v: unknown): Row[] {
  if (!Array.isArray(v)) return [];
  const out: Row[] = [];
  for (const r of v.slice(0, 6)) if (Array.isArray(r) && typeof r[0] === 'string' && typeof r[1] === 'string') out.push([r[0].slice(0, 30), r[1].slice(0, 40)]);
  return out;
}

function side(v: unknown): Side | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const n = str(o.n, 40);
  if (!n) return null;
  const s = typeof o.s === 'string' || typeof o.s === 'number' ? String(o.s).slice(0, 4) : null;
  const logo = typeof o.logo === 'string' && /^https:\/\/a\.espncdn\.com\/[\w\-./]+$/.test(o.logo) ? o.logo.slice(0, 200) : undefined;
  return { n, a: str(o.a, 5), s, ...(logo ? { logo } : {}) };
}

function sugg(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === 'string' && x.trim().length > 2).map((x) => x.slice(0, 60)).slice(0, 3);
}

function spark(v: unknown): number[] | undefined {
  if (!Array.isArray(v) || v.length < 4) return undefined;
  const out = v.slice(0, 80).filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
  return out.length >= 4 ? out : undefined;
}

export function parseCard(raw: string): CardData | null {
  let j: unknown;
  try {
    j = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!j || typeof j !== 'object') return null;
  const o = j as Record<string, unknown>;
  if (o.k === 'crypto' || o.k === 'bourse') {
    const name = str(o.name, 40);
    const price = str(o.price, 30);
    if (!name || !price) return null;
    const chg = num(o.chg);
    const sp = spark(o.spark);
    return { k: o.k, name, sym: str(o.sym, 12), price, ...(chg !== null ? { chg } : {}), rows: rows(o.rows), ...(sp ? { spark: sp } : {}), sugg: sugg(o.sugg) };
  }
  if (o.k === 'meteo') {
    const temp = num(o.temp);
    const place = str(o.place, 60);
    if (temp === null || !place || !Array.isArray(o.days)) return null;
    const days: WeatherCard['days'] = [];
    for (const d of o.days.slice(0, 5)) {
      if (!d || typeof d !== 'object') continue;
      const x = d as Record<string, unknown>;
      const mn = num(x.min);
      const mx = num(x.max);
      if (mn === null || mx === null) continue;
      const p = num(x.p);
      days.push({ d: str(x.d, 5), min: mn, max: mx, icon: icon(x.i), ...(p !== null ? { p } : {}) });
    }
    return { k: 'meteo', place, temp, desc: str(o.desc, 40), icon: icon(o.i), rows: rows(o.rows), days, sugg: sugg(o.sugg) };
  }
  if (o.k === 'sport') {
    const home = side(o.home);
    const away = side(o.away);
    const state = o.state === 'live' || o.state === 'final' || o.state === 'pre' ? o.state : null;
    if (!home || !away || !state) return null;
    return { k: 'sport', league: str(o.league, 30), home, away, state, detail: str(o.detail, 60), sugg: sugg(o.sugg) };
  }
  if (o.k === 'fiche') {
    const title = str(o.title, 80);
    const text = str(o.text, 420);
    if (!title) return null;
    const img = typeof o.img === 'string' && /^https:\/\/(?:(?:upload|thumb)\.wikimedia\.org\/|commons\.wikimedia\.org\/wiki\/Special:FilePath\/)[^\s"'<>\\]+$/.test(o.img) ? o.img.slice(0, 300) : undefined;
    const url = typeof o.url === 'string' && /^https:\/\/(fr|en)\.wikipedia\.org\/wiki\/[^\s"<>]+$/.test(o.url) ? o.url.slice(0, 300) : undefined;
    return { k: 'fiche', title, desc: str(o.desc, 120), text, ...(img ? { img } : {}), ...(url ? { url } : {}), sugg: sugg(o.sugg) };
  }
  if (o.k === 'pistes') {
    const title = str(o.title, 140);
    const s = sugg(o.sugg);
    if (!title || s.length === 0) return null;
    return { k: 'pistes', title, sugg: s };
  }
  if (o.k === 'classement') {
    if (!Array.isArray(o.rows)) return null;
    const rs: string[][] = [];
    for (const r of o.rows.slice(0, 12)) if (Array.isArray(r)) rs.push(r.slice(0, 4).map((c) => str(c, 40)));
    if (rs.length === 0) return null;
    return { k: 'classement', title: str(o.title, 80), rows: rs, sugg: sugg(o.sugg) };
  }
  return null;
}
