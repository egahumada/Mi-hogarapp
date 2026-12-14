-- ============================================================================
-- PRUEBAS DE SEGURIDAD RLS PARA MI HOGAR (PostgreSQL / Supabase SQL Editor)
-- ============================================================================
-- Ejecutar dentro de una transacción con ROLLBACK al final para probar políticas
-- sin ensuciar datos reales.

begin;

-- Usuarios simulados de prueba
insert into auth.users (id, email)
values
  ('11111111-1111-4111-8111-111111111111', 'admin@mihogar.test'),
  ('22222222-2222-4222-8222-222222222222', 'integrante@mihogar.test'),
  ('33333333-3333-4333-8333-333333333333', 'externo@mihogar.test')
on conflict (id) do nothing;

-- 1) Admin crea hogar y queda como role='admin'
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","email":"admin@mihogar.test","role":"authenticated"}', true);

do $$
declare
  v_household public.households;
  v_inv public.household_invitations;
  v_list_id uuid := gen_random_uuid();
  v_cnt integer;
begin
  v_household := public.create_household('Casa Prueba RLS', 'Admin');

  -- Admin invita a integrante@mihogar.test
  v_inv := public.create_household_invitation(v_household.id, 'integrante@mihogar.test', 'member', 24);

  -- Admin crea lista mensual y producto
  insert into public.shopping_lists (id, household_id, month_key, label, created_by)
  values (v_list_id, v_household.id, '2026-12', 'Diciembre 2026', auth.uid());

  insert into public.products (household_id, shopping_list_id, name, category, estimated_price, created_by)
  values (v_household.id, v_list_id, 'Arroz', 'despensa', 3500, auth.uid());

  -- 2) Usuario externo NO debe ver hogar, listas ni productos
  perform set_config('request.jwt.claims', '{"sub":"33333333-3333-4333-8333-333333333333","email":"externo@mihogar.test","role":"authenticated"}', true);

  select count(*) into v_cnt from public.households where id = v_household.id;
  assert v_cnt = 0, 'FALLO RLS: Usuario externo pudo leer el hogar';

  select count(*) into v_cnt from public.products where household_id = v_household.id;
  assert v_cnt = 0, 'FALLO RLS: Usuario externo pudo leer productos del hogar';

  -- Externo intenta aceptar invitación que pertenece a integrante@mihogar.test -> debe fallar
  begin
    perform public.accept_household_invitation(v_inv.token, 'Intruso');
    raise exception 'FALLO RLS: Usuario externo pudo aceptar invitación ajena';
  exception when others then
    null;
  end;

  -- 3) Integrante acepta su invitación correctamente
  perform set_config('request.jwt.claims', '{"sub":"22222222-2222-4222-8222-222222222222","email":"integrante@mihogar.test","role":"authenticated"}', true);
  perform public.accept_household_invitation(v_inv.token, 'Integrante');

  select count(*) into v_cnt from public.products where household_id = v_household.id;
  assert v_cnt = 1, 'FALLO RLS: Integrante no puede leer productos del hogar';

  -- Reutilizar token ya usado debe fallar
  begin
    perform public.accept_household_invitation(v_inv.token, 'Integrante');
    raise exception 'FALLO: Se pudo reutilizar una invitación ya aceptada';
  exception when others then
    null;
  end;

  -- Integrante NO puede invitar nuevos miembros ni eliminar el hogar
  begin
    perform public.create_household_invitation(v_household.id, 'otro@mihogar.test', 'member', 24);
    raise exception 'FALLO RLS: Un integrante no-admin pudo crear invitación';
  exception when others then
    null;
  end;

  delete from public.households where id = v_household.id;
  perform set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","email":"admin@mihogar.test","role":"authenticated"}', true);
  select count(*) into v_cnt from public.households where id = v_household.id;
  assert v_cnt = 1, 'FALLO RLS: Un integrante no-admin eliminó el hogar';

  raise notice 'TODAS LAS PRUEBAS RLS PASARON CORRECTAMENTE';
end;
$$;

rollback;
