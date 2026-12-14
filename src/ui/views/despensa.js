import {
  PANTRY_CATEGORIES,
  PANTRY_CATEGORY_MAP,
} from '../../domain/constants.js';
import {
  filterPantryItems,
  getExpirationInfo,
  getStockStatus,
  getTodayIsoDate,
  summarizePantry,
} from '../../domain/pantry.js';
import { escapeHtml } from '../icons.js';

export function renderDespensaView(container, state, actions) {
  const { pantryItems = [], pantryFilters = {}, activeHousehold, authUser } = state;
  const todayStr = getTodayIsoDate();
  const summary = summarizePantry(pantryItems, todayStr);
  const filtered = filterPantryItems(pantryItems, { ...pantryFilters, todayStr });

  const grouped = PANTRY_CATEGORIES.map((cat) => ({
    category: cat,
    items: filtered.filter((item) => item.category === cat.id),
  })).filter((g) => g.items.length > 0);

  container.innerHTML = `
    <div class="section-header">
      <div>
        <h1 class="section-title" style="font-size:1.12rem;">Despensa del hogar</h1>
        <p class="section-subtitle">${summary.totalItems} productos · ${summary.totalUnits} unidades disponibles</p>
      </div>
      <div style="display:flex; gap:6px; flex-wrap:wrap; justify-content:flex-end;">
        <button type="button" class="btn btn-secondary btn-sm" id="pantry-scan-btn">Escanear boleta</button>
        ${
          summary.outOfStockCount > 0
            ? `<button type="button" class="btn btn-secondary btn-sm" id="pantry-clean-out-btn">Limpiar agotados</button>`
            : ''
        }
      </div>
    </div>

    ${
      authUser && !activeHousehold
        ? `
      <div class="alert-banner is-warning">
        <div style="flex:1;">
          <strong>Despensa guardada solo localmente</strong>
          <div style="font-size:0.78rem; color:var(--text-muted); margin-top:2px;">
            Crea o únete a un hogar para compartir el inventario con tu familia.
          </div>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="pantry-setup-hh-btn">Hogar</button>
      </div>
    `
        : ''
    }

    <div class="shopping-summary-strip">
      <div class="mini-stat">
        <span class="mini-stat-label">En stock</span>
        <span class="mini-stat-val" style="color:var(--primary);">${Math.max(0, summary.totalItems - summary.outOfStockCount)}</span>
      </div>
      <div class="mini-stat">
        <span class="mini-stat-label">Por vencer</span>
        <span class="mini-stat-val" style="color:${summary.expiringCount + summary.expiredCount > 0 ? 'var(--warning)' : 'var(--text)'};">
          ${summary.expiringCount + summary.expiredCount}
        </span>
      </div>
      <div class="mini-stat">
        <span class="mini-stat-label">Agotados / Bajo</span>
        <span class="mini-stat-val" style="color:${summary.outOfStockCount + summary.lowStockCount > 0 ? 'var(--danger)' : 'var(--success)'};">
          ${summary.outOfStockCount + summary.lowStockCount}
        </span>
      </div>
    </div>

    <div class="search-box">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/>
      </svg>
      <input id="pantry-search-input" class="search-input" type="search" placeholder="Buscar en despensa o marca..." value="${escapeHtml(pantryFilters.search || '')}" aria-label="Buscar en despensa" />
      ${
        pantryFilters.search
          ? `<button type="button" id="pantry-search-clear" class="search-clear" aria-label="Limpiar búsqueda">✕</button>`
          : ''
      }
    </div>

    <div class="chips-row" role="group" aria-label="Filtrar estado de despensa">
      <button type="button" class="chip ${pantryFilters.status === 'all' ? 'is-active' : ''}" data-pantry-status="all">Todos (${pantryItems.length})</button>
      <button type="button" class="chip ${pantryFilters.status === 'expiring' ? 'is-active' : ''}" data-pantry-status="expiring">Por vencer (${summary.expiringCount + summary.expiredCount})</button>
      <button type="button" class="chip ${pantryFilters.status === 'low_out' ? 'is-active' : ''}" data-pantry-status="low_out">Agotados / Bajo (${summary.outOfStockCount + summary.lowStockCount})</button>
    </div>

    <div class="chips-row" role="group" aria-label="Filtrar por categoría de despensa">
      <button type="button" class="chip ${pantryFilters.category === 'all' ? 'is-active' : ''}" data-pantry-cat="all">Todas</button>
      ${PANTRY_CATEGORIES.map(
        (cat) => `
          <button type="button" class="chip ${pantryFilters.category === cat.id ? 'is-active' : ''}" data-pantry-cat="${cat.id}">
            <span class="chip-dot" style="background:${cat.color};"></span>
            ${escapeHtml(cat.label)}
          </button>
        `
      ).join('')}
    </div>

    ${
      filtered.length === 0
        ? `
      <div class="card empty-state">
        <h3 class="empty-title">${pantryItems.length === 0 ? 'Tu despensa está vacía' : 'Sin productos con esos filtros'}</h3>
        <p class="empty-desc">
          ${
            pantryItems.length === 0
              ? 'Registra lo que tienes disponible en casa o escanea una boleta para evitar comprar productos repetidos.'
              : 'Prueba quitando el filtro de estado, categoría o búsqueda.'
          }
        </p>
        ${
          pantryItems.length === 0
            ? `<button type="button" class="btn btn-primary btn-sm" id="pantry-empty-add">+ Agregar producto</button>`
            : `<button type="button" class="btn btn-secondary btn-sm" id="pantry-reset-filters">Ver toda la despensa</button>`
        }
      </div>
    `
        : grouped
            .map(
              (group) => `
        <section class="product-group">
          <div class="product-group-title">
            <span style="display:inline-flex; align-items:center; gap:6px;">
              <span class="chip-dot" style="background:${group.category.color};"></span>
              ${escapeHtml(group.category.label)}
            </span>
            <span>${group.items.length}</span>
          </div>
          ${group.items
            .map((item) => {
              const stock = getStockStatus(item);
              const exp = getExpirationInfo(item.expirationDate, todayStr);
              const catMeta = PANTRY_CATEGORY_MAP[item.category];
              const isOut = stock === 'out';
              const isLow = stock === 'low';

              return `
                <article class="product-card pantry-card ${isOut ? 'is-out' : ''}" data-pantry-id="${item.id}">
                  <div class="product-body">
                    <div class="product-title-row">
                      <div>
                        <span class="product-name">${escapeHtml(item.name)}</span>
                        ${item.brand ? `<span class="pantry-brand">· ${escapeHtml(item.brand)}</span>` : ''}
                      </div>
                      <span class="badge ${isOut ? 'badge-danger' : isLow ? 'badge-warning' : 'badge-success'}">
                        ${isOut ? 'Agotado' : isLow ? 'Poco stock' : 'Disponible'}
                      </span>
                    </div>

                    <div class="pantry-meta-row">
                      <span class="badge badge-neutral" style="color:${catMeta?.color || 'var(--text)'};">${escapeHtml(catMeta?.label || item.category)}</span>
                      ${
                        exp.status === 'expired'
                          ? `<span class="badge badge-danger">${escapeHtml(exp.label)}</span>`
                          : exp.status === 'expiring_soon'
                          ? `<span class="badge badge-warning">${escapeHtml(exp.label)}</span>`
                          : exp.status === 'fresh'
                          ? `<span class="badge badge-neutral">${escapeHtml(exp.label)}</span>`
                          : ''
                      }
                    </div>

                    ${item.notes ? `<div class="product-notes">${escapeHtml(item.notes)}</div>` : ''}

                    <div class="pantry-controls-row">
                      <div class="pantry-stepper" aria-label="Control de stock">
                        <button type="button" class="pantry-step-btn" data-pantry-dec="${item.id}" ${Number(item.quantity) <= 0 ? 'disabled' : ''} aria-label="Consumir 1">−</button>
                        <span class="pantry-step-val">${escapeHtml(item.quantity)} ${escapeHtml(item.unit)}</span>
                        <button type="button" class="pantry-step-btn" data-pantry-inc="${item.id}" aria-label="Agregar 1">+</button>
                      </div>

                      <div class="product-actions" style="margin-top:0;">
                        ${
                          isOut || isLow
                            ? `<button type="button" class="btn btn-primary btn-sm" data-pantry-to-shop="${item.id}">+ A Compras</button>`
                            : ''
                        }
                        <button type="button" class="icon-action-btn" data-edit-pantry="${item.id}">Editar</button>
                        <button type="button" class="icon-action-btn is-danger" data-delete-pantry="${item.id}">Eliminar</button>
                      </div>
                    </div>
                  </div>
                </article>
              `;
            })
            .join('')}
        </section>
      `
            )
            .join('')
    }

    <button type="button" class="fab" id="pantry-fab-add" aria-label="Agregar producto a despensa">
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
      <span>Despensa</span>
    </button>
  `;

  document.getElementById('pantry-search-input')?.addEventListener('input', (e) => {
    actions.setPantryFilters({ search: e.target.value }, { keepFocusId: 'pantry-search-input' });
  });

  document.getElementById('pantry-search-clear')?.addEventListener('click', () => {
    actions.setPantryFilters({ search: '' });
  });

  container.querySelectorAll('[data-pantry-status]').forEach((btn) => {
    btn.addEventListener('click', () => actions.setPantryFilters({ status: btn.dataset.pantryStatus }));
  });

  container.querySelectorAll('[data-pantry-cat]').forEach((btn) => {
    btn.addEventListener('click', () => actions.setPantryFilters({ category: btn.dataset.pantryCat }));
  });

  document.getElementById('pantry-reset-filters')?.addEventListener('click', () => {
    actions.setPantryFilters({ search: '', status: 'all', category: 'all' });
  });

  const defaultCat = pantryFilters.category && pantryFilters.category !== 'all' ? pantryFilters.category : 'despensa';
  document.getElementById('pantry-fab-add')?.addEventListener('click', () => actions.openAddPantryItem(defaultCat));
  document.getElementById('pantry-empty-add')?.addEventListener('click', () => actions.openAddPantryItem(defaultCat));
  document.getElementById('pantry-scan-btn')?.addEventListener('click', () => actions.openReceiptScanner());
  document.getElementById('pantry-clean-out-btn')?.addEventListener('click', () => actions.cleanExhaustedPantryItems());
  document.getElementById('pantry-setup-hh-btn')?.addEventListener('click', () => actions.openHouseholdManager());

  container.querySelectorAll('[data-pantry-dec]').forEach((btn) => {
    btn.addEventListener('click', () => actions.adjustPantryQuantity(btn.dataset.pantryDec, -1));
  });

  container.querySelectorAll('[data-pantry-inc]').forEach((btn) => {
    btn.addEventListener('click', () => actions.adjustPantryQuantity(btn.dataset.pantryInc, 1));
  });

  container.querySelectorAll('[data-pantry-to-shop]').forEach((btn) => {
    btn.addEventListener('click', () => actions.addPantryToShopping(btn.dataset.pantryToShop));
  });

  container.querySelectorAll('[data-edit-pantry]').forEach((btn) => {
    btn.addEventListener('click', () => actions.openEditPantryItem(btn.dataset.editPantry));
  });

  container.querySelectorAll('[data-delete-pantry]').forEach((btn) => {
    btn.addEventListener('click', () => actions.deletePantryItem(btn.dataset.deletePantry));
  });
}
