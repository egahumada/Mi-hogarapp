// Supabase Edge Function: send-invitation
// Envía correos reales de invitación únicamente si RESEND_API_KEY está configurado
// en los secretos del servidor de Supabase. Nunca simula un envío exitoso.
//
// Despliegue:
//   supabase functions deploy send-invitation
//   supabase secrets set RESEND_API_KEY=re_xxx INVITE_FROM_EMAIL="Mi Hogar <no-reply@tudominio.cl>"

import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Token de sesión requerido.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    const resendKey = Deno.env.get('RESEND_API_KEY') ?? '';
    const fromEmail = Deno.env.get('INVITE_FROM_EMAIL') ?? '';

    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: userData, error: userErr } = await supabase.auth.getUser();
    if (userErr || !userData?.user) {
      return new Response(JSON.stringify({ error: 'Sesión inválida.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { invitationId, appUrl } = await req.json();
    if (!invitationId) {
      return new Response(JSON.stringify({ error: 'invitationId es obligatorio.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // RLS garantiza que solo un admin del hogar puede leer esta invitación
    const { data: inv, error: invErr } = await supabase
      .from('household_invitations')
      .select('id, invited_email, token, status, expires_at, households(name)')
      .eq('id', invitationId)
      .single();

    if (invErr || !inv) {
      return new Response(JSON.stringify({ error: 'Invitación no encontrada o sin permisos.' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (inv.status !== 'pending') {
      return new Response(JSON.stringify({ error: 'La invitación ya no está pendiente.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (!resendKey || !fromEmail) {
      return new Response(
        JSON.stringify({
          emailSent: false,
          reason: 'EMAIL_PROVIDER_NOT_CONFIGURED',
          message:
            'No hay un proveedor de correo configurado en el servidor. Comparte el enlace o código de invitación directamente.',
        }),
        {
          status: 200,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      );
    }

    const cleanBase = String(appUrl || '').replace(/\/+$/, '');
    const inviteLink = `${cleanBase}/?invite=${encodeURIComponent(inv.token)}`;
    const householdName = inv.households?.name || 'Mi Hogar';

    const emailRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [inv.invited_email],
        subject: `Invitación a compartir "${householdName}" en Mi Hogar`,
        html: `
          <h2>Te invitaron a ${householdName} en Mi Hogar</h2>
          <p>Abre el siguiente enlace e inicia sesión con <strong>${inv.invited_email}</strong> para unirte al hogar compartido:</p>
          <p><a href="${inviteLink}">${inviteLink}</a></p>
          <p>Código de invitación: <code>${inv.token}</code></p>
        `,
      }),
    });

    if (!emailRes.ok) {
      const detail = await emailRes.text();
      return new Response(
        JSON.stringify({
          emailSent: false,
          reason: 'EMAIL_SEND_FAILED',
          message: `El proveedor de correo rechazó el envío (${emailRes.status}).`,
          detail,
        }),
        {
          status: 502,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      );
    }

    return new Response(JSON.stringify({ emailSent: true }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err?.message || 'Error interno' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
