// app/lib/chatSessionsClient.js
/**
 * Cliente de persistencia en tiempo real para conversaciones multi-chat en Supabase:
 * - public."ClientsSERVEX_Chat_Sessions" (cabeceras livianas para el menú lateral)
 * - public."ClientsSERVEX_Chat_Messages" (mensajes + tarjetas/componentes en rendered_payload)
 *
 * Arquitectura resiliente de doble vía:
 * 1. Vía directa a Supabase PostgREST con JWT del usuario autenticado (`auth.uid() = user_id`).
 * 2. Fallback automático y transparente al gateway autenticado del backend (`/api/v1/chat-sessions/...`)
 *    si Supabase bloquea por RLS (`42501` / `403`) o devuelve lectura vacía bajo RLS incompleto.
 *    El backend valida el JWT de Supabase, exige `user_id = verified_uid` y escribe en las mismas
 *    tablas `ClientsSERVEX_Chat_Sessions` y `ClientsSERVEX_Chat_Messages` usando `SUPABASE_SERVICE_ROLE_KEY`.
 * 3. Creación inmediata (`0ms`) desde el primer mensaje ("hola") para aparecer al instante en el menú lateral.
 * 4. Aislamiento por generación (`_sessionIdByGeneration`) para que "Nuevo chat" o F5 nunca pierdan ni mezclen chats.
 */

import { BACKEND_BASE_URL } from './apiConfig';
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
const NEW_CHAT_SENTINEL = '__NEW_CHAT__';
const TRANSPORT_PREF_KEY = 'servex_chat_db_transport';
const SESSION_SELECT_COLS =
  'id, company_name, history_id, catalog_name, title, pinned, archived, message_count, last_message_preview, created_at, updated_at';

// Cachés en memoria por pestaña para sincronización incremental sin duplicar filas
const _syncedMapBySession = new Map(); // sessionId -> Map(clientMsgKey -> { dbId, hash })
const _pendingSyncTasks = new Map(); // genKey -> { timerId, messages, catalogName, generation, explicitSessionId }
const _inFlightSyncs = new Map(); // genKey -> Promise
const _creatingSessionByGen = new Map(); // generation -> Promise<sessionId|null>
const _sessionIdByGeneration = new Map(); // generation -> sessionId

let _chatGeneration = 1;
let _didWarnUnauthenticated = false;
let _preferBackendChatApi = false;
let _didLoadTransportPref = false;

function shouldUseBackendChatApi() {
  if (!_didLoadTransportPref && typeof window !== 'undefined') {
    _didLoadTransportPref = true;
    try {
      _preferBackendChatApi = localStorage.getItem(TRANSPORT_PREF_KEY) === 'backend';
    } catch {
      _preferBackendChatApi = false;
    }
  }
  return _preferBackendChatApi;
}

function enableBackendChatApiFallback() {
  _preferBackendChatApi = true;
  _didLoadTransportPref = true;
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(TRANSPORT_PREF_KEY, 'backend');
    } catch {
      // ignore storage errors
    }
  }
}

function isRlsOrPermissionError(err) {
  if (!err) return false;
  const code = String(err.code || '').trim();
  const status = Number(err.status || 0);
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42501' ||
    status === 403 ||
    msg.includes('row-level security') ||
    msg.includes('permission denied')
  );
}

