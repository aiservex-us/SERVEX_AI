'use client';
import dynamic from 'next/dynamic';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import {
  supabase,
  getCurrentUser,
  ensureGeneralProcessBaseRecord,
  getActiveTenantKey,
  getActiveTenantKeySync,
  getActiveProcessHistoryIdSync,
  restoreProcessHistoryToWorkspace,
  resetActiveWorkspaceForNewChat
} from '../../lib/supabaseClient.js';
import {
  listChatSessions,
  loadChatSessionMessages,
  getChatSessionById,
  renameChatSession,
  togglePinChatSession,
  deleteChatSession,
  getActiveChatSessionIdSync,
  setActiveChatSessionIdSync,
  isExplicitNewChatIntentSync,
  flushPendingChatSync
} from '../../lib/chatSessionsClient.js';
import { clearLocalChatDraft } from '../../lib/chatStorageClient.js';
import { X, AlertCircle, Sparkles, Settings, RotateCcw, LogOut } from 'lucide-react';
import TeamsAgentChat from './components/comparePDF/REPORT/components/AI_contact.jsx';
import AnimatedChatBackground from './components/AnimatedChatBackground.jsx';
import MenuLateral from './components/menuLateral.jsx';
import AIReporting from './components/comparePDF/presentation_General.jsx';
import ExitPipelineModal from './components/ExitPipelineModal.jsx';
import GlobalOnboarding from '@/app/components/GlobalOnboarding.jsx';

// Carga diferida (Code-Splitting) de módulos pesados para acelerar el arranque y reducir RAM en el navegador
const XMLResultsGeneral = dynamic(() => import('../Actualizer_Excel_General/components/XML_Results_General.jsx'), { ssr: false });
const CatalogEditorGeneral = dynamic(() => import('../Actualizer_Excel_General/components/Catalog_Editor_General.jsx'), { ssr: false });
const ChatPriceListMatcher = dynamic(() => import('../Actualizer_Excel_General/components/ChatPriceListMatcher.jsx'), { ssr: false });
const XMLActualizerViewer = dynamic(() => import('../Actualizer_Excel_General/components/XML_Actualizer_Viewer.jsx'), { ssr: false });
const ImportCETXml = dynamic(() => import('../Actualizer_Excel_General/components/IncertDataExcel/incertXML_excel'), { ssr: false });
const ViewportGraphics = dynamic(() => import('./components/comparePDF/aiReporting/compnents/ViewportGraphics.jsx'), { ssr: false });
const Dashboard = dynamic(() => import('./components/perceo_XML_MASTER_post_prcess.jsx'), { ssr: false });
const PriceProduct = dynamic(() => import('./components/perceo_XML_MASTER_pre_prosses.jsx'), { ssr: false });
const CatalogParser = dynamic(() => import('./components/PDFsection.jsx'), { ssr: false });
const Csvs = dynamic(() => import('./components/comparePDF/csvs.jsx'), { ssr: false });
const Csvs_updated = dynamic(() => import('./components/comparePDF/csvs_updated.jsx'), { ssr: false });
const PrecentMain = dynamic(() => import('./components/PrecentMain.jsx'), { ssr: false });
const UploadFileCmpare = dynamic(() => import('./components/comparePDF/IncertData/components/EJECUTOR.jsx'), { ssr: false });
const Compare = dynamic(() => import('./components/comparePDF/UploadFileCmpare.jsx'), { ssr: false });
const Responce_ai = dynamic(() => import('./components/comparePDF/REPORT_SUPABASE_AI.jsx'), { ssr: false });
const Report = dynamic(() => import('./components/comparePDF/REPORT/dashboard.jsx'), { ssr: false });
const IncertDelete = dynamic(() => import('./components/comparePDF/IncertData/Incert_data.jsx'), { ssr: false });
const DeleteData = dynamic(() => import('./components/comparePDF/IncertData/components/delete_data'), { ssr: false });
const CETComparator = dynamic(() => import('../Actualizer_Excel_General/components/CET_Comparator.jsx'), { ssr: false });
const ProcessGridHistory = dynamic(() => import('./components/ProcessGridHistory.jsx'), { ssr: false });

const ENFORCE_AUTH = String(process.env.NEXT_PUBLIC_ENFORCE_AUTH || 'false').toLowerCase() === 'true';

