-- ============================================================================
-- SMARTMENU QR — Phase 2 & 3 : Traductions dynamiques (15 langues) +
-- Compteur atomique de quota journalier MyMemory (mode gratuit anonyme, 0 $)
--
-- Migration transactionnelle, idempotente, additive & strictement non destructive :
--   - Ne supprime et ne modifie AUCUNE table, donnée, commande, catégorie, plat,
--     compte ou rôle existant dans restaurants, categories, menu_items,
--     profiles, app_credentials ou restaurant_orders.
--   - Remplace tout recours aux modèles IA payants par MyMemory (mode anonyme
--     gratuit, plafond dur SQL : 4 500 caractères/jour UTC).
--   - Compteur persistant dans PostgreSQL (compatible Vercel serverless &
--     plusieurs instances simultanées) grâce aux verrous transactionnels
--     FOR UPDATE.
--   - Verrous anti-doublon par champ (translation_field_locks) empêchant
--     deux traductions simultanées identiques.
--   - Isolation stricte par restaurant_id garantie par RLS + RPCs securisées.
--   - Aucun accès direct en écriture pour anon/serveur sur content_translations,
--     translation_daily_quota ou translation_field_locks.
--
-- Exécution : Supabase Dashboard → SQL Editor → Coller et exécuter.
-- ============================================================================

begin;

-- 0. Vérification préalable des prérequis du schéma SMARTMENU QR existant
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'extensions') then
    perform set_config('search_path', 'public, extensions', true);
  end if;

  if to_regclass('public.restaurants') is null
     or to_regclass('public.categories') is null
     or to_regclass('public.menu_items') is null
     or to_regclass('public.profiles') is null then
    raise exception 'Schéma SMARTMENU QR incomplet : tables restaurants/categories/menu_items/profiles requises.';
  end if;

  if to_regprocedure('public.is_super_admin()') is null
     or to_regprocedure('public.owns_restaurant(text)') is null
     or to_regprocedure('public.is_super_admin_actor(text)') is null
     or to_regprocedure('public.owns_restaurant_actor(text, text)') is null then
    raise exception 'Fonctions de sécurité prérequises manquantes (is_super_admin / owns_restaurant / *_actor).';
  end if;
end
$$;

-- ============================================================================
-- 1. TABLE DES TRADUCTIONS DYNAMIQUES (public.content_translations)
-- ============================================================================
create table if not exists public.content_translations (
  id uuid primary key default gen_random_uuid(),
  restaurant_id text references public.restaurants(id) on delete cascade,
  entity_type text not null check (entity_type in ('restaurant', 'category', 'menu_item')),
  entity_id text not null,
  field_name text not null check (
    field_name in (
      'name',
      'description',
      'ingredients',
      'country',
      'address',
      'hours',
      'tagline',
      'demo_disclaimer'
    )
  ),
  lang text not null check (
    lang in ('pt', 'zh', 'it', 'es', 'de', 'hi', 'ar', 'nl', 'sv', 'ja', 'tr', 'ru', 'sw')
  ),
  translated_text text not null check (char_length(trim(translated_text)) > 0 and char_length(translated_text) <= 4000),
  source_hash text not null check (char_length(trim(source_hash)) >= 8 and char_length(source_hash) <= 128),
  provider text not null default 'mymemory',
  model text not null default 'mymemory-free-anon',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint content_translations_entity_field_lang_key unique (entity_type, entity_id, field_name, lang),
  constraint content_translations_restaurant_required_check check (
    entity_type = 'category' or restaurant_id is not null
  )
);

-- Mise à jour non destructive des valeurs par défaut si la table existait déjà
alter table public.content_translations
  alter column provider set default 'mymemory';

alter table public.content_translations
  alter column model set default 'mymemory-free-anon';

create index if not exists idx_content_translations_restaurant_lang
  on public.content_translations (restaurant_id, lang);

create index if not exists idx_content_translations_entity_lookup
  on public.content_translations (entity_type, entity_id, field_name);

