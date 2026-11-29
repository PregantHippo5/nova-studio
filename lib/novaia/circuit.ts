// lib/novaia/circuit.ts
//
// Schémas de circuits NovaIA (symboles IEC comme en cours : résistance = rectangle). Le bloc ```nova-circuit {...}``` décrit un circuit
// « en échelle » : une source à gauche, des éléments EN SÉRIE sur le rail du haut, des branches EN PARALLÈLE (dérivations) vers le rail
// du bas, éventuellement une sortie. Le dessin est fait par le code (components/novaia/Circuit.tsx), pas par le modèle.
// Ce fichier : types, validation, lecture d'une demande (modèles RC/RLC/diviseur…, ou petit langage « schéma E=5V -R=1k |C=10µF sortie »).

export type ElKind = 'R' | 'C' | 'L' | 'K' | 'Kf' | 'A' | 'V' | 'lamp' | 'D' | 'M';
export type El = { k: ElKind; label?: string; value?: string; u?: string; i?: string };
export type SrcKind = 'dc' | 'battery' | 'ac' | 'isrc';
export type Src = { k: SrcKind; label?: string; value?: string; u?: string; i?: string };
export type Item = { s: El } | { p: El[][] };
export type CircuitSpec = { src: Src | null; top: Item[]; out?: { u?: string } | null; gnd?: boolean; title?: string };

const KINDS: ElKind[] = ['R', 'C', 'L', 'K', 'Kf', 'A', 'V', 'lamp', 'D', 'M'];
const SRC: SrcKind[] = ['dc', 'battery', 'ac', 'isrc'];
const str = (v: unknown, n = 28): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : undefined);

function el(o: unknown): El | null {
  if (!o || typeof o !== 'object') return null;
  const r = o as Record<string, unknown>;
  if (!KINDS.includes(r.k as ElKind)) return null;
  return { k: r.k as ElKind, label: str(r.label), value: str(r.value), u: str(r.u, 16), i: str(r.i, 16) };
}

