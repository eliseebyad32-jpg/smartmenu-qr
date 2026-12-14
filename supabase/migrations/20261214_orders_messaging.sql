-- SMARTMENU QR — Table Orders & Restaurateur Messaging (RocoMamas & TIPTOP)
-- Non-destructive & idempotent migration: preserves all existing restaurants, accounts,
-- categories, menu items, prices, and RLS isolation rules.

create table if not exists public.restaurant_orders (
  id uuid primary key default gen_random_uuid(),
  restaurant_id text not null references public.restaurants(id) on delete cascade,
  table_number text not null check (char_length(trim(table_number)) between 1 and 40),
  items jsonb not null default '[]'::jsonb,
  total_fc numeric(12, 0) not null check (total_fc >= 0),
  is_read boolean not null default false,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_restaurant_orders_rest_created
  on public.restaurant_orders (restaurant_id, created_at desc);

create index if not exists idx_restaurant_orders_rest_unread
  on public.restaurant_orders (restaurant_id, is_read, created_at desc);

-- Server-authoritative public table order placement (no client account required).
-- Prices, item names, and availability are resolved strictly from public.menu_items
-- scoped to p_restaurant_id so untrusted clients cannot forge prices or cross tenants.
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
    is_read
  )
  values (
    v_rest_id,
    v_table,
    v_normalized_items,
    v_total_fc,
    false
  )
  returning * into v_saved;

  return to_jsonb(v_saved);
end;
$$;

-- Strictly scoped order listing for the authorized restaurateur (or Super Admin)
create or replace function public.list_restaurant_orders(
  p_restaurant_id text,
  p_session_token text default null,
  p_limit int default 100
)
returns setof public.restaurant_orders
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_rest_id text := trim(coalesce(p_restaurant_id, ''));
  v_limit int := least(greatest(coalesce(p_limit, 100), 1), 200);
begin
  if v_rest_id = '' then
    raise exception 'Établissement requis.';
  end if;

  if not (
    public.is_super_admin_actor(p_session_token)
    or public.owns_restaurant_actor(v_rest_id, p_session_token)
  ) then
    raise exception 'Permission denied: restaurant orders are isolated per owner';
  end if;

  return query
    select *
    from public.restaurant_orders
    where restaurant_id = v_rest_id
    order by created_at desc
    limit v_limit;
end;
$$;

-- Strictly scoped read-status update for a single order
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
    or public.owns_restaurant_actor(v_rest_id, p_session_token)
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

-- Strictly scoped bulk mark-as-read for one restaurant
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
    or public.owns_restaurant_actor(v_rest_id, p_session_token)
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

-- ROW LEVEL SECURITY & PRIVILEGES (Strict isolation: customers cannot read any orders)
alter table public.restaurant_orders enable row level security;

revoke all on public.restaurant_orders from public, anon;
grant select, update on public.restaurant_orders to authenticated;

grant execute on function public.place_table_order(text, text, jsonb) to anon, authenticated;
grant execute on function public.list_restaurant_orders(text, text, int) to anon, authenticated;
grant execute on function public.mark_restaurant_order_read(uuid, boolean, text) to anon, authenticated;
grant execute on function public.mark_all_restaurant_orders_read(text, text) to anon, authenticated;

drop policy if exists "Owners or super admin view own restaurant orders" on public.restaurant_orders;
create policy "Owners or super admin view own restaurant orders"
  on public.restaurant_orders for select
  to authenticated
  using (public.is_super_admin() or public.owns_restaurant(restaurant_id));

drop policy if exists "Owners or super admin update own restaurant orders" on public.restaurant_orders;
create policy "Owners or super admin update own restaurant orders"
  on public.restaurant_orders for update
  to authenticated
  using (public.is_super_admin() or public.owns_restaurant(restaurant_id))
  with check (public.is_super_admin() or public.owns_restaurant(restaurant_id));

-- Enable Supabase Realtime events for authenticated restaurant owners (RLS-filtered)
do $$
begin
  execute 'alter publication supabase_realtime add table public.restaurant_orders';
exception
  when duplicate_object then null;
  when undefined_object then null;
end
$$;
