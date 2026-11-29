-- 006_cron.sql : déclencheur gratuit (chaque minute) qui appelle le site pour envoyer les rappels push.
-- Le texte __SECRET__ est remplacé par la commande PowerShell fournie (même valeur que CRON_SECRET sur Vercel).
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule(
  'novaia-rappels',
  '* * * * *',
  $$ select net.http_post(
       url := 'https://nova-studio.dev/api/novaia/push/run',
       headers := '{"Content-Type":"application/json","x-cron-secret":"__SECRET__"}'::jsonb,
       body := '{}'::jsonb
     ) $$
);
