import { StorageAdapter } from './storage-adapter.js';

/**
 * Plantilla de adaptador para Supabase (Etapa 2).
 * Implementa el mismo contrato StorageAdapter que IndexedDBAdapter.
 * Cuando se conecte @supabase/supabase-js, solo se reemplaza el adaptador en repository.js.
 */
export class SupabaseAdapter extends StorageAdapter {
  constructor(supabaseClient, userId) {
    super();
    this.client = supabaseClient;
    this.userId = userId;
  }

  get adapterName() {
    return 'Supabase (Cloud)';
  }

  async init() {
    if (!this.client) {
      throw new Error('Supabase client no configurado en Etapa 1.');
    }
  }

  async getMonths() {
    const { data, error } = await this.client
      .from('monthly_lists')
      .select('*')
      .order('month_key', { ascending: false });
    if (error) throw error;
    return data;
  }

  async saveMonth(month) {
    const row = {
      id: month.id,
      user_id: this.userId,
      month_key: month.monthKey,
      label: month.label,
      budget: month.budget,
      category_budgets: month.categoryBudgets,
      status: month.status,
      notes: month.notes,
      closed_at: month.closedAt,
      updated_at: new Date().toISOString(),
    };
    const { data, error } = await this.client
      .from('monthly_lists')
      .upsert(row)
      .select()
      .single();
    if (error) throw error;
    return data;
  }

  async getProductsByMonth(monthId) {
    const { data, error } = await this.client
      .from('shopping_products')
      .select('*')
      .eq('month_id', monthId)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return data;
  }

  async saveProduct(product) {
    const row = {
      id: product.id,
      month_id: product.monthId,
      user_id: this.userId,
      name: product.name,
      category: product.category,
      quantity: product.quantity,
      unit: product.unit,
      estimated_price: product.estimatedPrice,
      actual_price: product.actualPrice,
      status: product.status,
      notes: product.notes,
      purchased_at: product.purchasedAt,
      updated_at: new Date().toISOString(),
    };
    const { data, error } = await this.client
      .from('shopping_products')
      .upsert(row)
      .select()
      .single();
    if (error) throw error;
    return data;
  }
}
