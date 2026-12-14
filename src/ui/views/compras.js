import { CATEGORIES, PRODUCT_STATUS, normalizeShoppingCategory } from '../../domain/constants.js';
import { filterProducts } from '../../domain/calculations.js';
import { formatCLP, formatQuantity, sanitizeCLP } from '../../domain/currency.js';
import { findMatchingPantryItem } from '../../domain/pantry.js';
import { escapeHtml } from '../icons.js';

export function renderComprasView(container, state, actions) {
  const { activeMonth, products, summary, filters, months, authUser, activeHousehold, pantryItems = [] } = state;
  const filtered = filterProducts(products, filters);

  // Group filtered products by canonical category order
  const groups = CATEGORIES.map((cat) => ({
    category: cat,
    items: filtered.filter((p) => normalizeShoppingCategory(p.category) === cat.id),
  })).filter((g) => g.items.length > 0);

  const hasOtherMonth = months.length > 1;

  container.innerHTML = `
    <div class="section-header">
      <div>
        <h1 class="section-title" style="font-size:1.12rem;">Lista de ${escapeHtml(activeMonth.label)}</h1>
        <p class="section-subtitle">${summary.pendingCount} pendientes · ${summary.purchasedCount} comprados</p>
      </div>
      <div style="display:flex; gap:6px; flex-wrap:wrap; justify-content:flex-end;">
        <button type="button" class="btn btn-primary btn-sm" id="compras-compare-btn">Comparar precios</button>
        <button type="button" class="btn btn-secondary btn-sm" id="compras-scan-receipt-btn">Escanear boleta</button>
        ${
          hasOtherMonth
            ? `<button type="button" class="btn btn-secondary btn-sm" id="compras-copy-btn">Copiar mes</button>`
            : ''
        }
        <button type="button" class="btn btn-secondary btn-sm" id="compras-new-month-btn">+ Mes</button>
      </div>
    </div>

    ${
      authUser && !activeHousehold
        ? `
      <div class="alert-banner is-warning">
        <div style="flex:1;">
          <strong>Guardando solo en este teléfono</strong>
          <div style="font-size:0.78rem; color:var(--text-muted); margin-top:2px;">
            Crea o únete a un hogar para registrar los productos en Supabase.
          </div>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="compras-setup-hh-btn">Hogar</button>
      </div>
    `
        : ''
    }

    <div class="shopping-summary-strip">
      <div class="mini-stat">
        <span class="mini-stat-label">Gastado real</span>
        <span class="mini-stat-val" style="color:var(--primary);">${formatCLP(summary.spentReal)}</span>
      </div>
      <div class="mini-stat">
        <span class="mini-stat-label">Pendiente est.</span>
        <span class="mini-stat-val">${formatCLP(summary.pendingEstimated)}</span>
      </div>
      <div class="mini-stat">
        <span class="mini-stat-label">Disponible</span>
        <span class="mini-stat-val" style="color:${summary.availableBalance < 0 ? 'var(--danger)' : 'var(--success)'};">${formatCLP(summary.availableBalance)}</span>
      </div>
    </div>

    <div class="search-box">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/>
      </svg>
      <input id="compras-search-input" class="search-input" type="search" placeholder="Buscar producto o nota..." value="${escapeHtml(filters.search)}" aria-label="Buscar productos" />
      ${
        filters.search
          ? `<button type="button" id="compras-search-clear" class="search-clear" aria-label="Limpiar búsqueda">✕</button>`
          : ''
      }
    </div>

    <div class="chips-row" role="group" aria-label="Filtrar por estado">
      <button type="button" class="chip ${filters.status === 'all' ? 'is-active' : ''}" data-status-filter="all">Todos (${products.length})</button>
      <button type="button" class="chip ${filters.status === PRODUCT_STATUS.PENDING ? 'is-active' : ''}" data-status-filter="${PRODUCT_STATUS.PENDING}">Pendientes (${summary.pendingCount})</button>
      <button type="button" class="chip ${filters.status === PRODUCT_STATUS.PURCHASED ? 'is-active' : ''}" data-status-filter="${PRODUCT_STATUS.PURCHASED}">Comprados (${summary.purchasedCount})</button>
    </div>

    <div class="chips-row" role="group" aria-label="Filtrar por categoría">
      <button type="button" class="chip ${filters.category === 'all' ? 'is-active' : ''}" data-cat-filter="all">Todas</button>
      ${CATEGORIES.map(
        (cat) => `
          <button type="button" class="chip ${filters.category === cat.id ? 'is-active' : ''}" data-cat-filter="${cat.id}">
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
        <h3 class="empty-title">${products.length === 0 ? 'Aún no hay productos este mes' : 'Sin resultados con esos filtros'}</h3>
        <p class="empty-desc">
          ${
            products.length === 0
              ? 'Agrega tus compras por categoría o copia la lista del mes anterior.'
              : 'Prueba quitando el filtro de categoría, estado o texto buscado.'
          }
        </p>
        ${
          products.length === 0
            ? `<div style="display:flex; gap:8px; flex-wrap:wrap; justify-content:center;">
                <button type="button" class="btn btn-primary btn-sm" id="compras-empty-add">+ Agregar producto</button>
                ${hasOtherMonth ? `<button type="button" class="btn btn-secondary btn-sm" id="compras-empty-copy">Copiar mes anterior</button>` : ''}
              </div>`
            : `<button type="button" class="btn btn-secondary btn-sm" id="compras-reset-filters">Ver todos los productos</button>`
        }
      </div>
    `
        : groups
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
            .map((p) => {
              const isPurchased = p.status === PRODUCT_STATUS.PURCHASED;
              const est = sanitizeCLP(p.estimatedPrice);
              const pantryMatch = !isPurchased
                ? findMatchingPantryItem(pantryItems, { name: p.name })
                : null;
              const inPantryQty = pantryMatch && Number(pantryMatch.quantity) > 0 ? pantryMatch : null;
              const real =
                p.actualPrice !== null && p.actualPrice !== undefined
                  ? sanitizeCLP(p.actualPrice)
                  : est;
              const diff = est - real;

              let diffHtml = '';
              if (isPurchased && est > 0 && diff !== 0) {
                diffHtml =
                  diff > 0
                    ? `<span class="price-diff is-saved">-${formatCLP(diff)}</span>`
                    : `<span class="price-diff is-over">+${formatCLP(Math.abs(diff))}</span>`;
              }

              return `
                <article class="product-card ${isPurchased ? 'is-purchased' : ''}" data-product-id="${p.id}">
                  <button type="button" class="check-btn ${isPurchased ? 'is-checked' : ''}" data-toggle-product="${p.id}" aria-label="${isPurchased ? 'Marcar como pendiente' : 'Marcar como comprado'}">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                  </button>
                  <div class="product-body">
                    <div class="product-title-row">
                      <span class="product-name">${escapeHtml(p.name)}</span>
                      <span class="product-qty-badge">${escapeHtml(formatQuantity(p.quantity, p.unit))}</span>
                    </div>

                    <div class="product-prices">
                      <span class="price-est">Est. ${formatCLP(est)}</span>
                      ${
                        isPurchased
                          ? `<span class="price-real">Real ${formatCLP(real)}</span> ${diffHtml}`
                          : `<span class="badge badge-warning">Pendiente</span>`
                      }
                      ${
                        inPantryQty
                          ? `<span class="badge badge-neutral" title="Disponible en Despensa">En despensa: ${escapeHtml(inPantryQty.quantity)} ${escapeHtml(inPantryQty.unit)}</span>`
                          : ''
                      }
                    </div>

                    ${p.notes ? `<div class="product-notes">${escapeHtml(p.notes)}</div>` : ''}

                    <div class="product-actions">
                      <button type="button" class="icon-action-btn" data-edit-product="${p.id}">Editar</button>
                      ${
                        isPurchased
                          ? `<button type="button" class="icon-action-btn" data-edit-real="${p.id}">Ajustar real</button>`
                          : ''
                      }
                      <button type="button" class="icon-action-btn is-danger" data-delete-product="${p.id}">Eliminar</button>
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

    <button type="button" class="fab" id="compras-fab-add" aria-label="Agregar producto">
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
      <span>Producto</span>
    </button>
  `;

  const searchInput = document.getElementById('compras-search-input');
  searchInput?.addEventListener('input', (e) => {
    actions.setFilters({ search: e.target.value }, { keepFocusId: 'compras-search-input' });
  });

  document.getElementById('compras-search-clear')?.addEventListener('click', () => {
    actions.setFilters({ search: '' });
  });

  container.querySelectorAll('[data-status-filter]').forEach((btn) => {
    btn.addEventListener('click', () => actions.setFilters({ status: btn.dataset.statusFilter }));
  });

  container.querySelectorAll('[data-cat-filter]').forEach((btn) => {
    btn.addEventListener('click', () => actions.setFilters({ category: btn.dataset.catFilter }));
  });

  document.getElementById('compras-reset-filters')?.addEventListener('click', () => {
    actions.setFilters({ search: '', status: 'all', category: 'all' });
  });

  document.getElementById('compras-fab-add')?.addEventListener('click', () => {
    const defaultCat = filters.category !== 'all' ? filters.category : 'despensa';
    actions.openAddProduct(defaultCat);
  });

  document.getElementById('compras-empty-add')?.addEventListener('click', () => actions.openAddProduct());
  document.getElementById('compras-compare-btn')?.addEventListener('click', () => actions.compareFromShoppingList());
  document.getElementById('compras-scan-receipt-btn')?.addEventListener('click', () => actions.openReceiptScanner());
  document.getElementById('compras-setup-hh-btn')?.addEventListener('click', () => actions.openHouseholdManager());
  document.getElementById('compras-copy-btn')?.addEventListener('click', () => actions.openCopyMonth());
  document.getElementById('compras-empty-copy')?.addEventListener('click', () => actions.openCopyMonth());
  document.getElementById('compras-new-month-btn')?.addEventListener('click', () => actions.openNewMonth());

  container.querySelectorAll('[data-toggle-product]').forEach((btn) => {
    btn.addEventListener('click', () => actions.toggleProductStatus(btn.dataset.toggleProduct));
  });

  container.querySelectorAll('[data-edit-real]').forEach((btn) => {
    btn.addEventListener('click', () => actions.editRealPrice(btn.dataset.editReal));
  });

  container.querySelectorAll('[data-edit-product]').forEach((btn) => {
    btn.addEventListener('click', () => actions.openEditProduct(btn.dataset.editProduct));
  });

  container.querySelectorAll('[data-delete-product]').forEach((btn) => {
    btn.addEventListener('click', () => actions.deleteProduct(btn.dataset.deleteProduct));
  });
}
