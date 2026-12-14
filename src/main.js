import { getSupabaseConfig, saveRuntimeSupabaseConfig } from './config.js';
import { ComparatorService } from './comparator/comparator-service.js';
import { HouseholdHistoryProvider } from './comparator/sources/household-history-provider.js';
import { OdepaProvider } from './comparator/sources/odepa-provider.js';
import { OfficialRetailAdapter } from './comparator/sources/official-retail-adapter.js';
import { OpenPricesProvider } from './comparator/sources/open-prices-provider.js';
import { SernacReferenceProvider } from './comparator/sources/sernac-provider.js';
import { SupabaseCatalogProvider } from './comparator/sources/supabase-catalog-provider.js';
import { HouseholdService } from './data/household-service.js';
import {
  detectLocalMigrationCandidate,
  migrateLocalDataToHousehold,
} from './data/migration.js';
import { MiHogarRepository } from './data/repository.js';
import { loadDemoData } from './data/seed.js';
import { SupabaseClient } from './data/supabase-client.js';
import { SupabaseCloudStore } from './data/supabase-cloud-store.js';
import { SupabaseRealtimeClient } from './data/supabase-realtime.js';
import { SyncEngine } from './data/sync-engine.js';
import { calculateMonthSummary } from './domain/calculations.js';
import { PRODUCT_STATUS } from './domain/constants.js';
import { findMatchingPantryItem } from './domain/pantry.js';
import { runFreeReceiptOcr } from './receipts/receipt-ocr.js';
import { openAuthModal, openSupabaseConfigModal } from './ui/auth-modals.js';
import { escapeHtml } from './ui/icons.js';
import {
  openAcceptInviteModal,
  openCreateHouseholdModal,
  openHouseholdManagementModal,
} from './ui/household-modals.js';
import {
  openConfirmModal,
  openCopyMonthModal,
  openMonthSwitcherModal,
  openNewMonthModal,
  openProductModal,
  openPurchaseModal,
} from './ui/modals.js';
import { showToast } from './ui/toast.js';
import {
  openPriceHistoryModal,
  openRecordPriceModal,
} from './ui/comparator-modals.js';
import { openPantryItemModal } from './ui/pantry-modals.js';
import {
  openReceiptDetailModal,
  openScanReceiptModal,
} from './ui/receipt-modals.js';
import { renderAjustesView } from './ui/views/ajustes.js';
import { renderComparadorView } from './ui/views/comparador.js';
import { renderComprasView } from './ui/views/compras.js';
import { renderDespensaView } from './ui/views/despensa.js';
import { renderHistorialView } from './ui/views/historial.js';
import { renderInicioView } from './ui/views/inicio.js';
import { renderPresupuestoView } from './ui/views/presupuesto.js';

const repository = new MiHogarRepository();
const initialSupabaseConfig = getSupabaseConfig();
const supabase = new SupabaseClient({
  url: initialSupabaseConfig.SUPABASE_URL,
  anonKey: initialSupabaseConfig.SUPABASE_ANON_KEY,
});
const householdService = new HouseholdService(supabase);
const cloudStore = new SupabaseCloudStore(supabase);
const realtimeClient = new SupabaseRealtimeClient(supabase);
const openPricesProvider = new OpenPricesProvider();
const odepaProvider = new OdepaProvider();
const sernacProvider = new SernacReferenceProvider();
const householdHistoryProvider = new HouseholdHistoryProvider();
const catalogProvider = new SupabaseCatalogProvider(supabase);
const officialRetailAdapter = new OfficialRetailAdapter(supabase);
const comparatorService = new ComparatorService({
  openPricesProvider,
  catalogProvider,
  officialAdapter: officialRetailAdapter,
  odepaProvider,
  sernacProvider,
  householdHistoryProvider,
});
const syncEngine = new SyncEngine({
  repository,
  cloudStore,
  realtimeClient,
  onRemoteUpdate: async () => {
    await hydrateFromStorage();
    render();
  },
  onStatusChange: ({ status, error, pendingCount, conflicts }) => {
    state.syncStatus = status;
    state.syncError = error || null;
    state.pendingSyncCount = pendingCount ?? 0;
    state.syncConflicts = conflicts || [];
    updateChrome();
  },
  onConflict: (conflict) => {
    showToast(conflict.message);
  },
});

