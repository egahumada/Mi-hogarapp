import { CATEGORIES, PRODUCT_STATUS, UNITS, normalizeShoppingCategory } from '../domain/constants.js';
import { formatCLP, parseQuantity, sanitizeCLP } from '../domain/currency.js';
import { formatMonthLabel, getNextMonthKey } from '../domain/dates.js';
import { findMatchingPantryItem, getExpirationInfo } from '../domain/pantry.js';
import { escapeHtml } from './icons.js';

function getModalRoot() {
  return document.getElementById('modal-root');
}

export function closeModal() {
  const root = getModalRoot();
  if (root) root.innerHTML = '';
}

export function mountModal(title, bodyHtml, { onMount } = {}) {
  const root = getModalRoot();
  if (!root) return;

  root.innerHTML = `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal-sheet" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
        <div class="sheet-handle" aria-hidden="true"></div>
        <div class="modal-header">
          <h2 class="modal-title">${escapeHtml(title)}</h2>
          <button type="button" class="modal-close" id="modal-close-btn" aria-label="Cerrar">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
              <path d="M18 6L6 18M6 6l12 12"/>
            </svg>
          </button>
        </div>
        <div class="modal-body">${bodyHtml}</div>
      </div>
    </div>
  `;

  const backdrop = document.getElementById('modal-backdrop');
  const closeBtn = document.getElementById('modal-close-btn');

  closeBtn?.addEventListener('click', closeModal);
  backdrop?.addEventListener('click', (e) => {
    if (e.target === backdrop) closeModal();
  });

  if (onMount) {
    onMount(root);
  }
}