create index if not exists idx_content_translations_global_categories
  on public.content_translations (entity_id, lang)
  where restaurant_id is null and entity_type = 'category';

create or replace function public.touch_content_translations_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_content_translations_updated_at on public.content_translations;
create trigger trg_content_translations_updated_at
  before update on public.content_translations
  for each row execute function public.touch_content_translations_updated_at();

-- RLS strict : lecture publique active ; AUCUNE écriture directe REST (toutes les mutations
-- passent obligatoirement par les RPCs sécurisées qui valident la propriété de entity_id).
alter table public.content_translations enable row level security;

revoke all on public.content_translations from public, anon, authenticated;
grant select on public.content_translations to anon, authenticated;

drop policy if exists "Owners or super admin manage own translations" on public.content_translations;
drop policy if exists "Public can read translations of active restaurants" on public.content_translations;
create policy "Public can read translations of active restaurants"
  on public.content_translations for select
  using (
    (restaurant_id is null and entity_type = 'category')
    or exists (
      select 1
      from public.restaurants r
      where r.id = content_translations.restaurant_id
        and (
          r.is_active = true
          or public.is_super_admin()
          or public.owns_restaurant(r.id)
        )
    )
  );

-- Validation stricte anti-placeholders et anti-messages d'erreur MyMemory
create or replace function public.is_valid_translation_text(p_text text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select p_text is not null
    and char_length(trim(p_text)) > 0
    and char_length(p_text) <= 4000
    and trim(p_text) not in ('-', '--', '—', '–', '...', '…', 'N/A', 'n/a', 'null', 'undefined')
    and upper(p_text) not like '%MYMEMORY WARNING%'
    and upper(p_text) not like '%YOU USED ALL AVAILABLE FREE TRANSLATIONS%';
$$;

-- ============================================================================
-- 2. COMPTEUR ATOMIQUE DE QUOTA JOURNALIER (public.translation_daily_quota)
--    100 % verrouillé : inaccessible directement via PostgREST/anon/authenticated.
--    Seules les RPCs SECURITY DEFINER peuvent le lire ou le réserver atomiquement.
-- ============================================================================
create table if not exists public.translation_daily_quota (
  provider text not null,
  quota_date date not null,
  daily_limit int not null default 4500 check (daily_limit >= 0 and daily_limit <= 4500),
  used_chars int not null default 0 check (used_chars >= 0),
  request_count int not null default 0 check (request_count >= 0),
  exhausted boolean not null default false,
  exhausted_reason text,
  last_request_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (provider, quota_date)
);

alter table public.translation_daily_quota enable row level security;
revoke all on public.translation_daily_quota from public, anon, authenticated;

-- ============================================================================
-- 3. VERROUS ANTI-DOUBLON EN VOL (public.translation_field_locks)
--    Empêche deux instances Vercel simultanées de traduire le même champ twice.
-- ============================================================================
create table if not exists public.translation_field_locks (
  restaurant_scope text not null,
  entity_type text not null check (entity_type in ('restaurant', 'category', 'menu_item')),
  entity_id text not null,
  field_name text not null,
  source_hash text not null,
  locked_until timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (restaurant_scope, entity_type, entity_id, field_name, source_hash)
);

create index if not exists idx_translation_field_locks_expiry
  on public.translation_field_locks (locked_until);

alter table public.translation_field_locks enable row level security;
revoke all on public.translation_field_locks from public, anon, authenticated;

-- ============================================================================
-- 4. RPCS SÉCURISÉES : LECTURE / ÉCRITURE / SUPPRESSION DES TRADUCTIONS
-- ============================================================================
create or replace function public.list_restaurant_content_translations(
  p_restaurant_id text,
  p_include_global boolean default true
)
returns table (
  restaurant_id text,
  entity_type text,
  entity_id text,
  field_name text,
  lang text,
  translated_text text,
  source_hash text,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_clean_rest_id text := nullif(trim(coalesce(p_restaurant_id, '')), '');
  v_rest_visible boolean := false;
begin
  if v_clean_rest_id is null then
    if not p_include_global then
      return;
    end if;
    return query
      select
        ct.restaurant_id,
        ct.entity_type,
        ct.entity_id,
        ct.field_name,
        ct.lang,
        ct.translated_text,
        ct.source_hash,
        ct.updated_at
      from public.content_translations ct
      where ct.restaurant_id is null
        and ct.entity_type = 'category';
    return;
  end if;

  select exists (
    select 1
    from public.restaurants r
    where r.id = v_clean_rest_id
      and (
        r.is_active = true
        or public.is_super_admin()
        or public.owns_restaurant(r.id)
      )
  ) into v_rest_visible;

  return query
    select
      ct.restaurant_id,
      ct.entity_type,
      ct.entity_id,
      ct.field_name,
      ct.lang,
      ct.translated_text,
      ct.source_hash,
      ct.updated_at
    from public.content_translations ct
    where (
      v_rest_visible
      and ct.restaurant_id = v_clean_rest_id
    )
    or (
      p_include_global
      and ct.restaurant_id is null
      and ct.entity_type = 'category'
    );
end;
$$;

create or replace function public.upsert_content_translations(
  p_rows jsonb,
  p_session_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_row jsonb;
  v_is_admin boolean;
  v_rest_id text;
  v_entity_type text;
  v_entity_id text;
  v_field_name text;
  v_lang text;
  v_text text;
  v_hash text;
  v_provider text;
  v_model text;
  v_entity_rest_id text;
  v_upserted int := 0;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'Invalid payload: p_rows must be a JSON array';
  end if;

  if jsonb_array_length(p_rows) > 1000 then
    raise exception 'Payload too large: max 1000 translation rows per request';
  end if;

  v_is_admin := public.is_super_admin_actor(p_session_token);

  for v_row in select * from jsonb_array_elements(p_rows)
  loop
    v_rest_id := nullif(trim(coalesce(v_row->>'restaurant_id', '')), '');
    v_entity_type := lower(trim(coalesce(v_row->>'entity_type', '')));
    v_entity_id := trim(coalesce(v_row->>'entity_id', ''));
    v_field_name := lower(trim(coalesce(v_row->>'field_name', '')));
    v_lang := lower(trim(coalesce(v_row->>'lang', '')));
    v_text := trim(coalesce(v_row->>'translated_text', ''));
    v_hash := trim(coalesce(v_row->>'source_hash', ''));
    v_provider := lower(coalesce(nullif(trim(coalesce(v_row->>'provider', '')), ''), 'mymemory'));
    v_model := coalesce(nullif(trim(coalesce(v_row->>'model', '')), ''), 'mymemory-free-anon');

    if v_entity_type not in ('restaurant', 'category', 'menu_item') then
      raise exception 'Invalid entity_type: %', v_entity_type;
    end if;

    if v_entity_id = '' then
      raise exception 'Missing entity_id';
    end if;

    if v_field_name not in (
      'name', 'description', 'ingredients', 'country', 'address', 'hours', 'tagline', 'demo_disclaimer'
    ) then
      raise exception 'Invalid field_name: %', v_field_name;
    end if;

    if v_lang not in ('pt', 'zh', 'it', 'es', 'de', 'hi', 'ar', 'nl', 'sv', 'ja', 'tr', 'ru', 'sw') then
      raise exception 'Invalid target language: %', v_lang;
    end if;

    if not public.is_valid_translation_text(v_text) then
      continue;
    end if;

    if char_length(v_hash) < 8 or char_length(v_hash) > 128 then
      raise exception 'Invalid source_hash for %:%', v_entity_type, v_entity_id;
    end if;

    -- Autorisation stricte par ligne : serveur et anon sont rejetés
    if v_rest_id is null then
      if v_entity_type <> 'category' or not v_is_admin then
        raise exception 'Permission denied: only super_admin can manage global category translations';
      end if;
    else
      if not (v_is_admin or public.owns_restaurant_actor(v_rest_id, p_session_token)) then
        raise exception 'Permission denied for restaurant %', v_rest_id;
      end if;
    end if;

    -- Vérification stricte d'appartenance de l'entité (bloque toute pollution inter-restaurants)
    if v_entity_type = 'restaurant' then
      if v_rest_id is null or v_entity_id <> v_rest_id then
        raise exception 'Restaurant translation entity_id must match restaurant_id';
      end if;
      if not exists (select 1 from public.restaurants r where r.id = v_rest_id) then
        raise exception 'Restaurant not found: %', v_rest_id;
      end if;
    elsif v_entity_type = 'menu_item' then
      select m.restaurant_id into v_entity_rest_id
      from public.menu_items m
      where m.id = v_entity_id;
      if not found or v_entity_rest_id is distinct from v_rest_id then
        raise exception 'Menu item % does not belong to restaurant %', v_entity_id, v_rest_id;
      end if;
    elsif v_entity_type = 'category' then
      select c.restaurant_id into v_entity_rest_id
      from public.categories c
      where c.id = v_entity_id;
      if not found then
        raise exception 'Category not found: %', v_entity_id;
      end if;
      if v_entity_rest_id is distinct from v_rest_id then
        raise exception 'Category % does not belong to restaurant %', v_entity_id, coalesce(v_rest_id, 'global');
      end if;
    end if;

    insert into public.content_translations (
      restaurant_id,
      entity_type,
      entity_id,
      field_name,
      lang,
      translated_text,
      source_hash,
      provider,
      model
    )
    values (
      v_rest_id,
      v_entity_type,
      v_entity_id,
      v_field_name,
      v_lang,
      v_text,
      v_hash,
      v_provider,
      v_model
    )
    on conflict (entity_type, entity_id, field_name, lang) do update
      set translated_text = excluded.translated_text,
          source_hash = excluded.source_hash,
          provider = excluded.provider,
          model = excluded.model
      where public.content_translations.restaurant_id is not distinct from excluded.restaurant_id;

    v_upserted := v_upserted + 1;
  end loop;

  return jsonb_build_object('ok', true, 'upserted', v_upserted);
end;
$$;

create or replace function public.delete_entity_content_translations(
  p_entity_type text,
  p_entity_id text,
  p_session_token text default null
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_clean_type text := lower(trim(coalesce(p_entity_type, '')));
  v_clean_id text := trim(coalesce(p_entity_id, ''));
  v_rest_id text;
begin
  if v_clean_type not in ('restaurant', 'category', 'menu_item') or v_clean_id = '' then
    return;
  end if;

  select ct.restaurant_id into v_rest_id
  from public.content_translations ct
  where ct.entity_type = v_clean_type
    and ct.entity_id = v_clean_id
  limit 1;

  if not found then
    return;
  end if;

  if not (
    public.is_super_admin_actor(p_session_token)
    or (v_rest_id is not null and public.owns_restaurant_actor(v_rest_id, p_session_token))
  ) then
    raise exception 'Permission denied';
  end if;

  delete from public.content_translations
  where entity_type = v_clean_type
    and entity_id = v_clean_id
    and restaurant_id is not distinct from v_rest_id;
end;
$$;

-- ============================================================================
-- 5. RPCS ATOMIQUES DE QUOTA JOURNALIER (UTC) & VERROUS ANTI-DOUBLON
-- ============================================================================
create or replace function public.get_translation_quota_status(
  p_provider text default 'mymemory'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_provider text := lower(trim(coalesce(p_provider, 'mymemory')));
  v_today date := (now() at time zone 'UTC')::date;
  v_row public.translation_daily_quota;
  v_default_limit constant int := 4500;
begin
  if v_provider <> 'mymemory' then
    v_provider := 'mymemory';
  end if;

  select * into v_row
  from public.translation_daily_quota
  where provider = v_provider
    and quota_date = v_today;

  if not found then
    return jsonb_build_object(
      'provider', v_provider,
      'quota_date', v_today,
      'daily_limit', v_default_limit,
      'used_chars', 0,
      'remaining_chars', v_default_limit,
      'request_count', 0,
      'exhausted', false,
      'exhausted_reason', null,
      'updated_at', null
    );
  end if;

  return jsonb_build_object(
    'provider', v_row.provider,
    'quota_date', v_row.quota_date,
    'daily_limit', v_row.daily_limit,
    'used_chars', v_row.used_chars,
    'remaining_chars', case
      when v_row.exhausted then 0
      else greatest(0, v_row.daily_limit - v_row.used_chars)
    end,
    'request_count', v_row.request_count,
    'exhausted', v_row.exhausted or v_row.used_chars >= v_row.daily_limit,
    'exhausted_reason', v_row.exhausted_reason,
    'updated_at', v_row.updated_at
  );
end;
$$;

create or replace function public.reserve_translation_quota(
  p_provider text,
  p_char_count int,
  p_daily_limit int default 4500,
  p_restaurant_id text default null,
  p_session_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_provider text := lower(trim(coalesce(p_provider, 'mymemory')));
  v_today date := (now() at time zone 'UTC')::date;
  v_chars int := coalesce(p_char_count, 0);
  -- Plafond dur SQL : impossible de dépasser 4 500 caractères/jour en mode anonyme
  v_effective_limit int := least(greatest(coalesce(p_daily_limit, 4500), 0), 4500);
  v_rest_id text := nullif(trim(coalesce(p_restaurant_id, '')), '');
  v_row public.translation_daily_quota;
begin
  if v_provider <> 'mymemory' then
    raise exception 'Fournisseur de traduction non autorisé : %', v_provider;
  end if;

  -- Seuls Super Admin ou le gérant propriétaire du restaurant ciblé peuvent réserver du quota
  if not (
    public.is_super_admin_actor(p_session_token)
    or (v_rest_id is not null and public.owns_restaurant_actor(v_rest_id, p_session_token))
  ) then
    raise exception 'Permission denied: super_admin or owning restaurateur required';
  end if;

  if v_chars <= 0 then
    return public.get_translation_quota_status(v_provider) || jsonb_build_object('allowed', true);
  end if;

  if v_chars > v_effective_limit then
    return public.get_translation_quota_status(v_provider) || jsonb_build_object('allowed', false);
  end if;

  -- Insertion idempotente de la ligne du jour UTC puis verrou exclusif FOR UPDATE (atomique)
  insert into public.translation_daily_quota (provider, quota_date, daily_limit, used_chars, request_count)
  values (v_provider, v_today, v_effective_limit, 0, 0)
  on conflict (provider, quota_date) do nothing;

  select * into v_row
  from public.translation_daily_quota
  where provider = v_provider
    and quota_date = v_today
  for update;

  -- Ne jamais relever le plafond au-dessus du plafond dur 4 500
  if v_row.daily_limit > v_effective_limit then
    v_row.daily_limit := v_effective_limit;
  end if;

  if v_row.exhausted or (v_row.used_chars + v_chars) > v_effective_limit then
    return jsonb_build_object(
      'allowed', false,
      'provider', v_row.provider,
      'quota_date', v_row.quota_date,
      'daily_limit', v_effective_limit,
      'used_chars', v_row.used_chars,
      'remaining_chars', case
        when v_row.exhausted then 0
        else greatest(0, v_effective_limit - v_row.used_chars)
      end,
      'request_count', v_row.request_count,
      'exhausted', v_row.exhausted or v_row.used_chars >= v_effective_limit,
      'exhausted_reason', v_row.exhausted_reason
    );
  end if;

  update public.translation_daily_quota
  set daily_limit = v_effective_limit,
      used_chars = used_chars + v_chars,
      request_count = request_count + 1,
      last_request_at = now(),
      updated_at = now()
  where provider = v_provider
    and quota_date = v_today
  returning * into v_row;

  return jsonb_build_object(
    'allowed', true,
    'provider', v_row.provider,
    'quota_date', v_row.quota_date,
    'daily_limit', v_row.daily_limit,
    'used_chars', v_row.used_chars,
    'remaining_chars', greatest(0, v_row.daily_limit - v_row.used_chars),
    'request_count', v_row.request_count,
    'exhausted', v_row.exhausted or v_row.used_chars >= v_row.daily_limit,
    'exhausted_reason', v_row.exhausted_reason
  );
end;
$$;

create or replace function public.release_translation_quota(
  p_provider text,
  p_quota_date date,
  p_refund_chars int,
  p_restaurant_id text default null,
  p_session_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_provider text := lower(trim(coalesce(p_provider, 'mymemory')));
  v_rest_id text := nullif(trim(coalesce(p_restaurant_id, '')), '');
  v_refund int := greatest(0, coalesce(p_refund_chars, 0));
  v_row public.translation_daily_quota;
begin
  if v_provider <> 'mymemory' then
    raise exception 'Fournisseur de traduction non autorisé : %', v_provider;
  end if;

  if not (
    public.is_super_admin_actor(p_session_token)
    or (v_rest_id is not null and public.owns_restaurant_actor(v_rest_id, p_session_token))
  ) then
    raise exception 'Permission denied';
  end if;

  if p_quota_date is null or v_refund = 0 then
    return public.get_translation_quota_status(v_provider);
  end if;

  update public.translation_daily_quota
  set used_chars = greatest(0, used_chars - v_refund),
      request_count = greatest(0, request_count - 1),
      updated_at = now()
  where provider = v_provider
    and quota_date = p_quota_date
    and exhausted = false
  returning * into v_row;

  return public.get_translation_quota_status(v_provider);
end;
$$;

create or replace function public.mark_translation_quota_exhausted(
  p_provider text,
  p_reason text default 'Quota MyMemory atteint (arrêt immédiat)',
  p_restaurant_id text default null,
  p_session_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_provider text := lower(trim(coalesce(p_provider, 'mymemory')));
  v_today date := (now() at time zone 'UTC')::date;
  v_rest_id text := nullif(trim(coalesce(p_restaurant_id, '')), '');
  v_reason text := left(trim(coalesce(p_reason, 'Quota MyMemory atteint')), 240);
begin
  if v_provider <> 'mymemory' then
    raise exception 'Fournisseur de traduction non autorisé : %', v_provider;
  end if;

  if not (
    public.is_super_admin_actor(p_session_token)
    or (v_rest_id is not null and public.owns_restaurant_actor(v_rest_id, p_session_token))
  ) then
    raise exception 'Permission denied';
  end if;

  insert into public.translation_daily_quota (
    provider, quota_date, daily_limit, used_chars, request_count, exhausted, exhausted_reason, last_request_at, updated_at
  )
  values (
    v_provider, v_today, 4500, 4500, 1, true, v_reason, now(), now()
  )
  on conflict (provider, quota_date) do update
    set exhausted = true,
        exhausted_reason = v_reason,
        updated_at = now();

  return public.get_translation_quota_status(v_provider);
end;
$$;

create or replace function public.acquire_translation_field_lock(
  p_restaurant_id text,
  p_entity_type text,
  p_entity_id text,
  p_field_name text,
  p_source_hash text,
  p_ttl_seconds int default 90,
  p_session_token text default null
)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_rest_id text := nullif(trim(coalesce(p_restaurant_id, '')), '');
  v_scope text := coalesce(v_rest_id, '__global__');
  v_entity_type text := lower(trim(coalesce(p_entity_type, '')));
  v_entity_id text := trim(coalesce(p_entity_id, ''));
  v_field_name text := lower(trim(coalesce(p_field_name, '')));
  v_hash text := trim(coalesce(p_source_hash, ''));
  v_ttl int := least(greatest(coalesce(p_ttl_seconds, 90), 15), 300);
  v_inserted int := 0;
begin
  if not (
    public.is_super_admin_actor(p_session_token)
    or (v_rest_id is not null and public.owns_restaurant_actor(v_rest_id, p_session_token))
  ) then
    raise exception 'Permission denied';
  end if;

  -- Nettoyer les verrous expirés
  delete from public.translation_field_locks
  where locked_until <= now();

  insert into public.translation_field_locks (
    restaurant_scope, entity_type, entity_id, field_name, source_hash, locked_until
  )
  values (
    v_scope, v_entity_type, v_entity_id, v_field_name, v_hash, now() + make_interval(secs => v_ttl)
  )
  on conflict (restaurant_scope, entity_type, entity_id, field_name, source_hash) do nothing;

  get diagnostics v_inserted = row_count;
  return v_inserted = 1;
end;
$$;

create or replace function public.release_translation_field_lock(
  p_restaurant_id text,
  p_entity_type text,
  p_entity_id text,
  p_field_name text,
  p_source_hash text,
  p_session_token text default null
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_rest_id text := nullif(trim(coalesce(p_restaurant_id, '')), '');
  v_scope text := coalesce(v_rest_id, '__global__');
begin
  if not (
    public.is_super_admin_actor(p_session_token)
    or (v_rest_id is not null and public.owns_restaurant_actor(v_rest_id, p_session_token))
  ) then
    raise exception 'Permission denied';
  end if;

  delete from public.translation_field_locks
  where restaurant_scope = v_scope
    and entity_type = lower(trim(coalesce(p_entity_type, '')))
    and entity_id = trim(coalesce(p_entity_id, ''))
    and field_name = lower(trim(coalesce(p_field_name, '')))
    and source_hash = trim(coalesce(p_source_hash, ''));
end;
$$;

-- Privilèges explicites (les fonctions internes vérifient toutes RBAC + propriété restaurant)
revoke all on function public.list_restaurant_content_translations(text, boolean) from public;
revoke all on function public.upsert_content_translations(jsonb, text) from public;
revoke all on function public.delete_entity_content_translations(text, text, text) from public;
revoke all on function public.get_translation_quota_status(text) from public;
revoke all on function public.reserve_translation_quota(text, int, int, text, text) from public;
revoke all on function public.release_translation_quota(text, date, int, text, text) from public;
revoke all on function public.mark_translation_quota_exhausted(text, text, text, text) from public;
revoke all on function public.acquire_translation_field_lock(text, text, text, text, text, int, text) from public;
revoke all on function public.release_translation_field_lock(text, text, text, text, text, text) from public;

grant execute on function public.list_restaurant_content_translations(text, boolean) to anon, authenticated;
grant execute on function public.upsert_content_translations(jsonb, text) to anon, authenticated;
grant execute on function public.delete_entity_content_translations(text, text, text) to anon, authenticated;
grant execute on function public.get_translation_quota_status(text) to anon, authenticated;
grant execute on function public.reserve_translation_quota(text, int, int, text, text) to anon, authenticated;
grant execute on function public.release_translation_quota(text, date, int, text, text) to anon, authenticated;
grant execute on function public.mark_translation_quota_exhausted(text, text, text, text) to anon, authenticated;
grant execute on function public.acquire_translation_field_lock(text, text, text, text, text, int, text) to anon, authenticated;
grant execute on function public.release_translation_field_lock(text, text, text, text, text, text) to anon, authenticated;

-- Requêtes de vérification en lecture seule après exécution :
-- select public.get_translation_quota_status('mymemory');
-- select restaurant_id, entity_type, lang, count(*)
-- from public.content_translations
-- group by restaurant_id, entity_type, lang
-- order by restaurant_id nulls first, entity_type, lang;

commit;
