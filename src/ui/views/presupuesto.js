import { CATEGORIES } from '../../domain/constants.js';
import { formatCLP, sanitizeCLP } from '../../domain/currency.js';
import { escapeHtml, getCategoryIconSvg } from '../icons.js';

export function renderPresupuestoView(container, state, actions) {
  const { activeMonth, summary } = state;

  container.innerHTML = `
    <div class="section-header">
      <div>
        <h1 class="section-title" style="font-size:1.12rem;">Presupuesto · ${escapeHtml(activeMonth.label)}</h1>
        <p class="section-subtitle">Define tu tope mensual y distribúyelo por categoría</p>
      </div>
    </div>

    <form id="budget-form" class="form-stack">
      <section class="card form-stack">
        <div class="field">
          <label class="field-label" for="budget-total-input">Presupuesto mensual total (CLP)</label>
          <div class="input-clp-wrap">
            <span class="input-clp-prefix">$</span>
            <input id="budget-total-input" class="input" type="text" inputmode="numeric" value="${summary.totalBudget || ''}" placeholder="350000" />
          </div>
        </div>

        <div class="shopping-summary-strip">
          <div class="mini-stat">
            <span class="mini-stat-label">Gastado real</span>
            <span class="mini-stat-val">${formatCLP(summary.spentReal)}</span>
          </div>
          <div class="mini-stat">
            <span class="mini-stat-label">Disponible</span>
            <span class="mini-stat-val" style="color:${summary.availableBalance < 0 ? 'var(--danger)' : 'var(--success)'};">${formatCLP(summary.availableBalance)}</span>
          </div>
          <div class="mini-stat">
            <span class="mini-stat-label">Asignado cat.</span>
            <span class="mini-stat-val">${formatCLP(summary.allocatedBudgetSum)}</span>
          </div>
        </div>

        ${
          summary.allocatedBudgetSum > summary.totalBudget && summary.totalBudget > 0
            ? `<div class="alert-banner is-warning">
                La suma de tus categorías (${formatCLP(summary.allocatedBudgetSum)}) supera el presupuesto total (${formatCLP(summary.totalBudget)}).
              </div>`
            : ''
        }
      </section>

      <section class="card form-stack">
        <div class="section-header">
          <div>
            <h2 class="section-title">Topes por categoría</h2>
            <p class="section-subtitle">Opcional: controla el gasto en cada área</p>
          </div>
          <button type="button" class="btn-ghost" id="budget-sum-categories-btn">Usar suma</button>
        </div>

        ${summary.categories
          .map((cat) => {
            const pct = cat.budget > 0 ? Math.min(100, Math.round((cat.spentReal / cat.budget) * 100)) : 0;
            const statusText =
              cat.budget > 0
                ? cat.isOverBudget
                  ? `Excedido por ${formatCLP(Math.abs(cat.available))}`
                  : `Disponible ${formatCLP(cat.available)}`
                : 'Sin tope definido';

            return `
              <div class="card" style="background:var(--surface-alt); padding:12px;">
                <div class="category-row-top" style="margin-bottom:8px;">
                  <div class="category-identity">
                    <div class="category-icon" style="background:${cat.softBg}; color:${cat.color};">
                      ${getCategoryIconSvg(cat.id)}
                    </div>
                    <div>
                      <div class="category-name">${escapeHtml(cat.label)}</div>
                      <div class="category-meta">Gastado: ${formatCLP(cat.spentReal)} · Pend: ${formatCLP(cat.pendingEstimated)}</div>
                    </div>
                  </div>
                  <span class="badge ${cat.isOverBudget ? 'badge-danger' : 'badge-neutral'}">${escapeHtml(statusText)}</span>
                </div>

                <div class="input-clp-wrap">
                  <span class="input-clp-prefix">$</span>
                  <input class="input cat-budget-input" data-cat-budget="${cat.id}" type="text" inputmode="numeric" value="${cat.budget || ''}" placeholder="0" aria-label="Presupuesto para ${escapeHtml(cat.label)}" />
                </div>

                ${
                  cat.budget > 0
                    ? `<div class="progress-track" style="margin-top:8px;">
                        <div class="progress-fill" style="width:${pct}%; background:${cat.isOverBudget ? 'var(--danger)' : cat.color};"></div>
                      </div>`
                    : ''
                }
              </div>
            `;
          })
          .join('')}
      </section>

      <button type="submit" class="btn btn-primary btn-block" id="budget-save-btn">
        Guardar presupuesto
      </button>
    </form>
  `;

  document.getElementById('budget-sum-categories-btn')?.addEventListener('click', () => {
    let sum = 0;
    container.querySelectorAll('.cat-budget-input').forEach((inp) => {
      sum += sanitizeCLP(inp.value);
    });
    const totalInput = document.getElementById('budget-total-input');
    if (totalInput) totalInput.value = sum || '';
  });

  document.getElementById('budget-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const budget = sanitizeCLP(document.getElementById('budget-total-input')?.value);
    const categoryBudgets = {};
    for (const cat of CATEGORIES) {
      const inp = container.querySelector(`[data-cat-budget="${cat.id}"]`);
      categoryBudgets[cat.id] = sanitizeCLP(inp?.value);
    }
    await actions.saveBudget({ budget, categoryBudgets });
  });
}
