-- SMARTMENU QR — Diagnostic & Réparation Non Destructive Connexion Gérant TIPTOP
-- Compte ciblé uniquement : username = 'tiptop-lubumbashi' | restaurant_id = 'tiptop-lubumbashi-mx7xcm2a'
--
-- Garanties strictes :
--   - Transactionnel (BEGIN ... COMMIT) : tout ou rien.
--   - Zéro mot de passe en clair dans le script, zéro modification du mot de passe existant.
--   - Ne crée aucun doublon et ne supprime aucun compte métier.
--   - Ne touche ni aux comptes serveurs (role = 'serveur'), ni à Super Admin,
--     ni à RocoMamas (rocomamas-lubumbashi), ni à Urban Table (urban-table-lubumbashi-mx6ig4yy).

begin;

create extension if not exists "pgcrypto";

-- 1. Vérifications préalables et instantané d'intégrité (avant toute modification)
create temp table if not exists pg_temp.tiptop_fix_guard (
  rocomamas_owner_id uuid,
  urban_owner_id uuid,
  serveur_count int,
  super_admin_count int,
  categories_count int,
  menu_items_count int
) on commit drop;

truncate table pg_temp.tiptop_fix_guard;

do $$
declare
  v_roco_owner uuid;
  v_urban_owner uuid;
  v_serveur_cnt int;
  v_admin_cnt int;
  v_cat_cnt int;
  v_item_cnt int;
begin
  if exists (select 1 from pg_namespace where nspname = 'extensions') then
    perform set_config('search_path', 'public, extensions', true);
  end if;

  if to_regclass('public.restaurants') is null
     or to_regclass('public.profiles') is null
     or to_regclass('public.app_credentials') is null
     or to_regclass('public.app_sessions') is null
     or to_regclass('public.app_refresh_tokens') is null
     or to_regclass('public.auth_attempts') is null then
    raise exception 'Schéma SMARTMENU QR incomplet : tables requises manquantes.';
  end if;

  if not exists (select 1 from public.restaurants where id = 'tiptop-lubumbashi-mx7xcm2a') then
    raise exception 'Restaurant cible introuvable : tiptop-lubumbashi-mx7xcm2a.';
  end if;

  select owner_id into v_roco_owner from public.restaurants where id = 'rocomamas-lubumbashi';
  select owner_id into v_urban_owner from public.restaurants where id = 'urban-table-lubumbashi-mx6ig4yy';
  select count(*) into v_serveur_cnt from public.profiles where lower(trim(role)) = 'serveur';
  select count(*) into v_admin_cnt from public.profiles where lower(trim(role)) = 'super_admin';
  select count(*) into v_cat_cnt from public.categories;
  select count(*) into v_item_cnt from public.menu_items;

  insert into pg_temp.tiptop_fix_guard (
    rocomamas_owner_id,
    urban_owner_id,
    serveur_count,
    super_admin_count,
    categories_count,
    menu_items_count
  )
  values (
    v_roco_owner,
    v_urban_owner,
    v_serveur_cnt,
    v_admin_cnt,
    v_cat_cnt,
    v_item_cnt
  );
end
$$;

-- 2. Sécurisation / mise à niveau idempotente des fonctions de session, JWT et RLS gérant
--    (sans altérer les permissions des serveurs ni la table restaurant_orders)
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

create or replace function public.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select public.is_super_admin_actor(null);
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

create or replace function public.owns_restaurant(target_restaurant_id text)
returns boolean
language sql
stable
security definer
set search_path = public, extensions
as $$
  select public.owns_restaurant_actor(target_restaurant_id, null);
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
    v_temp_username := v_old.username;
    if v_temp_username is not null and trim(v_temp_username) <> '' then
      update public.profiles
      set username = '__migrating_' || p_old_profile_id::text
      where id = p_old_profile_id;
    end if;

    update public.profiles
    set username = coalesce(nullif(trim(username), ''), v_temp_username),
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

    update public.app_sessions
    set profile_id = p_auth_user_id
    where profile_id = p_old_profile_id;

    update public.app_refresh_tokens
    set profile_id = p_auth_user_id
    where profile_id = p_old_profile_id;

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

grant usage on schema public to anon, authenticated;
grant select on public.restaurants, public.categories, public.menu_items to anon, authenticated;
grant select on public.profiles to authenticated;
grant execute on function public.is_super_admin() to anon, authenticated;
grant execute on function public.owns_restaurant(text) to anon, authenticated;
grant execute on function public.login_with_identifier(text, text) to anon, authenticated;
grant execute on function public.get_session_user(text) to anon, authenticated;
grant execute on function public.refresh_app_session(text) to anon, authenticated;
revoke all on function public.sync_own_app_credential(text) from public, anon;
grant execute on function public.sync_own_app_credential(text) to authenticated;
revoke all on function public.service_reconcile_profile_id(uuid, uuid) from public, anon, authenticated;
grant execute on function public.service_reconcile_profile_id(uuid, uuid) to service_role;

