import { supabase, getActiveTenantKey, getActiveTenantKeySync, getActiveUserIdSync } from './supabaseClient';
import { vaultSet, vaultGet, vaultDelete } from './localVault';
import {
  scheduleSyncChatSession,
  getActiveChatSessionIdSync,
  isExplicitNewChatIntentSync,
  getChatSessionById,
  getLatestChatSession,
  loadChatSessionMessages
} from './chatSessionsClient';

export function clearLocalChatDraft() {
  if (typeof window === 'undefined') return;
  try {
    const tKey = getActiveTenantKeySync();
    vaultDelete(`chat_draft_${tKey}`).catch(() => {});
  } catch (_) {}
}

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
 * Persiste los mensajes y componentes impresos exclusivamente en las tablas dedicadas
 * `ClientsSERVEX_Chat_Sessions` + `ClientsSERVEX_Chat_Messages` (aisladas por conversación
 * y protegidas por RLS `auth.uid() = user_id`), con respaldo local aislado por sessionId.
 *
 * Ya NO escribe ni sobreescribe `ClientsSERVEX_General_Procces.general_procces_chat`
 * para evitar que una columna plana global pise o trunque conversaciones independientes.
 */
export async function saveGeneralProcessChat(messages, catalogName = 'General Process') {
  try {
    if (!messages || !Array.isArray(messages) || messages.length === 0) return;
    const formattedChat = formatChatForStorage(messages, catalogName);
    if (formattedChat.length === 0) return;

    // 1. Persistencia incremental en tiempo real hacia ClientsSERVEX_Chat_Sessions + ClientsSERVEX_Chat_Messages
    scheduleSyncChatSession(formattedChat, catalogName);

    // 2. Respaldo local aislado: por sessionId cuando existe, o borrador temporal por tenant antes de que Supabase devuelva el UUID
    if (typeof window !== 'undefined') {
      const activeSid = getActiveChatSessionIdSync();
      const tKey = getActiveTenantKeySync();
      try {
        const cachePayload = JSON.stringify({
          sessionId: activeSid || null,
          history: formattedChat,
          catalogName: catalogName && catalogName !== 'General Process' ? catalogName : ''
        });
        if (activeSid) {
          vaultSet(`chat_session_${activeSid}`, cachePayload).catch(() => {});
          vaultDelete(`chat_draft_${tKey}`).catch(() => {});
        } else {
          vaultSet(`chat_draft_${tKey}`, cachePayload).catch(() => {});
        }
      } catch (_) {}
    }
  } catch (err) {
    console.warn('[-] Advertencia persistiendo conversación en ClientsSERVEX_Chat_Sessions:', err);
  }
}

/**
 * Carga la conversación activa desde `ClientsSERVEX_Chat_Sessions` + `ClientsSERVEX_Chat_Messages`.
 * - Respeta cuando el usuario abrió explícitamente un "Nuevo chat" limpio.
 * - Si hay `activeSessionId`, hidrata esa sesión exacta y devuelve su `historyId` vinculado.
 * - Si no hay puntero local (ej. pestaña nueva), recupera la última sesión del usuario en `ClientsSERVEX_Chat_Sessions`.
 * - Solo si el usuario aún no tiene ninguna sesión en `ClientsSERVEX_Chat_Sessions`, hace fallback de solo lectura
 *   a la columna legacy `ClientsSERVEX_General_Procces.general_procces_chat`.
 */
export async function loadGeneralProcessChat() {
  if (isExplicitNewChatIntentSync()) {
    return { history: [], catalogName: '', sessionId: null, historyId: null, isLegacyFallback: false };
  }

  try {
    // 1. Intentar hidratar sesión activa en ClientsSERVEX_Chat_Sessions
    const activeSid = getActiveChatSessionIdSync();
    if (activeSid) {
      const [sessionMeta, sessionMsgs] = await Promise.all([
        getChatSessionById(activeSid),
        loadChatSessionMessages(activeSid)
      ]);
      if (sessionMeta?.id) {
        let bestMsgs = Array.isArray(sessionMsgs) ? sessionMsgs : [];
        if (bestMsgs.length === 0 && typeof window !== 'undefined') {
          try {
            const rawLocal = await vaultGet(`chat_session_${activeSid}`);
            if (rawLocal) {
              const parsed = JSON.parse(rawLocal);
              if (Array.isArray(parsed?.history) && parsed.history.length > 0) {
                bestMsgs = parsed.history;
              }
            }
          } catch (_) {}
        }
        return {
          history: bestMsgs,
          catalogName: sessionMeta.catalogName || '',
          sessionId: sessionMeta.id,
          historyId: sessionMeta.historyId ?? null,
          isLegacyFallback: false
        };
      }
    }

    // 2. Sin puntero local válido: cargar la conversación más reciente del usuario desde ClientsSERVEX_Chat_Sessions
    const latestSession = await getLatestChatSession();
    if (latestSession?.id) {
      const latestMsgs = await loadChatSessionMessages(latestSession.id);
      return {
        history: Array.isArray(latestMsgs) ? latestMsgs : [],
        catalogName: latestSession.catalogName || '',
        sessionId: latestSession.id,
        historyId: latestSession.historyId ?? null,
        isLegacyFallback: false
      };
    }

    // 2.5 Recuperar borrador local pendiente si el usuario refrescó antes de que terminara de crearse la sesión remota
    if (typeof window !== 'undefined') {
      try {
        const tKey = getActiveTenantKeySync();
        const rawDraft = await vaultGet(`chat_draft_${tKey}`);
        if (rawDraft) {
          const parsedDraft = JSON.parse(rawDraft);
          if (Array.isArray(parsedDraft?.history) && parsedDraft.history.length > 0) {
            scheduleSyncChatSession(parsedDraft.history, parsedDraft.catalogName || null);
            return {
              history: parsedDraft.history,
              catalogName: parsedDraft.catalogName || '',
              sessionId: null,
              historyId: null,
              isLegacyFallback: false
            };
          }
        }
      } catch (_) {}
    }

    // 3. Fallback legacy (solo lectura) únicamente si el usuario no tiene ninguna sesión creada en ClientsSERVEX_Chat_Sessions
    let uid = getActiveUserIdSync();
    if (!uid) {
      const { data: sessionData } = await supabase.auth.getSession().catch(() => ({ data: {} }));
      uid = sessionData?.session?.user?.id || null;
    }
    if (!uid) {
      return { history: [], catalogName: '', sessionId: null, historyId: null, isLegacyFallback: false };
    }

    const tenantKey = await getActiveTenantKey();
    const { data, error } = await supabase
      .from('ClientsSERVEX_General_Procces')
      .select('general_procces_chat, file_name, xml_name')
      .eq('company_name', tenantKey)
      .maybeSingle();

    if (error || !data) {
      return { history: [], catalogName: '', sessionId: null, historyId: null, isLegacyFallback: false };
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

    return {
      history: dbHistory,
      catalogName: data.file_name || data.xml_name || '',
      sessionId: null,
      historyId: null,
      isLegacyFallback: dbHistory.length > 0
    };
  } catch (err) {
    console.warn('[-] Advertencia cargando conversación desde ClientsSERVEX_Chat_Sessions:', err);
    return { history: [], catalogName: '', sessionId: null, historyId: null, isLegacyFallback: false };
  }
}
