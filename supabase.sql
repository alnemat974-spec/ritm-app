create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated;

create table if not exists public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique check (username = lower(username) and username ~ '^[a-z0-9_.-]{3,24}$'),
  display_name text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.sharing_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  share_calendar boolean not null default false,
  share_math boolean not null default false,
  share_english boolean not null default false
);

create table if not exists public.friend_requests (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references auth.users (id) on delete cascade,
  recipient_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  check (sender_id <> recipient_id)
);

create unique index if not exists friend_requests_one_pair_idx
  on public.friend_requests (least(sender_id, recipient_id), greatest(sender_id, recipient_id));
create index if not exists friend_requests_recipient_status_idx
  on public.friend_requests (recipient_id, status, created_at desc);

create table if not exists public.calendar_days (
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  tasks jsonb not null default '[]'::jsonb check (jsonb_typeof(tasks) = 'array'),
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);

create table if not exists public.study_plans (
  user_id uuid not null references auth.users (id) on delete cascade,
  subject text not null check (subject in ('math', 'english')),
  topic text not null,
  level text not null check (level in ('starter', 'steady', 'stretch')),
  level_label text not null,
  explanation text not null default '',
  worked_example text not null default '',
  assignments jsonb not null default '[]'::jsonb check (jsonb_typeof(assignments) = 'array'),
  updated_at timestamptz not null default now(),
  primary key (user_id, subject)
);

alter table public.study_plans
  add column if not exists explanation text not null default '',
  add column if not exists worked_example text not null default '';

create or replace function private.are_friends(p_user_a uuid, p_user_b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.friend_requests as request
    where request.status = 'accepted'
      and ((request.sender_id = p_user_a and request.recipient_id = p_user_b)
        or (request.sender_id = p_user_b and request.recipient_id = p_user_a))
  );
$$;

create or replace function private.can_view_shared(p_owner_id uuid, p_section text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.sharing_settings as settings
    where settings.user_id = p_owner_id
      and private.are_friends((select auth.uid()), p_owner_id)
      and case p_section
        when 'calendar' then settings.share_calendar
        when 'math' then settings.share_math
        when 'english' then settings.share_english
        else false
      end
  );
$$;

revoke all on function private.are_friends(uuid, uuid) from public, anon;
revoke all on function private.can_view_shared(uuid, text) from public, anon;
grant execute on function private.are_friends(uuid, uuid) to authenticated;
grant execute on function private.can_view_shared(uuid, text) to authenticated;

