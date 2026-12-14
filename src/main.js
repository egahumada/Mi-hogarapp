import { getSupabaseConfig, saveRuntimeSupabaseConfig } from './config.js';
import { MiHogarRepository } from './data/repository.js';
import { loadDemoData } from './data/seed.js';
import { SupabaseClient } from './data/supabase-client.js';
import { calculateMonthSummary } from './domain/calculations.js';
import { PRODUCT_STATUS } from './domain/constants.js';
import { openAuthModal, openSupabaseConfigModal } from './ui/auth-modals.js';
import {
  openConfirmModal,
  openCopyMonthModal,
  openMonthSwitcherModal,
  openNewMonthModal,
  openProductModal,
  openPurchaseModal,
} from './ui/modals.js';
import { showToast } from './ui/toast.js';
import { renderAjustesView } from './ui/views/ajustes.js';
import { renderComprasView } from './ui/views/compras.js';
import { renderHistorialView } from './ui/views/historial.js';
import { renderInicioView } from './ui/views/inicio.js';
import { renderPresupuestoView } from './ui/views/presupuesto.js';

const repository = new MiHogarRepository();
const initialSupabaseConfig = getSupabaseConfig();
const supabase = new SupabaseClient({
  url: initialSupabaseConfig.SUPABASE_URL,
  anonKey: initialSupabaseConfig.SUPABASE_ANON_KEY,
});

const state = {
  tab: 'inicio',
  settings: null,
  months: [],
  activeMonth: null,
  products: [],
  allProducts: [],
  snapshots: [],
  summary: null,
  supabaseConfig: initialSupabaseConfig,
  authUser: null,
  filters: {
    search: '',
    status: 'all',
    category: 'all',
  },
  deferredInstallPrompt: null,
  isStandalone:
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.navigator.standalone === true,
};

function applyTheme(theme) {
  const root = document.documentElement;
  if (theme === 'light' || theme === 'dark') {
    root.setAttribute('data-theme', theme);
  } else {
    root.removeAttribute('data-theme');
  }
}

async function hydrateFromStorage() {
  const data = await repository.bootstrap();
  state.settings = data.settings;
  state.months = data.months;
  state.activeMonth = data.activeMonth;
  state.products = data.products;
  state.allProducts = data.allProducts;
  state.snapshots = data.snapshots;
  state.summary = calculateMonthSummary(state.activeMonth, state.products);
  applyTheme(state.settings?.theme || 'auto');
}

function updateChrome() {
  const monthLabelEl = document.getElementById('active-month-label');
  const subtitleEl = document.getElementById('header-subtitle');
  if (monthLabelEl && state.activeMonth) {
    monthLabelEl.textContent = state.activeMonth.label;
  }
  if (subtitleEl && state.activeMonth) {
    subtitleEl.textContent =
      state.activeMonth.status === 'closed' ? 'Mes cerrado (solo lectura o reabrir)' : 'Control mensual';
  }

  const accBtn = document.getElementById('account-header-btn');
  if (accBtn) {
    accBtn.classList.toggle('is-signed-in', Boolean(state.authUser));
    accBtn.title = state.authUser ? `Cuenta: ${state.authUser.email}` : 'Cuenta familiar';
  }

  document.querySelectorAll('#bottom-nav .nav-item').forEach((btn) => {
    const isActive = btn.dataset.tab === state.tab;
    btn.classList.toggle('is-active', isActive);
    if (isActive) {
      btn.setAttribute('aria-current', 'page');
    } else {
      btn.removeAttribute('aria-current');
    }
  });
}

function render({ keepFocusId = null } = {}) {
  state.summary = calculateMonthSummary(state.activeMonth, state.products);
  updateChrome();

  const main = document.getElementById('app-main');
  if (!main) return;

  const viewState = {
    ...state,
    storageName: repository.storageName,
    canInstallPwa: Boolean(state.deferredInstallPrompt),
  };

  switch (state.tab) {
    case 'inicio':
      renderInicioView(main, viewState, actions);
      break;
    case 'compras':
      renderComprasView(main, viewState, actions);
      break;
    case 'presupuesto':
      renderPresupuestoView(main, viewState, actions);
      break;
    case 'historial':
      renderHistorialView(main, viewState, actions);
      break;
    case 'ajustes':
      renderAjustesView(main, viewState, actions);
      break;
    default:
      renderInicioView(main, viewState, actions);
  }

  if (keepFocusId) {
    const el = document.getElementById(keepFocusId);
    if (el) {
      el.focus();
      if (typeof el.setSelectionRange === 'function') {
        const len = el.value.length;
        el.setSelectionRange(len, len);
      }
    }
  }
}