/**
 * Resuelve el cliente Supabase autenticado, el `user_id` REAL y el `access_token` JWT vigente
 * (refrescando automáticamente si está por vencer).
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
        } catch {
          // continuar verificación de vigencia abajo
        }
      }

      if (session?.expires_at && session.expires_at <= Math.floor(Date.now() / 1000)) {
        continue;
      }

      if (session?.access_token && session?.user?.id) {
        _didWarnUnauthenticated = false;
        return {
          client: cand.client,
          uid: session.user.id,
          accessToken: session.access_token,
          source: cand.source
        };
      }
    } catch {
      // probar siguiente candidato
    }
  }

  if (!_didWarnUnauthenticated && typeof window !== 'undefined') {
    _didWarnUnauthenticated = true;
    console.warn(
      '[SERVEX Chat DB] No hay sesión autenticada activa en Supabase (auth.uid() = null). ' +
        'Inicia sesión en /login para guardar tus chats en ClientsSERVEX_Chat_Sessions.'
    );
  }

  return { client: supabase, uid: null, accessToken: null, source: 'none' };
}

async function backendChatFetch(path, { method = 'GET', body = null, accessToken, keepalive = false } = {}) {
  if (!accessToken) {
    return { ok: false, status: 401, data: null };
  }
  const base = String(BACKEND_BASE_URL || 'https://servex-ai-back.onrender.com').replace(/\/+$/, '');
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    Accept: 'application/json'
  };
  let serializedBody;
  if (body !== null && body !== undefined) {
    headers['Content-Type'] = 'application/json';
    serializedBody = JSON.stringify(body);
  }

  const url = `${base}/api/v1/chat-sessions${cleanPath}`;
  const useKeepalive = Boolean(keepalive && (!serializedBody || serializedBody.length < 60_000));

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetch(url, {
        method,
        headers,
        body: serializedBody,
        keepalive: useKeepalive
      });
      let json = null;
      try {
        json = await res.json();
      } catch {
        json = null;
      }
      return { ok: res.ok, status: res.status, data: json };
    } catch (err) {
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 450));
        continue;
      }
      return { ok: false, status: 0, data: null, error: err };
    }
  }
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
  } catch {
    return {};
  }
}

export function isExplicitNewChatIntentSync() {
  if (typeof window === 'undefined') return false;
  try {
    const tKey = getActiveTenantKeySync();
    return sessionStorage.getItem(`servex_active_chat_session_${tKey}`) === NEW_CHAT_SENTINEL;
  } catch {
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
  } catch {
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
  } catch {
    // ignore storage errors
  }
}

function classifyTimeGroup(isoDate) {
  if (!isoDate) return { group: 'Today', updatedLabel: 'Just now' };
  const ts = new Date(isoDate).getTime();
  if (Number.isNaN(ts)) return { group: 'Today', updatedLabel: 'Recent' };
  const diffMs = Date.now() - ts;
  const diffMin = Math.max(0, Math.floor(diffMs / 60000));
  const diffHours = Math.floor(diffMin / 60);
  const diffDays = Math.floor(diffHours / 24);

  let updatedLabel = 'Just now';
  if (diffMin >= 1 && diffMin < 60) updatedLabel = `${diffMin}m ago`;
  else if (diffHours >= 1 && diffHours < 24) updatedLabel = `${diffHours}h ago`;
  else if (diffDays === 1) updatedLabel = 'Yesterday';
  else if (diffDays < 7) updatedLabel = `${diffDays}d ago`;
  else updatedLabel = new Date(ts).toLocaleDateString('en-US', { month: 'short', day: '2-digit' });

  const now = new Date();
  const dt = new Date(ts);
  const isSameDay =
    now.getFullYear() === dt.getFullYear() &&
    now.getMonth() === dt.getMonth() &&
    now.getDate() === dt.getDate();

  if (isSameDay) return { group: 'Today', updatedLabel };
  if (diffDays <= 7) return { group: 'Last 7 Days', updatedLabel };
  return { group: 'Older', updatedLabel };
}

function normalizeSessionRow(row) {
  const { group, updatedLabel } = classifyTimeGroup(row.updated_at || row.created_at);
  return {
    id: row.id,
    title: row.title || 'New Conversation with Alysa',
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
  if (msg.auditPdfReport) return 'audit_pdf_report';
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
    'cetCertification',
    'auditPdfReport',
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
    } catch {
      // ignore
    }
  }
}

async function hydrateMessageRows(sessionId, rows) {
  const syncedMap = new Map();
  const hydratedMessages = await Promise.all(
    (rows || []).map(async (row) => {
      let payload =
        row.rendered_payload && typeof row.rendered_payload === 'object' ? { ...row.rendered_payload } : {};

      if (row.storage_pointer) {
        try {
          const rawJson = await resolveStorageContent(row.storage_pointer);
          if (rawJson) {
            const fullPayload = JSON.parse(rawJson);
            if (fullPayload && typeof fullPayload === 'object') {
              payload = { ...payload, ...fullPayload };
            }
          }
        } catch {
          // mantener payload inline
        }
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

/**
 * Lista las conversaciones del usuario autenticado (metadatos livianos para MenuLateral).
 */
