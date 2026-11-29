'use client';

import { useRef } from 'react';
import type { CircuitSpec, El, Src } from '@/lib/novaia/circuit';

// Schéma de circuit en échelle, symboles IEC, dessiné en SVG à partir d'un CircuitSpec validé (jamais de HTML venu du modèle).
const EL = 64; // longueur d'un dipôle, borne à borne
const WIRE = 24; // fil entre deux éléments sur le rail du haut
const WV = 18; // fil vertical minimal dans une branche
const TOP = 78;

/** « R1 » -> R avec indice 1 ; « u_C » -> u avec indice C. */
function Txt({ x, y, a = 'middle', text, bold = false }: { x: number; y: number; a?: 'start' | 'middle' | 'end'; text: string; bold?: boolean }) {
  // « R1 = 1 kΩ » : on met en indice la partie après « _ » ou les chiffres collés à la lettre
  const [name, ...rest] = text.split(' = ');
  const m = name.match(/^([^_\d]+?)(?:_(.+)|(\d+))?$/);
  const base = m ? m[1] : name;
  const sub = m ? (m[2] ?? m[3]) : undefined;
  return (
    <text x={x} y={y} textAnchor={a} fontSize="14" fill="currentColor" fontWeight={bold ? 600 : 400} fontFamily="ui-serif, Georgia, 'Times New Roman', serif">
      <tspan fontStyle="italic">{base}</tspan>
      {sub && (
        <tspan fontSize="10" dy="4" fontStyle="normal">
          {sub}
        </tspan>
      )}
      {rest.length > 0 && <tspan dy={sub ? -4 : 0}>{' = ' + rest.join(' = ')}</tspan>}
    </text>
  );
}

const nameOf = (e: { label?: string; value?: string }) => (e.label ? e.label + (e.value ? ' = ' + e.value : '') : (e.value ?? ''));