const ACTIVE_HOUSEHOLD_KEY = 'mi_hogar_active_household_id';

const state = {
  tab: 'inicio',
  settings: null,
  months: [],
  activeMonth: null,
  products: [],
  allProducts: [],
  snapshots: [],
  pantryItems: [],
  receipts: [],
  summary: null,
  supabaseConfig: initialSupabaseConfig,
  authUser: null,
  households: [],
  activeHousehold: null,
  householdMembers: [],
  householdInvitations: [],
  myPendingInvitations: [],
  pendingInviteToken: null,
  syncStatus: 'idle',
  syncError: null,
  pendingSyncCount: 0,
  syncConflicts: [],
  migrationCandidate: null,
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
  comparator: {
    mode: 'search',
    loading: false,
    searchedOnce: false,
    filters: {
      query: '',
      brand: '',
      category: 'all',
      formatLabel: '',
      barcode: '',
      regionId: 'all',
    },
    searchResults: [],
    otherStoreOffers: [],
    equivalentOffers: [],
    regionalReferences: [],
    feriaSummary: null,
    householdHistory: [],
    hasAnyResults: false,
    listComparison: null,
    warnings: [],
  },
  filters: {
    search: '',
    status: 'all',
    category: 'all',
  },
  pantryFilters: {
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

async function loadHouseholdContext() {
  if (!state.authUser || !state.supabaseConfig?.isConfigured) {
    state.households = [];
    state.activeHousehold = null;
    state.householdMembers = [];
    state.householdInvitations = [];
    state.myPendingInvitations = [];
    return;
  }

  try {
    const [households, pendingInvs] = await Promise.all([
      householdService.listMyHouseholds(),
      householdService.listMyPendingInvitations(),
    ]);

    state.households = households;
    state.myPendingInvitations = pendingInvs;

    const savedId =
      typeof localStorage !== 'undefined' ? localStorage.getItem(ACTIVE_HOUSEHOLD_KEY) : null;
    state.activeHousehold =
      households.find((h) => h.id === savedId) || households[0] || null;

    if (state.activeHousehold) {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(ACTIVE_HOUSEHOLD_KEY, state.activeHousehold.id);
      }
      const isAdmin = state.activeHousehold.myRole === 'admin';
      const [members, invitations] = await Promise.all([
        householdService.listMembers(state.activeHousehold.id),
        isAdmin ? householdService.listInvitations(state.activeHousehold.id) : Promise.resolve([]),
      ]);
      state.householdMembers = members;
      state.householdInvitations = invitations;
    } else {
      state.householdMembers = [];
      state.householdInvitations = [];
    }
  } catch (err) {
    console.warn('No se pudo cargar contexto del hogar (posiblemente sin conexión):', err);
  }
}

async function activateHouseholdSync() {
  if (state.authUser && state.activeHousehold) {
    repository.setHouseholdScope(state.activeHousehold.id);
    await syncEngine.start(state.activeHousehold.id);
    try {
      await syncEngine.pullHousehold(state.activeHousehold.id);
    } catch {
      // Si falla la red, continuamos usando el caché local del hogar en IndexedDB
    }
    state.migrationCandidate = await detectLocalMigrationCandidate(
      repository.adapter,
      state.activeHousehold.id
    );
  } else {
    syncEngine.stop();
    repository.setHouseholdScope(null);
    state.migrationCandidate = null;
  }
  await hydrateFromStorage();
}

async function hydrateFromStorage() {
  const data = await repository.bootstrap(state.activeHousehold?.id || null);
  state.settings = data.settings;
  state.months = data.months;
  state.activeMonth = data.activeMonth;
  state.products = data.products;
  state.allProducts = data.allProducts;
  state.snapshots = data.snapshots;
  state.pantryItems = data.pantryItems || [];
  state.receipts = data.receipts || [];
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
    if (state.activeHousehold) {
      const syncTag =
        !state.isOnline || state.syncStatus === 'offline'
          ? ` · Sin conexión${state.pendingSyncCount > 0 ? ` (${state.pendingSyncCount})` : ''}`
          : state.syncStatus === 'syncing'
          ? ' · Sincronizando...'
          : state.syncStatus === 'error'
          ? ' · Error de sync'
          : state.pendingSyncCount > 0
          ? ` · Pendientes (${state.pendingSyncCount})`
          : ' · Sincronizado';
      subtitleEl.textContent = `${state.activeHousehold.name}${syncTag}`;
    } else if (!state.isOnline) {
      subtitleEl.textContent = 'Sin conexión (modo local)';
    } else if (state.activeMonth.status === 'closed') {
      subtitleEl.textContent = 'Mes cerrado (solo lectura o reabrir)';
    } else {
      subtitleEl.textContent = 'Control mensual';
    }
  }

  renderSyncBanner();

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

function renderSyncBanner() {
  const root = document.getElementById('sync-banner-root');
  if (!root) return;

  const parts = [];

  if (!state.isOnline || (state.activeHousehold && state.syncStatus === 'offline')) {
    const pendingText =
      state.pendingSyncCount > 0
        ? ` · ${state.pendingSyncCount} cambio(s) pendiente(s) por sincronizar`
        : ' · Guardando cambios localmente';
    parts.push(`
      <div class="sync-status-bar is-offline">
        <span><strong>Sin conexión</strong>${pendingText}</span>
      </div>
    `);
  } else if (state.activeHousehold && state.syncStatus === 'error') {
    parts.push(`
      <div class="sync-status-bar is-error">
        <span><strong>Error de sincronización:</strong> ${escapeHtml(state.syncError || 'No se pudo sincronizar')}</span>
        <button type="button" class="btn btn-secondary btn-sm" id="banner-retry-sync-btn">Reintentar</button>
      </div>
    `);
  } else if (state.activeHousehold && state.pendingSyncCount > 0) {
    parts.push(`
      <div class="sync-status-bar">
        <span><strong>${state.pendingSyncCount} cambio(s) pendiente(s)</strong> de subir al hogar</span>
        <button type="button" class="btn btn-primary btn-sm" id="banner-retry-sync-btn">Sincronizar</button>
      </div>
    `);
  }

  if (state.syncConflicts.length > 0) {
    const latest = state.syncConflicts[state.syncConflicts.length - 1];
    parts.push(`
      <div class="sync-status-bar is-conflict">
        <span>${escapeHtml(latest.message)}</span>
        <button type="button" class="btn btn-ghost btn-sm" id="banner-dismiss-conflict-btn">Entendido</button>
      </div>
    `);
  }

  root.innerHTML = parts.join('');
  document.getElementById('banner-retry-sync-btn')?.addEventListener('click', () => actions.retrySync());
  document.getElementById('banner-dismiss-conflict-btn')?.addEventListener('click', () => actions.dismissConflicts());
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
    case 'despensa':
      renderDespensaView(main, viewState, actions);
      break;
    case 'comparador':
      renderComparadorView(main, viewState, actions);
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

function notifySaveOutcome(okMessage) {
  if (state.activeHousehold && state.syncStatus === 'error') {
    showToast(`Guardado local; error en Supabase: ${state.syncError || 'revisa permisos/tablas'}`, {
      variant: 'error',
    });
    return;
  }
  showToast(okMessage);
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
      pantryItems: state.pantryItems,
      onSave: async (payload) => {
        await repository.addProduct({
          ...payload,
          monthId: state.activeMonth.id,
        });
        await hydrateFromStorage();
        render();
        notifySaveOutcome(
          state.activeHousehold ? 'Producto guardado en hogar' : 'Producto guardado'
        );
      },
    });
  },

  openEditProduct(productId) {
    const product = state.products.find((p) => p.id === productId);
    if (!product) return;

    openProductModal({
      product,
      pantryItems: state.pantryItems,
      onSave: async (payload) => {
        await repository.updateProduct(product.id, payload);
        await hydrateFromStorage();
        render();
        notifySaveOutcome('Producto actualizado');
      },
    });
  },

  async toggleProductStatus(productId) {
    const product = state.products.find((p) => p.id === productId);
    if (!product) return;

    if (product.status === PRODUCT_STATUS.PENDING) {
      const pantryMatch = findMatchingPantryItem(state.pantryItems, { name: product.name });
      openPurchaseModal({
        product,
        pantryMatch,
        onConfirm: async (actualPrice, { updatePantry = false } = {}) => {
          await repository.markProductPurchased(product.id, actualPrice);
          if (updatePantry) {
            await repository.addOrRestockPantryFromPurchase({
              name: product.name,
              category: product.category,
              quantity: product.quantity,
              unit: product.unit,
            });
          }
          await hydrateFromStorage();
          render();
          notifySaveOutcome(
            updatePantry ? `Comprado y sumado a Despensa: ${product.name}` : `Comprado: ${product.name}`
          );
        },
      });
    } else {
      await repository.markProductPending(product.id);
      await hydrateFromStorage();
      render();
      notifySaveOutcome(`${product.name} volvió a pendientes`);
    }
  },

  editRealPrice(productId) {
    const product = state.products.find((p) => p.id === productId);
    if (!product) return;

    const pantryMatch = findMatchingPantryItem(state.pantryItems, { name: product.name });
    openPurchaseModal({
      product,
      pantryMatch,
      onConfirm: async (actualPrice, { updatePantry = false } = {}) => {
        await repository.markProductPurchased(product.id, actualPrice);
        if (updatePantry) {
          await repository.addOrRestockPantryFromPurchase({
            name: product.name,
            category: product.category,
            quantity: product.quantity,
            unit: product.unit,
          });
        }
        await hydrateFromStorage();
        render();
        notifySaveOutcome(updatePantry ? 'Precio real y Despensa actualizados' : 'Precio real actualizado');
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
        notifySaveOutcome('Producto eliminado');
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
    notifySaveOutcome('Presupuesto actualizado');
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
        await loadHouseholdContext();
        await activateHouseholdSync();
        render();
        if (state.pendingInviteToken) {
          showToast(`Sesión iniciada: ${user.email}`);
          const tok = state.pendingInviteToken;
          state.pendingInviteToken = null;
          setTimeout(() => actions.openAcceptInvite(tok), 120);
        } else if (!state.activeHousehold) {
          showToast('Sesión iniciada. Crea o únete a un hogar para guardar en Supabase.');
        } else {
          showToast(`Sesión iniciada: ${user.email}`);
        }
      },
      onSignUp: async ({ email, password, displayName }) => {
        const res = await supabase.signUp({ email, password, displayName });
        if (res.session?.user) {
          state.authUser = res.session.user;
          await loadHouseholdContext();
          await activateHouseholdSync();
          render();
          if (state.pendingInviteToken) {
            showToast(`Cuenta creada: ${res.session.user.email}`);
            const tok = state.pendingInviteToken;
            state.pendingInviteToken = null;
            setTimeout(() => actions.openAcceptInvite(tok), 120);
          } else if (!state.activeHousehold) {
            showToast('Cuenta creada. Crea o únete a un hogar para guardar en Supabase.');
          } else {
            showToast(`Cuenta creada: ${res.session.user.email}`);
          }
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
    state.households = [];
    state.activeHousehold = null;
    state.householdMembers = [];
    state.householdInvitations = [];
    state.myPendingInvitations = [];
    await activateHouseholdSync();
    render();
    showToast('Sesión cerrada (tus datos locales se conservan)');
  },

  async openHouseholdManager() {
    if (!state.authUser) {
      actions.openAuth();
      return;
    }
    await loadHouseholdContext();
    openHouseholdManagementModal({
      households: state.households,
      activeHousehold: state.activeHousehold,
      members: state.householdMembers,
      invitations: state.householdInvitations,
      myPendingInvitations: state.myPendingInvitations,
      currentUser: state.authUser,
      actions,
    });
  },

  async openCreateHousehold() {
    if (!state.authUser) {
      actions.openAuth();
      return;
    }
    const [localMonths, localProducts, localSnapshots] = await Promise.all([
      repository.adapter.getMonths(null),
      repository.adapter.getAllProducts(null),
      repository.adapter.getSnapshots(null),
    ]);
    const localDataCounts = {
      months: localMonths.length,
      products: localProducts.length,
      snapshots: localSnapshots.length,
      hasBudget: localMonths.some((m) => (m.budget || 0) > 0),
    };

    openCreateHouseholdModal({
      currentUser: state.authUser,
      localDataCounts,
      onCreate: async ({ name, displayName, importLocal }) => {
        const created = await householdService.createHousehold({ name, displayName });
        if (typeof localStorage !== 'undefined' && created?.id) {
          localStorage.setItem(ACTIVE_HOUSEHOLD_KEY, created.id);
        }
        await loadHouseholdContext();
        if (importLocal && state.activeHousehold) {
          await migrateLocalDataToHousehold({
            adapter: repository.adapter,
            cloudStore,
            householdId: state.activeHousehold.id,
          });
        }
        await activateHouseholdSync();
        render();
        showToast(
          importLocal
            ? `Hogar creado e historial/productos importados: ${created.name}`
            : `Hogar creado: ${created.name}`
        );
      },
    });
  },

  openAcceptInvite(initialToken = '') {
    if (!state.authUser) {
      state.pendingInviteToken = initialToken;
      actions.openAuth();
      return;
    }
    openAcceptInviteModal({
      initialToken,
      currentUser: state.authUser,
      onAccept: async ({ token, displayName }) => {
        await actions.acceptInvite({ token, displayName });
      },
    });
  },

  async acceptInvite({ token, displayName = '' }) {
    const joined = await householdService.acceptInvitation({ token, displayName });
    if (typeof localStorage !== 'undefined' && joined?.id) {
      localStorage.setItem(ACTIVE_HOUSEHOLD_KEY, joined.id);
    }
    await loadHouseholdContext();
    await activateHouseholdSync();
    render();
    showToast(`Te uniste a ${joined.name}`);
  },

  async selectHousehold(householdId) {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(ACTIVE_HOUSEHOLD_KEY, householdId);
    }
    await loadHouseholdContext();
    await activateHouseholdSync();
    render();
    if (state.activeHousehold) {
      showToast(`Hogar activo: ${state.activeHousehold.name}`);
    }
  },

  deleteActiveHousehold() {
    const target = state.activeHousehold;
    if (!target) return;

    openConfirmModal({
      title: 'Eliminar hogar familiar',
      message: `¿Seguro que deseas eliminar "${target.name}"? Se borrarán las listas, productos, presupuestos e historial compartidos de este hogar. Tus datos locales previos se conservan.`,
      confirmLabel: 'Eliminar hogar',
      danger: true,
      onConfirm: async () => {
        try {
          syncEngine.stop();
          await householdService.deleteHousehold(target.id);
          await repository.adapter.replaceHouseholdCache(target.id, {
            months: [],
            products: [],
            snapshots: [],
          });
          const pendingOps = await repository.adapter.getSyncQueue(target.id);
          for (const op of pendingOps) {
            await repository.adapter.deleteSyncOp(op.opId);
          }
          if (typeof localStorage !== 'undefined') {
            localStorage.removeItem(ACTIVE_HOUSEHOLD_KEY);
          }
          await loadHouseholdContext();
          await activateHouseholdSync();
          render();
          showToast(`Hogar eliminado: ${target.name}`);
        } catch (err) {
          await activateHouseholdSync();
          render();
          showToast(err.message || 'No se pudo eliminar el hogar', { variant: 'error' });
        }
      },
    });
  },

  async createHouseholdInvitation({ invitedEmail, role }) {
    if (!state.activeHousehold) {
      throw new Error('Primero crea o selecciona un hogar.');
    }
    const appUrl = window.location.origin + window.location.pathname;
    const res = await householdService.createInvitation({
      householdId: state.activeHousehold.id,
      invitedEmail,
      role,
      appUrl,
    });
    await loadHouseholdContext();
    return res;
  },

  async revokeHouseholdInvitation(invitationId) {
    await householdService.revokeInvitation(invitationId);
    await loadHouseholdContext();
    actions.openHouseholdManager();
    showToast('Invitación revocada');
  },

  async changeMemberRole(memberId, role) {
    try {
      await householdService.updateMemberRole(memberId, role);
      await loadHouseholdContext();
      actions.openHouseholdManager();
      showToast('Rol actualizado');
    } catch (err) {
      showToast(err.message || 'No se pudo cambiar el rol', { variant: 'error' });
    }
  },

  async removeHouseholdMember(memberId) {
    try {
      await householdService.removeMember(memberId);
      await loadHouseholdContext();
      actions.openHouseholdManager();
      showToast('Integrante quitado del hogar');
    } catch (err) {
      showToast(err.message || 'No se pudo quitar al integrante', { variant: 'error' });
    }
  },

  toast(msg) {
    showToast(msg);
  },

  async retrySync() {
    if (!state.activeHousehold) return;
    try {
      const res = await syncEngine.flushQueue();
      await syncEngine.pullHousehold(state.activeHousehold.id);
      await hydrateFromStorage();
      render();
      if (res.remaining === 0) {
        showToast('Sincronización completada');
      }
    } catch (err) {
      showToast(err.message || 'No se pudo sincronizar aún', { variant: 'error' });
    }
  },

  dismissConflicts() {
    syncEngine.clearConflicts();
    renderSyncBanner();
  },

  async migrateLocalData() {
    if (!state.activeHousehold) {
      showToast('Primero crea o selecciona un hogar', { variant: 'error' });
      return;
    }

    const counts = state.migrationCandidate?.counts || { months: 0, products: 0, snapshots: 0 };
    openConfirmModal({
      title: 'Importar datos locales al hogar',
      message: `Se importarán ${counts.months} mes(es), ${counts.products} producto(s) y ${counts.snapshots} historial(es) a "${state.activeHousehold.name}" sin duplicar ni borrar tu copia local.`,
      confirmLabel: 'Importar ahora',
      onConfirm: async () => {
        try {
          const res = await migrateLocalDataToHousehold({
            adapter: repository.adapter,
            cloudStore,
            householdId: state.activeHousehold.id,
          });
          await syncEngine.pullHousehold(state.activeHousehold.id);
          state.migrationCandidate = await detectLocalMigrationCandidate(
            repository.adapter,
            state.activeHousehold.id
          );
          await hydrateFromStorage();
          render();
          showToast(
            `Migración verificada: ${res.counts.products} productos y ${res.counts.months} listas`
          );
        } catch (err) {
          showToast(err.message || 'Error durante la migración', { variant: 'error' });
        }
      },
    });
  },

  setComparatorMode(mode) {
    state.comparator.mode = mode === 'list' ? 'list' : 'search';
    render();
    if (state.comparator.mode === 'list' && !state.comparator.listComparison) {
      actions.compareActiveShoppingList();
    }
  },

  async searchComparator(filters) {
    state.comparator.filters = { ...state.comparator.filters, ...filters };
    state.comparator.loading = true;
    state.comparator.warnings = [];
    render();

    try {
      const res = await comparatorService.searchProducts({
        householdId: state.activeHousehold?.id || null,
        ...state.comparator.filters,
        allProducts: state.allProducts || [],
        receipts: state.receipts || [],
        months: state.months || [],
      });
      state.comparator.searchResults = res.results;
      state.comparator.otherStoreOffers = res.otherStoreOffers || [];
      state.comparator.equivalentOffers = res.equivalentOffers || [];
      state.comparator.regionalReferences = res.regionalReferences || [];
      state.comparator.feriaSummary = res.feriaSummary || null;
      state.comparator.householdHistory = res.householdHistory || [];
      state.comparator.hasAnyResults = Boolean(res.hasAnyResults);
      state.comparator.warnings = res.warnings || [];
      state.comparator.searchedOnce = true;
    } catch (err) {
      state.comparator.warnings = [err.message || 'No se pudieron consultar las fuentes de precios.'];
    } finally {
      state.comparator.loading = false;
      render();
    }
  },

  async compareActiveShoppingList() {
    state.comparator.loading = true;
    state.comparator.warnings = [];
    render();

    try {
      const res = await comparatorService.compareShoppingList({
        householdId: state.activeHousehold?.id || null,
        products: state.products || [],
        regionId: state.comparator.filters?.regionId || 'all',
        allProducts: state.allProducts || [],
        receipts: state.receipts || [],
        months: state.months || [],
      });
      state.comparator.listComparison = res;
      state.comparator.warnings = res.warnings || [];
    } catch (err) {
      state.comparator.warnings = [err.message || 'No se pudo comparar la lista de compras.'];
    } finally {
      state.comparator.loading = false;
      render();
    }
  },

  compareFromShoppingList() {
    state.tab = 'comparador';
    state.comparator.mode = 'list';
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
    actions.compareActiveShoppingList();
  },

  openRecordPrice(initialProduct = null) {
    if (!state.authUser || !state.activeHousehold) {
      showToast('Inicia sesión y selecciona un hogar para guardar precios reales', { variant: 'error' });
      return;
    }

    openRecordPriceModal({
      initialProduct,
      onLookupBarcode: async (code) => {
        const res = await openPricesProvider.lookupBarcode(code);
        return res.productMeta;
      },
      onSave: async (payload) => {
        await comparatorService.recordRealPrice({
          householdId: state.activeHousehold.id,
          ...payload,
        });
        showToast('Precio real guardado en el catálogo familiar');
        if (state.comparator.mode === 'list') {
          await actions.compareActiveShoppingList();
        } else {
          await actions.searchComparator(state.comparator.filters);
        }
      },
    });
  },

  openRecordPriceForProduct(productId) {
    const p = state.products.find((x) => x.id === productId);
    if (!p) return;
    actions.openRecordPrice({ name: p.name, category: p.category });
  },

  // ---- Despensa inteligente ----
  setPantryFilters(patch, opts = {}) {
    state.pantryFilters = { ...state.pantryFilters, ...patch };
    render(opts);
  },

  openAddPantryItem(defaultCategory = 'despensa') {
    openPantryItemModal({
      defaultCategory,
      onSave: async (payload) => {
        await repository.addPantryItem(payload);
        await hydrateFromStorage();
        render();
        notifySaveOutcome('Producto agregado a Despensa');
      },
    });
  },

  openEditPantryItem(itemId) {
    const item = state.pantryItems.find((i) => i.id === itemId);
    if (!item) return;

    openPantryItemModal({
      item,
      onSave: async (payload) => {
        await repository.updatePantryItem(item.id, payload);
        await hydrateFromStorage();
        render();
        notifySaveOutcome('Despensa actualizada');
      },
    });
  },

  async adjustPantryQuantity(itemId, delta) {
    try {
      await repository.adjustPantryQuantity(itemId, delta);
      await hydrateFromStorage();
      render();
    } catch (err) {
      showToast(err.message || 'No se pudo actualizar la cantidad', { variant: 'error' });
    }
  },

  deletePantryItem(itemId) {
    const item = state.pantryItems.find((i) => i.id === itemId);
    if (!item) return;

    openConfirmModal({
      title: 'Eliminar de Despensa',
      message: `¿Quieres eliminar "${item.name}" de tu despensa?`,
      confirmLabel: 'Eliminar',
      danger: true,
      onConfirm: async () => {
        await repository.deletePantryItem(itemId);
        await hydrateFromStorage();
        render();
        notifySaveOutcome('Producto eliminado de Despensa');
      },
    });
  },

  cleanExhaustedPantryItems() {
    openConfirmModal({
      title: 'Limpiar productos agotados',
      message: 'Se eliminarán de la Despensa todos los productos con stock 0.',
      confirmLabel: 'Limpiar agotados',
      danger: true,
      onConfirm: async () => {
        const count = await repository.deleteExhaustedPantryItems();
        await hydrateFromStorage();
        render();
        notifySaveOutcome(`Se eliminaron ${count} producto(s) agotado(s)`);
      },
    });
  },

  async addPantryToShopping(itemId) {
    try {
      const res = await repository.addPantryItemToShoppingList(itemId, state.activeMonth?.id);
      await hydrateFromStorage();
      render();
      if (res.alreadyExists) {
        showToast(`${res.product.name} ya está pendiente en Compras`);
      } else {
        notifySaveOutcome(`Agregado a ${state.activeMonth.label}: ${res.product.name}`);
      }
    } catch (err) {
      showToast(err.message || 'No se pudo agregar a Compras', { variant: 'error' });
    }
  },

  // ---- Escáner de boletas ----
  openReceiptScanner() {
    openScanReceiptModal({
      activeMonthLabel: state.activeMonth?.label || 'Mes actual',
      onRunOcr: (file, opts) => runFreeReceiptOcr(file, opts),
      onConfirmSave: async ({ receiptInput, applyToShopping, applyToPantry }) => {
        const res = await repository.saveReceiptAndApply(receiptInput, {
          monthId: state.activeMonth?.id || null,
          applyToShopping,
          applyToPantry,
        });
        // Aprendizaje del comparador con los precios reales de la boleta
        if (state.authUser && state.activeHousehold?.id && Array.isArray(receiptInput?.items)) {
          await Promise.allSettled(
            receiptInput.items.map((it) =>
              comparatorService.learnFromPurchase({
                householdId: state.activeHousehold.id,
                supermarketCode: receiptInput.supermarketCode,
                customStoreName: receiptInput.supermarket,
                name: it.name,
                category: it.category,
                quantity: it.quantity,
                unit: it.unit,
                priceClp: it.priceClp,
              })
            )
          );
        }
        await hydrateFromStorage();
        render();
        notifySaveOutcome(
          `Boleta guardada (${res.receipt.itemCount} productos)${applyToPantry ? ' · Despensa actualizada' : ''}`
        );
      },
    });
  },

  openReceiptDetail(receiptId) {
    const rec = state.receipts.find((r) => r.id === receiptId);
    if (!rec) return;
    openReceiptDetailModal(rec);
  },

  async openPriceHistory(catalogProductId, productName) {
    try {
      const history = await comparatorService.getPriceHistory(catalogProductId);
      openPriceHistoryModal({ productName, history });
    } catch (err) {
      showToast(err.message || 'No se pudo cargar el historial', { variant: 'error' });
    }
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

  window.addEventListener('online', async () => {
    state.isOnline = true;
    updateChrome();
    if (state.authUser && state.activeHousehold) {
      await actions.retrySync();
    }
  });

  window.addEventListener('offline', () => {
    state.isOnline = false;
    updateChrome();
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
  const params = new URLSearchParams(window.location.search);
  const urlInvite = params.get('invite');
  if (urlInvite) {
    state.pendingInviteToken = urlInvite;
  }

  const restored = supabase.restoreSession();
  state.authUser = restored?.user || null;

  supabase.onAuthStateChange((_event, session) => {
    state.authUser = session?.user || null;
  });

  try {
    await loadHouseholdContext();
    await activateHouseholdSync();
    render();
    registerServiceWorker();

    if (state.pendingInviteToken) {
      const tok = state.pendingInviteToken;
      if (state.authUser) {
        state.pendingInviteToken = null;
        actions.openAcceptInvite(tok);
      } else if (state.supabaseConfig?.isConfigured) {
        showToast('Inicia sesión o crea tu cuenta para aceptar la invitación');
        actions.openAuth('login');
      }
    }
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
