-- ============================================================================
-- SMARTMENU QR — Migration & Réconciliation Non Destructive Authentification
-- Date : 2026-12-02
-- Objectif :
--   1. Sauvegarde logique préalable (schéma privé backups, interdit à anon/authenticated).
--   2. Vérification des associations existantes (restaurants <-> profiles <-> auth.users).
--   3. Réconciliation non destructive des comptes restaurateurs avec auth.users.
--   4. Fonctions RPC sécurisées pour l'Edge Function (service_role uniquement) et
--      synchronisation de mot de passe lors de la connexion / récupération Supabase Auth.
--   5. Zéro modification sur les menus, catégories, produits ou photos de RocoMamas
--      et d'Urban Table.
-- ============================================================================

begin;

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. SAUVEGARDE LOGIQUE PRÉALABLE (schéma privé verrouillé)
-- ----------------------------------------------------------------------------
create schema if not exists backups;
revoke all on schema backups from public, anon, authenticated;

create table if not exists backups.profiles_20261202 (
  like public.profiles including all
);
insert into backups.profiles_20261202
select * from public.profiles
on conflict (id) do nothing;

create table if not exists backups.restaurants_owners_20261202 (
  id text primary key,
  slug text not null,
  name text not null,
  owner_id uuid,
  is_active boolean not null,
  backed_up_at timestamptz not null default now()
);
insert into backups.restaurants_owners_20261202 (id, slug, name, owner_id, is_active)
select id, slug, name, owner_id, is_active
from public.restaurants
on conflict (id) do nothing;

create table if not exists backups.app_credentials_20261202 (
  like public.app_credentials including all
);
insert into backups.app_credentials_20261202
select * from public.app_credentials
on conflict (profile_id) do nothing;

create table if not exists backups.auth_users_snapshot_20261202 (
  id uuid primary key,
  email text,
  email_confirmed_at timestamptz,
  created_at timestamptz,
  backed_up_at timestamptz not null default now()
);
insert into backups.auth_users_snapshot_20261202 (id, email, email_confirmed_at, created_at)
select id, email, email_confirmed_at, created_at
from auth.users
on conflict (id) do nothing;

revoke all on all tables in schema backups from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. VÉRIFICATION PRÉALABLE DES ASSOCIATIONS EXISTANTES
-- ----------------------------------------------------------------------------
do $$
declare
  v_rest_count int;
  v_prof_count int;
  v_restaurateur_count int;
  v_mismatch_count int;
begin
  select count(*) into v_rest_count from public.restaurants;
  select count(*) into v_prof_count from public.profiles;
  select count(*) into v_restaurateur_count from public.profiles where lower(trim(role)) = 'restaurateur';
  select count(*) into v_mismatch_count
  from public.profiles p
  join auth.users u on lower(trim(u.email)) = lower(trim(p.email))
  where coalesce(trim(p.email), '') <> ''
    and p.id <> u.id;

  raise notice 'Pré-migration SMARTMENU QR: % restaurants, % profils (% restaurateurs), % décalages ID profiles/auth.users.',
    v_rest_count, v_prof_count, v_restaurateur_count, v_mismatch_count;
end
$$;

-- ----------------------------------------------------------------------------
-- 3. FONCTION INTERNE DE RÉCONCILIATION NON DESTRUCTIVE D'ID PROFIL -> AUTH.USERS
-- ----------------------------------------------------------------------------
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
    -- Un profil cible existe déjà avec l'ID auth.users : on complète ses champs manquants et on rattache les restaurants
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

  -- Libérer temporairement l'index unique username avant de recréer le profil sous p_auth_user_id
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

-- ----------------------------------------------------------------------------
-- 4. RÉCONCILIATION AUTOMATIQUE DES COMPTES RESTAURATEURS EXISTANTS
-- ----------------------------------------------------------------------------
do $$
declare
  v_rec record;
  v_reconciled int := 0;
begin
  for v_rec in
    select p.id as old_id, u.id as auth_id
    from public.profiles p
    join auth.users u on lower(trim(u.email)) = lower(trim(p.email))
    where lower(trim(p.role)) = 'restaurateur'
      and coalesce(trim(p.email), '') <> ''
      and p.id <> u.id
  loop
    if public.service_reconcile_profile_id(v_rec.old_id, v_rec.auth_id) then
      v_reconciled := v_reconciled + 1;
    end if;
  end loop;

  -- Si un restaurateur existe déjà dans auth.users + public.profiles mais avait un e-mail non confirmé
  update auth.users u
  set email_confirmed_at = coalesce(u.email_confirmed_at, now())
  from public.profiles p
  where p.id = u.id
    and p.is_active = true
    and u.email_confirmed_at is null;

  -- Rattacher restaurants.owner_id si manquant mais un profil restaurateur actif pointe déjà sur ce restaurant
  update public.restaurants r
  set owner_id = p.id
  from public.profiles p
  where p.restaurant_id = r.id
    and lower(trim(p.role)) = 'restaurateur'
    and p.is_active = true
    and (
      r.owner_id is null
      or not exists (select 1 from public.profiles op where op.id = r.owner_id)
    );

  -- Purger d'éventuels verrouillages temporaires hérités des tentatives précédentes
  delete from public.auth_attempts;

  raise notice 'Réconciliation SMARTMENU QR terminée : % profil(s) restaurateur(s) aligné(s) sur auth.users.', v_reconciled;
end
$$;

-- ----------------------------------------------------------------------------
-- 5. MISE À JOUR DES RPCS D'AUTHENTIFICATION ET AJOUT DES RPCS SERVICE_ROLE
-- ----------------------------------------------------------------------------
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

  -- Pour toute adresse e-mail sans hash personnalisé (ou gérée exclusivement par Supabase Auth),
  -- ne pas bloquer ni pénaliser auth_attempts : laisser supabase.auth.signInWithPassword trancher.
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

-- Permet à un utilisateur authentifié via Supabase Auth (restaurateur ou super_admin)
-- de garder app_credentials synchronisé après récupération / changement de mot de passe Auth.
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

-- RPC réservées exclusivement à l'Edge Function (service_role)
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

-- Verrouillage strict des privilèges
grant execute on function public.login_with_identifier(text, text) to anon, authenticated;
revoke all on function public.sync_own_app_credential(text) from public, anon;
grant execute on function public.sync_own_app_credential(text) to authenticated;

revoke all on function public.service_sync_app_credential(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.service_sync_app_credential(uuid, text, boolean) to service_role;

revoke all on function public.service_find_auth_user_id_by_email(text) from public, anon, authenticated;
grant execute on function public.service_find_auth_user_id_by_email(text) to service_role;

revoke all on function public.service_reconcile_profile_id(uuid, uuid) from public, anon, authenticated;
grant execute on function public.service_reconcile_profile_id(uuid, uuid) to service_role;

revoke all on function public.service_confirm_auth_user_email(uuid) from public, anon, authenticated;
grant execute on function public.service_confirm_auth_user_email(uuid) to service_role;

revoke all on function public.service_list_auth_users_by_emails(text[]) from public, anon, authenticated;
grant execute on function public.service_list_auth_users_by_emails(text[]) to service_role;

commit;
