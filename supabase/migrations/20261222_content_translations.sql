-- ============================================================================
-- SMARTMENU QR — Phase 2 : Traductions dynamiques des menus (15 langues)
--
-- Migration idempotente, additive & strictement non destructive :
--   - Ne modifie AUCUNE colonne ni donnée existante dans restaurants,
--     categories, menu_items, profiles, app_credentials ou restaurant_orders.
--   - Stocke les 13 langues cibles traduites automatiquement via Gemini
--     (FR et EN restent la source officielle saisie par le gérant).
--   - Isolation stricte par restaurant_id garantie par RLS + RPCs securisées.
--   - Ne déclenche jamais de traduction côté client à l'ouverture d'un menu.
--
-- Exécution : Supabase Dashboard → SQL Editor → Coller et exécuter.
-- ============================================================================

begin;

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
  provider text not null default 'none',
  model text not null default 'none',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint content_translations_entity_field_lang_key unique (entity_type, entity_id, field_name, lang),
  constraint content_translations_restaurant_required_check check (
    entity_type = 'category' or restaurant_id is not null
  )
);

-- Indexes for fast per-restaurant menu lookup & incremental hash checks
create index if not exists idx_content_translations_restaurant_lang
  on public.content_translations (restaurant_id, lang);

create index if not exists idx_content_translations_entity_lookup
  on public.content_translations (entity_type, entity_id, field_name);

create index if not exists idx_content_translations_global_categories
  on public.content_translations (entity_id, lang)
  where restaurant_id is null and entity_type = 'category';

-- Automatic updated_at maintenance
create or replace function public.touch_content_translations_updated_at()
returns trigger
language plpgsql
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

-- Enable Row Level Security
alter table public.content_translations enable row level security;

-- Explicit table grants
grant select on public.content_translations to anon, authenticated;
grant insert, update, delete on public.content_translations to authenticated;

-- RLS POLICIES: strictly scoped by restaurant_id & role (never serveur, never anon write)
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

drop policy if exists "Owners or super admin manage own translations" on public.content_translations;
create policy "Owners or super admin manage own translations"
  on public.content_translations for all
  using (
    public.is_super_admin()
    or (restaurant_id is not null and public.owns_restaurant(restaurant_id))
  )
  with check (
    public.is_super_admin()
    or (restaurant_id is not null and public.owns_restaurant(restaurant_id))
  );

-- Helper: reject placeholder-only strings (dashes, dots, empty)
create or replace function public.is_valid_translation_text(p_text text)
returns boolean
language sql
immutable
as $$
  select p_text is not null
    and char_length(trim(p_text)) > 0
    and char_length(p_text) <= 4000
    and trim(p_text) not in ('-', '--', '—', '–', '...', '…', 'N/A', 'n/a', 'null', 'undefined');
$$;

-- RPC: Read all stored translations for one restaurant (+ optional global shared categories)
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

-- RPC: Upsert validated translations (supports both Supabase Auth JWT & app_sessions token)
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
    v_provider := coalesce(nullif(trim(coalesce(v_row->>'provider', '')), ''), 'none');
    v_model := coalesce(nullif(trim(coalesce(v_row->>'model', '')), ''), 'none');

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

    -- Authorization check per row (serveur is strictly rejected by owns_restaurant_actor)
    if v_rest_id is null then
      if v_entity_type <> 'category' or not v_is_admin then
        raise exception 'Permission denied: only super_admin can manage global category translations';
      end if;
    else
      if not (v_is_admin or public.owns_restaurant_actor(v_rest_id, p_session_token)) then
        raise exception 'Permission denied for restaurant %', v_rest_id;
      end if;
    end if;

    -- Verify entity truly belongs to v_rest_id (prevents cross-restaurant pollution)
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

-- RPC: Delete translations for a removed dish or category (enforces strict ownership)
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
    and entity_id = v_clean_id;
end;
$$;

grant execute on function public.list_restaurant_content_translations(text, boolean) to anon, authenticated;
grant execute on function public.upsert_content_translations(jsonb, text) to anon, authenticated;
grant execute on function public.delete_entity_content_translations(text, text, text) to anon, authenticated;

-- Diagnostic query (safe, read-only) to verify table creation after running migration:
-- select restaurant_id, entity_type, lang, count(*)
-- from public.content_translations
-- group by restaurant_id, entity_type, lang
-- order by restaurant_id nulls first, entity_type, lang;

commit;
