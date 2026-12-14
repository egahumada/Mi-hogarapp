-- ============================================================================
-- MI HOGAR — ETAPA 5: AMPLIACIÓN DEL COMPARADOR INTELIGENTE MULTIFUENTE
-- ============================================================================
-- Script idempotente que amplía Etapa 3 (comparator_schema.sql) sin alterar
-- ni eliminar las tablas de hogares, compras, despensa o boletas.

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. AMPLIAR SUPERMERCADOS Y FUENTES DE INFORMACIÓN
-- ----------------------------------------------------------------------------

do $$
declare
  c_name text;
begin
  if to_regclass('public.supermarkets') is not null then
    for c_name in
      select conname
      from pg_constraint
      where conrelid = 'public.supermarkets'::regclass
        and contype = 'c'
        and pg_get_constraintdef(oid) ilike '%code%'
    loop
      execute format('alter table public.supermarkets drop constraint if exists %I', c_name);
    end loop;

    alter table public.supermarkets
      add constraint supermarkets_code_check
      check (code in ('lider', 'tottus', 'jumbo', 'santa_isabel', 'unimarc', 'acuenta', 'feria_libre', 'other_store'));

    insert into public.supermarkets (code, name, country, website_url, is_active)
    values
      ('jumbo', 'Jumbo Chile', 'CL', 'https://www.jumbo.cl', true),
      ('santa_isabel', 'Santa Isabel', 'CL', 'https://www.santaisabel.cl', true),
      ('unimarc', 'Unimarc', 'CL', 'https://www.unimarc.cl', true),
      ('acuenta', 'SuperBodega aCuenta', 'CL', 'https://www.acuenta.cl', true),
      ('feria_libre', 'Feria Libre / Vega', 'CL', '', true),
      ('other_store', 'Otro comercio', 'CL', '', true)
    on conflict (code) do update
      set name = excluded.name,
          website_url = excluded.website_url;
  end if;
end;
$$;

do $$
declare
  c_name text;
begin
  if to_regclass('public.price_sources') is not null then
    for c_name in
      select conname
      from pg_constraint
      where conrelid = 'public.price_sources'::regclass
        and contype = 'c'
        and pg_get_constraintdef(oid) ilike '%source_type%'
    loop
      execute format('alter table public.price_sources drop constraint if exists %I', c_name);
    end loop;

    alter table public.price_sources
      add constraint price_sources_type_check
      check (source_type in ('open_prices_api', 'official_api', 'partner_feed', 'household_receipt', 'public_dataset', 'observatory_reference'));

    insert into public.price_sources (code, name, source_type, base_url, is_authorized, requires_backend_proxy, notes)
    values
      ('odepa_consumidor', 'ODEPA Chile (Precios al Consumidor)', 'public_dataset', 'https://datos.odepa.gob.cl/dataset/precios-consumidor', true, false, 'Datos abiertos oficiales de supermercados, ferias libres y panaderías por región.'),
      ('sernac_observatorio', 'SERNAC (Observatorio de Precios)', 'observatory_reference', 'https://www.sernac.cl/portal/617/w3-propertyvalue-21061.html', true, false, 'Referencia informativa oficial de canastas; sin API REST abierta por producto.')
    on conflict (code) do update
      set name = excluded.name,
          source_type = excluded.source_type,
          base_url = excluded.base_url,
          notes = excluded.notes;
  end if;
end;
$$;

-- ----------------------------------------------------------------------------
-- 2. PROCEDENCIA, NIVEL DE COINCIDENCIA Y REGIÓN EN PRECIOS E HISTORIAL
-- ----------------------------------------------------------------------------

alter table public.product_prices
  add column if not exists match_level text not null default 'exact',
  add column if not exists result_type text not null default 'published_real',
  add column if not exists region_name text not null default '',
  add column if not exists commune_name text not null default '',
  add column if not exists custom_store_name text not null default '';

alter table public.price_history
  add column if not exists match_level text not null default 'exact',
  add column if not exists result_type text not null default 'published_real',
  add column if not exists region_name text not null default '',
  add column if not exists commune_name text not null default '',
  add column if not exists custom_store_name text not null default '';

-- ----------------------------------------------------------------------------
-- 3. REFERENCIAS REGIONALES (ODEPA / DATOS PÚBLICOS)
-- ----------------------------------------------------------------------------

create table if not exists public.regional_price_references (
  id uuid primary key default gen_random_uuid(),
  source_code text not null default 'odepa_consumidor',
  region_id text not null default '',
  region_name text not null default '',
  sector_name text not null default '',
  point_type text not null default 'Feria libre',
  product_name text not null check (char_length(trim(product_name)) between 1 and 180),
  category text not null default 'despensa' check (
    category in ('despensa', 'carnes', 'aseo_hogar', 'feria_verduras', 'cuidado_personal')
  ),
  unit_label text not null default '$/kilo',
  min_price_clp integer not null default 0 check (min_price_clp >= 0),
  max_price_clp integer not null default 0 check (max_price_clp >= 0),
  avg_price_clp integer not null default 0 check (avg_price_clp >= 0),
  period_start date,
  period_end date,
  fetched_at timestamptz not null default now(),
  unique (source_code, region_id, sector_name, point_type, product_name, period_end)
);

create index if not exists idx_regional_refs_product on public.regional_price_references(lower(product_name));
create index if not exists idx_regional_refs_region on public.regional_price_references(region_id, period_end desc);

alter table public.regional_price_references enable row level security;

drop policy if exists "Authenticated read regional_price_references" on public.regional_price_references;
create policy "Authenticated read regional_price_references"
  on public.regional_price_references for select
  using (auth.uid() is not null);

grant select on public.regional_price_references to authenticated;
