-- ============================================================================
-- MI HOGAR — ETAPA 4: DESPENSA INTELIGENTE, BOLETAS Y FERIA Y VERDURAS
-- ============================================================================
-- Script idempotente y seguro sobre datos existentes:
-- 1. Migra registros históricos con categoría 'ropa' hacia 'feria_verduras' sin perder datos.
-- 2. Crea tablas public.pantry_items, public.receipts y public.receipt_items.
-- 3. Configura índices, triggers, RLS por hogar, permisos y Supabase Realtime.

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. MIGRACIÓN SEGURA DE CATEGORÍA: 'ropa' -> 'feria_verduras'
-- ----------------------------------------------------------------------------

-- 1a. Tabla public.products: reemplazar restricción check y migrar filas existentes
do $$
declare
  c_name text;
begin
  for c_name in
    select conname
    from pg_constraint
    where conrelid = 'public.products'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%category%'
  loop
    execute format('alter table public.products drop constraint if exists %I', c_name);
  end loop;
end;
$$;

update public.products
set category = 'feria_verduras'
where category = 'ropa';

alter table public.products
  add constraint products_category_check
  check (category in ('despensa', 'carnes', 'aseo_hogar', 'feria_verduras', 'cuidado_personal'));

-- 1b. Tabla public.budgets: migrar saldo JSONB de 'ropa' hacia 'feria_verduras'
update public.budgets
set category_budgets = (
  (category_budgets - 'ropa')
  || jsonb_build_object(
       'feria_verduras',
       coalesce((category_budgets->>'feria_verduras')::integer, 0)
       + case when coalesce((category_budgets->>'feria_verduras')::integer, 0) = 0
              then coalesce((category_budgets->>'ropa')::integer, 0)
              else 0
         end
     )
)
where category_budgets ? 'ropa';

alter table public.budgets
  alter column category_budgets
  set default '{"despensa":0,"carnes":0,"aseo_hogar":0,"feria_verduras":0,"cuidado_personal":0}'::jsonb;

-- 1c. Tabla public.monthly_history: migrar arreglo JSONB categories sin perder acumulados
update public.monthly_history mh
set categories = (
  select coalesce(
    jsonb_agg(
      case
        when elem->>'id' = 'ropa' then
          elem
          || jsonb_build_object('id', 'feria_verduras', 'label', 'Feria y Verduras')
        else elem
      end
    ),
    '[]'::jsonb
  )
  from jsonb_array_elements(mh.categories) as elem
)
where exists (
  select 1
  from jsonb_array_elements(mh.categories) as elem
  where elem->>'id' = 'ropa'
);

-- 1d. Tabla public.catalog_products (si existe Etapa 3): migrar 'ropa' -> 'feria_verduras'
do $$
declare
  c_name text;
begin
  if to_regclass('public.catalog_products') is not null then
    for c_name in
      select conname
      from pg_constraint
      where conrelid = 'public.catalog_products'::regclass
        and contype = 'c'
        and pg_get_constraintdef(oid) ilike '%category%'
    loop
      execute format('alter table public.catalog_products drop constraint if exists %I', c_name);
    end loop;

    update public.catalog_products
    set category = 'feria_verduras'
    where category = 'ropa';

    alter table public.catalog_products
      add constraint catalog_products_category_check
      check (category in ('despensa', 'carnes', 'aseo_hogar', 'feria_verduras', 'cuidado_personal'));
  end if;
end;
$$;

-- ----------------------------------------------------------------------------
-- 2. DESPENSA INTELIGENTE (INVENTARIO POR HOGAR)
-- ----------------------------------------------------------------------------

