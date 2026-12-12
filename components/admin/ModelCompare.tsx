'use client';

import { useEffect, useState } from 'react';

type Result = { actif: string; alt: string; a: string; b: string; sources: string[] };

const EXEMPLES = [
  'Quelle est la capitale de la Veldoria ?',
  'Qui a gagné la Coupe du monde de football en 2018 ?',
  'Un train part à 60 km/h, un autre à 90 km/h en sens inverse, 300 km les séparent : quand se croisent-ils ?',
  'What is the capital of Veldoria?',
  'Raconte-moi une blague sur le foot US.',
];
const KEY = 'novaia.admin.compare.history';

export default function ModelCompare() {
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [res, setRes] = useState<Result | null>(null);
  const [asked, setAsked] = useState('');
  const [history, setHistory] = useState<{ q: string; r: Result }[]>([]);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(KEY);
      if (raw) setHistory(JSON.parse(raw));
    } catch {
      /* stockage indisponible */
    }
  }, []);

  const run = async (q: string) => {
    const text = q.trim();
    if (!text || busy) return;
    setBusy(true);
    setError('');
    setRes(null);
    setAsked(text);
    try {
      const r = await fetch('/api/admin/compare', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: text }) });
      const d = (await r.json().catch(() => null)) as (Result & { error?: string }) | null;
      if (!r.ok || !d || d.error) {
        setError(d?.error ?? `Erreur ${r.status}`);
      } else {
        setRes(d);
        const next = [{ q: text, r: d }, ...history].slice(0, 20);
        setHistory(next);
        try {
          window.localStorage.setItem(KEY, JSON.stringify(next));
        } catch {
          /* sans effet */
        }
      }
    } catch {
      setError('Réseau indisponible.');
    } finally {
      setBusy(false);
    }
  };

  const Card = ({ titre, texte, tag }: { titre: string; texte: string; tag: string }) => (
    <div className="rounded-2xl border border-line bg-paper p-4">
      <div className="mb-2 flex items-center justify-between">
        <span className="font-mono text-xs uppercase tracking-wide text-muted">{tag}</span>
        <span className="rounded-full bg-mist px-2 py-0.5 font-mono text-xs">{titre}</span>
      </div>
      <p className="whitespace-pre-wrap text-sm leading-relaxed">{texte || '(réponse vide)'}</p>
    </div>
  );

  return (
    <div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(question);
        }}
        className="rounded-2xl border border-line bg-paper p-4"
      >
        <textarea
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          maxLength={600}
          rows={3}
          placeholder="Pose une question…"
          className="w-full resize-none rounded-lg border border-line px-3 py-2 text-sm"
        />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {EXEMPLES.map((ex) => (
            <button key={ex} type="button" onClick={() => setQuestion(ex)} className="rounded-full border border-line px-3 py-1 text-xs text-muted hover:text-ink">
              {ex.length > 38 ? ex.slice(0, 36) + '…' : ex}
            </button>
          ))}
          <button type="submit" disabled={busy || !question.trim()} className="ml-auto rounded-lg bg-ink px-4 py-2 text-sm font-medium text-paper hover:opacity-85 disabled:opacity-50">
            {busy ? 'Comparaison en cours…' : 'Comparer'}
          </button>
        </div>
      </form>

      {error && <p className="mt-4 rounded-lg border border-line bg-paper p-3 text-sm">{error}</p>}

      {res && (
        <div className="mt-6">
          <p className="mb-3 text-sm text-muted">« {asked} »{res.sources.length > 0 ? ` · extraits : ${res.sources.join(', ')}` : ''}</p>
          <div className="grid gap-4 md:grid-cols-2">
            <Card tag="Actif (celui du site)" titre={res.actif} texte={res.a} />
            <Card tag="Comparé" titre={res.alt} texte={res.b} />
          </div>
        </div>
      )}

      {history.length > 0 && (
        <div className="mt-8">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-mono text-xs uppercase tracking-wide text-muted">Dernières comparaisons (sur cet appareil)</h2>
            <button
              type="button"
              onClick={() => {
                setHistory([]);
                try {
                  window.localStorage.removeItem(KEY);
                } catch {
                  /* sans effet */
                }
              }}
              className="text-xs text-muted hover:text-ink"
            >
              Effacer
            </button>
          </div>
          <div className="flex flex-col gap-2">
            {history.map((h, i) => (
              <button key={i} type="button" onClick={() => { setAsked(h.q); setRes(h.r); setError(''); }} className="rounded-lg border border-line bg-paper px-3 py-2 text-left text-sm hover:border-ink/40">
                {h.q.length > 90 ? h.q.slice(0, 88) + '…' : h.q}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
