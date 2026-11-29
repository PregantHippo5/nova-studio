'use client';

import { useMemo, useRef, useState } from 'react';
import { compile, type Compiled } from '@/lib/novaia/expr';
import { defaultParam, fmt, sample, ticks, yRange, type Param, type PlotSpec } from '@/lib/novaia/plot';

const COLORS = ['#3c5afb', '#ef6c3d', '#10b981', '#a855f7'];
const W = 640;
const H = 360;
const M = { l: 46, r: 14, t: 12, b: 28 };

type Line = { ok: boolean; err?: string; c: Compiled | null };

function useCompiled(exprs: string[]): Line[] {
  return useMemo(
    () =>
      exprs.map((s) => {
        try {
          return { ok: true, c: compile(s) };
        } catch (e) {
          return { ok: false, err: e instanceof Error ? e.message : 'illisible', c: null };
        }
      }),
    [exprs]
  );
}

/** Courbe interactive : formules modifiables, curseurs de paramètres, lecture au curseur, saisie d'un x, dérivée. */
export default function Plot({ spec, locale = 'fr' }: { spec: PlotSpec; locale?: 'fr' | 'en' }) {
  const fr = locale === 'fr';
  const [exprs, setExprs] = useState<string[]>(spec.f);
  const [params, setParams] = useState<Record<string, Param>>(spec.p);
  const [dom, setDom] = useState<[number, number]>(spec.x);
  const [domText, setDomText] = useState<[string, string]>([String(+spec.x[0].toFixed(3)), String(+spec.x[1].toFixed(3))]);
  const [deriv, setDeriv] = useState(!!spec.d);
  const [hover, setHover] = useState<number | null>(null);
  const [typed, setTyped] = useState('');
  const svgRef = useRef<SVGSVGElement>(null);

  const lines = useCompiled(exprs);
  const names = useMemo(() => [...new Set(lines.flatMap((l) => l.c?.params ?? []))].sort(), [lines]);
  const values = useMemo(() => {
    const o: Record<string, number> = {};
    for (const n of names) o[n] = (params[n] ?? defaultParam(1)).v;
    return o;
  }, [names, params]);

  const [x0, x1] = dom;
  const data = useMemo(() => {
    const out: { color: string; x: number[]; y: number[]; d?: number[] }[] = [];
    lines.forEach((l, i) => {
      if (!l.c) return;
      const f = l.c.fn;
      const s = sample((x) => f(x, values), x0, x1);
      let d: number[] | undefined;
      if (deriv) {
        const h = (x1 - x0) / 4000;
        d = s.x.map((x) => {
          const a = f(x + h, values);
          const b = f(x - h, values);
          const v = (a - b) / (2 * h);
          return Number.isFinite(v) ? v : NaN;
        });
      }
      out.push({ color: COLORS[i % COLORS.length], x: s.x, y: s.y, d });
    });
    return out;
  }, [lines, values, x0, x1, deriv]);

  const [y0, y1] = useMemo(() => yRange(data.flatMap((s) => (s.d ? [s.y, s.d] : [s.y]))), [data]);
  const sx = (x: number) => M.l + ((x - x0) / (x1 - x0)) * (W - M.l - M.r);
  const sy = (y: number) => M.t + (1 - (y - y0) / (y1 - y0)) * (H - M.t - M.b);

  const path = (xs: number[], ys: number[]) => {
    let d = '';
    let pen = false;
    const jump = (y1 - y0) * 0.9;
    for (let i = 0; i < xs.length; i++) {
      const y = ys[i];
      if (!Number.isFinite(y) || y < y0 - (y1 - y0) * 3 || y > y1 + (y1 - y0) * 3) {
        pen = false;
        continue;
      }
      if (pen && Math.abs(y - ys[i - 1]) > jump) pen = false; // asymptote (tan, 1/x) : on lève le crayon
      d += `${pen ? 'L' : 'M'}${sx(xs[i]).toFixed(1)} ${sy(y).toFixed(1)}`;
      pen = true;
    }
    return d;
  };

  const typedX = (() => {
    const v = Number(typed.replace(',', '.'));
    if (typed.trim() === '') return null;
    try {
      const c = compile(typed.replace(',', '.')).fn(0, {});
      return Number.isFinite(c) ? c : Number.isFinite(v) ? v : null;
    } catch {
      return Number.isFinite(v) ? v : null;
    }
  })();
  const readX = hover ?? typedX;

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r) return;
    const px = ((e.clientX - r.left) / r.width) * W;
    const x = x0 + ((px - M.l) / (W - M.l - M.r)) * (x1 - x0);
    setHover(x >= x0 && x <= x1 ? x : null);
  };

  const gx = ticks(x0, x1, 8);
  const gy = ticks(y0, y1, 6);
  const readout = readX === null ? [] : lines.map((l, i) => (l.c ? { i, v: l.c.fn(readX, values), d: deriv ? (l.c.fn(readX + (x1 - x0) / 4000, values) - l.c.fn(readX - (x1 - x0) / 4000, values)) / (2 * ((x1 - x0) / 4000)) : null } : null));

  const setDomain = (a: string, b: string) => {
    setDomText([a, b]);
    const lo = Number(a.replace(',', '.'));
    const hi = Number(b.replace(',', '.'));
    if (Number.isFinite(lo) && Number.isFinite(hi) && lo < hi && hi - lo < 1e6) setDom([lo, hi]);
  };

  const reset = () => {
    setExprs(spec.f);
    setParams(spec.p);
    setDom(spec.x);
    setDomText([String(+spec.x[0].toFixed(3)), String(+spec.x[1].toFixed(3))]);
    setDeriv(!!spec.d);
    setTyped('');
  };

  const btn = 'rounded-full border border-line px-3 py-1 text-xs font-medium text-ink transition hover:bg-accent-soft';

  return (
    <figure className="my-1 overflow-hidden rounded-3xl border border-line bg-paper shadow-[0_8px_30px_-12px_rgba(20,20,40,0.25)]">
      <div className="space-y-1.5 px-4 pt-4">
        {exprs.map((s, i) => (
          <label key={i} className="flex items-center gap-2 text-sm">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: COLORS[i % COLORS.length] }} aria-hidden />
            <span className="shrink-0 font-mono text-xs text-muted">f{exprs.length > 1 ? i + 1 : ''}(x) =</span>
            <input
              value={s}
              onChange={(e) => setExprs((p) => p.map((q, j) => (j === i ? e.target.value : q)))}
              spellCheck={false}
              aria-label={`f${i + 1}`}
              className={`min-w-0 flex-1 rounded-lg border bg-paper px-2 py-1 font-mono text-[0.85rem] text-ink outline-none focus:border-accent ${lines[i]?.ok ? 'border-line' : 'border-red-500'}`}
            />
          </label>
        ))}
        {lines.some((l) => !l.ok) && <p className="text-xs text-red-600">{lines.find((l) => !l.ok)?.err}</p>}
      </div>

      <div className="relative mt-2 px-1">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          className="block h-auto w-full select-none text-ink"
          style={{ touchAction: 'pan-y' }}
          onPointerMove={onMove}
          onPointerDown={onMove}
          onPointerLeave={() => setHover(null)}
          role="img"
          aria-label={fr ? 'Courbe interactive' : 'Interactive plot'}
        >
          {gx.map((t) => (
            <g key={'x' + t}>
              <line x1={sx(t)} x2={sx(t)} y1={M.t} y2={H - M.b} stroke="currentColor" strokeOpacity={t === 0 ? 0.55 : 0.1} strokeWidth={t === 0 ? 1.3 : 1} />
              <text x={sx(t)} y={H - 9} textAnchor="middle" fontSize="11" fill="currentColor" fillOpacity="0.6">
                {fmt(t, 3)}
              </text>
            </g>
          ))}
          {gy.map((t) => (
            <g key={'y' + t}>
              <line x1={M.l} x2={W - M.r} y1={sy(t)} y2={sy(t)} stroke="currentColor" strokeOpacity={t === 0 ? 0.55 : 0.1} strokeWidth={t === 0 ? 1.3 : 1} />
              <text x={M.l - 6} y={sy(t) + 4} textAnchor="end" fontSize="11" fill="currentColor" fillOpacity="0.6">
                {fmt(t, 3)}
              </text>
            </g>
          ))}
          <clipPath id="nvp-clip">
            <rect x={M.l} y={M.t} width={W - M.l - M.r} height={H - M.t - M.b} />
          </clipPath>
          <g clipPath="url(#nvp-clip)">
            {data.map((s, i) => (
              <g key={i}>
                {s.d && <path d={path(s.x, s.d)} fill="none" stroke={s.color} strokeWidth="1.6" strokeDasharray="5 4" strokeOpacity="0.7" strokeLinejoin="round" />}
                <path d={path(s.x, s.y)} fill="none" stroke={s.color} strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />
              </g>
            ))}
            {readX !== null && readX >= x0 && readX <= x1 && (
              <>
                <line x1={sx(readX)} x2={sx(readX)} y1={M.t} y2={H - M.b} stroke="currentColor" strokeOpacity="0.45" strokeDasharray="3 3" />
                {readout.map((r, k) => {
                  if (!r || !Number.isFinite(r.v)) return null;
                  return <circle key={k} cx={sx(readX)} cy={sy(r.v)} r="4.5" fill={COLORS[r.i % COLORS.length]} stroke="var(--paper, #fff)" strokeWidth="1.5" />;
                })}
              </>
            )}
          </g>
        </svg>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 pb-3 text-xs">
        <label className="inline-flex items-center gap-2 text-muted">
          x =
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={fr ? 'ex : pi/2' : 'e.g. pi/2'}
            className="w-24 rounded-lg border border-line bg-paper px-2 py-1 font-mono text-ink outline-none focus:border-accent"
          />
        </label>
        {readX !== null && (
          <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono tabular-nums text-ink">
            <span className="text-muted">x = {fmt(readX)}</span>
            {readout.map((r, k) =>
              r ? (
                <span key={k} style={{ color: COLORS[r.i % COLORS.length] }}>
                  f{exprs.length > 1 ? r.i + 1 : ''} = {fmt(r.v)}
                  {r.d !== null && Number.isFinite(r.d) ? ` · f′ = ${fmt(r.d)}` : ''}
                </span>
              ) : null
            )}
          </div>
        )}
      </div>

      {names.length > 0 && (
        <div className="grid gap-x-5 gap-y-2 border-t border-line bg-ink/[0.03] px-4 py-3 sm:grid-cols-2">
          {names.map((n) => {
            const p = params[n] ?? defaultParam(1);
            const step = (p.max - p.min) / 400;
            return (
              <label key={n} className="flex items-center gap-3 text-sm">
                <span className="w-4 shrink-0 font-mono font-semibold text-ink">{n}</span>
                <input
                  type="range"
                  min={p.min}
                  max={p.max}
                  step={step}
                  value={p.v}
                  onChange={(e) => setParams((q) => ({ ...q, [n]: { ...p, v: Number(e.target.value) } }))}
                  className="min-w-0 flex-1 accent-[var(--accent,#3c5afb)]"
                  aria-label={n}
                />
                <input
                  value={String(+p.v.toFixed(3))}
                  onChange={(e) => {
                    const v = Number(e.target.value.replace(',', '.'));
                    if (Number.isFinite(v)) setParams((q) => ({ ...q, [n]: { v, min: Math.min(p.min, v), max: Math.max(p.max, v) } }));
                  }}
                  inputMode="decimal"
                  className="w-16 rounded-lg border border-line bg-paper px-2 py-1 text-right font-mono text-xs tabular-nums text-ink outline-none focus:border-accent"
                />
              </label>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3 text-xs text-muted">
        <span>x ∈</span>
        <input value={domText[0]} onChange={(e) => setDomain(e.target.value, domText[1])} className="w-16 rounded-lg border border-line bg-paper px-2 py-1 text-right font-mono text-ink outline-none focus:border-accent" aria-label="x min" />
        <span>→</span>
        <input value={domText[1]} onChange={(e) => setDomain(domText[0], e.target.value)} className="w-16 rounded-lg border border-line bg-paper px-2 py-1 text-right font-mono text-ink outline-none focus:border-accent" aria-label="x max" />
        <span className="flex-1" />
        <button type="button" className={`${btn} ${deriv ? 'bg-accent-soft' : ''}`} aria-pressed={deriv} onClick={() => setDeriv((v) => !v)}>
          f′(x)
        </button>
        <button type="button" className={btn} onClick={reset}>
          {fr ? 'Réinitialiser' : 'Reset'}
        </button>
      </div>
    </figure>
  );
}
