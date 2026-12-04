// app/lib/chatSessionsClient.js
/**
 * Cliente de persistencia real para conversaciones completas estilo Gemini en Supabase:
 * - public."ClientsSERVEX_Chat_Sessions" (cabeceras livianas para el menú lateral)
 * - public."ClientsSERVEX_Chat_Messages" (texto conversado + tarjetas/componentes impresos en rendered_payload)
 *
 * Diseñado para 10+ usuarios simultáneos × 10+ catálogos con:
 * - RLS estricto (`auth.uid() = user_id`)
 * - Aislamiento por pestaña (`sessionStorage`) para múltiples chats/catálogos en paralelo
 * - Inserciones/actualizaciones incrementales con debounce (cero sobrescritura de historiales)
 * - Offloading automático a `catalogs-storage` si una tarjeta/reporte supera 150 KB
 */

import {
  supabase,
  getActiveUserIdSync,
  getActiveTenantKeySync,
  getActiveTenantKey,
  getActiveProcessHistoryIdSync,
  uploadToCatalogsStorage,
  resolveStorageContent
} from './supabaseClient';

const MAX_INLINE_PAYLOAD_BYTES = 150_000;

// Cachés en memoria por pestaña para sincronización incremental sin duplicar filas
const _syncedMapBySession = new Map(); // sessionId -> Map(clientMsgKey -> { dbId, hash })
const _pendingSyncTasks = new Map();   // timerKey -> { timerId, messages, catalogName, explicitSessionId }
const _inFlightSyncs = new Map();      // timerKey -> Promise

async function resolveAuthenticatedUserId() {
  const syncUid = getActiveUserIdSync();
  if (syncUid) return syncUid;
  try {
    const { data } = await supabase.auth.getSession();
    return data?.session?.user?.id || null;
  } catch (_) {
    return null;
  }
}

export function getActiveChatSessionIdSync() {
  if (typeof window === 'undefined') return null;
  try {
    const tKey = getActiveTenantKeySync();
    return sessionStorage.getItem(`servex_active_chat_session_${tKey}`) || null;
  } catch (_) {
    return null;
  }
}

