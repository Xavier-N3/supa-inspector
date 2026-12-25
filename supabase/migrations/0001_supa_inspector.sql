create extension if not exists pg_trgm;

create table if not exists public.inspector_settings (
  user_id        uuid primary key references auth.users (id) on delete cascade,
  max_requests   integer not null default 500   check (max_requests between 50 and 20000),
  retention_days integer not null default 7     check (retention_days between 1 and 90),
  capture_scope  text    not null default 'supabase' check (capture_scope in ('supabase', 'all')),
  max_body_bytes integer not null default 65536 check (max_body_bytes between 1024 and 1048576),
  updated_at     timestamptz not null default now()
);

create table if not exists public.capture_sessions (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users (id) on delete cascade,
  name           text not null default 'Connection' check (char_length(name) <= 80),
  created_at     timestamptz not null default now(),
  expires_at     timestamptz not null,
  revoked_at     timestamptz,
  last_seen_at   timestamptz,
  last_origin    text,
  request_count  bigint not null default 0
);
create index if not exists capture_sessions_user_idx on public.capture_sessions (user_id, created_at desc);

create table if not exists public.captured_requests (
  id                      uuid primary key default gen_random_uuid(),
  user_id                 uuid not null references auth.users (id) on delete cascade,
  session_id              uuid references public.capture_sessions (id) on delete set null,
  client_id               text,
  captured_at             timestamptz not null,
  created_at              timestamptz not null default now(),
  transport               text not null check (transport in ('fetch', 'xhr', 'websocket', 'replay')),
  method                  text not null,
  url                     text not null,
  host                    text,
  path                    text,
  status                  integer not null default 0,
  status_text             text,
  duration_ms             double precision not null default 0,
  page_origin             text,
  api_type                text,
  project_ref             text,
  project_url             text,
  resource                text,
  request_headers         jsonb not null default '{}'::jsonb,
  response_headers        jsonb not null default '{}'::jsonb,
  request_body            text,
  request_body_truncated  boolean not null default false,
  request_size            integer not null default 0,
  response_body           text,
  response_body_truncated boolean not null default false,
  response_size           integer not null default 0,
  body_note               text,
  error                   text,
  flags                   text[] not null default '{}',
  timing                  jsonb not null default '{}'::jsonb,
  pinned                  boolean not null default false
);

create index if not exists captured_requests_user_created_idx on public.captured_requests (user_id, created_at desc);
create index if not exists captured_requests_user_captured_idx on public.captured_requests (user_id, captured_at desc);
create index if not exists captured_requests_user_api_idx on public.captured_requests (user_id, api_type, captured_at desc);
create index if not exists captured_requests_pinned_idx on public.captured_requests (user_id) where pinned;
create index if not exists captured_requests_url_trgm_idx on public.captured_requests using gin (url gin_trgm_ops);
create unique index if not exists captured_requests_client_id_idx on public.captured_requests (user_id, client_id);

create table if not exists public.request_templates (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 120),
  method     text not null,
  url        text not null,
  headers    jsonb not null default '[]'::jsonb,
  body       text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists request_templates_user_idx on public.request_templates (user_id, created_at desc);

alter table public.inspector_settings enable row level security;
alter table public.capture_sessions   enable row level security;
alter table public.captured_requests  enable row level security;
alter table public.request_templates  enable row level security;

drop policy if exists "own settings" on public.inspector_settings;
create policy "own settings" on public.inspector_settings
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "own sessions read" on public.capture_sessions;
create policy "own sessions read" on public.capture_sessions
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "own sessions insert" on public.capture_sessions;
create policy "own sessions insert" on public.capture_sessions
  for insert to authenticated with check (user_id = (select auth.uid()) and expires_at <= now() + interval '72 hours');
drop policy if exists "own sessions revoke" on public.capture_sessions;
create policy "own sessions revoke" on public.capture_sessions
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "own sessions delete" on public.capture_sessions;
create policy "own sessions delete" on public.capture_sessions
  for delete to authenticated using (user_id = (select auth.uid()));

drop policy if exists "own requests read" on public.captured_requests;
create policy "own requests read" on public.captured_requests
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "own requests pin" on public.captured_requests;
create policy "own requests pin" on public.captured_requests
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "own requests delete" on public.captured_requests;
create policy "own requests delete" on public.captured_requests
  for delete to authenticated using (user_id = (select auth.uid()));

revoke update on public.captured_requests from authenticated, anon;
grant update (pinned) on public.captured_requests to authenticated;

drop policy if exists "own templates" on public.request_templates;
create policy "own templates" on public.request_templates
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create or replace function public.prune_captured_requests(p_user uuid)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_keep integer;
  v_days integer;
  v_deleted integer := 0;
  v_n integer;
begin
  select coalesce(s.max_requests, 500), coalesce(s.retention_days, 7)
    into v_keep, v_days
    from public.inspector_settings s where s.user_id = p_user;
  v_keep := coalesce(v_keep, 500);
  v_days := coalesce(v_days, 7);

  delete from public.captured_requests r
   where r.user_id = p_user and not r.pinned
     and r.id in (
       select r2.id from public.captured_requests r2
        where r2.user_id = p_user and not r2.pinned
        order by r2.captured_at desc
        offset v_keep
     );
  get diagnostics v_n = row_count; v_deleted := v_deleted + v_n;

  delete from public.captured_requests r
   where r.user_id = p_user and not r.pinned
     and r.captured_at < now() - make_interval(days => v_days);
  get diagnostics v_n = row_count; v_deleted := v_deleted + v_n;

  delete from public.capture_sessions cs
   where cs.user_id = p_user and cs.expires_at < now() - interval '7 days';

  return v_deleted;
end;
$$;

revoke execute on function public.prune_captured_requests(uuid) from public, anon, authenticated;
grant execute on function public.prune_captured_requests(uuid) to service_role;

create or replace function public.touch_capture_session(p_session uuid, p_count integer, p_origin text)
returns void
language sql
security invoker
set search_path = ''
as $$
  update public.capture_sessions
     set last_seen_at = now(),
         request_count = request_count + greatest(p_count, 0),
         last_origin = left(p_origin, 512)
   where id = p_session;
$$;
revoke execute on function public.touch_capture_session(uuid, integer, text) from public, anon, authenticated;
grant execute on function public.touch_capture_session(uuid, integer, text) to service_role;
