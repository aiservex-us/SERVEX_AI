// app/lib/supabaseClient.js
import { createClient } from '@supabase/supabase-js';
import { vaultDelete } from './localVault';

//
// =======================
// CONFIGURACIÓN SUPABASE
// =======================
//

const supabaseUrl =
  process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://zotgxyupuiifnbuwwjkl.supabase.co';
const supabaseAnonKey =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'sb_publishable_usgTKwhsIpmNIiGa_F4tiw_ah3THCTJ';

/**
 * 💡 SOLUCIÓN PARA SEPARAR SESIONES:
 * Creamos dos clientes con diferentes 'storageKey'. 
 * Esto hace que el navegador guarde los tokens en lugares distintos.
 */

// Cliente para Trabajadores (Microsoft / Azure) - Usará el nombre por defecto o uno específico
export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storageKey: 'sb-worker-session', // Llave única para trabajadores
    persistSession: true,
    autoRefreshToken: true,
  }
});

// =============================================================================
// AISLAMIENTO MULTI-USUARIO (TENANT KEY POR USUARIO SIN ALTERAR EL ESQUEMA SQL)
// =============================================================================
let _cachedTenantUserId = null;

if (typeof window !== 'undefined') {
  try {
    supabase.auth.onAuthStateChange((_event, session) => {
      _cachedTenantUserId = session?.user?.id || null;
    });
  } catch (_) {}
}

export function getActiveUserIdSync() {
  if (_cachedTenantUserId) return _cachedTenantUserId;
  if (typeof window === 'undefined') return null;
  for (const key of ['sb-worker-session', 'sb-customer-session']) {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        const uid = parsed?.user?.id || parsed?.currentSession?.user?.id || parsed?.session?.user?.id || null;
        if (uid) {
          _cachedTenantUserId = uid;
          return uid;
        }
      }
    } catch (_) {}
  }
  return null;
}

export function getActiveAccessTokenSync() {
  if (typeof window === 'undefined') return null;
  for (const key of ['sb-worker-session', 'sb-customer-session']) {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        const tok = parsed?.access_token || parsed?.currentSession?.access_token || parsed?.session?.access_token || null;
        if (tok) return tok;
      }
    } catch (_) {}
  }
  return null;
}

export function getAuthHeaders(extraHeaders = {}) {
  const token = getActiveAccessTokenSync();
  if (token) {
    return { ...extraHeaders, Authorization: `Bearer ${token}` };
  }
  return { ...extraHeaders };
}

function _getOrCreateGuestTenantId() {
  if (typeof window === 'undefined') return null;
  try {
    let gid = localStorage.getItem('servex_guest_tenant_id');
    if (!gid) {
      gid = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
        ? crypto.randomUUID().slice(0, 12)
        : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      localStorage.setItem('servex_guest_tenant_id', gid);
    }
    return gid;
  } catch (_) {
    return null;
  }
}

function _getUrlCatalogScopeId() {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('catalogId') || params.get('catalog_id');
    if (raw) {
      const num = Number(raw);
      if (!Number.isNaN(num) && num > 0) return String(Math.floor(num));
    }
  } catch (_) {}
  return null;
}

export function getBaseTenantKeySync() {
  const uid = getActiveUserIdSync();
  if (uid) return `General_Procces_${uid}`;
  if (typeof window === 'undefined') return 'General_Procces';
  const gid = _getOrCreateGuestTenantId();
  return gid ? `General_Procces_guest_${gid}` : 'General_Procces';
}

export async function getBaseTenantKey() {
  const syncUid = getActiveUserIdSync();
  if (syncUid) return `General_Procces_${syncUid}`;
  try {
    const { data } = await supabase.auth.getSession();
    const uid = data?.session?.user?.id || null;
    if (uid) {
      _cachedTenantUserId = uid;
      return `General_Procces_${uid}`;
    }
  } catch (_) {}
  if (typeof window === 'undefined') return 'General_Procces';
  const gid = _getOrCreateGuestTenantId();
  return gid ? `General_Procces_guest_${gid}` : 'General_Procces';
}

export function getActiveTenantKeySync() {
  const baseKey = getBaseTenantKeySync();
  const urlCatId = _getUrlCatalogScopeId();
  return urlCatId ? `${baseKey}__cat_${urlCatId}` : baseKey;
}

export async function getActiveTenantKey() {
  const baseKey = await getBaseTenantKey();
  const urlCatId = _getUrlCatalogScopeId();
  return urlCatId ? `${baseKey}__cat_${urlCatId}` : baseKey;
}

export function resolveTenantKeySync(companyName) {
  const raw = (companyName || '').trim();
  if (!raw || raw === 'General_Procces' || raw === 'General Process') {
    return getActiveTenantKeySync();
  }
  return raw;
}

export async function resolveTenantKey(companyName) {
  const raw = (companyName || '').trim();
  if (!raw || raw === 'General_Procces' || raw === 'General Process') {
    return await getActiveTenantKey();
  }
  return raw;
}

// Cliente para Clientes (Google / Customer Portal)
export const supabaseGoogle = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storageKey: 'sb-customer-session', // Llave única para clientes externos
    persistSession: true,
    autoRefreshToken: true,
  }
});

//
// =======================
// AUTH (SOLO AZURE / TRABAJADORES)
// =======================
//

// 🔐 Login con Microsoft Entra ID (Azure)
export async function signInWithAzure() {
  // Usa la instancia 'supabase' (Trabajadores)
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'azure',
    options: {
      redirectTo: typeof window !== 'undefined' ? `${window.location.origin}/xml-pipeline` : undefined,
    },
  });

  if (error) {
    console.error('❌ Error login Azure:', error);
    throw error;
  }
}

