-- Esquema de base de datos para futura migración de Mi Hogar a Supabase (PostgreSQL)
-- Mantiene paridad 1:1 con los modelos de IndexedDB en src/data/types.js

create extension if not exists "pgcrypto";

create table if not exists public.monthly_lists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade not null,
  month_key text not null check (month_key ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  label text not null,
  budget integer not null default 0 check (budget >= 0),
  category_budgets jsonb not null default '{"despensa":0,"carnes":0,"aseo_hogar":0,"ropa":0,"cuidado_personal":0}'::jsonb,
  status text not null default 'active' check (status in ('active', 'closed')),
  notes text default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz,
  unique (user_id, month_key)
);

create table if not exists public.shopping_products (
  id uuid primary key default gen_random_uuid(),
  month_id uuid references public.monthly_lists(id) on delete cascade not null,
  user_id uuid references auth.users(id) on delete cascade not null,
  name text not null,
  category text not null check (category in ('despensa', 'carnes', 'aseo_hogar', 'ropa', 'cuidado_personal')),
  quantity numeric(10, 2) not null default 1 check (quantity > 0),
  unit text not null default 'un',
  estimated_price integer not null default 0 check (estimated_price >= 0),
  actual_price integer check (actual_price is null or actual_price >= 0),
  status text not null default 'pending' check (status in ('pending', 'purchased')),
  notes text default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  purchased_at timestamptz
);

create table if not exists public.monthly_snapshots (
  id uuid primary key,
  month_id uuid references public.monthly_lists(id) on delete cascade not null unique,
  user_id uuid references auth.users(id) on delete cascade not null,
  month_key text not null,
  label text not null,
  budget integer not null default 0,
  spent_real integer not null default 0,
  pending_estimated integer not null default 0,
  available_balance integer not null default 0,
  projected_balance integer not null default 0,
  savings_vs_estimated integer not null default 0,
  item_count integer not null default 0,
  purchased_count integer not null default 0,
  pending_count integer not null default 0,
  categories jsonb not null default '[]'::jsonb,
  saved_at timestamptz not null default now()
);

-- Row Level Security (RLS)
alter table public.monthly_lists enable row level security;
alter table public.shopping_products enable row level security;
alter table public.monthly_snapshots enable row level security;

create policy "Users manage own monthly lists"
  on public.monthly_lists for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "Users manage own shopping products"
  on public.shopping_products for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "Users manage own monthly snapshots"
  on public.monthly_snapshots for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
