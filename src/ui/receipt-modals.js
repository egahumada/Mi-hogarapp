import { CATEGORIES, UNITS } from '../domain/constants.js';
import { formatCLP, sanitizeCLP } from '../domain/currency.js';
import { getTodayIsoDate } from '../domain/pantry.js';
import { classifyReceiptCategory, parseReceiptText } from '../receipts/receipt-parser.js';
import { escapeHtml } from './icons.js';
import { closeModal, mountModal } from './modals.js';

const SUPERMARKET_OPTIONS = [
  { code: 'lider', name: 'Líder' },
  { code: 'tottus', name: 'Tottus' },
  { code: 'jumbo', name: 'Jumbo' },
  { code: 'santa_isabel', name: 'Santa Isabel' },
  { code: 'unimarc', name: 'Unimarc' },
  { code: 'acuenta', name: 'SuperBodega aCuenta' },
  { code: 'feria', name: 'Feria / Verdulería' },
  { code: 'other', name: 'Otro supermercado' },
];

export function openScanReceiptModal({
  activeMonthLabel = 'Mes actual',
  onRunOcr,
  onConfirmSave,
}) {
  const today = getTodayIsoDate();
  let currentDraft = {
    supermarket: 'Otro supermercado',
    supermarketCode: 'other',
    receiptDate: today,
    totalClp: 0,
    ocrEngine: 'manual',
    rawText: '',
    items: [],
  };

  const html = `
    <div id="receipt-scanner-wrap" class="form-stack">
      <div class="card" style="background:var(--surface-alt); padding:12px;">
        <div style="font-weight:750; font-size:0.9rem;">1. Captura o sube tu boleta</div>
        <p class="section-subtitle" style="margin-top:2px;">
          OCR gratuito en tu navegador (Líder, Tottus y otros supermercados). Revisa y corrige todo antes de guardar.
        </p>
        <div class="quick-actions-grid" style="margin-top:10px;">
          <label class="btn btn-primary btn-sm" for="receipt-camera-input" style="cursor:pointer;">
            Tomar foto
            <input id="receipt-camera-input" type="file" accept="image/*" capture="environment" style="display:none;" />
          </label>
          <label class="btn btn-secondary btn-sm" for="receipt-file-input" style="cursor:pointer;">
            Subir imagen
            <input id="receipt-file-input" type="file" accept="image/*" style="display:none;" />
          </label>
        </div>

        <div id="receipt-ocr-status" style="display:none; margin-top:10px; font-size:0.82rem; color:var(--primary); font-weight:600;"></div>

        <details style="margin-top:10px;">
          <summary style="font-size:0.78rem; color:var(--text-muted); cursor:pointer; font-weight:600;">
            Pegar texto de boleta o ingreso manual
          </summary>
          <div class="form-stack" style="margin-top:8px; gap:8px;">
            <textarea id="receipt-raw-text" class="input" rows="4" style="min-height:84px; padding:8px 10px; font-size:0.78rem; font-family:monospace;" placeholder="Ejemplo:
HIPER LIDER
12/12/2026
ARROZ TUCAPEL 1KG     1.890
TOMATE LARGA VIDA KG  2.100
TOTAL                 3.990"></textarea>
            <button type="button" class="btn btn-secondary btn-sm" id="receipt-parse-text-btn">Reconocer desde texto</button>
          </div>
        </details>
      </div>

      <form id="receipt-review-form" class="form-stack">
        <div style="font-weight:750; font-size:0.9rem;">2. Revisar y corregir antes de guardar</div>

        <div class="form-row-2">
          <div class="field">
            <label class="field-label" for="rec-store">Supermercado</label>
            <select id="rec-store" class="select">
              ${SUPERMARKET_OPTIONS.map(
                (s) => `<option value="${s.code}">${escapeHtml(s.name)}</option>`
              ).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="rec-date">Fecha</label>
            <input id="rec-date" class="input" type="date" value="${escapeHtml(today)}" required />
          </div>
        </div>

        <div class="section-header" style="margin-top:2px;">
          <span style="font-weight:700; font-size:0.86rem;">Productos detectados (<span id="rec-items-count">0</span>)</span>
          <button type="button" class="btn btn-secondary btn-sm" id="rec-add-item-btn">+ Agregar producto</button>
        </div>

        <div id="rec-items-list" class="form-stack" style="gap:8px;"></div>

        <div class="field">
          <label class="field-label" for="rec-total">Total de la compra (CLP)</label>
          <div class="input-clp-wrap">
            <span class="input-clp-prefix">$</span>
            <input id="rec-total" class="input" type="text" inputmode="numeric" value="0" required />
          </div>
          <span id="rec-sum-hint" class="field-hint">Suma de ítems: $0</span>
        </div>

        <div class="card" style="background:var(--surface-alt); padding:10px 12px; display:flex; flex-direction:column; gap:8px;">
          <label style="display:flex; align-items:flex-start; gap:8px; font-size:0.83rem; cursor:pointer;">
            <input type="checkbox" id="rec-apply-shopping" checked style="margin-top:3px;" />
            <span>Registrar compra y actualizar precios reales en <strong>${escapeHtml(activeMonthLabel)}</strong></span>
          </label>
          <label style="display:flex; align-items:flex-start; gap:8px; font-size:0.83rem; cursor:pointer;">
            <input type="checkbox" id="rec-apply-pantry" style="margin-top:3px;" />
            <span>Agregar / sumar estos productos al inventario de <strong>Despensa</strong></span>
          </label>
        </div>

        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" style="flex:1;" id="rec-cancel-btn">Cancelar</button>
          <button type="submit" class="btn btn-primary" style="flex:1.6;" id="rec-save-btn">Confirmar y guardar boleta</button>
        </div>
      </form>
    </div>
  `;

  mountModal('Escanear boleta', html, {
    onMount: () => {
      const storeEl = document.getElementById('rec-store');
      const dateEl = document.getElementById('rec-date');
      const totalEl = document.getElementById('rec-total');
      const sumHintEl = document.getElementById('rec-sum-hint');
      const itemsListEl = document.getElementById('rec-items-list');
      const itemsCountEl = document.getElementById('rec-items-count');
      const statusEl = document.getElementById('receipt-ocr-status');
      const rawTextEl = document.getElementById('receipt-raw-text');

      function updateTotalHint() {
        const sum = currentDraft.items.reduce((acc, it) => acc + sanitizeCLP(it.priceClp), 0);
        if (sumHintEl) sumHintEl.textContent = `Suma de ítems reconocidos: ${formatCLP(sum)}`;
        if (itemsCountEl) itemsCountEl.textContent = String(currentDraft.items.length);
      }

      function renderItems() {
        if (!itemsListEl) return;
        if (currentDraft.items.length === 0) {
          itemsListEl.innerHTML = `
            <div style="font-size:0.8rem; color:var(--text-muted); padding:10px; border:1px dashed var(--border); border-radius:var(--radius-sm); text-align:center;">
              Aún no hay productos en revisión. Sube una boleta, pega el texto o toca "+ Agregar producto".
            </div>
          `;
          updateTotalHint();
          return;
        }

        itemsListEl.innerHTML = currentDraft.items
          .map(
            (it, idx) => `
          <div class="receipt-item-row card" data-rec-idx="${idx}" style="padding:10px; background:var(--surface-alt); gap:6px; display:flex; flex-direction:column;">
            <div style="display:flex; gap:6px; align-items:center;">
              <input type="text" class="input rec-item-name" data-idx="${idx}" value="${escapeHtml(it.name)}" placeholder="Producto" style="min-height:38px; flex:1;" required />
              <button type="button" class="icon-action-btn is-danger rec-remove-item" data-idx="${idx}" aria-label="Quitar ítem">✕</button>
            </div>
            <div style="display:grid; grid-template-columns: 70px 82px 1fr 100px; gap:6px;">
              <input type="number" step="1" min="1" class="input rec-item-qty" data-idx="${idx}" value="${escapeHtml(it.quantity)}" title="Cantidad" style="min-height:36px; padding:4px 8px;" />
              <select class="select rec-item-unit" data-idx="${idx}" style="min-height:36px; padding:4px 6px; font-size:0.8rem;">
                ${UNITS.map((u) => `<option value="${u.id}" ${u.id === it.unit ? 'selected' : ''}>${escapeHtml(u.id)}</option>`).join('')}
              </select>
              <select class="select rec-item-cat" data-idx="${idx}" style="min-height:36px; padding:4px 6px; font-size:0.8rem;">
                ${CATEGORIES.map((c) => `<option value="${c.id}" ${c.id === it.category ? 'selected' : ''}>${escapeHtml(c.label)}</option>`).join('')}
              </select>
              <input type="text" inputmode="numeric" class="input rec-item-price" data-idx="${idx}" value="${sanitizeCLP(it.priceClp)}" placeholder="$" style="min-height:36px; padding:4px 8px; text-align:right;" />
            </div>
          </div>
        `
          )
          .join('');

        itemsListEl.querySelectorAll('.rec-item-name').forEach((el) => {
          el.addEventListener('input', (e) => {
            const idx = Number(e.target.dataset.idx);
            currentDraft.items[idx].name = e.target.value;
          });
        });

        itemsListEl.querySelectorAll('.rec-item-qty').forEach((el) => {
          el.addEventListener('input', (e) => {
            const idx = Number(e.target.dataset.idx);
            currentDraft.items[idx].quantity = Math.max(1, Number.parseInt(e.target.value || '1', 10) || 1);
          });
        });

        itemsListEl.querySelectorAll('.rec-item-unit').forEach((el) => {
          el.addEventListener('change', (e) => {
            const idx = Number(e.target.dataset.idx);
            currentDraft.items[idx].unit = e.target.value;
          });
        });

        itemsListEl.querySelectorAll('.rec-item-cat').forEach((el) => {
          el.addEventListener('change', (e) => {
            const idx = Number(e.target.dataset.idx);
            currentDraft.items[idx].category = e.target.value;
          });
        });

        itemsListEl.querySelectorAll('.rec-item-price').forEach((el) => {
          el.addEventListener('input', (e) => {
            const idx = Number(e.target.dataset.idx);
            currentDraft.items[idx].priceClp = sanitizeCLP(e.target.value);
            const sum = currentDraft.items.reduce((acc, it) => acc + sanitizeCLP(it.priceClp), 0);
            totalEl.value = String(sum);
            updateTotalHint();
          });
        });

        itemsListEl.querySelectorAll('.rec-remove-item').forEach((el) => {
          el.addEventListener('click', () => {
            const idx = Number(el.dataset.idx);
            currentDraft.items.splice(idx, 1);
            const sum = currentDraft.items.reduce((acc, it) => acc + sanitizeCLP(it.priceClp), 0);
            totalEl.value = String(sum);
            renderItems();
          });
        });

        updateTotalHint();
      }

      function applyParsedDraft(parsed) {
        currentDraft = {
          supermarket: parsed.supermarket || 'Otro supermercado',
          supermarketCode: parsed.supermarketCode || 'other',
          receiptDate: parsed.receiptDate || today,
          totalClp: sanitizeCLP(parsed.totalClp),
          ocrEngine: parsed.ocrEngine || 'text_parser',
          rawText: parsed.rawText || '',
          items: (parsed.items || []).map((it) => ({
            name: it.name,
            quantity: Math.max(1, Number(it.quantity) || 1),
            unit: it.unit || 'un',
            category: it.category || classifyReceiptCategory(it.name),
            priceClp: sanitizeCLP(it.priceClp),
          })),
        };

        if (storeEl) storeEl.value = SUPERMARKET_OPTIONS.some((s) => s.code === currentDraft.supermarketCode) ? currentDraft.supermarketCode : 'other';
        if (dateEl) dateEl.value = currentDraft.receiptDate;
        if (totalEl) totalEl.value = String(currentDraft.totalClp);
        if (rawTextEl && currentDraft.rawText) rawTextEl.value = currentDraft.rawText;
        renderItems();
      }

      async function handleImageSelected(file) {
        if (!file) return;
        if (statusEl) {
          statusEl.style.display = 'block';
          statusEl.style.color = 'var(--primary)';
          statusEl.textContent = 'Analizando imagen de boleta...';
        }

        try {
          const parsed = await onRunOcr(file, {
            onProgress: ({ stage }) => {
              if (statusEl) statusEl.textContent = stage;
            },
          });
          applyParsedDraft(parsed);
          if (statusEl) {
            statusEl.textContent =
              parsed.items.length > 0
                ? `Se detectaron ${parsed.items.length} productos en ${parsed.supermarket}. Revisa y corrige si es necesario.`
                : 'OCR finalizado sin líneas claras. Puedes editar o agregar productos abajo.';
          }
        } catch (err) {
          if (statusEl) {
            statusEl.style.color = 'var(--danger)';
            statusEl.textContent = err.message || 'No se pudo leer la imagen. Puedes agregar los datos manualmente.';
          }
        }
      }

      document.getElementById('receipt-camera-input')?.addEventListener('change', (e) => {
        handleImageSelected(e.target.files?.[0]);
      });

      document.getElementById('receipt-file-input')?.addEventListener('change', (e) => {
        handleImageSelected(e.target.files?.[0]);
      });

      document.getElementById('receipt-parse-text-btn')?.addEventListener('click', () => {
        const text = rawTextEl?.value || '';
        if (!text.trim()) return;
        const parsed = parseReceiptText(text);
        applyParsedDraft({ ...parsed, ocrEngine: 'text_parser' });
        if (statusEl) {
          statusEl.style.display = 'block';
          statusEl.style.color = 'var(--primary)';
          statusEl.textContent = `Texto procesado: ${parsed.items.length} productos detectados.`;
        }
      });

      document.getElementById('rec-add-item-btn')?.addEventListener('click', () => {
        currentDraft.items.push({
          name: '',
          quantity: 1,
          unit: 'un',
          category: 'despensa',
          priceClp: 0,
        });
        renderItems();
      });

      document.getElementById('rec-cancel-btn')?.addEventListener('click', closeModal);
      renderItems();

      document.getElementById('receipt-review-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const validItems = currentDraft.items
          .map((it) => ({ ...it, name: String(it.name || '').trim() }))
          .filter((it) => it.name.length > 0);

        if (validItems.length === 0) {
          if (statusEl) {
            statusEl.style.display = 'block';
            statusEl.style.color = 'var(--danger)';
            statusEl.textContent = 'Agrega o reconoce al menos un producto antes de guardar la boleta.';
          }
          return;
        }

        const selectedStoreCode = storeEl?.value || 'other';
        const selectedStoreName =
          SUPERMARKET_OPTIONS.find((s) => s.code === selectedStoreCode)?.name || 'Otro supermercado';

        await onConfirmSave({
          receiptInput: {
            supermarket: selectedStoreName,
            supermarketCode: selectedStoreCode,
            receiptDate: dateEl?.value || today,
            totalClp: sanitizeCLP(totalEl?.value),
            ocrEngine: currentDraft.ocrEngine,
            rawText: rawTextEl?.value || currentDraft.rawText || '',
            items: validItems,
          },
          applyToShopping: Boolean(document.getElementById('rec-apply-shopping')?.checked),
          applyToPantry: Boolean(document.getElementById('rec-apply-pantry')?.checked),
        });

        closeModal();
      });
    },
  });
}

