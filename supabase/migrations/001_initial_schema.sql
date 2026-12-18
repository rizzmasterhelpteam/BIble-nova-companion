-- Bible Nova Voice — Initial Supabase Schema & Row Level Security
-- Apply in Supabase SQL Editor or via Supabase CLI (`supabase db push`)

create extension if not exists pgcrypto;

-- 1. User profiles, onboarding, preferences & server-managed subscription entitlement
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null default 'Friend',
  email text not null,
  email_verified boolean not null default false,
  onboarding jsonb not null default '{"completed":false,"goal":"","friction":"","guidanceStyle":"teacher","planReady":false}'::jsonb,
  preferences jsonb not null default '{"guidanceStyle":"teacher","tradition":"non_denominational","translation":"WEB","spokenReplies":true,"liveCaptions":true,"reducedMotion":false,"environmentalAnimations":true,"ambientSound":false,"voiceName":"Fenrir","playbackVolume":0.9,"environmentId":"garden_of_peace","autoDayNight":true,"saveTranscripts":true,"saveSpiritualJournal":true}'::jsonb,
  subscription jsonb not null default '{"status":"none","planId":null,"purchaseToken":null,"startedAt":null,"expiresAt":null,"graceEndsAt":null,"updatedAt":"","source":"none"}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_profiles_email_lower on public.profiles (lower(email));

-- 2. Spiritual Journal entries
create table if not exists public.journals (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  session_type text not null check (session_type in ('talk', 'study')),
  study_mode text,
  guidance_style text not null default 'teacher',
  summary text not null default '',
  scripture_references jsonb not null default '[]'::jsonb,
  takeaway text not null default '',
  reflection_prompt text not null default '',
  user_notes text not null default '',
  messages jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_journals_user_created on public.journals (user_id, created_at desc);

-- 3. Safety & support reports
create table if not exists public.safety_reports (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  session_type text not null check (session_type in ('talk', 'study', 'general')),
  reason text not null,
  excerpt text,
  created_at timestamptz not null default now()
);

create index if not exists idx_safety_reports_user on public.safety_reports (user_id, created_at desc);

-- 4. Updated-at maintenance trigger
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists trg_journals_updated_at on public.journals;
create trigger trg_journals_updated_at
  before update on public.journals
  for each row execute function public.set_updated_at();

-- 5. Automatically provision a profile row whenever a new auth user signs up
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  display_name text;
begin
  display_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
    nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
    'Friend'
  );

  insert into public.profiles (id, name, email, email_verified, created_at, updated_at)
  values (
    new.id,
    display_name,
    lower(coalesce(new.email, '')),
    new.email_confirmed_at is not null,
    now(),
    now()
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 6. Row Level Security
alter table public.profiles enable row level security;
alter table public.journals enable row level security;
alter table public.safety_reports enable row level security;

-- Authenticated users can read their own rows.
-- All writes (including subscription entitlement updates and transcript privacy filtering)
-- are enforced server-side by the Vercel API using SUPABASE_SERVICE_ROLE_KEY.
drop policy if exists "Users can read own profile" on public.profiles;
create policy "Users can read own profile"
  on public.profiles for select
  to authenticated
  using (auth.uid() = id);

drop policy if exists "Users can read own journals" on public.journals;
create policy "Users can read own journals"
  on public.journals for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can read own safety reports" on public.safety_reports;
create policy "Users can read own safety reports"
  on public.safety_reports for select
  to authenticated
  using (auth.uid() = user_id);
