'use client';

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import FormattedReply from '@/components/novaia/FormattedReply';
import { fmtDue, type Draft, type Kind, type Task } from '@/lib/novaia/tasks';
import type { PushState } from '@/lib/novaia/push';

type Props = {
  locale: 'fr' | 'en';
  tasks: Task[];
  error: string | null;
  refreshing: string | null;
  failed?: string | null;
  push?: PushState | null;
  pushBusy?: boolean;
  onPush?: (on: boolean) => void;
  onAdd: (d: Draft) => Promise<unknown>;
  onUpdate: (id: string, p: Partial<Task>) => void;
  onRemove: (id: string) => void;
  onRefresh: (t: Task) => void;
  onClose: () => void;
};

const T = {
  fr: {
    title: 'Mon planning', empty: 'Rien de prévu pour l’instant. Écris « rappelle-moi demain à 18h de… » dans le chat, ou ajoute ici.',
    late: 'En retard', today: 'Aujourd’hui', soon: 'À venir', nodate: 'Sans date', follow: 'Suivis', done: 'Terminées', add: 'Ajouter', placeholder: 'Nouvelle tâche…',
    kinds: { todo: 'Tâche', rappel: 'Rappel', devoir: 'Devoir', suivi: 'Suivi' } as Record<Kind, string>, notifOn: 'Prévenir : oui', notifOff: 'Prévenir : non',
    refresh: 'Actualiser', updated: 'Mis à jour', never: 'Pas encore mis à jour', del: 'Supprimer', close: 'Fermer', enable: 'Activer les notifications du navigateur',
    enabled: 'Notifications du navigateur activées', denied: 'Notifications bloquées dans ce navigateur', sql: 'La table du planning n’existe pas encore : lance le script 004_taches.sql dans Supabase.',
    pushOn: 'Notifications sur cet appareil : activées, même site fermé.', pushOff: 'Recevoir les rappels sur cet appareil, même quand NovaIA est fermé.', pushEnable: 'Activer', pushDisable: 'Désactiver', pushInstall: 'Sur iPhone : touche Partager puis « Sur l’écran d’accueil », ouvre NovaIA depuis l’icône, puis reviens ici pour activer.', pushDenied: 'Notifications bloquées pour ce site : autorise-les dans les réglages du navigateur.',
    atTime: 'Prévenir à', watch: 'et dès que ça change',
    fail: 'Pas de réponse du serveur pour ce suivi. Réessaie dans un moment.', err: 'Impossible de lire ou d’écrire le planning pour l’instant.', note: 'Les rappels et les mises à jour apparaissent quand NovaIA est ouvert.',
  },
  en: {
    title: 'My planner', empty: 'Nothing planned yet. Type “remind me tomorrow at 6pm to…” in the chat, or add one here.',
    late: 'Overdue', today: 'Today', soon: 'Upcoming', nodate: 'No date', follow: 'Follow-ups', done: 'Done', add: 'Add', placeholder: 'New task…',
    kinds: { todo: 'Task', rappel: 'Reminder', devoir: 'Homework', suivi: 'Follow-up' } as Record<Kind, string>, notifOn: 'Notify: on', notifOff: 'Notify: off',
    refresh: 'Refresh', updated: 'Updated', never: 'Not updated yet', del: 'Delete', close: 'Close', enable: 'Enable browser notifications',
    enabled: 'Browser notifications enabled', denied: 'Notifications are blocked in this browser', sql: 'The planner table does not exist yet: run 004_taches.sql in Supabase.',
    pushOn: 'Notifications on this device: enabled, even when the site is closed.', pushOff: 'Get reminders on this device even when NovaIA is closed.', pushEnable: 'Enable', pushDisable: 'Disable', pushInstall: 'On iPhone: tap Share then “Add to Home Screen”, open NovaIA from the icon, then come back here to enable.', pushDenied: 'Notifications are blocked for this site: allow them in the browser settings.',
    atTime: 'Notify at', watch: 'and when it changes',
    fail: 'No answer from the server for this follow-up. Try again in a moment.', err: 'Cannot read or write the planner right now.', note: 'Reminders and updates show up while NovaIA is open.',
  },
};

