import { supabase, upsertGeneralProcessRecord, getActiveTenantKey, getActiveTenantKeySync, getActiveUserIdSync } from './supabaseClient';
import { vaultSet, vaultGet } from './localVault';
import { scheduleSyncChatSession } from './chatSessionsClient';

function stripChatEmojis(str) {
  if (!str || typeof str !== 'string') return str || '';
  return str
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B50}\u{200D}\u{FE0F}]/gu, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function sanitizeSummaryForChatJson(summaryObj) {
  if (!summaryObj || typeof summaryObj !== 'object') return summaryObj;
  const clean = { ...summaryObj };
  // Excluir strings masivos de varios MB (xml_raw / csv_raw) del JSONB del chat para garantizar que PostgREST siempre persista todos los componentes
  delete clean.xml_raw;
  delete clean.csv_raw;
  delete clean.XM_CET_import;
  return clean;
}

/**
 * Sanitiza y serializa el historial de chat para almacenarlo en formato JSON/JSONB
 * en la columna 'general_procces_chat' de la tabla 'ClientsSERVEX_General_Procces'.
 */
export function formatChatForStorage(messages, catalogName = 'General Process') {
  if (!Array.isArray(messages)) return [];

  return messages
    .filter(
      (m) =>
        m &&
        (m.text ||
          m.content ||
          m.isXmlUpload ||
          m.isCsvUpload ||
          m.isProcessingConsole ||
          m.uploadSummary ||
          m.comparisonReport ||
          m.isXmlSuccess ||
          m.xmlDownloadAvailable ||
          m.showDownloadCard ||
          m.toolId ||
          m.staged_result ||
          m.inspection_report ||
          m.catalog_data)
    )
    .map((m, idx) => {
      const isUser = m.from === 'user' || m.role === 'user';
      const role = isUser ? 'user' : m.from === 'bot' || m.role === 'assistant' ? 'assistant' : m.role || 'system';
      const from = isUser ? 'user' : m.from === 'tool' ? 'tool' : 'bot';
      const rawText = typeof m.text === 'string' ? m.text : typeof m.content === 'string' ? m.content : '';
      const text = stripChatEmojis(rawText);

      const entry = {
        id: m.id || `msg-${idx}-${from}`,
        from,
        role,
        text,
        content: text,
        time: m.time || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        timestamp: m.timestamp || new Date().toISOString(),
        catalog: m.catalog || m.fileName || catalogName || 'General Process.xml'
      };

      if (m.isXmlUpload) {
        entry.isXmlUpload = true;
        entry.fileName = m.fileName;
        entry.fileSizeKb = m.fileSizeKb;
        entry.uploadStatus = m.uploadStatus === 'uploading' ? 'completed' : m.uploadStatus || 'completed';
      }
      if (m.isCsvUpload) {
        entry.isCsvUpload = true;
        entry.fileName = m.fileName;
        entry.fileSizeKb = m.fileSizeKb;
        entry.uploadStatus = m.uploadStatus === 'uploading' ? 'completed' : m.uploadStatus || 'completed';
      }
      if (m.isProcessingConsole) {
        entry.isProcessingConsole = true;
        entry.processFileName = m.processFileName;
        entry.processCompleted = true;
        if (m.processSummary) {
          entry.processSummary = sanitizeSummaryForChatJson(m.processSummary);
        }
      }
      if (m.toolId) entry.toolId = m.toolId;
      if (m.staged_result) entry.staged_result = m.staged_result;
      if (m.inspection_report) entry.inspection_report = m.inspection_report;
      if (m.catalog_data) entry.catalog_data = m.catalog_data;
      if (m.uploadSummary) entry.uploadSummary = sanitizeSummaryForChatJson(m.uploadSummary);
      if (m.comparisonReport) {
        const cleanComp = { ...m.comparisonReport };
        if (typeof cleanComp.ai_explanation === 'string') {
          cleanComp.ai_explanation = stripChatEmojis(cleanComp.ai_explanation);
        }
        entry.comparisonReport = cleanComp;
      }
      if (m.isXmlInjected !== undefined) entry.isXmlInjected = Boolean(m.isXmlInjected);
      if (m.isXmlSuccess) entry.isXmlSuccess = true;
      if (m.xmlDownloadAvailable) entry.xmlDownloadAvailable = true;
      if (m.can_commit !== undefined) entry.can_commit = Boolean(m.can_commit);
      if (m.needs_upload !== undefined) entry.needs_upload = Boolean(m.needs_upload);
      if (m.committed !== undefined) entry.committed = Boolean(m.committed);
      if (m.showDownloadCard) entry.showDownloadCard = true;

      return entry;
    });
}

/**
 * Persiste de forma inmediata e inmutable el chat en la columna 'general_procces_chat'
 * de la tabla 'ClientsSERVEX_General_Procces' en Supabase y en caché local sincrónico
 * para que un refresh de página restaure el 100% de los componentes al instante.
 */
