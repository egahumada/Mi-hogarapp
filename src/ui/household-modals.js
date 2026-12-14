import { formatShortDate } from '../domain/dates.js';
import { escapeHtml } from './icons.js';
import { closeModal, mountModal } from './modals.js';

function getInviteLink(token) {
  if (typeof window === 'undefined') return `?invite=${encodeURIComponent(token)}`;
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}?invite=${encodeURIComponent(token)}`;
}

function getInviteStatusLabel(inv) {
  if (inv.status === 'accepted') return { text: 'Aceptada', cls: 'badge-success' };
  if (inv.status === 'revoked') return { text: 'Revocada', cls: 'badge-danger' };
  if (inv.status === 'expired' || new Date(inv.expires_at).getTime() <= Date.now()) {
    return { text: 'Vencida', cls: 'badge-neutral' };
  }
  return { text: 'Pendiente', cls: 'badge-warning' };
}

export function openCreateHouseholdModal({ currentUser, localDataCounts = null, onCreate }) {
  const defaultName = currentUser?.user_metadata?.display_name || '';
  const hasLocalToImport =
    localDataCounts &&
    (localDataCounts.products > 0 || localDataCounts.snapshots > 0 || localDataCounts.hasBudget);

  const html = `
    <form id="create-household-form" class="form-stack">
      <div class="field">
        <label class="field-label" for="hh-name-input">Nombre del hogar *</label>
        <input id="hh-name-input" class="input" type="text" required maxlength="80" placeholder="Ej: Casa Familia Muñoz" />
      </div>
      <div class="field">
        <label class="field-label" for="hh-display-name">Tu nombre en este hogar</label>
        <input id="hh-display-name" class="input" type="text" maxlength="60" placeholder="Ej: Enzo" value="${escapeHtml(defaultName)}" />
      </div>
      ${
        hasLocalToImport
          ? `
        <label class="card" style="background:var(--surface-alt); padding:10px 12px; display:flex; align-items:center; gap:10px; cursor:pointer; font-size:0.83rem;">
          <input id="hh-import-local-cb" type="checkbox" checked />
          <span>Importar mis datos locales (${localDataCounts.products} producto(s), ${localDataCounts.months} mes(es)) a este hogar en Supabase.</span>
        </label>
      `
          : ''
      }
      <div id="hh-create-err" class="alert-banner is-danger" style="display:none;"></div>
      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" style="flex:1" id="hh-create-cancel">Cancelar</button>
        <button type="submit" class="btn btn-primary" style="flex:1.4">Crear hogar</button>
      </div>
    </form>
  `;

  mountModal('Crear hogar familiar', html, {
    onMount: () => {
      const errEl = document.getElementById('hh-create-err');
      document.getElementById('hh-create-cancel')?.addEventListener('click', closeModal);
      document.getElementById('create-household-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        errEl.style.display = 'none';
        try {
          await onCreate({
            name: document.getElementById('hh-name-input').value,
            displayName: document.getElementById('hh-display-name').value,
            importLocal: Boolean(document.getElementById('hh-import-local-cb')?.checked),
          });
          closeModal();
        } catch (err) {
          errEl.textContent = err.message || 'No se pudo crear el hogar.';
          errEl.style.display = 'flex';
        }
      });
    },
  });
}

export function openAcceptInviteModal({ initialToken = '', currentUser, onAccept }) {
  const defaultName = currentUser?.user_metadata?.display_name || '';
  const html = `
    <form id="accept-invite-form" class="form-stack">
      <p class="section-subtitle">
        Ingresa el código de invitación que te compartió el administrador del hogar. Debes iniciar sesión con el correo invitado (<strong>${escapeHtml(currentUser?.email || '')}</strong>).
      </p>
      <div class="field">
        <label class="field-label" for="accept-token-input">Código de invitación *</label>
        <input id="accept-token-input" class="input" type="text" required placeholder="Pega el código aquí" value="${escapeHtml(initialToken)}" />
      </div>
      <div class="field">
        <label class="field-label" for="accept-name-input">Tu nombre</label>
        <input id="accept-name-input" class="input" type="text" maxlength="60" placeholder="Ej: Camila" value="${escapeHtml(defaultName)}" />
      </div>
      <div id="accept-invite-err" class="alert-banner is-danger" style="display:none;"></div>
      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" style="flex:1" id="accept-invite-cancel">Cancelar</button>
        <button type="submit" class="btn btn-primary" style="flex:1.4">Unirme al hogar</button>
      </div>
    </form>
  `;

  mountModal('Aceptar invitación', html, {
    onMount: () => {
      const errEl = document.getElementById('accept-invite-err');
      document.getElementById('accept-invite-cancel')?.addEventListener('click', closeModal);
      document.getElementById('accept-invite-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        errEl.style.display = 'none';
        try {
          await onAccept({
            token: document.getElementById('accept-token-input').value,
            displayName: document.getElementById('accept-name-input').value,
          });
          closeModal();
        } catch (err) {
          errEl.textContent = err.message || 'No se pudo aceptar la invitación.';
          errEl.style.display = 'flex';
        }
      });
    },
  });
}

export function openHouseholdManagementModal({
  households,
  activeHousehold,
  members,
  invitations,
  myPendingInvitations,
  currentUser,
  actions,
}) {
  const isAdmin = activeHousehold?.myRole === 'admin';
  const creatorMember = members.find((m) => m.user_id === activeHousehold?.created_by);
  const creatorLabel = creatorMember
    ? creatorMember.display_name || creatorMember.email
    : activeHousehold?.created_by || 'Desconocido';

  const householdsHtml =
    households.length > 0
      ? households
          .map((h) => {
            const isActive = h.id === activeHousehold?.id;
            return `
              <button type="button" class="card hh-select-btn" data-select-hh="${h.id}" style="width:100%; text-align:left; display:flex; align-items:center; justify-content:space-between; padding:12px; border-color:${isActive ? 'var(--primary)' : 'var(--border)'}; background:${isActive ? 'var(--primary-soft)' : 'var(--surface-alt)'};">
                <div>
                  <div style="font-weight:750; font-size:0.93rem;">${escapeHtml(h.name)}</div>
                  <div style="font-size:0.76rem; color:var(--text-muted);">Rol: ${h.myRole === 'admin' ? 'Administrador' : 'Integrante'}</div>
                </div>
                ${isActive ? '<span class="badge badge-success">Activo</span>' : '<span class="badge badge-neutral">Cambiar</span>'}
              </button>
            `;
          })
          .join('')
      : `<div class="alert-banner is-info">Aún no perteneces a ningún hogar compartido. Crea uno o acepta una invitación.</div>`;

  const pendingInboxHtml =
    myPendingInvitations.length > 0
      ? `
        <div class="card" style="background:var(--warning-soft); border-color:var(--warning); padding:12px;">
          <div style="font-weight:750; font-size:0.88rem; margin-bottom:6px;">Tienes invitaciones pendientes</div>
          <div class="form-stack" style="gap:8px;">
            ${myPendingInvitations
              .map(
                (inv) => `
                <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; background:var(--surface); padding:9px 10px; border-radius:10px;">
                  <div style="min-width:0;">
                    <div style="font-weight:700; font-size:0.86rem;">${escapeHtml(inv.households?.name || 'Hogar familiar')}</div>
                    <div style="font-size:0.75rem; color:var(--text-muted);">Vence: ${escapeHtml(formatShortDate(inv.expires_at))}</div>
                  </div>
                  <button type="button" class="btn btn-primary btn-sm" data-quick-accept-token="${escapeHtml(inv.token)}">Aceptar</button>
                </div>
              `
              )
              .join('')}
          </div>
        </div>
      `
      : '';

  const membersHtml = activeHousehold
    ? `
      <div class="card form-stack" style="background:var(--surface-alt); padding:12px; gap:10px;">
        <div class="section-header">
          <div>
            <div style="font-weight:750; font-size:0.95rem;">Integrantes (${members.length})</div>
            <div style="font-size:0.76rem; color:var(--text-muted);">Creado por: ${escapeHtml(creatorLabel)}</div>
          </div>
          <span class="badge ${isAdmin ? 'badge-success' : 'badge-neutral'}">${isAdmin ? 'Administrador' : 'Integrante'}</span>
        </div>

        ${members
          .map((m) => {
            const isSelf = m.user_id === currentUser?.id;
            const isCreator = m.user_id === activeHousehold.created_by;
            return `
              <div class="card" style="padding:10px 12px; display:flex; align-items:center; justify-content:space-between; gap:8px;">
                <div style="min-width:0;">
                  <div style="font-weight:700; font-size:0.87rem; word-break:break-word;">
                    ${escapeHtml(m.display_name || m.email)} ${isSelf ? '(Tú)' : ''}
                  </div>
                  <div style="font-size:0.75rem; color:var(--text-muted); word-break:break-all;">
                    ${escapeHtml(m.email)} ${isCreator ? '· Creador' : ''}
                  </div>
                </div>
                <div style="display:flex; align-items:center; gap:6px; flex-shrink:0;">
                  ${
                    isAdmin && !isSelf
                      ? `
                        <select class="select" style="min-height:34px; padding:4px 8px; font-size:0.78rem; width:auto;" data-member-role="${m.id}" aria-label="Rol de ${escapeHtml(m.email)}">
                          <option value="member" ${m.role === 'member' ? 'selected' : ''}>Integrante</option>
                          <option value="admin" ${m.role === 'admin' ? 'selected' : ''}>Admin</option>
                        </select>
                        <button type="button" class="icon-action-btn is-danger" data-remove-member="${m.id}">Quitar</button>
                      `
                      : `<span class="badge ${m.role === 'admin' ? 'badge-success' : 'badge-neutral'}">${m.role === 'admin' ? 'Admin' : 'Integrante'}</span>`
                  }
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    `
    : '';

  const invitationsHtml =
    activeHousehold && isAdmin
      ? `
      <div class="card form-stack" style="background:var(--surface-alt); padding:12px; gap:10px;">
        <div style="font-weight:750; font-size:0.95rem;">Invitar integrante</div>
        <form id="hh-invite-form" class="form-stack" style="gap:8px;">
          <input id="hh-invite-email" class="input" type="email" required placeholder="correo@integrante.cl" />
          <div class="form-row-2">
            <select id="hh-invite-role" class="select" aria-label="Rol del invitado">
              <option value="member">Integrante</option>
              <option value="admin">Administrador</option>
            </select>
            <button type="submit" class="btn btn-primary">Generar invitación</button>
          </div>
        </form>
        <div id="hh-invite-feedback" style="display:none;"></div>

        ${
          invitations.length > 0
            ? `
          <div style="font-weight:650; font-size:0.82rem; color:var(--text-muted); margin-top:4px;">Invitaciones enviadas</div>
          ${invitations
            .map((inv) => {
              const st = getInviteStatusLabel(inv);
              const isPending = st.text === 'Pendiente';
              return `
                <div class="card" style="padding:10px; display:flex; flex-direction:column; gap:6px;">
                  <div class="section-header">
                    <span style="font-weight:650; font-size:0.84rem; word-break:break-all;">${escapeHtml(inv.invited_email)}</span>
                    <span class="badge ${st.cls}">${st.text}</span>
                  </div>
                  <div style="font-size:0.74rem; color:var(--text-muted);">
                    Rol: ${inv.role === 'admin' ? 'Administrador' : 'Integrante'} · Vence: ${escapeHtml(formatShortDate(inv.expires_at))}
                  </div>
                  ${
                    isPending
                      ? `<div style="display:flex; gap:6px; flex-wrap:wrap;">
                          <button type="button" class="icon-action-btn" data-copy-invite="${escapeHtml(inv.token)}">Copiar enlace</button>
                          <button type="button" class="icon-action-btn is-danger" data-revoke-invite="${inv.id}">Revocar</button>
                        </div>`
                      : ''
                  }
                </div>
              `;
            })
            .join('')}
        `
            : ''
        }
      </div>
    `
      : '';

  const html = `
    <div class="form-stack">
      ${pendingInboxHtml}

      <div class="form-stack" style="gap:8px;">
        <div class="section-header">
          <span class="field-label">Tus hogares</span>
          <div style="display:flex; gap:6px;">
            <button type="button" class="btn btn-secondary btn-sm" id="hh-open-accept-btn">Tengo código</button>
            <button type="button" class="btn btn-primary btn-sm" id="hh-open-create-btn">+ Nuevo hogar</button>
          </div>
        </div>
        ${householdsHtml}
      </div>

      ${membersHtml}
      ${invitationsHtml}

      ${
        activeHousehold && isAdmin
          ? `
        <div class="card" style="background:var(--danger-soft); border-color:color-mix(in srgb, var(--danger) 30%, var(--border)); padding:12px; display:flex; align-items:center; justify-content:space-between; gap:10px;">
          <div style="font-size:0.8rem;">
            <strong style="color:var(--danger);">Eliminar hogar</strong>
            <div style="color:var(--text-muted);">Borra este hogar compartido y sus listas en la nube.</div>
          </div>
          <button type="button" class="btn btn-danger btn-sm" id="hh-delete-btn">Eliminar</button>
        </div>
      `
          : ''
      }
    </div>
  `;

  mountModal('Hogar familiar', html, {
    onMount: () => {
      document.querySelectorAll('[data-select-hh]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          closeModal();
          await actions.selectHousehold(btn.dataset.selectHh);
        });
      });

      document.getElementById('hh-open-create-btn')?.addEventListener('click', () => {
        closeModal();
        actions.openCreateHousehold();
      });

      document.getElementById('hh-open-accept-btn')?.addEventListener('click', () => {
        closeModal();
        actions.openAcceptInvite();
      });

      document.getElementById('hh-delete-btn')?.addEventListener('click', () => {
        closeModal();
        actions.deleteActiveHousehold();
      });

      document.querySelectorAll('[data-quick-accept-token]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await actions.acceptInvite({ token: btn.dataset.quickAcceptToken });
          closeModal();
        });
      });

      document.querySelectorAll('[data-member-role]').forEach((sel) => {
        sel.addEventListener('change', async (e) => {
          await actions.changeMemberRole(sel.dataset.memberRole, e.target.value);
        });
      });

      document.querySelectorAll('[data-remove-member]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await actions.removeHouseholdMember(btn.dataset.removeMember);
        });
      });

      document.querySelectorAll('[data-copy-invite]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const link = getInviteLink(btn.dataset.copyInvite);
          try {
            await navigator.clipboard.writeText(link);
            actions.toast('Enlace de invitación copiado');
          } catch {
            actions.toast(`Código: ${btn.dataset.copyInvite}`);
          }
        });
      });

      document.querySelectorAll('[data-revoke-invite]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await actions.revokeHouseholdInvitation(btn.dataset.revokeInvite);
        });
      });

      document.getElementById('hh-invite-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const emailEl = document.getElementById('hh-invite-email');
        const roleEl = document.getElementById('hh-invite-role');
        const fb = document.getElementById('hh-invite-feedback');
        fb.style.display = 'none';

        try {
          const res = await actions.createHouseholdInvitation({
            invitedEmail: emailEl.value,
            role: roleEl.value,
          });
          emailEl.value = '';
          const link = getInviteLink(res.invitation.token);
          fb.className = 'alert-banner is-info';
          fb.innerHTML = `
            <div style="width:100%; display:flex; flex-direction:column; gap:6px;">
              <strong>Invitación creada</strong>
              <span>${escapeHtml(res.emailResult.message)}</span>
              <code style="font-size:0.74rem; word-break:break-all; background:var(--surface); padding:6px; border-radius:6px;">${escapeHtml(link)}</code>
              <button type="button" class="btn btn-secondary btn-sm" id="hh-copy-new-invite">Copiar enlace</button>
            </div>
          `;
          fb.style.display = 'flex';
          document.getElementById('hh-copy-new-invite')?.addEventListener('click', async () => {
            try {
              await navigator.clipboard.writeText(link);
              actions.toast('Enlace copiado');
            } catch {
              actions.toast(`Token: ${res.invitation.token}`);
            }
          });
        } catch (err) {
          fb.className = 'alert-banner is-danger';
          fb.textContent = err.message || 'No se pudo generar la invitación.';
          fb.style.display = 'flex';
        }
      });
    },
  });
}
