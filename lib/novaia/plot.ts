// lib/novaia/plot.ts
//
// Courbes interactives de NovaIA : le bloc ```nova-plot {...}``` décrit la courbe (formules en texte, paramètres, intervalle) ;
// le navigateur la calcule et la dessine (voir components/novaia/Plot.tsx). Ce fichier : validation du bloc, lecture d'une
// demande (« trace 2 sin(3x) + a »), échantillonnage et graduations. Rien n'est exécuté comme du code : tout passe par expr.ts.
import { ExprError, compile, normalizeExpr, usesX } from '@/lib/novaia/expr';

export type Param = { v: number; min: number; max: number };
export type PlotSpec = { f: string[]; p: Record<string, Param>; x: [number, number]; d?: boolean };

const MAX_F = 4;

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Valide un bloc JSON venu du modèle ou du site. null si invalide. */
export function parsePlot(raw: string): PlotSpec | null {
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    const f = Array.isArray(o.f) ? o.f.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length < 160).slice(0, MAX_F) : [];
    if (f.length === 0) return null;
    for (const s of f) compile(s); // lève si illisible
    const xr = Array.isArray(o.x) ? [num(o.x[0]), num(o.x[1])] : [null, null];
    const x: [number, number] = xr[0] !== null && xr[1] !== null && xr[0] < xr[1] ? [xr[0], xr[1]] : [-10, 10];
    const p: Record<string, Param> = {};
    const po = (o.p && typeof o.p === 'object' ? o.p : {}) as Record<string, Record<string, unknown>>;
    for (const [k, v] of Object.entries(po)) {
      if (!/^[a-z]$/.test(k) || !v) continue;
      const val = num(v.v);
      const min = num(v.min);
      const max = num(v.max);
      if (val !== null && min !== null && max !== null && min < max) p[k] = { v: val, min, max };
    }
    return { f, p, x, ...(o.d === true ? { d: true } : {}) };
  } catch {
    return null;
  }
}

export function defaultParam(v = 1): Param {
  const span = Math.max(5, Math.ceil(Math.abs(v) * 2));
  return { v, min: -span, max: span };
}

/** Échantillonne f sur [x0, x1] ; NaN / ±∞ gardés (le tracé s'interrompt). */
export function sample(fn: (x: number) => number, x0: number, x1: number, n = 600): { x: number[]; y: number[] } {
  const x: number[] = [];
  const y: number[] = [];
  for (let i = 0; i <= n; i++) {
    const xi = x0 + ((x1 - x0) * i) / n;
    let v = NaN;
    try {
      v = fn(xi);
    } catch {
      v = NaN;
    }
    x.push(xi);
    y.push(Number.isFinite(v) ? v : NaN);
  }
  return { x, y };
}

/** Étendue verticale : centiles 2-98 % des valeurs finies, marges, jamais dégénérée. */
export function yRange(series: number[][]): [number, number] {
  const all = series.flat().filter((v) => Number.isFinite(v) && Math.abs(v) < 1e9).sort((a, b) => a - b);
  if (all.length === 0) return [-1, 1];
  const q = (p: number) => all[Math.min(all.length - 1, Math.max(0, Math.floor(p * (all.length - 1))))];
  let lo = q(0.02);
  let hi = q(0.98);
  const full = all[all.length - 1] - all[0];
  if (full < (hi - lo) * 1.3 + 1e-12) {
    lo = all[0];
    hi = all[all.length - 1];
  }
  if (hi - lo < 1e-9) {
    lo -= 1;
    hi += 1;
  }
  const pad = (hi - lo) * 0.08;
  return [lo - pad, hi + pad];
}

/** Graduations « rondes » (1, 2, 5 × 10^n). */
export function ticks(lo: number, hi: number, target = 6): number[] {
  const span = hi - lo;
  if (!(span > 0)) return [lo];
  const raw = span / target;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm < 1.5 ? 1 : norm < 3.5 ? 2 : norm < 7.5 ? 5 : 10) * mag;
  const out: number[] = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi + step * 1e-9; t += step) out.push(Math.abs(t) < step * 1e-9 ? 0 : Number(t.toPrecision(12)));
  return out;
}

export function fmt(v: number, digits = 4): string {
  if (!Number.isFinite(v)) return '—';
  if (v === 0) return '0';
  const a = Math.abs(v);
  if (a >= 1e5 || a < 1e-3) return v.toExponential(2).replace('.', ',').replace('e+', '×10^').replace('e-', '×10^-');
  return Number(v.toPrecision(digits)).toString().replace('.', ',');
}

// ------------------------------------------------------------------------------------------------ demande en langage naturel

export type PlotIntent = { type: 'plot'; text: string; block: string } | { type: 'plotError'; text: string };

const norm = (t: string) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const KNOWN = /^(?:sin|cos|tan|asin|arcsin|acos|arccos|atan|arctan|sinh|cosh|tanh|exp|ln|log|log10|log2|sqrt|abs|sign|floor|ceil|cbrt|pi)$/;

function bound(v: string): number | null {
  try {
    const x = compile(v.replace(',', '.').replace(/(\d)(pi|π)/gi, '$1*pi')).fn(0, {});
    return Number.isFinite(x) ? x : null;
  } catch {
    return null;
  }
}

