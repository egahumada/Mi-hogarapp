import {
  mapRemoteHistoryToLocal,
  mapRemoteListAndBudgetToMonth,
  mapRemoteProductToLocal,
} from './supabase-cloud-store.js';
import { createMonthRecord, generateId } from './types.js';
import { createEmptyCategoryBudgets } from '../domain/constants.js';
import { getCurrentMonthKey } from '../domain/dates.js';

function isNetworkError(err) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const msg = String(err?.message || '').toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network') ||
    msg.includes('sin conexión') ||
    msg.includes('fetch')
  );
}

function productsDiffer(a, b) {
  if (!a || !b) return false;
  return (
    a.name !== b.name ||
    a.category !== b.category ||
    Number(a.quantity) !== Number(b.quantity) ||
    a.unit !== b.unit ||
    Number(a.estimatedPrice) !== Number(b.estimatedPrice) ||
    (a.actualPrice ?? null) !== (b.actualPrice ?? null) ||
    a.status !== b.status ||
    (a.notes || '') !== (b.notes || '')
  );
}

/**
 * Motor de sincronización offline-first entre IndexedDB y Supabase.
 * - Cola persistente en IndexedDB (`sync_queue`) con coalescencia por entityKey.
 * - Detección y resolución explícita de conflictos (Last-Write-Wins + aviso al usuario).
 * - Protección contra ciclos infinitos entre Realtime e IndexedDB.
 */
export class SyncEngine {
  constructor({
    repository,
    cloudStore,
    realtimeClient,
    onRemoteUpdate,
    onStatusChange,
    onConflict,
  }) {
    this.repository = repository;
    this.cloudStore = cloudStore;
    this.realtime = realtimeClient;
    this.onRemoteUpdate = onRemoteUpdate || null;
    this.onStatusChange = onStatusChange || null;
    this.onConflict = onConflict || null;

    this.status = 'idle'; // 'idle' | 'syncing' | 'synced' | 'offline' | 'error'
    this.lastError = null;
    this.pendingCount = 0;
    this.conflicts = [];
    this.activeHouseholdId = null;
    this._unsubscribeMutation = null;
    this._flushPromise = null;
  }

  async _refreshPendingCount() {
    if (!this.activeHouseholdId) {
      this.pendingCount = 0;
      return 0;
    }
    const q = await this.repository.adapter.getSyncQueue(this.activeHouseholdId);
    this.pendingCount = q.length;
    return this.pendingCount;
  }

  async _setStatus(status, error = null) {
    this.status = status;
    this.lastError = error;
    await this._refreshPendingCount();
    this.onStatusChange?.({
      status: this.status,
      error: this.lastError,
      pendingCount: this.pendingCount,
      conflicts: [...this.conflicts],
    });
  }

  clearConflicts() {
    this.conflicts = [];
    this.onStatusChange?.({
      status: this.status,
      error: this.lastError,
      pendingCount: this.pendingCount,
      conflicts: [],
    });
  }

  async start(householdId) {
    this.stop();
    if (!householdId) return;

    this.activeHouseholdId = householdId;
    this._unsubscribeMutation = this.repository.onLocalMutation((mut) =>
      this.handleLocalMutation(mut)
    );

    await this._refreshPendingCount();

    this.realtime?.subscribeToHousehold(householdId, {
      onChange: (evt) => this.applyRemoteEvent(evt),
      onStatus: async (rtStatus) => {
        if (rtStatus === 'connected') {
          await this.flushQueue();
        }
      },
    });
  }

  stop() {
    if (this._unsubscribeMutation) {
      this._unsubscribeMutation();
      this._unsubscribeMutation = null;
    }
    this.realtime?.disconnect();
    this.activeHouseholdId = null;
    this.pendingCount = 0;
    this.status = 'idle';
    this.lastError = null;
    this.onStatusChange?.({
      status: 'idle',
      error: null,
      pendingCount: 0,
      conflicts: [...this.conflicts],
    });
  }

  /**
   * Encola una mutación local en IndexedDB (`sync_queue`) con coalescencia por entidad.
   * Garantiza cero pérdidas offline y cero duplicación al reintentar.
   */
  async enqueueMutation(mut) {
    const entityKey = `${mut.householdId}:${mut.entityType}:${mut.entityId}`;
    const queue = await this.repository.adapter.getSyncQueue(mut.householdId);
    const existing = queue.find((op) => op.entityKey === entityKey);

    if (existing) {
      if (existing.action === 'upsert' && mut.action === 'delete' && !existing.baseUpdatedAt) {
        // Creado y eliminado estando offline sin haber llegado al servidor -> cancelar
        await this.repository.adapter.deleteSyncOp(existing.opId);
        await this._refreshPendingCount();
        return null;
      }

      const merged = {
        ...existing,
        action: mut.action,
        payload: mut.payload,
        lastError: null,
      };
      await this.repository.adapter.putSyncOp(merged);
      await this._refreshPendingCount();
      return merged;
    }

    const op = {
      opId: generateId(),
      entityKey,
      entityType: mut.entityType,
      action: mut.action,
      entityId: mut.entityId,
      householdId: mut.householdId,
      payload: mut.payload,
      baseUpdatedAt: mut.baseUpdatedAt || null,
      baseVersion: mut.baseVersion || null,
      attempts: 0,
      lastError: null,
      createdAt: new Date().toISOString(),
    };
    await this.repository.adapter.putSyncOp(op);
    await this._refreshPendingCount();
    return op;
  }