/** Symbole dessiné à l'horizontale, centré en (0,0), bornes en x = ±32. Renvoie le dessin et un éventuel texte (non tourné). */
function Symbol({ k, src }: { k: string; src?: boolean }) {
  const s = { stroke: 'currentColor', strokeWidth: 2, fill: 'none', strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  switch (k) {
    case 'R':
      return (
        <g {...s}>
          <path d="M-32 0H-20M20 0H32" />
          <rect x="-20" y="-8" width="40" height="16" />
        </g>
      );
    case 'C':
      return (
        <g {...s}>
          <path d="M-32 0H-5M5 0H32M-5 -15V15M5 -15V15" />
        </g>
      );
    case 'L':
      return (
        <g {...s}>
          <path d="M-32 0H-24M24 0H32M-24 0a6 6 0 0 1 12 0a6 6 0 0 1 12 0a6 6 0 0 1 12 0a6 6 0 0 1 12 0" />
        </g>
      );
    case 'K':
      return (
        <g {...s}>
          <path d="M-32 0H-14M14 0H32M-14 0L12 -17" />
          <circle cx="-14" cy="0" r="2.6" fill="currentColor" />
          <circle cx="14" cy="0" r="2.6" fill="currentColor" />
        </g>
      );
    case 'Kf':
      return (
        <g {...s}>
          <path d="M-32 0H32" />
          <circle cx="-14" cy="0" r="2.6" fill="currentColor" />
          <circle cx="14" cy="0" r="2.6" fill="currentColor" />
        </g>
      );
    case 'A':
    case 'V':
    case 'M':
      return (
        <g {...s}>
          <path d="M-32 0H-17M17 0H32" />
          <circle cx="0" cy="0" r="17" />
        </g>
      );
    case 'lamp':
      return (
        <g {...s}>
          <path d="M-32 0H-17M17 0H32M-12 -12L12 12M-12 12L12 -12" />
          <circle cx="0" cy="0" r="17" />
        </g>
      );
    case 'D':
      return (
        <g {...s}>
          <path d="M-32 0H-9M11 0H32M11 -13V13" />
          <path d="M-9 -13V13L11 0Z" />
        </g>
      );
    case 'dc':
      return (
        <g {...s}>
          <path d="M-32 0H-19M19 0H32M-19 0H19" />
          <circle cx="0" cy="0" r="19" />
        </g>
      );
    case 'ac':
      return (
        <g {...s}>
          <path d="M-32 0H-19M19 0H32" />
          <circle cx="0" cy="0" r="19" />
          <path d="M-11 0c3 -9 7 -9 11 0s8 9 11 0" />
        </g>
      );
    case 'battery':
      return (
        <g {...s}>
          <path d="M-32 0H-4M4 0H32M-4 -9V9M4 -17V17" />
        </g>
      );
    case 'isrc':
      return (
        <g {...s}>
          <path d="M-32 0H-19M19 0H32" />
          <circle cx="0" cy="0" r="19" />
          <path d="M-11 0H11M5 -5L11 0L5 5" />
        </g>
      );
    default:
      return src ? null : null;
  }
}

function Arrow({ x1, y1, x2, y2, id }: { x1: number; y1: number; x2: number; y2: number; id: string }) {
  return <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="currentColor" strokeWidth="1.6" markerEnd={`url(#${id})`} />;
}

export default function Circuit({ spec, locale = 'fr' }: { spec: CircuitSpec; locale?: 'fr' | 'en' }) {
  const ref = useRef<SVGSVGElement>(null);
  const fr = locale === 'fr';
  const mk = 'nvc-arrow';

  // hauteur : la plus haute branche, au moins 170
  let H = 170;
  for (const it of spec.top) if ('p' in it) for (const b of it.p) H = Math.max(H, b.length * EL + (b.length + 1) * WV);
  let SP = 96; // écart entre branches en parallèle, élargi si les étiquettes sont longues
  for (const it of spec.top) if ('p' in it) for (const b of it.p) for (const e of b) SP = Math.max(SP, 70 + nameOf(e).length * 7.5);
  const xs = 100;
  const yb = TOP + H;
  const ym = TOP + H / 2;

  const body: React.ReactNode[] = [];
  const dots: React.ReactNode[] = [];
  const wire = (d: string, key: string) => body.push(<path key={key} d={d} stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />);
  const dot = (x: number, y: number, key: string) => dots.push(<circle key={key} cx={x} cy={y} r="3.4" fill="currentColor" />);
  let n = 0;
  const key = () => `k${n++}`;

  // --- source (verticale, + en haut : on tourne de -90°)
  wire(`M${xs} ${TOP}V${yb}`, key());
  if (spec.src) {
    const s: Src = spec.src;
    body.push(
      <g key={key()} transform={`translate(${xs} ${ym}) rotate(-90)`}>
        <rect x="-33" y="-24" width="66" height="48" fill="var(--paper, #fff)" stroke="none" />
        <Symbol k={s.k} src />
      </g>
    );
    const r = s.k === 'battery' ? 18 : 19;
    body.push(
      <text key={key()} x={xs + 8} y={ym - r - 4} fontSize="13" fill="currentColor" textAnchor="start">
        +
      </text>
    );
    const t = nameOf(s);
    if (t) body.push(<Txt key={key()} x={xs - 28} y={ym + 5} a="end" text={t} />);
    if (s.u) {
      body.push(<Arrow key={key()} x1={xs + 30} y1={ym + 28} x2={xs + 30} y2={ym - 28} id={mk} />);
      body.push(<Txt key={key()} x={xs + 38} y={ym + 5} a="start" text={s.u} />);
    }
    if (s.i) {
      body.push(<Arrow key={key()} x1={xs} y1={TOP + 40} x2={xs} y2={TOP + 12} id={mk} />);
      body.push(<Txt key={key()} x={xs - 8} y={TOP + 30} a="end" text={s.i} />);
    }
  }

  // --- rail du haut
  let x = xs;
  let lastWasSeries = false;
  let hasNext = (i: number) => i < spec.top.length - 1;
  let endBottom = xs;

  const horiz = (e: El, cx: number) => {
    body.push(
      <g key={key()} transform={`translate(${cx} ${TOP})`}>
        <rect x="-31" y="-20" width="62" height="40" fill="var(--paper, #fff)" stroke="none" />
        <Symbol k={e.k} />
      </g>
    );
    if (e.k === 'A' || e.k === 'V' || e.k === 'M') body.push(<Txt key={key()} x={cx} y={TOP + 5} text={e.k} bold />);
    const t = e.k === 'A' || e.k === 'V' || e.k === 'M' ? (e.label ?? '') + (e.value ? ' = ' + e.value : '') : nameOf(e);
    if (e.u) {
      // récepteur : la flèche de tension est opposée au courant (vers la gauche)
      body.push(<Arrow key={key()} x1={cx + EL / 2 - 4} y1={TOP - 30} x2={cx - EL / 2 + 4} y2={TOP - 30} id={mk} />);
      body.push(<Txt key={key()} x={cx} y={TOP - 38} text={e.u} />);
      if (t) body.push(<Txt key={key()} x={cx} y={TOP + 38} text={t} />);
    } else if (t) body.push(<Txt key={key()} x={cx} y={TOP - 26} text={t} />);
    if (e.i) {
      body.push(<Arrow key={key()} x1={cx - EL / 2 - WIRE + 5} y1={TOP} x2={cx - EL / 2 - 3} y2={TOP} id={mk} />);
      body.push(<Txt key={key()} x={cx - EL / 2 - WIRE / 2} y={TOP - 8} text={e.i} />);
    }
  };

  const vert = (e: El, cx: number, cy: number) => {
    body.push(
      <g key={key()} transform={`translate(${cx} ${cy}) rotate(90)`}>
        <rect x="-31" y="-20" width="62" height="40" fill="var(--paper, #fff)" stroke="none" />
        <Symbol k={e.k} />
      </g>
    );
    if (e.k === 'A' || e.k === 'V' || e.k === 'M') body.push(<Txt key={key()} x={cx} y={cy + 5} text={e.k} bold />);
    const t = e.k === 'A' || e.k === 'V' || e.k === 'M' ? (e.label ?? '') + (e.value ? ' = ' + e.value : '') : nameOf(e);
    if (t) body.push(<Txt key={key()} x={cx + 28} y={cy + 5} a="start" text={t} />);
    if (e.u) {
      body.push(<Arrow key={key()} x1={cx - 28} y1={cy + EL / 2 - 4} x2={cx - 28} y2={cy - EL / 2 + 4} id={mk} />);
      body.push(<Txt key={key()} x={cx - 35} y={cy + 5} a="end" text={e.u} />);
    }
    if (e.i) {
      body.push(<Arrow key={key()} x1={cx} y1={cy - EL / 2 - WV + 3} x2={cx} y2={cy - EL / 2 - 3} id={mk} />);
      body.push(<Txt key={key()} x={cx + 8} y={cy - EL / 2 - 4} a="start" text={e.i} />);
    }
  };

  spec.top.forEach((it, idx) => {
    if ('s' in it) {
      wire(`M${x} ${TOP}H${x + WIRE}`, key());
      horiz(it.s, x + WIRE + EL / 2);
      wire(`M${x + WIRE + EL} ${TOP}H${x + 2 * WIRE + EL}`, key());
      x += 2 * WIRE + EL;
      lastWasSeries = true;
      endBottom = x;
    } else {
      wire(`M${x} ${TOP}H${x + WIRE}`, key());
      x += WIRE;
      const nb = it.p.length;
      const last = x + (nb - 1) * SP;
      wire(`M${x} ${TOP}H${last}`, key());
      wire(`M${x} ${yb}H${last}`, key());
      it.p.forEach((chain, b) => {
        const bx = x + b * SP;
        const cnt = chain.length;
        wire(`M${bx} ${TOP}V${yb}`, key());
        chain.forEach((e, j) => vert(e, bx, TOP + (H * (j + 1)) / (cnt + 1)));
        if (nb > 1 || hasNext(idx) || spec.out) {
          dot(bx, TOP, key());
          dot(bx, yb, key());
        }
      });
      x = last;
      lastWasSeries = false;
      endBottom = last;
    }
  });
  void hasNext;

  // --- fermeture ou sortie
  let xr = x;
  if (spec.out) {
    const xo = x + 40;
    wire(`M${x} ${TOP}H${xo}`, key());
    wire(`M${xs} ${yb}H${xo}`, key());
    body.push(<circle key={key()} cx={xo} cy={TOP} r="4.5" fill="var(--paper, #fff)" stroke="currentColor" strokeWidth="2" />);
    body.push(<circle key={key()} cx={xo} cy={yb} r="4.5" fill="var(--paper, #fff)" stroke="currentColor" strokeWidth="2" />);
    if (spec.out.u) {
      body.push(<Arrow key={key()} x1={xo + 24} y1={yb - 8} x2={xo + 24} y2={TOP + 8} id={mk} />);
      body.push(<Txt key={key()} x={xo + 32} y={ym + 5} a="start" text={spec.out.u} />);
    }
    xr = xo;
    if (spec.top.length && !('p' in spec.top[spec.top.length - 1])) void lastWasSeries;
  } else if (spec.top.length && 's' in spec.top[spec.top.length - 1]) {
    wire(`M${x} ${TOP}V${yb}`, key());
    wire(`M${xs} ${yb}H${x}`, key());
    xr = x;
  } else {
    wire(`M${xs} ${yb}H${endBottom}`, key());
  }

  // --- masse (bas de la source)
  if (spec.gnd !== false) {
    body.push(
      <g key={key()} stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <path d={`M${xs} ${yb}V${yb + 10}M${xs - 13} ${yb + 10}H${xs + 13}M${xs - 8} ${yb + 16}H${xs + 8}M${xs - 3} ${yb + 22}H${xs + 3}`} fill="none" />
      </g>
    );
  }

  const lastIt = spec.top[spec.top.length - 1];
  let tail = spec.out ? (spec.out.u ? 110 : 50) : 40;
  if (!spec.out && lastIt && 'p' in lastIt) {
    const lb = lastIt.p[lastIt.p.length - 1] ?? [];
    tail = 50 + Math.max(0, ...lb.map((e) => nameOf(e).length)) * 8;
  }
  if (spec.out && lastIt && 'p' in lastIt) tail += 0;
  const width = Math.max(xr + tail, 460);
  const height = yb + 46;

  const download = () => {
    const el = ref.current;
    if (!el) return;
    const clone = el.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.style.color = '#111';
    clone.querySelectorAll('[fill="var(--paper, #fff)"]').forEach((n) => n.setAttribute('fill', '#fff'));
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bg.setAttribute('width', '100%');
    bg.setAttribute('height', '100%');
    bg.setAttribute('fill', '#fff');
    clone.insertBefore(bg, clone.firstChild);
    const blob = new Blob([new XMLSerializer().serializeToString(clone).replace(/currentColor/g, '#111')], { type: 'image/svg+xml' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'circuit.svg';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  return (
    <figure className="my-1 overflow-hidden rounded-3xl border border-line bg-paper px-2 pb-2 pt-3 shadow-[0_8px_30px_-12px_rgba(20,20,40,0.25)]">
      <svg ref={ref} viewBox={`0 0 ${width} ${height}`} className="mx-auto block h-auto w-full max-w-[640px] text-ink" role="img" aria-label={fr ? 'Schéma de circuit électrique' : 'Electrical circuit diagram'}>
        <defs>
          <marker id={mk} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 1L9 5L0 9Z" fill="currentColor" />
          </marker>
        </defs>
        {body}
        {dots}
      </svg>
      <div className="flex justify-end px-2 pt-1">
        <button type="button" onClick={download} className="rounded-full border border-line px-3 py-1 text-xs font-medium text-ink transition hover:bg-accent-soft">
          {fr ? 'Télécharger (SVG)' : 'Download (SVG)'}
        </button>
      </div>
    </figure>
  );
}
