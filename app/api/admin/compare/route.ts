// app/api/admin/compare/route.ts
// ADMIN : POST { question } → la même question à l'adaptateur actif (ex. v3) et au 2e adaptateur (ex. v2) du Space.
// Variables Vercel : NOVAIA_SPACE_URL (déjà là), NOVAIA_COMPARE_KEY (= COMPARE_KEY du Space). La clé ne quitte jamais le serveur.
import { requireAdmin } from '@/lib/requireAdmin';
import { parseSse } from '@/lib/novaia/provider';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const SPACE_URL = (process.env.NOVAIA_SPACE_URL ?? '').replace(/\/+$/, '');
const KEY = process.env.NOVAIA_COMPARE_KEY ?? '';
const HF_TOKEN = process.env.NOVAIA_HF_TOKEN ?? '';

export async function POST(request: Request) {
  const { user, isAdmin } = await requireAdmin();
  if (!user || !isAdmin) return Response.json({ error: 'Accès refusé.' }, { status: 403 });
  if (!SPACE_URL || !KEY) {
    return Response.json({ error: 'NOVAIA_SPACE_URL ou NOVAIA_COMPARE_KEY manquant côté serveur (Vercel).' }, { status: 500 });
  }

  let body: { question?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'JSON invalide.' }, { status: 400 });
  }
  const question = typeof body.question === 'string' ? body.question.trim().slice(0, 600) : '';
  if (!question) return Response.json({ error: 'Question vide.' }, { status: 400 });

  const auth: Record<string, string> = HF_TOKEN ? { Authorization: `Bearer ${HF_TOKEN}` } : {};
  const signal = AbortSignal.timeout(55_000);
  try {
    const start = await fetch(`${SPACE_URL}/gradio_api/call/comparer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...auth },
      body: JSON.stringify({ data: [question, KEY] }),
      signal,
      cache: 'no-store',
    });
    if (!start.ok) return Response.json({ error: `Le Space a refusé la demande (${start.status}).` }, { status: 502 });
    const { event_id } = (await start.json().catch(() => ({}))) as { event_id?: unknown };
    if (typeof event_id !== 'string') return Response.json({ error: 'Réponse du Space illisible.' }, { status: 502 });
    const res = await fetch(`${SPACE_URL}/gradio_api/call/comparer/${encodeURIComponent(event_id)}`, { headers: auth, signal, cache: 'no-store' });
    const result = res.ok ? parseSse(await res.text()) : null;
    if (!result || result.event === 'error') {
      const quota = /quota|GPU duration|maximum allowed/i.test(result?.data ?? '');
      return Response.json(
        { error: quota ? 'Quota GPU atteint : réessaie plus tard.' : 'Comparaison indisponible (2e adaptateur non chargé, ou accès refusé).' },
        { status: 502 }
      );
    }
    const arr = JSON.parse(result.data) as unknown;
    const out = Array.isArray(arr) && typeof arr[0] === 'string' ? (JSON.parse(arr[0]) as Record<string, unknown>) : null;
    if (!out) return Response.json({ error: 'Réponse du Space illisible.' }, { status: 502 });
    return Response.json({
      actif: String(out.actif ?? ''),
      alt: String(out.alt ?? ''),
      a: String(out.a ?? ''),
      b: String(out.b ?? ''),
      sources: Array.isArray(out.sources) ? out.sources.map(String) : [],
    });
  } catch (err) {
    return Response.json({ error: `Échec : ${err instanceof Error ? err.name : 'erreur'}.` }, { status: 502 });
  }
}
