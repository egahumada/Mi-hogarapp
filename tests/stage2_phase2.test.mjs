import test from 'node:test';
import assert from 'node:assert/strict';

import { SupabaseClient } from '../src/data/supabase-client.js';
import { HouseholdService } from '../src/data/household-service.js';
import { startMockSupabaseServer } from './mock-supabase-server.mjs';

function memStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

test('Fase 2: Households, multi-household, roles, invitations, and RLS enforcement', async () => {
  const mock = startMockSupabaseServer({ emailConfigured: false });
  const baseUrl = await mock.start();
  const anonKey = 'public-anon-key-12345678901234567890';

  try {
    const adminClient = new SupabaseClient({ url: baseUrl, anonKey, storageImpl: memStorage() });
    const memberClient = new SupabaseClient({ url: baseUrl, anonKey, storageImpl: memStorage() });
    const outsiderClient = new SupabaseClient({ url: baseUrl, anonKey, storageImpl: memStorage() });

    await adminClient.signUp({ email: 'admin@casa.cl', password: 'secret123', displayName: 'Enzo' });
    await memberClient.signUp({ email: 'pareja@casa.cl', password: 'secret123', displayName: 'Camila' });
    await outsiderClient.signUp({ email: 'ajeno@otro.cl', password: 'secret123', displayName: 'Externo' });

    const adminSvc = new HouseholdService(adminClient);
    const memberSvc = new HouseholdService(memberClient);
    const outsiderSvc = new HouseholdService(outsiderClient);

    // 1. Admin creates 2 households (supports multiple households per user)
    const hh1 = await adminSvc.createHousehold({ name: 'Casa Principal', displayName: 'Enzo' });
    const hh2 = await adminSvc.createHousehold({ name: 'Depto Playa', displayName: 'Enzo' });
    assert.equal(hh1.created_by, adminClient.getUser().id);

    const adminHouseholds = await adminSvc.listMyHouseholds();
    assert.equal(adminHouseholds.length, 2);
    assert.equal(adminHouseholds[0].myRole, 'admin');

    // 2. Admin invites pareja@casa.cl; Edge Function honestly reports emailSent: false when unconfigured
    const { invitation, emailResult } = await adminSvc.createInvitation({
      householdId: hh1.id,
      invitedEmail: 'pareja@casa.cl',
      role: 'member',
      appUrl: 'https://egahumada.github.io/Mi-hogarapp/',
    });
    assert.ok(invitation.token.length >= 32);
    assert.equal(emailResult.emailSent, false);

    // 3. Outsider cannot accept invitation meant for pareja@casa.cl
    await assert.rejects(
      () => outsiderSvc.acceptInvitation({ token: invitation.token, displayName: 'Intruso' }),
      /corresponde al correo/i
    );

    // 4. Invitee sees pending invitation and accepts it
    const pendingList = await memberSvc.listMyPendingInvitations();
    assert.equal(pendingList.length, 1);

    const joined = await memberSvc.acceptInvitation({
      token: invitation.token,
      displayName: 'Camila',
    });
    assert.equal(joined.id, hh1.id);

    // Reusing accepted token must fail
    await assert.rejects(
      () => memberSvc.acceptInvitation({ token: invitation.token }),
      /ya fue utilizada/i
    );

    // 5. Both see household & members; outsider sees nothing
    const members = await memberSvc.listMembers(hh1.id);
    assert.equal(members.length, 2);

    const outsiderHouseholds = await outsiderSvc.listMyHouseholds();
    assert.equal(outsiderHouseholds.length, 0);
    const outsiderMembers = await outsiderSvc.listMembers(hh1.id);
    assert.equal(outsiderMembers.length, 0);

    // 6. Regular member CANNOT invite, rename/delete household, or change roles
    await assert.rejects(
      () =>
        memberSvc.createInvitation({
          householdId: hh1.id,
          invitedEmail: 'tercero@casa.cl',
          role: 'member',
        }),
      /administrador/i
    );

    await assert.rejects(
      () => memberSvc.deleteHousehold(hh1.id),
      /administradores/i
    );

    const adminMemberRow = members.find((m) => m.role === 'admin');
    await assert.rejects(
      () => memberSvc.updateMemberRole(adminMemberRow.id, 'member'),
      /administradores/i
    );

    // 7. Revoked & expired invitations cannot be accepted
    const { invitation: revInv } = await adminSvc.createInvitation({
      householdId: hh1.id,
      invitedEmail: 'ajeno@otro.cl',
      role: 'member',
    });
    await adminSvc.revokeInvitation(revInv.id);
    await assert.rejects(
      () => outsiderSvc.acceptInvitation({ token: revInv.token }),
      /revocada/i
    );

    const { invitation: expInv } = await adminSvc.createInvitation({
      householdId: hh1.id,
      invitedEmail: 'vencido@otro.cl',
      role: 'member',
      expiresHours: -1, // already expired
    });
    // Force expired user email check
    const expClient = new SupabaseClient({ url: baseUrl, anonKey, storageImpl: memStorage() });
    await expClient.signUp({ email: 'vencido@otro.cl', password: 'secret123' });
    const expSvc = new HouseholdService(expClient);
    await assert.rejects(
      () => expSvc.acceptInvitation({ token: expInv.token }),
      /vencida/i
    );

    // 8. Admin CAN delete household (hh2)
    await adminSvc.deleteHousehold(hh2.id);
    const remainingHouseholds = await adminSvc.listMyHouseholds();
    assert.equal(remainingHouseholds.some((h) => h.id === hh2.id), false);
  } finally {
    await mock.stop();
  }
});
