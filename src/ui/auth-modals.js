import { closeModal, mountModal } from './modals.js';
import { escapeHtml } from './icons.js';

export function openSupabaseConfigModal({ currentConfig, onSave }) {
  const html = `
    <form id="supabase-config-form" class="form-stack">
      <p class="section-subtitle">
        Conecta tu proyecto de Supabase usando su <strong>URL</strong> y su clave pública <strong>anon / publishable</strong>.
        Nunca ingreses la clave <code>service_role</code>.
      </p>

      <div class="field">
        <label class="field-label" for="sb-url-input">SUPABASE_URL</label>
        <input id="sb-url-input" class="input" type="url" placeholder="https://xxxxxxxxxxxx.supabase.co" value="${escapeHtml(currentConfig?.SUPABASE_URL || '')}" />
      </div>

      <div class="field">
        <label class="field-label" for="sb-anon-input">SUPABASE_ANON_KEY (pública)</label>
        <input id="sb-anon-input" class="input" type="text" placeholder="eyJhbGciOi..." value="${escapeHtml(currentConfig?.SUPABASE_ANON_KEY || '')}" />
      </div>

      <div id="sb-config-error" class="alert-banner is-danger" style="display:none;"></div>

      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" style="flex:1" id="sb-config-cancel">Cancelar</button>
        <button type="submit" class="btn btn-primary" style="flex:1.4">Guardar conexión</button>
      </div>
    </form>
  `;

  mountModal('Conexión con Supabase', html, {
    onMount: () => {
      const errEl = document.getElementById('sb-config-error');
      document.getElementById('sb-config-cancel')?.addEventListener('click', closeModal);
      document.getElementById('supabase-config-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        errEl.style.display = 'none';
        try {
          await onSave({
            SUPABASE_URL: document.getElementById('sb-url-input').value,
            SUPABASE_ANON_KEY: document.getElementById('sb-anon-input').value,
          });
          closeModal();
        } catch (err) {
          errEl.textContent = err.message || 'Configuración inválida.';
          errEl.style.display = 'flex';
        }
      });
    },
  });
}

export function openAuthModal({ initialMode = 'login', onSignIn, onSignUp, onRecover }) {
  let mode = initialMode; // 'login' | 'signup' | 'recover'

  const html = `
    <div class="form-stack">
      <div class="segmented-toggle" style="grid-template-columns: repeat(3, 1fr);" role="tablist">
        <button type="button" class="segmented-btn ${mode === 'login' ? 'is-active' : ''}" data-auth-tab="login">Ingresar</button>
        <button type="button" class="segmented-btn ${mode === 'signup' ? 'is-active' : ''}" data-auth-tab="signup">Crear cuenta</button>
        <button type="button" class="segmented-btn ${mode === 'recover' ? 'is-active' : ''}" data-auth-tab="recover">Recuperar</button>
      </div>

      <form id="auth-modal-form" class="form-stack">
        <div class="field" id="auth-name-wrap" style="display:${mode === 'signup' ? 'flex' : 'none'};">
          <label class="field-label" for="auth-name-input">Tu nombre</label>
          <input id="auth-name-input" class="input" type="text" maxlength="60" placeholder="Ej: Camila Pérez" />
        </div>

        <div class="field">
          <label class="field-label" for="auth-email-input">Correo electrónico</label>
          <input id="auth-email-input" class="input" type="email" required autocomplete="email" placeholder="nombre@correo.cl" />
        </div>

        <div class="field" id="auth-pass-wrap" style="display:${mode === 'recover' ? 'none' : 'flex'};">
          <label class="field-label" for="auth-pass-input">Contraseña</label>
          <input id="auth-pass-input" class="input" type="password" autocomplete="current-password" minlength="6" placeholder="Mínimo 6 caracteres" />
        </div>

        <div id="auth-feedback" class="alert-banner" style="display:none;"></div>

        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" style="flex:1" id="auth-cancel-btn">Cerrar</button>
          <button type="submit" class="btn btn-primary" style="flex:1.4" id="auth-submit-btn">Iniciar sesión</button>
        </div>
      </form>
    </div>
  `;

  mountModal('Cuenta familiar', html, {
    onMount: () => {
      const tabBtns = Array.from(document.querySelectorAll('[data-auth-tab]'));
      const nameWrap = document.getElementById('auth-name-wrap');
      const passWrap = document.getElementById('auth-pass-wrap');
      const passInput = document.getElementById('auth-pass-input');
      const submitBtn = document.getElementById('auth-submit-btn');
      const feedbackEl = document.getElementById('auth-feedback');

      function syncMode(nextMode) {
        mode = nextMode;
        tabBtns.forEach((b) => b.classList.toggle('is-active', b.dataset.authTab === mode));
        nameWrap.style.display = mode === 'signup' ? 'flex' : 'none';
        passWrap.style.display = mode === 'recover' ? 'none' : 'flex';
        passInput.required = mode !== 'recover';
        passInput.autocomplete = mode === 'signup' ? 'new-password' : 'current-password';
        feedbackEl.style.display = 'none';

        if (mode === 'login') submitBtn.textContent = 'Iniciar sesión';
        else if (mode === 'signup') submitBtn.textContent = 'Crear cuenta';
        else submitBtn.textContent = 'Enviar enlace';
      }

      tabBtns.forEach((btn) => {
        btn.addEventListener('click', () => syncMode(btn.dataset.authTab));
      });
      syncMode(mode);

      document.getElementById('auth-cancel-btn')?.addEventListener('click', closeModal);

      document.getElementById('auth-modal-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        feedbackEl.style.display = 'none';
        submitBtn.disabled = true;

        const email = document.getElementById('auth-email-input').value.trim();
        const password = passInput.value;
        const displayName = document.getElementById('auth-name-input').value.trim();

        try {
          if (mode === 'login') {
            await onSignIn({ email, password });
            closeModal();
          } else if (mode === 'signup') {
            const res = await onSignUp({ email, password, displayName });
            if (res?.needsEmailConfirmation) {
              feedbackEl.className = 'alert-banner is-info';
              feedbackEl.textContent =
                'Cuenta creada. Revisa tu correo para confirmar tu cuenta antes de iniciar sesión.';
              feedbackEl.style.display = 'flex';
            } else {
              closeModal();
            }
          } else {
            await onRecover(email);
            feedbackEl.className = 'alert-banner is-info';
            feedbackEl.textContent =
              'Si el correo existe en Supabase, recibirás un enlace para restablecer tu contraseña.';
            feedbackEl.style.display = 'flex';
          }
        } catch (err) {
          feedbackEl.className = 'alert-banner is-danger';
          feedbackEl.textContent = err.message || 'No se pudo autenticar.';
          feedbackEl.style.display = 'flex';
        } finally {
          submitBtn.disabled = false;
        }
      });
    },
  });
}
