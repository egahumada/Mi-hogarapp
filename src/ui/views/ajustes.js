import { APP_VERSION } from '../../domain/constants.js';
import { escapeHtml } from '../icons.js';

export function renderAjustesView(container, state, actions) {
  const { settings, months, allProducts, snapshots, storageName, canInstallPwa, isStandalone } = state;

  container.innerHTML = `
    <div class="section-header">
      <div>
        <h1 class="section-title" style="font-size:1.12rem;">Ajustes</h1>
        <p class="section-subtitle">Preferencias, respaldo de datos e instalación PWA</p>
      </div>
      <span class="badge badge-neutral">v${escapeHtml(APP_VERSION)}</span>
    </div>

    <section class="card">
      <div class="setting-row">
        <div>
          <div style="font-weight:700; font-size:0.92rem;">Moneda</div>
          <div class="section-subtitle">Formato chileno sin decimales</div>
        </div>
        <span class="badge badge-success">CLP ($)</span>
      </div>

      <div class="setting-row">
        <div>
          <div style="font-weight:700; font-size:0.92rem;">Apariencia</div>
          <div class="section-subtitle">Tema claro, oscuro o automático</div>
        </div>
        <select id="setting-theme-select" class="select" style="width:136px;" aria-label="Tema de apariencia">
          <option value="auto" ${settings.theme === 'auto' ? 'selected' : ''}>Automático</option>
          <option value="light" ${settings.theme === 'light' ? 'selected' : ''}>Claro</option>
          <option value="dark" ${settings.theme === 'dark' ? 'selected' : ''}>Oscuro</option>
        </select>
      </div>

      <div class="setting-row">
        <div>
          <div style="font-weight:700; font-size:0.92rem;">Al copiar mes anterior</div>
          <div class="section-subtitle">Usar precio real pagado como nuevo estimado</div>
        </div>
        <label class="switch">
          <input id="setting-copy-actual" type="checkbox" ${settings.copyUsesActualPrice ? 'checked' : ''} />
          <span class="switch-slider"></span>
        </label>
      </div>
    </section>

    <section class="card form-stack">
      <div>
        <h2 class="section-title">Aplicación instalable (PWA)</h2>
        <p class="section-subtitle">Funciona sin conexión en Android y iPhone</p>
      </div>

      ${
        isStandalone
          ? `<div class="alert-banner is-info">Mi Hogar ya se está ejecutando como aplicación instalada.</div>`
          : canInstallPwa
          ? `<button type="button" class="btn btn-primary btn-block" id="settings-install-pwa-btn">Instalar Mi Hogar en este dispositivo</button>`
          : `<div class="card" style="background:var(--surface-alt); padding:12px; font-size:0.83rem; color:var(--text-muted);">
              <strong>¿Cómo instalar en tu celular?</strong>
              <ul style="margin:6px 0 0; padding-left:18px; display:flex; flex-direction:column; gap:4px;">
                <li><strong>iPhone (Safari):</strong> Toca el botón Compartir y elige <em>"Agregar a inicio"</em>.</li>
                <li><strong>Android (Chrome):</strong> Toca el menú ⋮ y elige <em>"Instalar aplicación"</em>.</li>
              </ul>
            </div>`
      }
    </section>

    <section class="card form-stack">
      <div>
        <h2 class="section-title">Respaldo y datos locales</h2>
        <p class="section-subtitle">Motor actual: <strong>${escapeHtml(storageName)}</strong> · ${months.length} meses · ${allProducts.length} productos · ${snapshots.length} cortes</p>
      </div>

      <div class="quick-actions-grid">
        <button type="button" class="btn btn-secondary" id="settings-export-btn">Exportar JSON</button>
        <label class="btn btn-secondary" for="settings-import-input" style="cursor:pointer;">
          Importar JSON
          <input id="settings-import-input" type="file" accept="application/json,.json" hidden />
        </label>
      </div>

      <button type="button" class="btn btn-secondary btn-block" id="settings-demo-btn">Cargar datos de demostración</button>
      <button type="button" class="btn btn-danger btn-block" id="settings-reset-btn">Borrar todos los datos locales</button>
    </section>

    <section class="card">
      <h2 class="section-title">Preparado para Etapa 2 (Supabase)</h2>
      <p class="section-subtitle" style="margin-top:4px;">
        La capa de persistencia usa un contrato desacoplado (<code>StorageAdapter</code>) con UUIDs y esquema relacional listo en <code>supabase/schema.sql</code> para migrar a la nube sin reescribir la app.
      </p>
    </section>
  `;

  document.getElementById('setting-theme-select')?.addEventListener('change', (e) => {
    actions.updateSettings({ theme: e.target.value });
  });

  document.getElementById('setting-copy-actual')?.addEventListener('change', (e) => {
    actions.updateSettings({ copyUsesActualPrice: e.target.checked });
  });

  document.getElementById('settings-install-pwa-btn')?.addEventListener('click', () => {
    actions.promptPwaInstall();
  });

  document.getElementById('settings-export-btn')?.addEventListener('click', () => {
    actions.exportBackup();
  });

  document.getElementById('settings-import-input')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) {
      actions.importBackup(file);
    }
  });

  document.getElementById('settings-demo-btn')?.addEventListener('click', () => {
    actions.loadDemo();
  });

  document.getElementById('settings-reset-btn')?.addEventListener('click', () => {
    actions.resetAll();
  });
}