// 👤 Obtener user autenticado (TRABAJADORES)
export async function getCurrentUser() {
  const { data, error } = await supabase.auth.getUser();

  if (error) {
    if (error.message.includes('Auth session missing')) {
      return null;
    }
    console.error('❌ Error fetching user:', error);
    return null;
  }

  if (!data?.user) return null;

  const user = data.user;
  const email =
    user.email ||
    user.user_metadata?.email ||
    user.user_metadata?.preferred_username ||
    null;

  const provider = user.app_metadata?.provider;

  const isAzure = provider === 'azure';
  
  // Si el email es null (común en Azure si no se configura el scope de email), 
  // asumimos que es del tenant corporativo validado por Azure.
  const isAuthorizedDomain =
    email ? email.toLowerCase().endsWith('@servex-us.com') : true;

  if (!isAzure || !isAuthorizedDomain) {
    console.warn('🚫 Acceso denegado:', { email, provider });
    await supabase.auth.signOut();
    return null;
  }

  return {
    id: user.id,
    email,
    provider,
    raw: user,
  };
}

// 🔁 Escuchar cambios de sesión
export function subscribeToAuthState(callback) {
  const {
    data: { subscription },
  } = supabase.auth.onAuthStateChange((event, session) => {
    callback(event, session);
  });

  return subscription;
}

// 🚪 Logout (TRABAJADORES)
export async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) {
    console.error('❌ Error al close sesión:', error);
  }
}

//
// =======================
// DATA
// =======================
//

export async function saveAuditToSupabase({ audit_content, user }) {
  if (!user?.id) {
    console.warn('⚠️ Auditoría sin user válido');
    return { data: null, error: 'NO_USER' };
  }

  const { data, error } = await supabase
    .from('auditorias')
    .insert([
      {
        audit_content: JSON.stringify(audit_content),
        user_id: user.id,
        user_email: user.email,
        provider: user.provider,
      },
    ])
    .select();

  if (error) {
    console.error('❌ Error saving audit:', error);
    return { data: null, error };
  }

  return { data, error: null };
}

/**
 * Helper universal y transparente para resolver contenido de archivos pesados (XML, CSV, JSON).
 * Si el contenido inicia con '[STORAGE_URL]:' o 'http://' / 'https://', descargará el archivo del Bucket.
 * Si es texto crudo, lo retorna intacto (100% retrocompatible).
 */
export async function resolveStorageContent(contentOrUrl, fallbackUrl) {
  const target = contentOrUrl || fallbackUrl;
  if (!target) return '';
  const str = String(target).trim();
  // Soporte para punteros privados `[STORAGE_PATH]: path/to/file` (Signed URL temporal con expiración)
  if (str.startsWith('[STORAGE_PATH]:')) {
    const cleanPath = str.replace('[STORAGE_PATH]:', '').trim();
    try {
      const { data: signedData, error: signErr } = await supabase.storage
        .from('catalogs-storage')
        .createSignedUrl(cleanPath, 3600);
      if (!signErr && signedData?.signedUrl) {
        const res = await fetch(signedData.signedUrl, { cache: 'no-store' });
        if (res.ok) return await res.text();
      }
    } catch (err) {
      console.warn('⚠️ Error resolviendo Signed URL desde Supabase Storage:', err);
    }
  }
  if (str.startsWith('[STORAGE_URL]:') || str.startsWith('http://') || str.startsWith('https://')) {
    const cleanUrl = str.replace('[STORAGE_URL]:', '').trim();
    try {
      const res = await fetch(cleanUrl, { cache: 'no-store' });
      if (res.ok) {
        return await res.text();
      }
    } catch (err) {
      console.warn('⚠️ Error al descargar archivo desde Supabase Storage:', err);
    }
  }
  return str;
}

// Alias de retrocompatibilidad exacta
export const resolveXmlContent = resolveStorageContent;

/**
 * Sube un archivo, Blob o String al bucket 'catalogs-storage'.
 * - Si `NEXT_PUBLIC_STORAGE_PRIVATE=true`: genera Signed URL privada (24h) / puntero seguro.
 * - Por defecto: retorna la URL pública retrocompatible.
 */
export async function uploadToCatalogsStorage(content, path, mimeType = 'text/plain') {
  try {
    const fileBody = typeof content === 'string'
      ? new Blob([content], { type: mimeType })
      : content;
    const { error } = await supabase.storage
      .from('catalogs-storage')
      .upload(path, fileBody, {
        upsert: true,
        contentType: mimeType,
      });
    if (error) throw error;
    const usePrivate = String(process.env.NEXT_PUBLIC_STORAGE_PRIVATE || 'false').toLowerCase() === 'true';
    if (usePrivate) {
      const { data: signedData, error: signErr } = await supabase.storage
        .from('catalogs-storage')
        .createSignedUrl(path, 86400);
      if (!signErr && signedData?.signedUrl) {
        return signedData.signedUrl;
      }
    }
    const { data: pubData } = supabase.storage
      .from('catalogs-storage')
      .getPublicUrl(path);
    return pubData?.publicUrl || null;
  } catch (err) {
    console.error(`❌ Error subiendo archivo a catalogs-storage (${path}):`, err);
    return null;
  }
}

/**
 * Persiste datos en `ClientsSERVEX_General_Procces`:
 * - Si ya existe el registro de `company_name`, ejecuta `.update()` directo (evita 403 en re-subidas).
 * - Si la tabla está vacía (no existe aún el registro), ejecuta `.upsert()` / `.insert()` para crear la fila.
 */