/** Valide un bloc JSON. null si invalide. */
export function parseCircuit(raw: string): CircuitSpec | null {
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    let src: Src | null = null;
    if (o.src && typeof o.src === 'object') {
      const s = o.src as Record<string, unknown>;
      if (SRC.includes(s.k as SrcKind)) src = { k: s.k as SrcKind, label: str(s.label), value: str(s.value), u: str(s.u, 16), i: str(s.i, 16) };
    }
    if (!Array.isArray(o.top) || o.top.length > 14) return null;
    const top: Item[] = [];
    for (const it of o.top) {
      const r = it as Record<string, unknown>;
      if (r && r.s) {
        const e = el(r.s);
        if (!e) return null;
        top.push({ s: e });
      } else if (r && Array.isArray(r.p) && r.p.length >= 1 && r.p.length <= 4) {
        const branches: El[][] = [];
        for (const b of r.p) {
          if (!Array.isArray(b) || b.length < 1 || b.length > 4) return null;
          const chain = b.map(el);
          if (chain.some((x) => x === null)) return null;
          branches.push(chain as El[]);
        }
        top.push({ p: branches });
      } else return null;
    }
    if (top.length === 0 && !src) return null;
    const out = o.out ? { u: str((o.out as Record<string, unknown>).u, 16) } : null;
    return { src, top, out, gnd: o.gnd !== false, title: str(o.title, 60) };
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------------------------------------ valeurs et unités

const DEF_UNIT: Record<string, string> = { R: 'Ω', C: 'F', L: 'H', dc: 'V', battery: 'V', ac: 'V', isrc: 'A' };

/** « 1k » -> « 1 kΩ », « 10u » (condensateur) -> « 10 µF », « 5 » (source) -> « 5 V ». */
export function fmtValue(kind: string, raw: string): string {
  const m = raw.trim().replace(',', '.').match(/^(-?\d*\.?\d+)\s*([pnuµμmkKMG]?)\s*([A-Za-zΩ]*)$/);
  if (!m) return raw.trim().slice(0, 20);
  let [, num, pre, unit] = m;
  if (/^(ohms?|ohm)$/i.test(unit)) unit = 'Ω';
  if (!unit && !pre && DEF_UNIT[kind] === undefined) return num;
  if (pre === 'u' || pre === 'μ') pre = 'µ';
  if (pre === 'K') pre = 'k';
  if (!unit) unit = DEF_UNIT[kind] ?? '';
  else if (unit.length > 0 && 'pnuµμmkKMG'.includes(unit[0]) && unit.length === 1 && !pre && DEF_UNIT[kind]) {
    // « 5m » (source) = 5 m + unité par défaut
    pre = unit === 'u' || unit === 'μ' ? 'µ' : unit;
    unit = DEF_UNIT[kind];
  }
  return `${num} ${pre}${unit}`.trim();
}

const KIND_OF: [RegExp, ElKind][] = [
  [/^kf/i, 'Kf'], [/^[ks]/i, 'K'], [/^r/i, 'R'], [/^c/i, 'C'], [/^l(?!amp)/i, 'L'], [/^a/i, 'A'], [/^v/i, 'V'], [/^d/i, 'D'], [/^m/i, 'M'], [/^(lamp|h)/i, 'lamp'],
];

function elFromToken(tok: string): El | null {
  const m = tok.match(/^([A-Za-z]+\d*)(?:=([^\s]+))?$/);
  if (!m) return null;
  const k = KIND_OF.find(([re]) => re.test(m[1]))?.[1];
  if (!k) return null;
  const value = m[2] ? (k === 'R' || k === 'C' || k === 'L' ? fmtValue(k, m[2]) : m[2]) : undefined;
  return { k, label: m[1], ...(value ? { value } : {}) };
}

// ------------------------------------------------------------------------------------------------ langage de description

const HELP =
  'Pour un circuit précis, écris-le ainsi : « schéma E=5V -R1=1k -L=10mH |C=10µF |R2=2k sortie ». ' +
  '« -X » = élément en série, « |X » = dérivation vers la masse (plusieurs « | » de suite = branches en parallèle, « |R1=1k+C=1µ » = deux éléments en série dans la branche), ' +
  '« sortie » ajoute la tension de sortie. Lettres : R résistance, C condensateur, L bobine, K interrupteur, A ampèremètre, V voltmètre, D diode, M moteur, H lampe.';

/** « E=5V -R=1k |C=10µF sortie » -> CircuitSpec, ou un message d'erreur. */
export function parseDsl(text: string, annotate = false): CircuitSpec | string {
  const toks = text.split(/\s+/).filter(Boolean);
  let src: Src | null = null;
  const top: Item[] = [];
  let out = false;
  let gnd = true;
  let group: El[][] | null = null;
  const flush = () => {
    if (group) top.push({ p: group });
    group = null;
  };
  for (const t of toks) {
    const low = t.toLowerCase();
    if (low === 'sortie' || low === 'sortie:' || low === 'output') {
      flush();
      out = true;
      continue;
    }
    if (low === 'sansmasse' || low === 'sans-masse') {
      gnd = false;
      continue;
    }
    if (low === 'masse') continue;
    const sm = t.match(/^(~|pile|bat)?(E|U|e|u|I|J)(\d*)=([^\s]+)$/);
    if (sm && !src) {
      const isI = /^[IJ]$/.test(sm[2]);
      const kind: SrcKind = isI ? 'isrc' : sm[1] === '~' ? 'ac' : sm[1] === 'pile' || sm[1] === 'bat' ? 'battery' : 'dc';
      src = { k: kind, label: sm[2].toUpperCase() + sm[3], value: fmtValue(kind, sm[4]) };
      continue;
    }
    const lead = t[0];
    if (lead === '-' || lead === '|') {
      const branchTxt = t.slice(1);
      const chain: El[] = [];
      for (const part of branchTxt.split('+')) {
        const e = elFromToken(part);
        if (!e) return `Je n'ai pas compris « ${part || t} ». ${HELP}`;
        chain.push(e);
      }
      if (lead === '-') {
        flush();
        if (chain.length > 1) return `Un élément « - » est seul : pour deux éléments en série, écris « -R=1k -C=1µ ». ${HELP}`;
        top.push({ s: chain[0] });
      } else {
        group = group ?? [];
        if (group.length >= 4) return 'Au maximum 4 branches en parallèle.';
        group.push(chain);
      }
      continue;
    }
    return `Je n'ai pas compris « ${t} ». ${HELP}`;
  }
  flush();
  if (!src && top.length === 0) return HELP;
  if (top.length > 14) return 'Circuit trop long (14 éléments au maximum).';
  const spec: CircuitSpec = { src, top, out: out ? {} : null, gnd };
  if (annotate) autoAnnotate(spec);
  return spec;
}

/** Ajoute les flèches de courant (i) et de tension (u_X) : récepteur pour les dipôles, générateur pour la source. */
export function autoAnnotate(spec: CircuitSpec): void {
  const used = new Set<string>();
  const name = (e: El, k: string) => {
    const n = (e.label || k).replace(/^[A-Za-z]/, '');
    return 'u_' + (e.label ? e.label : k) + (n ? '' : '');
  };
  if (spec.src) {
    spec.src.i = spec.src.i ?? 'i';
    spec.src.u = spec.src.u ?? (spec.src.label ? 'u' : 'u');
  }
  const mark = (e: El) => {
    if (e.k === 'K' || e.k === 'Kf' || e.k === 'A' || e.k === 'V') return;
    const n = name(e, e.k);
    if (!used.has(n)) {
      e.u = n;
      used.add(n);
    }
  };
  for (const it of spec.top) {
    if ('s' in it) mark(it.s);
    else for (const b of it.p) b.forEach(mark);
  }
  if (spec.out) spec.out.u = spec.out.u ?? 'u_s';
}

// ------------------------------------------------------------------------------------------------ demandes en français

const norm = (t: string) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

function valuesFrom(msg: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of msg.matchAll(/\b([RCLEUrcleu])\s*([12]?)\s*=\s*(-?\d+(?:[.,]\d+)?)\s*([pnuµμmkKMG]?)\s*(ohms?|Ω|[FHVA])?(?![A-Za-z])/g)) {
    out[m[1].toUpperCase() + m[2]] = `${m[3]}${m[4] ?? ''}${m[5] ?? ''}`;
  }
  return out;
}

