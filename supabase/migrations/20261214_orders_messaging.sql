-- SMARTMENU QR — Table Orders, Order Tracking, History & Sales Analytics (RocoMamas & TIPTOP)
-- Non-destructive & idempotent migration: preserves all existing restaurants, accounts,
-- categories, menu items, prices, orders, and RLS isolation rules.

create extension if not exists "pgcrypto";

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

-- Non-destructive column upgrades if restaurant_orders already existed from an earlier run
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

-- Server-authoritative public table order placement (no client account required).
-- Prices, item names, and availability are resolved strictly from public.menu_items
-- scoped to p_restaurant_id so untrusted clients cannot forge prices or cross tenants.
-- Generates a 192-bit cryptographic tracking_token returned only to the order creator.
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

-- Strictly scoped order listing (history + live inbox) for the authorized restaurateur or Super Admin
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

-- Strictly scoped order workflow status update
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
    or public.owns_restaurant_actor(v_rest_id, p_session_token)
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

-- Strictly scoped read-only customer order tracking lookup.
-- Only the holder of BOTH the exact order UUID and its 192-bit tracking_token can view that single order.
-- Never exposes other customers' orders and never grants write/status-change capability.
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

-- Optional server-side Realtime Broadcast trigger on status change to the secret order-tracking channel.
-- Fails silently if realtime.send is unavailable so order status updates always commit cleanly.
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

-- ROW LEVEL SECURITY & PRIVILEGES (Strict isolation: customers cannot read restaurant_orders directly)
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