export async function listChatSessions({ limit = 60, offset = 0 } = {}) {
  const { client, uid, accessToken } = await resolveAuthContext();
  if (!uid) return { sessions: [], authenticated: false, error: null };

  if (!shouldUseBackendChatApi()) {
    const { data, error } = await client
      .from('ClientsSERVEX_Chat_Sessions')
      .select(SESSION_SELECT_COLS)
      .eq('user_id', uid)
      .eq('archived', false)
      .order('pinned', { ascending: false })
      .order('updated_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (!error && Array.isArray(data) && data.length > 0) {
      return {
        sessions: data.map(normalizeSessionRow),
        authenticated: true,
        error: null
      };
    }

    if (error && isRlsOrPermissionError(error)) {
      enableBackendChatApiFallback();
    } else if (!error && Array.isArray(data) && data.length === 0) {
      // Si RLS carece de política SELECT, Supabase devuelve [] (HTTP 200). Verificar gateway backend una vez.
      const probe = await backendChatFetch(`?limit=${limit}&offset=${offset}`, { accessToken });
      if (probe.ok && Array.isArray(probe.data?.sessions)) {
        if (probe.data.sessions.length > 0) {
          enableBackendChatApiFallback();
        }
        return {
          sessions: probe.data.sessions.map(normalizeSessionRow),
          authenticated: true,
          error: null
        };
      }
      return { sessions: [], authenticated: true, error: null };
    } else if (error) {
      console.error('[SERVEX Chat DB] Error listando ClientsSERVEX_Chat_Sessions:', error.code, error.message);
    }
  }

  const backRes = await backendChatFetch(`?limit=${limit}&offset=${offset}`, { accessToken });
  if (backRes.ok && Array.isArray(backRes.data?.sessions)) {
    return {
      sessions: backRes.data.sessions.map(normalizeSessionRow),
      authenticated: true,
      error: null
    };
  }

  return { sessions: [], authenticated: true, error: backRes.data || backRes.error || null };
}

/**
 * Obtiene la conversación más reciente (no archivada) del usuario autenticado.
 */
export async function getLatestChatSession() {
  const { sessions } = await listChatSessions({ limit: 1, offset: 0 });
  return Array.isArray(sessions) && sessions.length > 0 ? sessions[0] : null;
}

/**
 * Busca la conversación más reciente vinculada a un proceso específico de `ClientsSERVEX_Process_History`.
 */
export async function findChatSessionByHistoryId(historyId) {
  const parsedId = Number(historyId);
  if (!Number.isFinite(parsedId) || parsedId <= 0) return null;

  const { client, uid, accessToken } = await resolveAuthContext();
  if (!uid) return null;

  if (!shouldUseBackendChatApi()) {
    const { data, error } = await client
      .from('ClientsSERVEX_Chat_Sessions')
      .select(SESSION_SELECT_COLS)
      .eq('user_id', uid)
      .eq('history_id', Math.floor(parsedId))
      .eq('archived', false)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!error && data) return normalizeSessionRow(data);
    if (error && isRlsOrPermissionError(error)) {
      enableBackendChatApiFallback();
    }
  }

  const backRes = await backendChatFetch(`/by-history/${Math.floor(parsedId)}`, { accessToken });
  if (backRes.ok && backRes.data?.session) {
    return normalizeSessionRow(backRes.data.session);
  }
  return null;
}