/** Détecte « trace … » avec une formule en x. null = ce n'est pas une demande de courbe (la phrase part au modèle). */
export function parsePlotIntent(message: string): PlotIntent | null {
  const msg = message.trim();
  if (msg.length < 6 || msg.length > 220) return null;
  const n = norm(msg);
  if (!/\b(trace|tracer|traces|dessine|dessiner|plot|graphe|graphique|courbe|affiche|montre|represente|representer)\b/.test(n)) return null;

  // 1. partie après le verbe
  const verb = msg.match(/\b(trace|tracer|dessine|dessiner|plot|affiche|montre|repr[ée]sente|repr[ée]senter|graphe|graphique|courbe)\b/i);
  if (!verb || verb.index === undefined) return null;
  let rest = msg.slice(verb.index + verb[0].length);

  // 2. intervalle et valeurs de paramètres (cherchés dans toute la fin de phrase, puis retirés)
  let xr: [number, number] | null = null;
  const dom =
    rest.match(/\b(?:pour\s+x\s+)?(?:entre|de|sur)\s+(-?[\d.,]+\s*(?:π|pi)?)\s+(?:et|à|a)\s+(-?[\d.,]+\s*(?:π|pi)?)/i) ||
    rest.match(/(?:\b(?:sur|dans)\s*)?\[\s*(-?[\d.,]+\s*(?:π|pi)?)\s*[;,]\s*(-?[\d.,]+\s*(?:π|pi)?)\s*\]/);
  if (dom) {
    const a = bound(dom[1]);
    const b = bound(dom[2]);
    if (a !== null && b !== null && a < b) xr = [a, b];
    rest = rest.replace(dom[0], ' ');
  }
  const defaults: Record<string, number> = {};
  rest = rest.replace(/(?:^|[\s,;])(?:avec|pour|où|ou|et)?\s*\b([a-df-wz])\s*=\s*(-?\d+(?:[.,]\d+)?)/gi, (_m, k: string, v: string) => {
    defaults[k.toLowerCase()] = Number(v.replace(',', '.'));
    return ' ';
  });

  // 3. retire les mots de liaison
  let expr = rest
    .replace(/^[\s:,]*(?:moi|nous|s'il te pla[iî]t|stp)?\s*/i, '')
    .replace(/^(?:(?:la|le|les|une|un|des|ma|mon)\s+)?(?:courbe|graphe|graphique|fonction|repr[ée]sentation(?: graphique)?)?\s*(?:(?:de|du|des|d')\s*)?(?:la\s+|l')?(?:fonction\s+)?/i, '')
    .replace(/\b(?:s'il te pla[iî]t|stp)\b/gi, '')
    .replace(/[?!.]+$/, '')
    .trim();
  expr = expr.replace(/\bavec\b.*$/i, '').replace(/\s+(?:sur|dans|pour|entre|de|et)\s*$/i, '').trim();
  if (!expr) return null;

  // 4. mots « ordinaires » : ce n'est pas une formule (« trace un schéma… »), on laisse le modèle répondre
  const words = expr.match(/[a-zàâäéèêëîïôöùûüç]{4,}/gi) ?? [];
  if (words.some((w) => !KNOWN.test(w.toLowerCase()) && !/^(?:sinx|cosx|tanx)$/i.test(w) && !/^[a-z]+$/.test(w))) return null;
  if (words.some((w) => /[àâäéèêëîïôöùûüç]/i.test(w))) return null;
  for (const w of words) if (!KNOWN.test(w.toLowerCase()) && w.length >= 4 && !/^(?:sin|cos|tan|exp|log|sqrt|abs)/i.test(w)) return null;

  // 5. plusieurs fonctions : « sin(x) et cos(x) », « x^2 ; x^3 »
  const parts = expr.split(/\s+et\s+|\s*;\s*|\s+puis\s+|,(?![^(]*\))/i).map((s) => normalizeExpr(s)).filter(Boolean);
  if (parts.length === 0 || parts.length > MAX_F) return null;
  const params = new Set<string>();
  let anyX = false;
  for (const p of parts) {
    try {
      const c = compile(p);
      c.params.forEach((q) => params.add(q));
      if (usesX(p)) anyX = true;
    } catch (e) {
      if (!/\bx\b|x[\^²]|\dx|\(x/i.test(expr)) return null;
      return { type: 'plotError', text: `Je n'ai pas réussi à lire « ${p} » (${e instanceof ExprError ? e.message : 'expression illisible'}). Essaie par exemple « trace 2 sin(3x) + 1 » ou « trace x^2 - 3x + 1 entre -2 et 5 ».` };
    }
  }
  if (!anyX) return null;

  const pp: Record<string, Param> = {};
  for (const q of params) pp[q] = defaultParam(defaults[q] ?? 1);
  const trig = parts.some((p) => /sin|cos|tan/i.test(p));
  const spec: PlotSpec = { f: parts, p: pp, x: xr ?? (trig ? [-2 * Math.PI, 2 * Math.PI] : [-10, 10]) };
  const names = parts.map((p) => `f(x) = ${p}`).join(' ; ');
  const hint = params.size ? ' Les curseurs règlent ' + [...params].join(', ') + '.' : '';
  return {
    type: 'plot',
    text: `Voici la courbe — ${names}.${hint} Passe la souris (ou le doigt) sur le graphique pour lire les valeurs, ou saisis un x pour lire f(x).`,
    block: '```nova-plot\n' + JSON.stringify(spec) + '\n```',
  };
}
