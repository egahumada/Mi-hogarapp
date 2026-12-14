/**
 * Servicio de hogares familiares, integrantes e invitaciones sobre Supabase.
 * Toda autorización crítica se valida en PostgreSQL mediante RLS y funciones SECURITY DEFINER.
 */
export class HouseholdService {
  constructor(supabaseClient) {
    this.client = supabaseClient;
  }

  async listMyHouseholds() {
    const user = this.client.getUser();
    if (!user) return [];

    const [households, memberships] = await Promise.all([
      this.client.rest('/households?select=*&order=created_at.asc'),
      this.client.rest(`/household_members?user_id=eq.${encodeURIComponent(user.id)}&select=*`),
    ]);

    const roleByHousehold = new Map(
      (memberships || []).map((m) => [m.household_id, m])
    );

    return (households || []).map((h) => {
      const m = roleByHousehold.get(h.id);
      return {
        ...h,
        myRole: m?.role || (h.created_by === user.id ? 'admin' : 'member'),
        myMemberId: m?.id || null,
      };
    });
  }

  async createHousehold({ name, displayName = '' }) {
    const cleanName = String(name ?? '').trim();
    if (!cleanName) {
      throw new Error('Ingresa un nombre para el hogar.');
    }
    const created = await this.client.rpc('create_household', {
      p_name: cleanName,
      p_display_name: String(displayName ?? '').trim(),
    });
    return created;
  }

  async renameHousehold(householdId, name) {
    const cleanName = String(name ?? '').trim();
    if (!cleanName) {
      throw new Error('El nombre del hogar no puede quedar vacío.');
    }
    const rows = await this.client.rest(
      `/households?id=eq.${encodeURIComponent(householdId)}`,
      {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: { name: cleanName },
      }
    );
    return Array.isArray(rows) ? rows[0] : rows;
  }

  async deleteHousehold(householdId) {
    const rows = await this.client.rest(
      `/households?id=eq.${encodeURIComponent(householdId)}`,
      {
        method: 'DELETE',
        headers: { Prefer: 'return=representation' },
      }
    );
    if (!Array.isArray(rows) || rows.length === 0) {
      throw new Error('No tienes permisos para eliminar este hogar o ya no existe.');
    }
    return rows[0];
  }

  async listMembers(householdId) {
    if (!householdId) return [];
    const rows = await this.client.rest(
      `/household_members?household_id=eq.${encodeURIComponent(householdId)}&select=*&order=created_at.asc`
    );
    return rows || [];
  }

  async updateMemberRole(memberId, role) {
    if (role !== 'admin' && role !== 'member') {
      throw new Error('Rol inválido.');
    }
    const rows = await this.client.rest(
      `/household_members?id=eq.${encodeURIComponent(memberId)}`,
      {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: { role },
      }
    );
    return Array.isArray(rows) ? rows[0] : rows;
  }

  async removeMember(memberId) {
    await this.client.rest(
      `/household_members?id=eq.${encodeURIComponent(memberId)}`,
      { method: 'DELETE' }
    );
  }

  async listInvitations(householdId) {
    if (!householdId) return [];
    const rows = await this.client.rest(
      `/household_invitations?household_id=eq.${encodeURIComponent(householdId)}&select=*&order=created_at.desc`
    );
    return rows || [];
  }

  async listMyPendingInvitations() {
    const user = this.client.getUser();
    if (!user?.email) return [];
    const rows = await this.client.rest(
      `/household_invitations?status=eq.pending&select=*,households(name)&order=created_at.desc`
    );
    const myEmail = user.email.toLowerCase();
    return (rows || []).filter(
      (inv) => String(inv.invited_email || '').toLowerCase() === myEmail
    );
  }

  async createInvitation({ householdId, invitedEmail, role = 'member', expiresHours = 168, appUrl = '' }) {
    const cleanEmail = String(invitedEmail ?? '').trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      throw new Error('Ingresa un correo electrónico válido.');
    }

    const invitation = await this.client.rpc('create_household_invitation', {
      p_household_id: householdId,
      p_invited_email: cleanEmail,
      p_role: role === 'admin' ? 'admin' : 'member',
      p_expires_hours: expiresHours,
    });

    // Intento honesto de envío por Edge Function (nunca simula envío exitoso si no está configurada)
    let emailResult = {
      attempted: false,
      emailSent: false,
      message: 'Comparte el enlace o código de invitación directamente con el integrante.',
    };

    if (appUrl && this.client.isConfigured) {
      emailResult = await this._tryDispatchInviteEmail(invitation.id, appUrl);
    }

    return { invitation, emailResult };
  }

  async _tryDispatchInviteEmail(invitationId, appUrl) {
    try {
      const token = await this.client.ensureValidAccessToken();
      if (!token) {
        return {
          attempted: false,
          emailSent: false,
          message: 'Comparte el enlace o código de invitación directamente.',
        };
      }
      const res = await this.client.fetch(`${this.client.url}/functions/v1/send-invitation`, {
        method: 'POST',
        headers: {
          apikey: this.client.anonKey,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ invitationId, appUrl }),
      });

      if (!res.ok) {
        return {
          attempted: true,
          emailSent: false,
          message:
            'El servicio de correo en el servidor no está desplegado. Comparte el enlace o código de invitación.',
        };
      }

      const data = await res.json();
      return {
        attempted: true,
        emailSent: Boolean(data?.emailSent),
        message:
          data?.message ||
          (data?.emailSent
            ? 'Correo de invitación enviado.'
            : 'Comparte el enlace o código de invitación directamente.'),
      };
    } catch {
      return {
        attempted: true,
        emailSent: false,
        message:
          'No se pudo contactar al servicio de correo. Comparte el enlace o código de invitación.',
      };
    }
  }

  async revokeInvitation(invitationId) {
    const rows = await this.client.rest(
      `/household_invitations?id=eq.${encodeURIComponent(invitationId)}`,
      {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: { status: 'revoked' },
      }
    );
    return Array.isArray(rows) ? rows[0] : rows;
  }

  async acceptInvitation({ token, displayName = '' }) {
    const cleanToken = String(token ?? '').trim();
    if (!cleanToken) {
      throw new Error('Ingresa un código o token de invitación.');
    }
    const household = await this.client.rpc('accept_household_invitation', {
      p_token: cleanToken,
      p_display_name: String(displayName ?? '').trim(),
    });
    return household;
  }
}
