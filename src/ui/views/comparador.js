import {
  MATCH_LEVEL_LABELS,
  RESULT_TYPE_LABELS,
} from '../../comparator/compare-engine.js';
import { CHILE_REGIONS } from '../../comparator/sources/odepa-provider.js';
import { CATEGORIES } from '../../domain/constants.js';
import { formatCLP } from '../../domain/currency.js';
import { formatShortDate } from '../../domain/dates.js';
import { escapeHtml } from '../icons.js';

function tierLabel(tier) {
  if (tier === 'offer') return 'Oferta';
  if (tier === 'loyalty_card') return 'Clientes / Tarjeta';
  if (tier === 'regional_average') return 'Promedio regional';
  if (tier === 'historical') return 'Histórico';
  return 'Normal';
}

function channelLabel(channel) {
  if (channel === 'online') return 'Online';
  if (channel === 'feria_libre') return 'Feria libre';
  if (channel === 'household_history') return 'Compra anterior';
  return 'Presencial';
}

function resultTypeBadgeClass(resultType) {
  switch (resultType) {
    case 'published_real':
      return 'badge-success';
    case 'other_store':
      return 'badge-neutral';
    case 'equivalent_product':
      return 'badge-warning';
    case 'regional_average':
      return 'badge-neutral';
    case 'household_history':
      return 'badge-neutral';
    default:
      return 'badge-neutral';
  }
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
  const typeLabel = RESULT_TYPE_LABELS[offer.resultType] || 'Precio real publicado';
  const matchLabel = MATCH_LEVEL_LABELS[offer.matchLevel] || 'Producto exacto';

  return `
    <div class="cmp-store-box ${isWinner ? 'is-winner' : ''}">
      <div class="cmp-store-head">
        <span class="cmp-store-name">${escapeHtml(storeName)}</span>
        ${isWinner ? '<span class="badge badge-success">Más barato</span>' : ''}
      </div>

      <div class="cmp-store-price">${formatCLP(offer.priceClp)}</div>
      ${normalizedLabel ? `<div class="cmp-store-norm">${escapeHtml(normalizedLabel)} (${escapeHtml(offer.formatLabel)})</div>` : ''}

      <div class="cmp-tags">
        <span class="badge ${resultTypeBadgeClass(offer.resultType)}">${escapeHtml(typeLabel)}</span>
        <span class="badge badge-neutral">${escapeHtml(matchLabel)}</span>
        <span class="badge badge-neutral">${channelLabel(offer.channel)}</span>
        <span class="badge ${offer.priceTier === 'regular' ? 'badge-neutral' : 'badge-warning'}">${tierLabel(offer.priceTier)}</span>
        ${offer.isStale ? '<span class="badge badge-danger">Dato antiguo</span>' : ''}
      </div>

      ${offer.promoConditions ? `<div class="cmp-meta-line">${escapeHtml(offer.promoConditions)}</div>` : ''}

      <div class="cmp-meta-line">
        ${escapeHtml(formatShortDate(offer.fetchedAt))} · ${escapeHtml(offer.sourceName)}
        ${offer.locationDetail || offer.regionName ? ` · ${escapeHtml(offer.locationDetail || offer.regionName)}` : ''}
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

function renderReferenceCard(item, { badgeText, badgeClass = 'badge-neutral', extraSubtitle = '' }) {
  const normalizedLabel = item.normalizedPrice
    ? `${formatCLP(item.normalizedPrice)} / ${item.measure?.baseUnit || 'un'}`
    : '';
  const matchLabel = MATCH_LEVEL_LABELS[item.matchLevel] || '';

  return `
    <article class="card form-stack" style="gap:6px; padding:12px;">
      <div class="section-header" style="align-items:flex-start;">
        <div style="min-width:0; flex:1;">
          <div style="font-weight:750; font-size:0.92rem;">${escapeHtml(item.name)}</div>
          <div style="font-size:0.76rem; color:var(--text-muted);">
            ${escapeHtml(item.storeName || item.sourceName)}${item.brand ? ` · ${escapeHtml(item.brand)}` : ''}${item.formatLabel ? ` · ${escapeHtml(item.formatLabel)}` : ''}
          </div>
          ${extraSubtitle ? `<div style="font-size:0.74rem; color:var(--text-muted);">${escapeHtml(extraSubtitle)}</div>` : ''}
        </div>
        <div style="text-align:right; flex-shrink:0;">
          <div style="font-weight:800; font-size:1.05rem;">${formatCLP(item.priceClp)}</div>
          ${normalizedLabel ? `<div style="font-size:0.72rem; color:var(--text-muted);">${escapeHtml(normalizedLabel)}</div>` : ''}
        </div>
      </div>

      <div class="cmp-tags">
        <span class="badge ${badgeClass}">${escapeHtml(badgeText)}</span>
        ${matchLabel ? `<span class="badge badge-neutral">${escapeHtml(matchLabel)}</span>` : ''}
        ${item.locationDetail || item.regionName ? `<span class="badge badge-neutral">${escapeHtml(item.locationDetail || item.regionName)}</span>` : ''}
      </div>

      ${item.promoConditions ? `<div class="cmp-meta-line">${escapeHtml(item.promoConditions)}</div>` : ''}

      <div class="cmp-meta-line" style="display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap; align-items:center;">
        <span>${escapeHtml(formatShortDate(item.fetchedAt))} · ${escapeHtml(item.sourceName)}</span>
        ${
          item.productUrl
            ? `<a href="${escapeHtml(item.productUrl)}" target="_blank" rel="noopener noreferrer" class="icon-action-btn" style="text-decoration:none;">Ver fuente</a>`
            : ''
        }
      </div>
    </article>
  `;
}

function renderFeriaSummaryCard(feria) {
  if (!feria) return '';
  return `
    <section class="card form-stack" style="gap:10px; border-color:color-mix(in srgb, #65a30d 45%, var(--border));">
      <div class="section-header">
        <div>
          <h2 class="section-title" style="color:#4d7c0f;">Feria vs Supermercado (ODEPA)</h2>
          <p class="section-subtitle">${escapeHtml(feria.regionLabel)} · Referencia por ${escapeHtml(feria.unitLabel)} (${escapeHtml(formatShortDate(feria.fetchedAt))})</p>
        </div>
        <span class="badge badge-success">Feria y Verduras</span>
      </div>

      <div class="shopping-summary-strip">
        <div class="mini-stat" style="background:var(--surface-alt);">
          <span class="mini-stat-label">Promedio Ferias</span>
          <span class="mini-stat-val" style="color:#4d7c0f;">${feria.feriaAvgClp ? formatCLP(feria.feriaAvgClp) : 'Sin dato'}</span>
          ${
            feria.feriaMinClp && feria.feriaMaxClp
              ? `<span class="mini-stat-label">Rango ${formatCLP(feria.feriaMinClp)}–${formatCLP(feria.feriaMaxClp)}</span>`
              : ''
          }
        </div>
        <div class="mini-stat" style="background:var(--surface-alt);">
          <span class="mini-stat-label">Supermercados</span>
          <span class="mini-stat-val">${feria.supermarketRefAvgClp ? formatCLP(feria.supermarketRefAvgClp) : 'Sin dato'}</span>
          <span class="mini-stat-label">${feria.supermarketCount} ref.</span>
        </div>
        <div class="mini-stat" style="background:var(--surface-alt);">
          <span class="mini-stat-label">Último pagado hogar</span>
          <span class="mini-stat-val">${feria.historyLatest ? formatCLP(feria.historyLatest.normalizedPrice || feria.historyLatest.priceClp) : 'Sin historial'}</span>
          ${feria.historyLatest ? `<span class="mini-stat-label">${escapeHtml(formatShortDate(feria.historyLatest.fetchedAt))}</span>` : ''}
        </div>
      </div>

      ${
        feria.savingsAtFeriaPerUnit > 0
          ? `<div class="alert-banner is-info" style="font-size:0.8rem; padding:8px 10px;">
              En ferias libres ahorras aprox. <strong>${formatCLP(feria.savingsAtFeriaPerUnit)} / ${escapeHtml(feria.unitLabel)}</strong> frente al promedio de supermercados.
            </div>`
          : ''
      }
    </section>
  `;
}

export function renderComparadorView(container, state, actions) {
  const { comparator, authUser, activeHousehold, activeMonth, products } = state;
  const mode = comparator.mode || 'search';
  const filters = comparator.filters || {
    query: '',
    brand: '',
    category: 'all',
    formatLabel: '',
    barcode: '',
    regionId: 'all',
  };

  const searchResults = comparator.searchResults || [];
  const otherStoreOffers = comparator.otherStoreOffers || [];
  const equivalentOffers = comparator.equivalentOffers || [];
  const regionalReferences = comparator.regionalReferences || [];
  const feriaSummary = comparator.feriaSummary || null;
  const householdHistory = comparator.householdHistory || [];
  const hasAnyResults = Boolean(comparator.hasAnyResults);
  const listComparison = comparator.listComparison || null;

  container.innerHTML = `
    <div class="section-header">
      <div>
        <h1 class="section-title" style="font-size:1.12rem;">Comparador Inteligente</h1>
        <p class="section-subtitle">Líder, Tottus, otras tiendas, ODEPA e historial del hogar</p>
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

    <details class="card" style="padding:12px; background:var(--surface-alt); font-size:0.79rem;">
      <summary style="font-weight:700; cursor:pointer;">Fuentes conectadas (5 prioridades) y transparencia</summary>
      <div style="display:flex; flex-direction:column; gap:4px; color:var(--text-muted); margin-top:8px;">
        <span>• <strong>1. Líder y Tottus (Open Prices + Catálogo hogar):</strong> precios reales publicados y observados en tienda/boleta.</span>
        <span>• <strong>2. Otras tiendas chilenas (Open Prices + Catálogo):</strong> Jumbo, Santa Isabel, Unimarc, etc. (nunca mezclados como Líder/Tottus).</span>
        <span>• <strong>3. Productos equivalentes:</strong> alternativas de otra marca o tamaño normalizadas por kg, L o unidad.</span>
        <span>• <strong>4. ODEPA Chile (Precios al Consumidor):</strong> datos abiertos oficiales de ferias libres y supermercados por región.</span>
        <span>• <strong>5. Historial del hogar:</strong> compras y boletas anteriores de tu familia con variaciones de precio.</span>
        <span>• <strong>SERNAC Observatorio:</strong> solo enlace de referencia web oficial (sin API abierta por producto).</span>
      </div>
    </details>

    ${
      mode === 'search'
        ? `
      <form id="cmp-search-form" class="card form-stack">
        <div class="field">
          <label class="field-label" for="cmp-query">Producto</label>
          <input id="cmp-query" class="input" type="search" placeholder="Ej: Tomate, Arroz grado 1, Leche, Pollo..." value="${escapeHtml(filters.query)}" />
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
            <label class="field-label" for="cmp-region">Región (ODEPA)</label>
            <select id="cmp-region" class="select">
              ${CHILE_REGIONS.map(
                (r) => `<option value="${r.id}" ${filters.regionId === r.id ? 'selected' : ''}>${escapeHtml(r.name)}</option>`
              ).join('')}
            </select>
          </div>
        </div>

        <div class="field">
          <label class="field-label" for="cmp-barcode">Código de barras (opcional)</label>
          <input id="cmp-barcode" class="input" type="text" inputmode="numeric" placeholder="EAN / UPC" value="${escapeHtml(filters.barcode)}" />
        </div>

        <div style="display:flex; gap:8px;">
          <button type="submit" class="btn btn-primary" style="flex:1;" id="cmp-search-submit">
            ${comparator.loading ? 'Consultando...' : 'Buscar precios'}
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
        comparator.searchedOnce && !hasAnyResults
          ? `
        <div class="card empty-state">
          <h3 class="empty-title">No hay datos disponibles para esta búsqueda</h3>
          <p class="empty-desc">
            Ninguna fuente (Líder, Tottus, otras tiendas, ODEPA ni historial del hogar) devolvió coincidencias. No mostramos precios inventados.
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

      ${
        searchResults.length > 0
          ? `
        <section class="form-stack">
          <h2 class="section-title" style="font-size:0.96rem;">Prioridad 1 · Líder y Tottus (${searchResults.length})</h2>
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
        </section>
      `
          : ''
      }

      ${renderFeriaSummaryCard(feriaSummary)}

      ${
        otherStoreOffers.length > 0
          ? `
        <section class="form-stack">
          <h2 class="section-title" style="font-size:0.96rem;">Prioridad 2 · Otras tiendas en Chile (${otherStoreOffers.length})</h2>
          ${otherStoreOffers
            .slice(0, 8)
            .map((o) =>
              renderReferenceCard(o, {
                badgeText: RESULT_TYPE_LABELS.other_store,
                badgeClass: 'badge-neutral',
              })
            )
            .join('')}
        </section>
      `
          : ''
      }

      ${
        equivalentOffers.length > 0
          ? `
        <section class="form-stack">
          <h2 class="section-title" style="font-size:0.96rem;">Prioridad 3 · Productos equivalentes (${equivalentOffers.length})</h2>
          ${equivalentOffers
            .slice(0, 6)
            .map((o) =>
              renderReferenceCard(o, {
                badgeText: RESULT_TYPE_LABELS.equivalent_product,
                badgeClass: 'badge-warning',
                extraSubtitle: 'Alternativa equivalente (distinta marca o formato normalizado)',
              })
            )
            .join('')}
        </section>
      `
          : ''
      }

      ${
        regionalReferences.length > 0
          ? `
        <section class="form-stack">
          <h2 class="section-title" style="font-size:0.96rem;">Prioridad 4 · Referencias públicas ODEPA (${regionalReferences.length})</h2>
          ${regionalReferences
            .slice(0, 8)
            .map((r) =>
              renderReferenceCard(r, {
                badgeText: RESULT_TYPE_LABELS.regional_average,
                badgeClass: 'badge-neutral',
              })
            )
            .join('')}
        </section>
      `
          : ''
      }

      ${
        householdHistory.length > 0
          ? `
        <section class="form-stack">
          <h2 class="section-title" style="font-size:0.96rem;">Prioridad 5 · Historial del hogar (${householdHistory.length})</h2>
          ${householdHistory
            .slice(0, 6)
            .map((h) =>
              renderReferenceCard(h, {
                badgeText: RESULT_TYPE_LABELS.household_history,
                badgeClass: 'badge-neutral',
                extraSubtitle: `Última compra registrada (${h.originLabel || 'Hogar'})`,
              })
            )
            .join('')}
        </section>
      `
          : ''
      }
    `
        : `
      <section class="card form-stack">
        <div class="section-header">
          <div>
            <h2 class="section-title">Lista de ${escapeHtml(activeMonth?.label || '')}</h2>
            <p class="section-subtitle">Comparación multifuente con precios reales y referencias</p>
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
                  Cobertura total considerando fuentes alternativas, ODEPA e historial: <strong>${listComparison.coveredAnySourceCount || 0}/${listComparison.totalItems} productos</strong>. Registra precios reales para comparar Líder vs Tottus directamente.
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
                  : row.hasAnyData
                  ? '<span class="badge badge-neutral">Con referencias</span>'
                  : '<span class="badge badge-warning">Sin coincidencia</span>';

              const refs = [];
              if (row.otherStoreOffer) {
                refs.push(`${row.otherStoreOffer.storeName}: ${formatCLP(row.otherStoreOffer.priceClp)}`);
              }
              if (row.odepaFeriaOffer) {
                refs.push(`Feria ODEPA: ${formatCLP(row.odepaFeriaOffer.priceClp)}/${row.odepaFeriaOffer.measure.baseUnit}`);
              }
              if (row.odepaSuperOffer) {
                refs.push(`Super ODEPA: ${formatCLP(row.odepaSuperOffer.priceClp)}/${row.odepaSuperOffer.measure.baseUnit}`);
              }
              if (row.equivalentOffer) {
                refs.push(`Equivalente: ${row.equivalentOffer.name} (${formatCLP(row.equivalentOffer.priceClp)})`);
              }
              if (row.historyOffer) {
                refs.push(`Historial hogar: ${formatCLP(row.historyOffer.priceClp)} (${formatShortDate(row.historyOffer.fetchedAt)})`);
              }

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
                    refs.length > 0
                      ? `<div style="font-size:0.75rem; color:var(--text-muted); padding:6px 8px; background:var(--surface-alt); border-radius:var(--radius-sm);">
                          <strong>Referencias:</strong> ${escapeHtml(refs.join(' · '))}
                        </div>`
                      : ''
                  }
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
      regionId: document.getElementById('cmp-region')?.value || 'all',
      barcode: document.getElementById('cmp-barcode').value.trim(),
    });
  });

  document.getElementById('cmp-load-all-btn')?.addEventListener('click', () => {
    actions.searchComparator({
      query: '',
      brand: '',
      formatLabel: '',
      category: 'all',
      regionId: document.getElementById('cmp-region')?.value || 'all',
      barcode: '',
    });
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