export type CircuitIntent = { type: 'circuit'; text: string; block: string } | { type: 'circuitError'; text: string };

function wrap(spec: CircuitSpec, text: string): CircuitIntent {
  return { type: 'circuit', text, block: '```nova-circuit\n' + JSON.stringify(spec) + '\n```' };
}

/** Détecte une demande de schéma. null = pas un schéma (la phrase part au modèle). */
export function parseCircuitIntent(message: string): CircuitIntent | null {
  const msg = message.trim();
  if (msg.length < 5 || msg.length > 320) return null;
  const n = norm(msg);
  if (!/\b(schema|circuit|dessine|trace|montre|fais|represente|filtre|diviseur|rlc|rc|rl)\b/.test(n)) return null;
  const annotate = /\b(fleche|fleches|oriente|orientes|tension|tensions|courant|courants|annote)\b/.test(n);

  // 1. langage explicite : « schéma : E=5V -R=1k |C=10µF sortie »
  const dsl = msg.match(/\b(?:sch[ée]ma|circuit)\s*:?\s+((?:~|pile|bat)?[EUIJeuij]\d*=\S+(?:\s+[-|+]?\S+)*)/);
  if (dsl && /\s[-|]\S/.test(' ' + dsl[1])) {
    const r = parseDsl(dsl[1], annotate);
    return typeof r === 'string' ? { type: 'circuitError', text: r } : wrap(r, 'Voici le schéma (symboles IEC). Pour le modifier, réécris la ligne avec d’autres valeurs.');
  }

  // 2. modèles classiques
  const v = valuesFrom(msg);
  const val = (k: string, kind: string) => (v[k] ? fmtValue(kind, v[k]) : undefined);
  const E = val('E', 'dc') ?? val('U', 'dc');
  const src: Src = { k: /\balternati|sinuso|\bac\b|\bgbf\b/.test(n) ? 'ac' : 'dc', label: /\balternati|sinuso|\bac\b|\bgbf\b/.test(n) ? 'e' : 'E', ...(E ? { value: E } : {}) };
  const sw = /\binterrupteur\b/.test(n);
  const swItem: Item[] = sw ? [{ s: { k: 'K', label: 'K' } }] : [];
  const R = (name = 'R', key = 'R'): El => ({ k: 'R', label: name, ...(val(key, 'R') ? { value: val(key, 'R') } : {}) });
  const C = (): El => ({ k: 'C', label: 'C', ...(val('C', 'C') ? { value: val('C', 'C') } : {}) });
  const L = (): El => ({ k: 'L', label: 'L', ...(val('L', 'L') ? { value: val('L', 'L') } : {}) });
  const par = /\bparallele\b/.test(n);
  let spec: CircuitSpec | null = null;
  let what = '';

  if (/\bdiviseur\b/.test(n)) {
    spec = { src, top: [...swItem, { s: R('R1', 'R1') }, { p: [[R('R2', 'R2')]] }], out: {}, gnd: true };
    what = 'un pont diviseur de tension';
  } else if (/\bpasse[- ]?bas\b/.test(n) || /\bfiltre\b.*\brc\b|\brc\b.*\bfiltre\b/.test(n)) {
    spec = { src, top: [...swItem, { s: R() }, { p: [[C()]] }], out: {}, gnd: true };
    what = 'un filtre RC passe-bas (sortie aux bornes du condensateur)';
  } else if (/\bpasse[- ]?haut\b/.test(n)) {
    spec = { src, top: [...swItem, { s: C() }, { p: [[R()]] }], out: {}, gnd: true };
    what = 'un filtre RC passe-haut (sortie aux bornes de la résistance)';
  } else if (/\brlc\b/.test(n)) {
    spec = par ? { src, top: [...swItem, { p: [[R()], [L()], [C()]] }], gnd: true } : { src, top: [...swItem, { s: R() }, { s: L() }, { s: C() }], gnd: true };
    what = par ? 'un circuit RLC parallèle' : 'un circuit RLC série';
  } else if (/\brc\b/.test(n)) {
    spec = par ? { src, top: [...swItem, { p: [[R()], [C()]] }], gnd: true } : { src, top: [...swItem, { s: R() }, { s: C() }], gnd: true };
    what = par ? 'un circuit RC parallèle' : 'un circuit RC série';
  } else if (/\brl\b/.test(n)) {
    spec = par ? { src, top: [...swItem, { p: [[R()], [L()]] }], gnd: true } : { src, top: [...swItem, { s: R() }, { s: L() }], gnd: true };
    what = par ? 'un circuit RL parallèle' : 'un circuit RL série';
  }
  if (!spec) return null;
  if (annotate) autoAnnotate(spec);
  return wrap(spec, `Voici ${what}${annotate ? ', avec les flèches de courant et de tension (récepteur pour les dipôles, générateur pour la source)' : ''}. Pour un autre circuit, écris par exemple « schéma E=5V -R=1k |C=10µF sortie ». Ajoute « avec les tensions et courants » pour les flèches.`);
}
