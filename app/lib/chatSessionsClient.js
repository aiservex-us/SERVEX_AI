// app/lib/chatSessionsClient.js
/**
 * Cliente de persistencia real para conversaciones completas estilo Gemini en Supabase:
 * - public."ClientsSERVEX_Chat_Sessions" (cabeceras livianas para el menú lateral)
 * - public."ClientsSERVEX_Chat_Messages" (texto conversado + tarjetas/componentes impresos en rendered_payload)
 *
 * Diseñado para 10+ usuarios simultáneos × 10+ catálogos con:
 * - RLS estricto (`auth.uid() = user_id`) validando siempre sesión JWT activa y refrescada
 * - Aislamiento por pestaña (`sessionStorage`) para múltiples chats/catálogos en paralelo
 * - Inserciones/actualizaciones incrementales con generación por sesión (cero duplicados)
 * - Auto-recuperación si un session_id en caché local quedó obsoleto o fue eliminado
 * - Offloading automático a `catalogs-storage` si una tarjeta/reporte supera 150 KB
 */

import {
  supabase,
  supabaseGoogle,
  getActiveTenantKeySync,
  getActiveTenantKey,
  getActiveProcessHistoryIdSync,
  uploadToCatalogsStorage,
  resolveStorageContent
} from './supabaseClient';

const MAX_INLINE_PAYLOAD_BYTES = 150_000;

// Cachés en memoria por pestaña para sincronización incremental sin duplicar filas
const _syncedMapBySession = new Map(); // sessionId -> Map(clientMsgKey -> { dbId, hash })
const _pendingSyncTasks = new Map();   // genKey -> { timerId, messages, catalogName, generation, explicitSessionId }
const _inFlightSyncs = new Map();      // genKey -> Promise
const _creatingSessionByGen = new Map(); // generation -> Promise<sessionId|null>
const _sessionIdByGeneration = new Map(); // generation -> sessionId (persiste incluso si _chatGeneration avanza)

let _chatGeneration = 1;
let _didWarnUnauthenticated = false;
let _rlsCreateBlockedUntil = 0;

/**
 * Resuelve el cliente Supabase autenticado y el `user_id` REAL con JWT válido
 * (refrescando el token automáticamente si venció) para que RLS `auth.uid() = user_id`
 * nunca rechace escrituras por token caducado en localStorage.
 */
async function resolveAuthContext() {
  const candidates = [
    { client: supabase, source: 'worker' },
    { client: supabaseGoogle, source: 'customer' }
  ];

  for (const cand of candidates) {
    try {
      const { data, error } = await cand.client.auth.getSession();
      if (error || !data?.session?.user?.id) continue;

      let session = data.session;
      const nowSec = Math.floor(Date.now() / 1000);
      if (session.expires_at && session.expires_at - nowSec < 60) {
        try {
          const { data: refreshed } = await cand.client.auth.refreshSession();
          if (refreshed?.session?.user?.id) {
            session = refreshed.session;
          }
        } catch (_) {}
      }

      // Nunca usar un JWT ya caducado si refreshSession() no pudo renovarlo
      if (session?.expires_at && session.expires_at <= Math.floor(Date.now() / 1000)) {
        continue;
      }

      if (session?.access_token && session?.user?.id) {
        _didWarnUnauthenticated = false;
        return {
          client: cand.client,
          uid: session.user.id,
          source: cand.source
        };
      }
    } catch (_) {}
  }

  if (!_didWarnUnauthenticated && typeof window !== 'undefined') {
    _didWarnUnauthenticated = true;
    console.warn(
      '[SERVEX Chat DB] No hay sesión autenticada activa en Supabase (auth.uid() = null). ' +
      'Por seguridad RLS (auth.uid() = user_id), inicia sesión en /login para guardar tus chats en ClientsSERVEX_Chat_Sessions.'
    );
  }

  return { client: supabase, uid: null, source: 'none' };
}

function safeJsonClone(obj) {
  const seen = new WeakSet();
  try {
    return JSON.parse(
      JSON.stringify(obj, (_key, value) => {
        if (typeof value === 'bigint') return Number(value);
        if (typeof value === 'number' && !Number.isFinite(value)) return null;
        if (typeof value === 'function' || typeof value === 'symbol') return undefined;
        if (value && typeof value === 'object') {
          if (seen.has(value)) return undefined;
          seen.add(value);
        }
        return value;
      })
    );
  } catch (_) {
    return {};
  }
}

const NEW_CHAT_SENTINEL = '__NEW_CHAT__';

