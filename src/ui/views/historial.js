import { MONTH_STATUS } from '../../domain/constants.js';
import { calculateMonthSummary } from '../../domain/calculations.js';
import { formatCLP } from '../../domain/currency.js';
import { formatShortDate, formatShortMonthLabel } from '../../domain/dates.js';
import { escapeHtml } from '../icons.js';

export function renderHistorialView(container, state, actions) {
  const { months, allProducts, snapshots, activeMonth, receipts = [] } = state;

  const snapByMonthId = new Map(snapshots.map((s) => [s.monthId, s]));

  const entries = months.map((m) => {
    const monthProducts = allProducts.filter((p) => p.monthId === m.id);
    const liveSummary = calculateMonthSummary(m, monthProducts);
    const snap = snapByMonthId.get(m.id) || null;
    const isClosed = m.status === MONTH_STATUS.CLOSED;

    return {
      month: m,
      products: monthProducts,
      summary: isClosed && snap ? snap : liveSummary,
      liveSummary,
      snapshot: snap,
      isClosed,
    };
  });

  const maxAmount = Math.max(
    1,
    ...entries.map((e) => Math.max(e.summary.budget ?? e.summary.totalBudget ?? 0, e.summary.spentReal ?? 0))
  );

  // Chronological order for chart (oldest -> newest)
  const chartEntries = [...entries].reverse().slice(-6);

  container.innerHTML = `
    <div class="section-header">
      <div>
        <h1 class="section-title" style="font-size:1.12rem;">Historial mensual</h1>
        <p class="section-subtitle">${entries.length} ${entries.length === 1 ? 'mes registrado' : 'meses registrados'} · ${snapshots.length} cortes guardados</p>
      </div>
      <button type="button" class="btn btn-primary btn-sm" id="hist-new-month-btn">+ Nuevo mes</button>
    </div>

    <section class="card">
      <div class="section-header">
        <div>
          <h2 class="section-title">Presupuesto vs. Gasto real</h2>
          <p class="section-subtitle">Últimos ${chartEntries.length} meses</p>
        </div>
        <div style="display:flex; gap:10px; font-size:0.74rem; color:var(--text-muted);">
          <span style="display:inline-flex; align-items:center; gap:4px;"><span class="chip-dot" style="background:var(--border-strong);"></span>Presup.</span>
          <span style="display:inline-flex; align-items:center; gap:4px;"><span class="chip-dot" style="background:var(--primary);"></span>Real</span>
        </div>
      </div>

      <div class="history-bars">
        ${chartEntries
          .map((e) => {
            const b = e.summary.budget ?? e.summary.totalBudget ?? 0;
            const s = e.summary.spentReal ?? 0;
            const bH = Math.max(4, Math.round((b / maxAmount) * 96));
            const sH = Math.max(4, Math.round((s / maxAmount) * 96));
            const isOver = b > 0 && s > b;
            return `
              <div class="history-bar-col">
                <div class="history-bar-pair" title="${escapeHtml(e.month.label)}: Presup. ${formatCLP(b)} / Real ${formatCLP(s)}">
                  <div class="bar-budget" style="height:${bH}px;"></div>
                  <div class="bar-spent ${isOver ? 'is-over' : ''}" style="height:${sH}px;"></div>
                </div>
                <span class="history-bar-label">${escapeHtml(formatShortMonthLabel(e.month.monthKey))}</span>
              </div>
            `;
          })
          .join('')}
      </div>
    </section>

    <div class="form-stack">
      ${entries
        .map((e) => {
          const budget = e.summary.budget ?? e.summary.totalBudget ?? 0;
          const spent = e.summary.spentReal ?? 0;
          const available = e.summary.availableBalance ?? budget - spent;
          const isCurrent = e.month.id === activeMonth.id;

          return `
            <article class="card form-stack" data-history-month="${e.month.id}" style="gap:12px;">
              <div class="section-header">
                <div>
                  <div style="display:flex; align-items:center; gap:7px; flex-wrap:wrap;">
                    <h3 class="section-title">${escapeHtml(e.month.label)}</h3>
                    ${isCurrent ? '<span class="badge badge-success">Activo</span>' : ''}
                    ${
                      e.isClosed
                        ? '<span class="badge badge-neutral">Cerrado</span>'
                        : '<span class="badge badge-warning">En curso</span>'
                    }
                  </div>
                  <p class="section-subtitle">
                    ${e.liveSummary.purchasedCount}/${e.liveSummary.itemCount} productos comprados
                    ${e.snapshot ? ` · Guardado ${formatShortDate(e.snapshot.savedAt)}` : ''}
                  </p>
                </div>
                <button type="button" class="btn btn-secondary btn-sm" data-open-month="${e.month.id}">
                  ${isCurrent ? 'Viendo' : 'Abrir'}
                </button>
              </div>

              <div class="shopping-summary-strip">
                <div class="mini-stat" style="background:var(--surface-alt);">
                  <span class="mini-stat-label">Presupuesto</span>
                  <span class="mini-stat-val">${formatCLP(budget)}</span>
                </div>
                <div class="mini-stat" style="background:var(--surface-alt);">
                  <span class="mini-stat-label">Gastado real</span>
                  <span class="mini-stat-val" style="color:var(--primary);">${formatCLP(spent)}</span>
                </div>
                <div class="mini-stat" style="background:var(--surface-alt);">
                  <span class="mini-stat-label">Saldo</span>
                  <span class="mini-stat-val" style="color:${available < 0 ? 'var(--danger)' : 'var(--success)'};">${formatCLP(available)}</span>
                </div>
              </div>

              <div style="display:flex; flex-wrap:wrap; gap:8px;">
                <button type="button" class="btn btn-secondary btn-sm" data-save-snapshot="${e.month.id}">
                  ${e.snapshot ? 'Actualizar historial' : 'Guardar en historial'}
                </button>
                ${
                  e.isClosed
                    ? `<button type="button" class="btn btn-secondary btn-sm" data-reopen-month="${e.month.id}">Reabrir mes</button>`
                    : `<button type="button" class="btn btn-secondary btn-sm" data-close-month="${e.month.id}">Cerrar mes</button>`
                }
                ${
                  !isCurrent
                    ? `<button type="button" class="btn btn-ghost btn-sm" data-copy-to-active="${e.month.id}">Copiar a ${escapeHtml(activeMonth.label)}</button>`
                    : ''
                }
              </div>
            </article>
          `;
        })
        .join('')}
    </div>

    <section class="card form-stack" style="margin-top:4px;">
      <div class="section-header">
        <div>
          <h2 class="section-title">Boletas escaneadas</h2>
          <p class="section-subtitle">${receipts.length} ${receipts.length === 1 ? 'boleta guardada' : 'boletas guardadas'} en el hogar</p>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" id="hist-scan-receipt-btn">Escanear boleta</button>
      </div>
      ${
        receipts.length === 0
          ? `<div style="font-size:0.82rem; color:var(--text-muted);">Aún no hay boletas registradas. Escanea una boleta desde Compras, Despensa o aquí mismo.</div>`
          : receipts
              .slice(0, 12)
              .map(
                (rec) => `
          <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; padding:10px; background:var(--surface-alt); border-radius:var(--radius-sm);">
            <div>
              <div style="font-weight:700; font-size:0.88rem;">${escapeHtml(rec.supermarket || 'Supermercado')}</div>
              <div style="font-size:0.75rem; color:var(--text-muted);">
                ${escapeHtml(rec.receiptDate || '')} · ${rec.itemCount || rec.items?.length || 0} productos
              </div>
            </div>
            <div style="display:flex; align-items:center; gap:8px;">
              <strong>${formatCLP(rec.totalClp)}</strong>
              <button type="button" class="btn btn-secondary btn-sm" data-open-receipt="${rec.id}">Ver</button>
            </div>
          </div>
        `
              )
              .join('')
      }
    </section>
  `;

  document.getElementById('hist-new-month-btn')?.addEventListener('click', () => actions.openNewMonth());
  document.getElementById('hist-scan-receipt-btn')?.addEventListener('click', () => actions.openReceiptScanner());
  container.querySelectorAll('[data-open-receipt]').forEach((btn) => {
    btn.addEventListener('click', () => actions.openReceiptDetail(btn.dataset.openReceipt));
  });

  container.querySelectorAll('[data-open-month]').forEach((btn) => {
    btn.addEventListener('click', () => actions.selectMonth(btn.dataset.openMonth, { goToInicio: true }));
  });

  container.querySelectorAll('[data-save-snapshot]').forEach((btn) => {
    btn.addEventListener('click', () => actions.saveSnapshot(btn.dataset.saveSnapshot, false));
  });

  container.querySelectorAll('[data-close-month]').forEach((btn) => {
    btn.addEventListener('click', () => actions.saveSnapshot(btn.dataset.closeMonth, true));
  });

  container.querySelectorAll('[data-reopen-month]').forEach((btn) => {
    btn.addEventListener('click', () => actions.reopenMonth(btn.dataset.reopenMonth));
  });

  container.querySelectorAll('[data-copy-to-active]').forEach((btn) => {
    btn.addEventListener('click', () =>
      actions.copyFromMonth({
        sourceMonthId: btn.dataset.copyToActive,
        copyMode: 'all',
        useActualAsEstimated: state.settings.copyUsesActualPrice ?? true,
      })
    );
  });
}
