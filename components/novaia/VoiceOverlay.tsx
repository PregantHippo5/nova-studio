'use client';

import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { createPortal } from 'react-dom';

export type VoiceState = 'listening' | 'thinking' | 'speaking';
export type VoiceSub = { who: 'user' | 'ai'; text: string } | null;

type RGB = [number, number, number];
// Palettes douces (pas de néon) : l'orbe change de teinte selon l'état, en fondu.
const PALETTE: Record<VoiceState, RGB[]> = {
  listening: [[96, 124, 255], [120, 170, 255], [140, 130, 255], [90, 190, 255], [170, 190, 255], [110, 150, 255]],
  thinking: [[140, 120, 255], [175, 150, 255], [120, 130, 255], [200, 170, 255], [150, 160, 255], [130, 110, 240]],
  speaking: [[100, 150, 255], [90, 210, 240], [165, 140, 255], [120, 225, 210], [140, 180, 255], [190, 160, 255]],
};

const CSS = `
@keyframes nvo-in{from{opacity:0}to{opacity:1}}
@keyframes nvo-sub{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
.nvo-root{animation:nvo-in .35s ease both}
.nvo-sub{animation:nvo-sub .45s ease both}
@media (prefers-reduced-motion:reduce){.nvo-root,.nvo-sub{animation:none}}
`;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Mode vocal en plein écran : un orbe lumineux qui réagit à ta voix (micro réel), l'état en clair, la dernière phrase en sous-titre. */
export default function VoiceOverlay({
  state,
  label,
  sub,
  stopLabel,
  levelRef,
  onStop,
}: {
  state: VoiceState;
  label: string;
  sub: VoiceSub;
  stopLabel: string;
  levelRef?: MutableRefObject<number>;
  onStop: () => void;
}) {
  const [mounted, setMounted] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef<VoiceState>(state);
  stateRef.current = state;

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!mounted) return;
    btn.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onStop();
    };
    window.addEventListener('keydown', key);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', key);
      document.body.style.overflow = prev;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted]);

  // ---------------------------------------------------------------- l'orbe (canvas 2D, ~60 images/s, aucune dépendance)
  useEffect(() => {
    if (!mounted) return;
    const canvas = cv.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let css = 0;
    const fit = () => {
      css = canvas.clientWidth;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(css * dpr);
      canvas.height = Math.round(css * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(canvas);

    const cur: RGB[] = PALETTE[stateRef.current].map((c) => [...c] as RGB);
    let lv = 0.2; // niveau lissé 0..1
    let size = 1; // taille relative de l'orbe (rétrécit un peu quand elle réfléchit)
    let raf = 0;
    const t0 = performance.now();

    const draw = (now: number) => {
      const t = reduce ? 1.2 : (now - t0) / 1000;
      const st = stateRef.current;
      const pal = PALETTE[st];
      for (let i = 0; i < cur.length; i++) for (let k = 0; k < 3; k++) cur[i][k] += (pal[i][k] - cur[i][k]) * 0.05;

      let target: number;
      if (st === 'listening') target = clamp((levelRef?.current ?? 0) * 7, 0, 1) * 0.9 + 0.12 + 0.05 * Math.sin(t * 1.4);
      else if (st === 'speaking') target = 0.42 + 0.26 * Math.sin(t * 6.3) * Math.sin(t * 1.9 + 1) + 0.16 * Math.sin(t * 11.7 + 2) + 0.08 * Math.sin(t * 17.3);
      else target = 0.14 + 0.04 * Math.sin(t * 2);
      lv += (clamp(target, 0, 1) - lv) * (st === 'speaking' ? 0.22 : 0.14);
      size += ((st === 'thinking' ? 0.86 : 1) - size) * 0.04;

      const W = css;
      const cx = W / 2;
      const R = W * 0.2 * size;
      const speed = st === 'thinking' ? 1.5 : st === 'speaking' ? 0.9 : 0.45;
      ctx.clearRect(0, 0, W, W);
      ctx.globalCompositeOperation = 'lighter';

      // grand halo
      const halo = ctx.createRadialGradient(cx, cx, R * 0.4, cx, cx, R * (2.3 + lv * 0.7));
      halo.addColorStop(0, `rgba(${cur[0].map(Math.round).join(',')},${0.16 + lv * 0.14})`);
      halo.addColorStop(1, `rgba(${cur[0].map(Math.round).join(',')},0)`);
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, W, W);

      // blobs qui tournent autour du centre
      for (let i = 0; i < cur.length; i++) {
        const a = t * speed * (0.7 + (i % 3) * 0.25) * (i % 2 ? 1 : -1) + (i * Math.PI * 2) / cur.length;
        const d = R * (0.62 + 0.35 * lv) * (0.85 + 0.25 * Math.sin(t * 0.9 + i));
        const x = cx + Math.cos(a) * d;
        const y = cx + Math.sin(a * 1.15) * d;
        const r = R * (0.85 + 0.35 * lv + 0.1 * Math.sin(t * 1.3 + i * 1.7));
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        const col = cur[i].map(Math.round).join(',');
        g.addColorStop(0, `rgba(${col},0.36)`);
        g.addColorStop(0.55, `rgba(${col},0.12)`);
        g.addColorStop(1, `rgba(${col},0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // cœur clair
      const core = ctx.createRadialGradient(cx, cx, 0, cx, cx, R * (0.9 + 0.3 * lv));
      core.addColorStop(0, `rgba(220,230,255,${0.1 + 0.16 * lv})`);
      core.addColorStop(1, 'rgba(235,240,255,0)');
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(cx, cx, R * (0.9 + 0.3 * lv), 0, Math.PI * 2);
      ctx.fill();

      // ondes : elles partent de l'orbe quand on parle ou qu'on l'écoute
      if (st !== 'thinking') {
        for (let k = 0; k < 3; k++) {
          const ph = (t * (st === 'speaking' ? 0.55 : 0.3) + k / 3) % 1;
          ctx.strokeStyle = `rgba(${cur[1].map(Math.round).join(',')},${(1 - ph) * (0.1 + lv * 0.25)})`;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(cx, cx, R * (1.15 + ph * 1.35), 0, Math.PI * 2);
          ctx.stroke();
        }
      } else {
        // réflexion : un arc de lumière tourne autour de l'orbe
        const a0 = t * 2.2;
        const arc = ctx.createLinearGradient(cx - R, cx, cx + R, cx);
        arc.addColorStop(0, `rgba(${cur[3].map(Math.round).join(',')},0)`);
        arc.addColorStop(1, `rgba(${cur[3].map(Math.round).join(',')},0.8)`);
        ctx.strokeStyle = arc;
        ctx.lineWidth = 2.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(cx, cx, R * 1.45, a0, a0 + 1.5);
        ctx.stroke();
      }
      ctx.globalCompositeOperation = 'source-over';
      if (!reduce) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [mounted, levelRef]);

  if (!mounted) return null;

  const text = sub ? (sub.text.length > 220 ? sub.text.slice(0, 220).replace(/\s+\S*$/, '') + '…' : sub.text) : '';

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={label}
      className="nvo-root fixed inset-0 z-[100] flex flex-col items-center justify-between overflow-hidden px-6 pb-[max(1.75rem,env(safe-area-inset-bottom))] pt-[max(1.25rem,env(safe-area-inset-top))] text-white"
      style={{ background: 'radial-gradient(120% 90% at 50% 38%, #1a1d2b 0%, #0f1018 55%, #08090d 100%)' }}
    >
      <style>{CSS}</style>

      <header className="flex w-full max-w-3xl items-center justify-between">
        <span className="text-[0.8rem] font-semibold tracking-[0.18em] text-white/55">NOVAIA</span>
        <button
          type="button"
          onClick={onStop}
          aria-label={stopLabel}
          className="grid h-9 w-9 place-items-center rounded-full border border-white/15 text-white/70 transition-colors hover:bg-white/10 hover:text-white"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </header>

      <main className="flex w-full max-w-2xl flex-1 flex-col items-center justify-center gap-5">
        <canvas ref={cv} aria-hidden className="block aspect-square w-[min(86vw,46vh,440px)]" />
        <p role="status" aria-live="polite" className="text-[0.72rem] font-medium uppercase tracking-[0.22em] text-white/50">
          {label}
        </p>
        <div className="flex min-h-[6.5rem] w-full items-start justify-center">
          {text && (
            <p
              key={`${sub?.who}-${text.slice(0, 24)}`}
              className={`nvo-sub max-w-prose text-center text-[1.15rem] leading-relaxed sm:text-[1.3rem] ${sub?.who === 'user' ? 'italic text-white/55' : 'text-white/92'}`}
            >
              {sub?.who === 'user' ? `« ${text} »` : text}
            </p>
          )}
        </div>
      </main>

      <footer className="flex flex-col items-center gap-2">
        <button
          ref={btn}
          type="button"
          onClick={onStop}
          className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-6 py-2.5 text-sm font-medium text-white backdrop-blur transition-colors hover:bg-white/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/70"
        >
          <span className="h-2 w-2 rounded-sm bg-white" aria-hidden />
          {stopLabel}
        </button>
        <span className="hidden text-[0.7rem] text-white/30 sm:block">Échap</span>
      </footer>
    </div>,
    document.body
  );
}