create or replace function public.search_profiles(p_query text, p_limit integer default 12)
returns table (user_id uuid, username text, display_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select profile.user_id, profile.username, profile.display_name
  from public.profiles as profile
  where auth.uid() is not null
    and length(trim(coalesce(p_query, ''))) >= 2
    and profile.user_id <> (select auth.uid())
    and position(lower(trim(p_query)) in lower(profile.username)) > 0
  order by profile.username
  limit least(greatest(coalesce(p_limit, 12), 1), 20);
$$;

create or replace function public.get_friend_links()
returns table (
  request_id uuid,
  friend_id uuid,
  username text,
  display_name text,
  status text,
  direction text,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    request.id,
    profile.user_id,
    profile.username,
    profile.display_name,
    request.status,
    case when request.sender_id = (select auth.uid()) then 'outgoing' else 'incoming' end,
    request.created_at
  from public.friend_requests as request
  join public.profiles as profile
    on profile.user_id = case
      when request.sender_id = (select auth.uid()) then request.recipient_id
      else request.sender_id
    end
  where (request.sender_id = (select auth.uid()) or request.recipient_id = (select auth.uid()))
    and request.status <> 'declined'
  order by request.created_at desc;
$$;

create or replace function public.respond_friend_request(p_request_id uuid, p_accept boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  changed_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in is required';
  end if;

  if p_accept then
    update public.friend_requests
    set status = 'accepted'
    where id = p_request_id
      and recipient_id = (select auth.uid())
      and status = 'pending'
    returning id into changed_id;
  else
    delete from public.friend_requests
    where id = p_request_id
      and recipient_id = (select auth.uid())
      and status = 'pending'
    returning id into changed_id;
  end if;

  return changed_id is not null;
end;
$$;

create or replace function public.remove_friend(p_friend_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in is required';
  end if;

  delete from public.friend_requests
  where status = 'accepted'
    and ((sender_id = (select auth.uid()) and recipient_id = p_friend_id)
      or (sender_id = p_friend_id and recipient_id = (select auth.uid())))
  returning id into removed_id;

  return removed_id is not null;
end;
$$;

create or replace function public.handle_new_ritm_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  requested_username text;
begin
  requested_username := lower(coalesce(new.raw_user_meta_data ->> 'username', ''));
  if requested_username !~ '^[a-z0-9_.-]{3,24}$' then
    requested_username := 'student_' || left(replace(new.id::text, '-', ''), 12);
  end if;

  insert into public.profiles (user_id, username, display_name)
  values (new.id, requested_username, coalesce(new.raw_user_meta_data ->> 'display_name', ''));

  insert into public.sharing_settings (user_id)
  values (new.id);

  return new;
end;
$$;

revoke all on function public.search_profiles(text, integer) from public, anon;
revoke all on function public.get_friend_links() from public, anon;
revoke all on function public.respond_friend_request(uuid, boolean) from public, anon;
revoke all on function public.remove_friend(uuid) from public, anon;
revoke all on function public.handle_new_ritm_user() from public, anon, authenticated;
grant execute on function public.search_profiles(text, integer) to authenticated;
grant execute on function public.get_friend_links() to authenticated;
grant execute on function public.respond_friend_request(uuid, boolean) to authenticated;
grant execute on function public.remove_friend(uuid) to authenticated;

drop trigger if exists on_auth_user_created_ritm on auth.users;
create trigger on_auth_user_created_ritm
  after insert on auth.users
  for each row execute procedure public.handle_new_ritm_user();

alter table public.profiles enable row level security;
alter table public.sharing_settings enable row level security;
alter table public.friend_requests enable row level security;
alter table public.calendar_days enable row level security;
alter table public.study_plans enable row level security;

revoke all on table public.profiles, public.sharing_settings, public.friend_requests,
  public.calendar_days, public.study_plans from anon, authenticated;
grant select, update on table public.profiles to authenticated;
grant select, insert, update on table public.sharing_settings to authenticated;
grant select, insert on table public.friend_requests to authenticated;
grant select, insert, update, delete on table public.calendar_days, public.study_plans to authenticated;

create policy "Users read their own profile"
  on public.profiles for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Users update their own profile"
  on public.profiles for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Owners and accepted friends read sharing settings"
  on public.sharing_settings for select to authenticated
  using ((select auth.uid()) = user_id or private.are_friends((select auth.uid()), user_id));
create policy "Users create their own sharing settings"
  on public.sharing_settings for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "Users update their own sharing settings"
  on public.sharing_settings for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Request participants read their requests"
  on public.friend_requests for select to authenticated
  using ((select auth.uid()) in (sender_id, recipient_id));
create policy "Users create outgoing requests"
  on public.friend_requests for insert to authenticated
  with check (sender_id = (select auth.uid()) and status = 'pending' and sender_id <> recipient_id);

create policy "Owners and friends with permission read calendar days"
  on public.calendar_days for select to authenticated
  using ((select auth.uid()) = user_id or private.can_view_shared(user_id, 'calendar'));
create policy "Owners create calendar days"
  on public.calendar_days for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "Owners update calendar days"
  on public.calendar_days for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "Owners delete calendar days"
  on public.calendar_days for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy "Owners and friends with permission read study plans"
  on public.study_plans for select to authenticated
  using ((select auth.uid()) = user_id or private.can_view_shared(user_id, subject));
create policy "Owners create study plans"
  on public.study_plans for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "Owners update study plans"
  on public.study_plans for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "Owners delete study plans"
  on public.study_plans for delete to authenticated
  using ((select auth.uid()) = user_id);
