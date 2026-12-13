'use client';

import { useState } from 'react';
import type { CardData, Icon, Side } from '@/lib/novaia/card';

/** Icônes météo au trait fin (même esprit que le reste de l'interface). */
function WeatherIcon({ name, size = 28 }: { name: Icon; size?: number }) {
  const cloud = 'M7 18h10a3.5 3.5 0 0 0 .3-7A5 5 0 0 0 7.8 9.6 4.2 4.2 0 0 0 7 18Z';
  const paths: Record<Icon, React.ReactNode> = {
    sun: (
      <>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4" />
      </>
    ),
    'cloud-sun': (
      <>
        <path d="M8 4.5v1.2M3.5 9H4.7M5 6l.9.9M11.5 6.3" />
        <circle cx="8.5" cy="9.5" r="2.5" />
        <path d="M9 19h8a3 3 0 0 0 .2-6 4.2 4.2 0 0 0-8-.3A3.2 3.2 0 0 0 9 19Z" />
      </>
    ),
    cloud: <path d={cloud} />,
    rain: (
      <>
        <path d="M7 15h10a3.5 3.5 0 0 0 .3-7A5 5 0 0 0 7.8 6.6 4.2 4.2 0 0 0 7 15Z" />
        <path d="M9 18l-1 2.5M13 18l-1 2.5M17 18l-1 2.5" />
      </>
    ),
    snow: (
      <>
        <path d="M7 14h10a3.5 3.5 0 0 0 .3-7A5 5 0 0 0 7.8 5.6 4.2 4.2 0 0 0 7 14Z" />
        <path d="M9 18h.01M13 19h.01M17 18h.01M11 21h.01M15 21h.01" />
      </>
    ),
    storm: (
      <>
        <path d="M7 14h10a3.5 3.5 0 0 0 .3-7A5 5 0 0 0 7.8 5.6 4.2 4.2 0 0 0 7 14Z" />
        <path d="m12 14-2 4h3l-1.5 4" />
      </>
    ),
    fog: (
      <>
        <path d={cloud.replace('18', '14').replace('9.6', '5.6')} />
        <path d="M5 18h14M8 21h8" />
      </>
    ),
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {paths[name]}
    </svg>
  );
}

function Change({ chg, big = false }: { chg: number; big?: boolean }) {
  const up = chg >= 0;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold tabular-nums ${big ? 'text-sm' : 'text-xs'} ${
        up ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-red-500/15 text-red-700 dark:text-red-300'
      }`}
    >
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden className={up ? '' : 'rotate-180'}>
        <path d="M5 1.5 9 8H1Z" fill="currentColor" />
      </svg>
      {up ? '+' : '−'}
      {Math.abs(chg).toFixed(2).replace('.', ',')} %
    </span>
  );
}

function Initials({ text, size = 44 }: { text: string; size?: number }) {
  return (
    <span
      className="grid shrink-0 place-items-center rounded-full bg-ink/90 font-semibold tracking-wide text-paper"
      style={{ width: size, height: size, fontSize: size * 0.32 }}
    >
      {text.slice(0, 3).toUpperCase()}
    </span>
  );
}

function Badge({ s, win, dim }: { s: Side; win: boolean; dim: boolean }) {
  return (
    <div className={`flex min-w-0 flex-1 flex-col items-center gap-2 text-center transition-opacity ${dim ? 'opacity-55' : ''}`}>
      <span className={`grid h-20 w-20 place-items-center rounded-full ${win ? 'bg-gradient-to-br from-emerald-400/30 to-sky-400/30 ring-2 ring-emerald-400/60' : 'bg-ink/[0.05]'}`}>
        <TeamLogo s={s} size={56} />
      </span>
      <span className="max-w-full truncate text-sm font-semibold text-ink">{s.n}</span>
    </div>
  );
}

const SKY: Record<Icon, string> = {
  sun: 'from-amber-300/40 via-orange-200/20 to-transparent',
  'cloud-sun': 'from-sky-300/40 via-amber-200/20 to-transparent',
  cloud: 'from-slate-400/30 via-slate-300/15 to-transparent',
  rain: 'from-blue-500/35 via-sky-400/15 to-transparent',
  snow: 'from-sky-200/50 via-white/20 to-transparent',
  storm: 'from-indigo-600/40 via-purple-400/15 to-transparent',
  fog: 'from-slate-300/40 via-slate-200/15 to-transparent',
};

/** Carte « données en direct » : dessinée par React à partir de valeurs validées (aucun HTML injecté). */
function Chips({ items, onAsk, en, label }: { items: string[]; onAsk?: (t: string) => void; en: boolean; label?: string }) {
  if (!onAsk || items.length === 0) return null;
  return (
    <div className="relative border-t border-line px-4 py-3">
      <div className="mb-2 text-xs text-muted">{label ?? (en ? 'If you want, I can also:' : 'Si tu veux, je peux aussi :')}</div>
      <div className="flex flex-wrap gap-2">
        {items.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => onAsk(t)}
            className="rounded-full border border-line bg-paper px-3 py-1.5 text-left text-xs font-medium text-ink transition hover:-translate-y-px hover:bg-accent-soft"
          >
            {t}
          </button>
        ))}
      </div>
    </div>
  );
}

function Spark({ v, up }: { v: number[]; up: boolean }) {
  const mn = Math.min(...v);
  const mx = Math.max(...v);
  const span = mx - mn || 1;
  const pts = v.map((y, i) => [(i / (v.length - 1)) * 200, 8 + (1 - (y - mn) / span) * 44] as const);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const col = up ? '#10b981' : '#ef4444';
  const id = up ? 'sg-up' : 'sg-dn';
  return (
    <svg aria-hidden viewBox="0 0 200 60" preserveAspectRatio="none" className="pointer-events-none absolute inset-y-1 right-0 h-[calc(100%-0.5rem)] w-[42%] opacity-80">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={col} stopOpacity="0.35" />
          <stop offset="1" stopColor={col} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L200 60 L0 60 Z`} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke={col} strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

