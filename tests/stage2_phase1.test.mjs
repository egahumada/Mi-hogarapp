import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { getSupabaseConfig, saveRuntimeSupabaseConfig } from '../src/config.js';
import { SupabaseClient, translateAuthError } from '../src/data/supabase-client.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test('Config rejects service_role keys and validates public config', () => {
  globalThis.localStorage = createMemoryStorage();

  const initial = getSupabaseConfig();
  assert.equal(typeof initial.isConfigured, 'boolean');

  assert.throws(() => {
    saveRuntimeSupabaseConfig({
      SUPABASE_URL: 'https://demo.supabase.co',
      SUPABASE_ANON_KEY: 'service_role_secret_key_should_be_rejected',
    });
  }, /service_role/i);

  const saved = saveRuntimeSupabaseConfig({
    SUPABASE_URL: 'https://demo.supabase.co/',
    SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.anon.public',
  });
  assert.equal(saved.isConfigured, true);
  assert.equal(saved.SUPABASE_URL, 'https://demo.supabase.co');
  assert.equal(saved.source, 'local_storage');
});

test('Auth errors translate cleanly to Spanish', () => {
  assert.match(translateAuthError('Invalid login credentials'), /incorrectos/i);
  assert.match(translateAuthError('Email not confirmed'), /confirmar tu correo/i);
  assert.match(translateAuthError('User already registered'), /ya existe/i);
  assert.match(translateAuthError('Failed to fetch'), /Sin conexión/i);
});

test('SupabaseClient handles signup, signin, persistence, refresh, recover, and signout', async () => {
  const users = new Map();
  let lastRecoveryEmail = null;

  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};

    const send = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };

    if (req.url === '/auth/v1/signup' && req.method === 'POST') {
      if (users.has(body.email)) {
        return send(400, { msg: 'User already registered' });
      }
      const user = { id: 'usr-1111', email: body.email, user_metadata: body.data || {} };
      users.set(body.email, { user, password: body.password });
      return send(200, {
        access_token: 'tok-initial',
        refresh_token: 'ref-initial',
        expires_in: 3600,
        user,
      });
    }

    if (req.url === '/auth/v1/token?grant_type=password' && req.method === 'POST') {
      const record = users.get(body.email);
      if (!record || record.password !== body.password) {
        return send(400, { error_description: 'Invalid login credentials' });
      }
      return send(200, {
        access_token: 'tok-login',
        refresh_token: 'ref-login',
        expires_in: 3600,
        user: record.user,
      });
    }

    if (req.url === '/auth/v1/token?grant_type=refresh_token' && req.method === 'POST') {
      if (body.refresh_token !== 'ref-login') {
        return send(401, { msg: 'Invalid refresh token' });
      }
      return send(200, {
        access_token: 'tok-refreshed',
        refresh_token: 'ref-login-2',
        expires_in: 3600,
        user: { id: 'usr-1111', email: 'familia@correo.cl' },
      });
    }

    if (req.url?.startsWith('/auth/v1/recover') && req.method === 'POST') {
      lastRecoveryEmail = body.email;
      return send(200, {});
    }

    if (req.url === '/auth/v1/logout' && req.method === 'POST') {
      return send(204, {});
    }

    send(404, { message: 'Not found' });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const storage = createMemoryStorage();

  try {
    const client = new SupabaseClient({
      url: baseUrl,
      anonKey: 'public-anon-key-12345678901234567890',
      storageImpl: storage,
    });

    // 1. Sign up
    const signUpRes = await client.signUp({
      email: 'familia@correo.cl',
      password: 'password123',
      displayName: 'Camila',
    });
    assert.equal(signUpRes.user.email, 'familia@correo.cl');
    assert.equal(client.getAccessToken(), 'tok-initial');

    // 2. Sign out and test wrong password error
    await client.signOut();
    assert.equal(client.getUser(), null);
    await assert.rejects(
      () => client.signInWithPassword({ email: 'familia@correo.cl', password: 'wrong' }),
      /incorrectos/i
    );

    // 3. Sign in and verify persistence in a new client instance
    await client.signInWithPassword({ email: 'familia@correo.cl', password: 'password123' });
    const restoredClient = new SupabaseClient({
      url: baseUrl,
      anonKey: 'public-anon-key-12345678901234567890',
      storageImpl: storage,
    });
    const restored = restoredClient.restoreSession();
    assert.equal(restored.user.email, 'familia@correo.cl');
    assert.equal(restored.access_token, 'tok-login');

    // 4. Refresh session & password recovery
    await restoredClient.refreshSession();
    assert.equal(restoredClient.getAccessToken(), 'tok-refreshed');

    await restoredClient.recoverPassword('familia@correo.cl');
    assert.equal(lastRecoveryEmail, 'familia@correo.cl');

    // 5. Sign out clears session
    await restoredClient.signOut();
    assert.equal(restoredClient.restoreSession(), null);
  } finally {
    server.close();
  }
});