export function openProductModal({ product = null, defaultCategory = 'despensa', pantryItems = [], onSave }) {
  const isEdit = Boolean(product);
  const initialCategory = normalizeShoppingCategory(product?.category || defaultCategory || 'despensa');
  const initialUnit = product?.unit || 'un';
  const initialQty = product?.quantity ?? 1;
  const initialEst = product?.estimatedPrice ?? '';
  const initialActual =
    product?.status === PRODUCT_STATUS.PURCHASED && product?.actualPrice !== null
      ? product.actualPrice
      : '';

  const categoryOptions = CATEGORIES.map(
    (c) =>
      `<option value="${c.id}" ${c.id === initialCategory ? 'selected' : ''}>${escapeHtml(c.label)}</option>`
  ).join('');

  const unitOptions = UNITS.map(
    (u) =>
      `<option value="${u.id}" ${u.id === initialUnit ? 'selected' : ''}>${escapeHtml(u.label)}</option>`
  ).join('');

  const html = `
    <form id="product-form" class="form-stack">
      <div class="field">
        <label class="field-label" for="prod-name">Nombre del producto *</label>
        <input id="prod-name" class="input" type="text" required maxlength="80" placeholder="Ej: Arroz grado 1, Pechuga de pollo" value="${escapeHtml(product?.name || '')}" />
        <div id="prod-pantry-warning" class="alert-banner is-warning" style="display:none; padding:8px 10px; font-size:0.78rem; margin-top:4px;"></div>
      </div>

      <div class="field">
        <label class="field-label" for="prod-category">Categoría</label>
        <select id="prod-category" class="select">${categoryOptions}</select>
      </div>

      <div class="form-row-2">
        <div class="field">
          <label class="field-label" for="prod-qty">Cantidad (entero)</label>
          <input id="prod-qty" class="input" type="number" step="1" min="1" inputmode="numeric" pattern="[0-9]*" value="${escapeHtml(parseQuantity(initialQty))}" required />
        </div>
        <div class="field">
          <label class="field-label" for="prod-unit">Unidad</label>
          <select id="prod-unit" class="select">${unitOptions}</select>
        </div>
      </div>

      <div class="field">
        <div class="section-header">
          <label class="field-label" for="prod-est">Precio estimado (CLP)</label>
          <div class="segmented-toggle" style="width: 170px;" role="group" aria-label="Modo de precio">
            <button type="button" class="segmented-btn is-active" data-price-mode="total">Total</button>
            <button type="button" class="segmented-btn" data-price-mode="unit">Por unidad</button>
          </div>
        </div>
        <div class="input-clp-wrap">
          <span class="input-clp-prefix">$</span>
          <input id="prod-est" class="input" type="text" inputmode="numeric" placeholder="0" value="${initialEst !== '' ? sanitizeCLP(initialEst) : ''}" />
        </div>
        <span id="prod-est-hint" class="field-hint">Ingresa el total estimado del producto en pesos chilenos.</span>
      </div>

      ${
        isEdit && product.status === PRODUCT_STATUS.PURCHASED
          ? `
        <div class="field">
          <label class="field-label" for="prod-actual">Precio real pagado (CLP)</label>
          <div class="input-clp-wrap">
            <span class="input-clp-prefix">$</span>
            <input id="prod-actual" class="input" type="text" inputmode="numeric" placeholder="0" value="${initialActual !== '' ? sanitizeCLP(initialActual) : ''}" />
          </div>
        </div>
      `
          : ''
      }

      <div class="field">
        <label class="field-label" for="prod-notes">Nota opcional</label>
        <input id="prod-notes" class="input" type="text" maxlength="100" placeholder="Marca, tamaño o detalle" value="${escapeHtml(product?.notes || '')}" />
      </div>

      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" style="flex:1" id="prod-cancel-btn">Cancelar</button>
        <button type="submit" class="btn btn-primary" style="flex:1.4">${isEdit ? 'Guardar cambios' : 'Agregar producto'}</button>
      </div>
    </form>
  `;

  mountModal(isEdit ? 'Editar producto' : 'Nuevo producto', html, {
    onMount: () => {
      const form = document.getElementById('product-form');
      const nameEl = document.getElementById('prod-name');
      const pantryWarningEl = document.getElementById('prod-pantry-warning');
      const qtyEl = document.getElementById('prod-qty');
      const estEl = document.getElementById('prod-est');
      const hintEl = document.getElementById('prod-est-hint');
      const modeBtns = Array.from(document.querySelectorAll('[data-price-mode]'));
      let priceMode = 'total';

      function updatePantryDuplicateWarning() {
        if (!pantryWarningEl) return;
        const match = findMatchingPantryItem(pantryItems, { name: nameEl?.value || '' });
        if (match && Number(match.quantity) > 0) {
          const exp = getExpirationInfo(match.expirationDate);
          pantryWarningEl.style.display = 'flex';
          pantryWarningEl.innerHTML = `<div><strong>Ya disponible en Despensa:</strong> ${escapeHtml(match.name)} (${escapeHtml(match.quantity)} ${escapeHtml(match.unit)})${exp.label ? ` · ${escapeHtml(exp.label)}` : ''}.</div>`;
        } else {
          pantryWarningEl.style.display = 'none';
          pantryWarningEl.innerHTML = '';
        }
      }
      nameEl?.addEventListener('input', updatePantryDuplicateWarning);
      updatePantryDuplicateWarning();

      function updateHint() {
        const raw = sanitizeCLP(estEl.value);
        const qty = parseQuantity(qtyEl.value);
        if (priceMode === 'unit') {
          const total = Math.round(raw * qty);
          hintEl.textContent = `Se guardará como total estimado: ${formatCLP(total)} (${qty} × ${formatCLP(raw)}).`;
        } else {
          hintEl.textContent =
            qty !== 1 && raw > 0
              ? `Equivale aprox. a ${formatCLP(Math.round(raw / qty))} por unidad.`
              : 'Ingresa el total estimado del producto en pesos chilenos.';
        }
      }

      modeBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          priceMode = btn.dataset.priceMode;
          modeBtns.forEach((b) => b.classList.toggle('is-active', b === btn));
          updateHint();
        });
      });

      estEl.addEventListener('input', updateHint);
      qtyEl.addEventListener('keydown', (e) => {
        if (e.key === '.' || e.key === ',' || e.key === 'e' || e.key === 'E' || e.key === '-' || e.key === '+') {
          e.preventDefault();
        }
      });
      qtyEl.addEventListener('input', () => {
        const digitsOnly = qtyEl.value.replace(/[^\d]/g, '');
        if (qtyEl.value !== digitsOnly) {
          qtyEl.value = digitsOnly;
        }
        updateHint();
      });
      updateHint();

      document.getElementById('prod-cancel-btn')?.addEventListener('click', closeModal);
      setTimeout(() => nameEl?.focus(), 60);

      form?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = nameEl.value.trim();
        if (!name) return;
        const qty = parseQuantity(qtyEl.value);
        const rawEst = sanitizeCLP(estEl.value);
        const estimatedPrice = priceMode === 'unit' ? Math.round(rawEst * qty) : rawEst;
        const actualEl = document.getElementById('prod-actual');

        const payload = {
          name,
          category: document.getElementById('prod-category').value,
          quantity: qty,
          unit: document.getElementById('prod-unit').value,
          estimatedPrice,
          notes: document.getElementById('prod-notes').value.trim(),
        };

        if (actualEl) {
          payload.actualPrice = sanitizeCLP(actualEl.value);
        }

        await onSave(payload);
        closeModal();
      });
    },
  });
}

