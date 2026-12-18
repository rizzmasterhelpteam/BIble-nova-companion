-- Bible Nova Voice — Security Hardening Migration
-- Adds atomic database rate limiting, cross-account Play purchase-token ownership locking,
-- and complete server-side account data cleanup before Auth deletion.

create schema if not exists private;

-- 1. Persistent atomic rate-limit buckets for serverless Vercel instances
create table if not exists private.rate_limit_buckets (
  key text primary key,
  window_started_at timestamptz not null,
  count integer not null check (count >= 0),
  expires_at timestamptz not null
);

create index if not exists idx_rate_limit_buckets_expires_at
  on private.rate_limit_buckets (expires_at);

revoke all privileges on table private.rate_limit_buckets from public, anon, authenticated;
grant select, insert, update, delete on table private.rate_limit_buckets to service_role;

drop function if exists public.check_rate_limits(jsonb);
create or replace function public.check_rate_limits(p_buckets jsonb)
returns table(allowed boolean, retry_after_seconds integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_item jsonb;
  v_key text;
  v_limit integer;
  v_window integer;
  v_bucket private.rate_limit_buckets%rowtype;
  v_all_allowed boolean := true;
  v_max_retry integer := 0;
begin
  if jsonb_typeof(p_buckets) <> 'array' or jsonb_array_length(p_buckets) = 0 then
    raise exception 'p_buckets must be a non-empty JSON array';
  end if;

  -- Opportunistic bounded cleanup of stale buckets
  delete from private.rate_limit_buckets
  where key in (
    select key from private.rate_limit_buckets
    where expires_at <= v_now
    limit 100
  );

  for v_item in select * from jsonb_array_elements(p_buckets)
  loop
    v_key := nullif(trim(v_item ->> 'key'), '');
    v_limit := (v_item ->> 'limit')::integer;
    v_window := (v_item ->> 'window_seconds')::integer;

    if v_key is null or v_limit is null or v_limit < 1 or v_window is null or v_window < 1 then
      raise exception 'Invalid rate-limit bucket definition';
    end if;

    insert into private.rate_limit_buckets (key, window_started_at, count, expires_at)
    values (v_key, v_now, 1, v_now + make_interval(secs => v_window))
    on conflict (key) do update
    set window_started_at = case
          when private.rate_limit_buckets.expires_at <= v_now then v_now
          else private.rate_limit_buckets.window_started_at
        end,
        count = case
          when private.rate_limit_buckets.expires_at <= v_now then 1
          else private.rate_limit_buckets.count + 1
        end,
        expires_at = case
          when private.rate_limit_buckets.expires_at <= v_now
            then v_now + make_interval(secs => v_window)
          else private.rate_limit_buckets.expires_at
        end
    returning * into v_bucket;

    if v_bucket.count > v_limit then
      v_all_allowed := false;
      v_max_retry := greatest(
        v_max_retry,
        greatest(1, ceil(extract(epoch from (v_bucket.expires_at - v_now)))::integer)
      );
    end if;
  end loop;

  return query select v_all_allowed, case when v_all_allowed then 0 else v_max_retry end;
end;
$$;

revoke all privileges on function public.check_rate_limits(jsonb) from public, anon, authenticated;
grant execute on function public.check_rate_limits(jsonb) to service_role;

-- 2. Purchase-token & order-id ownership lock so one Google Play subscription cannot unlock multiple accounts
create table if not exists private.purchase_token_claims (
  purchase_token_hash text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  product_id text not null,
  order_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_purchase_token_claims_user_id
  on private.purchase_token_claims (user_id);

create index if not exists idx_purchase_token_claims_order_id
  on private.purchase_token_claims (order_id)
  where order_id is not null;

revoke all privileges on table private.purchase_token_claims from public, anon, authenticated;
grant select, insert, update, delete on table private.purchase_token_claims to service_role;

create or replace function public.claim_purchase_token_owner(
  p_user_id uuid,
  p_purchase_token_hash text,
  p_product_id text,
  p_order_id text default ''
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing_user uuid;
  v_order_id text := nullif(trim(p_order_id), '');
begin
  if p_user_id is null
    or coalesce(length(trim(p_purchase_token_hash)), 0) < 32
    or coalesce(length(trim(p_product_id)), 0) = 0 then
    raise exception 'Invalid purchase token claim arguments';
  end if;

  perform pg_advisory_xact_lock(pg_catalog.hashtextextended(p_purchase_token_hash, 0));
  if v_order_id is not null then
    perform pg_advisory_xact_lock(pg_catalog.hashtextextended(v_order_id, 1));
  end if;

  select c.user_id into v_existing_user
  from private.purchase_token_claims as c
  where c.purchase_token_hash = p_purchase_token_hash
     or (v_order_id is not null and c.order_id = v_order_id)
  limit 1;

  if v_existing_user is not null and v_existing_user <> p_user_id then
    return false;
  end if;

  insert into private.purchase_token_claims (
    purchase_token_hash,
    user_id,
    product_id,
    order_id,
    created_at,
    updated_at
  ) values (
    p_purchase_token_hash,
    p_user_id,
    trim(p_product_id),
    v_order_id,
    now(),
    now()
  )
  on conflict (purchase_token_hash) do update
  set product_id = excluded.product_id,
      order_id = coalesce(excluded.order_id, private.purchase_token_claims.order_id),
      updated_at = now()
  where private.purchase_token_claims.user_id = excluded.user_id;

  return true;
end;
$$;

revoke all privileges on function public.claim_purchase_token_owner(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.claim_purchase_token_owner(uuid, text, text, text) to service_role;

-- 3. Complete account deletion cleanup across public and private tables
create or replace function public.delete_account_data(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_user_id is null then
    raise exception 'A user id is required';
  end if;

  delete from public.journals where user_id = p_user_id;
  delete from public.safety_reports where user_id = p_user_id;
  delete from public.profiles where id = p_user_id;
  delete from private.purchase_token_claims where user_id = p_user_id;
  delete from private.rate_limit_buckets
    where key like '%:user:' || p_user_id::text;
end;
$$;

revoke all privileges on function public.delete_account_data(uuid) from public, anon, authenticated;
grant execute on function public.delete_account_data(uuid) to service_role;