function TeamLogo({ s, size }: { s: Side; size: number }) {
  const [bad, setBad] = useState(false);
  if (s.logo && !bad) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={s.logo} alt="" width={size} height={size} loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(true)} className="object-contain" style={{ width: size, height: size }} />;
  }
  return <Initials text={s.a || s.n} size={size} />;
}

export default function LiveCard({ data, locale = 'fr', onAsk }: { data: CardData; locale?: 'fr' | 'en'; onAsk?: (t: string) => void }) {
  const en = locale === 'en';
  const frame = 'relative my-1 overflow-hidden rounded-3xl border border-line bg-paper shadow-[0_8px_30px_-12px_rgba(20,20,40,0.25)]';

  if (data.k === 'crypto' || data.k === 'bourse') {
    const up = (data.chg ?? 0) >= 0;
    return (
      <figure className={frame}>
        <div
          aria-hidden
          className={`pointer-events-none absolute inset-0 bg-gradient-to-br ${up ? 'from-emerald-400/25' : 'from-red-400/25'} via-transparent to-transparent`}
        />
        <div className="relative flex items-center justify-between gap-3 px-5 pt-5">
          <div className="flex min-w-0 items-center gap-3">
            <Initials text={data.sym} size={42} />
            <div className="min-w-0">
              <div className="truncate text-base font-semibold text-ink">{data.name}</div>
              <div className="text-xs font-medium tracking-wider text-muted">{data.sym}</div>
            </div>
          </div>
          {data.chg !== undefined && <Change chg={data.chg} big />}
        </div>
        <div className="relative">
          {data.spark && <Spark v={data.spark} up={up} />}
          <div className="relative px-5 pb-5 pt-4 text-[2.6rem] font-semibold leading-none tabular-nums tracking-tight text-ink">{data.price}</div>
        </div>
        {data.rows.length > 0 && (
          <dl className="relative grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 border-t border-line bg-ink/[0.03] px-5 py-3 text-xs">
            {data.rows.map(([k, v], i) => (
              <div key={i} className="contents">
                <dt className="text-muted">{k}</dt>
                <dd className="text-right font-medium tabular-nums text-ink">{v}</dd>
              </div>
            ))}
          </dl>
        )}
        <Chips items={data.sugg} onAsk={onAsk} en={en} />
      </figure>
    );
  }

  if (data.k === 'fiche') {
    return (
      <figure className={frame}>
        <div className="flex gap-4 p-5">
          {data.img && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={data.img} alt="" width={88} height={88} loading="lazy" referrerPolicy="no-referrer" className="h-[88px] w-[88px] shrink-0 rounded-2xl object-cover" />
          )}
          <div className="min-w-0 flex-1">
            <div className="text-base font-semibold text-ink">{data.title}</div>
            {data.desc && <div className="mt-0.5 text-xs uppercase tracking-widest text-muted">{data.desc}</div>}
            {data.text && <p className="mt-2 text-sm leading-relaxed text-ink/90">{data.text}</p>}
            {data.url && (
              <a href={data.url} target="_blank" rel="noopener noreferrer" className="mt-3 inline-block text-xs font-semibold text-ink underline underline-offset-4">
                {en ? 'Read on Wikipedia' : 'Lire sur Wikipédia'}
              </a>
            )}
          </div>
        </div>
        <Chips items={data.sugg} onAsk={onAsk} en={en} />
      </figure>
    );
  }

  if (data.k === 'pistes') {
    return (
      <figure className={frame}>
        <div className="px-5 pb-1 pt-5 text-sm font-semibold text-ink">{data.title}</div>
        <Chips items={data.sugg} onAsk={onAsk} en={en} label={en ? 'Pick one:' : 'Choisis une piste :'} />
      </figure>
    );
  }

  if (data.k === 'classement') {
    return (
      <figure className={frame}>
        <div className="px-5 pb-2 pt-5 text-xs font-semibold uppercase tracking-widest text-muted">{data.title}</div>
        <ol className="list-none px-3 pb-3">
          {data.rows.map((r, i) => (
            <li key={i} className={`flex items-center gap-3 rounded-2xl px-2 py-2 text-sm ${i === 0 ? 'bg-amber-400/15' : i % 2 ? 'bg-ink/[0.03]' : ''}`}>
              <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-semibold tabular-nums ${i < 3 ? 'bg-ink text-paper' : 'bg-ink/[0.07] text-ink'}`}>{r[0]}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold text-ink">{r[1]}</span>
                {r[2] && <span className="block truncate text-xs text-muted">{r[2]}</span>}
              </span>
              <span className="shrink-0 font-semibold tabular-nums text-ink">{r[3]} <span className="text-xs font-normal text-muted">pts</span></span>
            </li>
          ))}
        </ol>
        <Chips items={data.sugg} onAsk={onAsk} en={en} />
      </figure>
    );
  }

  if (data.k === 'meteo') {
    return (
      <figure className={frame}>
        <div aria-hidden className={`pointer-events-none absolute inset-0 bg-gradient-to-br ${SKY[data.icon]}`} />
        <div className="relative flex items-start justify-between gap-3 px-5 pt-5">
          <div className="min-w-0">
            <div className="truncate text-base font-semibold text-ink">{data.place}</div>
            <div className="text-sm text-muted">{data.desc}</div>
            <div className="mt-2 text-[3.4rem] font-semibold leading-none tabular-nums tracking-tight text-ink">{data.temp}°</div>
          </div>
          <div className="text-ink">
            <WeatherIcon name={data.icon} size={72} />
          </div>
        </div>
        {data.rows.length > 0 && (
          <div className="relative flex flex-wrap gap-2 px-5 pb-4 pt-3">
            {data.rows.map(([k, v], i) => (
              <span key={i} className="rounded-full bg-ink/[0.06] px-3 py-1 text-xs text-muted">
                {k} <span className="font-semibold tabular-nums text-ink">{v}</span>
              </span>
            ))}
          </div>
        )}
        {data.days.length > 0 && (
          <ul className="relative grid grid-flow-col auto-cols-fr gap-1.5 border-t border-line bg-ink/[0.03] p-2 text-center text-xs">
            {data.days.map((d, i) => (
              <li key={i} className="flex flex-col items-center gap-1 rounded-2xl px-1 py-2">
                <span className="font-medium uppercase tracking-wide text-muted">{d.d}</span>
                <span className="text-ink">
                  <WeatherIcon name={d.icon} size={26} />
                </span>
                <span className="font-semibold tabular-nums text-ink">
                  {d.max}° <span className="font-normal text-muted">{d.min}°</span>
                </span>
                {d.p !== undefined && d.p >= 30 ? <span className="tabular-nums text-sky-600 dark:text-sky-300">{d.p} %</span> : <span className="h-4" />}
              </li>
            ))}
          </ul>
        )}
        <Chips items={data.sugg} onAsk={onAsk} en={en} />
      </figure>
    );
  }

  if (data.k !== 'sport') return null;
  const live = data.state === 'live';
  const final = data.state === 'final';
  const hs = Number(data.home.s);
  const as = Number(data.away.s);
  const scored = data.state !== 'pre' && Number.isFinite(hs) && Number.isFinite(as);
  const hw = final && scored && hs > as;
  const aw = final && scored && as > hs;
  return (
    <figure className={frame}>
      <div
        aria-hidden
        className={`pointer-events-none absolute inset-0 bg-gradient-to-b ${live ? 'from-red-500/15' : 'from-sky-400/15'} to-transparent`}
      />
      <div className="relative flex items-center justify-between px-5 pt-4 text-xs">
        <span className="font-semibold uppercase tracking-widest text-muted">{data.league}</span>
        {live ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-red-500/15 px-2.5 py-1 font-semibold text-red-700 dark:text-red-300">
            <span className="h-1.5 w-1.5 rounded-full bg-red-600 motion-safe:animate-pulse" aria-hidden />
            {en ? 'LIVE' : 'EN DIRECT'}
          </span>
        ) : (
          <span className="rounded-full bg-ink/[0.06] px-2.5 py-1 font-medium text-muted">
            {final ? (en ? 'Final' : 'Terminé') : en ? 'Upcoming' : 'À venir'}
          </span>
        )}
      </div>
      <div className="relative flex items-center gap-2 px-4 py-5">
        <Badge s={data.home} win={hw} dim={aw} />
        <div className="shrink-0 px-1 text-center">
          {data.state === 'pre' ? (
            <span className="text-base font-semibold tracking-widest text-muted">VS</span>
          ) : (
            <span className="text-[2.4rem] font-semibold leading-none tabular-nums tracking-tight text-ink">
              {data.home.s ?? '–'}
              <span className="px-1.5 text-muted/60">:</span>
              {data.away.s ?? '–'}
            </span>
          )}
        </div>
        <Badge s={data.away} win={aw} dim={hw} />
      </div>
      {data.detail && <div className="relative border-t border-line bg-ink/[0.03] px-5 py-2.5 text-center text-xs font-medium text-muted">{data.detail}</div>}
      <Chips items={data.sugg} onAsk={onAsk} en={en} />
    </figure>
  );
}