export function openPurchaseModal({ product, pantryMatch = null, onConfirm }) {
  const est = sanitizeCLP(product.estimatedPrice);
  const initialVal = product.actualPrice !== null && product.actualPrice !== undefined ? product.actualPrice : est;

  const html = `
    <form id="purchase-form" class="form-stack">
      <div class="card" style="background: var(--surface-alt); padding: 12px;">
        <div style="font-weight:700; font-size:0.98rem;">${escapeHtml(product.name)}</div>
        <div style="font-size:0.82rem; color:var(--text-muted); margin-top:3px;">
          Estimado: <strong>${formatCLP(est)}</strong> · Cantidad: ${escapeHtml(product.quantity)} ${escapeHtml(product.unit)}
        </div>
        ${
          pantryMatch && Number(pantryMatch.quantity) > 0
            ? `<div style="font-size:0.78rem; color:var(--warning); margin-top:4px; font-weight:600;">En despensa actual: ${escapeHtml(pantryMatch.quantity)} ${escapeHtml(pantryMatch.unit)} disponibles</div>`
            : ''
        }
      </div>

      <div class="field">
        <label class="field-label" for="purchase-actual-input">Precio real pagado (CLP)</label>
        <div class="input-clp-wrap">
          <span class="input-clp-prefix">$</span>
          <input id="purchase-actual-input" class="input" type="text" inputmode="numeric" value="${initialVal}" required />
        </div>
        <span id="purchase-diff-hint" class="field-hint"></span>
      </div>

      <label style="display:flex; align-items:flex-start; gap:8px; padding:10px 12px; background:var(--surface-alt); border-radius:var(--radius-sm); font-size:0.83rem; cursor:pointer;">
        <input type="checkbox" id="purchase-update-pantry" style="margin-top:3px;" />
        <span>Actualizar inventario de <strong>Despensa</strong> al confirmar (+${escapeHtml(parseQuantity(product.quantity))} ${escapeHtml(product.unit)})</span>
      </label>

      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" style="flex:1" id="purchase-cancel-btn">Cancelar</button>
        <button type="submit" class="btn btn-primary" style="flex:1.4">Marcar comprado</button>
      </div>
    </form>
  `;

  mountModal('Registrar compra', html, {
    onMount: () => {
      const input = document.getElementById('purchase-actual-input');
      const hint = document.getElementById('purchase-diff-hint');

      function updateDiff() {
        const real = sanitizeCLP(input.value);
        const diff = est - real;
        if (est === 0) {
          hint.textContent = 'Se registrará este monto como gasto real único.';
        } else if (diff > 0) {
          hint.textContent = `Ahorras ${formatCLP(diff)} respecto a tu estimado.`;
        } else if (diff < 0) {
          hint.textContent = `Pagaste ${formatCLP(Math.abs(diff))} más que lo estimado.`;
        } else {
          hint.textContent = 'Coincide exactamente con tu precio estimado.';
        }
      }

      input.addEventListener('input', updateDiff);
      updateDiff();

      document.getElementById('purchase-cancel-btn')?.addEventListener('click', closeModal);
      setTimeout(() => {
        input?.focus();
        input?.select();
      }, 60);

      document.getElementById('purchase-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const actualPrice = sanitizeCLP(input.value);
        const updatePantry = Boolean(document.getElementById('purchase-update-pantry')?.checked);
        await onConfirm(actualPrice, { updatePantry });
        closeModal();
      });
    },
  });
}

