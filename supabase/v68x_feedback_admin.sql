-- v68x (user 12-21): player feedback + the owner's admin dashboard (admin/index.html).
-- Feedback is written only by the Edge Function sf2-feedback (service role; it also sends the e-mail notice).
-- The dashboard reads everything through SECURITY DEFINER functions that check auth.uid() is in sf2_admins.

create table if not exists public.sf2_feedback (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  cid text, sid uuid, nick text,
  kind text not null check (kind in ('bug', 'idea', 'other')),
  body text not null check (char_length(body) between 1 and 2000),
  contact text check (contact is null or char_length(contact) <= 120),
  ctx jsonb,
  status text not null default 'new' check (status in ('new', 'done')),
  note text check (note is null or char_length(note) <= 1000),
  mailed boolean not null default false
);
alter table public.sf2_feedback enable row level security;
create index if not exists sf2_feedback_created on public.sf2_feedback (created_at desc);
comment on table public.sf2_feedback is 'SF2 Tactical 玩家回報（bug / 建議）；只有 sf2-feedback（寫入）與 sf2_admin_* 函式（讀取）存取';

create table if not exists public.sf2_admins (user_id uuid primary key references auth.users (id) on delete cascade);
alter table public.sf2_admins enable row level security;
-- the project's only login (the owner, already the Fernwood admin) becomes the SF2 admin
insert into public.sf2_admins (user_id) select user_id from public.fw_admins on conflict do nothing;

create table if not exists public.sf2_config (key text primary key, value text);
alter table public.sf2_config enable row level security;

create or replace function public.sf2_is_admin() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.sf2_admins where user_id = auth.uid());
$$;

-- secrets (Vault): the Resend key; readable only by the service role (sf2-feedback)
create or replace function public.sf2_get_secret(p_name text) returns text language sql security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = p_name and p_name in ('sf2_resend_key') limit 1;
$$;
revoke all on function public.sf2_get_secret(text) from public, anon, authenticated;
grant execute on function public.sf2_get_secret(text) to service_role;

