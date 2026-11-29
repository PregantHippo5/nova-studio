'use client';
// lib/novaia/useTasks.ts
//
// Planning de l'utilisateur connecté : lecture/écriture dans Supabase (règles RLS : chacun ses lignes), rappels qui arrivent à
// échéance pendant que le site est ouvert, et mise à jour des suivis (une fois par jour, via /api/novaia/live, sans GPU).
import { useCallback, useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { followStale, type Draft, type Task } from '@/lib/novaia/tasks';

export type Due = { task: Task; kind: 'due' | 'update' };

const COLS = 'id,title,kind,subject,due_at,done,notify,notified_at,follow_query,follow_every,follow_day,follow_time,follow_watch,last_result,last_run,created_at';

export function useTasks(supabase: SupabaseClient | null, userId: string | null, onAlert: (a: Due) => void) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const alertRef = useRef(onAlert);
  alertRef.current = onAlert;
  const tasksRef = useRef<Task[]>([]);
  tasksRef.current = tasks;
  const busy = useRef(new Set<string>());

  const patch = useCallback((id: string, p: Partial<Task>) => setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, ...p } : t))), []);

  useEffect(() => {
    if (!supabase || !userId) {
      setTasks([]);
      setReady(false);
      return;
    }
    let live = true;
    void (async () => {
      const { data, error: e } = await supabase.from('novaia_tasks').select(COLS).eq('user_id', userId).order('created_at', { ascending: false }).limit(200);
      if (!live) return;
      if (e) {
        setError(/relation|does not exist|schema cache/i.test(e.message) ? 'sql' : 'read');
        return;
      }
      setError(null);
      setTasks((data ?? []) as Task[]);
      setReady(true);
    })();
    return () => {
      live = false;
    };
  }, [supabase, userId]);

  const add = useCallback(
    async (d: Draft): Promise<Task | null> => {
      if (!supabase || !userId) return null;
      const row = {
        user_id: userId,
        title: d.title.slice(0, 200),
        kind: d.kind,
        subject: d.subject ?? null,
        due_at: d.due ? d.due.toISOString() : null,
        notify: d.notify,
        follow_query: d.follow?.query.slice(0, 200) ?? null,
        follow_every: d.follow?.every ?? null,
        follow_day: d.follow?.day ?? null,
        follow_time: d.follow?.time ?? null,
        follow_watch: d.follow?.watch ?? false,
      };
      const { data, error: e } = await supabase.from('novaia_tasks').insert(row).select(COLS).single();
      if (e || !data) {
        setError(e && /relation|does not exist|schema cache/i.test(e.message) ? 'sql' : 'write');
        return null;
      }
      setError(null);
      setTasks((prev) => [data as Task, ...prev]);
      return data as Task;
    },
    [supabase, userId]
  );

  const update = useCallback(
    async (id: string, p: Partial<Task>) => {
      patch(id, p);
      if (supabase) await supabase.from('novaia_tasks').update(p).eq('id', id);
    },
    [supabase, patch]
  );

  const remove = useCallback(
    async (id: string) => {
      setTasks((prev) => prev.filter((t) => t.id !== id));
      if (supabase) await supabase.from('novaia_tasks').delete().eq('id', id);
    },
    [supabase]
  );

  const refresh = useCallback(
    async (t: Task, silent: boolean) => {
      if (!t.follow_query || busy.current.has(t.id)) return;
      busy.current.add(t.id);
      setRefreshing(t.id);
      setFailed((x) => (x === t.id ? null : x));
      try {
        const r = await fetch('/api/novaia/live', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q: t.follow_query }) });
        const j = (await r.json().catch(() => ({}))) as { text?: string | null };
        if (typeof j.text === 'string' && j.text.trim()) {
          const stamp = new Date().toISOString();
          const changed = t.last_result !== null && j.text !== t.last_result;
          await update(t.id, { last_result: j.text.slice(0, 6000), last_run: stamp });
          if (t.notify && silent && changed) alertRef.current({ task: { ...t, last_result: j.text }, kind: 'update' });
        } else setFailed(t.id);
      } catch {
        setFailed(t.id); /* réseau : on réessaiera à la prochaine ouverture */
      } finally {
        busy.current.delete(t.id);
        setRefreshing((x) => (x === t.id ? null : x));
      }
    },
    [update]
  );

  // à l'ouverture, puis toutes les 60 s : rappels arrivés à échéance + suivis à rafraîchir
  useEffect(() => {
    if (!ready) return;
    const tick = () => {
      const now = new Date();
      for (const t of tasksRef.current) {
        if (!t.done && t.notify && t.due_at && !t.notified_at && new Date(t.due_at).getTime() <= now.getTime() && t.kind !== 'suivi') {
          void update(t.id, { notified_at: now.toISOString() });
          alertRef.current({ task: t, kind: 'due' });
        }
      }
      for (const t of tasksRef.current) if (followStale(t, now)) void refresh(t, true);
    };
    let precise = 0;
    // minuteur exact pour la prochaine échéance (dans les 24 h) : le rappel part à l'heure, pas jusqu'à 60 s après
    const plan = () => {
      window.clearTimeout(precise);
      const now = Date.now();
      let next = Infinity;
      for (const t of tasksRef.current) {
        if (!t.done && t.notify && t.due_at && !t.notified_at && t.kind !== 'suivi') {
          const at = new Date(t.due_at).getTime();
          if (at > now && at < next) next = at;
        }
      }
      if (next - now < 86_400_000) precise = window.setTimeout(() => { tick(); plan(); }, Math.max(200, next - now + 300));
    };
    const all = () => { tick(); plan(); };
    all();
    const id = window.setInterval(all, 30_000);
    const wake = () => { if (!document.hidden) all(); };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('focus', wake);
    return () => {
      window.clearInterval(id);
      window.clearTimeout(precise);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('focus', wake);
    };
  }, [ready, update, refresh]);

  return { tasks, ready, error, add, update, remove, refresh, refreshing, failed };
}