export function openMonthSwitcherModal({ months, activeMonthId, onSelect, onNewMonth }) {
  const itemsHtml = months
    .map((m) => {
      const isActive = m.id === activeMonthId;
      return `
        <button type="button" class="card month-option-btn" data-month-id="${m.id}" style="text-align:left; width:100%; display:flex; align-items:center; justify-content:space-between; border-color:${isActive ? 'var(--primary)' : 'var(--border)'}; background:${isActive ? 'var(--primary-soft)' : 'var(--surface)'};">
          <div>
            <div style="font-weight:750; font-size:0.95rem;">${escapeHtml(m.label)}</div>
            <div style="font-size:0.78rem; color:var(--text-muted);">Presupuesto: ${formatCLP(m.budget)} · ${m.status === 'closed' ? 'Cerrado' : 'Activo'}</div>
          </div>
          ${isActive ? '<span class="badge badge-success">Actual</span>' : ''}
        </button>
      `;
    })
    .join('');

  const html = `
    <div class="form-stack">
      <div style="display:flex; flex-direction:column; gap:8px;">
        ${itemsHtml}
      </div>
      <button type="button" id="switcher-new-month-btn" class="btn btn-primary btn-block">
        + Crear nueva lista mensual
      </button>
    </div>
  `;

  mountModal('Listas mensuales', html, {
    onMount: () => {
      document.querySelectorAll('.month-option-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const monthId = btn.dataset.monthId;
          closeModal();
          await onSelect(monthId);
        });
      });

      document.getElementById('switcher-new-month-btn')?.addEventListener('click', () => {
        closeModal();
        onNewMonth();
      });
    },
  });
}

export function openNewMonthModal({ months, activeMonth, copyUsesActualPrice = true, onCreate }) {
  const existingKeys = new Set(months.map((m) => m.monthKey));
  let suggestedKey = getNextMonthKey(activeMonth?.monthKey);
  let guard = 0;
  while (existingKeys.has(suggestedKey) && guard < 24) {
    suggestedKey = getNextMonthKey(suggestedKey);
    guard += 1;
  }

  const sourceOptions = months
    .map(
      (m) =>
        `<option value="${m.id}" ${m.id === activeMonth?.id ? 'selected' : ''}>${escapeHtml(m.label)}</option>`
    )
    .join('');

  const html = `
    <form id="new-month-form" class="form-stack">
      <div class="field">
        <label class="field-label" for="new-month-key">Mes y año</label>
        <input id="new-month-key" class="input" type="month" value="${suggestedKey}" required />
        <span id="new-month-preview" class="field-hint">${escapeHtml(formatMonthLabel(suggestedKey))}</span>
      </div>

      <div class="field">
        <label class="field-label" for="new-month-budget">Presupuesto mensual (CLP)</label>
        <div class="input-clp-wrap">
          <span class="input-clp-prefix">$</span>
          <input id="new-month-budget" class="input" type="text" inputmode="numeric" value="${sanitizeCLP(activeMonth?.budget ?? 0) || ''}" placeholder="350000" />
        </div>
      </div>

      ${
        months.length > 0
          ? `
        <div class="card" style="background: var(--surface-alt); padding:12px;">
          <label style="display:flex; align-items:center; justify-content:space-between; gap:10px; cursor:pointer;">
            <span style="font-weight:650; font-size:0.88rem;">Copiar lista del mes anterior</span>
            <span class="switch">
              <input id="new-month-copy-toggle" type="checkbox" checked />
              <span class="switch-slider"></span>
            </span>
          </label>
          <div id="copy-options-panel" class="form-stack" style="margin-top:12px;">
            <div class="field">
              <label class="field-label" for="new-month-source">Copiar productos desde</label>
              <select id="new-month-source" class="select">${sourceOptions}</select>
            </div>
            <div class="field">
              <label class="field-label" for="new-month-copy-mode">Qué productos copiar</label>
              <select id="new-month-copy-mode" class="select">
                <option value="all">Todos los productos</option>
                <option value="purchased">Solo los comprados</option>
                <option value="pending">Solo los pendientes</option>
              </select>
            </div>
            <label style="display:flex; align-items:center; gap:8px; font-size:0.82rem; color:var(--text-muted); cursor:pointer;">
              <input id="new-month-use-actual" type="checkbox" ${copyUsesActualPrice ? 'checked' : ''} />
              <span>Usar precios reales anteriores como nuevo estimado</span>
            </label>
          </div>
        </div>
      `
          : ''
      }

      <div id="new-month-error" class="alert-banner is-danger" style="display:none;"></div>

      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" style="flex:1" id="new-month-cancel">Cancelar</button>
        <button type="submit" class="btn btn-primary" style="flex:1.4">Crear lista</button>
      </div>
    </form>
  `;

  mountModal('Nueva lista mensual', html, {
    onMount: () => {
      const keyInput = document.getElementById('new-month-key');
      const previewEl = document.getElementById('new-month-preview');
      const copyToggle = document.getElementById('new-month-copy-toggle');
      const copyPanel = document.getElementById('copy-options-panel');
      const errEl = document.getElementById('new-month-error');

      keyInput?.addEventListener('change', () => {
        if (keyInput.value) {
          previewEl.textContent = formatMonthLabel(keyInput.value);
        }
      });

      copyToggle?.addEventListener('change', () => {
        if (copyPanel) {
          copyPanel.style.display = copyToggle.checked ? 'flex' : 'none';
        }
      });

      document.getElementById('new-month-cancel')?.addEventListener('click', closeModal);

      document.getElementById('new-month-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        errEl.style.display = 'none';
        try {
          const monthKey = keyInput.value;
          const budget = sanitizeCLP(document.getElementById('new-month-budget').value);
          const shouldCopy = Boolean(copyToggle?.checked);
          const copyFromMonthId = shouldCopy ? document.getElementById('new-month-source')?.value : null;
          const copyMode = document.getElementById('new-month-copy-mode')?.value || 'all';
          const useActualAsEstimated = Boolean(document.getElementById('new-month-use-actual')?.checked);

          await onCreate({
            monthKey,
            budget,
            copyFromMonthId,
            copyMode,
            useActualAsEstimated,
          });
          closeModal();
        } catch (err) {
          errEl.textContent = err.message || 'No se pudo crear la lista mensual.';
          errEl.style.display = 'flex';
        }
      });
    },
  });
}