export async function upsertGeneralProcessRecord(payload, companyName = 'General_Procces') {
  try {
    const cleanCompany = await resolveTenantKey(payload?.company_name || companyName);
    const updateFields = { ...payload };
    delete updateFields.company_name;
    delete updateFields.user_id;
    delete updateFields._skipHistorySync;
    delete updateFields._forceNewHistoryRow;

    // 1. Localizar exclusivamente la fila perteneciente a este usuario/tenant
    let targetRowId = null;
    const { data: rowMatch } = await supabase
      .from('ClientsSERVEX_General_Procces')
      .select('id, company_name, user_id')
      .eq('company_name', cleanCompany)
      .order('id', { ascending: true })
      .limit(1)
      .maybeSingle();

    if (rowMatch?.id) {
      targetRowId = rowMatch.id;
    }

    if (targetRowId) {
      if (!rowMatch.user_id) {
        const uid = getActiveUserIdSync();
        if (uid) updateFields.user_id = uid;
      }
      let { data, error } = await supabase
        .from('ClientsSERVEX_General_Procces')
        .update(updateFields)
        .eq('id', targetRowId);

      if (error && 'csv_edit_raw' in updateFields) {
        const fallbackFields = { ...updateFields };
        delete fallbackFields.csv_edit_raw;
        if (Object.keys(fallbackFields).length > 0) {
          const retry = await supabase
            .from('ClientsSERVEX_General_Procces')
            .update(fallbackFields)
            .eq('id', targetRowId);
          data = retry.data;
          error = retry.error;
        }
      }

      return { data, error, rlsBypassed: false };
    }

    // 2. Si no existe la fila aún para este usuario/tenant, crearla con upsert
    const fullPayload = { ...payload, company_name: cleanCompany };
    delete fullPayload._skipHistorySync;
    delete fullPayload._forceNewHistoryRow;
    if (!fullPayload.user_id) {
      const { data: sessionData } = await supabase.auth.getSession().catch(() => ({ data: {} }));
      const currentUserId = sessionData?.session?.user?.id || getActiveUserIdSync() || null;
      if (currentUserId) {
        fullPayload.user_id = currentUserId;
      }
    }

    let { data, error } = await supabase
      .from('ClientsSERVEX_General_Procces')
      .upsert(fullPayload, { onConflict: 'company_name' });

    if (error && 'csv_edit_raw' in fullPayload) {
      const fallbackPayload = { ...fullPayload };
      delete fallbackPayload.csv_edit_raw;
      const retry = await supabase
        .from('ClientsSERVEX_General_Procces')
        .upsert(fallbackPayload, { onConflict: 'company_name' });
      data = retry.data;
      error = retry.error;
    }

    return { data, error, rlsBypassed: false };
  } catch (err) {
    return {
      data: null,
      error: { message: err instanceof Error ? err.message : String(err) },
      rlsBypassed: false
    };
  }
}

/**
 * Garantiza de forma proactiva e inmediata que la fila base para el usuario/tenant actual
 * exista en 'ClientsSERVEX_General_Procces' con todas sus columnas inicializadas.
 * Evita que la DB aparezca vacía al ingresar o reiniciar el proceso, y previene
 * cualquier retraso de montaje cuando el usuario envía su primera consulta al chat.
 */
export async function ensureGeneralProcessBaseRecord(companyName = 'General_Procces') {
  try {
    const cleanCompany = await resolveTenantKey(companyName);

    // 1. Verificación rápida de la fila existente (< 20ms) exclusiva de este usuario
    const { data: existing } = await supabase
      .from('ClientsSERVEX_General_Procces')
      .select('id, company_name')
      .eq('company_name', cleanCompany)
      .order('id', { ascending: true })
      .limit(1)
      .maybeSingle();

    if (existing?.id) {
      return existing;
    }

    // 2. Si no existe la fila para este usuario, montar de inmediato su estructura base aislada
    let userId = getActiveUserIdSync();
    if (!userId) {
      try {
        const { data: sData } = await supabase.auth.getSession().catch(() => ({ data: {} }));
        userId = sData?.session?.user?.id || null;
      } catch (_) {}
    }

    const baseRow = {
      company_name: cleanCompany,
      general_procces_chat: [],
      file_name: null,
      xml_name: null,
      xml_raw: null,
      XM_CET_import: null,
      csv_raw: null,
      csv_new_raw: null,
      csv_edit_raw: null,
      xml_actualizer_raw: null,
      xml_structure_context: null,
      audit_summary_markdown1: null,
      seguimiento_client: {
        company_name: cleanCompany,
        total_actions: 0,
        session_summary: 'Sesión iniciada. Estructura de base de datos lista.',
        events: [],
        pending_updates: []
      }
    };
    if (userId) {
      baseRow.user_id = userId;
    }

    const { data, error } = await supabase
      .from('ClientsSERVEX_General_Procces')
      .upsert(baseRow, { onConflict: 'company_name' })
      .select('id, company_name')
      .maybeSingle();

    if (error) {
      console.warn('[-] Advertencia en ensureGeneralProcessBaseRecord:', error);
    }
    return data || null;
  } catch (err) {
    console.warn('[-] Advertencia en ensureGeneralProcessBaseRecord:', err);
    return null;
  }
}

// =============================================================================
// BÓVEDA HISTÓRICA ULTRA-LIGERA Y GALERÍA DE PROCESOS (ClientsSERVEX_Process_History)
// =============================================================================
// REGLA CRÍTICA DE RENDIMIENTO ("ZERO-BLOAT BUCKET VAULT"):
// 1. NUNCA se ejecuta dentro de `upsertGeneralProcessRecord`, ni en cada mensaje de chat, ni en cada edición de celda.
// 2. NUNCA hace `SELECT` de columnas pesadas desde `ClientsSERVEX_General_Procces`.
// 3. Todo archivo o texto > 15 KB (xml_raw, csv_raw, csv_edit_raw, xml_actualizer_raw) se sube al bucket `catalogs-storage`
//    y en la tabla `ClientsSERVEX_Process_History` SOLO se guarda su puntero ligero `[STORAGE_URL]: https://...`.
// 4. Los objetos JSONB (`xml_structure_context`, `audit_report_json`) se compactan a resúmenes (< 10 KB) para que cada fila
//    de la galería pese pocos kilobytes y jamás sature PostgreSQL ni PostgREST.

let _activeProcessHistoryId = null;

