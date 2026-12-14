import { normalizeText } from '../domain/calculations.js';
import { sanitizeCLP } from '../domain/currency.js';

/**
 * Genera un UUID determinístico (formato v4/v5-compatible) a partir de una cadena semilla.
 * Garantiza que re-ejecutar la migración produzca exactamente los mismos UUIDs (idempotencia).
 */
export function deterministicUuid(seedText) {
  let h1 = 0xdeadbeef ^ seedText.length;
  let h2 = 0x41c6ce57 ^ seedText.length;
  let h3 = 0x9e3779b9 ^ seedText.length;
  let h4 = 0x85ebca6b ^ seedText.length;

  for (let i = 0; i < seedText.length; i++) {
    const ch = seedText.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
    h3 = Math.imul(h3 ^ ch, 2246822519);
    h4 = Math.imul(h4 ^ ch, 3266489917);
  }

  h1 = (h1 ^ (h1 >>> 16)) >>> 0;
  h2 = (h2 ^ (h2 >>> 15)) >>> 0;
  h3 = (h3 ^ (h3 >>> 13)) >>> 0;
  h4 = (h4 ^ (h4 >>> 16)) >>> 0;

  const hex =
    h1.toString(16).padStart(8, '0') +
    h2.toString(16).padStart(8, '0') +
    h3.toString(16).padStart(8, '0') +
    h4.toString(16).padStart(8, '0');

  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    '4' + hex.slice(13, 16),
    ((Number.parseInt(hex[16], 16) & 0x3) | 0x8).toString(16) + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join('-');
}

function migrationMetaKey(householdId) {
  return `migration:${householdId}`;
}

export async function detectLocalMigrationCandidate(adapter, householdId) {
  if (!householdId) {
    return { hasData: false, alreadyMigrated: false, counts: { months: 0, products: 0, snapshots: 0 } };
  }

  const [localMonths, localProducts, localSnapshots, localPantry, localReceipts, meta] =
    await Promise.all([
      adapter.getMonths(null),
      adapter.getAllProducts(null),
      adapter.getSnapshots(null),
      adapter.getPantryItems(null),
      adapter.getReceipts(null),
      adapter.getSyncMeta(migrationMetaKey(householdId)),
    ]);

  const hasBudget = localMonths.some((m) => sanitizeCLP(m.budget) > 0);
  const hasData =
    localProducts.length > 0 ||
    localSnapshots.length > 0 ||
    localPantry.length > 0 ||
    localReceipts.length > 0 ||
    hasBudget ||
    localMonths.length > 1;

  return {
    hasData,
    alreadyMigrated: Boolean(meta?.value?.completed),
    migratedAt: meta?.value?.migratedAt || null,
    counts: {
      months: localMonths.length,
      products: localProducts.length,
      snapshots: localSnapshots.length,
      pantry: localPantry.length,
      receipts: localReceipts.length,
    },
  };
}

/**
 * Migra de forma segura e idempotente los datos locales (Etapa 1) de IndexedDB
 * hacia el hogar compartido en Supabase, verificando la persistencia en servidor
 * y conservando intactos los datos locales como respaldo.
 */
