create table public.digest_settings (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default true,
  item_limit smallint not null default 5 check (item_limit between 1 and 20),
  timezone text not null default 'Asia/Shanghai',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.digest_source_state (
  source_key text primary key,
  etag text,
  fetched_at timestamptz not null default now()
);

create table public.digest_runs (
  id bigint generated always as identity primary key,
  request_id uuid not null,
  run_kind text not null check (run_kind in ('scheduled', 'test', 'preview')),
  scheduled_for timestamptz not null,
  status text not null check (status in ('started', 'skipped', 'sent', 'failed', 'preview')),
  content_hash text,
  item_count smallint not null default 0 check (item_count between 0 and 20),
  selected_items jsonb not null default '[]'::jsonb,
  provider_message_id text,
  error_code text,
  error_detail text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

alter table public.digest_settings enable row level security;
alter table public.digest_source_state enable row level security;
alter table public.digest_runs enable row level security;

revoke all on table public.digest_settings from anon, authenticated;
revoke all on table public.digest_source_state from anon, authenticated;
revoke all on table public.digest_runs from anon, authenticated;

insert into public.digest_settings (singleton)
values (true)
on conflict (singleton) do nothing;

create index digest_runs_scheduled_for_idx
  on public.digest_runs (scheduled_for desc);

-- A claimed scheduled window blocks concurrent function invocations. Failed runs
-- remain retryable because they are deliberately excluded from this index.
create unique index digest_runs_active_scheduled_once_idx
  on public.digest_runs (run_kind, scheduled_for)
  where run_kind = 'scheduled' and status in ('started', 'sent');

create unique index digest_runs_sent_once_idx
  on public.digest_runs (run_kind, scheduled_for, content_hash)
  where status = 'sent';