export function getActiveProcessHistoryIdSync() {
  if (typeof window !== 'undefined') {
    const urlCatId = _getUrlCatalogScopeId();
    if (urlCatId) {
      const parsedUrl = Number(urlCatId);
      if (!Number.isNaN(parsedUrl) && parsedUrl > 0) {
        _activeProcessHistoryId = parsedUrl;
        return parsedUrl;
      }
    }
  }
  if (_activeProcessHistoryId) return _activeProcessHistoryId;
  if (typeof window === 'undefined') return null;
  try {
    const tenantKey = getActiveTenantKeySync();
    // Prioridad 1: sessionStorage (aislado por pestaña para trabajar en varios catálogos en paralelo)
    const tabRaw = sessionStorage.getItem(`servex_tab_history_id_${tenantKey}`);
    if (tabRaw) {
      const parsedTab = Number(tabRaw);
      if (!Number.isNaN(parsedTab) && parsedTab > 0) {
        _activeProcessHistoryId = parsedTab;
        return parsedTab;
      }
    }
    // Prioridad 2: localStorage (herencia inicial al abrir pestaña nueva sin catalogId en URL)
    const raw = localStorage.getItem(`servex_active_history_id_${tenantKey}`);
    if (raw) {
      const parsed = Number(raw);
      if (!Number.isNaN(parsed) && parsed > 0) {
        _activeProcessHistoryId = parsed;
        try {
          sessionStorage.setItem(`servex_tab_history_id_${tenantKey}`, String(parsed));
        } catch (_) {}
        return parsed;
      }
    }
  } catch (_) {}
  return null;
}

export function setActiveProcessHistoryIdSync(historyId) {
  _activeProcessHistoryId = historyId ? Number(historyId) : null;
  if (typeof window === 'undefined') return;
  try {
    const tenantKey = getActiveTenantKeySync();
    if (_activeProcessHistoryId) {
      sessionStorage.setItem(`servex_tab_history_id_${tenantKey}`, String(_activeProcessHistoryId));
      // Solo actualizar el puntero global de localStorage si no estamos en una pestaña fijada a un catalogId en URL
      if (!_getUrlCatalogScopeId()) {
        localStorage.setItem(`servex_active_history_id_${tenantKey}`, String(_activeProcessHistoryId));
      }
    } else {
      sessionStorage.removeItem(`servex_tab_history_id_${tenantKey}`);
      if (!_getUrlCatalogScopeId()) {
        localStorage.removeItem(`servex_active_history_id_${tenantKey}`);
      }
    }
  } catch (_) {}
}

/**
 * Invalida de forma segura y aislada las cachés en RAM del backend Python para un tenant/catálogo
 * (sin borrar la base de datos: skip_db=1). Evita respuestas obsoletas al alternar entre los 10 catálogos.
 */
export async function invalidateBackendSessionCache(tenantKey) {
  const cleanKey = (tenantKey || '').trim();
  if (!cleanKey) return;
  const backendUrl =
    process.env.NEXT_PUBLIC_API_URL ||
    process.env.NEXT_PUBLIC_BACKEND_URL ||
    'https://servex-ai-back.onrender.com';
  const headers = getAuthHeaders();
  try {
    await Promise.allSettled([
      fetch(`${backendUrl}/api/v1/${encodeURIComponent(cleanKey)}/clear-session?skip_db=1`, {
        method: 'POST',
        headers,
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(2500) : undefined
      }),
      fetch(
        `${backendUrl}/api/v1/cet-ai-engine/clear-session?company_name=${encodeURIComponent(cleanKey)}&skip_db=1`,
        {
          method: 'POST',
          headers,
          signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(2500) : undefined
        }
      )
    ]);
  } catch (_) {}
}

/**
 * Helper interno: garantiza que cualquier string pesado (> 12 KB) se almacene en el bucket `catalogs-storage`
 * y retorne únicamente un puntero `[STORAGE_URL]: ...` de ~120 bytes para no inflar PostgreSQL.
 */
async function offloadHeavyTextToBucket(rawOrUrl, storagePath, mimeType = 'text/plain') {
  if (!rawOrUrl || typeof rawOrUrl !== 'string') return null;
  const trimmed = rawOrUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('[STORAGE_URL]:') || trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed.startsWith('[STORAGE_URL]:') ? trimmed : `[STORAGE_URL]: ${trimmed}`;
  }
  // Si pesa más de 12 KB, subir al bucket catalogs-storage y guardar solo la URL
  if (trimmed.length > 12_000) {
    const publicUrl = await uploadToCatalogsStorage(trimmed, storagePath, mimeType);
    if (publicUrl) {
      return `[STORAGE_URL]: ${publicUrl}`;
    }
    // Si por alguna razón falló la subida al bucket y el texto es gigante (> 50 KB), no guardarlo crudo en la tabla de historial
    if (trimmed.length > 50_000) {
      return null;
    }
  }
  return trimmed;
}

/**
 * Compacta `xml_structure_context` a un resumen ultra-ligero (< 4 KB) con todas las métricas
 * que necesita la galería para renderizar instantáneamente.
 */
function compactXmlStructureForHistory(struct) {
  if (!struct || typeof struct !== 'object') return null;
  const optionsList = Array.isArray(struct.commercial_options_list)
    ? struct.commercial_options_list.slice(0, 40).map((o) => ({
        code: o.code,
        name: o.name,
        price: o.price,
        feature_code: o.feature_code
      }))
    : [];

  return {
    file_name: struct.file_name || null,
    catalog_code: struct.catalog_code || struct.manufacturer_code || null,
    file_size_kb: struct.file_size_kb ?? null,
    total_products: struct.total_products ?? struct.product_count ?? struct.total_skus ?? 0,
    total_features: struct.total_features ?? struct.features_count ?? 0,
    total_options: struct.total_options ?? struct.options_count ?? 0,
    commercial_options_list: optionsList,
    ...(struct.draft_changes_count != null ? { draft_changes_count: struct.draft_changes_count } : {}),
    ...(struct.draft_updated_at ? { draft_updated_at: struct.draft_updated_at } : {}),
    ...(typeof struct.has_uninjected_edits === 'boolean' ? { has_uninjected_edits: struct.has_uninjected_edits } : {})
  };
}