const actions = {
  navigate(tab) {
    state.tab = tab;
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
  },

  setFilters(patch, opts = {}) {
    state.filters = { ...state.filters, ...patch };
    render(opts);
  },

  openAddProduct(defaultCategory = 'despensa') {
    openProductModal({
      defaultCategory,
      onSave: async (payload) => {
        await repository.addProduct({
          ...payload,
          monthId: state.activeMonth.id,
        });
        await hydrateFromStorage();
        render();
        showToast('Producto guardado');
      },
    });
  },

  openEditProduct(productId) {
    const product = state.products.find((p) => p.id === productId);
    if (!product) return;

    openProductModal({
      product,
      onSave: async (payload) => {
        await repository.updateProduct(product.id, payload);
        await hydrateFromStorage();
        render();
        showToast('Producto actualizado');
      },
    });
  },

  async toggleProductStatus(productId) {
    const product = state.products.find((p) => p.id === productId);
    if (!product) return;

    if (product.status === PRODUCT_STATUS.PENDING) {
      openPurchaseModal({
        product,
        onConfirm: async (actualPrice) => {
          await repository.markProductPurchased(product.id, actualPrice);
          await hydrateFromStorage();
          render();
          showToast(`Comprado: ${product.name}`);
        },
      });
    } else {
      await repository.markProductPending(product.id);
      await hydrateFromStorage();
      render();
      showToast(`${product.name} volvió a pendientes`);
    }
  },

  editRealPrice(productId) {
    const product = state.products.find((p) => p.id === productId);
    if (!product) return;

    openPurchaseModal({
      product,
      onConfirm: async (actualPrice) => {
        await repository.markProductPurchased(product.id, actualPrice);
        await hydrateFromStorage();
        render();
        showToast('Precio real actualizado');
      },
    });
  },

  deleteProduct(productId) {
    const product = state.products.find((p) => p.id === productId);
    if (!product) return;

    openConfirmModal({
      title: 'Eliminar producto',
      message: `¿Quieres eliminar "${product.name}" de ${state.activeMonth.label}?`,
      confirmLabel: 'Eliminar',
      danger: true,
      onConfirm: async () => {
        await repository.deleteProduct(product.id);
        await hydrateFromStorage();
        render();
        showToast('Producto eliminado');
      },
    });
  },

  async saveBudget({ budget, categoryBudgets }) {
    await repository.updateMonthBudget(state.activeMonth.id, {
      budget,
      categoryBudgets,
    });
    await hydrateFromStorage();
    render();
    showToast('Presupuesto actualizado');
  },

  openMonthSwitcher() {
    openMonthSwitcherModal({
      months: state.months,
      activeMonthId: state.activeMonth.id,
      onSelect: async (monthId) => {
        await actions.selectMonth(monthId);
      },
      onNewMonth: () => actions.openNewMonth(),
    });
  },

  async selectMonth(monthId, { goToInicio = false } = {}) {
    await repository.setActiveMonth(monthId);
    await hydrateFromStorage();
    if (goToInicio) state.tab = 'inicio';
    render();
    showToast(`Mes activo: ${state.activeMonth.label}`);
  },

  openNewMonth() {
    openNewMonthModal({
      months: state.months,
      activeMonth: state.activeMonth,
      copyUsesActualPrice: state.settings?.copyUsesActualPrice ?? true,
      onCreate: async (opts) => {
        const { month, copiedCount } = await repository.createMonthlyList(opts);
        await hydrateFromStorage();
        render();
        const extra = copiedCount > 0 ? ` (${copiedCount} productos copiados)` : '';
        showToast(`Lista creada: ${month.label}${extra}`);
      },
    });
  },

  openCopyMonth() {
    openCopyMonthModal({
      months: state.months,
      activeMonth: state.activeMonth,
      copyUsesActualPrice: state.settings?.copyUsesActualPrice ?? true,
      onCopy: async ({ sourceMonthId, copyMode, useActualAsEstimated }) => {
        await actions.copyFromMonth({ sourceMonthId, copyMode, useActualAsEstimated });
      },
    });
  },

  async copyFromMonth({ sourceMonthId, copyMode = 'all', useActualAsEstimated = true }) {
    const res = await repository.copyProductsFromMonth({
      sourceMonthId,
      targetMonthId: state.activeMonth.id,
      copyMode,
      useActualAsEstimated,
      skipExistingNames: true,
    });
    await hydrateFromStorage();
    render();
    if (res.copiedCount === 0) {
      showToast('No había productos nuevos por copiar');
    } else {
      showToast(`${res.copiedCount} productos copiados a ${state.activeMonth.label}`);
    }
  },

  async saveSnapshot(monthId, closeMonth = false) {
    await repository.saveMonthSnapshot(monthId, { closeMonth });
    await hydrateFromStorage();
    render();
    showToast(closeMonth ? 'Mes cerrado y guardado en historial' : 'Corte guardado en historial');
  },

  async reopenMonth(monthId) {
    await repository.reopenMonth(monthId);
    await hydrateFromStorage();
    render();
    showToast('Mes reabierto');
  },

  async updateSettings(patch) {
    state.settings = await repository.updateSettings(patch);
    applyTheme(state.settings.theme);
    render();
    showToast('Ajustes guardados');
  },

  async exportBackup() {
    const payload = await repository.exportBackup();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mi-hogar-respaldo-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Respaldo descargado');
  },

  async importBackup(file) {
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      await repository.importBackup(json);
      await hydrateFromStorage();
      render();
      showToast('Respaldo restaurado correctamente');
    } catch (err) {
      showToast(err.message || 'No se pudo importar el respaldo', { variant: 'error' });
    }
  },

  loadDemo() {
    openConfirmModal({
      title: 'Cargar datos de ejemplo',
      message: 'Esto reemplazará tus datos locales actuales por un ejemplo con 2 meses y productos en las 5 categorías.',
      confirmLabel: 'Cargar ejemplo',
      onConfirm: async () => {
        await loadDemoData(repository);
        await hydrateFromStorage();
        state.tab = 'inicio';
        render();
        showToast('Lista de ejemplo cargada');
      },
    });
  },

  resetAll() {
    openConfirmModal({
      title: 'Borrar datos locales',
      message: 'Se eliminarán todos los meses, productos e historial guardados en este dispositivo. Esta acción no se puede deshacer.',
      confirmLabel: 'Borrar todo',
      danger: true,
      onConfirm: async () => {
        await repository.resetAllData();
        await hydrateFromStorage();
        state.tab = 'inicio';
        render();
        showToast('Datos locales reiniciados');
      },
    });
  },

  async promptPwaInstall() {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    const result = await state.deferredInstallPrompt.userChoice;
    if (result?.outcome === 'accepted') {
      state.deferredInstallPrompt = null;
      showToast('Instalando Mi Hogar...');
    }
    render();
  },

  openSupabaseConfig() {
    openSupabaseConfigModal({
      currentConfig: state.supabaseConfig,
      onSave: async (cfg) => {
        const next = saveRuntimeSupabaseConfig(cfg);
        state.supabaseConfig = next;
        supabase.configure({
          url: next.SUPABASE_URL,
          anonKey: next.SUPABASE_ANON_KEY,
        });
        render();
        showToast(next.isConfigured ? 'Conexión Supabase guardada' : 'Conexión Supabase limpiada');
      },
    });
  },

  openAuth(initialMode = 'login') {
    if (!state.supabaseConfig?.isConfigured) {
      actions.openSupabaseConfig();
      return;
    }

    openAuthModal({
      initialMode,
      onSignIn: async ({ email, password }) => {
        const { user } = await supabase.signInWithPassword({ email, password });
        state.authUser = user;
        render();
        showToast(`Sesión iniciada: ${user.email}`);
      },
      onSignUp: async ({ email, password, displayName }) => {
        const res = await supabase.signUp({ email, password, displayName });
        if (res.session?.user) {
          state.authUser = res.session.user;
          render();
          showToast(`Cuenta creada: ${res.session.user.email}`);
        }
        return res;
      },
      onRecover: async (email) => {
        const redirectTo = window.location.origin + window.location.pathname;
        await supabase.recoverPassword(email, redirectTo);
      },
    });
  },

  async signOut() {
    await supabase.signOut();
    state.authUser = null;
    render();
    showToast('Sesión cerrada (tus datos locales se conservan)');
  },
};

