const SESSION_STORAGE_KEY = 'mi_hogar_supabase_session';

export function translateAuthError(rawMessage = '', status = 0) {
  const msg = String(rawMessage || '').toLowerCase();

  if (msg.includes('invalid login credentials')) {
    return 'Correo o contraseña incorrectos.';
  }
  if (msg.includes('email not confirmed')) {
    return 'Debes confirmar tu correo electrónico antes de iniciar sesión.';
  }
  if (msg.includes('user already registered') || msg.includes('already been registered')) {
    return 'Ya existe una cuenta registrada con ese correo.';
  }
  if (msg.includes('password should be at least') || msg.includes('weak_password')) {
    return 'La contraseña debe tener al menos 6 caracteres.';
  }
  if (msg.includes('unable to validate email address') || msg.includes('invalid email')) {
    return 'El formato del correo electrónico no es válido.';
  }
  if (msg.includes('rate limit') || status === 429) {
    return 'Demasiados intentos en poco tiempo. Espera un momento e intenta nuevamente.';
  }
  if (msg.includes('failed to fetch') || msg.includes('networkerror') || msg.includes('network')) {
    return 'Sin conexión a internet. Puedes seguir trabajando sin conexión y sincronizar luego.';
  }
  return rawMessage || 'No se pudo completar la operación en Supabase.';
}

export class SupabaseClient {
  constructor({ url, anonKey, fetchImpl, storageImpl } = {}) {
    this.url = String(url ?? '').trim().replace(/\/+$/, '');
    this.anonKey = String(anonKey ?? '').trim();
    this.fetch = fetchImpl || ((...args) => globalThis.fetch(...args));
    this.storage = storageImpl || (typeof localStorage !== 'undefined' ? localStorage : null);
    this.session = null;
    this.authListeners = new Set();
    this._refreshPromise = null;
  }

  get isConfigured() {
    return Boolean(this.url && this.anonKey);
  }

  configure({ url, anonKey }) {
    this.url = String(url ?? '').trim().replace(/\/+$/, '');
    this.anonKey = String(anonKey ?? '').trim();
  }

  onAuthStateChange(listener) {
    this.authListeners.add(listener);
    return () => this.authListeners.delete(listener);
  }

  _emitAuthChange(event, session) {
    for (const cb of this.authListeners) {
      try {
        cb(event, session);
      } catch (err) {
        console.warn('Auth listener error:', err);
      }
    }
  }

  _persistSession(session) {
    this.session = session || null;
    if (!this.storage) return;
    try {
      if (this.session) {
        this.storage.setItem(SESSION_STORAGE_KEY, JSON.stringify(this.session));
      } else {
        this.storage.removeItem(SESSION_STORAGE_KEY);
      }
    } catch {
      // Ignore storage quota errors
    }
  }

