import { MONTH_STATUS, PRODUCT_STATUS } from '../domain/constants.js';
import { getCurrentMonthKey, getPreviousMonthKey } from '../domain/dates.js';
import { createMonthRecord, createProductRecord } from './types.js';

/**
 * Carga un escenario realista chileno para probar rápidamente la app.
 * Crea el mes anterior cerrado en historial y el mes actual con presupuesto y compras mixtas.
 */
export async function loadDemoData(repository) {
  const currentKey = getCurrentMonthKey();
  const prevKey = getPreviousMonthKey(currentKey);

  const prevMonth = createMonthRecord({
    monthKey: prevKey,
    budget: 320000,
    categoryBudgets: {
      despensa: 120000,
      carnes: 85000,
      aseo_hogar: 45000,
      feria_verduras: 40000,
      cuidado_personal: 30000,
    },
    status: MONTH_STATUS.CLOSED,
    closedAt: new Date(Date.now() - 10 * 86400000).toISOString(),
  });

  const currentMonth = createMonthRecord({
    monthKey: currentKey,
    budget: 350000,
    categoryBudgets: {
      despensa: 130000,
      carnes: 90000,
      aseo_hogar: 50000,
      feria_verduras: 45000,
      cuidado_personal: 35000,
    },
    status: MONTH_STATUS.ACTIVE,
  });

  const prevProducts = [
    createProductRecord({
      monthId: prevMonth.id,
      name: 'Arroz grado 1',
      category: 'despensa',
      quantity: 3,
      unit: 'kg',
      estimatedPrice: 5400,
      actualPrice: 5190,
      status: PRODUCT_STATUS.PURCHASED,
    }),
    createProductRecord({
      monthId: prevMonth.id,
      name: 'Aceite vegetal',
      category: 'despensa',
      quantity: 2,
      unit: 'L',
      estimatedPrice: 4800,
      actualPrice: 4990,
      status: PRODUCT_STATUS.PURCHASED,
    }),
    createProductRecord({
      monthId: prevMonth.id,
      name: 'Posta negra',
      category: 'carnes',
      quantity: 2,
      unit: 'kg',
      estimatedPrice: 14500,
      actualPrice: 13900,
      status: PRODUCT_STATUS.PURCHASED,
    }),
    createProductRecord({
      monthId: prevMonth.id,
      name: 'Detergente líquido',
      category: 'aseo_hogar',
      quantity: 3,
      unit: 'L',
      estimatedPrice: 11900,
      actualPrice: 10990,
      status: PRODUCT_STATUS.PURCHASED,
    }),
    createProductRecord({
      monthId: prevMonth.id,
      name: 'Papas y cebollas malla',
      category: 'feria_verduras',
      quantity: 3,
      unit: 'kg',
      estimatedPrice: 6990,
      actualPrice: 6500,
      status: PRODUCT_STATUS.PURCHASED,
    }),
    createProductRecord({
      monthId: prevMonth.id,
      name: 'Shampoo familiar',
      category: 'cuidado_personal',
      quantity: 2,
      unit: 'un',
      estimatedPrice: 9200,
      actualPrice: 8800,
      status: PRODUCT_STATUS.PURCHASED,
    }),
  ];

  const currentProducts = [
    createProductRecord({
      monthId: currentMonth.id,
      name: 'Arroz grado 1',
      category: 'despensa',
      quantity: 3,
      unit: 'kg',
      estimatedPrice: 5200,
      actualPrice: 4990,
      status: PRODUCT_STATUS.PURCHASED,
    }),
    createProductRecord({
      monthId: currentMonth.id,
      name: 'Leche descremada',
      category: 'despensa',
      quantity: 6,
      unit: 'L',
      estimatedPrice: 6600,
      actualPrice: 6420,
      status: PRODUCT_STATUS.PURCHASED,
    }),
    createProductRecord({
      monthId: currentMonth.id,
      name: 'Tallarines N°5',
      category: 'despensa',
      quantity: 4,
      unit: 'paq',
      estimatedPrice: 4400,
      status: PRODUCT_STATUS.PENDING,
    }),
    createProductRecord({
      monthId: currentMonth.id,
      name: 'Pechuga de pollo deshuesada',
      category: 'carnes',
      quantity: 2,
      unit: 'kg',
      estimatedPrice: 11800,
      actualPrice: 11490,
      status: PRODUCT_STATUS.PURCHASED,
    }),
    createProductRecord({
      monthId: currentMonth.id,
      name: 'Salmón filete',
      category: 'carnes',
      quantity: 1,
      unit: 'kg',
      estimatedPrice: 12900,
      status: PRODUCT_STATUS.PENDING,
    }),
    createProductRecord({
      monthId: currentMonth.id,
      name: 'Papel higiénico 12 rollos',
      category: 'aseo_hogar',
      quantity: 1,
      unit: 'paq',
      estimatedPrice: 7990,
      actualPrice: 7490,
      status: PRODUCT_STATUS.PURCHASED,
    }),
    createProductRecord({
      monthId: currentMonth.id,
      name: 'Limpiador multiuso',
      category: 'aseo_hogar',
      quantity: 2,
      unit: 'un',
      estimatedPrice: 4500,
      status: PRODUCT_STATUS.PENDING,
    }),
    createProductRecord({
      monthId: currentMonth.id,
      name: 'Tomates y lechugas de feria',
      category: 'feria_verduras',
      quantity: 2,
      unit: 'kg',
      estimatedPrice: 5500,
      status: PRODUCT_STATUS.PENDING,
    }),
    createProductRecord({
      monthId: currentMonth.id,
      name: 'Pasta dental triple acción',
      category: 'cuidado_personal',
      quantity: 2,
      unit: 'un',
      estimatedPrice: 4600,
      actualPrice: 4390,
      status: PRODUCT_STATUS.PURCHASED,
    }),
  ];

  await repository.adapter.clearAll();
  await repository.adapter.saveMonth(prevMonth);
  await repository.adapter.saveMonth(currentMonth);
  await repository.adapter.saveProductsBulk([...prevProducts, ...currentProducts]);
  await repository.saveMonthSnapshot(prevMonth.id, { closeMonth: true });
  await repository.setActiveMonth(currentMonth.id);
  return repository.bootstrap();
}
