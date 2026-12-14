import { PANTRY_CATEGORIES, UNITS } from '../domain/constants.js';
import { escapeHtml } from './icons.js';
import { closeModal, mountModal } from './modals.js';

export function openPantryItemModal({ item = null, defaultCategory = 'despensa', onSave }) {
  const isEdit = Boolean(item);
  const initialCat = item?.category || defaultCategory || 'despensa';
  const initialUnit = item?.unit || 'un';

  const catOptions = PANTRY_CATEGORIES.map(
    (c) => `<option value="${c.id}" ${c.id === initialCat ? 'selected' : ''}>${escapeHtml(c.label)}</option>`
  ).join('');

  const unitOptions = UNITS.map(
    (u) => `<option value="${u.id}" ${u.id === initialUnit ? 'selected' : ''}>${escapeHtml(u.label)}</option>`
  ).join('');

  const html = `
    <form id="pantry-item-form" class="form-stack">
      <div class="field">
        <label class="field-label" for="pan-name">Producto *</label>
        <input id="pan-name" class="input" type="text" required maxlength="100" placeholder="Ej: Leche descremada, Tomates" value="${escapeHtml(item?.name || '')}" />
      </div>

      <div class="form-row-2">
        <div class="field">
          <label class="field-label" for="pan-category">Categoría</label>
          <select id="pan-category" class="select">${catOptions}</select>
        </div>
        <div class="field">
          <label class="field-label" for="pan-brand">Marca (opcional)</label>
          <input id="pan-brand" class="input" type="text" maxlength="60" placeholder="Ej: Soprole" value="${escapeHtml(item?.brand || '')}" />
        </div>
      </div>

      <div class="form-row-2">
        <div class="field">
          <label class="field-label" for="pan-qty">Cantidad disponible</label>
          <input id="pan-qty" class="input" type="number" step="1" min="0" inputmode="numeric" value="${escapeHtml(item?.quantity ?? 1)}" required />
        </div>
        <div class="field">
          <label class="field-label" for="pan-unit">Unidad</label>
          <select id="pan-unit" class="select">${unitOptions}</select>
        </div>
      </div>

      <div class="form-row-2">
        <div class="field">
          <label class="field-label" for="pan-min-stock">Aviso poco stock (<=)</label>
          <input id="pan-min-stock" class="input" type="number" step="1" min="0" inputmode="numeric" value="${escapeHtml(item?.minStock ?? 1)}" />
        </div>
        <div class="field">
          <label class="field-label" for="pan-exp">Vencimiento (opcional)</label>
          <input id="pan-exp" class="input" type="date" value="${escapeHtml(item?.expirationDate || '')}" />
        </div>
      </div>

      <div class="field">
        <label class="field-label" for="pan-notes">Nota (opcional)</label>
        <input id="pan-notes" class="input" type="text" maxlength="100" placeholder="Ej: Despensa alta, refrigerador" value="${escapeHtml(item?.notes || '')}" />
      </div>

      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" style="flex:1;" id="pan-cancel-btn">Cancelar</button>
        <button type="submit" class="btn btn-primary" style="flex:1.4;">${isEdit ? 'Guardar cambios' : 'Agregar a despensa'}</button>
      </div>
    </form>
  `;

  mountModal(isEdit ? 'Editar producto en despensa' : 'Nuevo producto en despensa', html, {
    onMount: () => {
      const form = document.getElementById('pantry-item-form');
      const nameEl = document.getElementById('pan-name');
      document.getElementById('pan-cancel-btn')?.addEventListener('click', closeModal);
      setTimeout(() => nameEl?.focus(), 60);

      form?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = nameEl.value.trim();
        if (!name) return;

        await onSave({
          name,
          category: document.getElementById('pan-category').value,
          brand: document.getElementById('pan-brand').value.trim(),
          quantity: Math.max(0, Number.parseInt(document.getElementById('pan-qty').value || '0', 10) || 0),
          unit: document.getElementById('pan-unit').value,
          minStock: Math.max(0, Number.parseInt(document.getElementById('pan-min-stock').value || '1', 10) || 0),
          expirationDate: document.getElementById('pan-exp').value || null,
          notes: document.getElementById('pan-notes').value.trim(),
        });
        closeModal();
      });
    },
  });
}
