-- SMARTMENU QR — Multi-Restaurant PostgreSQL Schema, Credential Security & RLS (Supabase)
-- Non-destructive & idempotent: safe to run on your SmartMenu-QR Supabase project
-- without overwriting or deleting existing data.

create extension if not exists "pgcrypto";

-- 1. RESTAURANTS TABLE
create table if not exists public.restaurants (
  id text primary key,
  slug text unique not null,
  name text not null,
  city text not null,
  country_fr text not null default 'RDC',
  country_en text not null default 'DRC',
  address_fr text not null,
  address_en text not null,
  hours_fr text not null default 'Lun – Dim : 11h00 – 23h00',
  hours_en text not null default 'Mon – Sun: 11:00 AM – 11:00 PM',
  phone text not null default '',
  tagline_fr text not null default '',
  tagline_en text not null default '',
  description_fr text not null default '',
  description_en text not null default '',
  demo_disclaimer_fr text not null default '',
  demo_disclaimer_en text not null default '',
  hero_image text not null default '',
  logo_url text default '',
  primary_color text not null default '#DC2626',
  secondary_color text not null default '#F97316',
  is_active boolean not null default true,
  is_demo boolean not null default false,
  owner_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. PROFILES TABLE (RBAC: super_admin | restaurateur | serveur)
create table if not exists public.profiles (
  id uuid primary key default gen_random_uuid(),
  username text,
  full_name text not null,
  email text not null default '',
  role text not null check (role in ('super_admin', 'restaurateur', 'serveur')),
  restaurant_id text references public.restaurants(id) on delete set null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Upgrade existing profiles/restaurants tables non-destructively so accounts can use simple usernames
-- without requiring a separate auth.users signup or valid email address.
alter table public.profiles drop constraint if exists profiles_id_fkey;
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles
  add constraint profiles_role_check
  check (role in ('super_admin', 'restaurateur', 'serveur'));
alter table public.profiles alter column id set default gen_random_uuid();
alter table public.profiles add column if not exists username text;
alter table public.profiles alter column email set default '';
alter table public.profiles add column if not exists updated_at timestamptz not null default now();

alter table public.restaurants drop constraint if exists restaurants_owner_id_fkey;
update public.restaurants r
set owner_id = null
where owner_id is not null
  and not exists (select 1 from public.profiles p where p.id = r.owner_id);
alter table public.restaurants
  add constraint restaurants_owner_id_fkey
  foreign key (owner_id) references public.profiles(id) on delete set null;

-- 3. CATEGORIES TABLE (Global or restaurant-specific)
create table if not exists public.categories (
  id text primary key,
  restaurant_id text references public.restaurants(id) on delete cascade,
  name_fr text not null,
  name_en text not null,
  description_fr text not null default '',
  description_en text not null default '',
  sort_order int not null default 10,
  created_at timestamptz not null default now()
);

-- 4. MENU ITEMS TABLE (Strictly scoped per restaurant_id)
create table if not exists public.menu_items (
  id text primary key,
  restaurant_id text not null references public.restaurants(id) on delete cascade,
  category_id text not null references public.categories(id) on delete restrict,
  name_fr text not null,
  name_en text not null,
  description_fr text not null,
  description_en text not null,
  ingredients_fr text not null default '',
  ingredients_en text not null default '',
  price_fc numeric(12, 0) not null check (price_fc >= 0),
  image_url text not null default '',
  is_available boolean not null default true,
  is_popular boolean not null default false,
  is_specialty boolean not null default false,
  spice_level smallint not null default 0 check (spice_level between 0 and 3),
  prep_minutes smallint not null default 12,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 5. PRIVATE CREDENTIALS, SESSIONS & LOGIN RATE-LIMIT TABLES (zero direct client API access)
create table if not exists public.app_credentials (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  password_hash text not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.app_sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash text unique not null,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  expires_at timestamptz not null default (now() + interval '12 hours'),
  created_at timestamptz not null default now()
);

create table if not exists public.app_refresh_tokens (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null,
  token_hash text unique not null,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  expires_at timestamptz not null default (now() + interval '7 days'),
  used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.auth_attempts (
  attempt_key text primary key,
  fail_count int not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);

-- Ensure nullable/default compatibility if tables already existed from an earlier version
alter table public.restaurants alter column hero_image set default '';
alter table public.menu_items alter column image_url set default '';

-- PERFORMANCE & UNIQUENESS INDEXES
create index if not exists idx_menu_items_restaurant_id on public.menu_items(restaurant_id);
create index if not exists idx_menu_items_category_id on public.menu_items(category_id);
create index if not exists idx_categories_restaurant_id on public.categories(restaurant_id);
create index if not exists idx_profiles_restaurant_id on public.profiles(restaurant_id);
create index if not exists idx_profiles_email_lower on public.profiles(lower(email));
create unique index if not exists idx_profiles_username_lower
  on public.profiles (lower(trim(username)))
  where username is not null and trim(username) <> '';
create index if not exists idx_app_sessions_profile_id on public.app_sessions(profile_id);
create index if not exists idx_app_sessions_expires_at on public.app_sessions(expires_at);
create index if not exists idx_app_refresh_tokens_family_id on public.app_refresh_tokens(family_id);
create index if not exists idx_app_refresh_tokens_profile_id on public.app_refresh_tokens(profile_id);
create index if not exists idx_app_refresh_tokens_expires_at on public.app_refresh_tokens(expires_at);

create or replace function public.is_safe_media_url(p_url text)
returns boolean
language sql
immutable
as $$
  select
    coalesce(trim(p_url), '') = ''
    or (
      length(p_url) <= 350000
      and (
        p_url ~ '^/[a-zA-Z0-9._~!$&''()*+,;=:@/?%-]+$'
        or p_url ~* '^https://[^\s]+$'
        or p_url ~* '^http://(localhost|127\.0\.0\.1)(:\d+)?(/[^\s]*)?$'
        or p_url ~* '^data:image/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$'
      )
    );
$$;

-- AUTOMATIC UPDATED_AT TRIGGER
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_restaurants_updated_at on public.restaurants;
create trigger trg_restaurants_updated_at
  before update on public.restaurants
  for each row execute function public.set_updated_at();

drop trigger if exists trg_menu_items_updated_at on public.menu_items;
create trigger trg_menu_items_updated_at
  before update on public.menu_items
  for each row execute function public.set_updated_at();

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- HELPER SECURITY FUNCTIONS
create or replace function public.resolve_actor_profile_id(p_session_token text default null)
returns uuid
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid;
  v_token text;
  v_token_hash text;
begin
  v_uid := auth.uid();
  if v_uid is not null then
    return v_uid;
  end if;

  v_token := nullif(trim(coalesce(p_session_token, '')), '');
  if v_token is null then
    return null;
  end if;

  v_token_hash := encode(digest(v_token, 'sha256'), 'hex');
  select s.profile_id
    into v_uid
  from public.app_sessions s
  join public.profiles p on p.id = s.profile_id
  where s.token_hash = v_token_hash
    and s.expires_at > now()
    and p.is_active = true
  limit 1;

  return v_uid;
end;
$$;

create or replace function public.is_super_admin_actor(p_session_token text default null)
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select exists (
    select 1 from public.profiles
    where id = public.resolve_actor_profile_id(p_session_token)
      and lower(trim(role)) = 'super_admin'
      and is_active = true
  );
$$;

create or replace function public.owns_restaurant_actor(
  target_restaurant_id text,
  p_session_token text default null
)
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select exists (
    select 1 from public.profiles
    where id = public.resolve_actor_profile_id(p_session_token)
      and lower(trim(role)) = 'restaurateur'
      and restaurant_id = target_restaurant_id
      and is_active = true
  );
$$;

create or replace function public.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select public.is_super_admin_actor(null);
$$;

create or replace function public.owns_restaurant(target_restaurant_id text)
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select public.owns_restaurant_actor(target_restaurant_id, null);
$$;

-- Dedicated order-messaging access check (allows both active restaurateur & active serveur
-- for their single assigned restaurant, while keeping owns_restaurant strictly restaurateur-only
-- so serveur accounts NEVER gain catalog/category/dish write privileges).
create or replace function public.can_access_restaurant_orders_actor(
  target_restaurant_id text,
  p_session_token text default null
)
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select exists (
    select 1 from public.profiles
    where id = public.resolve_actor_profile_id(p_session_token)
      and lower(trim(role)) in ('restaurateur', 'serveur')
      and restaurant_id = target_restaurant_id
      and is_active = true
  );
$$;

create or replace function public.can_access_restaurant_orders(target_restaurant_id text)
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select public.can_access_restaurant_orders_actor(target_restaurant_id, null);
$$;

create or replace function public.serialize_profile(p public.profiles)
returns jsonb
language sql
immutable
as $$
  select jsonb_build_object(
    'id', p.id,
    'username', coalesce(nullif(trim(p.username), ''), nullif(trim(p.email), ''), ''),
    'full_name', p.full_name,
    'email', coalesce(p.email, ''),
    'role', p.role,
    'restaurant_id', p.restaurant_id,
    'is_active', p.is_active
  );
$$;

-- AUTO-BOOTSTRAP SUPER ADMIN PROFILE FOR DESIGNATED OWNER EMAILS IF SIGNED UP VIA SUPABASE AUTH
create or replace function public.handle_designated_super_admin()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if lower(coalesce(new.email, '')) in ('fandé@gmail.com', 'fande@gmail.com', 'eliseebyad32@gmail.com') then
    insert into public.profiles (id, full_name, email, role, restaurant_id, is_active)
    values (
      new.id,
      coalesce(new.raw_user_meta_data->>'full_name', 'Super Admin SMARTMENU QR'),
      new.email,
      'super_admin',
      null,
      true
    )
    on conflict (id) do update
      set role = 'super_admin',
          restaurant_id = null,
          is_active = true,
          email = coalesce(nullif(trim(public.profiles.email), ''), excluded.email);
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_super_admin on auth.users;
create trigger on_auth_user_created_super_admin
  after insert on auth.users
  for each row execute function public.handle_designated_super_admin();

-- AUTHENTICATION & FIRST-RUN SETUP RPCS
create or replace function public.get_auth_bootstrap_status()
returns jsonb
language sql
stable
security definer
set search_path = public, extensions
as $$
  select jsonb_build_object(
    'has_super_admin',
    exists (
      select 1 from public.profiles
      where lower(trim(role)) = 'super_admin'
        and is_active = true
    )
  );
$$;

drop function if exists public.setup_initial_super_admin(text, text, text);
create or replace function public.setup_initial_super_admin(
  p_username text,
  p_full_name text,
  p_password text,
  p_email text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_username text;
  v_full_name text;
  v_email text;
  v_profile public.profiles;
  v_token text;
  v_refresh_token text;
  v_refresh_expires timestamptz;
begin
  -- Serialize first-run setup so only the very first request can claim Super Admin
  perform pg_advisory_xact_lock(948271);

  if exists (
    select 1 from public.profiles
    where lower(trim(role)) = 'super_admin'
      and is_active = true
  ) then
    raise exception 'Un compte Super Admin principal existe déjà.';
  end if;

  v_username := lower(trim(coalesce(p_username, '')));
  v_full_name := trim(coalesce(p_full_name, ''));
  v_email := lower(trim(coalesce(p_email, '')));
  if length(v_username) < 2 or length(v_username) > 50 then
    raise exception 'Identifiant invalide (2 à 50 caractères).';
  end if;
  if length(coalesce(p_password, '')) < 4 then
    raise exception 'Le mot de passe doit contenir au moins 4 caractères.';
  end if;
  if v_email <> '' and position('@' in v_email) = 0 then
    raise exception 'Adresse e-mail invalide.';
  end if;
  if v_full_name = '' then
    v_full_name := v_username;
  end if;

  if exists (
    select 1 from public.profiles
    where lower(trim(username)) = v_username
       or (v_email <> '' and lower(trim(email)) = v_email)
  ) then
    raise exception 'Cet identifiant ou cette adresse e-mail est déjà utilisé.';
  end if;

  insert into public.profiles (id, username, full_name, email, role, restaurant_id, is_active)
  values (gen_random_uuid(), v_username, v_full_name, v_email, 'super_admin', null, true)
  returning * into v_profile;

  insert into public.app_credentials (profile_id, password_hash)
  values (v_profile.id, crypt(p_password, gen_salt('bf', 10)));

  v_token := encode(gen_random_bytes(32), 'hex');
  insert into public.app_sessions (token_hash, profile_id, expires_at)
  values (encode(digest(v_token, 'sha256'), 'hex'), v_profile.id, now() + interval '12 hours');

  v_refresh_token := encode(gen_random_bytes(32), 'hex');
  v_refresh_expires := now() + interval '7 days';
  insert into public.app_refresh_tokens (family_id, token_hash, profile_id, expires_at)
  values (
    gen_random_uuid(),
    encode(digest(v_refresh_token, 'sha256'), 'hex'),
    v_profile.id,
    v_refresh_expires
  );

  return jsonb_build_object(
    'ok', true,
    'token', v_token,
    'refresh_token', v_refresh_token,
    'refresh_expires_at', v_refresh_expires,
    'user', public.serialize_profile(v_profile)
  );
end;
$$;

create or replace function public.login_with_identifier(
  p_identifier text,
  p_password text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_key text;
  v_attempt public.auth_attempts;
  v_next_fail int;
  v_locked_until timestamptz;
  v_profile public.profiles;
  v_hash text;
  v_token text;
  v_refresh_token text;
  v_refresh_expires timestamptz;
begin
  v_key := lower(trim(coalesce(p_identifier, '')));
  if v_key = '' or coalesce(p_password, '') = '' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_credentials');
  end if;

  select * into v_attempt from public.auth_attempts where attempt_key = v_key;
  if found and v_attempt.locked_until is not null and v_attempt.locked_until > now() then
    return jsonb_build_object(
      'ok', false,
      'reason', 'locked',
      'retry_after_seconds', greatest(1, ceil(extract(epoch from (v_attempt.locked_until - now())))::int)
    );
  end if;

  select p.*
    into v_profile
  from public.profiles p
  where (
    (p.username is not null and lower(trim(p.username)) = v_key)
    or (p.email <> '' and lower(trim(p.email)) = v_key)
  )
  order by p.is_active desc, p.created_at asc
  limit 1;

  if v_profile.id is not null and not v_profile.is_active then
    return jsonb_build_object('ok', false, 'reason', 'inactive');
  end if;

  if v_profile.id is not null then
    select c.password_hash
      into v_hash
    from public.app_credentials c
    where c.profile_id = v_profile.id;
  end if;

  -- Supabase Auth email accounts without a custom app_credentials hash (or not yet in profiles):
  -- delegate verification directly to supabase.auth.signInWithPassword without penalizing auth_attempts.
  if position('@' in v_key) > 0 and (v_profile.id is null or v_hash is null) then
    return jsonb_build_object('ok', false, 'reason', 'use_supabase_auth');
  end if;

  if v_profile.id is null or v_hash is null or crypt(p_password, v_hash) <> v_hash then
    v_next_fail := case
      when v_attempt.locked_until is not null and v_attempt.locked_until <= now() then 1
      else coalesce(v_attempt.fail_count, 0) + 1
    end;
    v_locked_until := case when v_next_fail >= 5 then now() + interval '5 minutes' else null end;

    insert into public.auth_attempts (attempt_key, fail_count, locked_until, updated_at)
    values (v_key, v_next_fail, v_locked_until, now())
    on conflict (attempt_key) do update
      set fail_count = excluded.fail_count,
          locked_until = excluded.locked_until,
          updated_at = now();

    if v_locked_until is not null then
      return jsonb_build_object(
        'ok', false,
        'reason', 'locked',
        'retry_after_seconds', 300
      );
    end if;

    return jsonb_build_object('ok', false, 'reason', 'invalid_credentials');
  end if;

  delete from public.auth_attempts where attempt_key = v_key;
  delete from public.app_sessions where expires_at <= now();
  delete from public.app_refresh_tokens where expires_at <= now();

  v_token := encode(gen_random_bytes(32), 'hex');
  insert into public.app_sessions (token_hash, profile_id, expires_at)
  values (encode(digest(v_token, 'sha256'), 'hex'), v_profile.id, now() + interval '12 hours');

  v_refresh_token := encode(gen_random_bytes(32), 'hex');
  v_refresh_expires := now() + interval '7 days';
  insert into public.app_refresh_tokens (family_id, token_hash, profile_id, expires_at)
  values (
    gen_random_uuid(),
    encode(digest(v_refresh_token, 'sha256'), 'hex'),
    v_profile.id,
    v_refresh_expires
  );

  return jsonb_build_object(
    'ok', true,
    'token', v_token,
    'refresh_token', v_refresh_token,
    'refresh_expires_at', v_refresh_expires,
    'user', public.serialize_profile(v_profile)
  );
end;
$$;

create or replace function public.refresh_app_session(p_refresh_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_clean_token text;
  v_hash text;
  v_rt public.app_refresh_tokens;
  v_profile public.profiles;
  v_new_access text;
  v_new_refresh text;
  v_refresh_expires timestamptz;
begin
  v_clean_token := nullif(trim(coalesce(p_refresh_token, '')), '');
  if v_clean_token is null then
    return jsonb_build_object('ok', false, 'reason', 'invalid_refresh_token');
  end if;

  v_hash := encode(digest(v_clean_token, 'sha256'), 'hex');

  select *
    into v_rt
  from public.app_refresh_tokens
  where token_hash = v_hash
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'invalid_refresh_token');
  end if;

  -- Reuse detection: if an already rotated token is replayed, revoke the entire token family
  if v_rt.used_at is not null or v_rt.revoked_at is not null then
    update public.app_refresh_tokens
    set revoked_at = now()
    where family_id = v_rt.family_id
      and revoked_at is null;
    return jsonb_build_object('ok', false, 'reason', 'revoked');
  end if;

  if v_rt.expires_at <= now() then
    return jsonb_build_object('ok', false, 'reason', 'expired');
  end if;

  select *
    into v_profile
  from public.profiles
  where id = v_rt.profile_id
    and is_active = true;

  if not found then
    update public.app_refresh_tokens
    set revoked_at = now()
    where family_id = v_rt.family_id
      and revoked_at is null;
    return jsonb_build_object('ok', false, 'reason', 'inactive');
  end if;

  update public.app_refresh_tokens
  set used_at = now()
  where id = v_rt.id;

  delete from public.app_sessions where expires_at <= now();
  delete from public.app_refresh_tokens where expires_at <= now();

  v_new_access := encode(gen_random_bytes(32), 'hex');
  insert into public.app_sessions (token_hash, profile_id, expires_at)
  values (encode(digest(v_new_access, 'sha256'), 'hex'), v_profile.id, now() + interval '12 hours');

  v_new_refresh := encode(gen_random_bytes(32), 'hex');
  v_refresh_expires := now() + interval '7 days';
  insert into public.app_refresh_tokens (family_id, token_hash, profile_id, expires_at)
  values (
    v_rt.family_id,
    encode(digest(v_new_refresh, 'sha256'), 'hex'),
    v_profile.id,
    v_refresh_expires
  );

  return jsonb_build_object(
    'ok', true,
    'token', v_new_access,
    'refresh_token', v_new_refresh,
    'refresh_expires_at', v_refresh_expires,
    'user', public.serialize_profile(v_profile)
  );
end;
$$;

create or replace function public.get_session_user(p_session_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_actor_id uuid;
  v_profile public.profiles;
begin
  v_actor_id := public.resolve_actor_profile_id(p_session_token);
  if v_actor_id is null then
    return null;
  end if;
  select * into v_profile from public.profiles where id = v_actor_id and is_active = true;
  if not found then
    return null;
  end if;
  return public.serialize_profile(v_profile);
end;
$$;

drop function if exists public.logout_session(text);
create or replace function public.logout_session(
  p_session_token text,
  p_refresh_token text default null
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_token text;
  v_refresh text;
  v_family uuid;
begin
  v_token := nullif(trim(coalesce(p_session_token, '')), '');
  if v_token is not null then
    delete from public.app_sessions where token_hash = encode(digest(v_token, 'sha256'), 'hex');
  end if;

  v_refresh := nullif(trim(coalesce(p_refresh_token, '')), '');
  if v_refresh is not null then
    select family_id into v_family
    from public.app_refresh_tokens
    where token_hash = encode(digest(v_refresh, 'sha256'), 'hex')
    limit 1;

    if v_family is not null then
      update public.app_refresh_tokens
      set revoked_at = now()
      where family_id = v_family
        and revoked_at is null;
    end if;
  end if;
end;
$$;

drop function if exists public.update_own_credentials(text, text, text, text);
create or replace function public.update_own_credentials(
  p_username text,
  p_new_password text default null,
  p_full_name text default null,
  p_email text default null,
  p_session_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_actor_id uuid;
  v_existing public.profiles;
  v_username text;
  v_email text;
  v_profile public.profiles;
begin
  v_actor_id := public.resolve_actor_profile_id(p_session_token);
  if v_actor_id is null then
    raise exception 'Authentification requise.';
  end if;

  select * into v_existing from public.profiles where id = v_actor_id and is_active = true;
  if not found then
    raise exception 'Compte introuvable ou suspendu.';
  end if;

  if p_new_password is not null and p_new_password <> '' and length(p_new_password) < 4 then
    raise exception 'Le mot de passe doit contenir au moins 4 caractères.';
  end if;

  if lower(trim(v_existing.role)) <> 'super_admin' then
    raise exception 'Utilisez le formulaire dédié pour modifier uniquement votre mot de passe.';
  end if;

  v_username := lower(trim(coalesce(p_username, '')));
  if length(v_username) < 2 or length(v_username) > 50 then
    raise exception 'Identifiant invalide (2 à 50 caractères).';
  end if;

  if exists (
    select 1 from public.profiles
    where lower(trim(username)) = v_username
      and id <> v_actor_id
  ) then
    raise exception 'Cet identifiant est déjà utilisé par un autre compte.';
  end if;

  if p_email is not null then
    v_email := lower(trim(p_email));
    if v_email <> '' and position('@' in v_email) = 0 then
      raise exception 'Adresse e-mail invalide.';
    end if;
    if v_email <> '' and exists (
      select 1 from public.profiles
      where lower(trim(email)) = v_email
        and id <> v_actor_id
    ) then
      raise exception 'Cette adresse e-mail est déjà utilisée par un autre compte.';
    end if;
  else
    v_email := v_existing.email;
  end if;

  update public.profiles
  set username = v_username,
      email = coalesce(v_email, email),
      full_name = coalesce(nullif(trim(coalesce(p_full_name, '')), ''), full_name),
      updated_at = now()
  where id = v_actor_id
  returning * into v_profile;

  if p_new_password is not null and p_new_password <> '' then
    insert into public.app_credentials (profile_id, password_hash, updated_at)
    values (v_actor_id, crypt(p_new_password, gen_salt('bf', 10)), now())
    on conflict (profile_id) do update
      set password_hash = excluded.password_hash,
          updated_at = now();
  end if;

  return public.serialize_profile(v_profile);
end;
$$;

create or replace function public.change_own_password(
  p_current_password text,
  p_new_password text,
  p_session_token text default null
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_actor_id uuid;
  v_existing_hash text;
begin
  v_actor_id := public.resolve_actor_profile_id(p_session_token);
  if v_actor_id is null then
    raise exception 'Authentification requise.';
  end if;

  if length(coalesce(p_new_password, '')) < 4 then
    raise exception 'Le mot de passe doit contenir au moins 4 caractères.';
  end if;

  select password_hash into v_existing_hash
  from public.app_credentials
  where profile_id = v_actor_id;

  if found and v_existing_hash is not null then
    if coalesce(p_current_password, '') = '' or crypt(p_current_password, v_existing_hash) <> v_existing_hash then
      raise exception 'Mot de passe actuel incorrect.';
    end if;
  elsif auth.uid() is null then
    raise exception 'Session invalide pour modifier ce mot de passe.';
  end if;

  insert into public.app_credentials (profile_id, password_hash, updated_at)
  values (v_actor_id, crypt(p_new_password, gen_salt('bf', 10)), now())
  on conflict (profile_id) do update
    set password_hash = excluded.password_hash,
        updated_at = now();
end;
$$;

create or replace function public.sync_own_app_credential(p_new_password text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid;
begin
  v_uid := auth.uid();
  if v_uid is null then
    raise exception 'Authentification Supabase requise.';
  end if;

  if length(coalesce(p_new_password, '')) < 6 then
    raise exception 'Le mot de passe doit contenir au moins 6 caractères.';
  end if;

  if not exists (select 1 from public.profiles where id = v_uid and is_active = true) then
    raise exception 'Profil actif introuvable.';
  end if;

  insert into public.app_credentials (profile_id, password_hash, updated_at)
  values (v_uid, crypt(p_new_password, gen_salt('bf', 10)), now())
  on conflict (profile_id) do update
    set password_hash = excluded.password_hash,
        updated_at = now();

  delete from public.auth_attempts
  where attempt_key in (
    select lower(trim(email)) from public.profiles where id = v_uid and email <> ''
    union all
    select lower(trim(username)) from public.profiles where id = v_uid and coalesce(username, '') <> ''
  );
end;
$$;

create or replace function public.service_sync_app_credential(
  p_profile_id uuid,
  p_password text,
  p_revoke_sessions boolean default false
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if p_profile_id is null then
    raise exception 'profile_id requis.';
  end if;
  if length(coalesce(p_password, '')) < 6 then
    raise exception 'Le mot de passe doit contenir au moins 6 caractères.';
  end if;
  if not exists (select 1 from public.profiles where id = p_profile_id) then
    raise exception 'Profil introuvable.';
  end if;

  insert into public.app_credentials (profile_id, password_hash, updated_at)
  values (p_profile_id, crypt(p_password, gen_salt('bf', 10)), now())
  on conflict (profile_id) do update
    set password_hash = excluded.password_hash,
        updated_at = now();

  delete from public.auth_attempts
  where attempt_key in (
    select lower(trim(email)) from public.profiles where id = p_profile_id and email <> ''
    union all
    select lower(trim(username)) from public.profiles where id = p_profile_id and coalesce(username, '') <> ''
  );

  if p_revoke_sessions then
    delete from public.app_sessions where profile_id = p_profile_id;
    update public.app_refresh_tokens
    set revoked_at = now()
    where profile_id = p_profile_id
      and revoked_at is null;
  end if;
end;
$$;

create or replace function public.service_find_auth_user_id_by_email(p_email text)
returns uuid
language sql
stable
security definer
set search_path = public, auth
as $$
  select id
  from auth.users
  where lower(trim(email)) = lower(trim(coalesce(p_email, '')))
  limit 1;
$$;

create or replace function public.service_confirm_auth_user_email(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  update auth.users
  set email_confirmed_at = coalesce(email_confirmed_at, now())
  where id = p_user_id;
end;
$$;

create or replace function public.service_list_auth_users_by_emails(p_emails text[])
returns table (
  id uuid,
  email text,
  email_confirmed_at timestamptz
)
language sql
stable
security definer
set search_path = public, auth
as $$
  select u.id, u.email, u.email_confirmed_at
  from auth.users u
  where lower(trim(u.email)) = any(
    select lower(trim(x)) from unnest(coalesce(p_emails, array[]::text[])) as x
  );
$$;

create or replace function public.service_reconcile_profile_id(
  p_old_profile_id uuid,
  p_auth_user_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public, auth, extensions
as $$
declare
  v_old public.profiles;
  v_cred public.app_credentials;
  v_has_cred boolean := false;
  v_auth_email text;
  v_temp_username text;
begin
  if p_old_profile_id is null or p_auth_user_id is null or p_old_profile_id = p_auth_user_id then
    return false;
  end if;

  select * into v_old from public.profiles where id = p_old_profile_id for update;
  if not found then
    return false;
  end if;

  select email into v_auth_email from auth.users where id = p_auth_user_id;
  if not found then
    return false;
  end if;

  if exists (select 1 from public.profiles where id = p_auth_user_id) then
    update public.profiles
    set username = coalesce(nullif(trim(username), ''), v_old.username),
        full_name = coalesce(nullif(trim(full_name), ''), v_old.full_name),
        email = coalesce(nullif(trim(email), ''), nullif(trim(v_old.email), ''), coalesce(v_auth_email, '')),
        restaurant_id = coalesce(restaurant_id, v_old.restaurant_id),
        is_active = is_active and v_old.is_active,
        updated_at = now()
    where id = p_auth_user_id;

    update public.restaurants
    set owner_id = p_auth_user_id
    where owner_id = p_old_profile_id;

    insert into public.app_credentials (profile_id, password_hash, updated_at)
    select p_auth_user_id, c.password_hash, c.updated_at
    from public.app_credentials c
    where c.profile_id = p_old_profile_id
    on conflict (profile_id) do nothing;

    delete from public.profiles where id = p_old_profile_id;
    return true;
  end if;

  select * into v_cred from public.app_credentials where profile_id = p_old_profile_id;
  v_has_cred := found;

  v_temp_username := v_old.username;
  if v_temp_username is not null and trim(v_temp_username) <> '' then
    update public.profiles
    set username = '__migrating_' || p_old_profile_id::text
    where id = p_old_profile_id;
  end if;

  insert into public.profiles (
    id, username, full_name, email, role, restaurant_id, is_active, created_at, updated_at
  )
  values (
    p_auth_user_id,
    v_temp_username,
    v_old.full_name,
    coalesce(nullif(trim(v_old.email), ''), coalesce(v_auth_email, '')),
    v_old.role,
    v_old.restaurant_id,
    v_old.is_active,
    v_old.created_at,
    now()
  );

  update public.restaurants
  set owner_id = p_auth_user_id
  where owner_id = p_old_profile_id;

  if v_has_cred then
    insert into public.app_credentials (profile_id, password_hash, updated_at)
    values (p_auth_user_id, v_cred.password_hash, v_cred.updated_at)
    on conflict (profile_id) do update
      set password_hash = excluded.password_hash,
          updated_at = excluded.updated_at;
  end if;

  update public.app_sessions
  set profile_id = p_auth_user_id
  where profile_id = p_old_profile_id;

  update public.app_refresh_tokens
  set profile_id = p_auth_user_id
  where profile_id = p_old_profile_id;

  delete from public.profiles where id = p_old_profile_id;
  return true;
end;
$$;

-- ADMIN ACCOUNT & RESTAURANT MANAGEMENT RPCS
create or replace function public.admin_list_profiles(p_session_token text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
begin
  if not public.is_super_admin_actor(p_session_token) then
    raise exception 'Permission denied: super_admin only';
  end if;

  return coalesce(
    (
      select jsonb_agg(public.serialize_profile(p) order by p.created_at asc)
      from public.profiles p
    ),
    '[]'::jsonb
  );
end;
$$;

create or replace function public.admin_create_restaurateur(
  p_username text,
  p_full_name text,
  p_password text,
  p_restaurant_id text,
  p_email text default '',
  p_session_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_username text;
  v_full_name text;
  v_profile public.profiles;
begin
  if not public.is_super_admin_actor(p_session_token) then
    raise exception 'Permission denied: super_admin only';
  end if;

  v_username := lower(trim(coalesce(p_username, '')));
  v_full_name := trim(coalesce(p_full_name, ''));
  if length(v_username) < 2 or length(v_username) > 50 then
    raise exception 'Identifiant invalide (2 à 50 caractères).';
  end if;
  if length(coalesce(p_password, '')) < 4 then
    raise exception 'Le mot de passe doit contenir au moins 4 caractères.';
  end if;
  if v_full_name = '' then
    v_full_name := v_username;
  end if;

  if not exists (select 1 from public.restaurants where id = p_restaurant_id) then
    raise exception 'Restaurant assigné introuvable.';
  end if;

  if exists (
    select 1 from public.profiles
    where lower(trim(username)) = v_username
       or (coalesce(trim(p_email), '') <> '' and lower(trim(email)) = lower(trim(p_email)))
  ) then
    raise exception 'Cet identifiant est déjà utilisé.';
  end if;

  insert into public.profiles (id, username, full_name, email, role, restaurant_id, is_active)
  values (
    gen_random_uuid(),
    v_username,
    v_full_name,
    trim(coalesce(p_email, '')),
    'restaurateur',
    p_restaurant_id,
    true
  )
  returning * into v_profile;

  insert into public.app_credentials (profile_id, password_hash)
  values (v_profile.id, crypt(p_password, gen_salt('bf', 10)));

  update public.restaurants
  set owner_id = v_profile.id
  where id = p_restaurant_id
    and owner_id is null;

  return public.serialize_profile(v_profile);
end;
$$;

create or replace function public.admin_reset_user_password(
  p_user_id uuid,
  p_new_password text,
  p_session_token text default null
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if not public.is_super_admin_actor(p_session_token) then
    raise exception 'Permission denied: super_admin only';
  end if;
  if length(coalesce(p_new_password, '')) < 4 then
    raise exception 'Le mot de passe doit contenir au moins 4 caractères.';
  end if;
  if not exists (select 1 from public.profiles where id = p_user_id) then
    raise exception 'Compte introuvable.';
  end if;

  insert into public.app_credentials (profile_id, password_hash, updated_at)
  values (p_user_id, crypt(p_new_password, gen_salt('bf', 10)), now())
  on conflict (profile_id) do update
    set password_hash = excluded.password_hash,
        updated_at = now();

  delete from public.app_sessions where profile_id = p_user_id;
  update public.app_refresh_tokens
  set revoked_at = now()
  where profile_id = p_user_id
    and revoked_at is null;
end;
$$;

create or replace function public.admin_toggle_user_active(
  p_user_id uuid,
  p_is_active boolean,
  p_session_token text default null
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_actor_id uuid;
begin
  if not public.is_super_admin_actor(p_session_token) then
    raise exception 'Permission denied: super_admin only';
  end if;
  v_actor_id := public.resolve_actor_profile_id(p_session_token);
  if p_user_id = v_actor_id and not p_is_active then
    raise exception 'Impossible de désactiver votre propre compte Super Admin actif.';
  end if;

  update public.profiles set is_active = p_is_active, updated_at = now() where id = p_user_id;
  if not p_is_active then
    delete from public.app_sessions where profile_id = p_user_id;
    update public.app_refresh_tokens
    set revoked_at = now()
    where profile_id = p_user_id
      and revoked_at is null;
  end if;
end;
$$;

create or replace function public.admin_reassign_owner(
  p_user_id uuid,
  p_restaurant_id text,
  p_session_token text default null
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_rest_id text;
  v_role text;
begin
  if not public.is_super_admin_actor(p_session_token) then
    raise exception 'Permission denied: super_admin only';
  end if;

  v_rest_id := nullif(trim(coalesce(p_restaurant_id, '')), '');

  select role into v_role
  from public.profiles
  where id = p_user_id;

  if not found or v_role not in ('restaurateur', 'serveur') then
    return;
  end if;

  update public.profiles
  set restaurant_id = v_rest_id,
      updated_at = now()
  where id = p_user_id
    and role in ('restaurateur', 'serveur');

  if v_role = 'restaurateur' then
    update public.restaurants
    set owner_id = null
    where owner_id = p_user_id
      and id is distinct from v_rest_id;

    if v_rest_id is not null then
      update public.restaurants
      set owner_id = p_user_id
      where id = v_rest_id
        and owner_id is null;
    end if;
  end if;
end;
$$;

create or replace function public.admin_update_profile(
  p_user_id uuid,
  p_username text,
  p_full_name text,
  p_email text default '',
  p_restaurant_id text default null,
  p_session_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_existing public.profiles;
  v_username text;
  v_full_name text;
  v_email text;
  v_rest_id text;
  v_updated public.profiles;
begin
  if not public.is_super_admin_actor(p_session_token) then
    raise exception 'Permission denied: super_admin only';
  end if;

  select * into v_existing from public.profiles where id = p_user_id;
  if not found then
    raise exception 'Compte introuvable.';
  end if;

  v_username := lower(trim(coalesce(p_username, '')));
  v_full_name := trim(coalesce(p_full_name, ''));
  v_email := lower(trim(coalesce(p_email, '')));
  v_rest_id := nullif(trim(coalesce(p_restaurant_id, '')), '');

  if length(v_username) < 2 or length(v_username) > 50 then
    raise exception 'Identifiant invalide (2 à 50 caractères).';
  end if;
  if v_email <> '' and position('@' in v_email) = 0 then
    raise exception 'Adresse e-mail invalide.';
  end if;
  if v_full_name = '' then
    v_full_name := v_username;
  end if;

  if exists (
    select 1 from public.profiles
    where lower(trim(username)) = v_username
      and id <> p_user_id
  ) then
    raise exception 'Cet identifiant est déjà utilisé.';
  end if;

  if v_email <> '' and exists (
    select 1 from public.profiles
    where lower(trim(email)) = v_email
      and id <> p_user_id
  ) then
    raise exception 'Cette adresse e-mail est déjà utilisée.';
  end if;

  if v_existing.role in ('restaurateur', 'serveur') and v_rest_id is not null then
    if not exists (select 1 from public.restaurants where id = v_rest_id) then
      raise exception 'Restaurant assigné introuvable.';
    end if;
  end if;

  update public.profiles
  set username = v_username,
      full_name = v_full_name,
      email = v_email,
      restaurant_id = case when role in ('restaurateur', 'serveur') then v_rest_id else restaurant_id end,
      updated_at = now()
  where id = p_user_id
  returning * into v_updated;

  if v_updated.role = 'restaurateur' then
    update public.restaurants
    set owner_id = null
    where owner_id = p_user_id
      and id is distinct from v_rest_id;

    if v_rest_id is not null then
      update public.restaurants
      set owner_id = p_user_id
      where id = v_rest_id
        and owner_id is null;
    end if;
  end if;

  return public.serialize_profile(v_updated);
end;
$$;

create or replace function public.admin_upsert_restaurant(
  p_row jsonb,
  p_session_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_owner_id uuid;
  v_raw_owner text;
  v_saved public.restaurants;
begin
  if not public.is_super_admin_actor(p_session_token) then
    raise exception 'Permission denied: super_admin only';
  end if;

  if not public.is_safe_media_url(coalesce(p_row->>'hero_image', ''))
     or not public.is_safe_media_url(coalesce(p_row->>'logo_url', '')) then
    raise exception 'URL média invalide ou trop volumineuse.';
  end if;

  v_raw_owner := trim(coalesce(p_row->>'owner_id', ''));
  if v_raw_owner ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    select id into v_owner_id from public.profiles where id = v_raw_owner::uuid;
  else
    v_owner_id := null;
  end if;

  insert into public.restaurants (
    id, slug, name, city, country_fr, country_en, address_fr, address_en,
    hours_fr, hours_en, phone, tagline_fr, tagline_en, description_fr, description_en,
    demo_disclaimer_fr, demo_disclaimer_en, hero_image, logo_url,
    primary_color, secondary_color, is_active, is_demo, owner_id
  )
  values (
    p_row->>'id',
    p_row->>'slug',
    p_row->>'name',
    p_row->>'city',
    coalesce(p_row->>'country_fr', 'RDC'),
    coalesce(p_row->>'country_en', 'DRC'),
    coalesce(p_row->>'address_fr', ''),
    coalesce(p_row->>'address_en', ''),
    coalesce(p_row->>'hours_fr', 'Lun – Dim : 11h00 – 23h00'),
    coalesce(p_row->>'hours_en', 'Mon – Sun: 11:00 AM – 11:00 PM'),
    coalesce(p_row->>'phone', ''),
    coalesce(p_row->>'tagline_fr', ''),
    coalesce(p_row->>'tagline_en', ''),
    coalesce(p_row->>'description_fr', ''),
    coalesce(p_row->>'description_en', ''),
    coalesce(p_row->>'demo_disclaimer_fr', ''),
    coalesce(p_row->>'demo_disclaimer_en', ''),
    coalesce(p_row->>'hero_image', ''),
    coalesce(p_row->>'logo_url', ''),
    coalesce(p_row->>'primary_color', '#DC2626'),
    coalesce(p_row->>'secondary_color', '#F97316'),
    coalesce((p_row->>'is_active')::boolean, true),
    coalesce((p_row->>'is_demo')::boolean, false),
    v_owner_id
  )
  on conflict (id) do update
    set slug = excluded.slug,
        name = excluded.name,
        city = excluded.city,
        country_fr = excluded.country_fr,
        country_en = excluded.country_en,
        address_fr = excluded.address_fr,
        address_en = excluded.address_en,
        hours_fr = excluded.hours_fr,
        hours_en = excluded.hours_en,
        phone = excluded.phone,
        tagline_fr = excluded.tagline_fr,
        tagline_en = excluded.tagline_en,
        description_fr = excluded.description_fr,
        description_en = excluded.description_en,
        demo_disclaimer_fr = excluded.demo_disclaimer_fr,
        demo_disclaimer_en = excluded.demo_disclaimer_en,
        hero_image = excluded.hero_image,
        logo_url = excluded.logo_url,
        primary_color = excluded.primary_color,
        secondary_color = excluded.secondary_color,
        is_active = excluded.is_active,
        is_demo = excluded.is_demo,
        owner_id = coalesce(excluded.owner_id, public.restaurants.owner_id)
  returning * into v_saved;

  return to_jsonb(v_saved);
end;
$$;

create or replace function public.admin_toggle_restaurant_status(
  p_restaurant_id text,
  p_is_active boolean,
  p_session_token text default null
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if not public.is_super_admin_actor(p_session_token) then
    raise exception 'Permission denied: super_admin only';
  end if;
  update public.restaurants set is_active = p_is_active where id = p_restaurant_id;
end;
$$;

-- ATOMIC SUPER ADMIN CASCADE DELETE FOR RESTAURANTS (avoids category on delete restrict deadlock)
drop function if exists public.delete_restaurant_cascade(text);
create or replace function public.delete_restaurant_cascade(
  target_restaurant_id text,
  p_session_token text default null
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if not public.is_super_admin_actor(p_session_token) then
    raise exception 'Permission denied: only super_admin can delete a restaurant';
  end if;

  delete from public.menu_items where restaurant_id = target_restaurant_id;
  delete from public.categories where restaurant_id = target_restaurant_id;
  update public.profiles set restaurant_id = null where restaurant_id = target_restaurant_id;
  delete from public.restaurants where id = target_restaurant_id;
end;
$$;

-- MENU ITEM & CATEGORY RPCS (enforcing strict per-restaurant RBAC for both session modes)
create or replace function public.manage_upsert_menu_item(
  p_row jsonb,
  p_session_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_item_id text;
  v_target_rest_id text;
  v_existing_rest_id text;
  v_saved public.menu_items;
begin
  v_item_id := p_row->>'id';
  v_target_rest_id := p_row->>'restaurant_id';

  if not (
    public.is_super_admin_actor(p_session_token)
    or public.owns_restaurant_actor(v_target_rest_id, p_session_token)
  ) then
    raise exception 'Permission denied for target restaurant';
  end if;

  select restaurant_id into v_existing_rest_id from public.menu_items where id = v_item_id;
  if found and v_existing_rest_id is distinct from v_target_rest_id then
    if not public.is_super_admin_actor(p_session_token) then
      raise exception 'Permission denied: cannot move item across restaurants';
    end if;
  end if;

  if not public.is_safe_media_url(coalesce(p_row->>'image_url', '')) then
    raise exception 'URL image du plat invalide ou trop volumineuse.';
  end if;

  insert into public.menu_items (
    id, restaurant_id, category_id, name_fr, name_en,
    description_fr, description_en, ingredients_fr, ingredients_en,
    price_fc, image_url, is_available, is_popular, is_specialty,
    spice_level, prep_minutes
  )
  values (
    v_item_id,
    v_target_rest_id,
    p_row->>'category_id',
    p_row->>'name_fr',
    p_row->>'name_en',
    coalesce(p_row->>'description_fr', ''),
    coalesce(p_row->>'description_en', ''),
    coalesce(p_row->>'ingredients_fr', ''),
    coalesce(p_row->>'ingredients_en', ''),
    greatest(0, coalesce((p_row->>'price_fc')::numeric(12,0), 0)),
    coalesce(p_row->>'image_url', ''),
    coalesce((p_row->>'is_available')::boolean, true),
    coalesce((p_row->>'is_popular')::boolean, false),
    coalesce((p_row->>'is_specialty')::boolean, false),
    least(3, greatest(0, coalesce((p_row->>'spice_level')::smallint, 0))),
    greatest(1, coalesce((p_row->>'prep_minutes')::smallint, 12))
  )
  on conflict (id) do update
    set category_id = excluded.category_id,
        name_fr = excluded.name_fr,
        name_en = excluded.name_en,
        description_fr = excluded.description_fr,
        description_en = excluded.description_en,
        ingredients_fr = excluded.ingredients_fr,
        ingredients_en = excluded.ingredients_en,
        price_fc = excluded.price_fc,
        image_url = excluded.image_url,
        is_available = excluded.is_available,
        is_popular = excluded.is_popular,
        is_specialty = excluded.is_specialty,
        spice_level = excluded.spice_level,
        prep_minutes = excluded.prep_minutes
  returning * into v_saved;

  return to_jsonb(v_saved);
end;
$$;

create or replace function public.manage_delete_menu_item(
  p_item_id text,
  p_session_token text default null
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_rest_id text;
begin
  select restaurant_id into v_rest_id from public.menu_items where id = p_item_id;
  if not found then
    return;
  end if;

  if not (
    public.is_super_admin_actor(p_session_token)
    or public.owns_restaurant_actor(v_rest_id, p_session_token)
  ) then
    raise exception 'Permission denied';
  end if;

  delete from public.menu_items where id = p_item_id;
end;
$$;

create or replace function public.manage_toggle_item_availability(
  p_item_id text,
  p_is_available boolean,
  p_session_token text default null
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_rest_id text;
begin
  select restaurant_id into v_rest_id from public.menu_items where id = p_item_id;
  if not found then
    return;
  end if;

  if not (
    public.is_super_admin_actor(p_session_token)
    or public.owns_restaurant_actor(v_rest_id, p_session_token)
  ) then
    raise exception 'Permission denied';
  end if;

  update public.menu_items set is_available = p_is_available where id = p_item_id;
end;
$$;

create or replace function public.manage_upsert_category(
  p_row jsonb,
  p_session_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_cat_id text;
  v_target_rest_id text;
  v_existing_rest_id text;
  v_has_existing boolean := false;
  v_saved public.categories;
begin
  v_cat_id := p_row->>'id';
  v_target_rest_id := nullif(trim(coalesce(p_row->>'restaurant_id', '')), '');

  if not (
    public.is_super_admin_actor(p_session_token)
    or (v_target_rest_id is not null and public.owns_restaurant_actor(v_target_rest_id, p_session_token))
  ) then
    raise exception 'Permission denied';
  end if;

  select restaurant_id into v_existing_rest_id from public.categories where id = v_cat_id;
  v_has_existing := found;
  if v_has_existing then
    if not public.is_super_admin_actor(p_session_token) and (
      v_existing_rest_id is null or v_existing_rest_id is distinct from v_target_rest_id
    ) then
      raise exception 'Permission denied: cannot modify global or foreign category';
    end if;
  end if;

  insert into public.categories (
    id, restaurant_id, name_fr, name_en, description_fr, description_en, sort_order
  )
  values (
    v_cat_id,
    v_target_rest_id,
    p_row->>'name_fr',
    p_row->>'name_en',
    coalesce(p_row->>'description_fr', ''),
    coalesce(p_row->>'description_en', ''),
    coalesce((p_row->>'sort_order')::int, 10)
  )
  on conflict (id) do update
    set name_fr = excluded.name_fr,
        name_en = excluded.name_en,
        description_fr = excluded.description_fr,
        description_en = excluded.description_en,
        sort_order = excluded.sort_order
  returning * into v_saved;

  return to_jsonb(v_saved);
end;
$$;

create or replace function public.manage_delete_category(
  p_category_id text,
  p_session_token text default null
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_rest_id text;
begin
  select restaurant_id into v_rest_id from public.categories where id = p_category_id;
  if not found then
    return;
  end if;

  if not (
    public.is_super_admin_actor(p_session_token)
    or (v_rest_id is not null and public.owns_restaurant_actor(v_rest_id, p_session_token))
  ) then
    raise exception 'Permission denied';
  end if;

  delete from public.categories where id = p_category_id;
end;
$$;

-- ENABLE ROW LEVEL SECURITY
alter table public.restaurants enable row level security;
alter table public.profiles enable row level security;
alter table public.categories enable row level security;
alter table public.menu_items enable row level security;
alter table public.app_credentials enable row level security;
alter table public.app_sessions enable row level security;
alter table public.auth_attempts enable row level security;

-- LOCK DOWN PRIVATE CREDENTIAL/SESSION TABLES COMPLETELY FROM DIRECT POSTGREST ACCESS
revoke all on public.app_credentials from public, anon, authenticated;
revoke all on public.app_sessions from public, anon, authenticated;
revoke all on public.app_refresh_tokens from public, anon, authenticated;
revoke all on public.auth_attempts from public, anon, authenticated;

-- EXPLICIT POSTGRESQL PRIVILEGES (REQUIRED FOR ANON & AUTHENTICATED UNDER RLS)
grant usage on schema public to anon, authenticated;
grant select on public.restaurants, public.categories, public.menu_items to anon, authenticated;
grant insert, update, delete on public.restaurants, public.categories, public.menu_items to authenticated;
grant select, insert, update, delete on public.profiles to authenticated;
grant execute on function public.is_super_admin() to anon, authenticated;
grant execute on function public.owns_restaurant(text) to anon, authenticated;
grant execute on function public.can_access_restaurant_orders(text) to anon, authenticated;
grant execute on function public.get_auth_bootstrap_status() to anon, authenticated;
grant execute on function public.setup_initial_super_admin(text, text, text, text) to anon, authenticated;
grant execute on function public.login_with_identifier(text, text) to anon, authenticated;
grant execute on function public.refresh_app_session(text) to anon, authenticated;
grant execute on function public.get_session_user(text) to anon, authenticated;
grant execute on function public.logout_session(text, text) to anon, authenticated;
grant execute on function public.update_own_credentials(text, text, text, text, text) to anon, authenticated;
grant execute on function public.change_own_password(text, text, text) to anon, authenticated;
grant execute on function public.admin_list_profiles(text) to anon, authenticated;
grant execute on function public.admin_create_restaurateur(text, text, text, text, text, text) to anon, authenticated;
grant execute on function public.admin_reset_user_password(uuid, text, text) to anon, authenticated;
grant execute on function public.admin_toggle_user_active(uuid, boolean, text) to anon, authenticated;
grant execute on function public.admin_reassign_owner(uuid, text, text) to anon, authenticated;
grant execute on function public.admin_update_profile(uuid, text, text, text, text, text) to anon, authenticated;
grant execute on function public.admin_upsert_restaurant(jsonb, text) to anon, authenticated;
grant execute on function public.admin_toggle_restaurant_status(text, boolean, text) to anon, authenticated;
grant execute on function public.delete_restaurant_cascade(text, text) to anon, authenticated;
grant execute on function public.manage_upsert_menu_item(jsonb, text) to anon, authenticated;
grant execute on function public.manage_delete_menu_item(text, text) to anon, authenticated;
grant execute on function public.manage_toggle_item_availability(text, boolean, text) to anon, authenticated;
grant execute on function public.manage_upsert_category(jsonb, text) to anon, authenticated;
grant execute on function public.manage_delete_category(text, text) to anon, authenticated;
revoke all on function public.sync_own_app_credential(text) from public, anon;
grant execute on function public.sync_own_app_credential(text) to authenticated;
revoke all on function public.service_sync_app_credential(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.service_sync_app_credential(uuid, text, boolean) to service_role;
revoke all on function public.service_find_auth_user_id_by_email(text) from public, anon, authenticated;
grant execute on function public.service_find_auth_user_id_by_email(text) to service_role;
revoke all on function public.service_confirm_auth_user_email(uuid) from public, anon, authenticated;
grant execute on function public.service_confirm_auth_user_email(uuid) to service_role;
revoke all on function public.service_list_auth_users_by_emails(text[]) from public, anon, authenticated;
grant execute on function public.service_list_auth_users_by_emails(text[]) to service_role;
revoke all on function public.service_reconcile_profile_id(uuid, uuid) from public, anon, authenticated;
grant execute on function public.service_reconcile_profile_id(uuid, uuid) to service_role;

-- RLS POLICIES: RESTAURANTS
drop policy if exists "Public can read active restaurants" on public.restaurants;
create policy "Public can read active restaurants"
  on public.restaurants for select
  using (is_active = true or public.is_super_admin() or public.owns_restaurant(id));

drop policy if exists "Super admins can insert restaurants" on public.restaurants;
create policy "Super admins can insert restaurants"
  on public.restaurants for insert
  with check (public.is_super_admin());

drop policy if exists "Super admins or assigned restaurateur can update restaurant" on public.restaurants;
drop policy if exists "Only super admins can update restaurants" on public.restaurants;
create policy "Only super admins can update restaurants"
  on public.restaurants for update
  using (public.is_super_admin())
  with check (public.is_super_admin());

drop policy if exists "Super admins can delete restaurants" on public.restaurants;
create policy "Super admins can delete restaurants"
  on public.restaurants for delete
  using (public.is_super_admin());

-- RLS POLICIES: PROFILES
drop policy if exists "Users can view own profile or super admin views all" on public.profiles;
create policy "Users can view own profile or super admin views all"
  on public.profiles for select
  using (id = auth.uid() or public.is_super_admin());

drop policy if exists "Only super admins manage profiles" on public.profiles;
create policy "Only super admins manage profiles"
  on public.profiles for all
  using (public.is_super_admin())
  with check (public.is_super_admin());

create or replace function public.prevent_non_admin_profile_escalation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null and not public.is_super_admin() then
    if new.role is distinct from old.role
       or new.restaurant_id is distinct from old.restaurant_id
       or new.is_active is distinct from old.is_active then
      raise exception 'Permission denied: only super_admin can change role, restaurant_id, or is_active';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profiles_prevent_escalation on public.profiles;
create trigger trg_profiles_prevent_escalation
  before update on public.profiles
  for each row execute function public.prevent_non_admin_profile_escalation();

-- RLS POLICIES: CATEGORIES
drop policy if exists "Public can read categories" on public.categories;
create policy "Public can read categories"
  on public.categories for select
  using (
    restaurant_id is null
    or exists (
      select 1 from public.restaurants r
      where r.id = restaurant_id
        and (r.is_active = true or public.is_super_admin() or public.owns_restaurant(r.id))
    )
  );

drop policy if exists "Owners or super admin manage categories" on public.categories;
create policy "Owners or super admin manage categories"
  on public.categories for all
  using (
    public.is_super_admin()
    or (restaurant_id is not null and public.owns_restaurant(restaurant_id))
  )
  with check (
    public.is_super_admin()
    or (restaurant_id is not null and public.owns_restaurant(restaurant_id))
  );

-- RLS POLICIES: MENU ITEMS
drop policy if exists "Public can read menu items of active restaurants" on public.menu_items;
create policy "Public can read menu items of active restaurants"
  on public.menu_items for select
  using (
    exists (
      select 1 from public.restaurants r
      where r.id = restaurant_id
        and (r.is_active = true or public.is_super_admin() or public.owns_restaurant(r.id))
    )
  );

drop policy if exists "Restaurateur manages own menu items or super admin manages all" on public.menu_items;
create policy "Restaurateur manages own menu items or super admin manages all"
  on public.menu_items for all
  using (public.is_super_admin() or public.owns_restaurant(restaurant_id))
  with check (public.is_super_admin() or public.owns_restaurant(restaurant_id));

-- STORAGE BUCKET FOR LOGOS & DISH PHOTOS
insert into storage.buckets (id, name, public)
values ('restaurant-assets', 'restaurant-assets', true)
on conflict (id) do update set public = true;

drop policy if exists "Public read access for restaurant assets" on storage.objects;
create policy "Public read access for restaurant assets"
  on storage.objects for select
  using (bucket_id = 'restaurant-assets');

drop policy if exists "Authenticated owners upload within their restaurant folder" on storage.objects;
create policy "Authenticated owners upload within their restaurant folder"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'restaurant-assets'
    and (
      public.is_super_admin()
      or (
        public.owns_restaurant((storage.foldername(name))[1])
        and (storage.foldername(name))[2] = 'dishes'
      )
    )
  );

drop policy if exists "Authenticated owners update within their restaurant folder" on storage.objects;
create policy "Authenticated owners update within their restaurant folder"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'restaurant-assets'
    and (
      public.is_super_admin()
      or (
        public.owns_restaurant((storage.foldername(name))[1])
        and (storage.foldername(name))[2] = 'dishes'
      )
    )
  )
  with check (
    bucket_id = 'restaurant-assets'
    and (
      public.is_super_admin()
      or (
        public.owns_restaurant((storage.foldername(name))[1])
        and (storage.foldername(name))[2] = 'dishes'
      )
    )
  );

drop policy if exists "Authenticated owners delete within their restaurant folder" on storage.objects;
create policy "Authenticated owners delete within their restaurant folder"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'restaurant-assets'
    and (
      public.is_super_admin()
      or (
        public.owns_restaurant((storage.foldername(name))[1])
        and (storage.foldername(name))[2] = 'dishes'
      )
    )
  );

-- NON-DESTRUCTIVE RECONCILIATION FOR PRIMARY SUPER ADMIN (Fandé@gmail.com / eliseebyad32@gmail.com)
-- Ensures the owner account in auth.users always maps to an active super_admin profile
-- without duplicating super_admin accounts, altering their email, or deleting existing data.
do $$
declare
  v_auth_user record;
  v_stale_profile public.profiles;
begin
  select id, email, raw_user_meta_data
    into v_auth_user
  from auth.users
  where lower(email) in ('fandé@gmail.com', 'fande@gmail.com', 'eliseebyad32@gmail.com')
  order by
    case when lower(email) in ('fandé@gmail.com', 'fande@gmail.com') then 0 else 1 end,
    created_at asc
  limit 1;

  if found then
    select * into v_stale_profile
    from public.profiles
    where lower(trim(email)) = lower(trim(v_auth_user.email))
      and id <> v_auth_user.id
    limit 1;

    if found then
      update public.restaurants set owner_id = v_auth_user.id where owner_id = v_stale_profile.id;
      delete from public.profiles where id = v_stale_profile.id;
    end if;

    insert into public.profiles (id, username, full_name, email, role, restaurant_id, is_active)
    values (
      v_auth_user.id,
      coalesce(nullif(trim(v_stale_profile.username), ''), 'admin'),
      coalesce(
        nullif(trim(v_auth_user.raw_user_meta_data->>'full_name'), ''),
        nullif(trim(v_stale_profile.full_name), ''),
        'Super Admin SMARTMENU QR'
      ),
      v_auth_user.email,
      'super_admin',
      null,
      true
    )
    on conflict (id) do update
      set role = 'super_admin',
          restaurant_id = null,
          is_active = true,
          email = coalesce(nullif(trim(public.profiles.email), ''), excluded.email),
          username = coalesce(nullif(trim(public.profiles.username), ''), excluded.username);
  end if;
end
$$;

-- 6. TABLE ORDERS & RESTAURATEUR MESSAGING (Strictly isolated per restaurant_id)
create table if not exists public.restaurant_orders (
  id uuid primary key default gen_random_uuid(),
  restaurant_id text not null references public.restaurants(id) on delete cascade,
  table_number text not null check (char_length(trim(table_number)) between 1 and 40),
  items jsonb not null default '[]'::jsonb,
  total_fc numeric(12, 0) not null check (total_fc >= 0),
  status text not null default 'new',
  status_updated_at timestamptz not null default now(),
  tracking_token text not null default encode(gen_random_bytes(24), 'hex'),
  is_read boolean not null default false,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.restaurant_orders
  add column if not exists status text not null default 'new';

alter table public.restaurant_orders
  add column if not exists status_updated_at timestamptz not null default now();

alter table public.restaurant_orders
  add column if not exists tracking_token text;

update public.restaurant_orders
   set tracking_token = encode(gen_random_bytes(24), 'hex')
 where tracking_token is null
    or trim(tracking_token) = '';

alter table public.restaurant_orders
  alter column tracking_token set default encode(gen_random_bytes(24), 'hex');

alter table public.restaurant_orders
  alter column tracking_token set not null;

alter table public.restaurant_orders
  drop constraint if exists restaurant_orders_status_check;

update public.restaurant_orders
   set status = case when is_read then 'accepted' else 'new' end
 where status is null
    or status not in ('new', 'accepted', 'preparing', 'ready', 'served', 'cancelled');

alter table public.restaurant_orders
  add constraint restaurant_orders_status_check
  check (status in ('new', 'accepted', 'preparing', 'ready', 'served', 'cancelled'));

create index if not exists idx_restaurant_orders_rest_created
  on public.restaurant_orders (restaurant_id, created_at desc);

create index if not exists idx_restaurant_orders_rest_unread
  on public.restaurant_orders (restaurant_id, is_read, created_at desc);

create index if not exists idx_restaurant_orders_rest_status
  on public.restaurant_orders (restaurant_id, status, created_at desc);

create unique index if not exists idx_restaurant_orders_tracking_token
  on public.restaurant_orders (tracking_token);

create or replace function public.place_table_order(
  p_restaurant_id text,
  p_table_number text,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_rest_id text;
  v_table text;
  v_entry jsonb;
  v_item_id text;
  v_qty int;
  v_note text;
  v_unit_price numeric(12, 0);
  v_line_total numeric(12, 0);
  v_total_fc numeric(12, 0) := 0;
  v_normalized_items jsonb := '[]'::jsonb;
  v_tracking_token text := encode(gen_random_bytes(24), 'hex');
  v_menu_row record;
  v_saved public.restaurant_orders;
begin
  v_rest_id := trim(coalesce(p_restaurant_id, ''));
  v_table := trim(coalesce(p_table_number, ''));

  if v_rest_id = '' then
    raise exception 'Établissement requis.';
  end if;

  if char_length(v_table) < 1 or char_length(v_table) > 40 then
    raise exception 'Veuillez saisir un numéro de table valide.';
  end if;

  select id
    into v_rest_id
  from public.restaurants
  where id = v_rest_id
    and is_active = true
  limit 1;

  if not found then
    raise exception 'Établissement introuvable ou temporairement indisponible.';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Votre commande doit contenir au moins un plat.';
  end if;

  if jsonb_array_length(p_items) > 50 then
    raise exception 'Nombre maximum de plats par commande dépassé.';
  end if;

  for v_entry in select value from jsonb_array_elements(p_items)
  loop
    v_item_id := trim(coalesce(v_entry->>'itemId', v_entry->>'item_id', ''));
    v_qty := coalesce((v_entry->>'quantity')::int, 0);
    v_note := left(trim(coalesce(v_entry->>'note', '')), 180);

    if v_item_id = '' or v_qty < 1 or v_qty > 99 then
      raise exception 'Quantité ou article invalide dans la commande.';
    end if;

    select id, name_fr, name_en, price_fc, is_available
      into v_menu_row
    from public.menu_items
    where id = v_item_id
      and restaurant_id = v_rest_id
    limit 1;

    if not found then
      raise exception 'Un plat sélectionné n''appartient pas à cet établissement.';
    end if;

    if not coalesce(v_menu_row.is_available, false) then
      raise exception 'Le plat « % » est actuellement indisponible.', v_menu_row.name_fr;
    end if;

    v_unit_price := greatest(0, coalesce(v_menu_row.price_fc, 0));
    v_line_total := v_unit_price * v_qty;
    v_total_fc := v_total_fc + v_line_total;

    v_normalized_items := v_normalized_items || jsonb_build_array(
      jsonb_build_object(
        'item_id', v_menu_row.id,
        'name_fr', v_menu_row.name_fr,
        'name_en', v_menu_row.name_en,
        'quantity', v_qty,
        'unit_price_fc', v_unit_price,
        'line_total_fc', v_line_total,
        'note', v_note
      )
    );
  end loop;

  insert into public.restaurant_orders (
    restaurant_id,
    table_number,
    items,
    total_fc,
    status,
    status_updated_at,
    tracking_token,
    is_read
  )
  values (
    v_rest_id,
    v_table,
    v_normalized_items,
    v_total_fc,
    'new',
    now(),
    v_tracking_token,
    false
  )
  returning * into v_saved;

  return to_jsonb(v_saved);
end;
$$;

create or replace function public.list_restaurant_orders(
  p_restaurant_id text,
  p_session_token text default null,
  p_limit int default 500
)
returns setof public.restaurant_orders
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_rest_id text := trim(coalesce(p_restaurant_id, ''));
  v_limit int := least(greatest(coalesce(p_limit, 500), 1), 2000);
begin
  if v_rest_id = '' then
    raise exception 'Établissement requis.';
  end if;

  if not (
    public.is_super_admin_actor(p_session_token)
    or public.can_access_restaurant_orders_actor(v_rest_id, p_session_token)
  ) then
    raise exception 'Permission denied: restaurant orders are isolated per restaurant';
  end if;

  return query
    select *
    from public.restaurant_orders
    where restaurant_id = v_rest_id
    order by created_at desc
    limit v_limit;
end;
$$;

create or replace function public.update_restaurant_order_status(
  p_order_id uuid,
  p_status text,
  p_session_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_rest_id text;
  v_next_status text := lower(trim(coalesce(p_status, '')));
  v_updated public.restaurant_orders;
begin
  if v_next_status not in ('new', 'accepted', 'preparing', 'ready', 'served', 'cancelled') then
    raise exception 'Statut de commande invalide.';
  end if;

  select restaurant_id
    into v_rest_id
  from public.restaurant_orders
  where id = p_order_id;

  if not found then
    raise exception 'Commande introuvable.';
  end if;

  if not (
    public.is_super_admin_actor(p_session_token)
    or public.can_access_restaurant_orders_actor(v_rest_id, p_session_token)
  ) then
    raise exception 'Permission denied: cannot update orders for another restaurant';
  end if;

  update public.restaurant_orders
     set status = v_next_status,
         status_updated_at = now(),
         is_read = case when v_next_status <> 'new' then true else is_read end,
         read_at = case when v_next_status <> 'new' then coalesce(read_at, now()) else read_at end
   where id = p_order_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

create or replace function public.mark_restaurant_order_read(
  p_order_id uuid,
  p_is_read boolean default true,
  p_session_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_rest_id text;
  v_next_read boolean := coalesce(p_is_read, true);
  v_updated public.restaurant_orders;
begin
  select restaurant_id
    into v_rest_id
  from public.restaurant_orders
  where id = p_order_id;

  if not found then
    raise exception 'Commande introuvable.';
  end if;

  if not (
    public.is_super_admin_actor(p_session_token)
    or public.can_access_restaurant_orders_actor(v_rest_id, p_session_token)
  ) then
    raise exception 'Permission denied: cannot update orders for another restaurant';
  end if;

  update public.restaurant_orders
     set is_read = v_next_read,
         read_at = case when v_next_read then now() else null end
   where id = p_order_id
  returning * into v_updated;

  return to_jsonb(v_updated);
end;
$$;

create or replace function public.mark_all_restaurant_orders_read(
  p_restaurant_id text,
  p_session_token text default null
)
returns int
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_rest_id text := trim(coalesce(p_restaurant_id, ''));
  v_count int := 0;
begin
  if v_rest_id = '' then
    raise exception 'Établissement requis.';
  end if;

  if not (
    public.is_super_admin_actor(p_session_token)
    or public.can_access_restaurant_orders_actor(v_rest_id, p_session_token)
  ) then
    raise exception 'Permission denied: cannot update orders for another restaurant';
  end if;

  update public.restaurant_orders
     set is_read = true,
         read_at = now()
   where restaurant_id = v_rest_id
     and is_read = false;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

create or replace function public.get_customer_order_tracking(
  p_order_id uuid,
  p_tracking_token text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_token text := trim(coalesce(p_tracking_token, ''));
  v_result jsonb;
begin
  if p_order_id is null or char_length(v_token) < 16 then
    return null;
  end if;

  select jsonb_build_object(
           'id', o.id,
           'restaurant_id', o.restaurant_id,
           'restaurant_name', r.name,
           'restaurant_slug', r.slug,
           'table_number', o.table_number,
           'items', o.items,
           'total_fc', o.total_fc,
           'status', o.status,
           'status_updated_at', o.status_updated_at,
           'created_at', o.created_at
         )
    into v_result
  from public.restaurant_orders o
  join public.restaurants r
    on r.id = o.restaurant_id
  where o.id = p_order_id
    and o.tracking_token = v_token
    and r.is_active = true
  limit 1;

  return v_result;
end;
$$;

create or replace function public.broadcast_customer_order_status()
returns trigger
language plpgsql
security definer
set search_path = public, realtime, extensions
as $$
begin
  if new.tracking_token is not null and trim(new.tracking_token) <> '' then
    begin
      perform realtime.send(
        jsonb_build_object(
          'id', new.id,
          'status', new.status,
          'status_updated_at', new.status_updated_at,
          'table_number', new.table_number
        ),
        'order_status',
        'order-tracking:' || new.tracking_token,
        false
      );
    exception
      when undefined_function or invalid_schema_name or insufficient_privilege or others then
        null;
    end;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_broadcast_customer_order_status on public.restaurant_orders;
create trigger trg_broadcast_customer_order_status
  after update of status on public.restaurant_orders
  for each row
  when (old.status is distinct from new.status)
  execute function public.broadcast_customer_order_status();

alter table public.restaurant_orders enable row level security;

revoke all on public.restaurant_orders from public, anon;
grant select, update on public.restaurant_orders to authenticated;

grant execute on function public.place_table_order(text, text, jsonb) to anon, authenticated;
grant execute on function public.get_customer_order_tracking(uuid, text) to anon, authenticated;
grant execute on function public.list_restaurant_orders(text, text, int) to anon, authenticated;
grant execute on function public.update_restaurant_order_status(uuid, text, text) to anon, authenticated;
grant execute on function public.mark_restaurant_order_read(uuid, boolean, text) to anon, authenticated;
grant execute on function public.mark_all_restaurant_orders_read(text, text) to anon, authenticated;

drop policy if exists "Owners or super admin view own restaurant orders" on public.restaurant_orders;
create policy "Owners or super admin view own restaurant orders"
  on public.restaurant_orders for select
  to authenticated
  using (public.is_super_admin() or public.can_access_restaurant_orders(restaurant_id));

drop policy if exists "Owners or super admin update own restaurant orders" on public.restaurant_orders;
create policy "Owners or super admin update own restaurant orders"
  on public.restaurant_orders for update
  to authenticated
  using (public.is_super_admin() or public.can_access_restaurant_orders(restaurant_id))
  with check (public.is_super_admin() or public.can_access_restaurant_orders(restaurant_id));

do $$
begin
  execute 'alter publication supabase_realtime add table public.restaurant_orders';
exception
  when duplicate_object then null;
  when undefined_object then null;
end
$$;