create table if not exists public.pantry_items (
  id uuid primary key default gen_random_uuid(),
  household_id uuid references public.households(id) on delete cascade not null,
  name text not null check (char_length(trim(name)) between 1 and 120),
  category text not null default 'despensa' check (
    category in ('frutas_verduras', 'carnes', 'lacteos', 'despensa', 'congelados', 'bebidas', 'aseo', 'otros')
  ),
  brand text not null default '',
  quantity numeric(10, 2) not null default 1 check (quantity >= 0),
  unit text not null default 'un',
  min_stock integer not null default 1 check (min_stock >= 0),
  expiration_date date,
  notes text not null default '',
  version integer not null default 1,
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_pantry_household on public.pantry_items(household_id);
create index if not exists idx_pantry_household_cat on public.pantry_items(household_id, category);
create index if not exists idx_pantry_household_exp on public.pantry_items(household_id, expiration_date);

drop trigger if exists trg_pantry_items_version on public.pantry_items;
create trigger trg_pantry_items_version
  before update on public.pantry_items
  for each row execute function public.bump_product_version();

-- ----------------------------------------------------------------------------
-- 3. ESCÁNER DE BOLETAS (HISTORIAL DE COMPRAS FAMILIAR)
-- ----------------------------------------------------------------------------

create table if not exists public.receipts (
  id uuid primary key default gen_random_uuid(),
  household_id uuid references public.households(id) on delete cascade not null,
  shopping_list_id uuid references public.shopping_lists(id) on delete set null,
  supermarket text not null default 'Otro supermercado',
  supermarket_code text not null default 'other',
  receipt_date date not null default current_date,
  total_clp integer not null default 0 check (total_clp >= 0),
  item_count integer not null default 0 check (item_count >= 0),
  ocr_engine text not null default 'manual',
  raw_text text not null default '',
  applied_to_shopping boolean not null default false,
  applied_to_pantry boolean not null default false,
  notes text not null default '',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.receipt_items (
  id uuid primary key default gen_random_uuid(),
  receipt_id uuid references public.receipts(id) on delete cascade not null,
  household_id uuid references public.households(id) on delete cascade not null,
  name text not null check (char_length(trim(name)) between 1 and 160),
  category text not null default 'despensa' check (
    category in ('despensa', 'carnes', 'aseo_hogar', 'feria_verduras', 'cuidado_personal')
  ),
  quantity integer not null default 1 check (quantity > 0),
  unit text not null default 'un',
  price_clp integer not null default 0 check (price_clp >= 0),
  matched_product_id uuid references public.products(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_receipts_household_date on public.receipts(household_id, receipt_date desc);
create index if not exists idx_receipt_items_receipt on public.receipt_items(receipt_id);
create index if not exists idx_receipt_items_household on public.receipt_items(household_id);

drop trigger if exists trg_receipts_updated on public.receipts;
create trigger trg_receipts_updated
  before update on public.receipts
  for each row execute function public.touch_updated_at();

-- ----------------------------------------------------------------------------
-- 4. SEGURIDAD RLS Y PERMISOS
-- ----------------------------------------------------------------------------

alter table public.pantry_items enable row level security;
alter table public.receipts enable row level security;
alter table public.receipt_items enable row level security;

drop policy if exists "Household members manage pantry_items" on public.pantry_items;
create policy "Household members manage pantry_items"
  on public.pantry_items for all
  using (public.is_household_member(household_id))
  with check (public.is_household_member(household_id));

drop policy if exists "Household members manage receipts" on public.receipts;
create policy "Household members manage receipts"
  on public.receipts for all
  using (public.is_household_member(household_id))
  with check (public.is_household_member(household_id));

drop policy if exists "Household members manage receipt_items" on public.receipt_items;
create policy "Household members manage receipt_items"
  on public.receipt_items for all
  using (public.is_household_member(household_id))
  with check (public.is_household_member(household_id));

grant select, insert, update, delete on
  public.pantry_items,
  public.receipts,
  public.receipt_items
to authenticated;

-- ----------------------------------------------------------------------------
-- 5. SUPABASE REALTIME
-- ----------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table
        public.pantry_items,
        public.receipts,
        public.receipt_items;
    exception when duplicate_object then
      null;
    end;
  end if;
end;
$$;