function ago(iso: string | null, fr: boolean): string {
  if (!iso) return '';
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (m < 1) return fr ? 'à l’instant' : 'just now';
  if (m < 60) return fr ? `il y a ${m} min` : `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return fr ? `il y a ${h} h` : `${h} h ago`;
  const d = Math.round(h / 24);
  return fr ? `il y a ${d} j` : `${d} d ago`;
}

const dot: Record<Kind, string> = { todo: 'bg-slate-400', rappel: 'bg-amber-400', devoir: 'bg-violet-500', suivi: 'bg-emerald-500' };

function Bell({ on }: { on: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M6 9a6 6 0 1 1 12 0c0 6 2 7 2 7H4s2-1 2-7Z" />
      <path d="M10 20a2 2 0 0 0 4 0" />
    </svg>
  );
}

export default function TasksPanel({ locale, tasks, error, refreshing, failed, push, pushBusy, onPush, onAdd, onUpdate, onRemove, onRefresh, onClose }: Props) {
  const fr = locale === 'fr';
  const t = T[locale];
  const [title, setTitle] = useState('');
  const [when, setWhen] = useState('');
  const [kind, setKind] = useState<Kind>('todo');
  const [perm, setPerm] = useState<string>('default');

  useEffect(() => {
    if (typeof Notification !== 'undefined') setPerm(Notification.permission);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', key);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  const groups = useMemo(() => {
    const now = Date.now();
    const d0 = new Date();
    const end = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() + 1).getTime();
    const g = { late: [] as Task[], today: [] as Task[], soon: [] as Task[], nodate: [] as Task[], follow: [] as Task[], done: [] as Task[] };
    for (const x of tasks) {
      if (x.done) g.done.push(x);
      else if (x.kind === 'suivi') g.follow.push(x);
      else if (!x.due_at) g.nodate.push(x);
      else {
        const due = new Date(x.due_at).getTime();
        if (due < now && due < end - 86_400_000) g.late.push(x);
        else if (due < end) g.today.push(x);
        else g.soon.push(x);
      }
    }
    const byDue = (a: Task, b: Task) => new Date(a.due_at ?? 0).getTime() - new Date(b.due_at ?? 0).getTime();
    g.late.sort(byDue);
    g.today.sort(byDue);
    g.soon.sort(byDue);
    return g;
  }, [tasks]);

  const submit = async () => {
    const ti = title.trim();
    if (!ti) return;
    const due = when ? new Date(when) : undefined;
    const ok = due && !Number.isNaN(due.getTime());
    await onAdd({ kind: ok && kind === 'todo' ? 'rappel' : kind, title: ti, ...(ok ? { due, hasTime: true } : {}), notify: !!ok });
    setTitle('');
    setWhen('');
  };

  const askPerm = async () => {
    if (typeof Notification === 'undefined') return;
    setPerm(await Notification.requestPermission());
  };

  const row = (x: Task) => (
    <li key={x.id} className="rounded-2xl border border-line bg-paper px-3.5 py-3">
      <div className="flex items-start gap-3">
        <button
          type="button"
          aria-label={x.done ? 'Réouvrir' : 'Terminer'}
          onClick={() => onUpdate(x.id, { done: !x.done })}
          className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border transition ${x.done ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-line hover:border-ink'}`}
        >
          {x.done && (
            <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="m2.5 6.5 2.3 2.3 4.7-5" />
            </svg>
          )}
        </button>
        <div className="min-w-0 flex-1">
          <div className={`break-words text-[0.95rem] font-medium leading-snug text-ink ${x.done ? 'line-through opacity-50' : ''}`}>{x.title}</div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
            <span className="inline-flex items-center gap-1.5">
              <span className={`h-1.5 w-1.5 rounded-full ${dot[x.kind]}`} aria-hidden />
              {t.kinds[x.kind]}
            </span>
            {x.subject && <span>· {x.subject}</span>}
            {x.due_at && <span>· {fmtDue(x.due_at, locale)}</span>}
            {x.kind === 'suivi' && <span>· {x.follow_every === 'weekly' ? (fr ? 'chaque semaine' : 'weekly') : fr ? 'chaque jour' : 'daily'}</span>}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => onUpdate(x.id, { notify: !x.notify, ...(x.notify ? {} : { notified_at: null }) })}
            title={x.notify ? t.notifOn : t.notifOff}
            aria-label={x.notify ? t.notifOn : t.notifOff}
            aria-pressed={x.notify}
            className={`grid h-8 w-8 place-items-center rounded-full transition ${x.notify ? 'bg-accent-soft text-accent-deep dark:text-accent' : 'text-muted hover:text-ink'}`}
          >
            <Bell on={x.notify} />
          </button>
          <button type="button" onClick={() => onRemove(x.id)} title={t.del} aria-label={t.del} className="grid h-8 w-8 place-items-center rounded-full text-muted transition hover:text-red-600">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
              <path d="M5 7h14M10 11v6M14 11v6M7 7l1 12h8l1-12M9 7V4h6v3" />
            </svg>
          </button>
        </div>
      </div>
      {x.kind === 'suivi' && (
        <div className="mt-3 border-t border-line pt-3">
          {x.last_result ? <div className="text-sm"><FormattedReply text={x.last_result} locale={locale} /></div> : <div className="text-xs text-muted">{t.never}</div>}
          {x.notify && (
            <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted">
              <label className="inline-flex items-center gap-2">
                {t.atTime}
                <input
                  type="time"
                  value={x.follow_time === null ? '' : `${String(Math.floor(x.follow_time / 60)).padStart(2, '0')}:${String(x.follow_time % 60).padStart(2, '0')}`}
                  onChange={(e) => {
                    const [h, m] = e.target.value.split(':').map(Number);
                    onUpdate(x.id, { follow_time: Number.isFinite(h) ? h * 60 + (m || 0) : null });
                  }}
                  className="rounded-lg border border-line bg-paper px-2 py-1 text-ink"
                />
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input type="checkbox" checked={x.follow_watch} onChange={(e) => onUpdate(x.id, { follow_watch: e.target.checked })} className="accent-[var(--accent,#3c5afb)]" />
                {t.watch}
              </label>
            </div>
          )}
          {failed === x.id && <p className="mt-2 text-xs text-red-600">{t.fail}</p>}
          <div className="mt-2 flex items-center justify-between text-xs text-muted">
            <span>{x.last_run ? `${t.updated} ${ago(x.last_run, fr)}` : ''}</span>
            <button type="button" onClick={() => onRefresh(x)} disabled={refreshing === x.id} className="rounded-full border border-line px-3 py-1 font-medium text-ink transition hover:bg-accent-soft disabled:opacity-50">
              {refreshing === x.id ? '…' : t.refresh}
            </button>
          </div>
        </div>
      )}
    </li>
  );

  const section = (label: string, list: Task[], tone = '') =>
    list.length > 0 && (
      <section key={label} className="mt-5">
        <h3 className={`mb-2 px-1 text-xs font-semibold uppercase tracking-widest ${tone || 'text-muted'}`}>
          {label} <span className="font-normal opacity-60">{list.length}</span>
        </h3>
        <ul className="space-y-2">{list.map(row)}</ul>
      </section>
    );

  const total = tasks.length;
  const ui = (
    <div className="fixed inset-0 z-[120] flex justify-end bg-black/40 backdrop-blur-sm" onClick={onClose} role="dialog" aria-modal="true" aria-label={t.title}>
      <aside className="flex h-full w-full max-w-md flex-col bg-paper shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 className="font-display text-xl font-extrabold tracking-tight text-ink">{t.title}</h2>
          <button type="button" onClick={onClose} aria-label={t.close} className="grid h-9 w-9 place-items-center rounded-full border border-line text-ink transition hover:bg-accent-soft">
            <svg width="14" height="14" viewBox="0 0 14 14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
              <path d="m3 3 8 8M11 3l-8 8" />
            </svg>
          </button>
        </header>

        <div className="flex-1 overflow-y-auto px-5 pb-8 pt-4">
          {error === 'sql' && <p className="rounded-2xl bg-amber-400/15 px-4 py-3 text-sm text-ink">{t.sql}</p>}
          {error && error !== 'sql' && <p className="rounded-2xl bg-red-500/10 px-4 py-3 text-sm text-ink">{t.err}</p>}

          <div className="rounded-2xl border border-line bg-ink/[0.03] p-3">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void submit()}
              maxLength={200}
              placeholder={t.placeholder}
              className="w-full rounded-xl border border-line bg-paper px-3 py-2.5 text-[0.95rem] text-ink outline-none focus:border-accent"
            />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <select value={kind} onChange={(e) => setKind(e.target.value as Kind)} className="rounded-xl border border-line bg-paper px-2.5 py-2 text-sm text-ink">
                {(['todo', 'rappel', 'devoir'] as Kind[]).map((k) => (
                  <option key={k} value={k}>
                    {t.kinds[k]}
                  </option>
                ))}
              </select>
              <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} className="min-w-0 flex-1 rounded-xl border border-line bg-paper px-2.5 py-2 text-sm text-ink" />
              <button type="button" onClick={() => void submit()} disabled={!title.trim()} className="rounded-xl bg-ink px-4 py-2 text-sm font-semibold text-paper transition disabled:opacity-40">
                {t.add}
              </button>
            </div>
          </div>

          {typeof Notification !== 'undefined' && (
            <div className="mt-3 flex items-center justify-between gap-3 px-1 text-xs text-muted">
              <span>{perm === 'granted' ? t.enabled : perm === 'denied' ? t.denied : t.note}</span>
              {perm === 'default' && (
                <button type="button" onClick={() => void askPerm()} className="shrink-0 rounded-full border border-line px-3 py-1 font-medium text-ink transition hover:bg-accent-soft">
                  {t.enable}
                </button>
              )}
            </div>
          )}

          {push && push !== 'unsupported' && push !== 'no-key' && (
            <div className="mt-3 flex items-center justify-between gap-3 rounded-2xl border border-line px-4 py-3 text-xs text-muted">
              <span className="leading-relaxed">{push === 'on' ? t.pushOn : push === 'off' ? t.pushOff : push === 'denied' ? t.pushDenied : t.pushInstall}</span>
              {(push === 'on' || push === 'off') && onPush && (
                <button type="button" disabled={pushBusy} onClick={() => onPush(push !== 'on')} className="shrink-0 rounded-full bg-ink px-3.5 py-1.5 font-semibold text-paper transition disabled:opacity-50">
                  {push === 'on' ? t.pushDisable : t.pushEnable}
                </button>
              )}
            </div>
          )}

          {total === 0 && !error && <p className="mt-8 text-center text-sm leading-relaxed text-muted">{t.empty}</p>}
          {section(t.late, groups.late, 'text-red-600')}
          {section(t.today, groups.today)}
          {section(t.soon, groups.soon)}
          {section(t.nodate, groups.nodate)}
          {section(t.follow, groups.follow)}
          {section(t.done, groups.done)}
        </div>
      </aside>
    </div>
  );
  return createPortal(ui, document.body);
}
