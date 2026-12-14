-- ============================================================================
-- MI HOGAR — ETAPA 2: ESQUEMA FAMILIAR EN SUPABASE (PostgreSQL + RLS + Realtime)
-- ============================================================================
-- Compatible con la estructura de Etapa 1 y preparado para múltiples hogares
-- por usuario, roles (admin / member), invitaciones con token seguro y
-- sincronización en tiempo real.

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. TABLAS PRINCIPALES
-- ----------------------------------------------------------------------------

create table if not exists public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 80),
  created_by uuid references auth.users(id) on delete set null not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.household_members (
  id uuid primary key default gen_random_uuid(),
  household_id uuid references public.households(id) on delete cascade not null,
  user_id uuid references auth.users(id) on delete cascade not null,
  email text not null,
  display_name text not null default '',
  role text not null default 'member' check (role in ('admin', 'member')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (household_id, user_id)
);

create table if not exists public.household_invitations (
  id uuid primary key default gen_random_uuid(),
  household_id uuid references public.households(id) on delete cascade not null,
  invited_email text not null,
  role text not null default 'member' check (role in ('admin', 'member')),
  token text not null unique,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'revoked', 'expired')),
  expires_at timestamptz not null,
  accepted_by uuid references auth.users(id) on delete set null,
  accepted_at timestamptz,
  created_by uuid references auth.users(id) on delete set null not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.shopping_lists (
  id uuid primary key default gen_random_uuid(),
  household_id uuid references public.households(id) on delete cascade not null,
  month_key text not null check (month_key ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  label text not null,
  status text not null default 'active' check (status in ('active', 'closed')),
  notes text not null default '',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz,
  unique (household_id, month_key)
);

create table if not exists public.budgets (
  id uuid primary key default gen_random_uuid(),
  household_id uuid references public.households(id) on delete cascade not null,
  shopping_list_id uuid references public.shopping_lists(id) on delete cascade not null unique,
  total_budget integer not null default 0 check (total_budget >= 0),
  category_budgets jsonb not null default '{"despensa":0,"carnes":0,"aseo_hogar":0,"feria_verduras":0,"cuidado_personal":0}'::jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  household_id uuid references public.households(id) on delete cascade not null,
  shopping_list_id uuid references public.shopping_lists(id) on delete cascade not null,
  name text not null check (char_length(trim(name)) between 1 and 120),
  category text not null check (category in ('despensa', 'carnes', 'aseo_hogar', 'feria_verduras', 'cuidado_personal')),
  quantity numeric(10, 2) not null default 1 check (quantity > 0),
  unit text not null default 'un',
  estimated_price integer not null default 0 check (estimated_price >= 0),
  actual_price integer check (actual_price is null or actual_price >= 0),
  status text not null default 'pending' check (status in ('pending', 'purchased')),
  notes text not null default '',
  version integer not null default 1,
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  purchased_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  purchased_at timestamptz
);

create table if not exists public.monthly_history (
  id uuid primary key default gen_random_uuid(),
  household_id uuid references public.households(id) on delete cascade not null,
  shopping_list_id uuid references public.shopping_lists(id) on delete cascade not null unique,
  month_key text not null check (month_key ~ '^\d{4}-(0[1-9]|1[0-2])$'),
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
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  saved_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 2. ÍNDICES Y RESTRICCIONES DE UNICIDAD
-- ----------------------------------------------------------------------------

create index if not exists idx_household_members_user on public.household_members(user_id);
create index if not exists idx_household_members_household on public.household_members(household_id);

create index if not exists idx_invitations_household on public.household_invitations(household_id);
create index if not exists idx_invitations_email on public.household_invitations(lower(invited_email));
create unique index if not exists uq_invitations_pending_email
  on public.household_invitations(household_id, lower(invited_email))
  where status = 'pending';

create index if not exists idx_shopping_lists_household_month on public.shopping_lists(household_id, month_key desc);
create index if not exists idx_budgets_household_list on public.budgets(household_id, shopping_list_id);
create index if not exists idx_products_household_list on public.products(household_id, shopping_list_id);
create index if not exists idx_products_list_category on public.products(shopping_list_id, category);
create index if not exists idx_monthly_history_household_month on public.monthly_history(household_id, month_key desc);

-- ----------------------------------------------------------------------------
-- 3. FUNCIONES AUXILIARES Y TRIGGERS DE INTEGRIDAD
-- ----------------------------------------------------------------------------

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.bump_product_version()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  if tg_op = 'UPDATE' then
    new.version = coalesce(old.version, 1) + 1;
  end if;
  return new;
end;
$$;

-- Evita referencias cruzadas entre hogares distintos (shopping_list_id vs household_id)
create or replace function public.validate_shopping_list_household()
returns trigger
language plpgsql
as $$
declare
  list_household uuid;
begin
  select household_id into list_household
  from public.shopping_lists
  where id = new.shopping_list_id;

  if list_household is null then
    raise exception 'La lista mensual indicada no existe.';
  end if;

  if list_household <> new.household_id then
    raise exception 'El registro no puede pertenecer a un hogar distinto al de su lista mensual.';
  end if;

  return new;
end;
$$;

-- Marca en la transacción que el hogar se está eliminando para permitir la cascada en household_members
create or replace function public.mark_household_deleting()
returns trigger
language plpgsql
as $$
begin
  perform set_config('mi_hogar.deleting_household', old.id::text, true);
  return old;
end;
$$;

-- Protege al último administrador de ser degradado o eliminado por error
create or replace function public.prevent_last_admin_removal()
returns trigger
language plpgsql
as $$
declare
  remaining_admins integer;
begin
  if tg_op = 'DELETE'
     and current_setting('mi_hogar.deleting_household', true) = old.household_id::text then
    return old;
  end if;

  if (tg_op = 'DELETE' and old.role = 'admin')
     or (tg_op = 'UPDATE' and old.role = 'admin' and new.role <> 'admin') then
    select count(*) into remaining_admins
    from public.household_members
    where household_id = old.household_id
      and role = 'admin'
      and id <> old.id;

    if remaining_admins = 0 then
      raise exception 'Debe permanecer al menos un administrador en el hogar.';
    end if;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_households_updated on public.households;
create trigger trg_households_updated
  before update on public.households
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_households_before_delete on public.households;
create trigger trg_households_before_delete
  before delete on public.households
  for each row execute function public.mark_household_deleting();

drop trigger if exists trg_members_updated on public.household_members;
create trigger trg_members_updated
  before update on public.household_members
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_members_last_admin on public.household_members;
create trigger trg_members_last_admin
  before update or delete on public.household_members
  for each row execute function public.prevent_last_admin_removal();

drop trigger if exists trg_invitations_updated on public.household_invitations;
create trigger trg_invitations_updated
  before update on public.household_invitations
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_lists_updated on public.shopping_lists;
create trigger trg_lists_updated
  before update on public.shopping_lists
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_budgets_updated on public.budgets;
create trigger trg_budgets_updated
  before update on public.budgets
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_budgets_household_check on public.budgets;
create trigger trg_budgets_household_check
  before insert or update on public.budgets
  for each row execute function public.validate_shopping_list_household();

drop trigger if exists trg_products_version on public.products;
create trigger trg_products_version
  before insert or update on public.products
  for each row execute function public.bump_product_version();

drop trigger if exists trg_products_household_check on public.products;
create trigger trg_products_household_check
  before insert or update on public.products
  for each row execute function public.validate_shopping_list_household();

drop trigger if exists trg_history_updated on public.monthly_history;
create trigger trg_history_updated
  before update on public.monthly_history
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_history_household_check on public.monthly_history;
create trigger trg_history_household_check
  before insert or update on public.monthly_history
  for each row execute function public.validate_shopping_list_household();

-- ----------------------------------------------------------------------------
-- 4. FUNCIONES DE SEGURIDAD RLS Y RPCs DEL HOGAR
-- ----------------------------------------------------------------------------

create or replace function public.is_household_member(target_household_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.household_members hm
    where hm.household_id = target_household_id
      and hm.user_id = auth.uid()
  );
$$;

create or replace function public.is_household_admin(target_household_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.household_members hm
    where hm.household_id = target_household_id
      and hm.user_id = auth.uid()
      and hm.role = 'admin'
  );
$$;

-- Crea un hogar y registra atómicamente al creador como administrador
create or replace function public.create_household(p_name text, p_display_name text default '')
returns public.households
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_household public.households;
  v_clean_name text := trim(coalesce(p_name, ''));
begin
  if v_uid is null then
    raise exception 'Debes iniciar sesión para crear un hogar.';
  end if;

  if char_length(v_clean_name) = 0 then
    raise exception 'El nombre del hogar es obligatorio.';
  end if;

  insert into public.households (name, created_by)
  values (v_clean_name, v_uid)
  returning * into v_household;

  insert into public.household_members (household_id, user_id, email, display_name, role, created_by)
  values (v_household.id, v_uid, v_email, trim(coalesce(p_display_name, '')), 'admin', v_uid);

  return v_household;
end;
$$;

-- Crea una invitación con token criptográfico seguro (solo administrador)
create or replace function public.create_household_invitation(
  p_household_id uuid,
  p_invited_email text,
  p_role text default 'member',
  p_expires_hours integer default 168
)
returns public.household_invitations
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(trim(coalesce(p_invited_email, '')));
  v_role text := case when p_role = 'admin' then 'admin' else 'member' end;
  v_hours integer := greatest(1, least(coalesce(p_expires_hours, 168), 720));
  v_inv public.household_invitations;
begin
  if v_uid is null then
    raise exception 'Autenticación requerida.';
  end if;

  if not public.is_household_admin(p_household_id) then
    raise exception 'Solo un administrador del hogar puede invitar integrantes.';
  end if;

  if v_email = '' or position('@' in v_email) = 0 then
    raise exception 'Ingresa un correo electrónico válido.';
  end if;

  if exists (
    select 1 from public.household_members hm
    where hm.household_id = p_household_id and lower(hm.email) = v_email
  ) then
    raise exception 'Ese correo ya pertenece a este hogar.';
  end if;

  -- Marca como expiradas las invitaciones previas vencidas del mismo correo
  update public.household_invitations
  set status = 'expired'
  where household_id = p_household_id
    and lower(invited_email) = v_email
    and status = 'pending'
    and expires_at <= now();

  if exists (
    select 1 from public.household_invitations
    where household_id = p_household_id
      and lower(invited_email) = v_email
      and status = 'pending'
  ) then
    raise exception 'Ya existe una invitación pendiente vigente para ese correo.';
  end if;

  insert into public.household_invitations (
    household_id,
    invited_email,
    role,
    token,
    status,
    expires_at,
    created_by
  )
  values (
    p_household_id,
    v_email,
    v_role,
    encode(gen_random_bytes(24), 'hex'),
    'pending',
    now() + make_interval(hours => v_hours),
    v_uid
  )
  returning * into v_inv;

  return v_inv;
end;
$$;

-- Acepta una invitación validando token, vigencia, estado y correo autenticado
create or replace function public.accept_household_invitation(p_token text, p_display_name text default '')
returns public.households
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_inv public.household_invitations;
  v_household public.households;
begin
  if v_uid is null then
    raise exception 'Debes iniciar sesión para aceptar la invitación.';
  end if;

  select * into v_inv
  from public.household_invitations
  where token = trim(coalesce(p_token, ''))
  for update;

  if v_inv.id is null then
    raise exception 'Invitación no encontrada.';
  end if;

  if v_inv.status = 'revoked' then
    raise exception 'Esta invitación fue revocada por el administrador.';
  end if;

  if v_inv.status = 'accepted' then
    raise exception 'Esta invitación ya fue utilizada.';
  end if;

  if v_inv.expires_at <= now() or v_inv.status = 'expired' then
    update public.household_invitations set status = 'expired' where id = v_inv.id;
    raise exception 'Esta invitación está vencida.';
  end if;

  if lower(v_inv.invited_email) <> v_email then
    raise exception 'Esta invitación corresponde al correo %.', v_inv.invited_email;
  end if;

  insert into public.household_members (household_id, user_id, email, display_name, role, created_by)
  values (v_inv.household_id, v_uid, v_email, trim(coalesce(p_display_name, '')), v_inv.role, v_inv.created_by)
  on conflict (household_id, user_id) do nothing;

  update public.household_invitations
  set status = 'accepted',
      accepted_by = v_uid,
      accepted_at = now()
  where id = v_inv.id;

  select * into v_household from public.households where id = v_inv.household_id;
  return v_household;
end;
$$;

-- ----------------------------------------------------------------------------
-- 5. POLÍTICAS ROW LEVEL SECURITY (RLS)
-- ----------------------------------------------------------------------------

alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.household_invitations enable row level security;
alter table public.shopping_lists enable row level security;
alter table public.budgets enable row level security;
alter table public.products enable row level security;
alter table public.monthly_history enable row level security;

-- households
drop policy if exists "Members read own households" on public.households;
create policy "Members read own households"
  on public.households for select
  using (public.is_household_member(id) or created_by = auth.uid());

drop policy if exists "Authenticated users create households" on public.households;
create policy "Authenticated users create households"
  on public.households for insert
  with check (auth.uid() is not null and created_by = auth.uid());

drop policy if exists "Admins update households" on public.households;
create policy "Admins update households"
  on public.households for update
  using (public.is_household_admin(id))
  with check (public.is_household_admin(id));

drop policy if exists "Admins delete households" on public.households;
create policy "Admins delete households"
  on public.households for delete
  using (public.is_household_admin(id));

-- household_members
drop policy if exists "Members view household roster" on public.household_members;
create policy "Members view household roster"
  on public.household_members for select
  using (public.is_household_member(household_id));

drop policy if exists "Admins manage household members insert" on public.household_members;
create policy "Admins manage household members insert"
  on public.household_members for insert
  with check (public.is_household_admin(household_id));

drop policy if exists "Admins manage household members update" on public.household_members;
create policy "Admins manage household members update"
  on public.household_members for update
  using (public.is_household_admin(household_id))
  with check (public.is_household_admin(household_id));

drop policy if exists "Admins remove members or user leaves" on public.household_members;
create policy "Admins remove members or user leaves"
  on public.household_members for delete
  using (public.is_household_admin(household_id) or user_id = auth.uid());

-- household_invitations
drop policy if exists "Admins or invitee view invitations" on public.household_invitations;
create policy "Admins or invitee view invitations"
  on public.household_invitations for select
  using (
    public.is_household_admin(household_id)
    or (
      lower(invited_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      and status = 'pending'
    )
  );

drop policy if exists "Admins create invitations" on public.household_invitations;
create policy "Admins create invitations"
  on public.household_invitations for insert
  with check (public.is_household_admin(household_id) and created_by = auth.uid());

drop policy if exists "Admins update invitations" on public.household_invitations;
create policy "Admins update invitations"
  on public.household_invitations for update
  using (public.is_household_admin(household_id))
  with check (public.is_household_admin(household_id));

drop policy if exists "Admins delete invitations" on public.household_invitations;
create policy "Admins delete invitations"
  on public.household_invitations for delete
  using (public.is_household_admin(household_id));

-- shopping_lists
drop policy if exists "Household members manage shopping_lists" on public.shopping_lists;
create policy "Household members manage shopping_lists"
  on public.shopping_lists for all
  using (public.is_household_member(household_id))
  with check (public.is_household_member(household_id));

-- budgets
drop policy if exists "Household members manage budgets" on public.budgets;
create policy "Household members manage budgets"
  on public.budgets for all
  using (public.is_household_member(household_id))
  with check (public.is_household_member(household_id));

-- products
drop policy if exists "Household members manage products" on public.products;
create policy "Household members manage products"
  on public.products for all
  using (public.is_household_member(household_id))
  with check (public.is_household_member(household_id));

-- monthly_history
drop policy if exists "Household members manage monthly_history" on public.monthly_history;
create policy "Household members manage monthly_history"
  on public.monthly_history for all
  using (public.is_household_member(household_id))
  with check (public.is_household_member(household_id));

-- ----------------------------------------------------------------------------
-- 6. PERMISOS EXPLÍCITOS PARA USUARIOS AUTENTICADOS
-- ----------------------------------------------------------------------------
grant usage on schema public to authenticated;

grant select, insert, update, delete on
  public.households,
  public.household_members,
  public.household_invitations,
  public.shopping_lists,
  public.budgets,
  public.products,
  public.monthly_history
to authenticated;

grant execute on function
  public.is_household_member(uuid),
  public.is_household_admin(uuid),
  public.create_household(text, text),
  public.create_household_invitation(uuid, text, text, integer),
  public.accept_household_invitation(text, text)
to authenticated;

-- ----------------------------------------------------------------------------
-- 7. REALTIME PUBLICATION
-- ----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table
        public.households,
        public.household_members,
        public.household_invitations,
        public.shopping_lists,
        public.budgets,
        public.products,
        public.monthly_history;
    exception when duplicate_object then
      null;
    end;
  end if;
end;
$$;