drop policy if exists "Users can view own profile or super admin views all" on public.profiles;
create policy "Users can view own profile or super admin views all"
  on public.profiles for select
  using (id = auth.uid() or public.is_super_admin());

drop policy if exists "Public can read active restaurants" on public.restaurants;
create policy "Public can read active restaurants"
  on public.restaurants for select
  using (is_active = true or public.is_super_admin() or public.owns_restaurant(id));

-- 3. Réparation ciblée du compte gérant TIPTOP ('tiptop-lubumbashi' -> 'tiptop-lubumbashi-mx7xcm2a')
--    sans changer ni connaître le mot de passe existant
do $$
declare
  v_target_username constant text := 'tiptop-lubumbashi';
  v_target_rest_id constant text := 'tiptop-lubumbashi-mx7xcm2a';
  v_rest_owner_id uuid;
  v_profile public.profiles;
  v_auth_user record;
  v_auth_found boolean := false;
  v_conflict_profile public.profiles;
  v_target_id uuid;
  v_cred_hash text;
  v_cred_updated_at timestamptz;
  v_auth_hash text;
  v_auth_updated_at timestamptz;
  v_auth_email text;
  v_has_banned_until boolean := false;
  v_has_deleted_at boolean := false;
begin
  if exists (select 1 from pg_namespace where nspname = 'extensions') then
    perform set_config('search_path', 'public, extensions', true);
  end if;

  select owner_id
    into v_rest_owner_id
  from public.restaurants
  where id = v_target_rest_id;

  -- A) Localiser le profil gérant existant (jamais un super_admin, serveur, RocoMamas ou Urban Table)
  select *
    into v_profile
  from public.profiles
  where lower(trim(username)) = v_target_username
  limit 1;

  if not found then
    select *
      into v_profile
    from public.profiles
    where lower(trim(role)) = 'restaurateur'
      and restaurant_id = v_target_rest_id
    order by is_active desc, created_at asc
    limit 1;
  end if;

  if not found and v_rest_owner_id is not null then
    select *
      into v_profile
    from public.profiles
    where id = v_rest_owner_id
      and lower(trim(role)) = 'restaurateur'
    limit 1;
  end if;

  if not found then
    select *
      into v_profile
    from public.profiles
    where lower(trim(role)) = 'restaurateur'
      and coalesce(trim(restaurant_id), '') = ''
      and (
        lower(trim(coalesce(email, ''))) like '%tiptop%'
        or lower(trim(coalesce(full_name, ''))) like '%tiptop%'
      )
    order by is_active desc, created_at asc
    limit 1;
  end if;

  if v_profile.id is not null then
    if lower(trim(v_profile.role)) in ('super_admin', 'serveur') then
      raise exception 'Collision de sécurité : le compte "%" porte le rôle "%", aucune modification effectuée.', v_target_username, v_profile.role;
    end if;
    if v_profile.restaurant_id in ('rocomamas-lubumbashi', 'urban-table-lubumbashi-mx6ig4yy') then
      raise exception 'Collision de sécurité : le compte détecté est rattaché à "%", aucune modification effectuée.', v_profile.restaurant_id;
    end if;
  end if;

  -- B) Localiser l'utilisateur correspondant dans auth.users (s'il existe)
  if v_profile.id is not null then
    select id, email, encrypted_password, email_confirmed_at, raw_user_meta_data, updated_at
      into v_auth_user
    from auth.users
    where id = v_profile.id
    limit 1;
    v_auth_found := found;

    if not v_auth_found and coalesce(trim(v_profile.email), '') <> '' then
      select id, email, encrypted_password, email_confirmed_at, raw_user_meta_data, updated_at
        into v_auth_user
      from auth.users
      where lower(trim(email)) = lower(trim(v_profile.email))
      limit 1;
      v_auth_found := found;
    end if;
  end if;

  if not v_auth_found then
    select id, email, encrypted_password, email_confirmed_at, raw_user_meta_data, updated_at
      into v_auth_user
    from auth.users
    where (
      lower(trim(coalesce(raw_user_meta_data->>'username', ''))) = v_target_username
      or (
        coalesce(raw_user_meta_data->>'restaurant_id', '') = v_target_rest_id
        and lower(trim(coalesce(raw_user_meta_data->>'role', 'restaurateur'))) = 'restaurateur'
      )
      or lower(trim(coalesce(email, ''))) like 'tiptop%'
    )
      and not exists (
        select 1
        from public.profiles op
        where op.id = auth.users.id
          and (
            lower(trim(op.role)) in ('super_admin', 'serveur')
            or op.restaurant_id in ('rocomamas-lubumbashi', 'urban-table-lubumbashi-mx6ig4yy')
          )
      )
    order by
      case
        when lower(trim(coalesce(raw_user_meta_data->>'username', ''))) = v_target_username then 0
        when coalesce(raw_user_meta_data->>'restaurant_id', '') = v_target_rest_id then 1
        else 2
      end,
      created_at asc
    limit 1;
    v_auth_found := found;
  end if;

  if v_auth_found then
    select *
      into v_conflict_profile
    from public.profiles
    where id = v_auth_user.id
    limit 1;

    if found then
      if lower(trim(v_conflict_profile.role)) in ('super_admin', 'serveur') then
        raise exception 'Collision de sécurité : auth.users(%) correspond à un compte "%".', v_auth_user.id, v_conflict_profile.role;
      end if;
      if v_conflict_profile.restaurant_id in ('rocomamas-lubumbashi', 'urban-table-lubumbashi-mx6ig4yy') then
        raise exception 'Collision de sécurité : auth.users(%) appartient à "%".', v_auth_user.id, v_conflict_profile.restaurant_id;
      end if;
    end if;
  end if;

  if v_profile.id is null and not v_auth_found then
    raise exception 'Aucun compte gérant existant trouvé pour "%" / "%" dans public.profiles ni auth.users. Aucune création ni modification de mot de passe effectuée.', v_target_username, v_target_rest_id;
  end if;

  -- C) Réconcilier ID (profiles.id == auth.users.id) ou créer le profil manquant lié à auth.users
  if v_auth_found and v_profile.id is not null and v_profile.id <> v_auth_user.id then
    perform public.service_reconcile_profile_id(v_profile.id, v_auth_user.id);
    v_target_id := v_auth_user.id;
  elsif v_auth_found and v_profile.id is null then
    insert into public.profiles (
      id, username, full_name, email, role, restaurant_id, is_active
    )
    values (
      v_auth_user.id,
      v_target_username,
      coalesce(nullif(trim(v_auth_user.raw_user_meta_data->>'full_name'), ''), 'Gérant TIPTOP'),
      lower(trim(coalesce(v_auth_user.email, ''))),
      'restaurateur',
      v_target_rest_id,
      true
    );
    v_target_id := v_auth_user.id;
  else
    v_target_id := v_profile.id;
  end if;

  -- D) Confirmer l'e-mail & métadonnées dans auth.users sans jamais modifier encrypted_password
  if v_auth_found then
    v_auth_email := lower(trim(coalesce(v_auth_user.email, '')));
    v_auth_hash := v_auth_user.encrypted_password;
    v_auth_updated_at := v_auth_user.updated_at;

    update auth.users
    set email_confirmed_at = coalesce(email_confirmed_at, now()),
        raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object(
          'role', 'restaurateur',
          'restaurant_id', v_target_rest_id,
          'username', v_target_username
        )
    where id = v_target_id
      and (
        email_confirmed_at is null
        or coalesce(raw_user_meta_data->>'role', '') <> 'restaurateur'
        or coalesce(raw_user_meta_data->>'restaurant_id', '') <> v_target_rest_id
        or coalesce(raw_user_meta_data->>'username', '') <> v_target_username
      );

    select exists (
      select 1 from information_schema.columns
      where table_schema = 'auth' and table_name = 'users' and column_name = 'banned_until'
    ) into v_has_banned_until;

    if v_has_banned_until then
      execute 'update auth.users set banned_until = null where id = $1 and banned_until is not null'
        using v_target_id;
    end if;

    select exists (
      select 1 from information_schema.columns
      where table_schema = 'auth' and table_name = 'users' and column_name = 'deleted_at'
    ) into v_has_deleted_at;

    if v_has_deleted_at then
      execute 'update auth.users set deleted_at = null where id = $1 and deleted_at is not null'
        using v_target_id;
    end if;
  end if;

  -- E) Vérifier l'unicité de username avant mise à jour du profil cible
  if exists (
    select 1 from public.profiles
    where lower(trim(username)) = v_target_username
      and id <> v_target_id
  ) then
    raise exception 'Un autre profil distinct détient déjà l''identifiant "%". Vérification manuelle requise.', v_target_username;
  end if;

  update public.profiles
  set username = v_target_username,
      role = 'restaurateur',
      restaurant_id = v_target_rest_id,
      is_active = true,
      email = case
        when coalesce(trim(email), '') = '' and coalesce(v_auth_email, '') <> '' then v_auth_email
        else email
      end,
      updated_at = now()
  where id = v_target_id
  returning * into v_profile;

  -- F) Synchroniser le hash bcrypt existant entre auth.users et app_credentials
  --    (SANS changer le mot de passe ni écraser un hash valide déjà présent)
  select password_hash, updated_at
    into v_cred_hash, v_cred_updated_at
  from public.app_credentials
  where profile_id = v_target_id;

  if coalesce(v_cred_hash, '') !~ '^\$2[aby]\$' then
    if coalesce(v_auth_hash, '') ~ '^\$2[aby]\$' then
      insert into public.app_credentials (profile_id, password_hash, updated_at)
      values (v_target_id, v_auth_hash, coalesce(v_auth_updated_at, now()))
      on conflict (profile_id) do update
        set password_hash = excluded.password_hash,
            updated_at = now();
    else
      raise exception 'Aucun hash de mot de passe existant trouvé dans app_credentials ni auth.users pour "%". Mot de passe préservé (aucune modification).', v_target_username;
    end if;
  elsif v_auth_found and coalesce(trim(v_auth_hash), '') = '' then
    update auth.users
    set encrypted_password = v_cred_hash,
        updated_at = now()
    where id = v_target_id
      and coalesce(trim(encrypted_password), '') = '';
  end if;

  -- G) Rattacher restaurants.owner_id exclusivement pour TIPTOP
  update public.restaurants
  set owner_id = v_target_id,
      updated_at = now()
  where id = v_target_rest_id;

  -- H) Lever tout verrouillage anti brute-force résiduel uniquement pour le compte TIPTOP
  delete from public.auth_attempts
  where attempt_key in (
    v_target_username,
    lower(trim(coalesce(v_profile.email, ''))),
    coalesce(v_auth_email, '')
  )
    and attempt_key <> '';