export async function saveGeneralProcessChat(messages, catalogName = 'General Process') {
  try {
    if (!messages || !Array.isArray(messages)) return;
    const formattedChat = formatChatForStorage(messages, catalogName);
    const syncTenant = getActiveTenantKeySync();

    // Persistencia incremental en tiempo real hacia ClientsSERVEX_Chat_Sessions + ClientsSERVEX_Chat_Messages (RLS auth.uid() = user_id)
    scheduleSyncChatSession(formattedChat, catalogName);

    // Respaldo rápido: IndexedDB para historiales grandes (>250 KB) y sessionStorage/localStorage solo para cargas ligeras
    if (typeof window !== 'undefined') {
      try {
        const cachePayload = JSON.stringify({
          history: formattedChat,
          catalogName: catalogName && catalogName !== 'General Process' ? catalogName : ''
        });
        vaultSet(`chat_history_${syncTenant}`, cachePayload).catch(() => {});
        if (cachePayload.length < 250_000) {
          sessionStorage.setItem(`general_procces_chat_${syncTenant}`, cachePayload);
          localStorage.setItem(`chat_history_${syncTenant}`, cachePayload);
        } else {
          sessionStorage.removeItem(`general_procces_chat_${syncTenant}`);
          localStorage.removeItem(`chat_history_${syncTenant}`);
        }
      } catch (_) {}
    }

    const tenantKey = await getActiveTenantKey();
    if (typeof window !== 'undefined' && tenantKey !== syncTenant) {
      try {
        const cachePayload = JSON.stringify({
          history: formattedChat,
          catalogName: catalogName && catalogName !== 'General Process' ? catalogName : ''
        });
        vaultSet(`chat_history_${tenantKey}`, cachePayload).catch(() => {});
        if (cachePayload.length < 250_000) {
          sessionStorage.setItem(`general_procces_chat_${tenantKey}`, cachePayload);
          localStorage.setItem(`chat_history_${tenantKey}`, cachePayload);
        }
      } catch (_) {}
    }

    let uid = getActiveUserIdSync();
    if (!uid) {
      const { data: sessionData } = await supabase.auth.getSession().catch(() => ({ data: {} }));
      uid = sessionData?.session?.user?.id || null;
    }

    const payload = {
      company_name: tenantKey,
      general_procces_chat: formattedChat
    };
    if (uid) payload.user_id = uid;
    if (catalogName && catalogName !== 'General Process') {
      payload.file_name = catalogName;
      payload.xml_name = catalogName.replace(/\.xml$/i, '');
    }

    const updateObj = { general_procces_chat: formattedChat };
    if (payload.file_name) {
      updateObj.file_name = payload.file_name;
      updateObj.xml_name = payload.xml_name;
    }
    const { data: updatedRows, error } = await supabase
      .from('ClientsSERVEX_General_Procces')
      .update(updateObj)
      .eq('company_name', tenantKey)
      .select('id');

    if (error || !updatedRows || updatedRows.length === 0) {
      await upsertGeneralProcessRecord(payload, tenantKey);
    }
  } catch (err) {
    console.warn('[-] Advertencia persistiendo general_procces_chat en Supabase:', err);
  }
}

/**
 * Obtiene el historial de chat almacenado en 'general_procces_chat' para el usuario/tenant actual,
 * combinando respaldo sincrónico de sesión y base de datos para preservar todos los componentes al refrescar.
 */
export async function loadGeneralProcessChat() {
  let localHistory = [];
  let localCatalogName = '';
  const syncTenant = getActiveTenantKeySync();

  if (typeof window !== 'undefined') {
    try {
      const rawLocal =
        sessionStorage.getItem(`general_procces_chat_${syncTenant}`) ||
        localStorage.getItem(`chat_history_${syncTenant}`) ||
        (await vaultGet(`chat_history_${syncTenant}`));
      if (rawLocal) {
        const parsed = JSON.parse(rawLocal);
        if (Array.isArray(parsed?.history)) {
          localHistory = parsed.history;
          localCatalogName = parsed.catalogName || '';
        }
      }
    } catch (_) {}
  }

  try {
    const tenantKey = await getActiveTenantKey();
    if (typeof window !== 'undefined' && tenantKey !== syncTenant && localHistory.length === 0) {
      try {
        const rawLocal =
          sessionStorage.getItem(`general_procces_chat_${tenantKey}`) ||
          localStorage.getItem(`chat_history_${tenantKey}`) ||
          (await vaultGet(`chat_history_${tenantKey}`));
        if (rawLocal) {
          const parsed = JSON.parse(rawLocal);
          if (Array.isArray(parsed?.history)) {
            localHistory = parsed.history;
            localCatalogName = parsed.catalogName || '';
          }
        }
      } catch (_) {}
    }

    const { data, error } = await supabase
      .from('ClientsSERVEX_General_Procces')
      .select('general_procces_chat, file_name, xml_name')
      .eq('company_name', tenantKey)
      .maybeSingle();

    if (error || !data) {
      return { history: localHistory, catalogName: localCatalogName };
    }

    let dbHistory = [];
    if (Array.isArray(data.general_procces_chat)) {
      dbHistory = data.general_procces_chat;
    } else if (
      data.general_procces_chat &&
      typeof data.general_procces_chat === 'object' &&
      Array.isArray(data.general_procces_chat.messages)
    ) {
      dbHistory = data.general_procces_chat.messages;
    }

    const catalogName = data.file_name || data.xml_name || localCatalogName || '';
    // Si el respaldo local de esta sesión tiene más componentes recientes que la BD (por refresh inmediato), priorizar el más completo
    const bestHistory = localHistory.length > dbHistory.length ? localHistory : dbHistory;
    if (localHistory.length > dbHistory.length && bestHistory.length > 0) {
      saveGeneralProcessChat(bestHistory, catalogName || 'General Process.xml').catch(() => {});
    }
    return { history: bestHistory, catalogName };
  } catch (err) {
    console.warn('[-] Advertencia cargando general_procces_chat:', err);
    return { history: localHistory, catalogName: localCatalogName };
  }
}
