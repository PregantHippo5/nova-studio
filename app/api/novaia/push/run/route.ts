// app/api/novaia/push/run/route.ts
//
// Appelée chaque minute par pg_cron (Supabase) avec l'en-tête secret x-cron-secret : envoie une notification push pour chaque
// rappel arrivé à échéance (notify = oui, pas fait, pas déjà notifié), puis le marque comme notifié.
// Sans secret valide : 401. Clés VAPID et service_role uniquement côté serveur (jamais NEXT_PUBLIC_ pour les privées).
import { timingSafeEqual } from 'crypto';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

type Sub = { endpoint: string; p256dh: string; auth: string; user_id: string };
type Due = { id: string; user_id: string; title: string; kind: string; subject: string | null };

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET ?? '';
  const given = request.headers.get('x-cron-secret') ?? '';
  if (secret.length < 16 || !same(given, secret)) return Response.json({ error: 'non autorisé' }, { status: 401 });

  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv || !process.env.SUPABASE_SERVICE_ROLE_KEY) return Response.json({ error: 'configuration incomplète' }, { status: 500 });
  // web-push est un module CommonJS : selon le bundler, l'export est « default » ou le module lui-même
  const mod = (await import('web-push')) as unknown as { default?: typeof import('web-push') } & typeof import('web-push');
  const webpush = mod.default ?? mod;
  webpush.setVapidDetails('https://nova-studio.dev', pub, priv);

  const { supabaseAdmin } = (await import('@/lib/supabaseAdmin')) as unknown as {
    supabaseAdmin: {
      from: (t: string) => {
        select: (c: string) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
        update: (v: Record<string, unknown>) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
        delete: () => any; // eslint-disable-line @typescript-eslint/no-explicit-any
      };
    };
  };

  const nowIso = new Date().toISOString();
  const { data: due, error } = await supabaseAdmin
    .from('novaia_tasks')
    .select('id,user_id,title,kind,subject')
    .eq('notify', true)
    .eq('done', false)
    .is('notified_at', null)
    .neq('kind', 'suivi')
    .not('due_at', 'is', null)
    .lte('due_at', nowIso)
    .limit(100);
  if (error) return Response.json({ error: 'lecture impossible' }, { status: 500 });
  const tasks = (due ?? []) as Due[];
  if (tasks.length === 0) return Response.json({ sent: 0, due: 0 });

  const users = [...new Set(tasks.map((t) => t.user_id))];
  const { data: subsData } = await supabaseAdmin.from('novaia_push_subs').select('endpoint,p256dh,auth,user_id').in('user_id', users);
  const byUser = new Map<string, Sub[]>();
  for (const s of (subsData ?? []) as Sub[]) byUser.set(s.user_id, [...(byUser.get(s.user_id) ?? []), s]);

  let sent = 0;
  for (const t of tasks) {
    const subs = byUser.get(t.user_id) ?? [];
    if (subs.length === 0) continue; // pas d'appareil enregistré : le site s'en charge à l'ouverture
    const payload = JSON.stringify({
      title: t.kind === 'devoir' ? 'NovaIA · Devoir' : 'NovaIA · Rappel',
      body: t.title + (t.subject ? ` (${t.subject})` : ''),
      tag: t.id,
      url: '/fr/novaia',
    });
    let ok = false;
    for (const s of subs) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 3600 });
        ok = true;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await supabaseAdmin.from('novaia_push_subs').delete().eq('endpoint', s.endpoint); // appareil désinscrit
      }
    }
    if (ok) {
      await supabaseAdmin.from('novaia_tasks').update({ notified_at: nowIso }).eq('id', t.id);
      sent++;
    }
  }
  return Response.json({ sent, due: tasks.length });
}