/**
 * Compacta `audit_report_json` para que nunca supere ~8 KB en PostgreSQL.
 * Si el JSON completo de auditoría es masivo, lo respalda en el bucket `catalogs-storage`
 * y conserva en la columna `jsonb` las métricas totales + los primeros 35 cambios para vista rápida.
 */
async function compactAuditReportForHistory(auditData, tenantKey) {
  if (!auditData || typeof auditData !== 'object') return null;

  const detected = Array.isArray(auditData.detected_changes) ? auditData.detected_changes : [];
  const added = Array.isArray(auditData.added_products)
    ? auditData.added_products
    : Array.isArray(auditData.summary?.new_models_list)
    ? auditData.summary.new_models_list
    : [];
  const deleted = Array.isArray(auditData.deleted_products)
    ? auditData.deleted_products
    : Array.isArray(auditData.summary?.deleted_models_list)
    ? auditData.summary.deleted_models_list
    : [];

  let fullReportStorageUrl = auditData.full_audit_storage_url || null;
  if (!fullReportStorageUrl && detected.length > 40) {
    try {
      const jsonStr = JSON.stringify(auditData);
      if (jsonStr.length > 15_000) {
        const stgUrl = await uploadToCatalogsStorage(
          jsonStr,
          `history/${tenantKey}/audit_report_${Date.now()}.json`,
          'application/json'
        );
        if (stgUrl) fullReportStorageUrl = stgUrl;
      }
    } catch (_) {}
  }

  return {
    changes_detected_count:
      auditData.changes_detected_count ??
      auditData.summary_metrics?.cell_changes_detected_count ??
      detected.length,
    new_models_count:
      auditData.new_models_count ??
      auditData.summary?.new_models_detected_count ??
      added.length,
    deleted_models_count:
      auditData.deleted_models_count ??
      auditData.summary?.deleted_models_detected_count ??
      deleted.length,
    total_evaluated:
      auditData.total_evaluated ??
      auditData.summary?.total_common_models_evaluated ??
      0,
    full_audit_storage_url: fullReportStorageUrl,
    detected_changes: detected.slice(0, 40).map((c) => ({
      model_id: c.model_id || c.sku || c.code || '',
      column_name: c.column_name || c.column || 'List Price',
      old_value: c.old_value ?? c.oldValue ?? '',
      new_value: c.new_value ?? c.newValue ?? '',
      percentage_change: c.percentage_change ?? null
    })),
    summary: {
      new_models_detected_count:
        auditData.new_models_count ??
        auditData.summary?.new_models_detected_count ??
        added.length,
      deleted_models_detected_count:
        auditData.deleted_models_count ??
        auditData.summary?.deleted_models_detected_count ??
        deleted.length,
      new_models_list: added.slice(0, 30),
      deleted_models_list: deleted.slice(0, 30)
    }
  };
}

/**
 * Guarda un Checkpoint discreto y ultra-ligero en `ClientsSERVEX_Process_History`.
 * Solo se invoca en los 3 hitos del pipeline (1. Ingesta XML, 2. Auditoría Comparativa, 3. Inyección XML Certificado).
 * NUNCA lee la tabla `ClientsSERVEX_General_Procces` y NUNCA guarda textos pesados fuera del Bucket.
 */