end
$$;

-- 4. Assertions post-réparation (garantit l'intégrité stricte de TIPTOP et des autres entités)
do $$
declare
  v_guard record;
  v_tiptop record;
  v_roco_owner uuid;
  v_urban_owner uuid;
  v_serveur_cnt int;
  v_admin_cnt int;
  v_cat_cnt int;
  v_item_cnt int;
begin
  select * into v_guard from pg_temp.tiptop_fix_guard limit 1;

  select
    r.id as rest_id,
    r.owner_id,
    r.is_active as rest_active,
    p.id as profile_id,
    p.username,
    p.role,
    p.restaurant_id,
    p.is_active as profile_active,
    c.password_hash
    into v_tiptop
  from public.restaurants r
  join public.profiles p on p.id = r.owner_id
  left join public.app_credentials c on c.profile_id = p.id
  where r.id = 'tiptop-lubumbashi-mx7xcm2a';

  if not found
     or v_tiptop.owner_id is null
     or lower(trim(v_tiptop.username)) <> 'tiptop-lubumbashi'
     or lower(trim(v_tiptop.role)) <> 'restaurateur'
     or v_tiptop.restaurant_id <> 'tiptop-lubumbashi-mx7xcm2a'
     or not v_tiptop.profile_active
     or coalesce(v_tiptop.password_hash, '') !~ '^\$2[aby]\$' then
    raise exception 'Échec de validation post-réparation pour tiptop-lubumbashi / tiptop-lubumbashi-mx7xcm2a.';
  end if;

  select owner_id into v_roco_owner from public.restaurants where id = 'rocomamas-lubumbashi';
  select owner_id into v_urban_owner from public.restaurants where id = 'urban-table-lubumbashi-mx6ig4yy';
  select count(*) into v_serveur_cnt from public.profiles where lower(trim(role)) = 'serveur';
  select count(*) into v_admin_cnt from public.profiles where lower(trim(role)) = 'super_admin';
  select count(*) into v_cat_cnt from public.categories;
  select count(*) into v_item_cnt from public.menu_items;

  if v_roco_owner is distinct from v_guard.rocomamas_owner_id then
    raise exception 'Violation d''isolation : owner_id de RocoMamas modifié.';
  end if;
  if v_urban_owner is distinct from v_guard.urban_owner_id then
    raise exception 'Violation d''isolation : owner_id de Urban Table modifié.';
  end if;
  if v_serveur_cnt <> v_guard.serveur_count then
    raise exception 'Violation d''isolation : nombre de comptes serveurs modifié.';
  end if;
  if v_admin_cnt <> v_guard.super_admin_count then
    raise exception 'Violation d''isolation : nombre de comptes super_admin modifié.';
  end if;
  if v_cat_cnt <> v_guard.categories_count or v_item_cnt <> v_guard.menu_items_count then
    raise exception 'Violation d''intégrité : catégories ou plats modifiés.';
  end if;
end
$$;

commit;
