-- ============================================================================
-- MI HOGAR — ETAPA 3: COMPARADOR DE PRECIOS (LÍDER Y TOTTUS)
-- ============================================================================
-- Agrega las tablas del comparador sin modificar ni eliminar las tablas
-- existentes de Etapa 1 y Etapa 2.

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. SUPERMERCADOS Y FUENTES DE INFORMACIÓN
-- ----------------------------------------------------------------------------

create table if not exists public.supermarkets (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code in ('lider', 'tottus')),
  name text not null,
  country text not null default 'CL',
  website_url text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.price_sources (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  source_type text not null check (source_type in ('open_prices_api', 'official_api', 'partner_feed', 'household_receipt')),
  base_url text not null default '',
  is_authorized boolean not null default true,
  requires_backend_proxy boolean not null default false,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Semilla de metadatos iniciales (sin precios ficticios)
insert into public.supermarkets (code, name, country, website_url, is_active)
values
  ('lider', 'Líder Chile', 'CL', 'https://www.lider.cl', true),
  ('tottus', 'Tottus Chile', 'CL', 'https://www.tottus.cl', true)
on conflict (code) do update
  set name = excluded.name,
      website_url = excluded.website_url;

insert into public.price_sources (code, name, source_type, base_url, is_authorized, requires_backend_proxy, notes)
values
  ('open_prices_off', 'Open Prices (Open Food Facts)', 'open_prices_api', 'https://prices.openfoodfacts.org/api/v1', true, false, 'Fuente abierta comunitaria CC0/ODbL con boletas y etiquetas reales.'),
  ('household_observed', 'Registro real del hogar', 'household_receipt', '', true, false, 'Precios reales observados en tienda o boleta por integrantes del hogar.'),
  ('lider_official_pending', 'Líder Chile (API oficial / partner)', 'official_api', 'https://www.lider.cl', false, true, 'Integración pendiente: requiere acceso oficial/partner autorizado.'),
  ('tottus_official_pending', 'Tottus Chile (API oficial / partner)', 'official_api', 'https://www.tottus.cl', false, true, 'Integración pendiente: requiere acceso oficial/partner autorizado.')
on conflict (code) do update
  set name = excluded.name,
      source_type = excluded.source_type,
      base_url = excluded.base_url,
      notes = excluded.notes;

-- ----------------------------------------------------------------------------
-- 2. CATÁLOGO DE PRODUCTOS, PRECIOS CONSULTADOS E HISTORIAL
-- ----------------------------------------------------------------------------

create table if not exists public.catalog_products (
  id uuid primary key default gen_random_uuid(),
  household_id uuid references public.households(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 160),
  brand text not null default '',
  category text not null default 'despensa' check (category in ('despensa', 'carnes', 'aseo_hogar', 'feria_verduras', 'cuidado_personal')),
  barcode text not null default '',
  format_label text not null default '',
  net_content numeric(10, 3) check (net_content is null or net_content > 0),
  content_unit text not null default 'un' check (content_unit in ('kg', 'g', 'L', 'ml', 'un')),
  image_url text not null default '',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.product_prices (
  id uuid primary key default gen_random_uuid(),
  catalog_product_id uuid references public.catalog_products(id) on delete cascade not null,
  supermarket_id uuid references public.supermarkets(id) on delete cascade not null,
  source_id uuid references public.price_sources(id) on delete restrict not null,
  household_id uuid references public.households(id) on delete cascade,
  price_clp integer not null check (price_clp > 0),
  regular_price_clp integer check (regular_price_clp is null or regular_price_clp > 0),
  promo_conditions text not null default '',
  channel text not null default 'in_store' check (channel in ('online', 'in_store')),
  price_tier text not null default 'regular' check (price_tier in ('regular', 'offer', 'loyalty_card')),
  product_url text not null default '',
  fetched_at timestamptz not null default now(),
  valid_until timestamptz,
  is_current boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.price_history (
  id uuid primary key default gen_random_uuid(),
  catalog_product_id uuid references public.catalog_products(id) on delete cascade not null,
  supermarket_id uuid references public.supermarkets(id) on delete cascade not null,
  source_id uuid references public.price_sources(id) on delete restrict not null,
  household_id uuid references public.households(id) on delete cascade,
  price_clp integer not null check (price_clp > 0),
  channel text not null default 'in_store' check (channel in ('online', 'in_store')),
  price_tier text not null default 'regular' check (price_tier in ('regular', 'offer', 'loyalty_card')),
  promo_conditions text not null default '',
  product_url text not null default '',
  recorded_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);

-- ----------------------------------------------------------------------------
-- 3. ÍNDICES Y TRIGGERS
-- ----------------------------------------------------------------------------

create index if not exists idx_catalog_products_household on public.catalog_products(household_id);
create index if not exists idx_catalog_products_barcode on public.catalog_products(barcode) where barcode <> '';
create index if not exists idx_catalog_products_name on public.catalog_products(lower(name));

create index if not exists idx_product_prices_product_store on public.product_prices(catalog_product_id, supermarket_id, is_current);
create index if not exists idx_product_prices_household on public.product_prices(household_id, fetched_at desc);
create index if not exists idx_price_history_product_date on public.price_history(catalog_product_id, recorded_at desc);
create index if not exists idx_price_history_household on public.price_history(household_id, recorded_at desc);

drop trigger if exists trg_supermarkets_updated on public.supermarkets;
create trigger trg_supermarkets_updated
  before update on public.supermarkets
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_price_sources_updated on public.price_sources;
create trigger trg_price_sources_updated
  before update on public.price_sources
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_catalog_products_updated on public.catalog_products;
create trigger trg_catalog_products_updated
  before update on public.catalog_products
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_product_prices_updated on public.product_prices;
create trigger trg_product_prices_updated
  before update on public.product_prices
  for each row execute function public.touch_updated_at();

-- ----------------------------------------------------------------------------
-- 4. ROW LEVEL SECURITY (RLS)
-- ----------------------------------------------------------------------------

alter table public.supermarkets enable row level security;
alter table public.price_sources enable row level security;
alter table public.catalog_products enable row level security;
alter table public.product_prices enable row level security;
alter table public.price_history enable row level security;

-- Supermercados y fuentes: lectura pública para usuarios autenticados
drop policy if exists "Authenticated read supermarkets" on public.supermarkets;
create policy "Authenticated read supermarkets"
  on public.supermarkets for select
  using (auth.uid() is not null);

drop policy if exists "Authenticated read price_sources" on public.price_sources;
create policy "Authenticated read price_sources"
  on public.price_sources for select
  using (auth.uid() is not null);

-- catalog_products: registros globales solo lectura; registros del hogar gestionados por integrantes
drop policy if exists "Read global or household catalog_products" on public.catalog_products;
create policy "Read global or household catalog_products"
  on public.catalog_products for select
  using (
    (household_id is null and auth.uid() is not null)
    or (household_id is not null and public.is_household_member(household_id))
  );

drop policy if exists "Members insert household catalog_products" on public.catalog_products;
create policy "Members insert household catalog_products"
  on public.catalog_products for insert
  with check (household_id is not null and public.is_household_member(household_id));

drop policy if exists "Members update household catalog_products" on public.catalog_products;
create policy "Members update household catalog_products"
  on public.catalog_products for update
  using (household_id is not null and public.is_household_member(household_id))
  with check (household_id is not null and public.is_household_member(household_id));

drop policy if exists "Members delete household catalog_products" on public.catalog_products;
create policy "Members delete household catalog_products"
  on public.catalog_products for delete
  using (household_id is not null and public.is_household_member(household_id));

-- product_prices
drop policy if exists "Read global or household product_prices" on public.product_prices;
create policy "Read global or household product_prices"
  on public.product_prices for select
  using (
    (household_id is null and auth.uid() is not null)
    or (household_id is not null and public.is_household_member(household_id))
  );

drop policy if exists "Members insert household product_prices" on public.product_prices;
create policy "Members insert household product_prices"
  on public.product_prices for insert
  with check (household_id is not null and public.is_household_member(household_id));

drop policy if exists "Members update household product_prices" on public.product_prices;
create policy "Members update household product_prices"
  on public.product_prices for update
  using (household_id is not null and public.is_household_member(household_id))
  with check (household_id is not null and public.is_household_member(household_id));

drop policy if exists "Members delete household product_prices" on public.product_prices;
create policy "Members delete household product_prices"
  on public.product_prices for delete
  using (household_id is not null and public.is_household_member(household_id));

-- price_history
drop policy if exists "Read global or household price_history" on public.price_history;
create policy "Read global or household price_history"
  on public.price_history for select
  using (
    (household_id is null and auth.uid() is not null)
    or (household_id is not null and public.is_household_member(household_id))
  );

drop policy if exists "Members insert household price_history" on public.price_history;
create policy "Members insert household price_history"
  on public.price_history for insert
  with check (household_id is not null and public.is_household_member(household_id));

-- Permisos explícitos para usuarios autenticados
grant select on public.supermarkets, public.price_sources to authenticated;
grant select, insert, update, delete on
  public.catalog_products,
  public.product_prices,
  public.price_history
to authenticated;
