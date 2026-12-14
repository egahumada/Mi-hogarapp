import http from 'node:http';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
// Use ws if available, or tiny RFC6455 WebSocket upgrade handler using Node built-in crypto
export function startMockSupabaseServer({ emailConfigured = false } = {}) {
  const usersByEmail = new Map();
  const usersById = new Map();
  const tokens = new Map(); // access_token -> user

  const db = {
    households: [],
    household_members: [],
    household_invitations: [],
    shopping_lists: [],
    budgets: [],
    products: [],
    monthly_history: [],
    supermarkets: [
      { id: 'sm-lider-uuid', code: 'lider', name: 'Líder Chile', country: 'CL', website_url: 'https://www.lider.cl', is_active: true },
      { id: 'sm-tottus-uuid', code: 'tottus', name: 'Tottus Chile', country: 'CL', website_url: 'https://www.tottus.cl', is_active: true },
      { id: 'sm-jumbo-uuid', code: 'jumbo', name: 'Jumbo Chile', country: 'CL', website_url: 'https://www.jumbo.cl', is_active: true },
      { id: 'sm-santaisabel-uuid', code: 'santa_isabel', name: 'Santa Isabel', country: 'CL', website_url: 'https://www.santaisabel.cl', is_active: true },
      { id: 'sm-unimarc-uuid', code: 'unimarc', name: 'Unimarc', country: 'CL', website_url: 'https://www.unimarc.cl', is_active: true },
      { id: 'sm-acuenta-uuid', code: 'acuenta', name: 'SuperBodega aCuenta', country: 'CL', website_url: 'https://www.acuenta.cl', is_active: true },
      { id: 'sm-feria-uuid', code: 'feria_libre', name: 'Feria Libre / Vega', country: 'CL', website_url: '', is_active: true },
      { id: 'sm-other-uuid', code: 'other_store', name: 'Otro comercio', country: 'CL', website_url: '', is_active: true },
    ],
    price_sources: [
      { id: 'src-off-uuid', code: 'open_prices_off', name: 'Open Prices (Open Food Facts)', source_type: 'open_prices_api', is_authorized: true },
      { id: 'src-hh-uuid', code: 'household_observed', name: 'Registro real del hogar', source_type: 'household_receipt', is_authorized: true },
      { id: 'src-odepa-uuid', code: 'odepa_consumidor', name: 'ODEPA Chile (Precios al Consumidor)', source_type: 'public_dataset', is_authorized: true },
      { id: 'src-sernac-uuid', code: 'sernac_observatorio', name: 'SERNAC (Observatorio de Precios)', source_type: 'observatory_reference', is_authorized: true },
    ],
    regional_price_references: [],
    catalog_products: [],
    product_prices: [],
    price_history: [],
    pantry_items: [],
    receipts: [],
    receipt_items: [],
  };

  const wsClients = new Set();

  function makeToken(prefix = 'tok') {
    return `${prefix}_${crypto.randomBytes(12).toString('hex')}`;
  }

  function sendWsFrame(socket, text) {
    const payload = Buffer.from(text, 'utf8');
    let header;
    if (payload.length < 126) {
      header = Buffer.from([0x81, payload.length]);
    } else if (payload.length < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x81;
      header[1] = 126;
      header.writeUInt16BE(payload.length, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x81;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(payload.length), 2);
    }
    try {
      socket.write(Buffer.concat([header, payload]));
    } catch {
      wsClients.delete(socket);
    }
  }

  function broadcastRealtime(table, eventType, newRow, oldRow) {
    const record = newRow || oldRow || {};
    for (const client of wsClients) {
      const user = client.user;
      if (!user) continue;
      const householdId = record.household_id || (table === 'households' ? record.id : null);
      if (householdId && !isMember(user.id, householdId)) continue;

      for (const sub of client.subscriptions) {
        if (sub.table !== '*' && sub.table !== table) continue;
        if (sub.householdId && householdId !== sub.householdId) continue;
        const frame = JSON.stringify({
          topic: sub.topic,
          event: 'postgres_changes',
          payload: {
            data: {
              schema: 'public',
              table,
              type: eventType,
              record: newRow || {},
              old_record: oldRow || {},
            },
          },
          ref: null,
        });
        sendWsFrame(client.socket, frame);
      }
    }
  }

  function isMember(userId, householdId) {
    return db.household_members.some(
      (m) => m.user_id === userId && m.household_id === householdId
    );
  }

  function isAdmin(userId, householdId) {
    return db.household_members.some(
      (m) => m.user_id === userId && m.household_id === householdId && m.role === 'admin'
    );
  }

  function authUserFromReq(req) {
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    return tokens.get(token) || null;
  }

  function applyQueryFilters(rows, searchParams) {
    let result = [...rows];
    for (const [k, v] of searchParams.entries()) {
      if (k === 'select' || k === 'order' || k === 'on_conflict') continue;
      if (v.startsWith('eq.')) {
        const expected = v.slice(3);
        result = result.filter((r) => String(r[k] ?? '') === expected);
      }
    }
    const order = searchParams.get('order');
    if (order) {
      const [col, dir] = order.split('.');
      result.sort((a, b) => {
        const cmp = String(a[col] ?? '').localeCompare(String(b[col] ?? ''));
        return dir === 'desc' ? -cmp : cmp;
      });
    }
    return result;
  }

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    let raw = '';
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : {};

    const json = (status, data) => {
      res.writeHead(status, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': '*',
        'Access-Control-Allow-Methods': '*',
      });
      res.end(data === null ? '' : JSON.stringify(data));
    };

    if (req.method === 'OPTIONS') return json(200, {});

    // ---- AUTH ----
    if (u.pathname === '/auth/v1/signup' && req.method === 'POST') {
      const email = String(body.email || '').trim().toLowerCase();
      if (usersByEmail.has(email)) return json(400, { msg: 'User already registered' });
      const user = {
        id: crypto.randomUUID(),
        email,
        user_metadata: body.data || {},
      };
      usersByEmail.set(email, { user, password: body.password });
      usersById.set(user.id, user);
      const access_token = makeToken('atk');
      const refresh_token = makeToken('rtk');
      tokens.set(access_token, user);
      return json(200, { access_token, refresh_token, expires_in: 3600, user });
    }

    if (u.pathname === '/auth/v1/token' && u.searchParams.get('grant_type') === 'password') {
      const email = String(body.email || '').trim().toLowerCase();
      const rec = usersByEmail.get(email);
      if (!rec || rec.password !== body.password) {
        return json(400, { error_description: 'Invalid login credentials' });
      }
      const access_token = makeToken('atk');
      const refresh_token = makeToken('rtk');
      tokens.set(access_token, rec.user);
      return json(200, { access_token, refresh_token, expires_in: 3600, user: rec.user });
    }

    if (u.pathname === '/auth/v1/logout') {
      return json(204, null);
    }

    // ---- EDGE FUNCTION ----
    if (u.pathname === '/functions/v1/send-invitation' && req.method === 'POST') {
      if (!emailConfigured) {
        return json(200, {
          emailSent: false,
          reason: 'EMAIL_PROVIDER_NOT_CONFIGURED',
          message:
            'No hay un proveedor de correo configurado en el servidor. Comparte el enlace o código de invitación directamente.',
        });
      }
      return json(200, { emailSent: true });
    }

    // ---- RPCs ----
    if (u.pathname.startsWith('/rest/v1/rpc/') && req.method === 'POST') {
      const user = authUserFromReq(req);
      if (!user) return json(401, { message: 'Debes iniciar sesión.' });
      const fn = u.pathname.replace('/rest/v1/rpc/', '');

      if (fn === 'create_household') {
        const name = String(body.p_name || '').trim();
        if (!name) return json(400, { message: 'El nombre del hogar es obligatorio.' });
        const now = new Date().toISOString();
        const hh = {
          id: crypto.randomUUID(),
          name,
          created_by: user.id,
          created_at: now,
          updated_at: now,
        };
        const mem = {
          id: crypto.randomUUID(),
          household_id: hh.id,
          user_id: user.id,
          email: user.email,
          display_name: String(body.p_display_name || '').trim(),
          role: 'admin',
          created_by: user.id,
          created_at: now,
          updated_at: now,
        };
        db.households.push(hh);
        db.household_members.push(mem);
        return json(200, hh);
      }

      if (fn === 'create_household_invitation') {
        const hhId = body.p_household_id;
        if (!isAdmin(user.id, hhId)) {
          return json(403, { message: 'Solo un administrador del hogar puede invitar integrantes.' });
        }
        const invitedEmail = String(body.p_invited_email || '').trim().toLowerCase();
        if (
          db.household_members.some(
            (m) => m.household_id === hhId && m.email.toLowerCase() === invitedEmail
          )
        ) {
          return json(400, { message: 'Ese correo ya pertenece a este hogar.' });
        }
        if (
          db.household_invitations.some(
            (i) =>
              i.household_id === hhId &&
              i.invited_email.toLowerCase() === invitedEmail &&
              i.status === 'pending' &&
              new Date(i.expires_at).getTime() > Date.now()
          )
        ) {
          return json(400, { message: 'Ya existe una invitación pendiente vigente para ese correo.' });
        }
        const now = new Date().toISOString();
        const hours = Number(body.p_expires_hours ?? 168);
        const expiresAt = new Date(Date.now() + hours * 3600 * 1000).toISOString();
        const inv = {
          id: crypto.randomUUID(),
          household_id: hhId,
          invited_email: invitedEmail,
          role: body.p_role === 'admin' ? 'admin' : 'member',
          token: crypto.randomBytes(24).toString('hex'),
          status: 'pending',
          expires_at: expiresAt,
          accepted_by: null,
          accepted_at: null,
          created_by: user.id,
          created_at: now,
          updated_at: now,
        };
        db.household_invitations.push(inv);
        return json(200, inv);
      }

      if (fn === 'accept_household_invitation') {
        const token = String(body.p_token || '').trim();
        const inv = db.household_invitations.find((i) => i.token === token);
        if (!inv) return json(404, { message: 'Invitación no encontrada.' });
        if (inv.status === 'revoked') {
          return json(400, { message: 'Esta invitación fue revocada por el administrador.' });
        }
        if (inv.status === 'accepted') {
          return json(400, { message: 'Esta invitación ya fue utilizada.' });
        }
        if (inv.status === 'expired' || new Date(inv.expires_at).getTime() <= Date.now()) {
          inv.status = 'expired';
          return json(400, { message: 'Esta invitación está vencida.' });
        }
        if (inv.invited_email.toLowerCase() !== user.email.toLowerCase()) {
          return json(403, { message: `Esta invitación corresponde al correo ${inv.invited_email}.` });
        }

        const now = new Date().toISOString();
        if (!isMember(user.id, inv.household_id)) {
          db.household_members.push({
            id: crypto.randomUUID(),
            household_id: inv.household_id,
            user_id: user.id,
            email: user.email,
            display_name: String(body.p_display_name || '').trim(),
            role: inv.role,
            created_by: inv.created_by,
            created_at: now,
            updated_at: now,
          });
        }
        inv.status = 'accepted';
        inv.accepted_by = user.id;
        inv.accepted_at = now;
        inv.updated_at = now;

        const hh = db.households.find((h) => h.id === inv.household_id);
        return json(200, hh);
      }

      return json(404, { message: `RPC desconocida: ${fn}` });
    }

    // ---- REST /rest/v1/<table> with RLS ----
    if (u.pathname.startsWith('/rest/v1/')) {
      const user = authUserFromReq(req);
      if (!user) return json(401, { message: 'No autorizado' });
      const table = u.pathname.replace('/rest/v1/', '');
      if (!db[table]) return json(404, { message: `Tabla no encontrada: ${table}` });

      if (req.method === 'GET') {
        let rows = applyQueryFilters(db[table], u.searchParams);
        if (table === 'households') {
          rows = rows.filter((h) => isMember(user.id, h.id) || h.created_by === user.id);
        } else if (table === 'supermarkets' || table === 'price_sources') {
          // Authenticated users can read global reference metadata
        } else if (table === 'catalog_products' || table === 'product_prices' || table === 'price_history') {
          rows = rows.filter((r) => r.household_id === null || isMember(user.id, r.household_id));
        } else if (table === 'household_members') {
          rows = rows.filter((m) => isMember(user.id, m.household_id));
        } else if (table === 'household_invitations') {
          rows = rows
            .filter(
              (i) =>
                isAdmin(user.id, i.household_id) ||
                (i.invited_email.toLowerCase() === user.email.toLowerCase() && i.status === 'pending')
            )
            .map((i) => ({
              ...i,
              households: { name: db.households.find((h) => h.id === i.household_id)?.name || '' },
            }));
        } else {
          rows = rows.filter((r) => isMember(user.id, r.household_id));
        }
        return json(200, rows);
      }

      if (req.method === 'POST') {
        const items = Array.isArray(body) ? body : [body];
        const onConflict = u.searchParams.get('on_conflict') || 'id';
        const saved = [];
        for (const item of items) {
          const hhId = item.household_id;
          if (!isMember(user.id, hhId)) {
            return json(403, { message: 'Violación de RLS: no perteneces a este hogar.' });
          }

          if (table === 'products' && item.shopping_list_id) {
            const parentList = db.shopping_lists.find((l) => l.id === item.shopping_list_id);
            if (!parentList) {
              return json(409, {
                code: '23503',
                message: 'insert or update on table "products" violates foreign key constraint "products_shopping_list_id_fkey"',
              });
            }
          }

          const now = new Date().toISOString();
          let idx = -1;
          if (onConflict === 'household_id,month_key' && table === 'shopping_lists') {
            idx = db[table].findIndex(
              (r) => r.household_id === item.household_id && r.month_key === item.month_key
            );
          } else if (onConflict === 'shopping_list_id' && (table === 'budgets' || table === 'monthly_history')) {
            idx = db[table].findIndex((r) => r.shopping_list_id === item.shopping_list_id);
          } else {
            idx = db[table].findIndex((r) => r.id === item.id);
          }

          if (idx >= 0) {
            const oldRow = db[table][idx];
            const updated = {
              ...oldRow,
              ...item,
              id: oldRow.id, // PostgREST on_conflict preserves existing PK id
              version: table === 'products' || table === 'pantry_items' ? (oldRow.version || 1) + 1 : oldRow.version,
              updated_at: now,
            };
            db[table][idx] = updated;
            saved.push(updated);
            broadcastRealtime(table, 'UPDATE', updated, oldRow);
          } else {
            // Enforce PostgreSQL UNIQUE (household_id, month_key) on shopping_lists
            if (
              table === 'shopping_lists' &&
              db.shopping_lists.some(
                (l) => l.household_id === item.household_id && l.month_key === item.month_key
              )
            ) {
              return json(409, {
                code: '23505',
                message: 'duplicate key value violates unique constraint "shopping_lists_household_id_month_key_key"',
              });
            }
            const created = {
              ...item,
              id: item.id || crypto.randomUUID(),
              version: table === 'products' || table === 'pantry_items' ? 1 : undefined,
              created_by: item.created_by || user.id,
              created_at: item.created_at || now,
              updated_at: now,
            };
            db[table].push(created);
            saved.push(created);
            broadcastRealtime(table, 'INSERT', created, null);
          }
        }
        return json(201, Array.isArray(body) ? saved : saved[0]);
      }

      if (req.method === 'PATCH') {
        const targets = applyQueryFilters(db[table], u.searchParams);
        const updatedRows = [];
        for (const row of targets) {
          if (table === 'households') {
            if (!isAdmin(user.id, row.id)) {
              return json(403, { message: 'RLS: solo administradores pueden editar el hogar.' });
            }
          } else if (table === 'household_members' || table === 'household_invitations') {
            if (!isAdmin(user.id, row.household_id)) {
              return json(403, { message: 'RLS: solo administradores pueden gestionar integrantes o invitaciones.' });
            }
          } else if (!isMember(user.id, row.household_id)) {
            return json(403, { message: 'RLS: acceso denegado.' });
          }

          if (table === 'household_members' && body.role && row.role === 'admin' && body.role !== 'admin') {
            const otherAdmins = db.household_members.filter(
              (m) => m.household_id === row.household_id && m.role === 'admin' && m.id !== row.id
            );
            if (otherAdmins.length === 0) {
              return json(400, { message: 'Debe permanecer al menos un administrador en el hogar.' });
            }
          }

          const oldRow = { ...row };
          Object.assign(row, body, {
            updated_at: new Date().toISOString(),
            version: table === 'products' || table === 'pantry_items' ? (row.version || 1) + 1 : row.version,
          });
          updatedRows.push({ ...row });
          broadcastRealtime(table, 'UPDATE', row, oldRow);
        }
        return json(200, updatedRows);
      }

      if (req.method === 'DELETE') {
        const targets = applyQueryFilters(db[table], u.searchParams);
        const deletedRows = [];
        for (const row of targets) {
          if (table === 'households') {
            if (!isAdmin(user.id, row.id)) {
              return json(403, { message: 'RLS: solo administradores pueden eliminar el hogar.' });
            }
          } else if (table === 'household_members') {
            if (!isAdmin(user.id, row.household_id) && row.user_id !== user.id) {
              return json(403, { message: 'RLS: permiso denegado.' });
            }
            if (row.role === 'admin') {
              const otherAdmins = db.household_members.filter(
                (m) => m.household_id === row.household_id && m.role === 'admin' && m.id !== row.id
              );
              if (otherAdmins.length === 0) {
                return json(400, { message: 'Debe permanecer al menos un administrador en el hogar.' });
              }
            }
          } else if (!isMember(user.id, row.household_id)) {
            return json(403, { message: 'RLS: acceso denegado.' });
          }

          const idx = db[table].findIndex((r) => r.id === row.id);
          if (idx >= 0) {
            db[table].splice(idx, 1);
            deletedRows.push(row);
            if (table === 'households') {
              for (const childTable of [
                'household_members',
                'household_invitations',
                'shopping_lists',
                'budgets',
                'products',
                'monthly_history',
                'pantry_items',
                'receipts',
                'receipt_items',
              ]) {
                db[childTable] = db[childTable].filter((r) => r.household_id !== row.id);
              }
            } else if (table === 'receipts') {
              db.receipt_items = db.receipt_items.filter((ri) => ri.receipt_id !== row.id);
            }
            broadcastRealtime(table, 'DELETE', null, row);
          }
        }
        const prefer = String(req.headers.prefer || '');
        if (prefer.includes('return=representation')) {
          return json(200, deletedRows);
        }
        return json(204, null);
      }
    }

    json(404, { message: 'Ruta no encontrada' });
  });

  // Minimal RFC6455 WebSocket server for Supabase Realtime tests
  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    if (!key) {
      socket.destroy();
      return;
    }
    const accept = crypto
      .createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');

    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );

    const client = { socket, user: null, subscriptions: [] };
    wsClients.add(client);

    let buffer = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 2) {
        const opcode = buffer[0] & 0x0f;
        if (opcode === 0x8) {
          wsClients.delete(client);
          socket.end();
          return;
        }
        const masked = (buffer[1] & 0x80) !== 0;
        let len = buffer[1] & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (buffer.length < 4) return;
          len = buffer.readUInt16BE(2);
          offset = 4;
        } else if (len === 127) {
          if (buffer.length < 10) return;
          len = Number(buffer.readBigUInt64BE(2));
          offset = 10;
        }
        const maskLen = masked ? 4 : 0;
        if (buffer.length < offset + maskLen + len) return;

        let payload = buffer.subarray(offset + maskLen, offset + maskLen + len);
        if (masked) {
          const mask = buffer.subarray(offset, offset + 4);
          const unmasked = Buffer.alloc(len);
          for (let i = 0; i < len; i++) unmasked[i] = payload[i] ^ mask[i % 4];
          payload = unmasked;
        }
        buffer = buffer.subarray(offset + maskLen + len);

        if (opcode === 0x1) {
          try {
            const msg = JSON.parse(payload.toString('utf8'));
            if (msg.event === 'phx_join') {
              const userTok = msg.payload?.access_token;
              if (userTok && tokens.has(userTok)) {
                client.user = tokens.get(userTok);
              }
              const changes = msg.payload?.config?.postgres_changes || [];
              for (const ch of changes) {
                const match = String(ch.filter || '').match(/household_id=eq\.(.+)/);
                client.subscriptions.push({
                  topic: msg.topic,
                  table: ch.table || '*',
                  householdId: match ? match[1] : null,
                });
              }
              sendWsFrame(
                socket,
                JSON.stringify({
                  topic: msg.topic,
                  event: 'phx_reply',
                  payload: { status: 'ok', response: {} },
                  ref: msg.ref,
                })
              );
            } else if (msg.event === 'heartbeat') {
              sendWsFrame(
                socket,
                JSON.stringify({
                  topic: 'phoenix',
                  event: 'phx_reply',
                  payload: { status: 'ok', response: {} },
                  ref: msg.ref,
                })
              );
            } else if (msg.event === 'access_token' && msg.payload?.access_token) {
              if (tokens.has(msg.payload.access_token)) {
                client.user = tokens.get(msg.payload.access_token);
              }
            }
          } catch {
            // Ignore malformed ws frame
          }
        }
      }
    });

    socket.on('close', () => wsClients.delete(client));
    socket.on('error', () => wsClients.delete(client));
  });

  return {
    db,
    async start() {
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address();
      return `http://127.0.0.1:${port}`;
    },
    async stop() {
      for (const c of wsClients) c.socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