export async function migrateLocalDataToHousehold({ adapter, cloudStore, householdId }) {
  if (!householdId) {
    throw new Error('Selecciona o crea un hogar antes de migrar tus datos locales.');
  }

  const [localMonths, localProducts, localSnapshots, localPantry, localReceipts] = await Promise.all([
    adapter.getMonths(null),
    adapter.getAllProducts(null),
    adapter.getSnapshots(null),
    adapter.getPantryItems(null),
    adapter.getReceipts(null),
  ]);

  if (
    localMonths.length === 0 &&
    localProducts.length === 0 &&
    localSnapshots.length === 0 &&
    localPantry.length === 0 &&
    localReceipts.length === 0
  ) {
    throw new Error('No hay datos locales para migrar.');
  }

  // Respaldo preventivo en IndexedDB antes de iniciar la migración
  await adapter.putSyncMeta(`backup_pre_migration:${householdId}`, {
    savedAt: new Date().toISOString(),
    months: localMonths,
    products: localProducts,
    snapshots: localSnapshots,
    pantry: localPantry,
    receipts: localReceipts,
  });

  // Consultar estado remoto actual para evitar colisiones de month_key o productos duplicados
  const remoteBefore = await cloudStore.fetchHouseholdData(householdId);
  const remoteByMonthKey = new Map(remoteBefore.months.map((m) => [m.monthKey, m]));

  const localMonthToRemoteId = new Map();
  const migratedMonthKeys = [];

  for (const lm of localMonths) {
    const existingRemote = remoteByMonthKey.get(lm.monthKey);
    const candidateId = existingRemote
      ? existingRemote.id
      : deterministicUuid(`${householdId}:month:${lm.monthKey}`);

    const monthPayload = {
      ...lm,
      id: candidateId,
      budgetId: existingRemote?.budgetId || deterministicUuid(`${householdId}:budget:${lm.monthKey}`),
    };

    const ensured = await cloudStore.ensureShoppingList(householdId, monthPayload);
    const targetListId = ensured.canonicalMonthId || candidateId;

    localMonthToRemoteId.set(lm.id, targetListId);
    migratedMonthKeys.push(lm.monthKey);

    const existingBudget = await cloudStore.fetchBudgetByListId(targetListId);
    if (!existingBudget) {
      await cloudStore.upsertBudget(householdId, {
        ...monthPayload,
        id: targetListId,
      });
    } else if (Number(existingBudget.total_budget) === 0 && sanitizeCLP(lm.budget) > 0) {
      await cloudStore.upsertBudget(householdId, {
        ...monthPayload,
        id: targetListId,
        budgetId: existingBudget.id,
        budget: sanitizeCLP(lm.budget),
        categoryBudgets: lm.categoryBudgets,
      });
    }
  }

  // Mapear productos existentes por (monthId, category, nombre normalizado) para evitar duplicados
  const existingProductSigs = new Set(
    remoteBefore.products.map(
      (p) => `${p.monthId}::${p.category}::${normalizeText(p.name)}`
    )
  );
  const existingProductIds = new Set(remoteBefore.products.map((p) => p.id));

  const expectedProductIds = [];
  let skippedProducts = 0;

  for (const lp of localProducts) {
    const targetMonthId = localMonthToRemoteId.get(lp.monthId);
    if (!targetMonthId) continue;

    const detProductId = deterministicUuid(`${householdId}:product:${lp.id}`);
    const sig = `${targetMonthId}::${lp.category}::${normalizeText(lp.name)}`;

    if (existingProductIds.has(detProductId)) {
      expectedProductIds.push(detProductId);
      continue;
    }

    if (existingProductSigs.has(sig)) {
      skippedProducts += 1;
      continue;
    }

    existingProductSigs.add(sig);
    existingProductIds.add(detProductId);
    expectedProductIds.push(detProductId);

    await cloudStore.upsertProduct(householdId, {
      ...lp,
      id: detProductId,
      householdId,
      monthId: targetMonthId,
    });
  }

  // Migrar historial mensual (on_conflict = shopping_list_id garantiza idempotencia)
  const expectedHistoryMonthIds = [];
  for (const ls of localSnapshots) {
    const targetMonthId = localMonthToRemoteId.get(ls.monthId);
    if (!targetMonthId) continue;

    expectedHistoryMonthIds.push(targetMonthId);
    await cloudStore.upsertHistorySnapshot(householdId, {
      ...ls,
      id: deterministicUuid(`${householdId}:snapshot:${ls.monthKey}`),
      householdId,
      monthId: targetMonthId,
    });
  }

  // Migrar despensa e historial de boletas si existen localmente
  for (const lpan of localPantry) {
    await cloudStore.upsertPantryItem(householdId, {
      ...lpan,
      id: deterministicUuid(`${householdId}:pantry:${lpan.id}`),
      householdId,
    });
  }

  for (const lrec of localReceipts) {
    const mappedMonthId = lrec.monthId ? localMonthToRemoteId.get(lrec.monthId) || null : null;
    await cloudStore.upsertReceipt(householdId, {
      ...lrec,
      id: deterministicUuid(`${householdId}:receipt:${lrec.id}`),
      householdId,
      monthId: mappedMonthId,
    });
  }

  // Verificación obligatoria leyendo de vuelta desde Supabase
  const remoteAfter = await cloudStore.fetchHouseholdData(householdId);
  const remoteMonthKeys = new Set(remoteAfter.months.map((m) => m.monthKey));
  const remoteProdIds = new Set(remoteAfter.products.map((p) => p.id));
  const remoteHistMonthIds = new Set(remoteAfter.snapshots.map((s) => s.monthId));

  for (const mk of migratedMonthKeys) {
    if (!remoteMonthKeys.has(mk)) {
      throw new Error(`Verificación fallida: no se encontró el mes ${mk} en Supabase.`);
    }
  }
  for (const pid of expectedProductIds) {
    if (!remoteProdIds.has(pid)) {
      throw new Error('Verificación fallida: uno o más productos no se guardaron en Supabase.');
    }
  }
  for (const mid of expectedHistoryMonthIds) {
    if (!remoteHistMonthIds.has(mid)) {
      throw new Error('Verificación fallida: el historial mensual no se verificó en Supabase.');
    }
  }

  const result = {
    completed: true,
    verified: true,
    migratedAt: new Date().toISOString(),
    counts: {
      months: migratedMonthKeys.length,
      products: expectedProductIds.length,
      skippedProducts,
      snapshots: expectedHistoryMonthIds.length,
    },
  };

  await adapter.putSyncMeta(migrationMetaKey(householdId), result);
  return result;
}