export async function saveProcessHistoryCheckpoint(payload, companyName = 'General_Procces') {
  try {
    if (!payload || typeof payload !== 'object') return null;

    const cleanCompany = await resolveTenantKey(payload?.company_name || companyName);

    let userId = payload.user_id || getActiveUserIdSync();
    if (!userId) {
      try {
        const { data: sData } = await supabase.auth.getSession().catch(() => ({ data: {} }));
        userId = sData?.session?.user?.id || null;
      } catch (_) {}
    }
    if (!userId) return null;

    const isNewProcess = Boolean(payload.isNewProcess || payload._forceNewHistoryRow);
    let targetHistoryId = isNewProcess ? null : getActiveProcessHistoryIdSync();

    // Si es actualización de un proceso en curso pero no tenemos el ID en memoria local, buscar solo el ID de la última fila (< 5ms)
    if (!targetHistoryId && !isNewProcess) {
      const { data: recent } = await supabase
        .from('ClientsSERVEX_Process_History')
        .select('id, current_phase, process_status, phase_label')
        .eq('user_id', userId)
        .order('id', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (recent?.id) {
        targetHistoryId = recent.id;
        setActiveProcessHistoryIdSync(targetHistoryId);
      }
    }

    const ts = Date.now();
    const historyFields = {
      company_name: cleanCompany,
      updated_at: new Date().toISOString()
    };

    if (payload.file_name) historyFields.file_name = payload.file_name;
    if (payload.xml_name) historyFields.xml_name = payload.xml_name;
    if (payload.storage_url) historyFields.storage_url = payload.storage_url;

    // 1. Subir al bucket cualquier archivo XML/CSV si no es ya un puntero [STORAGE_URL]
    if (payload.xml_raw) {
      const xmlPtr = await offloadHeavyTextToBucket(
        payload.xml_raw,
        `history/${cleanCompany}/xml_raw_${ts}.xml`,
        'application/xml'
      );
      if (xmlPtr) {
        historyFields.xml_raw = xmlPtr;
        historyFields.XM_CET_import = xmlPtr;
      }
    }

    if (payload.csv_raw) {
      const csvPtr = await offloadHeavyTextToBucket(
        payload.csv_raw,
        `history/${cleanCompany}/csv_raw_${ts}.csv`,
        'text/csv'
      );
      if (csvPtr) historyFields.csv_raw = csvPtr;
    }

    if (payload.csv_edit_raw || payload.csv_new_raw) {
      const editPtr = await offloadHeavyTextToBucket(
        payload.csv_edit_raw || payload.csv_new_raw,
        `history/${cleanCompany}/csv_edit_${ts}.csv`,
        'text/csv'
      );
      if (editPtr) {
        historyFields.csv_edit_raw = editPtr;
        historyFields.csv_new_raw = editPtr;
        historyFields.CSV_final = editPtr;
      }
    }

    if (payload.xml_actualizer_raw) {
      const certPtr = await offloadHeavyTextToBucket(
        payload.xml_actualizer_raw,
        `history/${cleanCompany}/xml_certified_${ts}.xml`,
        'application/xml'
      );
      if (certPtr) historyFields.xml_actualizer_raw = certPtr;
    }

    // 2. Compactar JSONBs para que la fila en Postgres sea ultra-ligera (< 15 KB)
    if (payload.xml_structure_context) {
      historyFields.xml_structure_context = compactXmlStructureForHistory(payload.xml_structure_context);
    }

    if (payload.audit_report_json) {
      historyFields.audit_report_json = await compactAuditReportForHistory(
        payload.audit_report_json,
        cleanCompany
      );
    }

    if (payload.audit_summary_markdown1) {
      historyFields.audit_summary_markdown1 = String(payload.audit_summary_markdown1).slice(0, 12_000);
    }

    // 3. Asignar Fase y Estado del Checkpoint
    if (payload.xml_actualizer_raw || payload.current_phase === 4) {
      historyFields.current_phase = 4;
      historyFields.process_status = 'completed';
      historyFields.phase_label = 'Fase 4: Terminado · XML Certificado';
      if (targetHistoryId && !historyFields.xml_structure_context) {
        const { data: existingMeta } = await supabase
          .from('ClientsSERVEX_Process_History')
          .select('xml_structure_context')
          .eq('id', targetHistoryId)
          .eq('user_id', userId)
          .maybeSingle();
        if (existingMeta?.xml_structure_context && typeof existingMeta.xml_structure_context === 'object') {
          historyFields.xml_structure_context = {
            ...existingMeta.xml_structure_context,
            has_uninjected_edits: false,
            draft_changes_count: 0
          };
        }
      } else if (historyFields.xml_structure_context) {
        historyFields.xml_structure_context = {
          ...historyFields.xml_structure_context,
          has_uninjected_edits: false,
          draft_changes_count: 0
        };
      }
    } else if (payload.audit_report_json || payload.current_phase === 3) {
      historyFields.current_phase = 3;
      historyFields.process_status = 'phase_3_audited';
      historyFields.phase_label = 'Fase 3: Auditoría Comparativa IA';
    } else if (payload.current_phase === 2 || payload.csv_edit_raw || payload.csv_new_raw) {
      if (!isNewProcess) {
        historyFields.current_phase = 2;
        historyFields.process_status = 'phase_2_edited';
        historyFields.phase_label = 'Fase 2: Matriz de Precios Editada';
      }
    }

    if (isNewProcess && !historyFields.current_phase) {
      historyFields.current_phase = 1;
      historyFields.process_status = 'phase_1_ingested';
      historyFields.phase_label = 'Fase 1: Catálogo XML Ingerido';
    }

    if (targetHistoryId) {
      const { data, error } = await supabase
        .from('ClientsSERVEX_Process_History')
        .update(historyFields)
        .eq('id', targetHistoryId)
        .eq('user_id', userId)
        .select('id')
        .maybeSingle();

      if (!error && data?.id) {
        setActiveProcessHistoryIdSync(data.id);
        return data;
      }
    }

    // Insertar nueva fila ultra-ligera
    const { data: inserted, error: insertErr } = await supabase
      .from('ClientsSERVEX_Process_History')
      .insert([{ ...historyFields, user_id: userId }])
      .select('id')
      .maybeSingle();

    if (!insertErr && inserted?.id) {
      setActiveProcessHistoryIdSync(inserted.id);
      return inserted;
    }

    return null;
  } catch (err) {
    console.warn('[-] Advertencia en saveProcessHistoryCheckpoint:', err);
    return null;
  }
}

// Alias de compatibilidad
export const syncProcessHistoryRecord = saveProcessHistoryCheckpoint;

/**
 * Sincroniza de forma ultra-ligera el borrador de matriz (`csv_edit_raw`) del catálogo activo
 * hacia su fila aislada en `ClientsSERVEX_Process_History` y su propia carpeta en Storage
 * (`history/{tenant}/proc_{historyId}/csv_edit_live.csv`).
 *
 * - Nunca toca `xml_raw` ni `xml_actualizer_raw`.
 * - Sobreescribe un único archivo en el bucket para evitar acumulación de basura.
 * - Agrega `?v={timestamp}` al puntero para evitar lecturas cacheadas viejas del CDN.
 */
export async function syncCatalogDraftToHistory(csvContentOrPtr, options = {}) {
  try {
    if (!csvContentOrPtr || typeof csvContentOrPtr !== 'string' || !csvContentOrPtr.trim()) {
      return null;
    }

    const cleanCompany = await resolveTenantKey(options.companyName || 'General_Procces');
    let userId = options.userId || getActiveUserIdSync();
    if (!userId) {
      try {
        const { data: sData } = await supabase.auth.getSession().catch(() => ({ data: {} }));
        userId = sData?.session?.user?.id || null;
      } catch (_) {}
    }
    if (!userId) return null;

    let targetHistoryId = options.historyId || getActiveProcessHistoryIdSync();
    let existingRow = null;

    if (targetHistoryId) {
      const { data } = await supabase
        .from('ClientsSERVEX_Process_History')
        .select('id, current_phase, process_status, phase_label, xml_structure_context')
        .eq('id', targetHistoryId)
        .eq('user_id', userId)
        .maybeSingle();
      existingRow = data || null;
      if (!existingRow) targetHistoryId = null;
    }

    if (!targetHistoryId) {
      const { data: recent } = await supabase
        .from('ClientsSERVEX_Process_History')
        .select('id, current_phase, process_status, phase_label, xml_structure_context')
        .eq('user_id', userId)
        .order('id', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (recent?.id) {
        targetHistoryId = recent.id;
        existingRow = recent;
        setActiveProcessHistoryIdSync(targetHistoryId);
      }
    }

    if (!targetHistoryId) return null;

    const trimmed = csvContentOrPtr.trim();
    const isAlreadyPtr =
      trimmed.startsWith('[STORAGE_URL]:') ||
      trimmed.startsWith('http://') ||
      trimmed.startsWith('https://');

    let persistedRef = trimmed;
    const isolatedPath = `history/${cleanCompany}/proc_${targetHistoryId}/csv_edit_live.csv`;

    if (isAlreadyPtr) {
      // Si el puntero apunta al archivo compartido antiguo, copiarlo/aislarlo solo si ya está aislado dejarlo
      persistedRef = trimmed.startsWith('[STORAGE_URL]:') ? trimmed : `[STORAGE_URL]: ${trimmed}`;
    } else if (trimmed.length > 12_000) {
      const publicUrl = await uploadToCatalogsStorage(trimmed, isolatedPath, 'text/csv');
      if (publicUrl) {
        persistedRef = `[STORAGE_URL]: ${publicUrl}?v=${Date.now()}`;
      } else if (trimmed.length > 50_000) {
        return null;
      }
    }

    const nowIso = new Date().toISOString();
    const prevStruct =
      existingRow?.xml_structure_context && typeof existingRow.xml_structure_context === 'object'
        ? existingRow.xml_structure_context
        : {};
    const draftCount =
      typeof options.draftChangesCount === 'number'
        ? options.draftChangesCount
        : prevStruct.draft_changes_count ?? 0;

    const updateFields = {
      csv_edit_raw: persistedRef,
      updated_at: nowIso,
      xml_structure_context: {
        ...prevStruct,
        draft_changes_count: draftCount,
        draft_updated_at: nowIso,
        has_uninjected_edits: draftCount > 0
      }
    };

    const currentPhase = Number(existingRow?.current_phase || 1);
    if (currentPhase < 2 && draftCount > 0) {
      updateFields.current_phase = 2;
      updateFields.process_status = 'phase_2_edited';
      updateFields.phase_label = 'Fase 2: Matriz de Precios Editada';
    }

    const { error } = await supabase
      .from('ClientsSERVEX_Process_History')
      .update(updateFields)
      .eq('id', targetHistoryId)
      .eq('user_id', userId);

    if (error) {
      console.warn('[-] Advertencia en syncCatalogDraftToHistory:', error);
      return null;
    }

    if (typeof window !== 'undefined' && !options.silentEvent) {
      try {
        window.dispatchEvent(
          new CustomEvent('processHistoryUpdated', {
            detail: { historyId: targetHistoryId, draftChangesCount: draftCount }
          })
        );
      } catch (_) {}
    }

    return { historyId: targetHistoryId, csvEditRef: persistedRef };
  } catch (err) {
    console.warn('[-] Advertencia en syncCatalogDraftToHistory:', err);
    return null;
  }
}

/**
 * Respaldo preventivo: antes de cambiar a otro catálogo desde la Biblioteca,
 * garantiza que cualquier borrador guardado en `ClientsSERVEX_General_Procces.csv_edit_raw`
 * quede sincronizado en la fila histórica del catálogo que estaba activo.
 */
export async function flushCurrentWorkspaceDraftToHistory(excludeHistoryId = null) {
  try {
    const activeHistoryId = getActiveProcessHistoryIdSync();
    if (!activeHistoryId) return null;
    if (excludeHistoryId && Number(activeHistoryId) === Number(excludeHistoryId)) return null;

    const tenantKey = await getActiveTenantKey();
    const { data: liveRow } = await supabase
      .from('ClientsSERVEX_General_Procces')
      .select('csv_edit_raw')
      .eq('company_name', tenantKey)
      .order('id', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!liveRow?.csv_edit_raw || !String(liveRow.csv_edit_raw).trim()) {
      return null;
    }

    const rawRef = String(liveRow.csv_edit_raw).trim();
    // Si estaba apuntando al archivo compartido heredado `csv_edit_live.csv` fuera de `proc_{id}`, resolverlo y aislarlo
    const isSharedLegacyUrl =
      rawRef.includes('csv_matrices/') && !rawRef.includes(`proc_${activeHistoryId}/`);

    const contentToSync = isSharedLegacyUrl ? await resolveStorageContent(rawRef) : rawRef;
    if (!contentToSync) return null;

    return await syncCatalogDraftToHistory(contentToSync, {
      historyId: activeHistoryId,
      companyName: tenantKey,
      silentEvent: true
    });
  } catch (err) {
    console.warn('[-] Advertencia en flushCurrentWorkspaceDraftToHistory:', err);
    return null;
  }
}

/**
 * Limpia cachés locales de archivos de catálogo (sin tocar sesiones de chat en Supabase).
 */
function clearLocalCatalogWorkspaceCaches(tenantKey) {
  if (typeof window === 'undefined') return;
  vaultDelete(`csv_edit_raw_${tenantKey}`).catch(() => {});
  try {
    delete window.__LATEST_CERTIFIED_XML__;
    sessionStorage.removeItem('csv_raw');
    sessionStorage.removeItem('csv_new_raw');
    sessionStorage.removeItem('csv_edit_raw');
    sessionStorage.removeItem('xml_actualizer_raw');
    sessionStorage.removeItem('pending_comparison_changes');
    localStorage.removeItem(`csv_edit_raw_${tenantKey}`);
    localStorage.removeItem('csv_edit_raw_General_Procces');
  } catch (_) {}
}

/**
 * Monta (checkout) un proceso histórico específico de `ClientsSERVEX_Process_History`
 * sobre la mesa de trabajo activa (`ClientsSERVEX_General_Procces`), preservando
 * cualquier borrador pendiente del catálogo anterior e invalidando la RAM del backend.
 *
 * Nunca sobreescribe ni depende de `general_procces_chat`: los chats viven en
 * `ClientsSERVEX_Chat_Sessions` + `ClientsSERVEX_Chat_Messages`.
 */
export async function restoreProcessHistoryToWorkspace(historyId, options = {}) {
  try {
    const parsedId = Number(historyId);
    if (!Number.isFinite(parsedId) || parsedId <= 0) return null;

    const {
      targetView = 'chat',
      skipChatHydration = true,
      preloadedRow = null
    } = options;

    const tenantKey = await getActiveTenantKey();
    const currentActiveId = getActiveProcessHistoryIdSync();

    // 1. Respaldo preventivo del borrador del catálogo anterior (si es distinto)
    if (currentActiveId && Number(currentActiveId) !== parsedId) {
      await flushCurrentWorkspaceDraftToHistory(parsedId);
    }

    // 2. Obtener punteros ligeros del proceso objetivo en ClientsSERVEX_Process_History
    let rec = preloadedRow ? { ...preloadedRow } : null;
    if (!rec || !rec.isLiveFallback) {
      let userId = getActiveUserIdSync();
      if (!userId) {
        try {
          const { data: sData } = await supabase.auth.getSession().catch(() => ({ data: {} }));
          userId = sData?.session?.user?.id || null;
        } catch (_) {}
      }

      let q = supabase
        .from('ClientsSERVEX_Process_History')
        .select(
          'id, file_name, xml_name, xml_raw, XM_CET_import, csv_raw, csv_new_raw, csv_edit_raw, CSV_final, xml_actualizer_raw, xml_structure_context, audit_report_json, audit_summary_markdown1, seguimiento_client'
        )
        .eq('id', parsedId);
      if (userId) {
        q = q.eq('user_id', userId);
      }

      const { data: fullRow, error: fetchErr } = await q.maybeSingle();
      if (fetchErr || !fullRow) {
        if (!rec) return null;
      } else {
        rec = rec ? { ...rec, ...fullRow } : fullRow;
      }
    }

    setActiveProcessHistoryIdSync(parsedId);

    // 3. Montar explícitamente todas las columnas del catálogo activo en ClientsSERVEX_General_Procces
    await upsertGeneralProcessRecord(
      {
        company_name: tenantKey,
        file_name: rec.file_name || null,
        xml_name: rec.xml_name || null,
        xml_raw: rec.xml_raw || null,
        XM_CET_import: rec.XM_CET_import || rec.xml_raw || null,
        csv_raw: rec.csv_raw || null,
        csv_new_raw: rec.csv_new_raw || null,
        csv_edit_raw: rec.csv_edit_raw || rec.csv_new_raw || rec.csv_raw || null,
        CSV_final: rec.CSV_final || null,
        xml_actualizer_raw: rec.xml_actualizer_raw || null,
        xml_structure_context: rec.xml_structure_context || null,
        audit_report_json: rec.audit_report_json || null,
        audit_summary_markdown1: rec.audit_summary_markdown1 || null,
        seguimiento_client: rec.seguimiento_client || null
      },
      tenantKey
    );

    // 4. Invalidar caché en RAM del backend (sin borrar BD) y limpiar cachés locales del catálogo anterior
    await invalidateBackendSessionCache(tenantKey);
    clearLocalCatalogWorkspaceCaches(tenantKey);

    const resolvedName = rec.file_name || (rec.xml_name ? `${rec.xml_name}.xml` : '');
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('activeCatalogChanged', {
          detail: {
            historyId: parsedId,
            fileName: resolvedName,
            targetView,
            skipChatHydration
          }
        })
      );
    }

    return { historyId: parsedId, fileName: resolvedName, record: rec };
  } catch (err) {
    console.warn('[-] Advertencia en restoreProcessHistoryToWorkspace:', err);
    return null;
  }
}