export function isExplicitNewChatIntentSync() {
  if (typeof window === 'undefined') return false;
  try {
    const tKey = getActiveTenantKeySync();
    return sessionStorage.getItem(`servex_active_chat_session_${tKey}`) === NEW_CHAT_SENTINEL;
  } catch (_) {
    return false;
  }
}

export function getActiveChatSessionIdSync() {
  if (typeof window === 'undefined') return null;
  try {
    const tKey = getActiveTenantKeySync();
    const tabVal = sessionStorage.getItem(`servex_active_chat_session_${tKey}`);
    if (tabVal === NEW_CHAT_SENTINEL) return null;
    if (tabVal) return tabVal;

    // Respaldo al abrir nueva pestaña: restaurar última sesión activa del mismo tenant/usuario
    const persisted = localStorage.getItem(`servex_last_chat_session_${tKey}`);
    if (persisted && persisted !== NEW_CHAT_SENTINEL) {
      sessionStorage.setItem(`servex_active_chat_session_${tKey}`, persisted);
      return persisted;
    }
    return null;
  } catch (_) {
    return null;
  }
}

export function setActiveChatSessionIdSync(sessionId, { bumpGeneration = false, explicitNewChat = false } = {}) {
  if (bumpGeneration) {
    _chatGeneration += 1;
  }
  if (sessionId) {
    _sessionIdByGeneration.set(_chatGeneration, String(sessionId));
  }
  if (typeof window === 'undefined') return;
  try {
    const tKey = getActiveTenantKeySync();
    if (sessionId) {
      const cleanId = String(sessionId);
      sessionStorage.setItem(`servex_active_chat_session_${tKey}`, cleanId);
      localStorage.setItem(`servex_last_chat_session_${tKey}`, cleanId);
    } else if (explicitNewChat) {
      sessionStorage.setItem(`servex_active_chat_session_${tKey}`, NEW_CHAT_SENTINEL);
    } else {
      sessionStorage.removeItem(`servex_active_chat_session_${tKey}`);
      localStorage.removeItem(`servex_last_chat_session_${tKey}`);
    }
  } catch (_) {}
}

function classifyTimeGroup(isoDate) {
  if (!isoDate) return { group: 'Hoy', updatedLabel: 'Ahora' };
  const ts = new Date(isoDate).getTime();
  if (Number.isNaN(ts)) return { group: 'Hoy', updatedLabel: 'Reciente' };
  const diffMs = Date.now() - ts;
  const diffMin = Math.max(0, Math.floor(diffMs / 60000));
  const diffHours = Math.floor(diffMin / 60);
  const diffDays = Math.floor(diffHours / 24);

  let updatedLabel = 'Ahora';
  if (diffMin >= 1 && diffMin < 60) updatedLabel = `Hace ${diffMin} min`;
  else if (diffHours >= 1 && diffHours < 24) updatedLabel = `Hace ${diffHours} h`;
  else if (diffDays === 1) updatedLabel = 'Ayer';
  else if (diffDays < 7) updatedLabel = `Hace ${diffDays} días`;
  else updatedLabel = new Date(ts).toLocaleDateString([], { month: 'short', day: '2-digit' });

  const now = new Date();
  const dt = new Date(ts);
  const isSameDay =
    now.getFullYear() === dt.getFullYear() &&
    now.getMonth() === dt.getMonth() &&
    now.getDate() === dt.getDate();

  if (isSameDay) return { group: 'Hoy', updatedLabel };
  if (diffDays <= 7) return { group: 'Últimos 7 días', updatedLabel };
  return { group: 'Anteriores', updatedLabel };
}

function normalizeSessionRow(row) {
  const { group, updatedLabel } = classifyTimeGroup(row.updated_at || row.created_at);
  return {
    id: row.id,
    title: row.title || 'Nueva conversación con Alysa',
    catalogName: row.catalog_name || null,
    historyId: row.history_id ?? null,
    companyName: row.company_name || null,
    pinned: Boolean(row.pinned),
    archived: Boolean(row.archived),
    messageCount: Number(row.message_count || 0),
    lastMessagePreview: row.last_message_preview || '',
    group,
    updatedLabel,
    createdAt: row.created_at,
    updatedAt: row.updated_at || row.created_at
  };
}

function inferMessageType(msg) {
  if (msg.isXmlUpload) return 'xml_upload';
  if (msg.isCsvUpload) return 'csv_upload';
  if (msg.isProcessingConsole) return 'processing_console';
  if (msg.comparisonReport) return 'comparison_report';
  if (msg.staged_result) return 'staging_board';
  if (msg.inspection_report) return 'inspection_card';
  if (msg.catalog_data) return 'catalog_summary';
  if (msg.isXmlSuccess || msg.xmlDownloadAvailable || msg.showDownloadCard) return 'xml_success';
  if (msg.toolId) return 'tool_panel';
  return 'text';
}