-- admin: settings (notify address, on/off, the Resend key — written, never read back)
create or replace function public.sf2_admin_settings(p jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v uuid; k text;
begin
  if not public.sf2_is_admin() then raise exception 'not_admin'; end if;
  if p ? 'notify_to' then insert into public.sf2_config values ('notify_to', left(trim(p->>'notify_to'), 200)) on conflict (key) do update set value = excluded.value; end if;
  if p ? 'notify_on' then insert into public.sf2_config values ('notify_on', case when (p->>'notify_on')::boolean then '1' else '0' end) on conflict (key) do update set value = excluded.value; end if;
  if coalesce(p->>'resend_key', '') <> '' then
    k := trim(p->>'resend_key');
    select id into v from vault.secrets where name = 'sf2_resend_key';
    if v is null then perform vault.create_secret(k, 'sf2_resend_key'); else perform vault.update_secret(v, k); end if;
  end if;
  return jsonb_build_object(
    'notify_to', (select value from public.sf2_config where key = 'notify_to'),
    'notify_on', coalesce((select value from public.sf2_config where key = 'notify_on'), '1') = '1',
    'resend_set', exists (select 1 from vault.secrets where name = 'sf2_resend_key'));
end $$;

-- admin: feedback list / status
create or replace function public.sf2_admin_feedback(p jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not public.sf2_is_admin() then raise exception 'not_admin'; end if;
  if p ? 'id' then
    update public.sf2_feedback set status = coalesce(p->>'status', status), note = case when p ? 'note' then left(p->>'note', 1000) else note end where id = (p->>'id')::bigint;
  end if;
  return coalesce((select jsonb_agg(to_jsonb(f) order by f.created_at desc) from (select * from public.sf2_feedback order by created_at desc limit 300) f), '[]'::jsonb);
end $$;

-- admin: every statistic the game reports (stats_sessions / stats_matches, friends tables); times in Asia/Taipei
create or replace function public.sf2_admin_stats(p_days int default 30) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare d int := least(greatest(coalesce(p_days, 30), 1), 365); t0 timestamptz := now() - make_interval(days => d); r jsonb;
begin
  if not public.sf2_is_admin() then raise exception 'not_admin'; end if;
  with s as (select * from public.stats_sessions where not test),
       m as (select mm.*, ss.cid, ss.nick from public.stats_matches mm join public.stats_sessions ss on ss.id = mm.sid where not ss.test),
       sd as (select *, greatest(extract(epoch from (last_seen - started_at)) / 60, 0) mins from s)
  select jsonb_build_object(
    'now', now(),
    'online', (select coalesce(jsonb_agg(jsonb_build_object('nick', nick, 'cid', left(cid, 8), 'state', state, 'map', map, 'since', started_at, 'seen', last_seen, 'browser', browser, 'desktop', desktop) order by started_at), '[]') from s where last_seen > now() - interval '3 minutes'),
    'totals', jsonb_build_object(
      'people', (select count(distinct cid) from s), 'sessions', (select count(*) from s), 'matches', (select count(*) from m),
      'finished', (select count(*) from m where finished), 'hours', (select round(sum(mins)::numeric / 60, 1) from sd),
      'match_hours', (select round(sum(coalesce(duration_s, 0))::numeric / 3600, 1) from m),
      'kills', (select coalesce(sum(kills), 0) from m), 'first', (select min(started_at) from s),
      'friends_players', (select count(*) from public.sf2_players where name not like 'zz%'),
      'feedback_new', (select count(*) from public.sf2_feedback where status = 'new')),
    'today', (select jsonb_build_object('people', count(distinct cid), 'sessions', count(*)) from s where (started_at at time zone 'Asia/Taipei')::date = (now() at time zone 'Asia/Taipei')::date)
      || jsonb_build_object('matches', (select count(*) from m where (started_at at time zone 'Asia/Taipei')::date = (now() at time zone 'Asia/Taipei')::date)),
    'daily', (select coalesce(jsonb_agg(x order by x->>'day'), '[]') from (
      select jsonb_build_object('day', g::date, 'people', (select count(distinct cid) from s where (started_at at time zone 'Asia/Taipei')::date = g::date),
        'sessions', (select count(*) from s where (started_at at time zone 'Asia/Taipei')::date = g::date),
        'matches', (select count(*) from m where (started_at at time zone 'Asia/Taipei')::date = g::date),
        'minutes', (select round(coalesce(sum(mins), 0)) from sd where (started_at at time zone 'Asia/Taipei')::date = g::date)) x
      from generate_series((t0 at time zone 'Asia/Taipei')::date, (now() at time zone 'Asia/Taipei')::date, interval '1 day') g) q),
    'hours', (select coalesce(jsonb_agg(jsonb_build_object('dow', dow, 'h', h, 'n', n)), '[]') from (
      select extract(isodow from started_at at time zone 'Asia/Taipei')::int dow, extract(hour from started_at at time zone 'Asia/Taipei')::int h, count(*) n from s where started_at > t0 group by 1, 2) q),
    'by_map', (select coalesce(jsonb_agg(jsonb_build_object('k', map, 'n', n, 'fin', fin) order by n desc), '[]') from (select coalesce(map, '?') map, count(*) n, count(*) filter (where finished) fin from m where started_at > t0 group by 1) q),
    'by_mode', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc), '[]') from (select coalesce(nullif(play_mode, ''), rule, '?') k, count(*) n from m where started_at > t0 group by 1) q),
    'by_net', (select coalesce(jsonb_agg(jsonb_build_object('k', net, 'n', n) order by n desc), '[]') from (select coalesce(net, '?') net, count(*) n from m where started_at > t0 group by 1) q),
    'by_result', (select coalesce(jsonb_agg(jsonb_build_object('k', result, 'n', n) order by n desc), '[]') from (select coalesce(result, '未結束') result, count(*) n from m where started_at > t0 group by 1) q),
    'by_diff', (select coalesce(jsonb_agg(jsonb_build_object('k', difficulty, 'n', n) order by n desc), '[]') from (select coalesce(nullif(difficulty, ''), '?') difficulty, count(*) n from m where started_at > t0 and coalesce(bots, 0) > 0 group by 1) q),
    'by_browser', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc), '[]') from (select coalesce(browser, '?') k, count(distinct cid) n from s where started_at > t0 group by 1) q),
    'by_os', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc), '[]') from (select coalesce(os, '?') k, count(distinct cid) n from s where started_at > t0 group by 1) q),
    'by_gpu', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n, 'igpu', ig) order by n desc), '[]') from (select coalesce(nullif(gpu, ''), '?') k, count(distinct cid) n, bool_or(igpu) ig from s where started_at > t0 group by 1 order by 2 desc limit 15) q),
    'by_quality', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc), '[]') from (select coalesce(quality, '?') k, count(*) n from s where started_at > t0 group by 1) q),
    'by_screen', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc), '[]') from (select coalesce(screen, '?') k, count(distinct cid) n from s where started_at > t0 group by 1 order by 2 desc limit 10) q),
    'by_ref', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc), '[]') from (select coalesce(nullif(ref, ''), '直接開啟') k, count(*) n from s where started_at > t0 group by 1) q),
    'by_tz', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc), '[]') from (select coalesce(tz, '?') k, count(distinct cid) n from s where started_at > t0 group by 1) q),
    'desktop', (select jsonb_build_object('app', count(distinct cid) filter (where desktop), 'web', count(distinct cid) filter (where not coalesce(desktop, false))) from s where started_at > t0),
    'people', (select coalesce(jsonb_agg(x order by x->>'last' desc), '[]') from (
      select jsonb_build_object('cid', left(s.cid, 8), 'nick', (array_agg(s.nick order by s.last_seen desc) filter (where s.nick is not null))[1],
        'friend', (array_agg(s.friend order by s.last_seen desc) filter (where s.friend is not null))[1],
        'sessions', count(*), 'minutes', round(sum(greatest(extract(epoch from (s.last_seen - s.started_at)) / 60, 0))),
        'matches', (select count(*) from m where m.cid = s.cid), 'kills', (select coalesce(sum(kills), 0) from m where m.cid = s.cid),
        'wins', (select count(*) from m where m.cid = s.cid and result = 'win'),
        'first', min(s.started_at), 'last', max(s.last_seen), 'browser', (array_agg(s.browser order by s.last_seen desc))[1], 'desktop', bool_or(s.desktop)) x
      from s group by s.cid) q),
    'sessions', (select coalesce(jsonb_agg(x order by x->>'start' desc), '[]') from (
      select jsonb_build_object('start', started_at, 'seen', last_seen, 'nick', nick, 'cid', left(cid, 8), 'browser', browser, 'os', os, 'gpu', gpu, 'quality', quality, 'ref', ref, 'entry', entry, 'desktop', desktop, 'build', build,
        'matches', (select count(*) from public.stats_matches mm where mm.sid = s.id)) x from s order by started_at desc limit 200) q),
    'matches', (select coalesce(jsonb_agg(x order by x->>'start' desc), '[]') from (
      select jsonb_build_object('start', started_at, 'end', ended_at, 'nick', nick, 'cid', left(cid, 8), 'map', map, 'mode', coalesce(nullif(play_mode, ''), rule), 'net', net, 'humans', humans, 'bots', bots, 'diff', difficulty,
        'finished', finished, 'result', result, 'dur', duration_s, 'k', kills, 'd', deaths, 'a', assists, 'score', score) x from m order by started_at desc limit 300) q)
  ) into r;
  return r;
end $$;

revoke all on function public.sf2_admin_stats(int), public.sf2_admin_feedback(jsonb), public.sf2_admin_settings(jsonb), public.sf2_is_admin() from public, anon;
grant execute on function public.sf2_admin_stats(int), public.sf2_admin_feedback(jsonb), public.sf2_admin_settings(jsonb), public.sf2_is_admin() to authenticated;