/**
 * Limpia la mesa de trabajo activa (`ClientsSERVEX_General_Procces`) para iniciar un
 * "Nuevo chat" o abrir una conversación sin proceso asociado, respaldando primero
 * cualquier borrador activo en `ClientsSERVEX_Process_History` sin borrar historial ni chats.
 */
export async function resetActiveWorkspaceForNewChat(options = {}) {
  try {
    const { skipChatHydration = true } = options;
    const tenantKey = await getActiveTenantKey();

    // 1. Preservar en ClientsSERVEX_Process_History cualquier edición viva antes de limpiar la mesa
    await flushCurrentWorkspaceDraftToHistory();

    // 2. Desvincular puntero activo (el próximo XML creará un nuevo proceso independiente)
    setActiveProcessHistoryIdSync(null);

    // 3. Dejar la mesa de trabajo activa en estado limpio sin borrar registros históricos
    await upsertGeneralProcessRecord(
      {
        company_name: tenantKey,
        file_name: null,
        xml_name: null,
        xml_raw: null,
        XM_CET_import: null,
        csv_raw: null,
        csv_new_raw: null,
        csv_edit_raw: null,
        CSV_final: null,
        xml_actualizer_raw: null,
        xml_structure_context: null,
        audit_report_json: null,
        audit_summary_markdown1: null,
        seguimiento_client: null
      },
      tenantKey
    );

    // 4. Invalidar caché en RAM del backend y limpiar cachés locales de archivos
    await invalidateBackendSessionCache(tenantKey);
    clearLocalCatalogWorkspaceCaches(tenantKey);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('activeCatalogChanged', {
          detail: {
            historyId: null,
            fileName: '',
            isNewEmptyWorkspace: true,
            skipChatHydration
          }
        })
      );
    }

    return true;
  } catch (err) {
    console.warn('[-] Advertencia en resetActiveWorkspaceForNewChat:', err);
    return false;
  }
}