function extractRenderedPayload(msg, clientMsgKey) {
  const payload = {
    _client_msg_id: clientMsgKey,
    time: msg.time || null,
    timestamp: msg.timestamp || null
  };

  const uiKeys = [
    'isXmlUpload',
    'isCsvUpload',
    'fileName',
    'fileSizeKb',
    'uploadStatus',
    'isProcessingConsole',
    'processFileName',
    'processCompleted',
    'processSummary',
    'toolId',
    'staged_result',
    'inspection_report',
    'catalog_data',
    'uploadSummary',
    'comparisonReport',
    'isXmlInjected',
    'isXmlSuccess',
    'xmlDownloadAvailable',
    'can_commit',
    'needs_upload',
    'committed',
    'showDownloadCard'
  ];

  for (const k of uiKeys) {
    if (msg[k] !== undefined && msg[k] !== null) {
      payload[k] = msg[k];
    }
  }
  return safeJsonClone(payload);
}

function fastStringHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${str.length}_${h >>> 0}`;
}

function notifySidebarSessionsUpdated(detail = {}) {
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent('chatSessionsUpdated', { detail }));
    } catch (_) {}
  }
}

/**
 * Lista las conversaciones del usuario autenticado (metadatos livianos para MenuLateral).
 */
export async function listChatSessions({ limit = 60, offset = 0 } = {}) {
  const { client, uid } = await resolveAuthContext();
  if (!uid) return { sessions: [], authenticated: false, error: null };

  const { data, error } = await client
    .from('ClientsSERVEX_Chat_Sessions')
    .select(
      'id, company_name, history_id, catalog_name, title, pinned, archived, message_count, last_message_preview, created_at, updated_at'
    )
    .eq('user_id', uid)
    .eq('archived', false)
    .order('pinned', { ascending: false })
    .order('updated_at', { ascending: false })
    .range(offset, offset + limit - 1);

  if (error) {
    console.error('[SERVEX Chat DB] Error listando ClientsSERVEX_Chat_Sessions:', error.code, error.message, error.details);
    return { sessions: [], authenticated: true, error };
  }

  return {
    sessions: (data || []).map(normalizeSessionRow),
    authenticated: true,
    error: null
  };
}

/**
 * Obtiene la conversación más reciente (no archivada) del usuario autenticado.
 */
export async function getLatestChatSession() {
  const { client, uid } = await resolveAuthContext();
  if (!uid) return null;

  const { data, error } = await client
    .from('ClientsSERVEX_Chat_Sessions')
    .select(
      'id, company_name, history_id, catalog_name, title, pinned, archived, message_count, last_message_preview, created_at, updated_at'
    )
    .eq('user_id', uid)
    .eq('archived', false)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error || !data) return null;
  return normalizeSessionRow(data);
}

/**
 * Busca la conversación más reciente vinculada a un proceso específico de `ClientsSERVEX_Process_History`.
 */
export async function findChatSessionByHistoryId(historyId) {
  const parsedId = Number(historyId);
  if (!Number.isFinite(parsedId) || parsedId <= 0) return null;

  const { client, uid } = await resolveAuthContext();
  if (!uid) return null;

  const { data, error } = await client
    .from('ClientsSERVEX_Chat_Sessions')
    .select(
      'id, company_name, history_id, catalog_name, title, pinned, archived, message_count, last_message_preview, created_at, updated_at'
    )
    .eq('user_id', uid)
    .eq('history_id', Math.floor(parsedId))
    .eq('archived', false)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error || !data) return null;
  return normalizeSessionRow(data);
}

/**
 * Obtiene los metadatos de una sesión puntual por su UUID (incluyendo `history_id` y `catalog_name`).
 */
export async function getChatSessionById(sessionId) {
  if (!sessionId) return null;
  const { client, uid } = await resolveAuthContext();
  if (!uid) return null;

  const { data, error } = await client
    .from('ClientsSERVEX_Chat_Sessions')
    .select(
      'id, company_name, history_id, catalog_name, title, pinned, archived, message_count, last_message_preview, created_at, updated_at'
    )
    .eq('id', sessionId)
    .eq('user_id', uid)
    .maybeSingle();

  if (error || !data) return null;
  return normalizeSessionRow(data);
}

/**
 * Vincula (o actualiza) el `history_id` y `catalog_name` en `ClientsSERVEX_Chat_Sessions`
 * cuando el usuario sube un XML o crea un proceso dentro de una conversación ya abierta.
 */
export async function linkChatSessionToProcess(sessionId = null, { historyId = null, catalogName = null } = {}) {
  const { client, uid } = await resolveAuthContext();
  if (!uid) return false;

  let targetSessionId = sessionId || getActiveChatSessionIdSync();
  if (!targetSessionId) {
    const inFlightCreate = _creatingSessionByGen.get(_chatGeneration);
    if (inFlightCreate) {
      try {
        targetSessionId = await inFlightCreate;
      } catch (_) {}
    }
  }
  if (!targetSessionId) return false;

  const parsedHistoryId =
    historyId != null && Number.isFinite(Number(historyId)) && Number(historyId) > 0
      ? Math.floor(Number(historyId))
      : null;
  const cleanCatalog =
    catalogName && catalogName !== 'General Process' && catalogName !== 'General Process.xml'
      ? String(catalogName).slice(0, 200)
      : null;

  const updateFields = {};
  if (parsedHistoryId) updateFields.history_id = parsedHistoryId;
  if (cleanCatalog) updateFields.catalog_name = cleanCatalog;
  if (Object.keys(updateFields).length === 0) return false;

  const { error } = await client
    .from('ClientsSERVEX_Chat_Sessions')
    .update(updateFields)
    .eq('id', targetSessionId)
    .eq('user_id', uid);

  if (error) {
    console.error('[SERVEX Chat DB] Error vinculando proceso a ClientsSERVEX_Chat_Sessions:', error.code, error.message);
    return false;
  }

  notifySidebarSessionsUpdated({
    action: 'linked',
    sessionId: targetSessionId,
    historyId: parsedHistoryId,
    catalogName: cleanCatalog
  });
  return true;
}

/**
 * Crea una nueva sesión de chat aislada para el usuario autenticado.
 */
export async function createChatSession({
  title = 'Nueva conversación con Alysa',
  catalogName = null,
  historyId = null,
  companyName = null,
  setAsActive = true
} = {}) {
  if (Date.now() < _rlsCreateBlockedUntil) {
    return null;
  }

  const { client, uid } = await resolveAuthContext();
  if (!uid) return null;

  const resolvedCompany = companyName || (await getActiveTenantKey()) || `General_Procces_${uid}`;
  const rawHistoryId = historyId ?? getActiveProcessHistoryIdSync();
  const parsedHistoryId =
    rawHistoryId != null && Number.isFinite(Number(rawHistoryId)) && Number(rawHistoryId) > 0
      ? Math.floor(Number(rawHistoryId))
      : null;

  const cleanCatalog =
    catalogName && catalogName !== 'General Process' && catalogName !== 'General Process.xml'
      ? String(catalogName).slice(0, 200)
      : null;

  const selectCols =
    'id, company_name, history_id, catalog_name, title, pinned, archived, message_count, last_message_preview, created_at, updated_at';

  const insertForUid = (targetUid) =>
    client
      .from('ClientsSERVEX_Chat_Sessions')
      .insert([
        {
          user_id: targetUid,
          company_name: String(resolvedCompany),
          history_id: parsedHistoryId,
          catalog_name: cleanCatalog,
          title: String(title || 'Nueva conversación con Alysa').slice(0, 120)
        }
      ])
      .select(selectCols)
      .single();

  let { data, error } = await insertForUid(uid);

  // Si falla por RLS (42501), forzar refresco de JWT y reintentar 1 vez antes de reportar
  if (error?.code === '42501') {
    try {
      const { data: refreshed } = await client.auth.refreshSession();
      const freshUid = refreshed?.session?.user?.id;
      if (freshUid && refreshed?.session?.access_token) {
        const retryRes = await insertForUid(freshUid);
        data = retryRes.data;
        error = retryRes.error;
      }
    } catch (_) {}
  }

  if (error || !data) {
    if (error?.code === '42501') {
      // Evitar ráfagas de 403 mientras se aplica la política RLS en Supabase (sql/fix_chat_sessions_rls.sql)
      _rlsCreateBlockedUntil = Date.now() + 30_000;
    }
    console.error(
      '[SERVEX Chat DB] Error creando sesión en ClientsSERVEX_Chat_Sessions:',
      error?.code,
      error?.message,
      error?.details
    );
    return null;
  }

  _rlsCreateBlockedUntil = 0;
  if (setAsActive) {
    setActiveChatSessionIdSync(data.id);
  }
  _syncedMapBySession.set(data.id, new Map());
  const normalized = normalizeSessionRow(data);
  notifySidebarSessionsUpdated({
    action: 'created',
    sessionId: setAsActive ? data.id : null,
    createdSessionId: data.id,
    session: normalized
  });
  return normalized;
}

/**
 * Carga TODOS los mensajes y componentes impresos de una sesión específica.
 */
export async function loadChatSessionMessages(sessionId) {
  if (!sessionId) return [];
  const { client, uid } = await resolveAuthContext();
  if (!uid) return [];

  // Verificar que la sesión exista y pertenezca al usuario actual
  const { data: sessionRow, error: sessErr } = await client
    .from('ClientsSERVEX_Chat_Sessions')
    .select('id')
    .eq('id', sessionId)
    .eq('user_id', uid)
    .maybeSingle();

  if (sessErr) {
    console.error('[SERVEX Chat DB] Error verificando sesión:', sessErr.code, sessErr.message);
    return [];
  }
  if (!sessionRow?.id) {
    // La sesión guardada en sessionStorage ya no existe -> limpiar puntero obsoleto
    if (getActiveChatSessionIdSync() === sessionId) {
      setActiveChatSessionIdSync(null);
    }
    return [];
  }

  const { data, error } = await client
    .from('ClientsSERVEX_Chat_Messages')
    .select('id, seq, sender, role, message_type, content, rendered_payload, storage_pointer, catalog_name, created_at')
    .eq('session_id', sessionId)
    .eq('user_id', uid)
    .order('seq', { ascending: true });

  if (error || !Array.isArray(data)) {
    console.error('[SERVEX Chat DB] Error cargando mensajes de ClientsSERVEX_Chat_Messages:', error?.code, error?.message);
    return [];
  }

  const syncedMap = new Map();
  const hydratedMessages = await Promise.all(
    data.map(async (row) => {
      let payload = row.rendered_payload && typeof row.rendered_payload === 'object' ? { ...row.rendered_payload } : {};

      // Si algún reporte pesado se respaldó en Storage, hidratarlo transparentemente
      if (row.storage_pointer) {
        try {
          const rawJson = await resolveStorageContent(row.storage_pointer);
          if (rawJson) {
            const fullPayload = JSON.parse(rawJson);
            if (fullPayload && typeof fullPayload === 'object') {
              payload = { ...payload, ...fullPayload };
            }
          }
        } catch (_) {}
      }

      const clientKey = payload._client_msg_id || `db-${row.id}`;
      const timeStr =
        payload.time ||
        (row.created_at
          ? new Date(row.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          : '');

      const restoredMsg = {
        ...payload,
        id: clientKey,
        _dbId: row.id,
        from: row.sender || (row.role === 'user' ? 'user' : 'bot'),
        role: row.role || (row.sender === 'user' ? 'user' : 'assistant'),
        text: row.content || '',
        content: row.content || '',
        time: timeStr,
        timestamp: payload.timestamp || row.created_at,
        catalog: row.catalog_name || payload.fileName || undefined
      };
      delete restoredMsg._client_msg_id;

      // Registrar huella ya sincronizada para evitar re-insertar al abrir la sesión
      const normalizedPayloadForHash = extractRenderedPayload(restoredMsg, clientKey);
      const hash = fastStringHash(
        JSON.stringify({
          content: restoredMsg.text,
          payload: normalizedPayloadForHash
        })
      );
      syncedMap.set(clientKey, { dbId: row.id, hash });
      return restoredMsg;
    })
  );

  _syncedMapBySession.set(sessionId, syncedMap);
  setActiveChatSessionIdSync(sessionId);
  return hydratedMessages;
}

async function _ensureSessionForGeneration(generation, formattedMessages, cleanCatalog, explicitSessionId) {
  if (explicitSessionId) {
    _sessionIdByGeneration.set(generation, explicitSessionId);
    return explicitSessionId;
  }

  const mappedId = _sessionIdByGeneration.get(generation);
  if (mappedId) return mappedId;

  // Si sigue siendo la misma generación activa y ya se creó una sesión, reutilizarla
  if (generation === _chatGeneration) {
    const activeNow = getActiveChatSessionIdSync();
    if (activeNow) {
      _sessionIdByGeneration.set(generation, activeNow);
      return activeNow;
    }
  }

  // Si ya hay una creación en vuelo para esta misma generación, esperarla (evita sesiones duplicadas)
  const existingPromise = _creatingSessionByGen.get(generation);
  if (existingPromise) {
    return await existingPromise;
  }

  const firstUserMsg = formattedMessages.find((m) => (m.from === 'user' || m.role === 'user') && (m.text || m.content));
  const initialTitle = firstUserMsg
    ? String(firstUserMsg.text || firstUserMsg.content).replace(/\s+/g, ' ').trim().slice(0, 64)
    : cleanCatalog
      ? `Sesión · ${cleanCatalog}`
      : 'Nueva conversación con Alysa';

  const creationPromise = createChatSession({
    title: initialTitle,
    catalogName: cleanCatalog,
    setAsActive: generation === _chatGeneration
  })
    .then((created) => {
      const id = created?.id || null;
      if (id) {
        _sessionIdByGeneration.set(generation, id);
      }
      return id;
    })
    .finally(() => {
      _creatingSessionByGen.delete(generation);
    });

  _creatingSessionByGen.set(generation, creationPromise);
  return await creationPromise;
}

/**
 * Sincroniza de forma incremental (solo mensajes nuevos o modificados) los mensajes
 * del chat actual hacia `ClientsSERVEX_Chat_Sessions` y `ClientsSERVEX_Chat_Messages`.
 */
async function _executeIncrementalSync(formattedMessages, catalogName = null, generation = _chatGeneration, explicitSessionId = null, allowRetryNewSession = true) {
  if (!Array.isArray(formattedMessages) || formattedMessages.length === 0) return null;
  const { client, uid } = await resolveAuthContext();
  if (!uid) return null;

  const cleanCatalog =
    catalogName && catalogName !== 'General Process' && catalogName !== 'General Process.xml'
      ? String(catalogName).slice(0, 200)
      : null;

  const sessionId = await _ensureSessionForGeneration(
    generation,
    formattedMessages,
    cleanCatalog,
    explicitSessionId
  );
  if (!sessionId) return null;

  let syncedMap = _syncedMapBySession.get(sessionId);
  if (!syncedMap) {
    // Hidratar mapa de claves existentes para esta sesión antes de insertar (previene duplicados tras refresh F5)
    syncedMap = new Map();
    const { data: existingRows, error: existErr } = await client
      .from('ClientsSERVEX_Chat_Messages')
      .select('id, content, rendered_payload')
      .eq('session_id', sessionId)
      .eq('user_id', uid);

    if (existErr) {
      console.error('[SERVEX Chat DB] Error leyendo mensajes previos:', existErr.code, existErr.message);
    }

    for (const r of existingRows || []) {
      const p = r.rendered_payload && typeof r.rendered_payload === 'object' ? r.rendered_payload : {};
      const k = p._client_msg_id || `db-${r.id}`;
      const h = fastStringHash(JSON.stringify({ content: r.content || '', payload: p }));
      syncedMap.set(k, { dbId: r.id, hash: h });
    }
    _syncedMapBySession.set(sessionId, syncedMap);
  }

  const rowsToInsert = [];
  const rowsToUpdate = [];

  for (let idx = 0; idx < formattedMessages.length; idx++) {
    const m = formattedMessages[idx];
    const sender = m.from === 'user' || m.role === 'user'
      ? 'user'
      : m.from === 'tool' || m.role === 'tool'
        ? 'tool'
        : m.from === 'system' || m.role === 'system'
          ? 'system'
          : 'bot';
    const role = sender === 'user' ? 'user' : sender === 'tool' ? 'tool' : sender === 'system' ? 'system' : 'assistant';
    const clientKey = String(m.id || `msg-${idx}-${sender}`);
    const content = typeof m.text === 'string' ? m.text : typeof m.content === 'string' ? m.content : '';
    const msgType = inferMessageType(m);
    let renderedPayload = extractRenderedPayload(m, clientKey);
    let storagePointer = null;

    const fullPayloadJson = JSON.stringify(renderedPayload);
    const sigHash = fastStringHash(JSON.stringify({ content, payload: renderedPayload }));
    const existing = syncedMap.get(clientKey);

    if (existing && existing.hash === sigHash) {
      continue; // Sin cambios: 0 queries a PostgreSQL
    }

    // Offloading automático si la tarjeta impresa supera 150 KB (ej. comparisonReport masivo)
    if (fullPayloadJson.length > MAX_INLINE_PAYLOAD_BYTES) {
      try {
        const stgPath = `chat_payloads/${uid}/${sessionId}/${clientKey}_${Date.now()}.json`;
        const uploadedUrl = await uploadToCatalogsStorage(fullPayloadJson, stgPath, 'application/json');
        if (uploadedUrl) {
          storagePointer = `[STORAGE_URL]: ${uploadedUrl}`;
          renderedPayload = {
            _client_msg_id: clientKey,
            time: renderedPayload.time,
            timestamp: renderedPayload.timestamp,
            fileName: renderedPayload.fileName || null,
            toolId: renderedPayload.toolId || null,
            isXmlInjected: renderedPayload.isXmlInjected,
            committed: renderedPayload.committed,
            _offloaded: true
          };
        }
      } catch (_) {}
    }

    const rowData = {
      session_id: sessionId,
      user_id: uid,
      sender,
      role,
      message_type: msgType,
      content,
      rendered_payload: renderedPayload,
      storage_pointer: storagePointer,
      catalog_name: m.catalog || m.fileName || cleanCatalog
    };

    if (existing?.dbId) {
      rowsToUpdate.push({ dbId: existing.dbId, clientKey, sigHash, rowData });
    } else {
      rowsToInsert.push({ clientKey, sigHash, rowData });
    }
  }

  let didMutate = false;

  if (rowsToInsert.length > 0) {
    const { data: inserted, error: insErr } = await client
      .from('ClientsSERVEX_Chat_Messages')
      .insert(rowsToInsert.map((r) => r.rowData))
      .select('id, rendered_payload');

    if (!insErr && Array.isArray(inserted)) {
      didMutate = true;
      inserted.forEach((row, i) => {
        const meta = rowsToInsert[i];
        const key = row?.rendered_payload?._client_msg_id || meta?.clientKey;
        if (key && meta) {
          syncedMap.set(key, { dbId: row.id, hash: meta.sigHash });
        }
      });
    } else if (insErr) {
      console.error(
        '[SERVEX Chat DB] Error insertando en ClientsSERVEX_Chat_Messages:',
        insErr.code,
        insErr.message,
        insErr.details
      );
      // Auto-recuperación: si el session_id en caché ya no existía en DB (42501 RLS o 23503 FK), crear sesión fresca y reintentar 1 vez
      if (allowRetryNewSession && (insErr.code === '42501' || insErr.code === '23503')) {
        _syncedMapBySession.delete(sessionId);
        if (getActiveChatSessionIdSync() === sessionId) {
          setActiveChatSessionIdSync(null);
        }
        return await _executeIncrementalSync(formattedMessages, catalogName, generation, null, false);
      }
    }
  }

  for (const upd of rowsToUpdate) {
    const { error: updErr } = await client
      .from('ClientsSERVEX_Chat_Messages')
      .update({
        content: upd.rowData.content,
        rendered_payload: upd.rowData.rendered_payload,
        storage_pointer: upd.rowData.storage_pointer,
        message_type: upd.rowData.message_type
      })
      .eq('id', upd.dbId)
      .eq('user_id', uid);

    if (!updErr) {
      didMutate = true;
      syncedMap.set(upd.clientKey, { dbId: upd.dbId, hash: upd.sigHash });
    } else {
      console.error('[SERVEX Chat DB] Error actualizando mensaje:', updErr.code, updErr.message);
    }
  }

  if (didMutate) {
    // Mantener cabecera de ClientsSERVEX_Chat_Sessions actualizada (preview, conteo, catálogo y proceso vinculado)
    try {
      const lastMsg = [...formattedMessages]
        .reverse()
        .find((m) => (m.text || m.content) && String(m.text || m.content).trim());
      const previewText = lastMsg
        ? String(lastMsg.text || lastMsg.content)
            .replace(/[*#`>_]/g, '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 140)
        : null;

      const sessionHeaderUpdate = {
        message_count: formattedMessages.length
      };
      if (previewText) sessionHeaderUpdate.last_message_preview = previewText;
      if (cleanCatalog) sessionHeaderUpdate.catalog_name = cleanCatalog;

      const activeHistId = getActiveProcessHistoryIdSync();
      if (activeHistId != null && Number.isFinite(Number(activeHistId)) && Number(activeHistId) > 0) {
        sessionHeaderUpdate.history_id = Math.floor(Number(activeHistId));
      }

      await client
        .from('ClientsSERVEX_Chat_Sessions')
        .update(sessionHeaderUpdate)
        .eq('id', sessionId)
        .eq('user_id', uid);
    } catch (_) {}

    notifySidebarSessionsUpdated({
      action: 'synced',
      sessionId: generation === _chatGeneration ? sessionId : null,
      syncedSessionId: sessionId
    });
  }

  return sessionId;
}