/**
 * Obtiene los metadatos de una sesión puntual por su UUID (incluyendo `history_id` y `catalog_name`).
 */
export async function getChatSessionById(sessionId) {
  if (!sessionId) return null;
  const { client, uid, accessToken } = await resolveAuthContext();
  if (!uid) return null;

  if (!shouldUseBackendChatApi()) {
    const { data, error } = await client
      .from('ClientsSERVEX_Chat_Sessions')
      .select(SESSION_SELECT_COLS)
      .eq('id', sessionId)
      .eq('user_id', uid)
      .maybeSingle();

    if (!error && data) return normalizeSessionRow(data);
    if (error && isRlsOrPermissionError(error)) {
      enableBackendChatApiFallback();
    }
  }

  const backRes = await backendChatFetch(`/${encodeURIComponent(sessionId)}`, { accessToken });
  if (backRes.ok && backRes.data?.session) {
    return normalizeSessionRow(backRes.data.session);
  }
  return null;
}

/**
 * Vincula (o actualiza) el `history_id` y `catalog_name` en `ClientsSERVEX_Chat_Sessions`
 * cuando el usuario sube un XML o crea un proceso dentro de una conversación ya abierta.
 */
export async function linkChatSessionToProcess(sessionId = null, { historyId = null, catalogName = null } = {}) {
  const { client, uid, accessToken } = await resolveAuthContext();
  if (!uid) return false;

  let targetSessionId = sessionId || _sessionIdByGeneration.get(_chatGeneration) || getActiveChatSessionIdSync();
  if (!targetSessionId) {
    const inFlightCreate = _creatingSessionByGen.get(_chatGeneration);
    if (inFlightCreate) {
      try {
        targetSessionId = await inFlightCreate;
      } catch {
        // ignore
      }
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

  let ok = false;
  if (!shouldUseBackendChatApi()) {
    const { error } = await client
      .from('ClientsSERVEX_Chat_Sessions')
      .update(updateFields)
      .eq('id', targetSessionId)
      .eq('user_id', uid);

    if (!error) {
      ok = true;
    } else if (isRlsOrPermissionError(error)) {
      enableBackendChatApiFallback();
    } else {
      console.error('[SERVEX Chat DB] Error vinculando proceso a ClientsSERVEX_Chat_Sessions:', error.code, error.message);
      return false;
    }
  }

  if (!ok) {
    const backRes = await backendChatFetch(`/${encodeURIComponent(targetSessionId)}`, {
      method: 'PATCH',
      body: updateFields,
      accessToken
    });
    ok = backRes.ok;
  }

  if (ok) {
    notifySidebarSessionsUpdated({
      action: 'linked',
      sessionId: targetSessionId,
      historyId: parsedHistoryId,
      catalogName: cleanCatalog
    });
  }
  return ok;
}

/**
 * Crea una nueva sesión de chat aislada para el usuario autenticado.
 * Intenta Supabase directo y, ante 42501/RLS, conmuta automáticamente al backend autenticado.
 */
export async function createChatSession({
  title = 'New Conversation with Alysa',
  catalogName = null,
  historyId = null,
  companyName = null,
  setAsActive = true
} = {}) {
  const { client, uid, accessToken } = await resolveAuthContext();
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
  const cleanTitle = String(title || 'New Conversation with Alysa').slice(0, 120);

  let createdRow = null;

  if (!shouldUseBackendChatApi()) {
    const { data, error } = await client
      .from('ClientsSERVEX_Chat_Sessions')
      .insert([
        {
          user_id: uid,
          company_name: String(resolvedCompany),
          history_id: parsedHistoryId,
          catalog_name: cleanCatalog,
          title: cleanTitle
        }
      ])
      .select(SESSION_SELECT_COLS)
      .single();

    if (!error && data) {
      createdRow = data;
    } else if (isRlsOrPermissionError(error)) {
      // Conmutar automáticamente al gateway del backend para no perder ni el primer mensaje
      enableBackendChatApiFallback();
    } else {
      console.error(
        '[SERVEX Chat DB] Error creando sesión directa en ClientsSERVEX_Chat_Sessions:',
        error?.code,
        error?.message
      );
    }
  }

  if (!createdRow) {
    const backRes = await backendChatFetch('', {
      method: 'POST',
      body: {
        company_name: String(resolvedCompany),
        history_id: parsedHistoryId,
        catalog_name: cleanCatalog,
        title: cleanTitle
      },
      accessToken
    });
    if (backRes.ok && backRes.data?.session?.id) {
      createdRow = backRes.data.session;
    } else {
      console.error(
        '[SERVEX Chat DB] Error creando sesión en ClientsSERVEX_Chat_Sessions (backend):',
        backRes.status,
        backRes.data?.detail || backRes.error
      );
      return null;
    }
  }

  if (setAsActive) {
    setActiveChatSessionIdSync(createdRow.id);
  }
  _syncedMapBySession.set(createdRow.id, new Map());
  const normalized = normalizeSessionRow(createdRow);
  notifySidebarSessionsUpdated({
    action: 'created',
    sessionId: setAsActive ? createdRow.id : null,
    createdSessionId: createdRow.id,
    session: normalized
  });
  return normalized;
}

/**
 * Carga TODOS los mensajes y componentes impresos de una sesión específica.
 */
export async function loadChatSessionMessages(sessionId) {
  if (!sessionId) return [];
  const { client, uid, accessToken } = await resolveAuthContext();
  if (!uid) return [];

  if (!shouldUseBackendChatApi()) {
    const { data: sessionRow, error: sessErr } = await client
      .from('ClientsSERVEX_Chat_Sessions')
      .select('id')
      .eq('id', sessionId)
      .eq('user_id', uid)
      .maybeSingle();

    if (!sessErr && sessionRow?.id) {
      const { data, error } = await client
        .from('ClientsSERVEX_Chat_Messages')
        .select('id, seq, sender, role, message_type, content, rendered_payload, storage_pointer, catalog_name, created_at')
        .eq('session_id', sessionId)
        .eq('user_id', uid)
        .order('seq', { ascending: true });

      if (!error && Array.isArray(data)) {
        if (data.length > 0) {
          return await hydrateMessageRows(sessionId, data);
        }
        // Si RLS ocultó mensajes, verificar backend una vez antes de asumir vacío
        const probe = await backendChatFetch(`/${encodeURIComponent(sessionId)}/messages`, { accessToken });
        if (probe.ok && Array.isArray(probe.data?.messages) && probe.data.messages.length > 0) {
          enableBackendChatApiFallback();
          return await hydrateMessageRows(sessionId, probe.data.messages);
        }
        return await hydrateMessageRows(sessionId, data);
      }

      if (error && isRlsOrPermissionError(error)) {
        enableBackendChatApiFallback();
      }
    } else if (sessErr && isRlsOrPermissionError(sessErr)) {
      enableBackendChatApiFallback();
    } else if (!sessErr && !sessionRow?.id) {
      // Verificar en backend antes de limpiar puntero por si RLS ocultó la cabecera
      const probe = await backendChatFetch(`/${encodeURIComponent(sessionId)}/messages`, { accessToken });
      if (probe.ok && probe.data?.exists) {
        enableBackendChatApiFallback();
        return await hydrateMessageRows(sessionId, probe.data.messages || []);
      }
      if (getActiveChatSessionIdSync() === sessionId) {
        setActiveChatSessionIdSync(null);
      }
      return [];
    }
  }

  const backRes = await backendChatFetch(`/${encodeURIComponent(sessionId)}/messages`, { accessToken });
  if (!backRes.ok) {
    console.error('[SERVEX Chat DB] Error cargando mensajes (backend):', backRes.status, backRes.data?.detail);
    return [];
  }
  if (!backRes.data?.exists) {
    if (getActiveChatSessionIdSync() === sessionId) {
      setActiveChatSessionIdSync(null);
    }
    return [];
  }
  return await hydrateMessageRows(sessionId, backRes.data.messages || []);
}

async function _ensureSessionForGeneration(generation, formattedMessages, cleanCatalog, explicitSessionId) {
  if (explicitSessionId) {
    _sessionIdByGeneration.set(generation, explicitSessionId);
    return explicitSessionId;
  }

  const mappedId = _sessionIdByGeneration.get(generation);
  if (mappedId) return mappedId;

  if (generation === _chatGeneration) {
    const activeNow = getActiveChatSessionIdSync();
    if (activeNow) {
      _sessionIdByGeneration.set(generation, activeNow);
      return activeNow;
    }
  }

  const existingPromise = _creatingSessionByGen.get(generation);
  if (existingPromise) {
    return await existingPromise;
  }

  const firstUserMsg = formattedMessages.find(
    (m) => (m.from === 'user' || m.role === 'user') && (m.text || m.content)
  );
  const initialTitle = firstUserMsg
    ? String(firstUserMsg.text || firstUserMsg.content).replace(/\s+/g, ' ').trim().slice(0, 64)
    : cleanCatalog
      ? `Session · ${cleanCatalog}`
      : 'New Conversation with Alysa';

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
async function _executeIncrementalSync(
  formattedMessages,
  catalogName = null,
  generation = _chatGeneration,
  explicitSessionId = null,
  allowRetryNewSession = true,
  { keepalive = false } = {}
) {
  if (!Array.isArray(formattedMessages) || formattedMessages.length === 0) return null;
  const { client, uid, accessToken } = await resolveAuthContext();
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
    syncedMap = new Map();
    let existingRows = [];

    if (!shouldUseBackendChatApi()) {
      const { data, error } = await client
        .from('ClientsSERVEX_Chat_Messages')
        .select('id, content, rendered_payload')
        .eq('session_id', sessionId)
        .eq('user_id', uid);

      if (!error && Array.isArray(data)) {
        existingRows = data;
      } else if (error && isRlsOrPermissionError(error)) {
        enableBackendChatApiFallback();
      }
    }

    if (shouldUseBackendChatApi()) {
      const backMsgs = await backendChatFetch(`/${encodeURIComponent(sessionId)}/messages`, { accessToken });
      if (backMsgs.ok && Array.isArray(backMsgs.data?.messages)) {
        existingRows = backMsgs.data.messages;
      }
    }

    for (const r of existingRows) {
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
    const sender =
      m.from === 'user' || m.role === 'user'
        ? 'user'
        : m.from === 'tool' || m.role === 'tool'
          ? 'tool'
          : m.from === 'system' || m.role === 'system'
            ? 'system'
            : 'bot';
    const role =
      sender === 'user' ? 'user' : sender === 'tool' ? 'tool' : sender === 'system' ? 'system' : 'assistant';
    const clientKey = String(m.id || `msg-${idx}-${sender}`);
    const content = typeof m.text === 'string' ? m.text : typeof m.content === 'string' ? m.content : '';
    const msgType = inferMessageType(m);
    let renderedPayload = extractRenderedPayload(m, clientKey);
    let storagePointer = null;

    const fullPayloadJson = JSON.stringify(renderedPayload);
    const sigHash = fastStringHash(JSON.stringify({ content, payload: renderedPayload }));
    const existing = syncedMap.get(clientKey);

    if (existing && existing.hash === sigHash) {
      continue;
    }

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
      } catch {
        // continuar con payload inline si Storage no respondió
      }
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

  if (rowsToInsert.length === 0 && rowsToUpdate.length === 0) {
    return sessionId;
  }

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

  let didMutate = false;
  let updatedSessionNorm = null;

  // Vía 1: Supabase directo (salvo cuando keepalive=true o ya se activó fallback backend)
  if (!shouldUseBackendChatApi() && !keepalive) {
    let directBlockedByRls = false;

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
      } else if (insErr && isRlsOrPermissionError(insErr)) {
        enableBackendChatApiFallback();
        directBlockedByRls = true;
      } else if (insErr && allowRetryNewSession && insErr.code === '23503') {
        _syncedMapBySession.delete(sessionId);
        _sessionIdByGeneration.delete(generation);
        if (getActiveChatSessionIdSync() === sessionId) {
          setActiveChatSessionIdSync(null);
        }
        return await _executeIncrementalSync(formattedMessages, catalogName, generation, null, false);
      } else if (insErr) {
        console.error('[SERVEX Chat DB] Error insertando en ClientsSERVEX_Chat_Messages:', insErr.code, insErr.message);
      }
    }

    if (!directBlockedByRls) {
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
        } else if (isRlsOrPermissionError(updErr)) {
          enableBackendChatApiFallback();
          directBlockedByRls = true;
          break;
        }
      }
    }

    if (!directBlockedByRls && didMutate) {
      try {
        const { data: updSess } = await client
          .from('ClientsSERVEX_Chat_Sessions')
          .update(sessionHeaderUpdate)
          .eq('id', sessionId)
          .eq('user_id', uid)
          .select(SESSION_SELECT_COLS)
          .maybeSingle();
        if (updSess) {
          updatedSessionNorm = normalizeSessionRow(updSess);
        }
      } catch {
        // la cabecera puede actualizarse también por trigger
      }
    }
  }

  // Vía 2: Gateway autenticado del backend (fallback RLS o flush keepalive)
  if (!didMutate && (shouldUseBackendChatApi() || keepalive)) {
    const syncBody = {
      inserts: rowsToInsert.map((r) => ({
        sender: r.rowData.sender,
        role: r.rowData.role,
        message_type: r.rowData.message_type,
        content: r.rowData.content,
        rendered_payload: r.rowData.rendered_payload,
        storage_pointer: r.rowData.storage_pointer,
        catalog_name: r.rowData.catalog_name
      })),
      updates: rowsToUpdate.map((u) => ({
        id: u.dbId,
        content: u.rowData.content,
        rendered_payload: u.rowData.rendered_payload,
        storage_pointer: u.rowData.storage_pointer,
        message_type: u.rowData.message_type
      })),
      session_update: sessionHeaderUpdate
    };

    const backRes = await backendChatFetch(`/${encodeURIComponent(sessionId)}/sync`, {
      method: 'POST',
      body: syncBody,
      accessToken,
      keepalive
    });

    if (backRes.ok) {
      didMutate = true;
      const insertedList = Array.isArray(backRes.data?.inserted) ? backRes.data.inserted : [];
      insertedList.forEach((row, i) => {
        const meta = rowsToInsert[i];
        const key = row?.rendered_payload?._client_msg_id || meta?.clientKey;
        if (key && meta && row?.id) {
          syncedMap.set(key, { dbId: row.id, hash: meta.sigHash });
        }
      });
      rowsToUpdate.forEach((upd) => {
        syncedMap.set(upd.clientKey, { dbId: upd.dbId, hash: upd.sigHash });
      });
      if (backRes.data?.session) {
        updatedSessionNorm = normalizeSessionRow(backRes.data.session);
      }
    } else if (backRes.status === 404 && allowRetryNewSession) {
      // Sesión obsoleta -> crear sesión fresca y reintentar 1 vez
      _syncedMapBySession.delete(sessionId);
      _sessionIdByGeneration.delete(generation);
      if (getActiveChatSessionIdSync() === sessionId) {
        setActiveChatSessionIdSync(null);
      }
      return await _executeIncrementalSync(formattedMessages, catalogName, generation, null, false, { keepalive });
    } else if (!keepalive) {
      console.error('[SERVEX Chat DB] Error sincronizando mensajes (backend):', backRes.status, backRes.data?.detail);
    }
  }

  if (didMutate) {
    notifySidebarSessionsUpdated({
      action: 'synced',
      sessionId: generation === _chatGeneration ? sessionId : null,
      syncedSessionId: sessionId,
      session: updatedSessionNorm,
      sessionPatch: {
        id: sessionId,
        messageCount: formattedMessages.length,
        lastMessagePreview: previewText || '',
        catalogName: cleanCatalog,
        updatedAt: new Date().toISOString()
      }
    });
  }

  return sessionId;
}

