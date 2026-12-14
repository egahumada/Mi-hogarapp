/**
 * Suscripción a Supabase Realtime (Phoenix Channels v1) sobre WebSocket nativo.
 * Escucha cambios Postgres (INSERT, UPDATE, DELETE) filtrados por household_id.
 */
export class SupabaseRealtimeClient {
  constructor(supabaseClient, { WebSocketImpl } = {}) {
    this.client = supabaseClient;
    this.WebSocket = WebSocketImpl || (typeof globalThis.WebSocket !== 'undefined' ? globalThis.WebSocket : null);
    this.ws = null;
    this.heartbeatTimer = null;
    this.reconnectTimer = null;
    this.refCounter = 1;
    this.activeHouseholdId = null;
    this.onChange = null;
    this.onStatus = null;
    this.stopped = false;
    this.reconnectAttempt = 0;
  }

  _nextRef() {
    this.refCounter += 1;
    return String(this.refCounter);
  }

  _wsUrl() {
    const wsBase = this.client.url.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
    return `${wsBase}/realtime/v1/websocket?apikey=${encodeURIComponent(this.client.anonKey)}&vsn=1.0.0`;
  }

  subscribeToHousehold(householdId, { onChange, onStatus } = {}) {
    this.disconnect();
    if (!householdId || !this.client.isConfigured || !this.WebSocket) return;

    this.stopped = false;
    this.activeHouseholdId = householdId;
    this.onChange = onChange || null;
    this.onStatus = onStatus || null;
    this.reconnectAttempt = 0;

    this._connect();
  }

  async _connect() {
    if (this.stopped || !this.activeHouseholdId) return;

    let accessToken = null;
    try {
      accessToken = await this.client.ensureValidAccessToken();
    } catch {
      accessToken = this.client.getAccessToken();
    }
    if (!accessToken) return;

    this.onStatus?.('connecting');
    const ws = new this.WebSocket(this._wsUrl());
    this.ws = ws;

    ws.onopen = () => {
      this.reconnectAttempt = 0;
      const householdId = this.activeHouseholdId;
      const tables = [
        'shopping_lists',
        'budgets',
        'products',
        'monthly_history',
        'pantry_items',
        'receipts',
        'receipt_items',
      ];
      const topic = `realtime:household:${householdId}`;

      ws.send(
        JSON.stringify({
          topic,
          event: 'phx_join',
          payload: {
            config: {
              broadcast: { self: false },
              presence: { key: '' },
              postgres_changes: tables.map((table) => ({
                event: '*',
                schema: 'public',
                table,
                filter: `household_id=eq.${householdId}`,
              })),
            },
            access_token: accessToken,
          },
          ref: this._nextRef(),
        })
      );

      this.heartbeatTimer = setInterval(() => {
        if (this.ws && this.ws.readyState === 1) {
          this.ws.send(
            JSON.stringify({
              topic: 'phoenix',
              event: 'heartbeat',
              payload: {},
              ref: this._nextRef(),
            })
          );
        }
      }, 25000);
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.event === 'phx_reply' && msg.payload?.status === 'ok' && msg.topic !== 'phoenix') {
          this.onStatus?.('connected');
          return;
        }
        if (msg.event === 'postgres_changes' && msg.payload?.data) {
          const data = msg.payload.data;
          this.onChange?.({
            table: data.table,
            eventType: data.type,
            newRecord: data.record || null,
            oldRecord: data.old_record || null,
          });
        }
      } catch {
        // Ignore non-JSON frames
      }
    };

    ws.onclose = () => {
      this._clearTimers();
      if (!this.stopped && this.activeHouseholdId) {
        this.onStatus?.('reconnecting');
        const delay = Math.min(15000, 1000 * 2 ** this.reconnectAttempt);
        this.reconnectAttempt += 1;
        this.reconnectTimer = setTimeout(() => this._connect(), delay);
      }
    };

    ws.onerror = () => {
      // onclose handles reconnect
    };
  }

  _clearTimers() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  disconnect() {
    this.stopped = true;
    this.activeHouseholdId = null;
    this._clearTimers();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.onStatus?.('disconnected');
  }
}