export function openCopyMonthModal({ months, activeMonth, copyUsesActualPrice = true, onCopy }) {
  const candidates = months.filter((m) => m.id !== activeMonth?.id);
  if (candidates.length === 0) {
    mountModal(
      'Copiar lista anterior',
      `<div class="empty-state">
        <p class="empty-title">No hay otro mes guardado aún</p>
        <p class="empty-desc">Cuando tengas más de una lista mensual podrás copiar productos de meses anteriores con un toque.</p>
        <button type="button" class="btn btn-primary" id="copy-empty-close">Entendido</button>
      </div>`,
      {
        onMount: () => document.getElementById('copy-empty-close')?.addEventListener('click', closeModal),
      }
    );
    return;
  }

  const options = candidates
    .map((m) => `<option value="${m.id}">${escapeHtml(m.label)}</option>`)
    .join('');

  const html = `
    <form id="copy-month-form" class="form-stack">
      <p class="section-subtitle">Los productos copiados se agregarán como <strong>pendientes</strong> en <strong>${escapeHtml(activeMonth.label)}</strong> sin duplicar los que ya existen.</p>

      <div class="field">
        <label class="field-label" for="copy-source-month">Mes de origen</label>
        <select id="copy-source-month" class="select">${options}</select>
      </div>

      <div class="field">
        <label class="field-label" for="copy-mode">Productos a copiar</label>
        <select id="copy-mode" class="select">
          <option value="all">Todos los productos</option>
          <option value="purchased">Solo los comprados</option>
          <option value="pending">Solo los pendientes</option>
        </select>
      </div>

      <label style="display:flex; align-items:center; gap:8px; font-size:0.84rem; color:var(--text-muted); cursor:pointer;">
        <input id="copy-use-actual" type="checkbox" ${copyUsesActualPrice ? 'checked' : ''} />
        <span>Usar precios reales pagados como nuevo estimado</span>
      </label>

      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" style="flex:1" id="copy-cancel-btn">Cancelar</button>
        <button type="submit" class="btn btn-primary" style="flex:1.4">Copiar productos</button>
      </div>
    </form>
  `;

  mountModal('Copiar lista de otro mes', html, {
    onMount: () => {
      document.getElementById('copy-cancel-btn')?.addEventListener('click', closeModal);
      document.getElementById('copy-month-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        await onCopy({
          sourceMonthId: document.getElementById('copy-source-month').value,
          copyMode: document.getElementById('copy-mode').value,
          useActualAsEstimated: document.getElementById('copy-use-actual').checked,
        });
        closeModal();
      });
    },
  });
}

export function openConfirmModal({ title, message, confirmLabel = 'Confirmar', danger = false, onConfirm }) {
  const html = `
    <div class="form-stack">
      <p style="margin:0; font-size:0.94rem; color:var(--text-muted);">${escapeHtml(message)}</p>
      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" style="flex:1" id="confirm-cancel-btn">Cancelar</button>
        <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" style="flex:1.2" id="confirm-accept-btn">${escapeHtml(confirmLabel)}</button>
      </div>
    </div>
  `;

  mountModal(title, html, {
    onMount: () => {
      document.getElementById('confirm-cancel-btn')?.addEventListener('click', closeModal);
      document.getElementById('confirm-accept-btn')?.addEventListener('click', async () => {
        closeModal();
        await onConfirm();
      });
    },
  });
}