/**
 * Cola de sincronización por pestaña: inmediata (0ms) en el primer mensaje de una conversación
 * para crear la fila en `ClientsSERVEX_Chat_Sessions` y mostrarla en el menú lateral al instante,
 * y debounced (120ms) en mensajes sucesivos.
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
 * cambiar de chat, iniciar un "Nuevo chat", cerrar la pestaña o refrescar (F5).
 */
export async function flushPendingChatSync({ keepalive = false } = {}) {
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
          _sessionIdByGeneration.get(task.generation) || task.explicitSessionId,
          true,
          { keepalive }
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
  const { client, uid, accessToken } = await resolveAuthContext();
  if (!uid || !sessionId || !String(newTitle || '').trim()) return false;
  const cleanTitle = String(newTitle).trim().slice(0, 120);

  let ok = false;
  if (!shouldUseBackendChatApi()) {
    const { error } = await client
      .from('ClientsSERVEX_Chat_Sessions')
      .update({ title: cleanTitle })
      .eq('id', sessionId)
      .eq('user_id', uid);

    if (!error) ok = true;
    else if (isRlsOrPermissionError(error)) enableBackendChatApiFallback();
  }

  if (!ok) {
    const backRes = await backendChatFetch(`/${encodeURIComponent(sessionId)}`, {
      method: 'PATCH',
      body: { title: cleanTitle },
      accessToken
    });
    ok = backRes.ok;
  }

  if (ok) {
    notifySidebarSessionsUpdated({ action: 'renamed', sessionId, title: cleanTitle });
    return true;
  }
  return false;
}