/**
 * Cola de sincronización por pestaña: inmediata (0ms) cuando se inicia una nueva conversación
 * para que la fila en `ClientsSERVEX_Chat_Sessions` y el primer mensaje se guarden sin perderse
 * ante un F5 rápido o "Nueva conversación", y debounced (120ms) en actualizaciones sucesivas.
 */
export function scheduleSyncChatSession(formattedMessages, catalogName = null) {
  if (typeof window === 'undefined' || !Array.isArray(formattedMessages) || formattedMessages.length === 0) {
    return;
  }
  const generation = _chatGeneration;
  const capturedSessionId = _sessionIdByGeneration.get(generation) || getActiveChatSessionIdSync();
  const taskKey = `gen_${generation}`;
  const prevTask = _pendingSyncTasks.get(taskKey);
  if (prevTask?.timerId) {
    clearTimeout(prevTask.timerId);
  }
  const snapshotMsgs = formattedMessages.slice();

  const runSync = () => {
    _pendingSyncTasks.delete(taskKey);
    const prev = _inFlightSyncs.get(taskKey) || Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(() =>
        _executeIncrementalSync(
          snapshotMsgs,
          catalogName,
          generation,
          _sessionIdByGeneration.get(generation) || capturedSessionId
        )
      )
      .catch((err) => {
        console.error('[SERVEX Chat DB] Error inesperado en sincronización incremental:', err);
      });
    _inFlightSyncs.set(taskKey, next);
  };

  // Si aún no existe sesión creada para esta generación, persistir inmediatamente (0ms)
  if (!capturedSessionId && !_inFlightSyncs.has(taskKey)) {
    runSync();
    return;
  }

  const timerId = setTimeout(runSync, 120);

  _pendingSyncTasks.set(taskKey, {
    timerId,
    messages: snapshotMsgs,
    catalogName,
    generation,
    explicitSessionId: capturedSessionId
  });
}

