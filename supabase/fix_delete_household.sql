-- Parche rápido para permitir eliminar hogares en Supabase (corrige el trigger de último administrador durante ON DELETE CASCADE)
create or replace function public.mark_household_deleting()
returns trigger
language plpgsql
as $$
begin
  perform set_config('mi_hogar.deleting_household', old.id::text, true);
  return old;
end;
$$;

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

drop trigger if exists trg_households_before_delete on public.households;
create trigger trg_households_before_delete
  before delete on public.households
  for each row execute function public.mark_household_deleting();
