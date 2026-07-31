-- Prerequisites:
--   1. The pg_cron and pg_net extensions are enabled for this project.
--   2. Vault contains secrets named project_url and digest_cron_secret.
--   3. The deployed Edge Function has the same DIGEST_CRON_SECRET value.
--
-- Supabase Cron uses UTC by default. The schedules below are:
--   00:20 UTC = 08:20 Asia/Shanghai
--   10:00 UTC = 18:00 Asia/Shanghai

select cron.unschedule(jobid)
from cron.job
where jobname in ('aihot-digest-morning', 'aihot-digest-evening');

select cron.schedule(
  'aihot-digest-morning',
  '20 0 * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/aihot-digest',
    headers := jsonb_build_object(
      'Content-type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'digest_cron_secret')
    ),
    body := '{"mode":"scheduled"}'::jsonb
  ) as request_id;
  $$
);

select cron.schedule(
  'aihot-digest-evening',
  '0 10 * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/aihot-digest',
    headers := jsonb_build_object(
      'Content-type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'digest_cron_secret')
    ),
    body := '{"mode":"scheduled"}'::jsonb
  ) as request_id;
  $$
);