/**
 * Fuerza el guardado inmediato de cualquier mensaje pendiente en cola antes de
 * cambiar de chat, iniciar un "Nuevo chat" o reiniciar el espacio de trabajo.
 */
export async function flushPendingChatSync() {
  const entries = Array.from(_pendingSyncTasks.entries());
  _pendingSyncTasks.clear();

  const promises = [];
  for (const [taskKey, task] of entries) {
    if (task?.timerId) clearTimeout(task.timerId);
    const prev = _inFlightSyncs.get(taskKey) || Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(() =>
        _executeIncrementalSync(
          task.messages,
          task.catalogName,
          task.generation,
          _sessionIdByGeneration.get(task.generation) || task.explicitSessionId
        )
      )
      .catch((err) => {
        console.error('[SERVEX Chat DB] Error en flushPendingChatSync:', err);
      });
    _inFlightSyncs.set(taskKey, next);
    promises.push(next);
  }

  for (const creating of _creatingSessionByGen.values()) {
    promises.push(creating.catch(() => {}));
  }

  for (const inflight of _inFlightSyncs.values()) {
    promises.push(inflight.catch(() => {}));
  }

  if (promises.length > 0) {
    await Promise.allSettled(promises);
  }
}

export async function renameChatSession(sessionId, newTitle) {
  const { client, uid } = await resolveAuthContext();
  if (!uid || !sessionId || !String(newTitle || '').trim()) return false;
  const cleanTitle = String(newTitle).trim().slice(0, 120);
  const { error } = await client
    .from('ClientsSERVEX_Chat_Sessions')
    .update({ title: cleanTitle })
    .eq('id', sessionId)
    .eq('user_id', uid);

  if (!error) {
    notifySidebarSessionsUpdated({ action: 'renamed', sessionId, title: cleanTitle });
    return true;
  }
  console.error('[SERVEX Chat DB] Error renombrando sesión:', error.code, error.message);
  return false;
}

