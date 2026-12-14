import {
  mapRemoteHistoryToLocal,
  mapRemoteListAndBudgetToMonth,
  mapRemoteProductToLocal,
} from './supabase-cloud-store.js';
import { createMonthRecord } from './types.js';
import { createEmptyCategoryBudgets } from '../domain/constants.js';
import { getCurrentMonthKey } from '../domain/dates.js';

/**
 * Motor de sincronización entre IndexedDB y Supabase (Fase 3: pull + push + Realtime).
 * Las mutaciones remotas se escriben directo al adapter sin re-encolarse para evitar ciclos infinitos.
 */
export class SyncEngine {
  constructor({ repository, cloudStore, realtimeClient, onRemoteUpdate, onStatusChange }) {
    this.repository = repository;
    this.cloudStore = cloudStore;
    this.realtime = realtimeClient;
    this.onRemoteUpdate = onRemoteUpdate || null;
    this.onStatusChange = onStatusChange || null;
    this.status = 'idle'; // 'idle' | 'syncing' | 'synced' | 'offline' | 'error'
    this.lastError = null;
    this.activeHouseholdId = null;
    this._unsubscribeMutation = null;
  }

  _setStatus(status, error = null) {
    this.status = status;
    this.lastError = error;
    this.onStatusChange?.({ status, error });
  }

  start(householdId) {
    this.stop();
    if (!householdId) return;

    this.activeHouseholdId = householdId;
    this._unsubscribeMutation = this.repository.onLocalMutation((mut) =>
      this.handleLocalMutation(mut)
    );

    this.realtime?.subscribeToHousehold(householdId, {
      onChange: (evt) => this.applyRemoteEvent(evt),
      onStatus: (rtStatus) => {
        if (rtStatus === 'connected' && this.status === 'offline') {
          this._setStatus('synced');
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
    this._setStatus('idle');
  }

  async pullHousehold(householdId = this.activeHouseholdId) {
    if (!householdId) return null;
    this._setStatus('syncing');

    try {
      const data = await this.cloudStore.fetchHouseholdData(householdId);

      // Si el hogar recién se creó en la nube y no tiene meses, inicializamos el mes actual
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
      this._setStatus('synced');
      return data;
    } catch (err) {
      const msg = String(err?.message || 'Error al sincronizar');
      const isOffline =
        (typeof navigator !== 'undefined' && navigator.onLine === false) ||
        /failed to fetch|network|sin conexión/i.test(msg);
      this._setStatus(isOffline ? 'offline' : 'error', msg);
      throw err;
    }
  }

  async handleLocalMutation(mut) {
    if (!this.activeHouseholdId || mut.householdId !== this.activeHouseholdId) return;
    await this._pushMutationToCloud(mut);
  }

  async _pushMutationToCloud(mut) {
    this._setStatus('syncing');
    try {
      const hhId = mut.householdId;
      if (mut.entityType === 'shopping_list' && mut.action === 'upsert') {
        await this.cloudStore.upsertShoppingList(hhId, mut.payload);
      } else if (mut.entityType === 'budget' && mut.action === 'upsert') {
        const saved = await this.cloudStore.upsertBudget(hhId, mut.payload);
        if (saved?.id) {
          const existingMonth = await this.repository.adapter.getMonthById(mut.entityId);
          if (existingMonth && existingMonth.budgetId !== saved.id) {
            await this.repository.adapter.saveMonth({ ...existingMonth, budgetId: saved.id });
          }
        }
      } else if (mut.entityType === 'product') {
        if (mut.action === 'delete') {
          await this.cloudStore.deleteProduct(mut.entityId);
        } else {
          const saved = await this.cloudStore.upsertProduct(hhId, mut.payload);
          if (saved) {
            await this.repository.adapter.saveProduct(saved);
          }
        }
      } else if (mut.entityType === 'monthly_history' && mut.action === 'upsert') {
        await this.cloudStore.upsertHistorySnapshot(hhId, mut.payload);
      }

      this._setStatus('synced');
    } catch (err) {
      const msg = String(err?.message || 'Error de sincronización');
      const isOffline =
        (typeof navigator !== 'undefined' && navigator.onLine === false) ||
        /failed to fetch|network|sin conexión/i.test(msg);
      this._setStatus(isOffline ? 'offline' : 'error', msg);
    }
  }

  /**
   * Aplica cambios recibidos por Supabase Realtime directamente a IndexedDB (sin re-emitir mutación local).
   */
  async applyRemoteEvent({ table, eventType, newRecord, oldRecord }) {
    const hhId = this.activeHouseholdId;
    if (!hhId) return;

    const record = eventType === 'DELETE' ? oldRecord : newRecord;
    if (!record || record.household_id !== hhId) return;

    if (table === 'products') {
      if (eventType === 'DELETE') {
        await this.repository.adapter.deleteProduct(record.id);
      } else {
        const mapped = mapRemoteProductToLocal(record);
        await this.repository.adapter.saveProduct(mapped);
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
        const updated = {
          ...existing,
          budgetId: record.id,
          budget: Number(record.total_budget) || 0,
          categoryBudgets: {
            ...createEmptyCategoryBudgets(),
            ...(record.category_budgets || {}),
          },
          updatedAt: record.updated_at || existing.updatedAt,
        };
        await this.repository.adapter.saveMonth(updated);
      }
    } else if (table === 'monthly_history') {
      if (eventType !== 'DELETE') {
        await this.repository.adapter.saveSnapshot(mapRemoteHistoryToLocal(record));
      }
    }

    this._setStatus('synced');
    this.onRemoteUpdate?.({ table, eventType });
  }
}
