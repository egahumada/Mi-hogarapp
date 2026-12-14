import { CATEGORIES } from '../domain/constants.js';
import { formatCLP } from '../domain/currency.js';
import { formatShortDate } from '../domain/dates.js';
import { escapeHtml } from './icons.js';
import { closeModal, mountModal } from './modals.js';

export function openRecordPriceModal({
  initialProduct = null,
  onLookupBarcode,
  onSave,
}) {
  const catOptions = CATEGORIES.map(
    (c) =>
      `<option value="${c.id}" ${c.id === (initialProduct?.category || 'despensa') ? 'selected' : ''}>${escapeHtml(c.label)}</option>`
  ).join('');

  const html = `
    <form id="record-price-form" class="form-stack">
      <p class="section-subtitle">
        Registra únicamente un precio real observado en tienda o en la web oficial para compartirlo con tu hogar.
      </p>

      <div class="field">
        <label class="field-label" for="rp-barcode">Código de barras (opcional)</label>
        <div style="display:flex; gap:8px;">
          <input id="rp-barcode" class="input" type="text" inputmode="numeric" placeholder="Ej: 7802200365759" value="${escapeHtml(initialProduct?.barcode || '')}" />
          <button type="button" class="btn btn-secondary btn-sm" id="rp-lookup-barcode-btn">Buscar EAN</button>
        </div>
      </div>

      <div class="field">
        <label class="field-label" for="rp-name">Producto *</label>
        <input id="rp-name" class="input" type="text" required maxlength="140" placeholder="Ej: Arroz Miraflores Grado 1" value="${escapeHtml(initialProduct?.name || '')}" />
      </div>

      <div class="form-row-2">
        <div class="field">
          <label class="field-label" for="rp-brand">Marca</label>
          <input id="rp-brand" class="input" type="text" maxlength="80" placeholder="Ej: Miraflores" value="${escapeHtml(initialProduct?.brand || '')}" />
        </div>
        <div class="field">
          <label class="field-label" for="rp-category">Categoría</label>
          <select id="rp-category" class="select">${catOptions}</select>
        </div>
      </div>

      <div class="form-row-2">
        <div class="field">
          <label class="field-label" for="rp-content">Contenido neto *</label>
          <input id="rp-content" class="input" type="number" step="0.01" min="0.01" value="1" required />
        </div>
        <div class="field">
          <label class="field-label" for="rp-unit">Unidad formato</label>
          <select id="rp-unit" class="select">
            <option value="kg">kg</option>
            <option value="g">g</option>
            <option value="L">L</option>
            <option value="ml">ml</option>
            <option value="un">un</option>
          </select>
        </div>
      </div>

      <div class="form-row-2">
        <div class="field">
          <label class="field-label" for="rp-store">Comercio *</label>
          <select id="rp-store" class="select">
            <option value="lider">Líder Chile</option>
            <option value="tottus">Tottus Chile</option>
            <option value="jumbo">Jumbo</option>
            <option value="santa_isabel">Santa Isabel</option>
            <option value="unimarc">Unimarc</option>
            <option value="acuenta">SuperBodega aCuenta</option>
            <option value="feria_libre">Feria Libre / Vega</option>
            <option value="other_store">Otro comercio</option>
          </select>
        </div>
        <div class="field">
          <label class="field-label" for="rp-price">Precio real (CLP) *</label>
          <div class="input-clp-wrap">
            <span class="input-clp-prefix">$</span>
            <input id="rp-price" class="input" type="text" inputmode="numeric" required placeholder="1690" />
          </div>
        </div>
      </div>

      <div class="field">
        <label class="field-label" for="rp-region">Región / Comuna (opcional)</label>
        <input id="rp-region" class="input" type="text" maxlength="80" placeholder="Ej: Santiago / Maipú" />
      </div>

      <div class="form-row-2">
        <div class="field">
          <label class="field-label" for="rp-channel">Canal</label>
          <select id="rp-channel" class="select">
            <option value="in_store">Presencial</option>
            <option value="online">Online</option>
          </select>
        </div>
        <div class="field">
          <label class="field-label" for="rp-tier">Tipo de precio</label>
          <select id="rp-tier" class="select">
            <option value="regular">Precio normal</option>
            <option value="offer">Oferta</option>
            <option value="loyalty_card">Exclusivo clientes / tarjeta</option>
          </select>
        </div>
      </div>

      <div class="field">
        <label class="field-label" for="rp-promo">Condiciones de promoción (opcional)</label>
        <input id="rp-promo" class="input" type="text" maxlength="120" placeholder="Ej: Pagando con tarjeta o llevando 2 unidades" />
      </div>

      <div class="field">
        <label class="field-label" for="rp-url">Enlace original del producto (opcional)</label>
        <input id="rp-url" class="input" type="url" placeholder="https://www.lider.cl/..." />
      </div>

      <div id="rp-error" class="alert-banner is-danger" style="display:none;"></div>

      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" style="flex:1" id="rp-cancel-btn">Cancelar</button>
        <button type="submit" class="btn btn-primary" style="flex:1.4">Guardar precio real</button>
      </div>
    </form>
  `;

  mountModal('Registrar precio real', html, {
    onMount: () => {
      const errEl = document.getElementById('rp-error');
      document.getElementById('rp-cancel-btn')?.addEventListener('click', closeModal);

      document.getElementById('rp-lookup-barcode-btn')?.addEventListener('click', async () => {
        const code = document.getElementById('rp-barcode').value.trim();
        if (!code || !onLookupBarcode) return;
        try {
          const meta = await onLookupBarcode(code);
          if (meta) {
            if (meta.name) document.getElementById('rp-name').value = meta.name;
            if (meta.brand) document.getElementById('rp-brand').value = meta.brand;
            if (meta.category) document.getElementById('rp-category').value = meta.category;
          }
        } catch {
          // ignore lookup failure
        }
      });

      document.getElementById('record-price-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        errEl.style.display = 'none';
        try {
          const contentVal = Number.parseFloat(document.getElementById('rp-content').value || '1');
          const unitVal = document.getElementById('rp-unit').value;
          await onSave({
            barcode: document.getElementById('rp-barcode').value.trim(),
            name: document.getElementById('rp-name').value.trim(),
            brand: document.getElementById('rp-brand').value.trim(),
            category: document.getElementById('rp-category').value,
            netContent: contentVal,
            contentUnit: unitVal,
            formatLabel: `${contentVal} ${unitVal}`,
            supermarketCode: document.getElementById('rp-store').value,
            priceClp: document.getElementById('rp-price').value,
            regionName: document.getElementById('rp-region')?.value.trim() || '',
            channel: document.getElementById('rp-channel').value,
            priceTier: document.getElementById('rp-tier').value,
            promoConditions: document.getElementById('rp-promo').value.trim(),
            productUrl: document.getElementById('rp-url').value.trim(),
          });
          closeModal();
        } catch (err) {
          errEl.textContent = err.message || 'No se pudo guardar el precio.';
          errEl.style.display = 'flex';
        }
      });
    },
  });
}

export function openPriceHistoryModal({ productName, history = [] }) {
  const rowsHtml =
    history.length > 0
      ? history
          .map(
            (h) => `
        <div class="card" style="padding:10px; display:flex; align-items:center; justify-content:space-between; gap:8px;">
          <div>
            <div style="font-weight:700; font-size:0.86rem;">
              ${h.supermarket === 'lider' ? 'Líder Chile' : 'Tottus Chile'} · ${h.channel === 'online' ? 'Online' : 'Presencial'}
            </div>
            <div style="font-size:0.75rem; color:var(--text-muted);">
              ${escapeHtml(formatShortDate(h.recorded_at))} · ${
                h.price_tier === 'offer'
                  ? 'Oferta'
                  : h.price_tier === 'loyalty_card'
                  ? 'Tarjeta cliente'
                  : 'Normal'
              }
            </div>
          </div>
          <div style="font-weight:800; font-size:0.95rem;">${formatCLP(h.price_clp)}</div>
        </div>
      `
          )
          .join('')
      : `<p class="section-subtitle">No hay registros históricos adicionales para este producto.</p>`;

  mountModal(`Historial · ${productName}`, `<div class="form-stack">${rowsHtml}</div>`);
}