export function setActiveChatSessionIdSync(sessionId) {
  if (typeof window === 'undefined') return;
  try {
    const tKey = getActiveTenantKeySync();
    if (sessionId) {
      sessionStorage.setItem(`servex_active_chat_session_${tKey}`, String(sessionId));
    } else {
      sessionStorage.removeItem(`servex_active_chat_session_${tKey}`);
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
  return payload;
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
  const uid = await resolveAuthenticatedUserId();
  if (!uid) return { sessions: [], authenticated: false };

  const { data, error } = await supabase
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
    console.warn('[-] Advertencia listando ClientsSERVEX_Chat_Sessions:', error);
    return { sessions: [], authenticated: true, error };
  }

  return {
    sessions: (data || []).map(normalizeSessionRow),
    authenticated: true,
    error: null
  };
}

/**
 * Crea una nueva sesión de chat aislada para el usuario autenticado.
 */
export async function createChatSession({
  title = 'Nueva conversación con Alysa',
  catalogName = null,
  historyId = null,
  companyName = null
} = {}) {
  const uid = await resolveAuthenticatedUserId();
  if (!uid) return null;

  const resolvedCompany = companyName || (await getActiveTenantKey());
  const resolvedHistoryId = historyId ?? getActiveProcessHistoryIdSync();
  const cleanCatalog =
    catalogName && catalogName !== 'General Process' && catalogName !== 'General Process.xml'
      ? catalogName
      : null;

  const { data, error } = await supabase
    .from('ClientsSERVEX_Chat_Sessions')
    .insert([
      {
        user_id: uid,
        company_name: resolvedCompany,
        history_id: resolvedHistoryId || null,
        catalog_name: cleanCatalog,
        title: String(title || 'Nueva conversación con Alysa').slice(0, 120)
      }
    ])
    .select(
      'id, company_name, history_id, catalog_name, title, pinned, archived, message_count, last_message_preview, created_at, updated_at'
    )
    .single();

  if (error || !data) {
    console.warn('[-] Advertencia creando sesión en ClientsSERVEX_Chat_Sessions:', error);
    return null;
  }

  setActiveChatSessionIdSync(data.id);
  _syncedMapBySession.set(data.id, new Map());
  const normalized = normalizeSessionRow(data);
  notifySidebarSessionsUpdated({ action: 'created', session: normalized });
  return normalized;
}

/**
 * Carga TODOS los mensajes y componentes impresos de una sesión específica.
 */
export async function loadChatSessionMessages(sessionId) {
  if (!sessionId) return [];
  const uid = await resolveAuthenticatedUserId();
  if (!uid) return [];

  const { data, error } = await supabase
    .from('ClientsSERVEX_Chat_Messages')
    .select('id, seq, sender, role, message_type, content, rendered_payload, storage_pointer, catalog_name, created_at')
    .eq('session_id', sessionId)
    .eq('user_id', uid)
    .order('seq', { ascending: true });

  if (error || !Array.isArray(data)) {
    console.warn('[-] Advertencia cargando mensajes de ClientsSERVEX_Chat_Messages:', error);
    return [];
  }

  const syncedMap = new Map();
  const hydratedMessages = await Promise.all(
    data.map(async (row, idx) => {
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

/**
 * Sincroniza de forma incremental (solo mensajes nuevos o modificados) los mensajes
 * del chat actual hacia `ClientsSERVEX_Chat_Sessions` y `ClientsSERVEX_Chat_Messages`.
 */
async function _executeIncrementalSync(formattedMessages, catalogName = null, explicitSessionId = undefined) {
  if (!Array.isArray(formattedMessages) || formattedMessages.length === 0) return null;
  const uid = await resolveAuthenticatedUserId();
  if (!uid) return null;

  const cleanCatalog =
    catalogName && catalogName !== 'General Process' && catalogName !== 'General Process.xml'
      ? catalogName
      : null;

  let sessionId = explicitSessionId !== undefined ? explicitSessionId : getActiveChatSessionIdSync();
  if (!sessionId) {
    const firstUserMsg = formattedMessages.find((m) => m.from === 'user' && (m.text || m.content));
    const initialTitle = firstUserMsg
      ? String(firstUserMsg.text || firstUserMsg.content).replace(/\s+/g, ' ').trim().slice(0, 64)
      : cleanCatalog
        ? `Sesión · ${cleanCatalog}`
        : 'Nueva conversación con Alysa';

    const created = await createChatSession({
      title: initialTitle,
      catalogName: cleanCatalog
    });
    if (!created?.id) return null;
    sessionId = created.id;
  }

  let syncedMap = _syncedMapBySession.get(sessionId);
  if (!syncedMap) {
    // Hidratar mapa de claves existentes para esta sesión antes de insertar (previene duplicados tras refresh F5)
    syncedMap = new Map();
    const { data: existingRows } = await supabase
      .from('ClientsSERVEX_Chat_Messages')
      .select('id, content, rendered_payload')
      .eq('session_id', sessionId)
      .eq('user_id', uid);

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
    const sender = m.from === 'user' ? 'user' : m.from === 'tool' ? 'tool' : m.from === 'system' ? 'system' : 'bot';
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
    const { data: inserted, error: insErr } = await supabase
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
      console.warn('[-] Advertencia insertando en ClientsSERVEX_Chat_Messages:', insErr);
    }
  }

  for (const upd of rowsToUpdate) {
    const { error: updErr } = await supabase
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
    }
  }

  if (didMutate) {
    notifySidebarSessionsUpdated({ action: 'synced', sessionId });
  }

  return sessionId;
}

/**
 * Cola debounced (350ms) por pestaña para sincronizar conversaciones sin ráfagas de escrituras.
 * Captura el `sessionId` exacto en el instante en que ocurre el cambio para evitar cruces
 * si el usuario presiona "Nuevo chat" o cambia de conversación inmediatamente después.
 */
export function scheduleSyncChatSession(formattedMessages, catalogName = null) {
  if (typeof window === 'undefined' || !Array.isArray(formattedMessages) || formattedMessages.length === 0) {
    return;
  }
  const capturedSessionId = getActiveChatSessionIdSync();
  const timerKey = capturedSessionId || '__new_session__';
  const prevTask = _pendingSyncTasks.get(timerKey);
  if (prevTask?.timerId) {
    clearTimeout(prevTask.timerId);
  }
  const snapshotMsgs = formattedMessages.slice();
  const timerId = setTimeout(() => {
    _pendingSyncTasks.delete(timerKey);
    const prev = _inFlightSyncs.get(timerKey) || Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(() => _executeIncrementalSync(snapshotMsgs, catalogName, capturedSessionId))
      .catch(() => {});
    _inFlightSyncs.set(timerKey, next);
  }, 350);

  _pendingSyncTasks.set(timerKey, {
    timerId,
    messages: snapshotMsgs,
    catalogName,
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
  for (const [timerKey, task] of entries) {
    if (task?.timerId) clearTimeout(task.timerId);
    const prev = _inFlightSyncs.get(timerKey) || Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(() => _executeIncrementalSync(task.messages, task.catalogName, task.explicitSessionId))
      .catch(() => {});
    _inFlightSyncs.set(timerKey, next);
    promises.push(next);
  }

  for (const inflight of _inFlightSyncs.values()) {
    promises.push(inflight.catch(() => {}));
  }

  if (promises.length > 0) {
    await Promise.allSettled(promises);
  }
}

export async function renameChatSession(sessionId, newTitle) {
  const uid = await resolveAuthenticatedUserId();
  if (!uid || !sessionId || !String(newTitle || '').trim()) return false;
  const cleanTitle = String(newTitle).trim().slice(0, 120);
  const { error } = await supabase
    .from('ClientsSERVEX_Chat_Sessions')
    .update({ title: cleanTitle })
    .eq('id', sessionId)
    .eq('user_id', uid);

  if (!error) {
    notifySidebarSessionsUpdated({ action: 'renamed', sessionId, title: cleanTitle });
    return true;
  }
  return false;
}

export async function togglePinChatSession(sessionId, pinned) {
  const uid = await resolveAuthenticatedUserId();
  if (!uid || !sessionId) return false;
  const { error } = await supabase
    .from('ClientsSERVEX_Chat_Sessions')
    .update({ pinned: Boolean(pinned) })
    .eq('id', sessionId)
    .eq('user_id', uid);

  if (!error) {
    notifySidebarSessionsUpdated({ action: 'pinned', sessionId, pinned: Boolean(pinned) });
    return true;
  }
  return false;
}

export async function deleteChatSession(sessionId) {
  const uid = await resolveAuthenticatedUserId();
  if (!uid || !sessionId) return false;
  const { error } = await supabase
    .from('ClientsSERVEX_Chat_Sessions')
    .delete()
    .eq('id', sessionId)
    .eq('user_id', uid);

  if (!error) {
    _syncedMapBySession.delete(sessionId);
    if (getActiveChatSessionIdSync() === sessionId) {
      setActiveChatSessionIdSync(null);
    }
    notifySidebarSessionsUpdated({ action: 'deleted', sessionId });
    return true;
  }
  return false;
}