  async handleLocalMutation(mut) {
    if (!this.activeHouseholdId || mut.householdId !== this.activeHouseholdId) return;
    await this.enqueueMutation(mut);

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      await this._setStatus('offline', 'Sin conexión: los cambios se guardaron localmente.');
      return;
    }

    await this.flushQueue();
  }

  async flushQueue() {
    if (!this.activeHouseholdId) return { flushed: 0, remaining: 0 };
    if (this._flushPromise) return this._flushPromise;

    this._flushPromise = (async () => {
      const hhId = this.activeHouseholdId;
      const queue = await this.repository.adapter.getSyncQueue(hhId);
      if (queue.length === 0) {
        await this._setStatus(
          typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'synced'
        );
        return { flushed: 0, remaining: 0 };
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        await this._setStatus('offline', 'Sin conexión a internet.');
        return { flushed: 0, remaining: queue.length };
      }

      await this._setStatus('syncing');
      let flushed = 0;

      const orderWeight = {
        shopping_list: 1,
        budget: 2,
        product: 3,
        monthly_history: 4,
      };
      const orderedQueue = [...queue].sort((a, b) => {
        const wDiff = (orderWeight[a.entityType] || 9) - (orderWeight[b.entityType] || 9);
        if (wDiff !== 0) return wDiff;
        return String(a.createdAt).localeCompare(String(b.createdAt));
      });

      for (const op of orderedQueue) {
        try {
          await this._executeOpWithConflictCheck(op);
          await this.repository.adapter.deleteSyncOp(op.opId);
          flushed += 1;
        } catch (err) {
          const msg = String(err?.message || 'Error de sincronización');
          await this.repository.adapter.putSyncOp({
            ...op,
            attempts: (op.attempts || 0) + 1,
            lastError: msg,
          });

          if (isNetworkError(err)) {
            await this._setStatus('offline', 'Sin conexión: cambios pendientes por sincronizar.');
          } else {
            await this._setStatus('error', msg);
          }

          const rem = await this._refreshPendingCount();
          return { flushed, remaining: rem, error: msg };
        }
      }

      await this._setStatus('synced');
      return { flushed, remaining: 0 };
    })();

    try {
      return await this._flushPromise;
    } finally {
      this._flushPromise = null;
    }
  }

  async _executeOpWithConflictCheck(op) {
    const hhId = op.householdId;

    if (op.entityType === 'shopping_list' && op.action === 'upsert') {
      await this.cloudStore.upsertShoppingList(hhId, op.payload);
      return;
    }

    if (op.entityType === 'budget' && op.action === 'upsert') {
      const saved = await this.cloudStore.upsertBudget(hhId, op.payload);
      if (saved?.id) {
        const existingMonth = await this.repository.adapter.getMonthById(op.entityId);
        if (existingMonth && existingMonth.budgetId !== saved.id) {
          await this.repository.adapter.saveMonth({ ...existingMonth, budgetId: saved.id });
        }
      }
      return;
    }

    if (op.entityType === 'monthly_history' && op.action === 'upsert') {
      await this.cloudStore.upsertHistorySnapshot(hhId, op.payload);
      return;
    }

    if (op.entityType === 'product') {
      if (op.action === 'delete') {
        await this.cloudStore.deleteProduct(op.entityId);
        return;
      }

      // Asegurar que la lista mensual padre exista en Supabase antes de guardar el producto
      if (op.payload?.monthId) {
        const parentMonth = await this.repository.adapter.getMonthById(op.payload.monthId);
        if (parentMonth) {
          try {
            await this.cloudStore.upsertShoppingList(hhId, parentMonth);
          } catch {
            // Si ya existe con otro conflicto menor, continuamos con el upsert del producto
          }
        }
      }

      // Detección explícita de conflicto si editamos un producto existente
      if (op.baseUpdatedAt) {
        const remote = await this.cloudStore.fetchProductById(op.entityId);
        if (
          remote &&
          remote.updatedAt &&
          remote.updatedAt > op.baseUpdatedAt &&
          productsDiffer(remote, op.payload)
        ) {
          const localTime = new Date(op.payload.updatedAt || 0).getTime();
          const remoteTime = new Date(remote.updatedAt || 0).getTime();

          if (remoteTime >= localTime) {
            // Versión remota más reciente gana -> actualizamos local y notificamos (sin sobrescritura silenciosa)
            await this.repository.adapter.saveProduct(remote);
            const conflict = {
              id: generateId(),
              entityId: op.entityId,
              productName: remote.name,
              winner: 'remote',
              message: `"${remote.name}" fue actualizado por otro integrante mientras estabas sin conexión; se conservó la versión más reciente.`,
              resolvedAt: new Date().toISOString(),
            };
            this.conflicts.push(conflict);
            this.onConflict?.(conflict);
            this.onRemoteUpdate?.({ table: 'products', eventType: 'CONFLICT_RESOLVED' });
            return;
          } else {
            // Versión local más reciente gana -> se envía y se notifica
            const saved = await this.cloudStore.upsertProduct(hhId, op.payload);
            if (saved) await this.repository.adapter.saveProduct(saved);
            const conflict = {
              id: generateId(),
              entityId: op.entityId,
              productName: op.payload.name,
              winner: 'local',
              message: `"${op.payload.name}" tenía cambios remotos previos; prevaleció tu edición más reciente.`,
              resolvedAt: new Date().toISOString(),
            };
            this.conflicts.push(conflict);
            this.onConflict?.(conflict);
            return;
          }
        }
      }

      const saved = await this.cloudStore.upsertProduct(hhId, op.payload);
      if (saved) {
        await this.repository.adapter.saveProduct(saved);
      }
    }
  }

  async pullHousehold(householdId = this.activeHouseholdId) {
    if (!householdId) return null;
    await this._setStatus('syncing');

    try {
      // Primero intentamos empujar cambios locales pendientes antes de descargar
      const pendingBefore = await this.repository.adapter.getSyncQueue(householdId);
      if (pendingBefore.length > 0) {
        const res = await this.flushQueue();
        if (res.remaining > 0) {
          return null;
        }
      }

      const data = await this.cloudStore.fetchHouseholdData(householdId);

      if (data.months.length === 0) {
        const firstMonth = createMonthRecord({
          householdId,
          monthKey: getCurrentMonthKey(),
          budget: 0,
          categoryBudgets: createEmptyCategoryBudgets(),
        });
        await this.cloudStore.upsertShoppingList(householdId, firstMonth);
        const savedBudget = await this.cloudStore.upsertBudget(householdId, firstMonth);
        firstMonth.budgetId = savedBudget?.id || firstMonth.budgetId;
        data.months.push(firstMonth);
      }

      await this.repository.adapter.replaceHouseholdCache(householdId, data);

      // Reaplicar cualquier operación pendiente remanente para no perder ediciones offline
      const remainingQueue = await this.repository.adapter.getSyncQueue(householdId);
      for (const op of remainingQueue) {
        if (op.entityType === 'product') {
          if (op.action === 'delete') await this.repository.adapter.deleteProduct(op.entityId);
          else await this.repository.adapter.saveProduct(op.payload);
        } else if (op.entityType === 'shopping_list' || op.entityType === 'budget') {
          await this.repository.adapter.saveMonth(op.payload);
        } else if (op.entityType === 'monthly_history') {
          await this.repository.adapter.saveSnapshot(op.payload);
        }
      }

      await this._setStatus('synced');
      return data;
    } catch (err) {
      const msg = String(err?.message || 'Error al sincronizar');
      await this._setStatus(isNetworkError(err) ? 'offline' : 'error', msg);
      throw err;
    }
  }

  /**
   * Aplica cambios recibidos por Supabase Realtime directamente a IndexedDB (sin re-encolar).
   */
  async applyRemoteEvent({ table, eventType, newRecord, oldRecord }) {
    const hhId = this.activeHouseholdId;
    if (!hhId) return;

    const record = eventType === 'DELETE' ? oldRecord : newRecord;
    if (!record || record.household_id !== hhId) return;

    // Si hay una operación local pendiente sobre la misma entidad, dejamos que flushQueue resuelva el conflicto
    const queue = await this.repository.adapter.getSyncQueue(hhId);
    const hasPendingForSameId = queue.some((op) => op.entityId === record.id);
    if (hasPendingForSameId) return;

    if (table === 'products') {
      if (eventType === 'DELETE') {
        await this.repository.adapter.deleteProduct(record.id);
      } else {
        await this.repository.adapter.saveProduct(mapRemoteProductToLocal(record));
      }
    } else if (table === 'shopping_lists') {
      if (eventType === 'DELETE') {
        await this.repository.adapter.deleteMonth(record.id);
      } else {
        const existing = await this.repository.adapter.getMonthById(record.id);
        const mapped = mapRemoteListAndBudgetToMonth(record, {
          id: existing?.budgetId || null,
          total_budget: existing?.budget ?? 0,
          category_budgets: existing?.categoryBudgets || createEmptyCategoryBudgets(),
        });
        await this.repository.adapter.saveMonth(mapped);
      }
    } else if (table === 'budgets') {
      const existing = await this.repository.adapter.getMonthById(record.shopping_list_id);
      if (existing) {
        await this.repository.adapter.saveMonth({
          ...existing,
          budgetId: record.id,
          budget: Number(record.total_budget) || 0,
          categoryBudgets: {
            ...createEmptyCategoryBudgets(),
            ...(record.category_budgets || {}),
          },
          updatedAt: record.updated_at || existing.updatedAt,
        });
      }
    } else if (table === 'monthly_history') {
      if (eventType !== 'DELETE') {
        await this.repository.adapter.saveSnapshot(mapRemoteHistoryToLocal(record));
      }
    }

    await this._setStatus('synced');
    this.onRemoteUpdate?.({ table, eventType });
  }
}
