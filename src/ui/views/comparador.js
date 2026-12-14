import { CATEGORIES } from '../../domain/constants.js';
import { formatCLP } from '../../domain/currency.js';
import { formatShortDate } from '../../domain/dates.js';
import { escapeHtml } from '../icons.js';

function tierLabel(tier) {
  if (tier === 'offer') return 'Oferta';
  if (tier === 'loyalty_card') return 'Clientes / Tarjeta';
  return 'Normal';
}

function channelLabel(channel) {
  return channel === 'online' ? 'Online' : 'Presencial';
}

function renderStoreOfferBox(storeName, storeCode, offer, isWinner) {
  if (!offer) {
    return `
      <div class="cmp-store-box is-missing">
        <div class="cmp-store-head">
          <span class="cmp-store-name">${escapeHtml(storeName)}</span>
        </div>
        <div style="font-size:0.8rem; color:var(--text-muted); margin-top:6px;">
          Sin coincidencia disponible
        </div>
      </div>
    `;
  }

  const normalizedLabel = offer.normalizedPrice
    ? `${formatCLP(offer.normalizedPrice)} / ${offer.measure.baseUnit}`
    : '';

  return `
    <div class="cmp-store-box ${isWinner ? 'is-winner' : ''}">
      <div class="cmp-store-head">
        <span class="cmp-store-name">${escapeHtml(storeName)}</span>
        ${isWinner ? '<span class="badge badge-success">Más barato</span>' : ''}
      </div>

      <div class="cmp-store-price">${formatCLP(offer.priceClp)}</div>
      ${normalizedLabel ? `<div class="cmp-store-norm">${escapeHtml(normalizedLabel)} (${escapeHtml(offer.formatLabel)})</div>` : ''}

      <div class="cmp-tags">
        <span class="badge badge-neutral">${channelLabel(offer.channel)}</span>
        <span class="badge ${offer.priceTier === 'regular' ? 'badge-neutral' : 'badge-warning'}">${tierLabel(offer.priceTier)}</span>
        ${offer.isStale ? '<span class="badge badge-danger">Dato antiguo</span>' : ''}
      </div>

      ${offer.promoConditions ? `<div class="cmp-meta-line">${escapeHtml(offer.promoConditions)}</div>` : ''}

      <div class="cmp-meta-line">
        ${escapeHtml(formatShortDate(offer.fetchedAt))} · ${escapeHtml(offer.sourceName)}
      </div>

      <div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:6px;">
        ${
          offer.productUrl
            ? `<a href="${escapeHtml(offer.productUrl)}" target="_blank" rel="noopener noreferrer" class="icon-action-btn" style="text-decoration:none;">Ver producto</a>`
            : ''
        }
        ${
          offer.catalogProductId
            ? `<button type="button" class="icon-action-btn" data-cmp-history="${escapeHtml(offer.catalogProductId)}" data-cmp-history-name="${escapeHtml(offer.name)}">Historial</button>`
            : ''
        }
      </div>
    </div>
  `;
}

