// Configuración pública del cliente Supabase (URL del proyecto + clave pública anon).
// NUNCA colocar aquí service_role ni claves privadas.

const STORAGE_CONFIG_KEY = 'mi_hogar_supabase_config';

export const DEFAULT_CONFIG = {
  SUPABASE_URL: 'https://hpzpuljdqbnrbngfdhfi.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_cQJCABZMO2lIvk6zJnGLBg__kyQJjay',
};

export function getSupabaseConfig() {
  let runtimeOverride = null;
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(STORAGE_CONFIG_KEY);
      if (raw) {
        runtimeOverride = JSON.parse(raw);
      }
    }
  } catch {
    runtimeOverride = null;
  }

  const globalOverride =
    typeof globalThis !== 'undefined' && globalThis.__MI_HOGAR_CONFIG__
      ? globalThis.__MI_HOGAR_CONFIG__
      : null;

  const url = String(
    globalOverride?.SUPABASE_URL ??
      runtimeOverride?.SUPABASE_URL ??
      DEFAULT_CONFIG.SUPABASE_URL ??
      ''
  )
    .trim()
    .replace(/\/+$/, '');

  const anonKey = String(
    globalOverride?.SUPABASE_ANON_KEY ??
      runtimeOverride?.SUPABASE_ANON_KEY ??
      DEFAULT_CONFIG.SUPABASE_ANON_KEY ??
      ''
  ).trim();

  return {
    SUPABASE_URL: url,
    SUPABASE_ANON_KEY: anonKey,
    isConfigured: Boolean(url && anonKey && /^https?:\/\//i.test(url)),
    source: globalOverride?.SUPABASE_URL
      ? 'global'
      : runtimeOverride?.SUPABASE_URL
      ? 'local_storage'
      : DEFAULT_CONFIG.SUPABASE_URL
      ? 'config_file'
      : 'none',
  };
}

export function saveRuntimeSupabaseConfig({ SUPABASE_URL, SUPABASE_ANON_KEY }) {
  const cleanUrl = String(SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const cleanKey = String(SUPABASE_ANON_KEY ?? '').trim();

  if (!cleanUrl && !cleanKey) {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(STORAGE_CONFIG_KEY);
    }
    return getSupabaseConfig();
  }

  if (!/^https?:\/\/.+/i.test(cleanUrl)) {
    throw new Error('La URL de Supabase debe comenzar con https:// (o http:// en local).');
  }
  if (!cleanKey || cleanKey.length < 20) {
    throw new Error('Ingresa una clave pública anon válida de Supabase.');
  }
  if (/service_role/i.test(cleanKey)) {
    throw new Error('Por seguridad, nunca utilices la clave service_role en el navegador.');
  }

  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(
      STORAGE_CONFIG_KEY,
      JSON.stringify({
        SUPABASE_URL: cleanUrl,
        SUPABASE_ANON_KEY: cleanKey,
      })
    );
  }
  return getSupabaseConfig();
}