function bindGlobalEvents() {
  document.querySelectorAll('#bottom-nav .nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      actions.navigate(btn.dataset.tab);
    });
  });

  document.getElementById('month-switcher-btn')?.addEventListener('click', () => {
    actions.openMonthSwitcher();
  });

  document.getElementById('account-header-btn')?.addEventListener('click', () => {
    if (state.authUser) {
      actions.navigate('ajustes');
    } else {
      actions.openAuth();
    }
  });

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    if (state.tab === 'ajustes') render();
  });

  window.addEventListener('appinstalled', () => {
    state.deferredInstallPrompt = null;
    state.isStandalone = true;
    showToast('Mi Hogar instalada correctamente');
    if (state.tab === 'ajustes') render();
  });
}

async function registerServiceWorker() {
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    try {
      await navigator.serviceWorker.register('./sw.js', { scope: './' });
    } catch (err) {
      console.warn('Service Worker registration skipped:', err);
    }
  }
}

async function boot() {
  bindGlobalEvents();
  const restored = supabase.restoreSession();
  state.authUser = restored?.user || null;

  supabase.onAuthStateChange((_event, session) => {
    state.authUser = session?.user || null;
  });

  try {
    await hydrateFromStorage();
    render();
    registerServiceWorker();
  } catch (err) {
    console.error('Failed to boot Mi Hogar:', err);
    const main = document.getElementById('app-main');
    if (main) {
      main.innerHTML = `
        <div class="card empty-state">
          <h2 class="empty-title">No se pudo iniciar el almacenamiento local</h2>
          <p class="empty-desc">${err?.message || 'Verifica que IndexedDB esté habilitado en este navegador.'}</p>
        </div>
      `;
    }
  }
}

boot();
