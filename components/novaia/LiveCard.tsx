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

function Change({ chg }: { chg: number }) {
  const up = chg >= 0;
  return (
    <span className={`inline-flex items-center gap-1 text-sm font-medium tabular-nums ${up ? 'text-emerald-600' : 'text-red-600'}`}>
      <span aria-hidden>{up ? '▲' : '▼'}</span>
      {up ? '+' : '−'}
      {Math.abs(chg).toFixed(2).replace('.', ',')} %
    </span>
  );
}

function Badge({ s }: { s: Side }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center gap-1.5 text-center">
      <span className="grid h-11 w-11 place-items-center rounded-full border border-line bg-paper text-xs font-semibold tracking-wide text-ink">
        {(s.a || s.n).slice(0, 3).toUpperCase()}
      </span>
      <span className="max-w-full truncate text-sm font-medium text-ink">{s.n}</span>
    </div>
  );
}

/** Carte « données en direct » : dessinée par React à partir de valeurs validées (aucun HTML injecté). */
export default function LiveCard({ data, locale = 'fr' }: { data: CardData; locale?: 'fr' | 'en' }) {
  const en = locale === 'en';
  const frame = 'overflow-hidden rounded-lg border border-line bg-paper';

  if (data.k === 'crypto' || data.k === 'bourse') {
    return (
      <figure className={frame}>
        <div className="flex items-start justify-between gap-3 px-4 pb-1 pt-3">
          <div className="min-w-0">
            <div className="truncate text-[0.8rem] font-medium text-ink">{data.name}</div>
            <div className="text-xs text-muted">{data.sym}</div>
          </div>
          {data.chg !== undefined && <Change chg={data.chg} />}
        </div>
        <div className="px-4 pb-3 text-3xl font-semibold tabular-nums tracking-tight text-ink">{data.price}</div>
        {data.rows.length > 0 && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 border-t border-line px-4 py-2 text-xs">
            {data.rows.map(([k, v], i) => (
              <div key={i} className="contents">
                <dt className="text-muted">{k}</dt>
                <dd className="text-right tabular-nums text-ink">{v}</dd>
              </div>
            ))}
          </dl>
        )}
      </figure>
    );
  }

  if (data.k === 'meteo') {
    return (
      <figure className={frame}>
        <div className="flex items-center justify-between gap-3 px-4 pb-2 pt-3">
          <div className="min-w-0">
            <div className="truncate text-[0.8rem] font-medium text-ink">{data.place}</div>
            <div className="text-xs text-muted">{data.desc}</div>
            <div className="mt-1 text-4xl font-semibold tabular-nums tracking-tight text-ink">{data.temp}°</div>
          </div>
          <div className="text-ink">
            <WeatherIcon name={data.icon} size={52} />
          </div>
        </div>
        {data.rows.length > 0 && (
          <div className="flex flex-wrap gap-x-4 gap-y-0.5 px-4 pb-2 text-xs text-muted">
            {data.rows.map(([k, v], i) => (
              <span key={i}>
                {k} <span className="tabular-nums text-ink">{v}</span>
              </span>
            ))}
          </div>
        )}
        {data.days.length > 0 && (
          <ul className="grid grid-flow-col auto-cols-fr divide-x divide-line border-t border-line text-center text-xs">
            {data.days.map((d, i) => (
              <li key={i} className="flex flex-col items-center gap-0.5 px-1 py-2">
                <span className="text-muted">{d.d}</span>
                <span className="text-ink">
                  <WeatherIcon name={d.icon} size={22} />
                </span>
                <span className="tabular-nums text-ink">
                  {d.max}° <span className="text-muted">{d.min}°</span>
                </span>
                {d.p !== undefined && d.p >= 30 && <span className="tabular-nums text-sky-600">{d.p} %</span>}
              </li>
            ))}
          </ul>
        )}
      </figure>
    );
  }

  if (data.k !== 'sport') return null;
  const live = data.state === 'live';
  return (
    <figure className={frame}>
      <div className="flex items-center justify-between border-b border-line px-4 py-1.5 text-xs">
        <span className="font-medium text-ink">{data.league}</span>
        {live ? (
          <span className="inline-flex items-center gap-1.5 font-medium text-red-600">
            <span className="h-1.5 w-1.5 rounded-full bg-red-600 motion-safe:animate-pulse" aria-hidden />
            {en ? 'LIVE' : 'EN DIRECT'}
          </span>
        ) : (
          <span className="text-muted">{data.state === 'final' ? (en ? 'Final' : 'Terminé') : en ? 'Upcoming' : 'À venir'}</span>
        )}
      </div>
      <div className="flex items-center gap-2 px-4 py-4">
        <Badge s={data.home} />
        <div className="shrink-0 text-center">
          {data.state === 'pre' ? (
            <span className="text-lg font-semibold text-muted">vs</span>
          ) : (
            <span className="text-3xl font-semibold tabular-nums tracking-tight text-ink">
              {data.home.s ?? '–'} <span className="text-muted">:</span> {data.away.s ?? '–'}
            </span>
          )}
        </div>
        <Badge s={data.away} />
      </div>
      {data.detail && <div className="border-t border-line px-4 py-1.5 text-center text-xs text-muted">{data.detail}</div>}
    </figure>
  );
}
