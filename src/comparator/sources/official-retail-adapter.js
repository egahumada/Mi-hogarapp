/**
 * Adaptador oficial / proveedor autorizado para Líder Chile y Tottus Chile.
 * Invoca una Supabase Edge Function del lado servidor cuando existan credenciales
 * oficiales/partner autorizadas. Nunca realiza scraping ni evade protecciones.
 */
export class OfficialRetailAdapter {
  constructor(supabaseClient) {
    this.client = supabaseClient;
  }

  async searchOfficialProviders({ query, barcode = '' }) {
    if (!this.client?.isConfigured || !this.client.getAccessToken()) {
      return {
        offers: [],
        statuses: {
          lider: {
            connected: false,
            state: 'pending_authorized_source',
            message: 'Líder Chile no dispone de API pública abierta para consumidores; requiere fuente oficial/partner en backend.',
          },
          tottus: {
            connected: false,
            state: 'pending_authorized_source',
            message: 'Tottus Chile (Falabella) no dispone de API pública abierta para consumidores; requiere fuente oficial/partner en backend.',
          },
        },
      };
    }

    try {
      const token = await this.client.ensureValidAccessToken();
      const res = await this.client.fetch(`${this.client.url}/functions/v1/fetch-supermarket-prices`, {
        method: 'POST',
        headers: {
          apikey: this.client.anonKey,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ query, barcode }),
      });

      if (!res.ok) {
        return {
          offers: [],
          statuses: {
            lider: {
              connected: false,
              state: 'pending_authorized_source',
              message: 'Proxy oficial Líder no desplegado en Supabase Edge Functions.',
            },
            tottus: {
              connected: false,
              state: 'pending_authorized_source',
              message: 'Proxy oficial Tottus no desplegado en Supabase Edge Functions.',
            },
          },
        };
      }

      return await res.json();
    } catch {
      return {
        offers: [],
        statuses: {
          lider: {
            connected: false,
            state: 'pending_authorized_source',
            message: 'Sin conexión con Edge Function de precios oficiales.',
          },
          tottus: {
            connected: false,
            state: 'pending_authorized_source',
            message: 'Sin conexión con Edge Function de precios oficiales.',
          },
        },
      };
    }
  }
}