export function renderComparadorView(container, state, actions) {
  const { comparator, authUser, activeHousehold, activeMonth, products } = state;
  const mode = comparator.mode || 'search';
  const filters = comparator.filters || { query: '', brand: '', category: 'all', formatLabel: '', barcode: '' };

  const searchResults = comparator.searchResults || [];
  const listComparison = comparator.listComparison || null;

  container.innerHTML = `
    <div class="section-header">
      <div>
        <h1 class="section-title" style="font-size:1.12rem;">Comparador Líder vs Tottus</h1>
        <p class="section-subtitle">Compara precios reales normalizados por kg, litro o unidad</p>
      </div>
      ${
        authUser && activeHousehold
          ? `<button type="button" class="btn btn-primary btn-sm" id="cmp-record-btn">+ Precio real</button>`
          : ''
      }
    </div>

    <div class="segmented-toggle" role="tablist" aria-label="Modo del comparador">
      <button type="button" class="segmented-btn ${mode === 'search' ? 'is-active' : ''}" data-cmp-mode="search">Buscar productos</button>
      <button type="button" class="segmented-btn ${mode === 'list' ? 'is-active' : ''}" data-cmp-mode="list">Mi lista (${products.length})</button>
    </div>

    <section class="card" style="padding:12px; background:var(--surface-alt); font-size:0.79rem;">
      <div style="font-weight:700; margin-bottom:4px;">Fuentes de datos reales</div>
      <div style="display:flex; flex-direction:column; gap:3px; color:var(--text-muted);">
        <span>• <strong>Open Prices (Open Food Facts):</strong> Conectada (precios reales comunitarios CC0/ODbL en Chile).</span>
        <span>• <strong>Catálogo familiar (Supabase):</strong> ${authUser && activeHousehold ? 'Activo para tu hogar.' : 'Inicia sesión y crea un hogar para guardar precios reales observados.'}</span>
        <span>• <strong>APIs comerciales Líder / Tottus:</strong> Integración oficial pendiente (requiere credenciales partner autorizadas en backend; sin scraping no autorizado ni precios ficticios).</span>
      </div>
    </section>

    ${
      mode === 'search'
        ? `
      <form id="cmp-search-form" class="card form-stack">
        <div class="field">
          <label class="field-label" for="cmp-query">Producto</label>
          <input id="cmp-query" class="input" type="search" placeholder="Ej: Salsa de tomate, Rapiditas, Gelatina..." value="${escapeHtml(filters.query)}" />
        </div>

        <div class="form-row-2">
          <div class="field">
            <label class="field-label" for="cmp-brand">Marca</label>
            <input id="cmp-brand" class="input" type="text" placeholder="Opcional" value="${escapeHtml(filters.brand)}" />
          </div>
          <div class="field">
            <label class="field-label" for="cmp-format">Formato</label>
            <input id="cmp-format" class="input" type="text" placeholder="Ej: 1 kg, 1 L" value="${escapeHtml(filters.formatLabel)}" />
          </div>
        </div>

        <div class="form-row-2">
          <div class="field">
            <label class="field-label" for="cmp-category">Categoría</label>
            <select id="cmp-category" class="select">
              <option value="all" ${filters.category === 'all' ? 'selected' : ''}>Todas</option>
              ${CATEGORIES.map(
                (c) => `<option value="${c.id}" ${filters.category === c.id ? 'selected' : ''}>${escapeHtml(c.label)}</option>`
              ).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="cmp-barcode">Código de barras</label>
            <input id="cmp-barcode" class="input" type="text" inputmode="numeric" placeholder="EAN / UPC" value="${escapeHtml(filters.barcode)}" />
          </div>
        </div>

        <div style="display:flex; gap:8px;">
          <button type="submit" class="btn btn-primary" style="flex:1;" id="cmp-search-submit">
            ${comparator.loading ? 'Consultando...' : 'Buscar precios reales'}
          </button>
          <button type="button" class="btn btn-secondary" id="cmp-load-all-btn">Ver disponibles</button>
        </div>
      </form>

      ${
        comparator.warnings?.length
          ? `<div class="alert-banner is-warning">${escapeHtml(comparator.warnings.join(' · '))}</div>`
          : ''
      }

      ${
        comparator.searchedOnce && searchResults.length === 0
          ? `
        <div class="card empty-state">
          <h3 class="empty-title">Sin precios reales encontrados para esta búsqueda</h3>
          <p class="empty-desc">
            Open Prices aún tiene cobertura parcial en Chile y las APIs oficiales de Líder/Tottus están pendientes de autorización. Puedes registrar un precio real observado en tienda o boleta para guardarlo en tu catálogo familiar.
          </p>
          ${
            authUser && activeHousehold
              ? `<button type="button" class="btn btn-primary btn-sm" id="cmp-empty-record-btn">+ Registrar precio real</button>`
              : ''
          }
        </div>
      `
          : ''
      }

      <div class="form-stack">
        ${searchResults
          .map((item) => {
            const c = item.comparison;
            let verdictText = 'Disponible en un solo supermercado';
            if (c.status === 'compared') {
              if (c.cheapestStore === 'tie') {
                verdictText = `Empate por ${c.baseUnit} (${formatCLP(c.lider.normalizedPrice)} / ${c.baseUnit})`;
              } else {
                const winnerName = c.cheapestStore === 'lider' ? 'Líder' : 'Tottus';
                verdictText = `${winnerName} es más barato · Ahorro est. ${formatCLP(c.potentialSavings)} (${formatCLP(c.normalizedDiff)}/${c.baseUnit})`;
              }
            } else if (c.status === 'incompatible_formats') {
              verdictText = 'Formatos no comparables directamente (distinta unidad)';
            }

            return `
              <article class="card form-stack" style="gap:10px;">
                <div style="display:flex; gap:10px; align-items:center;">
                  ${
                    item.imageUrl
                      ? `<img src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.name)}" style="width:52px; height:52px; object-fit:cover; border-radius:10px; border:1px solid var(--border); flex-shrink:0;" loading="lazy" />`
                      : ''
                  }
                  <div style="min-width:0; flex:1;">
                    <div style="font-weight:750; font-size:0.96rem;">${escapeHtml(item.name)}</div>
                    <div style="font-size:0.78rem; color:var(--text-muted);">
                      ${item.brand ? `${escapeHtml(item.brand)} · ` : ''}${escapeHtml(item.formatLabel || '')}
                      ${item.barcode ? ` · EAN ${escapeHtml(item.barcode)}` : ''}
                    </div>
                  </div>
                </div>

                <div class="alert-banner is-info" style="padding:8px 10px; font-size:0.8rem;">
                  <strong>${escapeHtml(verdictText)}</strong>
                </div>

                <div class="cmp-stores-grid">
                  ${renderStoreOfferBox('Líder Chile', 'lider', c.lider, c.cheapestStore === 'lider')}
                  ${renderStoreOfferBox('Tottus Chile', 'tottus', c.tottus, c.cheapestStore === 'tottus')}
                </div>
              </article>
            `;
          })
          .join('')}
      </div>
    `
        : `
      <section class="card form-stack">
        <div class="section-header">
          <div>
            <h2 class="section-title">Lista de ${escapeHtml(activeMonth?.label || '')}</h2>
            <p class="section-subtitle">Comparación automática con precios reales disponibles</p>
          </div>
          <button type="button" class="btn btn-primary btn-sm" id="cmp-refresh-list-btn">
            ${comparator.loading ? 'Consultando...' : 'Actualizar'}
          </button>
        </div>

        ${
          listComparison
            ? `
          <div class="shopping-summary-strip">
            <div class="mini-stat" style="background:var(--surface-alt);">
              <span class="mini-stat-label">Todo en Líder</span>
              <span class="mini-stat-val">${formatCLP(listComparison.totalAllLider)}</span>
              <span class="mini-stat-label">${listComparison.liderAvailableCount}/${listComparison.totalItems} ítems</span>
            </div>
            <div class="mini-stat" style="background:var(--surface-alt);">
              <span class="mini-stat-label">Todo en Tottus</span>
              <span class="mini-stat-val">${formatCLP(listComparison.totalAllTottus)}</span>
              <span class="mini-stat-label">${listComparison.tottusAvailableCount}/${listComparison.totalItems} ítems</span>
            </div>
            <div class="mini-stat" style="background:var(--primary-soft); border-color:var(--primary);">
              <span class="mini-stat-label">Ahorro potencial</span>
              <span class="mini-stat-val" style="color:var(--primary);">${formatCLP(listComparison.potentialSavings)}</span>
              <span class="mini-stat-label">${listComparison.bothMatchedCount} comparados</span>
            </div>
          </div>

          ${
            listComparison.bothMatchedCount > 0
              ? `
            <div class="alert-banner is-info" style="font-size:0.82rem;">
              Compra mixta óptima (elegir el más barato por producto): <strong>${formatCLP(listComparison.totalBothMatchedOptimal)}</strong> vs Líder (${formatCLP(listComparison.totalBothMatchedLider)}) o Tottus (${formatCLP(listComparison.totalBothMatchedTottus)}).
            </div>
          `
              : `<div class="alert-banner is-warning" style="font-size:0.82rem;">
                  Aún faltan coincidencias en ambos supermercados para calcular un comparativo completo. Registra los precios reales de tu lista o consulta productos disponibles.
                </div>`
          }
        `
            : `<p class="section-subtitle">Presiona Actualizar para comparar los productos de tu lista actual.</p>`
        }
      </section>

      ${
        listComparison && (listComparison.recommendedForLider.length > 0 || listComparison.recommendedForTottus.length > 0)
          ? `
        <div class="cmp-stores-grid">
          <div class="card form-stack" style="padding:12px;">
            <div style="font-weight:750; font-size:0.9rem; color:#0071ce;">Conviene en Líder (${listComparison.recommendedForLider.length})</div>
            ${
              listComparison.recommendedForLider.length > 0
                ? listComparison.recommendedForLider
                    .map(
                      (r) => `<div style="font-size:0.8rem; display:flex; justify-content:space-between; gap:6px;">
                        <span>${escapeHtml(r.item.name)}</span>
                        <strong>${formatCLP(r.cost)}</strong>
                      </div>`
                    )
                    .join('')
                : `<span class="section-subtitle">Ninguno</span>`
            }
          </div>

          <div class="card form-stack" style="padding:12px;">
            <div style="font-weight:750; font-size:0.9rem; color:#16a34a;">Conviene en Tottus (${listComparison.recommendedForTottus.length})</div>
            ${
              listComparison.recommendedForTottus.length > 0
                ? listComparison.recommendedForTottus
                    .map(
                      (r) => `<div style="font-size:0.8rem; display:flex; justify-content:space-between; gap:6px;">
                        <span>${escapeHtml(r.item.name)}</span>
                        <strong>${formatCLP(r.cost)}</strong>
                      </div>`
                    )
                    .join('')
                : `<span class="section-subtitle">Ninguno</span>`
            }
          </div>
        </div>
      `
          : ''
      }

      ${
        listComparison
          ? `
        <div class="form-stack">
          ${listComparison.items
            .map((row) => {
              const winnerBadge =
                row.bestStore === 'lider'
                  ? '<span class="badge badge-success">Conviene Líder</span>'
                  : row.bestStore === 'tottus'
                  ? '<span class="badge badge-success">Conviene Tottus</span>'
                  : row.bestStore === 'tie'
                  ? '<span class="badge badge-neutral">Empate</span>'
                  : '<span class="badge badge-warning">Sin coincidencia</span>';

              return `
                <article class="card form-stack" style="gap:8px; padding:12px;">
                  <div class="section-header">
                    <div>
                      <div style="font-weight:700; font-size:0.92rem;">${escapeHtml(row.product.name)} (${row.quantity} ${escapeHtml(row.product.unit)})</div>
                      <div style="font-size:0.76rem; color:var(--text-muted);">Estimado en lista: ${formatCLP(row.product.estimatedPrice)}</div>
                    </div>
                    ${winnerBadge}
                  </div>
                  <div class="form-row-2" style="font-size:0.82rem;">
                    <div class="card" style="padding:8px; background:var(--surface-alt);">
                      <div style="color:var(--text-muted); font-size:0.74rem;">Líder</div>
                      <div style="font-weight:750;">${row.liderLineCost !== null ? formatCLP(row.liderLineCost) : 'Sin dato'}</div>
                    </div>
                    <div class="card" style="padding:8px; background:var(--surface-alt);">
                      <div style="color:var(--text-muted); font-size:0.74rem;">Tottus</div>
                      <div style="font-weight:750;">${row.tottusLineCost !== null ? formatCLP(row.tottusLineCost) : 'Sin dato'}</div>
                    </div>
                  </div>
                  ${
                    authUser && activeHousehold && (row.liderLineCost === null || row.tottusLineCost === null)
                      ? `<button type="button" class="btn btn-secondary btn-sm" data-cmp-record-for="${row.product.id}">+ Registrar precio real</button>`
                      : ''
                  }
                </article>
              `;
            })
            .join('')}
        </div>
      `
          : ''
      }
    `
    }
  `;

  container.querySelectorAll('[data-cmp-mode]').forEach((btn) => {
    btn.addEventListener('click', () => actions.setComparatorMode(btn.dataset.cmpMode));
  });

  document.getElementById('cmp-record-btn')?.addEventListener('click', () => actions.openRecordPrice());
  document.getElementById('cmp-empty-record-btn')?.addEventListener('click', () => actions.openRecordPrice());

  document.getElementById('cmp-search-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    actions.searchComparator({
      query: document.getElementById('cmp-query').value.trim(),
      brand: document.getElementById('cmp-brand').value.trim(),
      formatLabel: document.getElementById('cmp-format').value.trim(),
      category: document.getElementById('cmp-category').value,
      barcode: document.getElementById('cmp-barcode').value.trim(),
    });
  });

  document.getElementById('cmp-load-all-btn')?.addEventListener('click', () => {
    actions.searchComparator({ query: '', brand: '', formatLabel: '', category: 'all', barcode: '' });
  });

  document.getElementById('cmp-refresh-list-btn')?.addEventListener('click', () => {
    actions.compareActiveShoppingList();
  });

  container.querySelectorAll('[data-cmp-history]').forEach((btn) => {
    btn.addEventListener('click', () =>
      actions.openPriceHistory(btn.dataset.cmpHistory, btn.dataset.cmpHistoryName)
    );
  });

  container.querySelectorAll('[data-cmp-record-for]').forEach((btn) => {
    btn.addEventListener('click', () => actions.openRecordPriceForProduct(btn.dataset.cmpRecordFor));
  });
}
