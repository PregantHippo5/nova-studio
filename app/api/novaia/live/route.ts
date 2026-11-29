// app/api/novaia/live/route.ts
//
// Donnée en direct (météo, cours, score, classement F1) pour les suivis du planning. Le Space répond par du code, SANS GPU
// (fonction « live » = direct.repondre). Corps et débit limités ; aucune donnée personnelle n'est envoyée au Space.
import { liveCard } from '@/lib/novaia/provider';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const hits = new Map<string, number[]>();
function clientKey(request: Request): string {
  const f = request.headers.get('x-forwarded-for');
  return (f ? f.split(',')[0].trim() : request.headers.get('x-real-ip')) || 'unknown';
}

export async function POST(request: Request) {
  const now = Date.now();
  const key = clientKey(request);
  const recent = (hits.get(key) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= 20) return Response.json({ text: null }, { status: 429 });
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 2000) for (const [k, v] of hits) if (v.every((t) => now - t >= 60_000)) hits.delete(k);

  let q = '';
  try {
    const raw = await request.text();
    if (raw.length > 2000) return Response.json({ text: null }, { status: 413 });
    const b = JSON.parse(raw) as { q?: unknown };
    q = typeof b.q === 'string' ? b.q.trim().slice(0, 200) : '';
  } catch {
    return Response.json({ text: null }, { status: 400 });
  }
  if (q.length < 3) return Response.json({ text: null }, { status: 400 });
  return Response.json({ text: await liveCard(q) });
}