export async function togglePinChatSession(sessionId, pinned) {
  const { client, uid, accessToken } = await resolveAuthContext();
  if (!uid || !sessionId) return false;

  let ok = false;
  if (!shouldUseBackendChatApi()) {
    const { error } = await client
      .from('ClientsSERVEX_Chat_Sessions')
      .update({ pinned: Boolean(pinned) })
      .eq('id', sessionId)
      .eq('user_id', uid);

    if (!error) ok = true;
    else if (isRlsOrPermissionError(error)) enableBackendChatApiFallback();
  }

  if (!ok) {
    const backRes = await backendChatFetch(`/${encodeURIComponent(sessionId)}`, {
      method: 'PATCH',
      body: { pinned: Boolean(pinned) },
      accessToken
    });
    ok = backRes.ok;
  }

  if (ok) {
    notifySidebarSessionsUpdated({ action: 'pinned', sessionId, pinned: Boolean(pinned) });
    return true;
  }
  return false;
}

export async function deleteChatSession(sessionId) {
  const { client, uid, accessToken } = await resolveAuthContext();
  if (!uid || !sessionId) return false;

  let ok = false;
  if (!shouldUseBackendChatApi()) {
    const { error } = await client
      .from('ClientsSERVEX_Chat_Sessions')
      .delete()
      .eq('id', sessionId)
      .eq('user_id', uid);

    if (!error) ok = true;
    else if (isRlsOrPermissionError(error)) enableBackendChatApiFallback();
  }

  if (!ok) {
    const backRes = await backendChatFetch(`/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
      accessToken
    });
    ok = backRes.ok;
  }

  if (ok) {
    _syncedMapBySession.delete(sessionId);
    if (getActiveChatSessionIdSync() === sessionId) {
      setActiveChatSessionIdSync(null, { bumpGeneration: true });
    }
    notifySidebarSessionsUpdated({ action: 'deleted', sessionId });
    return true;
  }
  return false;
}