export async function togglePinChatSession(sessionId, pinned) {
  const { client, uid } = await resolveAuthContext();
  if (!uid || !sessionId) return false;
  const { error } = await client
    .from('ClientsSERVEX_Chat_Sessions')
    .update({ pinned: Boolean(pinned) })
    .eq('id', sessionId)
    .eq('user_id', uid);

  if (!error) {
    notifySidebarSessionsUpdated({ action: 'pinned', sessionId, pinned: Boolean(pinned) });
    return true;
  }
  console.error('[SERVEX Chat DB] Error fijando sesión:', error.code, error.message);
  return false;
}

export async function deleteChatSession(sessionId) {
  const { client, uid } = await resolveAuthContext();
  if (!uid || !sessionId) return false;
  const { error } = await client
    .from('ClientsSERVEX_Chat_Sessions')
    .delete()
    .eq('id', sessionId)
    .eq('user_id', uid);

  if (!error) {
    _syncedMapBySession.delete(sessionId);
    if (getActiveChatSessionIdSync() === sessionId) {
      setActiveChatSessionIdSync(null, { bumpGeneration: true });
    }
    notifySidebarSessionsUpdated({ action: 'deleted', sessionId });
    return true;
  }
  console.error('[SERVEX Chat DB] Error eliminando sesión:', error.code, error.message);
  return false;
}