  restoreSession() {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(SESSION_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed?.access_token || !parsed?.user?.id) return null;
      this.session = parsed;
      return this.session;
    } catch {
      return null;
    }
  }

  getUser() {
    return this.session?.user || null;
  }

  getAccessToken() {
    return this.session?.access_token || null;
  }

  _normalizeSession(data) {
    if (!data?.access_token || !data?.user) return null;
    const expiresIn = Number(data.expires_in || 3600);
    const expiresAt =
      data.expires_at && Number.isFinite(Number(data.expires_at))
        ? Number(data.expires_at)
        : Math.floor(Date.now() / 1000) + expiresIn;

    return {
      access_token: data.access_token,
      refresh_token: data.refresh_token || '',
      token_type: data.token_type || 'bearer',
      expires_at: expiresAt,
      user: data.user,
    };
  }

  async _authFetch(path, { method = 'POST', body = null, useToken = false } = {}) {
    if (!this.isConfigured) {
      throw new Error('Supabase no está configurado todavía.');
    }

    const headers = {
      apikey: this.anonKey,
      'Content-Type': 'application/json',
    };
    if (useToken && this.session?.access_token) {
      headers.Authorization = `Bearer ${this.session.access_token}`;
    }

    let response;
    try {
      response = await this.fetch(`${this.url}/auth/v1${path}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (err) {
      throw new Error(translateAuthError(err?.message || 'Failed to fetch'));
    }

    let payload = null;
    const text = await response.text();
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = { message: text };
      }
    }

    if (!response.ok) {
      const rawMsg =
        payload?.error_description || payload?.msg || payload?.message || payload?.error || '';
      throw new Error(translateAuthError(rawMsg, response.status));
    }

    return payload;
  }

  async signUp({ email, password, displayName = '' }) {
    const cleanEmail = String(email ?? '').trim().toLowerCase();
    const cleanPassword = String(password ?? '');
    if (!cleanEmail || !cleanEmail.includes('@')) {
      throw new Error('Ingresa un correo electrónico válido.');
    }
    if (cleanPassword.length < 6) {
      throw new Error('La contraseña debe tener al menos 6 caracteres.');
    }

    const data = await this._authFetch('/signup', {
      method: 'POST',
      body: {
        email: cleanEmail,
        password: cleanPassword,
        data: {
          display_name: String(displayName ?? '').trim(),
        },
      },
    });

    const session = this._normalizeSession(data);
    if (session) {
      this._persistSession(session);
      this._emitAuthChange('SIGNED_IN', session);
      return { user: session.user, session, needsEmailConfirmation: false };
    }

    // Supabase devuelve user sin session cuando requiere confirmación por correo
    return {
      user: data?.user || data || null,
      session: null,
      needsEmailConfirmation: true,
    };
  }

  async signInWithPassword({ email, password }) {
    const cleanEmail = String(email ?? '').trim().toLowerCase();
    const cleanPassword = String(password ?? '');
    if (!cleanEmail || !cleanPassword) {
      throw new Error('Ingresa tu correo y contraseña.');
    }

    const data = await this._authFetch('/token?grant_type=password', {
      method: 'POST',
      body: {
        email: cleanEmail,
        password: cleanPassword,
      },
    });

    const session = this._normalizeSession(data);
    if (!session) {
      throw new Error('No se recibió una sesión válida desde Supabase.');
    }

    this._persistSession(session);
    this._emitAuthChange('SIGNED_IN', session);
    return { user: session.user, session };
  }

  async recoverPassword(email, redirectTo = '') {
    const cleanEmail = String(email ?? '').trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      throw new Error('Ingresa un correo electrónico válido.');
    }

    const query = redirectTo ? `?redirect_to=${encodeURIComponent(redirectTo)}` : '';
    await this._authFetch(`/recover${query}`, {
      method: 'POST',
      body: { email: cleanEmail },
    });
    return { ok: true };
  }

  async refreshSession() {
    if (!this.session?.refresh_token) return null;
    if (this._refreshPromise) return this._refreshPromise;

    this._refreshPromise = (async () => {
      try {
        const data = await this._authFetch('/token?grant_type=refresh_token', {
          method: 'POST',
          body: { refresh_token: this.session.refresh_token },
        });
        const nextSession = this._normalizeSession(data);
        if (nextSession) {
          this._persistSession(nextSession);
          this._emitAuthChange('TOKEN_REFRESHED', nextSession);
          return nextSession;
        }
        return null;
      } catch (err) {
        // Si el refresh token es inválido, limpiamos sesión pero NO borramos datos locales
        const msg = String(err?.message || '').toLowerCase();
        if (!msg.includes('sin conexión')) {
          this._persistSession(null);
          this._emitAuthChange('SIGNED_OUT', null);
        }
        throw err;
      } finally {
        this._refreshPromise = null;
      }
    })();

    return this._refreshPromise;
  }

  async ensureValidAccessToken() {
    if (!this.session) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    if (this.session.expires_at && this.session.expires_at - nowSec < 60) {
      const refreshed = await this.refreshSession();
      return refreshed?.access_token || null;
    }
    return this.session.access_token;
  }

  async signOut() {
    if (this.isConfigured && this.session?.access_token) {
      try {
        await this._authFetch('/logout', { method: 'POST', useToken: true });
      } catch {
        // Aunque falle por red/offline, cerramos la sesión local limpiamente
      }
    }
    this._persistSession(null);
    this._emitAuthChange('SIGNED_OUT', null);
  }

  /**
   * Llamada REST genérica a PostgREST /rest/v1/... (usada en Fases 2 y 3).
   */
  async rest(path, { method = 'GET', body = null, headers = {} } = {}) {
    if (!this.isConfigured) {
      throw new Error('Supabase no está configurado.');
    }
    const token = await this.ensureValidAccessToken();
    if (!token) {
      throw new Error('Debes iniciar sesión para sincronizar con Supabase.');
    }

    const reqHeaders = {
      apikey: this.anonKey,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...headers,
    };

    const response = await this.fetch(`${this.url}/rest/v1${path}`, {
      method,
      headers: reqHeaders,
      body: body !== null ? JSON.stringify(body) : undefined,
    });

    const text = await response.text();
    let payload = null;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = text;
      }
    }

    if (!response.ok) {
      const msg = payload?.message || payload?.error || `Error Supabase (${response.status})`;
      const err = new Error(msg);
      err.status = response.status;
      err.code = payload?.code;
      throw err;
    }

    return payload;
  }

  async rpc(fnName, params = {}) {
    return this.rest(`/rpc/${fnName}`, {
      method: 'POST',
      body: params,
    });
  }
}