export function openReceiptDetailModal(receipt) {
  const items = Array.isArray(receipt?.items) ? receipt.items : [];
  const html = `
    <div class="form-stack">
      <div class="card" style="background:var(--surface-alt); padding:12px;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
          <strong>${escapeHtml(receipt.supermarket || 'Supermercado')}</strong>
          <span style="font-weight:800; color:var(--primary);">${formatCLP(receipt.totalClp)}</span>
        </div>
        <div style="font-size:0.78rem; color:var(--text-muted); margin-top:4px;">
          Fecha: ${escapeHtml(receipt.receiptDate || '')} · ${items.length} ítems
          ${receipt.appliedToShopping ? ' · Aplicada a Compras' : ''}
          ${receipt.appliedToPantry ? ' · Sumada a Despensa' : ''}
        </div>
      </div>

      <div class="form-stack" style="gap:6px;">
        ${items
          .map(
            (it) => `
          <div style="display:flex; justify-content:space-between; gap:8px; padding:8px 10px; border:1px solid var(--border); border-radius:var(--radius-sm); font-size:0.84rem;">
            <div>
              <div style="font-weight:650;">${escapeHtml(it.name)}</div>
              <div style="font-size:0.74rem; color:var(--text-muted);">${escapeHtml(it.quantity)} ${escapeHtml(it.unit)}</div>
            </div>
            <strong>${formatCLP(it.priceClp)}</strong>
          </div>
        `
          )
          .join('')}
      </div>

      <button type="button" class="btn btn-secondary btn-block" id="rec-detail-close-btn">Cerrar</button>
    </div>
  `;

  mountModal('Detalle de boleta', html, {
    onMount: () => {
      document.getElementById('rec-detail-close-btn')?.addEventListener('click', closeModal);
    },
  });
}