export default function MenuInicial() {
  const [active, setActive] = useState('reporting');
  const [showExitModal, setShowExitModal] = useState(false);
  const [exitActionType, setExitActionType] = useState('exit'); // 'exit' | 'reload' | 'signout'
  const [isMobileScreen, setIsMobileScreen] = useState(false);
  const [isDarkMode, setIsDarkMode] = useState(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem('servex_theme');
        if (saved) return saved === 'dark';
      } catch (_) { }
    }
    return true;
  });
  const [activeTenant, setActiveTenant] = useState(() => getActiveTenantKeySync());
  const [chatSessions, setChatSessions] = useState([]); // Lista real desde ClientsSERVEX_Chat_Sessions
  const [isChatAuthenticated, setIsChatAuthenticated] = useState(null); // null = verificando, false = sin login, true = autenticado
  const [activeChatSessionId, setActiveChatSessionId] = useState(() => getActiveChatSessionIdSync());
  const [isLoadingChats, setIsLoadingChats] = useState(false);
  const [isSwitchingChat, setIsSwitchingChat] = useState(false);
  const [switchingChatTitle, setSwitchingChatTitle] = useState('');
  const switchSeqRef = useRef(0);
  const router = useRouter();

  const refreshChatSessions = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setIsLoadingChats(true);
    try {
      const { sessions, authenticated } = await listChatSessions({ limit: 60 });
      setIsChatAuthenticated(Boolean(authenticated));
      if (authenticated) {
        setChatSessions(sessions);
        const currentSid = getActiveChatSessionIdSync();
        if (currentSid && sessions.some((s) => s.id === currentSid)) {
          setActiveChatSessionId(currentSid);
        } else if (!currentSid && !isExplicitNewChatIntentSync() && sessions.length > 0) {
          setActiveChatSessionId(sessions[0].id);
        } else if (isExplicitNewChatIntentSync()) {
          setActiveChatSessionId(null);
        }
      } else {
        setChatSessions([]);
      }
    } catch (_) {
      // Mantener estado previo si hay error temporal de red
    } finally {
      if (!silent) setIsLoadingChats(false);
    }
  }, []);

  useEffect(() => {
    refreshChatSessions();
    const onSessionsUpdated = (e) => {
      const detail = e?.detail || {};
      if (detail.sessionId) {
        setActiveChatSessionId(detail.sessionId);
      }

      // Inserción o actualización optimista inmediata en el menú lateral (desde el primer "hola", sin parpadeo)
      if (detail.action === 'created' && detail.session?.id) {
        setIsChatAuthenticated(true);
        setChatSessions((prev) => {
          const list = Array.isArray(prev) ? prev : [];
          const withoutDup = list.filter((s) => s.id !== detail.session.id);
          return [detail.session, ...withoutDup];
        });
      } else if (detail.action === 'synced' && (detail.session?.id || detail.sessionPatch?.id)) {
        const patch = detail.session || detail.sessionPatch;
        setChatSessions((prev) => {
          const list = Array.isArray(prev) ? prev : [];
          const exists = list.some((s) => s.id === patch.id);
          if (!exists) return detail.session ? [detail.session, ...list] : list;
          return list.map((s) => (s.id === patch.id ? { ...s, ...patch } : s));
        });
      } else if (detail.action === 'deleted' && detail.sessionId) {
        setChatSessions((prev) => (Array.isArray(prev) ? prev.filter((s) => s.id !== detail.sessionId) : []));
      }

      refreshChatSessions({ silent: true });
    };
    const onPageHide = () => {
      flushPendingChatSync({ keepalive: true }).catch(() => { });
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingChatSync({ keepalive: true }).catch(() => { });
      }
    };
    window.addEventListener('chatSessionsUpdated', onSessionsUpdated);
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibilityChange);
    const { data: authSub } = supabase.auth.onAuthStateChange(() => {
      refreshChatSessions({ silent: true });
    });
    return () => {
      window.removeEventListener('chatSessionsUpdated', onSessionsUpdated);
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      authSub?.subscription?.unsubscribe?.();
    };
  }, [refreshChatSessions]);

  const handleSelectConversation = useCallback(async (conv) => {
    if (!conv?.id) return;
    const reqSeq = ++switchSeqRef.current;

    setIsProcessGridOpen(false);
    setIsCatalogEditorOpen(false);
    setIsXmlViewerOpen(false);
    setActive('reporting');
    setSwitchingChatTitle(conv.title || conv.catalogName || '');
    setIsSwitchingChat(true);

    try {
      // 1. Asegurar que la conversación anterior quede 100% guardada antes de cambiar de sesión
      await flushPendingChatSync();
      if (switchSeqRef.current !== reqSeq) return;

      setActiveChatSessionId(conv.id);
      setActiveChatSessionIdSync(conv.id, { bumpGeneration: true });

      // 2. Cargar en paralelo mensajes y metadatos actualizados de la sesión seleccionada
      const [freshMeta, loadedMessages] = await Promise.all([
        getChatSessionById(conv.id),
        loadChatSessionMessages(conv.id)
      ]);
      if (switchSeqRef.current !== reqSeq) return;

      const resolvedHistoryId = freshMeta?.historyId ?? conv.historyId ?? null;
      const resolvedCatalogName = freshMeta?.catalogName || conv.catalogName || '';

      // 3. Montar el proceso/catálogo exacto vinculado a esta conversación ANTES de renderizar el matcher
      const activeHistId = getActiveProcessHistoryIdSync();
      if (resolvedHistoryId) {
        if (Number(activeHistId) !== Number(resolvedHistoryId)) {
          await restoreProcessHistoryToWorkspace(resolvedHistoryId, {
            targetView: 'chat',
            skipChatHydration: true
          });
        }
      } else if (activeHistId) {
        await resetActiveWorkspaceForNewChat({ skipChatHydration: true });
      }
      if (switchSeqRef.current !== reqSeq) return;

      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('loadChatSession', {
            detail: {
              sessionId: conv.id,
              messages: loadedMessages,
              catalogName: resolvedCatalogName,
              historyId: resolvedHistoryId
            }
          })
        );
      }
    } finally {
      if (switchSeqRef.current === reqSeq) {
        setIsSwitchingChat(false);
      }
    }
  }, []);

  const handleNewChatSession = useCallback(async () => {
    // Guardar cualquier mensaje pendiente y borrador de proceso anterior antes de abrir un chat nuevo limpio
    // La nueva fila en ClientsSERVEX_Chat_Sessions se crea automáticamente con el primer mensaje (cero filas vacías)
    await flushPendingChatSync();
    clearLocalChatDraft();
    setIsProcessGridOpen(false);
    setIsCatalogEditorOpen(false);
    setIsXmlViewerOpen(false);
    setActive('reporting');

    setActiveChatSessionId(null);
    setActiveChatSessionIdSync(null, { bumpGeneration: true, explicitNewChat: true });

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('loadChatSession', {
          detail: {
            sessionId: null,
            messages: [],
            catalogName: '',
            historyId: null
          }
        })
      );
    }

    // Refrescar lista del menú lateral en silencio para que la conversación recién guardada aparezca de inmediato
    refreshChatSessions({ silent: true }).catch(() => { });

    // Limpiar mesa de trabajo activa (respaldando primero cualquier borrador en ClientsSERVEX_Process_History)
    await resetActiveWorkspaceForNewChat({ skipChatHydration: true });
  }, [refreshChatSessions]);

  const handleRenameConversation = useCallback(async (sessionId, newTitle) => {
    setChatSessions((prev) =>
      Array.isArray(prev) ? prev.map((c) => (c.id === sessionId ? { ...c, title: newTitle } : c)) : prev
    );
    await renameChatSession(sessionId, newTitle);
  }, []);

  const handlePinConversation = useCallback(async (sessionId, pinned) => {
    setChatSessions((prev) =>
      Array.isArray(prev) ? prev.map((c) => (c.id === sessionId ? { ...c, pinned } : c)) : prev
    );
    await togglePinChatSession(sessionId, pinned);
  }, []);

  const handleDeleteConversation = useCallback(async (sessionId) => {
    setChatSessions((prev) => (Array.isArray(prev) ? prev.filter((c) => c.id !== sessionId) : prev));
    const wasActive = activeChatSessionId === sessionId;
    await deleteChatSession(sessionId);
    if (wasActive) {
      setActiveChatSessionId(null);
      setActiveChatSessionIdSync(null, { bumpGeneration: true, explicitNewChat: true });
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('loadChatSession', {
            detail: { sessionId: null, messages: [], catalogName: '', historyId: null }
          })
        );
      }
      await resetActiveWorkspaceForNewChat({ skipChatHydration: true });
    }
  }, [activeChatSessionId]);

  // Asegurar estructura base aislada por usuario en Supabase al ingresar (el warmup único lo gestiona AI_contact)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const tKey = await getActiveTenantKey();
      if (!cancelled) setActiveTenant(tKey);
      ensureGeneralProcessBaseRecord(tKey).catch(() => { });
    })();
    return () => { cancelled = true; };
  }, []);

  const handleToggleTheme = () => {
    setIsDarkMode(prev => {
      const next = !prev;
      try {
        localStorage.setItem('servex_theme', next ? 'dark' : 'light');
      } catch (_) { }
      return next;
    });
  };

  const [isAuthenticated, setIsAuthenticated] = useState(!ENFORCE_AUTH);
  const [isLoadingAuth, setIsLoadingAuth] = useState(ENFORCE_AUTH);

  useEffect(() => {
    if (!ENFORCE_AUTH) return undefined;
    let isMounted = true;
    const checkAuth = async () => {
      try {
        const user = await getCurrentUser();
        if (!user) {
          router.replace('/login');
        } else if (isMounted) {
          setIsAuthenticated(true);
          setIsLoadingAuth(false);
        }
      } catch (err) {
        console.error('Auth verification error:', err);
        router.replace('/login');
      }
    };
    checkAuth();
    return () => {
      isMounted = false;
    };
  }, [router]);

  useEffect(() => {
    const checkMobile = () => {
      setIsMobileScreen(window.innerWidth < 700);
    };
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  // Nota: El refresco de página (F5, Ctrl+R, Cmd+R o botón ↻ del navegador) NO borra ni reinicia el proceso.
  // La purga del proceso ocurre ÚNICAMENTE cuando el usuario confirma "Descartar y Salir" en ExitPipelineModal o en DeleteData.

  // Bloqueo del botón ATRÁS (←) del navegador SOLO después de estabilizar el login OAuth y la hidratación inicial
  useEffect(() => {
    const mountedAt = Date.now();
    let isGuardArmed = false;
    let armTimer = null;

    const hasOAuthParams = () => {
      try {
        const hash = window.location.hash || '';
        const search = window.location.search || '';
        return /(?:access_token|refresh_token|provider_token|token_type)=|[?&]code=/.test(`${hash}${search}`);
      } catch (_) {
        return false;
      }
    };

    const armSentinel = () => {
      if (hasOAuthParams()) {
        // Esperar a que Supabase Auth termine de consumir y limpiar el hash/código OAuth antes de armar el centinela
        armTimer = setTimeout(armSentinel, 400);
        return;
      }
      try {
        const cleanUrl = `${window.location.pathname}${window.location.search}`;
        if (!window.history.state?.isPipelineGuard) {
          window.history.pushState(
            { ...(window.history.state || {}), isPipelineGuard: true },
            '',
            cleanUrl
          );
        }
        isGuardArmed = true;
      } catch (_) { }
    };

    // Dar ventana de gracia tras login/navegación inicial para que el usuario entre directo al chat
    armTimer = setTimeout(armSentinel, 1200);

    const handlePopState = () => {
      if (typeof window !== 'undefined' && window.__BYPASS_BEFOREUNLOAD__) {
        return;
      }
      if (!isGuardArmed || Date.now() - mountedAt < 1800 || hasOAuthParams()) {
        return;
      }

      // Bloquear retroceso re-insertando la URL limpia
      try {
        const cleanUrl = `${window.location.pathname}${window.location.search}`;
        window.history.pushState(
          { ...(window.history.state || {}), isPipelineGuard: true },
          '',
          cleanUrl
        );
      } catch (_) { }

      // Si el usuario está en Export Data Client, el botón Back del navegador vuelve al chat abierto sin abrir el modal de cierre de sesión
      if (isCatalogEditorOpenRef.current) {
        setIsCatalogEditorOpen(false);
        setActive('reporting');
        return;
      }

      setExitActionType('exit');
      setShowExitModal(true);
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      if (armTimer) clearTimeout(armTimer);
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  // Evento global para disparar la salida/recarga desde otros componentes
  useEffect(() => {
    const handleTriggerExit = (e) => {
      const action = e.detail?.action || 'exit';
      setExitActionType(action);
      setShowExitModal(true);
    };
    window.addEventListener('triggerPipelineExit', handleTriggerExit);
    return () => window.removeEventListener('triggerPipelineExit', handleTriggerExit);
  }, []);


  const [isCatalogEditorOpen, setIsCatalogEditorOpen] = useState(false);
  const [pendingMatcherPayload, setPendingMatcherPayload] = useState(null);
  const [isProcessGridOpen, setIsProcessGridOpen] = useState(false);
  const [isXmlViewerOpen, setIsXmlViewerOpen] = useState(false);
  const [isIntroDismissed, setIsIntroDismissed] = useState(true);
  const isCatalogEditorOpenRef = useRef(false);
  const hasHydratedEditorStateRef = useRef(false);

  // Restaurar Export Data Client al refrescar la página si el usuario estaba dentro
  useEffect(() => {
    try {
      if (typeof window !== 'undefined' && sessionStorage.getItem('servex_catalog_editor_open') === '1') {
        setIsCatalogEditorOpen(true);
      }
    } catch (_) { }
    hasHydratedEditorStateRef.current = true;
  }, []);

  useEffect(() => {
    const isOpen = Boolean(isCatalogEditorOpen || active === 'catalog_editor');
    isCatalogEditorOpenRef.current = isOpen;
    if (!hasHydratedEditorStateRef.current) return;
    try {
      if (typeof window !== 'undefined') {
        if (isOpen) {
          sessionStorage.setItem('servex_catalog_editor_open', '1');
        } else {
          sessionStorage.removeItem('servex_catalog_editor_open');
        }
      }
    } catch (_) { }
  }, [isCatalogEditorOpen, active]);

  useEffect(() => {
    const handleNavigate = (e) => {
      if (!e.detail) return;
      if (e.detail === 'xml_viewer' || e.detail === 'xml_actualizer_viewer') {
        setIsProcessGridOpen(false);
        setIsCatalogEditorOpen(false);
        setIsXmlViewerOpen(true);
        setActive('xml_viewer');
        return;
      }
      if (e.detail === 'process_grid') {
        setIsCatalogEditorOpen(false);
        setIsXmlViewerOpen(false);
        setIsProcessGridOpen(true);
        setActive('process_grid');
        return;
      }
      setActive(e.detail);
    };
    const handleOpenEditor = () => {
      setIsProcessGridOpen(false);
      setIsXmlViewerOpen(false);
      setIsCatalogEditorOpen(true);
    };
    const handleOpenXmlViewer = () => {
      setIsProcessGridOpen(false);
      setIsCatalogEditorOpen(false);
      setIsXmlViewerOpen(true);
      setActive('xml_viewer');
    };
    const handleFinishEditorComparison = () => {
      setIsCatalogEditorOpen(false);
      setActive('reporting');
    };
    window.addEventListener('navigateTo', handleNavigate);
    window.addEventListener('openCatalogEditor', handleOpenEditor);
    window.addEventListener('openXmlViewer', handleOpenXmlViewer);
    window.addEventListener('executeComparisonFromEditor', handleFinishEditorComparison);
    return () => {
      window.removeEventListener('navigateTo', handleNavigate);
      window.removeEventListener('openCatalogEditor', handleOpenEditor);
      window.removeEventListener('openXmlViewer', handleOpenXmlViewer);
      window.removeEventListener('executeComparisonFromEditor', handleFinishEditorComparison);
    };
  }, []);

  const handleSetActive = (id) => {
    if (id === 'catalog_editor') {
      setIsProcessGridOpen(false);
      setIsXmlViewerOpen(false);
      setIsCatalogEditorOpen(true);
      return;
    }
    if (id === 'xml_viewer' || id === 'xml_actualizer_viewer') {
      setIsProcessGridOpen(false);
      setIsCatalogEditorOpen(false);
      setIsXmlViewerOpen(true);
      setActive('xml_viewer');
      return;
    }
    if (id === 'process_grid') {
      setIsCatalogEditorOpen(false);
      setIsXmlViewerOpen(false);
      setIsProcessGridOpen(true);
      setActive('process_grid');
      return;
    }
    setActive(id);
  };

  const handleSidebarSelect = (id) => {
    if (id === 'xml_results' || id === 'catalog_editor') {
      setIsProcessGridOpen(false);
      setIsXmlViewerOpen(false);
      setIsCatalogEditorOpen(true);
      setActive('xml_results');

      if (typeof window !== 'undefined') {
        try {
          sessionStorage.setItem('init_csv_edit_on_export', 'true');
        } catch (_) { }
      }
      return;
    }

    if (id === 'xml_viewer' || id === 'xml_actualizer_viewer') {
      setIsProcessGridOpen(false);
      setIsCatalogEditorOpen(false);
      setIsXmlViewerOpen(true);
      setActive('xml_viewer');
      return;
    }

    if (id === 'process_grid') {
      setIsCatalogEditorOpen(false);
      setIsXmlViewerOpen(false);
      setIsProcessGridOpen(true);
      setActive('process_grid');
      return;
    }

    if (id === 'reporting') {
      setIsProcessGridOpen(false);
      setIsCatalogEditorOpen(false);
      setIsXmlViewerOpen(false);
      setActive('reporting');
      return;
    }

    setIsProcessGridOpen(false);
    setIsCatalogEditorOpen(false);
    setIsXmlViewerOpen(false);
    setActive(id);

    let botText = '';
    switch (id) {
      case 'dashboard':
        botText = 'Here are the XML structure and Diff results (**XML Results & Diff**):';
        break;
      case 'inbox_updated':
        botText = 'Here is the current catalog of updated products and prices (**Current Catalog**):';
        break;
      default:
        botText = `Here is the requested section (**${id}**):`;
        break;
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('globalChatMessage', {
        detail: {
          from: 'bot',
          text: botText,
          toolId: id
        }
      }));
    }
  };

  const renderViewComponent = (id) => {
    switch (id) {
      case 'dashboard': return <Dashboard isDarkMode={isDarkMode} />;
      case 'incert_delete': return <IncertDelete step="xml" isDarkMode={isDarkMode} />;
      case 'incert_wbs_csv_base': return <IncertDelete step="csv_base" isDarkMode={isDarkMode} />;
      case 'incert_wbs_csv_new': return <IncertDelete step="csv_new" isDarkMode={isDarkMode} />;
      case 'xml_results':
      case 'exportCETcsv': return <XMLResultsGeneral isDarkMode={isDarkMode} />;
      case 'chat_price_list_matcher':
        return (
          <ChatPriceListMatcher
            isDarkMode={isDarkMode}
            onOpenExportDataClient={() => {
              setPendingMatcherPayload(null);
              setIsCatalogEditorOpen(true);
            }}
          />
        );
      case 'catalog_editor': return <CatalogEditorGeneral isDarkMode={isDarkMode} initialMatcherPayload={pendingMatcherPayload} onBack={() => setIsCatalogEditorOpen(false)} />;
      case 'xml_viewer':
      case 'xml_actualizer_viewer': return <XMLActualizerViewer isDarkMode={isDarkMode} onBack={() => { setIsXmlViewerOpen(false); setActive('reporting'); }} />;
      case 'process_grid': return <ProcessGridHistory isDarkMode={isDarkMode} onBack={() => { setIsProcessGridOpen(false); setActive('reporting'); }} />;
      case 'Tasks': return <CatalogParser isDarkMode={isDarkMode} />;
      case 'inbox_updated': return <Csvs_updated isDarkMode={isDarkMode} />;
      case 'presentation': return <PrecentMain isDarkMode={isDarkMode} />;
      case 'report': return <Report isDarkMode={isDarkMode} />;
      case 'notifications': return <UploadFileCmpare isDarkMode={isDarkMode} />;
      case 'reporting': return <AIReporting isDarkMode={isDarkMode} />;
      case 'graphics': return <ViewportGraphics isDarkMode={isDarkMode} />;
      case 'compare': return <Compare isDarkMode={isDarkMode} />;
      case 'compare_cet':
      case 'compareCET': return <CETComparator isDarkMode={isDarkMode} />;
      case 'AI_reporter': return <Responce_ai isDarkMode={isDarkMode} />;
      case 'import_cet_xml': return <div className="w-full h-full overflow-y-auto"><ImportCETXml moduleName={activeTenant} isDarkMode={isDarkMode} /></div>;
      case 'delete_data': return <div className="w-full max-w-sm mx-auto mt-4"><DeleteData currentTenant={activeTenant} isDarkMode={isDarkMode} /></div>;
      default:
        return <div className="p-6 text-gray-500">View under construction</div>;
    }
  };

  const renderContent = () => {
    if (active === 'notifications' && isMobileScreen) {
      return (
        <div className="p-6 flex flex-col items-center justify-center h-full text-center bg-slate-50">
          <AlertCircle className="text-amber-500 mb-2" size={32} />
          <h3 className="text-[14px] font-bold text-slate-800 uppercase tracking-wider">Panel Locked</h3>
          <p className={"text-[12px] text-slate-500 max-w-xs mt-1"}>
            The Change Tracker section is only available for desktop (PC) environments.
          </p>
        </div>
      );
    }

    return renderViewComponent(active);
  };

  if (ENFORCE_AUTH && (isLoadingAuth || !isAuthenticated)) {
    return (
      <div className="w-full h-screen flex flex-col items-center justify-center bg-white text-slate-400 select-none">
        <div className="w-8 h-8 border-2 border-[#18181b]/20 border-t-[#18181b] rounded-full animate-spin mb-3" />
        <span className="text-xs font-medium tracking-wide text-slate-500">Verifying session...</span>
      </div>
    );
  }

  return (
    <GlobalOnboarding isDarkMode={isDarkMode}>
      <div className={`w-full h-screen overflow-hidden ${isDarkMode ? 'bg-[#09090b]' : 'bg-white'} font-sans flex flex-col m-0 p-0 min-h-0 relative transition-colors duration-500`}>

        <ExitPipelineModal
          isOpen={showExitModal}
          onClose={() => setShowExitModal(false)}
          exitType={exitActionType}
          currentTenant={activeTenant}
          isDarkMode={isDarkMode}
        />

        <main className="w-full h-full p-0 m-0 flex relative overflow-hidden flex-1 min-h-0">

          {/* --- FONDO ÓPTICO DINÁMICO ANIMADO CON BLUR Y ESTRÍAS EN TODO EL CANVAS --- */}
          <AnimatedChatBackground isDarkMode={isDarkMode} />

          {/* ── GLOBAL SPLASH MODAL ── */}
          <div
            className={`fixed inset-0 z-[9999] pointer-events-none transition-all duration-500 ease-out flex items-center justify-center bg-white/40 backdrop-blur-md ${!isIntroDismissed ? 'opacity-100' : 'opacity-0'}`}
          >
            <div className="flex items-center justify-center h-full w-full p-4 sm:p-6">
              <div className={`
            bg-white border border-slate-100 shadow-[0_20px_60px_-15px_rgba(0,0,0,0.1)] 
            rounded-3xl w-full max-w-4xl p-6 md:p-8 lg:p-12 flex flex-col lg:flex-row items-center gap-6 md:gap-10 lg:gap-16
            transition-all duration-700 ease-[cubic-bezier(0.23,1,0.32,1)] relative
            max-h-[90vh] overflow-y-auto custom-scrollbar
            ${!isIntroDismissed ? 'translate-y-0 scale-100 opacity-100 pointer-events-auto' : 'translate-y-12 scale-95 opacity-0 pointer-events-none'}
          `}>

                {/* Close Button */}
                <button
                  onClick={() => setIsIntroDismissed(true)}
                  className="absolute top-4 right-4 md:top-6 md:right-6 p-2 rounded-full text-slate-300 hover:text-slate-600 hover:bg-slate-50 transition-colors z-20"
                >
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>

                {/* Decorativos */}
                <div className="absolute top-0 right-0 w-[400px] h-[400px] bg-[#18181b]/5 rounded-full blur-3xl -translate-y-1/2 translate-x-1/3" />
                <div className="absolute bottom-0 left-0 w-[300px] h-[300px] bg-slate-500/5 rounded-full blur-3xl translate-y-1/3 -translate-x-1/3" />

                {/* Izquierda: Logo */}
                <div className="flex-1 flex flex-col items-center justify-center relative z-10">
                  <img
                    src="/alysa_lg.png"
                    alt="Logo"
                    className="w-48 md:w-64 lg:w-80 h-auto object-contain drop-shadow-2xl mb-4 md:mb-8 transition-transform duration-700 hover:scale-105"
                  />
                  <div className="text-center">
                    <h3 className="text-[#18181b] text-lg lg:text-xl font-extralight tracking-[0.25em]">
                      CET Change Development Tool
                    </h3>
                    <p className="text-slate-400 text-[9px] mt-3 font-light tracking-widest uppercase">
                      Development of new technologies · Servex transition
                    </p>
                  </div>
                </div>

                {/* Divisor vertical */}
                <div className="hidden lg:block w-px h-72 bg-gradient-to-b from-transparent via-slate-200 to-transparent relative z-10" />

                {/* Derecha: Textos */}
                <div className="flex-1 flex flex-col justify-center relative z-10">
                  <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#18181b]/5 border border-[#18181b]/10 w-fit mb-6">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#18181b] animate-pulse" />
                    <span className="text-[9px] font-bold tracking-widest text-[#18181b] uppercase">Powered by SVX</span>
                  </div>

                  <h2 className="text-xl md:text-2xl lg:text-3xl font-light text-slate-800 tracking-tight mb-4 md:mb-5 leading-tight">
                    Weeks of work.<br />
                    <strong className="font-semibold text-[#18181b]">Done in seconds.</strong>
                  </h2>

                  <p className="text-xs md:text-sm text-slate-500 leading-relaxed font-light mb-6 md:mb-8 text-justify md:text-left">
                    Through a few simple actions, our system fully automates <strong className="font-medium text-slate-700">3 weeks of manual analysis, data comparison, updating, and strict verification</strong>.
                    The entire operational lifecycle that previously took weeks is now flawlessly executed in mere seconds by <strong className="font-semibold text-slate-700">Alysa Servex Copilot</strong>.
                  </p>

                  <div className="flex flex-col gap-1 mt-auto">
                    <p className="text-[9px] text-slate-400 tracking-widest uppercase font-semibold">Proprietary Technology</p>
                    <p className="text-[10px] text-slate-500 font-light tracking-wide">Next-gen intelligence ecosystem.</p>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <MenuLateral
            active={active}
            setActive={handleSidebarSelect}
            onExit={() => {
              setExitActionType('exit');
              setShowExitModal(true);
            }}
            isDarkMode={isDarkMode}
            onToggleTheme={handleToggleTheme}
            conversations={chatSessions}
            activeConversationId={activeChatSessionId}
            isLoadingConversations={isLoadingChats}
            isAuthenticated={isChatAuthenticated}
            onSelectConversation={handleSelectConversation}
            onNewChat={handleNewChatSession}
            onRenameConversation={handleRenameConversation}
            onPinConversation={handlePinConversation}
            onDeleteConversation={handleDeleteConversation}
          />
          {/* CONTENEDOR UNIFICADO: CHAT COMPLETO O EDITOR DE MATRIZ */}
          <div className="flex flex-1 h-full w-full min-w-0 p-0 bg-transparent">
            <div className="flex flex-col w-full h-full bg-transparent overflow-hidden relative">
              {/* Body Area (Full Viewport) */}
              <div className="flex flex-1 w-full h-full min-h-0 relative z-10 overflow-hidden">
                {/* Vista Exclusiva a Pantalla Completa: Editor Interactivo de Catálogo (csv_edit_raw) */}
                {isCatalogEditorOpen && (
                  <div className="w-full h-full flex flex-col overflow-hidden z-20">
                    <CatalogEditorGeneral
                      isDarkMode={isDarkMode}
                      initialMatcherPayload={pendingMatcherPayload}
                      onBack={() => {
                        setIsCatalogEditorOpen(false);
                        setActive('reporting');
                      }}
                    />
                  </div>
                )}

                {/* Vista Exclusiva a Pantalla Completa: Grilla de Procesos & Catálogos Subidos */}
                {isProcessGridOpen && (
                  <div className="w-full h-full flex flex-col overflow-hidden z-20">
                    <ProcessGridHistory
                      isDarkMode={isDarkMode}
                      onBack={() => {
                        setIsProcessGridOpen(false);
                        setActive('reporting');
                      }}
                    />
                  </div>
                )}

                {/* Vista Exclusiva a Pantalla Completa: Visualizador XML Final & Matriz (xml_actualizer_raw) */}
                {isXmlViewerOpen && (
                  <div className="w-full h-full flex flex-col overflow-hidden z-20">
                    <XMLActualizerViewer
                      isDarkMode={isDarkMode}
                      onBack={() => {
                        setIsXmlViewerOpen(false);
                        setActive('reporting');
                      }}
                    />
                  </div>
                )}

                {/* Chat IA Principal a Pantalla Completa (Todos los módulos y herramientas se renderizan inline en el flujo del chat) */}
                <div
                  className={`h-full w-full flex flex-col flex-shrink-0 bg-transparent relative ${isCatalogEditorOpen || isProcessGridOpen || isXmlViewerOpen ? 'hidden' : 'flex'
                    }`}
                >
                  {isSwitchingChat && (
                    <div
                      className={`absolute inset-0 z-40 flex flex-col items-center justify-center p-6 backdrop-blur-md transition-opacity ${
                        isDarkMode ? 'bg-[#09090b]/95 text-zinc-100' : 'bg-white/95 text-slate-900'
                      }`}
                    >
                      <div
                        className={`flex flex-col items-center gap-3 px-6 py-5 rounded-2xl border shadow-lg max-w-sm w-full text-center ${
                          isDarkMode
                            ? 'bg-zinc-950/90 border-white/10 text-zinc-100'
                            : 'bg-white border-slate-200 text-slate-900'
                        }`}
                      >
                        <div
                          className={`w-7 h-7 rounded-full border-2 animate-spin ${
                            isDarkMode
                              ? 'border-white/20 border-t-white'
                              : 'border-slate-300 border-t-slate-900'
                          }`}
                        />
                        <div className="space-y-1 min-w-0 w-full">
                          <p className="text-xs font-semibold tracking-wide">Cargando conversación...</p>
                          {switchingChatTitle && (
                            <p className={`text-[11px] truncate ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                              {switchingChatTitle}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                  <TeamsAgentChat
                    currentSection={active}
                    onOpenToolPanel={handleSetActive}
                    isDarkMode={isDarkMode}
                    renderTool={(toolId) => renderViewComponent(toolId)}
                  />
                </div>
              </div>
            </div>
          </div>
        </main>
      </div>
    </GlobalOnboarding>
  );
}
