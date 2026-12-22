-- SMARTMENU QR — Serveur Role Isolation, Order Messaging RLS & Serveur Accounts
-- Target restaurants ONLY:
--   1) tiptop-lubumbashi-mx7xcm2a  -> username: serveur-tiptop    (password: Tiptop 2000)
--   2) rocomamas-lubumbashi        -> username: serveur-rocomamas (password: Rocomama 2000)
--
-- Guarantees:
--   - Transactional (BEGIN ... COMMIT): all-or-nothing execution.
--   - Idempotent & non-destructive: safe if executed more than once, zero duplicates.
--   - Zero changes to existing restaurateur / super_admin accounts, restaurants.owner_id,
--     Urban Table (urban-table-lubumbashi-mx6ig4yy), categories, menu_items, prices, or designs.

begin;

create extension if not exists "pgcrypto";

-- 1. Pre-flight verification of schema dependencies & target restaurants
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'extensions') then
    perform set_config('search_path', 'public, extensions', true);
  end if;

  if to_regclass('public.restaurants') is null
     or to_regclass('public.profiles') is null
     or to_regclass('public.app_credentials') is null
     or to_regclass('public.restaurant_orders') is null then
    raise exception 'Schéma SMARTMENU QR incomplet : tables requises manquantes.';
  end if;

  if to_regprocedure('public.resolve_actor_profile_id(text)') is null
     or to_regprocedure('public.is_super_admin_actor(text)') is null
     or to_regprocedure('public.is_super_admin()') is null then
    raise exception 'Fonctions de sécurité prérequises manquantes (resolve_actor_profile_id / is_super_admin_actor).';
  end if;

  if not exists (select 1 from public.restaurants where id = 'tiptop-lubumbashi-mx7xcm2a') then
    raise exception 'Restaurant cible introuvable : tiptop-lubumbashi-mx7xcm2a';
  end if;

  if not exists (select 1 from public.restaurants where id = 'rocomamas-lubumbashi') then
    raise exception 'Restaurant cible introuvable : rocomamas-lubumbashi';
  end if;
end
$$;

-- 2. Allow 'serveur' role in public.profiles without altering existing accounts
do $$
declare
  v_con record;
begin
  for v_con in
    select c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'profiles'
      and c.contype = 'c'
      and exists (
        select 1
        from unnest(c.conkey) as k(attnum)
        join pg_attribute a on a.attrelid = t.oid and a.attnum = k.attnum
        where a.attname = 'role'
      )
  loop
    execute format('alter table public.profiles drop constraint if exists %I', v_con.conname);
  end loop;
end
$$;

alter table public.profiles
  add constraint profiles_role_check
  check (role in ('super_admin', 'restaurateur', 'serveur'));

-- 3. Keep owns_restaurant_actor / owns_restaurant STRICTLY limited to 'restaurateur'
--    so serveur accounts can NEVER add/edit/delete menu_items, categories, prices,
--    restaurants, accounts, or storage objects.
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

-- 4. Dedicated order-messaging access check (active restaurateur OR active serveur,
--    strictly scoped to their single assigned restaurant_id).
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

revoke all on function public.can_access_restaurant_orders_actor(text, text) from public, anon, authenticated;
grant execute on function public.can_access_restaurant_orders(text) to anon, authenticated;

-- 5. Keep Super Admin profile & reassignment RPCs compatible with 'serveur'
--    while updating restaurants.owner_id ONLY when role = 'restaurateur'.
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

-- 6. Order Messaging RPCs & RLS policies (strict per-restaurant isolation for restaurateur & serveur)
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

-- 7. Create / update ONLY the two requested 'serveur' accounts cleanly & idempotently
--    with bcrypt hashes compatible with public.login_with_identifier / app_credentials.
do $$
declare
  v_spec record;
  v_existing public.profiles;
  v_profile_id uuid;
  v_mgr_count_before int;
  v_mgr_count_after int;
  v_dup_count int;
begin
  if exists (select 1 from pg_namespace where nspname = 'extensions') then
    perform set_config('search_path', 'public, extensions', true);
  end if;

  select count(*) into v_mgr_count_before
  from public.profiles
  where lower(trim(role)) in ('super_admin', 'restaurateur');

  for v_spec in
    select * from (
      values
        ('serveur-tiptop',    'Serveur TIPTOP',    'tiptop-lubumbashi-mx7xcm2a', 'Tiptop 2000'),
        ('serveur-rocomamas', 'Serveur RocoMamas', 'rocomamas-lubumbashi',       'Rocomama 2000')
    ) as t(username, full_name, restaurant_id, raw_password)
  loop
    select count(*) into v_dup_count
    from public.profiles
    where lower(trim(username)) = lower(trim(v_spec.username));

    if v_dup_count > 1 then
      raise exception 'Doublon détecté sur username "%" dans public.profiles.', v_spec.username;
    end if;

    select *
      into v_existing
    from public.profiles
    where lower(trim(username)) = lower(trim(v_spec.username))
    limit 1;

    if found then
      if lower(trim(v_existing.role)) in ('super_admin', 'restaurateur') then
        raise exception 'Collision de sécurité : l''identifiant "%" appartient déjà à un compte % existant.', v_spec.username, v_existing.role;
      end if;

      v_profile_id := v_existing.id;

      update public.profiles
      set full_name = v_spec.full_name,
          role = 'serveur',
          restaurant_id = v_spec.restaurant_id,
          is_active = true,
          updated_at = now()
      where id = v_profile_id;
    else
      insert into public.profiles (
        id, username, full_name, email, role, restaurant_id, is_active
      )
      values (
        gen_random_uuid(),
        lower(trim(v_spec.username)),
        v_spec.full_name,
        '',
        'serveur',
        v_spec.restaurant_id,
        true
      )
      returning id into v_profile_id;
    end if;

    insert into public.app_credentials (profile_id, password_hash, updated_at)
    values (
      v_profile_id,
      crypt(v_spec.raw_password, gen_salt('bf', 10)),
      now()
    )
    on conflict (profile_id) do update
      set password_hash = excluded.password_hash,
          updated_at = now();

    delete from public.auth_attempts
    where attempt_key = lower(trim(v_spec.username));

    if not exists (
      select 1
      from public.profiles p
      join public.app_credentials c on c.profile_id = p.id
      where p.id = v_profile_id
        and lower(trim(p.username)) = lower(trim(v_spec.username))
        and p.role = 'serveur'
        and p.restaurant_id = v_spec.restaurant_id
        and p.is_active = true
        and crypt(v_spec.raw_password, c.password_hash) = c.password_hash
    ) then
      raise exception 'Échec de vérification du compte serveur "%".', v_spec.username;
    end if;
  end loop;

  select count(*) into v_mgr_count_after
  from public.profiles
  where lower(trim(role)) in ('super_admin', 'restaurateur');

  if v_mgr_count_after <> v_mgr_count_before then
    raise exception 'Incohérence de sécurité : le nombre de comptes super_admin/restaurateur a changé.';
  end if;
end
$$;

commit;
