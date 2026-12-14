// Supabase Edge Function: fetch-supermarket-prices
// Proxy autorizado del lado servidor para consultar APIs oficiales o feeds de partners
// autorizados de Líder Chile y Tottus Chile.
// NUNCA hace scraping no autorizado ni evade protecciones WAF/anti-bot.
//
// Variables de entorno opcionales en Supabase Secrets:
//   LIDER_PARTNER_FEED_URL, LIDER_PARTNER_API_KEY
//   TOTTUS_PARTNER_FEED_URL, TOTTUS_PARTNER_API_KEY

import { serve } from 'https://deno.land/std@0.224.0/http/server.ts';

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
      return new Response(JSON.stringify({ error: 'Sesión requerida.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { query = '', barcode = '' } = await req.json();
    const liderUrl = Deno.env.get('LIDER_PARTNER_FEED_URL') || '';
    const liderKey = Deno.env.get('LIDER_PARTNER_API_KEY') || '';
    const tottusUrl = Deno.env.get('TOTTUS_PARTNER_FEED_URL') || '';
    const tottusKey = Deno.env.get('TOTTUS_PARTNER_API_KEY') || '';

    const offers: unknown[] = [];
    const statuses: Record<string, unknown> = {};

    if (liderUrl && liderKey) {
      const r = await fetch(`${liderUrl}?q=${encodeURIComponent(query)}&barcode=${encodeURIComponent(barcode)}`, {
        headers: { Authorization: `Bearer ${liderKey}`, Accept: 'application/json' },
      });
      if (r.ok) {
        const data = await r.json();
        offers.push(...(data.offers || []));
        statuses.lider = { connected: true, state: 'connected', message: 'Fuente partner autorizada activa.' };
      } else {
        statuses.lider = { connected: false, state: 'error', message: `Proveedor Líder HTTP ${r.status}` };
      }
    } else {
      statuses.lider = {
        connected: false,
        state: 'pending_authorized_source',
        message: 'Pendiente: configurar credenciales de proveedor autorizado LIDER_PARTNER_FEED_URL.',
      };
    }

    if (tottusUrl && tottusKey) {
      const r = await fetch(`${tottusUrl}?q=${encodeURIComponent(query)}&barcode=${encodeURIComponent(barcode)}`, {
        headers: { Authorization: `Bearer ${tottusKey}`, Accept: 'application/json' },
      });
      if (r.ok) {
        const data = await r.json();
        offers.push(...(data.offers || []));
        statuses.tottus = { connected: true, state: 'connected', message: 'Fuente partner autorizada activa.' };
      } else {
        statuses.tottus = { connected: false, state: 'error', message: `Proveedor Tottus HTTP ${r.status}` };
      }
    } else {
      statuses.tottus = {
        connected: false,
        state: 'pending_authorized_source',
        message: 'Pendiente: configurar credenciales de proveedor autorizado TOTTUS_PARTNER_FEED_URL.',
      };
    }

    return new Response(JSON.stringify({ offers, statuses }), {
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
