import { CATEGORY_MAP, PRODUCT_STATUS, normalizeShoppingCategory } from '../../domain/constants.js';
import { formatCLP, formatQuantity } from '../../domain/currency.js';
import { summarizePantry } from '../../domain/pantry.js';
import { escapeHtml, getCategoryIconSvg } from '../icons.js';

export function renderInicioView(container, state, actions) {
  const { activeMonth, products, summary, months, authUser, activeHousehold, migrationCandidate, pantryItems = [] } = state;
  const pantrySummary = summarizePantry(pantryItems);

  const hasBudget = summary.totalBudget > 0;
  const pct = Math.min(100, Math.max(0, summary.progressPercent));
  let pillLabel = `${summary.progressPercent}% usado`;
  let pillClass = '';
  let fillClass = '';

  if (!hasBudget) {
    pillLabel = 'Sin presupuesto';
  } else if (summary.isOverBudget) {
    pillLabel = 'Excedido';
    pillClass = 'is-danger';
    fillClass = 'is-danger';
  } else if (summary.isNearLimit) {
    pillLabel = 'Cerca del límite';
    pillClass = 'is-warning';
    fillClass = 'is-warning';
  }

  const pendingItems = products
    .filter((p) => p.status === PRODUCT_STATUS.PENDING)
    .slice(0, 4);

  const hasOtherMonth = months.length > 1;

  container.innerHTML = `
    <section class="hero-card" aria-label="Resumen financiero del mes">
      <div class="hero-top">
        <div>
          <span class="hero-eyebrow">Dinero disponible · ${escapeHtml(activeMonth.label)}</span>
          <div id="hero-available" class="hero-balance ${summary.availableBalance < 0 ? 'is-negative' : ''}">
            ${formatCLP(summary.availableBalance)}
          </div>
        </div>
        <span class="hero-pill ${pillClass}">${escapeHtml(pillLabel)}</span>
      </div>

      <div class="hero-progress-wrap">
        <div class="hero-progress-track">
          <div class="hero-progress-fill ${fillClass}" style="width: ${hasBudget ? pct : 0}%"></div>
        </div>
        <div class="hero-progress-meta">
          <span>${summary.purchasedCount} de ${summary.itemCount} productos comprados</span>
          <span>${hasBudget ? `${pct}% del presupuesto` : 'Configura tu presupuesto'}</span>
        </div>
      </div>

      <div class="hero-metrics">
        <div class="hero-metric-box">
          <span class="hero-metric-label">Presupuesto mensual</span>
          <span id="hero-budget" class="hero-metric-value">${formatCLP(summary.totalBudget)}</span>
        </div>
        <div class="hero-metric-box">
          <span class="hero-metric-label">Gastos reales</span>
          <span id="hero-spent" class="hero-metric-value">${formatCLP(summary.spentReal)}</span>
        </div>
      </div>

      <div class="hero-submetrics">
        <span>Pendiente est.: <strong>${formatCLP(summary.pendingEstimated)}</strong></span>
        <span>Saldo proyectado: <strong>${formatCLP(summary.projectedBalance)}</strong></span>
      </div>
    </section>

    ${
      authUser && !activeHousehold
        ? `
      <div class="alert-banner is-warning">
        <div style="flex:1;">
          <strong>Falta seleccionar un hogar familiar</strong>
          <div style="font-size:0.8rem; color:var(--text-muted); margin-top:2px;">
            Crea un hogar o acepta una invitación para que tus productos y presupuesto se guarden en Supabase.
          </div>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="inicio-setup-hh-btn">Configurar</button>
      </div>
    `
        : ''
    }

    ${
      activeHousehold && migrationCandidate?.hasData && !migrationCandidate?.alreadyMigrated
        ? `
      <div class="alert-banner is-info">
        <div style="flex:1;">
          <strong>Tienes datos locales sin importar</strong>
          <div style="font-size:0.8rem; color:var(--text-muted); margin-top:2px;">
            ${migrationCandidate.counts.products} producto(s) y ${migrationCandidate.counts.months} mes(es) en este dispositivo pueden sumarse a "${escapeHtml(activeHousehold.name)}".
          </div>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="inicio-migrate-btn">Importar</button>
      </div>
    `
        : ''
    }

    ${
      !hasBudget
        ? `
      <div class="alert-banner is-info">
        <div style="flex:1;">
          <strong>Define tu presupuesto de ${escapeHtml(activeMonth.label)}</strong>
          <div style="font-size:0.8rem; color:var(--text-muted); margin-top:2px;">
            Así podrás controlar automáticamente cuánto dinero disponible te queda al comprar.
          </div>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="inicio-set-budget-btn">Configurar</button>
      </div>
    `
        : ''
    }

    <div class="quick-actions-grid">
      <button type="button" class="btn btn-primary" id="inicio-add-product-btn">
        + Agregar producto
      </button>
      <button type="button" class="btn btn-secondary" id="inicio-go-compras-btn">
        Ver compras (${summary.pendingCount})
      </button>
    </div>

    ${
      pantrySummary.alertCount > 0
        ? `
      <div class="alert-banner is-warning">
        <div style="flex:1;">
          <strong>Avisos de Despensa</strong>
          <div style="font-size:0.78rem; color:var(--text-muted); margin-top:2px;">
            ${pantrySummary.expiringCount + pantrySummary.expiredCount} por vencer · ${pantrySummary.outOfStockCount + pantrySummary.lowStockCount} agotados o con poco stock
          </div>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" id="inicio-go-pantry-btn">Despensa</button>
      </div>
    `
        : ''
    }

    ${
      products.length === 0
        ? `
      <div class="card empty-state">
        <div class="empty-icon">
          <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="9" cy="20" r="1.5"/><circle cx="17" cy="20" r="1.5"/>
            <path d="M3 4h2l2.4 10.5a1.5 1.5 0 0 0 1.5 1.2h8.8a1.5 1.5 0 0 0 1.45-1.1L21 7H6"/>
          </svg>
        </div>
        <h3 class="empty-title">Tu lista de ${escapeHtml(activeMonth.label)} está vacía</h3>
        <p class="empty-desc">Agrega tus primeros productos o copia la lista del mes anterior para empezar en segundos.</p>
        <div style="display:flex; flex-wrap:wrap; gap:8px; justify-content:center; margin-top:4px;">
          ${
            hasOtherMonth
              ? `<button type="button" class="btn btn-secondary btn-sm" id="inicio-copy-prev-btn">Copiar mes anterior</button>`
              : `<button type="button" class="btn btn-secondary btn-sm" id="inicio-demo-btn">Cargar lista de ejemplo</button>`
          }
          <button type="button" class="btn btn-primary btn-sm" id="inicio-new-month-btn">Nueva lista mensual</button>
        </div>
      </div>
    `
        : ''
    }

    <section class="card">
      <div class="section-header" style="margin-bottom: 12px;">
        <div>
          <h2 class="section-title">Gastos por categoría</h2>
          <p class="section-subtitle">Las 5 áreas esenciales de tu hogar</p>
        </div>
        <button type="button" class="btn-ghost" id="inicio-go-budget-btn">Ajustar</button>
      </div>

      <div class="category-list">
        ${summary.categories
          .map((cat) => {
            const barWidth =
              cat.budget > 0
                ? Math.min(100, Math.round((cat.spentReal / cat.budget) * 100))
                : summary.spentReal > 0
                ? Math.min(100, Math.round((cat.spentReal / summary.spentReal) * 100))
                : 0;
            const barColor = cat.isOverBudget ? 'var(--danger)' : cat.color;

            return `
              <div class="category-row">
                <div class="category-row-top">
                  <div class="category-identity">
                    <div class="category-icon" style="background:${cat.softBg}; color:${cat.color};">
                      ${getCategoryIconSvg(cat.id)}
                    </div>
                    <div>
                      <div class="category-name">${escapeHtml(cat.label)}</div>
                      <div class="category-meta">${cat.purchasedCount}/${cat.itemCount} comprados${cat.budget > 0 ? ` · Tope ${formatCLP(cat.budget)}` : ''}</div>
                    </div>
                  </div>
                  <div class="category-amounts">
                    <div class="category-spent" style="color:${cat.isOverBudget ? 'var(--danger)' : 'var(--text)'};">
                      ${formatCLP(cat.spentReal)}
                    </div>
                    <div class="category-est">Pend. ${formatCLP(cat.pendingEstimated)}</div>
                  </div>
                </div>
                <div class="progress-track">
                  <div class="progress-fill" style="width:${barWidth}%; background:${barColor};"></div>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    </section>

    ${
      pendingItems.length > 0
        ? `
      <section class="card">
        <div class="section-header" style="margin-bottom: 10px;">
          <div>
            <h2 class="section-title">Próximos por comprar</h2>
            <p class="section-subtitle">Toca el check al comprar para registrar su precio real</p>
          </div>
          <button type="button" class="btn-ghost" id="inicio-see-all-pending-btn">Todos</button>
        </div>

        <div style="display:flex; flex-direction:column; gap:8px;">
          ${pendingItems
            .map((p) => {
              const cat = CATEGORY_MAP[normalizeShoppingCategory(p.category)];
              return `
                <div class="product-card" style="padding:10px 12px;">
                  <button type="button" class="check-btn" data-quick-buy="${p.id}" aria-label="Marcar ${escapeHtml(p.name)} como comprado">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                  </button>
                  <div class="product-body">
                    <div class="product-title-row">
                      <span class="product-name">${escapeHtml(p.name)}</span>
                      <span class="product-qty-badge">${escapeHtml(formatQuantity(p.quantity, p.unit))}</span>
                    </div>
                    <div class="product-prices">
                      <span class="badge badge-neutral" style="color:${cat?.color};">${escapeHtml(cat?.label || p.category)}</span>
                      <span class="price-est">Est. ${formatCLP(p.estimatedPrice)}</span>
                    </div>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      </section>
    `
        : ''
    }
  `;

  document.getElementById('inicio-set-budget-btn')?.addEventListener('click', () => actions.navigate('presupuesto'));
  document.getElementById('inicio-setup-hh-btn')?.addEventListener('click', () => actions.openHouseholdManager());
  document.getElementById('inicio-migrate-btn')?.addEventListener('click', () => actions.migrateLocalData());
  document.getElementById('inicio-go-budget-btn')?.addEventListener('click', () => actions.navigate('presupuesto'));
  document.getElementById('inicio-go-compras-btn')?.addEventListener('click', () => actions.navigate('compras'));
  document.getElementById('inicio-go-pantry-btn')?.addEventListener('click', () => actions.navigate('despensa'));
  document.getElementById('inicio-see-all-pending-btn')?.addEventListener('click', () => actions.navigate('compras'));
  document.getElementById('inicio-add-product-btn')?.addEventListener('click', () => actions.openAddProduct());
  document.getElementById('inicio-copy-prev-btn')?.addEventListener('click', () => actions.openCopyMonth());
  document.getElementById('inicio-new-month-btn')?.addEventListener('click', () => actions.openNewMonth());
  document.getElementById('inicio-demo-btn')?.addEventListener('click', () => actions.loadDemo());

  container.querySelectorAll('[data-quick-buy]').forEach((btn) => {
    btn.addEventListener('click', () => actions.toggleProductStatus(btn.dataset.quickBuy));
  });
}
