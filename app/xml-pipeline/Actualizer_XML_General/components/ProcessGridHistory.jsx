'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  ArrowUpRight,
  LayoutGrid,
  Database,
  History,
  FileCode2,
  Search,
  RefreshCw,
  Sparkles,
  Clock,
  CheckCircle2,
  Table,
  Download,
  RotateCcw,
  Trash2,
  X,
  FileSpreadsheet,
  MessageSquare,
  ShieldCheck,
  User,
  Phone,
  MapPin,
  Briefcase
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import Topography from '@/app/components/Topography';
import {
  supabase,
  getActiveTenantKey,
  getBaseTenantKey,
  getActiveUserIdSync,
  setActiveProcessHistoryIdSync,
  getActiveProcessHistoryIdSync,
  resolveStorageContent,
  restoreProcessHistoryToWorkspace
} from '@/app/lib/supabaseClient';
import {
  flushPendingChatSync,
  findChatSessionByHistoryId,
  loadChatSessionMessages,
  setActiveChatSessionIdSync
} from '@/app/lib/chatSessionsClient';

const CATALOG_TOPO_PRESETS = [
  { originX: -28.5, originZ: 14.2, morphOffset: 1.2, elevation: 0.65, tilt: 85, scale: 0.78, direction: 'left' },
  { originX: 42.8, originZ: -19.6, morphOffset: 4.8, elevation: 0.42, tilt: 72, scale: 1.05, direction: 'right' },
  { originX: 8.4, originZ: 65.1, morphOffset: 8.5, elevation: 0.54, tilt: 90, scale: 0.9, direction: 'forward' },
  { originX: -14.2, originZ: -36.4, morphOffset: 3.1, elevation: 0.58, tilt: 78, scale: 0.86, direction: 'backward' },
  { originX: 31.6, originZ: 28.9, morphOffset: 6.4, elevation: 0.48, tilt: 82, scale: 0.96, direction: 'left' },
  { originX: -41.0, originZ: 52.3, morphOffset: 2.3, elevation: 0.61, tilt: 75, scale: 0.84, direction: 'right' }
];

function CatalogTopographyCard({ proc, index, onSelect, isDarkMode = true }) {
  const [isHovered, setIsHovered] = useState(false);
  const [isVisible, setIsVisible] = useState(true);
  const cardRef = useRef(null);

  useEffect(() => {
    const el = cardRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]) {
          setIsVisible(entries[0].isIntersecting);
        }
      },
      { rootMargin: '120px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const preset = CATALOG_TOPO_PRESETS[index % CATALOG_TOPO_PRESETS.length];
  const offsetSeed = Math.floor(index / CATALOG_TOPO_PRESETS.length) * 11.7;

  return (
    <button
      ref={cardRef}
      type="button"
      onClick={() => onSelect(proc.id)}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      title={`${proc.fileName} — ${proc.shortStatus}`}
      className={`group relative h-[220px] sm:h-[245px] lg:h-[260px] w-full min-w-0 flex flex-col justify-between p-5 sm:p-6 transition-all duration-500 overflow-hidden cursor-pointer text-left rounded-none ${
        isDarkMode
          ? 'bg-[#09090b] shadow-[0_16px_38px_rgba(0,0,0,0.22)]'
          : 'bg-white border border-slate-200/90 shadow-[0_10px_28px_rgba(15,23,42,0.08)] hover:border-slate-300'
      }`}
    >
      {/* Ángulos esquineros arquitectónicos (idénticos al Home) */}
      <span
        className={`absolute top-0 left-0 w-3 h-3 border-t border-l transition-colors duration-300 pointer-events-none z-30 ${
          isDarkMode
            ? isHovered ? 'border-white' : 'border-white/50'
            : isHovered ? 'border-slate-900' : 'border-slate-400/70'
        }`}
      />
      <span
        className={`absolute top-0 right-0 w-3 h-3 border-t border-r transition-colors duration-300 pointer-events-none z-30 ${
          isDarkMode
            ? isHovered ? 'border-white' : 'border-white/50'
            : isHovered ? 'border-slate-900' : 'border-slate-400/70'
        }`}
      />
      <span
        className={`absolute bottom-0 left-0 w-3 h-3 border-b border-l transition-colors duration-300 pointer-events-none z-30 ${
          isDarkMode
            ? isHovered ? 'border-white' : 'border-white/50'
            : isHovered ? 'border-slate-900' : 'border-slate-400/70'
        }`}
      />
      <span
        className={`absolute bottom-0 right-0 w-3 h-3 border-b border-r transition-colors duration-300 pointer-events-none z-30 ${
          isDarkMode
            ? isHovered ? 'border-white' : 'border-white/50'
            : isHovered ? 'border-slate-900' : 'border-slate-400/70'
        }`}
      />

      {/* Fondo topográfico liviano SVG en reposo + Topography WebGL SOLO bajo hover (máx. 1 contexto WebGL en toda la galería) */}
      <div
        className={`absolute inset-0 z-0 pointer-events-none transition-all duration-700 ease-out filter ${
          isHovered
            ? isDarkMode
              ? 'opacity-100 brightness-135 contrast-115'
              : 'opacity-85'
            : isDarkMode
              ? 'opacity-65 brightness-100 contrast-100'
              : 'opacity-45'
        }`}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 320 220"
          preserveAspectRatio="none"
          className={`absolute inset-0 w-full h-full ${isDarkMode ? 'opacity-35' : 'opacity-25'}`}
        >
          <g
            fill="none"
            stroke={isDarkMode ? '#ffffff' : '#0f172a'}
            strokeWidth="0.7"
            transform={`translate(${(index % 4) * -12}, ${(index % 3) * -8})`}
          >
            <path d="M-20 40 Q 80 12, 170 46 T 360 36" opacity="0.22" />
            <path d="M-20 68 Q 95 34, 185 72 T 360 62" opacity="0.30" />
            <path d="M-20 98 Q 105 62, 195 102 T 360 92" opacity="0.38" />
            <path d="M-20 128 Q 90 96, 188 134 T 360 122" opacity="0.46" />
            <path d="M-20 158 Q 112 126, 204 162 T 360 152" opacity="0.34" />
            <path d="M-20 186 Q 100 160, 196 190 T 360 180" opacity="0.24" />
          </g>
        </svg>
        {isVisible && isHovered && (
          <Topography
            key={`catalog-topo-${proc.id}-${isDarkMode ? 'dark' : 'light'}`}
            color={isDarkMode ? '#ffffff' : '#0f172a'}
            lineCount={9}
            lineWidth={0.9}
            elevation={preset.elevation}
            foreground={0.2}
            tilt={preset.tilt}
            speed={0.16}
            direction={preset.direction}
            originX={preset.originX + offsetSeed}
            originZ={preset.originZ - offsetSeed}
            morphOffset={preset.morphOffset + (index % 5) * 0.4}
            glow={0.7}
            depthOfField={0}
            fog={0.02}
            hoverEffect="lift"
            clickEffect="peak"
            majorLines={false}
            scale={preset.scale}
            detail={0.12}
            morph={0.18}
            brightness={1.25}
            opacity={0.98}
            mouseInteraction={true}
            markers="none"
            lightMode={!isDarkMode}
            className="w-full h-full"
          />
        )}
      </div>

      {/* Velo degradado inferior para perfecta legibilidad */}
      <div
        className={`absolute inset-0 pointer-events-none z-10 bg-gradient-to-t ${
          isDarkMode
            ? 'from-[#09090b] via-[#09090b]/45 to-transparent'
            : 'from-white via-white/55 to-transparent'
        }`}
      />

      {/* Placard Superior: Estado y affordance de apertura */}
      <div className="relative z-20 flex items-center justify-between gap-2 w-full">
        <span
          className={`text-[9.5px] font-mono font-bold uppercase tracking-widest px-2 py-0.5 rounded-none border inline-flex items-center gap-1.5 transition-colors duration-300 ${
            isDarkMode
              ? proc.isCompleted
                ? 'bg-white text-zinc-950 border-white'
                : isHovered
                ? 'bg-black/70 text-white border-white/50'
                : 'bg-black/55 text-white/85 border-white/25'
              : proc.isCompleted
                ? 'bg-slate-900 text-white border-slate-900'
                : isHovered
                ? 'bg-slate-800 text-white border-slate-800'
                : 'bg-slate-100 text-slate-800 border-slate-300'
          }`}
        >
          {proc.isCompleted ? <CheckCircle2 size={10} /> : <Clock size={10} />}
          <span>{proc.shortStatus}</span>
        </span>

        <div className="flex items-center gap-2 shrink-0">
          {proc.isCurrentActive && (
            <span
              className={`text-[9px] font-mono tracking-widest uppercase transition-colors duration-300 ${
                isDarkMode
                  ? isHovered ? 'text-white/95' : 'text-white/60'
                  : isHovered ? 'text-slate-900' : 'text-slate-600'
              }`}
            >
              Activa
            </span>
          )}
          <ArrowUpRight
            size={14}
            className={`transition-all duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 ${
              isDarkMode
                ? isHovered ? 'text-white' : 'text-white/55'
                : isHovered ? 'text-slate-900' : 'text-slate-500'
            }`}
          />
        </div>
      </div>

      {/* Placard Inferior: Nombre del Catálogo */}
      <div className="relative z-20 min-w-0 w-full">
        <h3 className={`text-[15px] sm:text-base font-mono tracking-tight leading-snug truncate ${isDarkMode ? 'font-light text-white' : 'font-medium text-slate-900'}`}>
          {proc.fileName}
        </h3>
      </div>
    </button>
  );
}

export default function ProcessGridHistory({ isDarkMode = true, onBack }) {
  const [searchTerm, setSearchTerm] = useState('');
  const [activeTab, setActiveTab] = useState('all'); // 'all' | 'completed' | 'in_progress' | 'timeline'
  const [loading, setLoading] = useState(true);
  const [historyRecords, setHistoryRecords] = useState([]);
  const [liveSessionRecord, setLiveSessionRecord] = useState(null);
  const [selectedProcessId, setSelectedProcessId] = useState(null);
  const [detailTabByProcess, setDetailTabByProcess] = useState({}); // { [id]: 'schema' | 'audit' | 'chat' | 'events' }
  const [restoringId, setRestoringId] = useState(null);
  const [openingTabId, setOpeningTabId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [downloadingKey, setDownloadingKey] = useState(null);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [userProfile, setUserProfile] = useState(null);
  const PAGE_SIZE = 30;

  const fetchGridData = useCallback(async () => {
    setLoading(true);
    try {
      const tenantKey = await getActiveTenantKey();
      let userId = getActiveUserIdSync();
      let userEmail = '';
      let userAvatarFallback = '';
      try {
        const { data: sData } = await supabase.auth.getSession().catch(() => ({ data: {} }));
        if (!userId) userId = sData?.session?.user?.id || null;
        userEmail = sData?.session?.user?.email || '';
        userAvatarFallback = sData?.session?.user?.user_metadata?.avatar_url || '';
      } catch (_) {}

      // 0. Consultar ficha de perfil del usuario en AI_Users
      if (userId) {
        try {
          const { data: profileRow } = await supabase
            .from('AI_Users')
            .select('user_personal_data, user_personal_data_complete')
            .eq('user_id', userId)
            .order('id', { ascending: false })
            .limit(1)
            .maybeSingle();
          if (profileRow) {
            const rawBase = profileRow.user_personal_data;
            const rawComp = profileRow.user_personal_data_complete;
            const pBase = typeof rawBase === 'string' ? JSON.parse(rawBase) : (rawBase || {});
            const pComp = typeof rawComp === 'string' ? JSON.parse(rawComp) : (rawComp || {});
            const resolvedPhoto =
              pComp.fotoBase64 ||
              pComp.foto ||
              pComp.avatar ||
              pComp.avatar_url ||
              pBase.fotoBase64 ||
              userAvatarFallback ||
              '';
            setUserProfile({
              nombre: pBase.nombre || '',
              cargo: pBase.cargo || '',
              funcion: pBase.funcion || pComp.descripcion || '',
              delegadoPor: pBase.delegado_por || '',
              comentarios: pBase.comentarios || '',
              telefono: pComp.telefono || '',
              ubicacion: pComp.ubicacion || '',
              fotoBase64: resolvedPhoto,
              email: userEmail,
            });
          } else if (userEmail || userAvatarFallback) {
            setUserProfile({
              nombre: '',
              cargo: '',
              funcion: '',
              delegadoPor: '',
              comentarios: '',
              telefono: '',
              ubicacion: '',
              fotoBase64: userAvatarFallback,
              email: userEmail,
            });
          }
        } catch (_) {}
      }

      // 1. Consultar metadatos ligeros del historial con paginación (PAGE_SIZE + 1 para saber si hay más páginas)
      let historyList = [];
      if (userId) {
        const { data: histData, error: histErr } = await supabase
          .from('ClientsSERVEX_Process_History')
          .select(
            'id, created_at, updated_at, user_id, company_name, process_status, current_phase, phase_label, file_name, xml_name, storage_url, xml_structure_context, audit_report_json, audit_summary_markdown1, seguimiento_client'
          )
          .eq('user_id', userId)
          .order('id', { ascending: false })
          .range(0, PAGE_SIZE);

        if (!histErr && Array.isArray(histData)) {
          setHasMoreHistory(histData.length > PAGE_SIZE);
          historyList = histData.slice(0, PAGE_SIZE);
        } else {
          setHasMoreHistory(false);
        }
      }

      // 2. Consultar metadatos ligeros de la sesión activa en ClientsSERVEX_General_Procces (SIN descargar xml_raw ni CSVs pesados)
      const { data: liveData } = await supabase
        .from('ClientsSERVEX_General_Procces')
        .select(
          'id, company_name, file_name, xml_name, xml_structure_context, audit_report_json, audit_summary_markdown1, seguimiento_client, created_at'
        )
        .eq('company_name', tenantKey)
        .order('id', { ascending: false })
        .limit(1)
        .maybeSingle();

      setLiveSessionRecord(liveData || null);

      const liveHasCatalog = Boolean(
        liveData &&
          (liveData.file_name ||
            liveData.xml_name ||
            liveData.xml_structure_context ||
            liveData.audit_report_json)
      );

      // Fallback en memoria si aún no hay filas en ClientsSERVEX_Process_History pero hay sesión activa
      if (historyList.length === 0 && liveHasCatalog) {
        const inferredPhase = liveData.audit_report_json ? 3 : 1;
        historyList = [
          {
            ...liveData,
            id: liveData.id || 1,
            current_phase: inferredPhase,
            process_status: `phase_${inferredPhase}`,
            phase_label:
              inferredPhase === 3
                ? 'Fase 3: Auditoría Comparativa IA'
                : 'Fase 1: Catálogo XML Ingerido',
            isLiveFallback: true
          }
        ];
      }

      setHistoryRecords(historyList);
    } catch (err) {
      console.warn('Error loading ProcessGridHistory:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedProcessId === null) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setSelectedProcessId(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedProcessId]);

  useEffect(() => {
    fetchGridData();
    const handleHistoryUpdate = () => {
      fetchGridData();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('processHistoryUpdated', handleHistoryUpdate);
      return () => window.removeEventListener('processHistoryUpdated', handleHistoryUpdate);
    }
    return undefined;
  }, [fetchGridData]);

  // Normalizar cada fila de ClientsSERVEX_Process_History en un objeto enriquecido para la galería
  const normalizedProcesses = useMemo(() => {
    const activeHistId = getActiveProcessHistoryIdSync();

    return historyRecords.map((rec, index) => {
      const struct = rec.xml_structure_context || {};
      const rawName = rec.file_name || rec.xml_name || struct.file_name || `Catalog_Process_${rec.id}`;
      const fileName = rawName.endsWith('.xml') ? rawName : `${rawName}.xml`;
      const catalogCode = struct.catalog_code || struct.manufacturer_code || rec.xml_name || 'CET-XML';

      const totalProducts = struct.total_products ?? struct.product_count ?? struct.total_skus ?? 0;
      const totalFeatures = struct.total_features ?? struct.features_count ?? 0;
      const totalOptions = struct.total_options ?? struct.options_count ?? 0;
      const fileSizeKb = struct.file_size_kb ?? null;

      const audit = rec.audit_report_json || rec.audit_report_jsonP || null;
      const detectedChanges = Array.isArray(audit?.detected_changes) ? audit.detected_changes : [];
      const changesCount =
        audit?.changes_detected_count ??
        audit?.summary_metrics?.cell_changes_detected_count ??
        detectedChanges.length ??
        0;
      const newModelsCount =
        audit?.new_models_count ?? audit?.summary?.new_models_detected_count ?? 0;
      const deletedModelsCount =
        audit?.deleted_models_count ?? audit?.summary?.deleted_models_detected_count ?? 0;

      const hasCertifiedXml =
        Boolean(rec.xml_actualizer_raw) ||
        rec.current_phase === 4 ||
        rec.process_status === 'completed';
      const hasAudit = Boolean(audit || rec.audit_summary_markdown1 || rec.current_phase >= 3);
      const hasEditedMatrix = Boolean(
        rec.csv_edit_raw || rec.csv_new_raw || rec.CSV_final || rec.current_phase >= 2
      );

      const phase = hasCertifiedXml
        ? 4
        : hasAudit
        ? Math.max(rec.current_phase || 3, 3)
        : hasEditedMatrix
        ? Math.max(rec.current_phase || 2, 2)
        : rec.current_phase || 1;

      const isCompleted = phase === 4 || rec.process_status === 'completed';
      const shortStatus = isCompleted
        ? 'Terminado'
        : phase === 3
        ? 'Auditado'
        : phase === 2
        ? 'En Edición'
        : 'Ingresado';
      const phaseLabel =
        rec.phase_label ||
        (phase === 4
          ? 'Fase 4: Terminado · XML Certificado'
          : phase === 3
          ? 'Fase 3: Auditoría Comparativa IA'
          : phase === 2
          ? 'Fase 2: Matriz de Precios Editada'
          : 'Fase 1: Catálogo XML Ingerido');

      const events = Array.isArray(rec.seguimiento_client?.events)
        ? [...rec.seguimiento_client.events].reverse()
        : [];

      const chatHistory = Array.isArray(rec.general_procces_chat)
        ? rec.general_procces_chat.filter((m) => m && (m.text || m.content))
        : [];

      const isCurrentActive =
        (activeHistId && Number(rec.id) === Number(activeHistId)) ||
        (!activeHistId && index === 0 && liveSessionRecord?.file_name === rec.file_name);

      const draftChangesCount = Number(struct.draft_changes_count || 0);
      const hasUninjectedEdits = Boolean(struct.has_uninjected_edits && draftChangesCount > 0);
      const draftUpdatedAt = struct.draft_updated_at || null;

      return {
        raw: rec,
        id: rec.id,
        processNumber: historyRecords.length - index,
        fileName,
        catalogCode,
        createdAt: rec.created_at,
        updatedAt: rec.updated_at || rec.created_at,
        phase,
        shortStatus,
        phaseLabel,
        isCompleted,
        isCurrentActive,
        totalProducts,
        totalFeatures,
        totalOptions,
        fileSizeKb,
        hasAudit,
        hasCertifiedXml,
        hasEditedMatrix: hasEditedMatrix || draftChangesCount > 0,
        changesCount,
        newModelsCount,
        deletedModelsCount,
        detectedChanges,
        draftChangesCount,
        hasUninjectedEdits,
        draftUpdatedAt,
        auditMarkdown: rec.audit_summary_markdown1 || audit?.markdown_report_1 || null,
        events,
        chatHistory,
        struct
      };
    });
  }, [historyRecords, liveSessionRecord]);

  // Todos los eventos combinados para la vista de línea de tiempo global
  const allTrackingEvents = useMemo(() => {
    const list = [];
    normalizedProcesses.forEach((proc) => {
      proc.events.forEach((ev) => {
        list.push({
          ...ev,
          processId: proc.id,
          processNumber: proc.processNumber,
          fileName: proc.fileName
        });
      });
    });
    return list;
  }, [normalizedProcesses]);

  const filteredProcesses = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return normalizedProcesses.filter((proc) => {
      if (activeTab === 'completed' && !proc.isCompleted) return false;
      if (activeTab === 'in_progress' && proc.isCompleted) return false;
      if (!q) return true;
      const matchName = proc.fileName.toLowerCase().includes(q);
      const matchStatus = proc.shortStatus.toLowerCase().includes(q);
      const matchPhase = proc.phaseLabel.toLowerCase().includes(q);
      const matchCode = String(proc.catalogCode || '').toLowerCase().includes(q);
      const matchAudit = String(proc.auditMarkdown || '').toLowerCase().includes(q);
      const matchEvents = proc.events.some(
        (ev) =>
          String(ev.title || '').toLowerCase().includes(q) ||
          String(ev.description || '').toLowerCase().includes(q)
      );
      return matchName || matchStatus || matchPhase || matchCode || matchAudit || matchEvents;
    });
  }, [normalizedProcesses, activeTab, searchTerm]);

  const selectedProcess = useMemo(
    () => normalizedProcesses.find((p) => p.id === selectedProcessId) || null,
    [normalizedProcesses, selectedProcessId]
  );

  const completedCount = useMemo(
    () => normalizedProcesses.filter((p) => p.isCompleted).length,
    [normalizedProcesses]
  );
  const inProgressCount = useMemo(
    () => normalizedProcesses.filter((p) => !p.isCompleted).length,
    [normalizedProcesses]
  );

  // Montaje seguro (Checkout) de cualquier catálogo de la Biblioteca hacia la mesa de trabajo activa (ClientsSERVEX_General_Procces)
  // y sincronización con su conversación real en ClientsSERVEX_Chat_Sessions + ClientsSERVEX_Chat_Messages
  const handleRestoreProcessToWorkspace = async (proc, targetView = 'chat') => {
    if (!proc?.raw || restoringId) return;
    setRestoringId(proc.id);
    try {
      await flushPendingChatSync();

      // 1. Montar el proceso seleccionado desde ClientsSERVEX_Process_History (respaldando borradores previos e invalidando RAM backend)
      await restoreProcessHistoryToWorkspace(proc.id, {
        targetView,
        skipChatHydration: true,
        preloadedRow: proc.raw
      });

      // 2. Buscar y cargar la conversación vinculada a este proceso en ClientsSERVEX_Chat_Sessions + ClientsSERVEX_Chat_Messages
      const linkedSession = await findChatSessionByHistoryId(proc.id);
      if (linkedSession?.id) {
        setActiveChatSessionIdSync(linkedSession.id, { bumpGeneration: true });
        const sessionMsgs = await loadChatSessionMessages(linkedSession.id);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('loadChatSession', {
              detail: {
                sessionId: linkedSession.id,
                messages: Array.isArray(sessionMsgs) ? sessionMsgs : [],
                catalogName: linkedSession.catalogName || proc.fileName || '',
                historyId: proc.id
              }
            })
          );
          window.dispatchEvent(
            new CustomEvent('chatSessionsUpdated', {
              detail: { action: 'selected', sessionId: linkedSession.id }
            })
          );
        }
      } else {
        // Proceso sin conversación previa en ClientsSERVEX_Chat_Sessions: abrir chat limpio listo para este catálogo
        setActiveChatSessionIdSync(null, { bumpGeneration: true, explicitNewChat: true });
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('loadChatSession', {
              detail: {
                sessionId: null,
                messages: [],
                catalogName: proc.fileName || '',
                historyId: proc.id
              }
            })
          );
          window.dispatchEvent(
            new CustomEvent('chatSessionsUpdated', {
              detail: { action: 'cleared', sessionId: null }
            })
          );
        }
      }

      // 3. Cerrar modal y navegar directo a la herramienta solicitada
      setSelectedProcessId(null);
      if (targetView === 'editor') {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('openCatalogEditor'));
        }
      } else if (targetView === 'xml_viewer') {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('openXmlViewer'));
        }
      } else {
        await fetchGridData();
        if (onBack) onBack();
      }
    } catch (err) {
      console.error('Error restaurando proceso a la sesión activa:', err);
    } finally {
      setRestoringId(null);
    }
  };

  // Cargar la siguiente página de catálogos históricos (soporte >30 catálogos por usuario sin ralentizar carga inicial)
  const handleLoadMoreHistory = async () => {
    if (loadingMore || !hasMoreHistory) return;
    setLoadingMore(true);
    try {
      let userId = getActiveUserIdSync();
      if (!userId) {
        const { data: sData } = await supabase.auth.getSession().catch(() => ({ data: {} }));
        userId = sData?.session?.user?.id || null;
      }
      if (!userId) return;
      const start = historyRecords.length;
      const { data: moreData, error: moreErr } = await supabase
        .from('ClientsSERVEX_Process_History')
        .select(
          'id, created_at, updated_at, user_id, company_name, process_status, current_phase, phase_label, file_name, xml_name, storage_url, xml_structure_context, audit_report_json, audit_summary_markdown1, seguimiento_client'
        )
        .eq('user_id', userId)
        .order('id', { ascending: false })
        .range(start, start + PAGE_SIZE);

      if (!moreErr && Array.isArray(moreData)) {
        setHasMoreHistory(moreData.length > PAGE_SIZE);
        const pageSlice = moreData.slice(0, PAGE_SIZE);
        setHistoryRecords((prev) => {
          const seen = new Set(prev.map((r) => r.id));
          return [...prev, ...pageSlice.filter((r) => !seen.has(r.id))];
        });
      } else {
        setHasMoreHistory(false);
      }
    } catch (err) {
      console.warn('Error cargando más catálogos:', err);
    } finally {
      setLoadingMore(false);
    }
  };

  // Abrir un catálogo en una nueva pestaña 100% aislada (`General_Procces_<uid>__cat_<id>`) para trabajo multi-catálogo paralelo
  const handleOpenProcessInNewTab = async (proc) => {
    if (!proc?.raw || openingTabId || proc.raw.isLiveFallback) return;
    setOpeningTabId(proc.id);
    try {
      const baseTenant = await getBaseTenantKey();
      const isolatedTenant = `${baseTenant}__cat_${proc.id}`;

      let rec = proc.raw;
      const { data: fullRow } = await supabase
        .from('ClientsSERVEX_Process_History')
        .select(
          'file_name, xml_name, xml_raw, XM_CET_import, csv_raw, csv_new_raw, csv_edit_raw, CSV_final, xml_actualizer_raw, xml_structure_context, audit_report_json, audit_summary_markdown1, seguimiento_client, general_procces_chat'
        )
        .eq('id', proc.id)
        .maybeSingle();
      if (fullRow) {
        rec = { ...rec, ...fullRow };
      }

      await upsertGeneralProcessRecord(
        {
          company_name: isolatedTenant,
          file_name: rec.file_name || null,
          xml_name: rec.xml_name || null,
          xml_raw: rec.xml_raw || null,
          XM_CET_import: rec.XM_CET_import || rec.xml_raw || null,
          csv_raw: rec.csv_raw || null,
          csv_new_raw: rec.csv_new_raw || null,
          csv_edit_raw: rec.csv_edit_raw || rec.csv_raw || null,
          CSV_final: rec.CSV_final || null,
          xml_actualizer_raw: rec.xml_actualizer_raw || null,
          xml_structure_context: rec.xml_structure_context || null,
          audit_report_json: rec.audit_report_json || null,
          audit_summary_markdown1: rec.audit_summary_markdown1 || null,
          seguimiento_client: rec.seguimiento_client || null,
          general_procces_chat: Array.isArray(rec.general_procces_chat) ? rec.general_procces_chat : []
        },
        isolatedTenant
      );

      if (typeof window !== 'undefined') {
        const targetUrl = `${window.location.origin}/xml-pipeline?catalogId=${encodeURIComponent(proc.id)}`;
        window.open(targetUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      console.error('Error abriendo catálogo en nueva pestaña aislada:', err);
    } finally {
      setOpeningTabId(null);
    }
  };

  // Descargar bajo demanda cualquier artefacto guardado en la fila histórica (XML Original, CSV Editado o XML Certificado)
  const handleDownloadArtifact = async (proc, artifactType) => {
    const dlKey = `${proc.id}-${artifactType}`;
    if (downloadingKey) return;
    setDownloadingKey(dlKey);
    try {
      let rec = proc.raw;
      if (!rec.isLiveFallback) {
        const { data: fullRow } = await supabase
          .from('ClientsSERVEX_Process_History')
          .select('storage_url, xml_raw, XM_CET_import, csv_raw, csv_new_raw, csv_edit_raw, CSV_final, xml_actualizer_raw')
          .eq('id', proc.id)
          .maybeSingle();
        if (fullRow) {
          rec = { ...rec, ...fullRow };
        }
      }

      let rawRef = null;
      let downloadName = proc.fileName;
      let mime = 'application/xml;charset=utf-8';

      if (artifactType === 'xml_certified') {
        rawRef = rec.xml_actualizer_raw;
        downloadName = `${proc.fileName.replace(/\.xml$/i, '')}-CERTIFIED.xml`;
      } else if (artifactType === 'csv_edited') {
        rawRef = rec.csv_edit_raw || rec.csv_new_raw || rec.CSV_final || rec.csv_raw;
        downloadName = `${proc.fileName.replace(/\.xml$/i, '')}-MATRIX.csv`;
        mime = 'text/csv;charset=utf-8';
      } else {
        rawRef = rec.xml_raw || rec.XM_CET_import || rec.storage_url;
        downloadName = proc.fileName;
      }

      if (!rawRef) return;
      const resolvedText = await resolveStorageContent(rawRef);
      if (!resolvedText) return;

      const blob = new Blob([resolvedText], { type: mime });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', downloadName);
      document.body.appendChild(link);
      link.click();
      setTimeout(() => {
        document.body.removeChild(link);
        window.URL.revokeObjectURL(url);
      }, 150);
    } catch (err) {
      console.error('Error descargando archivo del historial:', err);
    } finally {
      setDownloadingKey(null);
    }
  };

  // Eliminar un proceso puntual del historial
  const handleDeleteHistoryRow = async (procId) => {
    if (!procId || deletingId) return;
    setDeletingId(procId);
    try {
      await supabase.from('ClientsSERVEX_Process_History').delete().eq('id', procId);
      if (Number(getActiveProcessHistoryIdSync()) === Number(procId)) {
        setActiveProcessHistoryIdSync(null);
      }
      setHistoryRecords((prev) => prev.filter((r) => r.id !== procId));
      setSelectedProcessId((prev) => (prev === procId ? null : prev));
    } catch (err) {
      console.warn('Error eliminando registro histórico:', err);
    } finally {
      setDeletingId(null);
    }
  };

  const formatDateLabel = (isoStr) => {
    if (!isoStr) return 'Reciente';
    try {
      return new Date(isoStr).toLocaleString([], {
        month: 'short',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch (_) {
      return 'Reciente';
    }
  };

  const PHASE_STEPS = [
    { num: 1, title: 'Fase 1: Ingesta & Esquema XML' },
    { num: 2, title: 'Fase 2: Edición Matriz CSV' },
    { num: 3, title: 'Fase 3: Auditoría Comparativa IA' },
    { num: 4, title: 'Fase 4: Terminado · XML Certificado' }
  ];

  return (
    <div
      className={`w-full h-full flex flex-col overflow-hidden select-none font-sans rounded-none ${
        isDarkMode ? 'bg-[#09090b] text-zinc-100' : 'bg-slate-50 text-slate-800'
      }`}
    >
      {/* ── TOP HEADER / ACCIONES (ESTILO ARQUITECTÓNICO RECTO MONOCROMÁTICO) ── */}
      <header
        className={`h-14 shrink-0 px-4 sm:px-6 flex items-center justify-between border-b backdrop-blur-md rounded-none ${
          isDarkMode
            ? 'bg-[#09090b]/85 border-white/10 shadow-[0_8px_32px_0_rgba(0,0,0,0.45),inset_0_-1px_0_0_rgba(255,255,255,0.06)]'
            : 'bg-white/90 border-slate-200/90 shadow-xs'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-none text-xs font-semibold border transition-all cursor-pointer shrink-0 shadow-2xs ${
                isDarkMode
                  ? 'bg-white/10 hover:bg-white/20 text-white border-white/20'
                  : 'bg-white hover:bg-slate-100 text-slate-800 border-slate-300'
              }`}
            >
              <ArrowLeft size={13} />
              <span>Volver</span>
            </button>
          )}

          <div
            className={`h-4 w-[1px] hidden sm:block shrink-0 ${
              isDarkMode ? 'bg-white/15' : 'bg-slate-200'
            }`}
          />

          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`p-1.5 rounded-none border shrink-0 ${
                isDarkMode
                  ? 'bg-white text-zinc-950 border-white'
                  : 'bg-[#18181b] text-white border-[#18181b]'
              }`}
            >
              <LayoutGrid size={14} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1
                  className={`text-xs sm:text-[13.5px] font-bold tracking-tight truncate ${
                    isDarkMode ? 'text-white' : 'text-slate-900'
                  }`}
                >
                  Historial de Procesos &amp; Catálogos
                </h1>
                <span
                  className={`px-2 py-0.5 rounded-none text-[9.5px] font-mono font-bold uppercase tracking-wider shadow-2xs shrink-0 ${
                    isDarkMode
                      ? 'bg-white text-zinc-950 font-black'
                      : 'bg-slate-900 text-white'
                  }`}
                >
                  {normalizedProcesses.length} {normalizedProcesses.length === 1 ? 'Proceso' : 'Procesos'}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Acciones de Cabecera */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={fetchGridData}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border rounded-none cursor-pointer transition-all shadow-2xs ${
              isDarkMode
                ? 'bg-white/10 hover:bg-white/20 border-white/20 text-white'
                : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-800'
            }`}
            title="Sincronizar galería desde ClientsSERVEX_Process_History"
          >
            <RefreshCw
              size={12}
              className={loading ? 'animate-spin' : ''}
            />
            <span className="text-[11px] font-mono hidden sm:inline">Sincronizar</span>
          </button>
          <div
            className={`hidden md:flex items-center gap-1.5 px-2.5 py-1.5 text-[10.5px] font-mono border rounded-none ${
              isDarkMode
                ? 'bg-white/[0.04] border-white/10 text-zinc-300'
                : 'bg-slate-100 border-slate-200 text-slate-700'
            }`}
          >
            <Database size={12} className={isDarkMode ? 'text-zinc-400' : 'text-slate-500'} />
            <span>Bóveda RLS Activa</span>
          </div>
        </div>
      </header>

      {/* ── BARRA DE BÚSQUEDA Y FILTROS DE GALERÍA ── */}
      <div
        className={`px-4 sm:px-6 py-2.5 shrink-0 border-b flex flex-wrap items-center justify-between gap-3 backdrop-blur-md rounded-none ${
          isDarkMode
            ? 'bg-[#09090b]/70 border-white/10'
            : 'bg-white/85 border-slate-200/90'
        }`}
      >
        <div className="relative flex items-center flex-1 min-w-[220px] max-w-md">
          <Search
            size={12}
            className={`absolute left-2.5 pointer-events-none ${
              isDarkMode ? 'text-zinc-500' : 'text-slate-400'
            }`}
          />
          <input
            type="text"
            placeholder="Buscar catálogo, código, fase, cambios o reporte IA..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className={`w-full rounded-none pl-8 pr-3 py-1.5 text-[11px] font-medium transition-all border focus:outline-none shadow-2xs ${
              isDarkMode
                ? 'bg-white/5 border-white/15 text-zinc-100 placeholder-zinc-500 focus:border-white/40'
                : 'bg-slate-50 border-slate-200 text-slate-700 placeholder-slate-400 focus:border-slate-800'
            }`}
          />
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => setActiveTab('all')}
            className={`px-2.5 py-1.5 text-[10.5px] font-semibold border rounded-none cursor-pointer transition-all ${
              activeTab === 'all'
                ? isDarkMode
                  ? 'bg-white text-zinc-950 font-bold border-white shadow-2xs'
                  : 'bg-slate-900 text-white font-bold border-slate-900 shadow-2xs'
                : isDarkMode
                ? 'bg-white/5 text-zinc-300 border-white/15 hover:bg-white/10 hover:text-white'
                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
            }`}
          >
            Todos ({normalizedProcesses.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('completed')}
            className={`px-2.5 py-1.5 text-[10.5px] font-semibold border rounded-none cursor-pointer transition-all ${
              activeTab === 'completed'
                ? isDarkMode
                  ? 'bg-white text-zinc-950 font-bold border-white shadow-2xs'
                  : 'bg-slate-900 text-white font-bold border-slate-900 shadow-2xs'
                : isDarkMode
                ? 'bg-white/5 text-zinc-300 border-white/15 hover:bg-white/10 hover:text-white'
                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
            }`}
          >
            Terminados · Fase 4 ({completedCount})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('in_progress')}
            className={`px-2.5 py-1.5 text-[10.5px] font-semibold border rounded-none cursor-pointer transition-all ${
              activeTab === 'in_progress'
                ? isDarkMode
                  ? 'bg-white text-zinc-950 font-bold border-white shadow-2xs'
                  : 'bg-slate-900 text-white font-bold border-slate-900 shadow-2xs'
                : isDarkMode
                ? 'bg-white/5 text-zinc-300 border-white/15 hover:bg-white/10 hover:text-white'
                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
            }`}
          >
            En Proceso · Fases 1-3 ({inProgressCount})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('timeline')}
            className={`px-2.5 py-1.5 text-[10.5px] font-semibold border rounded-none cursor-pointer transition-all ${
              activeTab === 'timeline'
                ? isDarkMode
                  ? 'bg-white text-zinc-950 font-bold border-white shadow-2xs'
                  : 'bg-slate-900 text-white font-bold border-slate-900 shadow-2xs'
                : isDarkMode
                ? 'bg-white/5 text-zinc-300 border-white/15 hover:bg-white/10 hover:text-white'
                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
            }`}
          >
            Bitácora de Eventos ({allTrackingEvents.length})
          </button>
        </div>
      </div>

      {/* ── CUERPO PRINCIPAL: GALERÍA DE PROCESOS Y DETALLE ── */}
      <main className="flex-1 overflow-y-auto py-5 sm:py-7 px-3 sm:px-0 custom-scrollbar select-text flex flex-col">
        <div className="w-[90%] mx-auto min-w-0 space-y-6">
          {/* Vista de Bitácora Global si el tab es 'timeline' */}
          {activeTab === 'timeline' ? (
            <div
              className={`w-full min-w-0 max-w-full box-border p-4 rounded-none border backdrop-blur-md space-y-3 transition-colors ${
                isDarkMode
                  ? 'bg-[#09090b]/70 border-white/10 text-zinc-100 shadow-[0_8px_32px_0_rgba(0,0,0,0.5),inset_0_1px_0_0_rgba(255,255,255,0.12)]'
                  : 'bg-white/85 border-slate-200/90 text-gray-800 shadow-sm'
              }`}
            >
              <div className="space-y-1">
                <h2
                  className={`text-[13.5px] font-bold flex items-center gap-1.5 ${
                    isDarkMode ? 'text-white' : 'text-slate-900'
                  }`}
                >
                  <History size={14} className={isDarkMode ? 'text-zinc-300' : 'text-slate-700'} />
                  <span>Bitácora Cronológica de Procesos</span>
                </h2>
                <p className={`text-[12.5px] leading-relaxed ${isDarkMode ? 'text-zinc-300' : 'text-gray-700'}`}>
                  Registro secuencial de hitos ejecutados en cada catálogo desde la ingesta XML hasta la certificación final.
                </p>
              </div>

              <div
                className={`flex items-center justify-between gap-2 border-t border-b py-2 rounded-none ${
                  isDarkMode ? 'border-white/10' : 'border-slate-200/80'
                }`}
              >
                <span
                  className={`text-[11px] font-bold uppercase tracking-wider ${
                    isDarkMode ? 'text-zinc-200' : 'text-slate-800'
                  }`}
                >
                  Eventos Registrados
                </span>
                <span
                  className={`px-2.5 py-0.5 rounded-none text-[9.5px] font-mono shadow-2xs ${
                    isDarkMode
                      ? 'bg-white text-zinc-950 font-black'
                      : 'bg-slate-900 text-white font-bold'
                  }`}
                >
                  {allTrackingEvents.length} eventos
                </span>
              </div>

              {allTrackingEvents.length === 0 ? (
                <div
                  className={`py-10 px-6 text-center text-xs font-mono border rounded-none ${
                    isDarkMode
                      ? 'border-white/10 bg-black/40 text-zinc-400'
                      : 'border-slate-200 bg-white text-slate-500'
                  }`}
                >
                  No hay eventos registrados todavía.
                </div>
              ) : (
                <div
                  className={`border rounded-none overflow-hidden divide-y ${
                    isDarkMode
                      ? 'border-white/10 bg-black/40 divide-white/[0.08]'
                      : 'border-slate-200 bg-white divide-slate-200/80'
                  }`}
                >
                  {allTrackingEvents.map((ev, idx) => (
                    <div
                      key={`${ev.processId}-${ev.step || idx}-${idx}`}
                      className={`p-3 flex items-start justify-between gap-3 text-xs transition-colors ${
                        isDarkMode ? 'hover:bg-white/[0.03]' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span
                          className={`px-2 py-0.5 rounded-none font-mono text-[9.5px] font-bold shrink-0 border ${
                            isDarkMode
                              ? 'bg-white/10 text-zinc-100 border-white/20'
                              : 'bg-slate-100 text-slate-800 border-slate-300'
                          }`}
                        >
                          PROC #{ev.processNumber} · Paso {ev.step || idx + 1}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className={`font-semibold ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                              {ev.title || ev.type}
                            </span>
                            <span
                              className={`text-[10px] font-mono ${
                                isDarkMode ? 'text-zinc-400' : 'text-slate-500'
                              }`}
                            >
                              ({ev.fileName})
                            </span>
                          </div>
                          <p
                            className={`text-[11px] mt-0.5 leading-relaxed ${
                              isDarkMode ? 'text-zinc-400' : 'text-slate-600'
                            }`}
                          >
                            {ev.description}
                          </p>
                        </div>
                      </div>
                      <span
                        className={`text-[10px] font-mono shrink-0 ${
                          isDarkMode ? 'text-zinc-500' : 'text-slate-400'
                        }`}
                      >
                        {ev.time_label || formatDateLabel(ev.timestamp)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            /* ── PERFIL OPERATIVO SIEMPRE VISIBLE + BIBLIOTECA DE CATÁLOGOS ── */
            <div className="w-full min-w-0 flex flex-col gap-6">
              {userProfile && (userProfile.nombre || userProfile.cargo || userProfile.email) && (
                <section
                  className={`relative w-full border rounded-none p-5 sm:p-6 transition-colors ${
                    isDarkMode
                      ? 'bg-[#09090b]/85 border-white/15 text-zinc-100 shadow-[0_12px_32px_rgba(0,0,0,0.45)]'
                      : 'bg-white border-slate-200/90 text-slate-900 shadow-sm'
                  }`}
                >
                  {/* Esquinas arquitectónicas */}
                  <span className={`absolute top-0 left-0 w-3 h-3 border-t border-l pointer-events-none ${isDarkMode ? 'border-white/50' : 'border-slate-400'}`} />
                  <span className={`absolute top-0 right-0 w-3 h-3 border-t border-r pointer-events-none ${isDarkMode ? 'border-white/50' : 'border-slate-400'}`} />
                  <span className={`absolute bottom-0 left-0 w-3 h-3 border-b border-l pointer-events-none ${isDarkMode ? 'border-white/50' : 'border-slate-400'}`} />
                  <span className={`absolute bottom-0 right-0 w-3 h-3 border-b border-r pointer-events-none ${isDarkMode ? 'border-white/50' : 'border-slate-400'}`} />

                  <div className="flex flex-col md:flex-row md:items-start justify-between gap-5">
                    {/* Identidad principal */}
                    <div className="flex items-start gap-4 min-w-0">
                      <div
                        className={`w-14 h-14 sm:w-16 sm:h-16 shrink-0 border rounded-none overflow-hidden flex items-center justify-center font-mono font-bold text-lg ${
                          isDarkMode
                            ? 'bg-white/5 border-white/20 text-white'
                            : 'bg-slate-100 border-slate-300 text-slate-900'
                        }`}
                      >
                        {userProfile.fotoBase64 ? (
                          <img src={userProfile.fotoBase64} alt={userProfile.nombre || 'Profile'} className="w-full h-full object-cover" />
                        ) : (
                          <span>{(userProfile.nombre || userProfile.email || 'U').trim().charAt(0).toUpperCase()}</span>
                        )}
                      </div>
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className={`text-[9.5px] font-mono font-bold uppercase tracking-widest px-2 py-0.5 border ${isDarkMode ? 'bg-white text-zinc-950 border-white' : 'bg-slate-900 text-white border-slate-900'}`}>
                            Operational Profile
                          </span>
                          {userProfile.email && (
                            <span className={`text-[10.5px] font-mono truncate ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                              {userProfile.email}
                            </span>
                          )}
                        </div>
                        <h2 className={`text-base sm:text-lg font-bold tracking-tight truncate ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                          {userProfile.nombre || 'Servex Operator'}
                        </h2>
                        {userProfile.cargo && (
                          <p className={`text-xs font-mono flex items-center gap-1.5 ${isDarkMode ? 'text-zinc-300' : 'text-slate-700'}`}>
                            <Briefcase size={12} className="shrink-0 opacity-75" />
                            <span>{userProfile.cargo}</span>
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Resumen numérico del portafolio del perfil */}
                    <div className="flex items-center gap-3 shrink-0">
                      <div className={`px-3.5 py-2 border rounded-none text-right ${isDarkMode ? 'bg-white/[0.03] border-white/10' : 'bg-slate-50 border-slate-200'}`}>
                        <div className={`text-[9px] font-mono uppercase tracking-wider ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                          Catalogs
                        </div>
                        <div className={`text-base font-mono font-bold ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                          {normalizedProcesses.length}
                        </div>
                      </div>
                      <div className={`px-3.5 py-2 border rounded-none text-right ${isDarkMode ? 'bg-white/[0.03] border-white/10' : 'bg-slate-50 border-slate-200'}`}>
                        <div className={`text-[9px] font-mono uppercase tracking-wider ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                          Certified
                        </div>
                        <div className={`text-base font-mono font-bold ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                          {normalizedProcesses.filter((p) => p.isCompleted).length}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Ficha completa de datos ingresados en el onboarding */}
                  <div className={`mt-4 pt-4 border-t grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-[11px] ${isDarkMode ? 'border-white/10' : 'border-slate-200'}`}>
                    <div className="min-w-0">
                      <span className={`text-[9.5px] font-mono uppercase tracking-wider flex items-center gap-1 ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                        <User size={10} /> Delegated by
                      </span>
                      <p className={`font-medium mt-0.5 truncate ${isDarkMode ? 'text-zinc-100' : 'text-slate-900'}`}>
                        {userProfile.delegadoPor || '—'}
                      </p>
                    </div>
                    <div className="min-w-0">
                      <span className={`text-[9.5px] font-mono uppercase tracking-wider flex items-center gap-1 ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                        <Phone size={10} /> Phone
                      </span>
                      <p className={`font-mono mt-0.5 truncate ${isDarkMode ? 'text-zinc-100' : 'text-slate-900'}`}>
                        {userProfile.telefono || '—'}
                      </p>
                    </div>
                    <div className="min-w-0">
                      <span className={`text-[9.5px] font-mono uppercase tracking-wider flex items-center gap-1 ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                        <MapPin size={10} /> Location / HQ
                      </span>
                      <p className={`font-medium mt-0.5 truncate ${isDarkMode ? 'text-zinc-100' : 'text-slate-900'}`}>
                        {userProfile.ubicacion || '—'}
                      </p>
                    </div>
                    <div className="min-w-0">
                      <span className={`text-[9.5px] font-mono uppercase tracking-wider block ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                        Primary Function
                      </span>
                      <p className={`mt-0.5 line-clamp-2 ${isDarkMode ? 'text-zinc-200' : 'text-slate-800'}`}>
                        {userProfile.funcion || '—'}
                      </p>
                    </div>
                    {userProfile.comentarios && (
                      <div className={`sm:col-span-2 lg:col-span-4 pt-2 border-t text-[10.5px] ${isDarkMode ? 'border-white/5 text-zinc-400' : 'border-slate-100 text-slate-600'}`}>
                        <span className="font-mono uppercase tracking-wider text-[9px] mr-2">Notes:</span>
                        {userProfile.comentarios}
                      </div>
                    )}
                  </div>
                </section>
              )}

              <div className={`flex items-center justify-between border-b pb-2 ${isDarkMode ? 'border-white/10' : 'border-slate-200'}`}>
                <span className={`text-[10.5px] font-mono font-bold uppercase tracking-widest ${isDarkMode ? 'text-zinc-300' : 'text-slate-700'}`}>
                  Catalog Library &amp; Processes ({filteredProcesses.length})
                </span>
              </div>

              {filteredProcesses.length === 0 ? (
                /* Estado Vacío debajo del perfil */
                <div className="w-full py-10 px-4 flex flex-col items-center justify-center text-center">
                  <div
                    className={`w-11 h-11 rounded-none border flex items-center justify-center mb-5 ${
                      isDarkMode
                        ? 'bg-white/[0.03] border-white/15 text-white'
                        : 'bg-white border-slate-300 text-slate-900'
                    }`}
                  >
                    <LayoutGrid size={19} strokeWidth={1.75} />
                  </div>

                  <h3
                    className={`text-base sm:text-lg font-semibold tracking-tight mb-2 ${
                      isDarkMode ? 'text-white' : 'text-slate-900'
                    }`}
                  >
                    Galería de Procesos Preparada
                  </h3>
                  <p
                    className={`text-xs sm:text-[13px] max-w-md leading-relaxed mb-6 ${
                      isDarkMode ? 'text-zinc-400' : 'text-slate-600'
                    }`}
                  >
                    Cada vez que subas un catálogo XML, edites su matriz, ejecutes la auditoría comparativa o inyectes los cambios al XML final, el proceso completo quedará guardado aquí como una tarjeta histórica independiente.
                  </p>

                  <div
                    className={`inline-flex items-center gap-2 px-3 py-1.5 border text-[10.5px] font-mono tracking-wide rounded-none ${
                      isDarkMode
                        ? 'bg-white/[0.03] border-white/15 text-zinc-300'
                        : 'bg-white border-slate-200 text-slate-700'
                    }`}
                  >
                    <Sparkles size={11} />
                    <span>Conectado a ClientsSERVEX_Process_History</span>
                  </div>
                </div>
              ) : (
                <>
                  <div className="w-full min-w-0 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
                {filteredProcesses.map((proc, index) => (
                  <CatalogTopographyCard
                    key={proc.id}
                    proc={proc}
                    index={index}
                    onSelect={setSelectedProcessId}
                    isDarkMode={isDarkMode}
                  />
                ))}
              </div>
              {hasMoreHistory && (
                <div className="flex justify-center pt-2 pb-4">
                  <button
                    type="button"
                    onClick={handleLoadMoreHistory}
                    disabled={loadingMore}
                    className={`px-5 py-2 rounded-none text-[11px] font-mono uppercase tracking-widest border transition-all cursor-pointer ${
                      isDarkMode
                        ? 'bg-white/5 hover:bg-white/15 text-white border-white/20'
                        : 'bg-white hover:bg-slate-100 text-slate-800 border-slate-300'
                    }`}
                  >
                    {loadingMore ? 'Cargando catálogos...' : 'Cargar más catálogos'}
                  </button>
                  </div>
                )}
              </>
              )}
            </div>
          )}
        </div>
      </main>

      {/* ── MODAL DE DETALLE COMPLETO DEL PROCESO SELECCIONADO ── */}
      {selectedProcess &&
        typeof document !== 'undefined' &&
        (() => {
          const proc = selectedProcess;
          const activeDetailTab = detailTabByProcess[proc.id] || 'schema';

          return createPortal(
            <div
              className="fixed inset-0 z-[10000] bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 select-text"
              onClick={() => setSelectedProcessId(null)}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className={`w-full max-w-5xl max-h-[90vh] flex flex-col border rounded-2xl overflow-hidden shadow-2xl ${
                  isDarkMode
                    ? 'bg-[#09090b] border-white/20 text-zinc-100'
                    : 'bg-white border-slate-300 text-slate-800'
                }`}
              >
                {/* Cabecera fija del modal del proceso */}
                <div className="p-4 space-y-3 shrink-0">
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3 min-w-0 flex-1">
                            <div
                              className={`w-11 h-11 rounded-xl border flex flex-col items-center justify-center shrink-0 font-mono shadow-2xs ${
                                proc.isCompleted
                                  ? isDarkMode
                                    ? 'bg-white text-zinc-950 border-white font-black'
                                    : 'bg-[#18181b] text-white border-[#18181b] font-bold'
                                  : isDarkMode
                                  ? 'bg-white/[0.05] text-zinc-100 border-white/15'
                                  : 'bg-slate-100 text-slate-900 border-slate-300'
                              }`}
                            >
                              <span className="text-[8.5px] uppercase tracking-wider opacity-70">PROC</span>
                              <span className="text-xs font-bold leading-none mt-0.5">#{proc.processNumber}</span>
                            </div>

                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span
                                  className={`text-[14px] font-bold font-mono truncate ${
                                    isDarkMode ? 'text-white' : 'text-slate-900'
                                  }`}
                                >
                                  {proc.fileName}
                                </span>
                                {proc.isCurrentActive && (
                                  <span
                                    className={`text-[9px] font-mono font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${
                                      isDarkMode
                                        ? 'bg-white text-zinc-950 border-white'
                                        : 'bg-slate-900 text-white border-slate-900'
                                    }`}
                                  >
                                    Sesión Activa
                                  </span>
                                )}
                              </div>

                              <p className={`text-[11.5px] leading-relaxed ${isDarkMode ? 'text-zinc-300' : 'text-slate-600'}`}>
                                <span className={`font-semibold ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>{proc.phaseLabel}</span>
                                {proc.hasCertifiedXml ? ' · 100% CET Certified' : ''}
                                {proc.fileSizeKb ? ` · ${proc.fileSizeKb} KB` : ''}
                                {` · ${formatDateLabel(proc.updatedAt)}. `}
                                Catálogo con <strong className={isDarkMode ? 'text-white' : 'text-slate-900'}>{Number(proc.totalProducts || 0).toLocaleString()} SKUs</strong>,{' '}
                                <strong className={isDarkMode ? 'text-white' : 'text-slate-900'}>{Number(proc.totalFeatures || 0).toLocaleString()} features</strong> y{' '}
                                <strong className={isDarkMode ? 'text-white' : 'text-slate-900'}>{Number(proc.totalOptions || 0).toLocaleString()} opciones</strong>
                                {proc.hasAudit ? (
                                  <>
                                    {', con '}
                                    <strong className={isDarkMode ? 'text-white' : 'text-slate-900'}>{Number(proc.changesCount || 0).toLocaleString()} cambios</strong>
                                    {` (+${proc.newModelsCount} / -${proc.deletedModelsCount})`}
                                  </>
                                ) : null}
                                {proc.draftChangesCount > 0
                                  ? ` · ${proc.draftChangesCount.toLocaleString()} en borrador${proc.hasCertifiedXml && proc.hasUninjectedEdits ? ' (sin inyectar)' : ''}`
                                  : ''}
                                .
                              </p>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => setSelectedProcessId(null)}
                            className={`p-1.5 rounded-xl border cursor-pointer transition-colors shrink-0 ${
                              isDarkMode
                                ? 'bg-white/5 hover:bg-white/15 text-zinc-300 hover:text-white border-white/15'
                                : 'bg-white hover:bg-slate-100 text-slate-500 hover:text-slate-900 border-slate-200'
                            }`}
                            title="Cerrar vista de proceso"
                          >
                            <X size={14} />
                          </button>
                        </div>

                        {/* Botones de Acción de cada Proceso */}
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => handleRestoreProcessToWorkspace(proc, 'editor')}
                            disabled={restoringId === proc.id}
                            className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs ${
                              isDarkMode
                                ? 'bg-white text-zinc-950 hover:bg-zinc-200 border-white'
                                : 'bg-[#18181b] text-white hover:bg-zinc-800 border-[#18181b]'
                            }`}
                            title="Montar este catálogo en la mesa de trabajo y abrir directamente su matriz editable (Export Data Client) con los cambios guardados"
                          >
                            <Table size={12} />
                            <span>{restoringId === proc.id ? 'Montando...' : 'Abrir Matriz'}</span>
                          </button>

                          {proc.hasCertifiedXml && (
                            <button
                              type="button"
                              onClick={() => handleRestoreProcessToWorkspace(proc, 'xml_viewer')}
                              disabled={restoringId === proc.id}
                              className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs ${
                                isDarkMode
                                  ? 'bg-white text-zinc-950 hover:bg-zinc-200 border-white'
                                  : 'bg-[#18181b] text-white hover:bg-zinc-800 border-[#18181b]'
                              }`}
                              title="Montar este catálogo y abrir directamente el módulo Certified XML & Matrix Viewer"
                            >
                              <FileCode2 size={12} />
                              <span>{restoringId === proc.id ? 'Abriendo...' : 'Abrir Certified XML'}</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => handleRestoreProcessToWorkspace(proc, 'chat')}
                            disabled={restoringId === proc.id}
                            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs ${
                              isDarkMode
                                ? 'bg-white/10 hover:bg-white/20 text-white border-white/20'
                                : 'bg-white hover:bg-slate-100 text-slate-800 border-slate-300'
                            }`}
                            title="Cargar este catálogo en el chat principal para consultar con Alysa o ejecutar /executeProcess"
                          >
                            <RotateCcw size={12} />
                            <span>{proc.isCurrentActive ? 'Ir al Chat' : 'Montar en Chat'}</span>
                          </button>

                          {!proc.raw?.isLiveFallback && (
                            <button
                              type="button"
                              onClick={() => handleOpenProcessInNewTab(proc)}
                              disabled={openingTabId === proc.id}
                              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs ${
                                isDarkMode
                                  ? 'bg-white/10 hover:bg-white/20 text-white border-white/20'
                                  : 'bg-white hover:bg-slate-100 text-slate-800 border-slate-300'
                              }`}
                              title="Abrir este catálogo en una pestaña independiente aislada para trabajar múltiples catálogos en paralelo sin interferencias"
                            >
                              <ArrowUpRight size={12} className={openingTabId === proc.id ? 'animate-pulse' : ''} />
                              <span>{openingTabId === proc.id ? 'Abriendo...' : 'Nueva Pestaña'}</span>
                            </button>
                          )}

                          {proc.hasCertifiedXml && (
                            <button
                              type="button"
                              onClick={() => handleDownloadArtifact(proc, 'xml_certified')}
                              disabled={downloadingKey === `${proc.id}-xml_certified`}
                              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs ${
                                isDarkMode
                                  ? 'bg-white/10 hover:bg-white/20 text-white border-white/20'
                                  : 'bg-white hover:bg-slate-100 text-slate-800 border-slate-300'
                              }`}
                              title="Descargar archivo XML Certificado con los cambios inyectados"
                            >
                              <Download size={12} />
                              <span>Descargar XML</span>
                            </button>
                          )}

                          {proc.hasEditedMatrix && (
                            <button
                              type="button"
                              onClick={() => handleDownloadArtifact(proc, 'csv_edited')}
                              disabled={downloadingKey === `${proc.id}-csv_edited`}
                              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs ${
                                isDarkMode
                                  ? 'bg-white/5 hover:bg-white/15 text-zinc-200 border-white/15'
                                  : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                              }`}
                              title="Descargar matriz CSV editada de este proceso"
                            >
                              <FileSpreadsheet size={12} />
                              <span>CSV Matriz</span>
                            </button>
                          )}

                          {!proc.raw.isLiveFallback && (
                            <button
                              type="button"
                              onClick={() => handleDeleteHistoryRow(proc.id)}
                              disabled={deletingId === proc.id}
                              className={`p-1.5 rounded-xl border cursor-pointer transition-colors ${
                                isDarkMode
                                  ? 'bg-white/5 hover:bg-white/15 text-zinc-400 hover:text-white border-white/15'
                                  : 'bg-white hover:bg-slate-100 text-slate-500 hover:text-slate-900 border-slate-200'
                              }`}
                              title="Eliminar este proceso del historial"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}

                        </div>
                      </div>

                      {/* Barra visual de progreso de las 4 Fases (Estilo recto de alto contraste) */}
                      <div
                        className={`pt-3 border-t grid grid-cols-2 sm:grid-cols-4 gap-1.5 ${
                          isDarkMode ? 'border-white/10' : 'border-slate-200/80'
                        }`}
                      >
                        {PHASE_STEPS.map((st) => {
                          const reached = proc.phase >= st.num;
                          const isCurrent = proc.phase === st.num;
                          return (
                            <div
                              key={st.num}
                              className={`px-2.5 py-1.5 rounded-xl border text-[10px] font-mono flex items-center gap-1.5 truncate shadow-2xs ${
                                reached
                                  ? isCurrent
                                    ? isDarkMode
                                      ? 'bg-white text-zinc-950 border-white font-black'
                                      : 'bg-slate-900 text-white border-slate-900 font-bold'
                                    : isDarkMode
                                    ? 'bg-white/[0.08] text-zinc-100 border-white/20 font-semibold'
                                    : 'bg-slate-200/80 text-slate-800 border-slate-300 font-semibold'
                                  : isDarkMode
                                  ? 'bg-white/[0.02] text-zinc-600 border-white/[0.07]'
                                  : 'bg-slate-50/70 text-slate-400 border-slate-200/80'
                              }`}
                            >
                              <CheckCircle2 size={10} className="shrink-0" />
                              <span className="truncate">{st.title}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Barra de carga al abrir el proceso en Export Data Client / XML / Chat */}
                    {restoringId === proc.id && (
                      <div className="px-4 pb-3 space-y-1.5 shrink-0">
                        <div className="flex items-center justify-between text-[10.5px] font-mono">
                          <span className={isDarkMode ? 'text-zinc-300' : 'text-slate-700'}>
                            Montando catálogo y preparando Export Data Client...
                          </span>
                          <span className={isDarkMode ? 'text-zinc-400' : 'text-slate-500'}>Cargando</span>
                        </div>
                        <div className={`w-full h-1.5 rounded-full overflow-hidden ${isDarkMode ? 'bg-white/10' : 'bg-slate-200'}`}>
                          <div
                            className={`h-full w-2/3 rounded-full animate-pulse ${
                              isDarkMode ? 'bg-white' : 'bg-[#18181b]'
                            }`}
                          />
                        </div>
                      </div>
                    )}

                    {/* ── EXPEDIENTE COMPLETO DEL PROCESO (ESQUEMA XML, CAMBIOS, AUDITORÍA IA, CHAT Y EVENTOS) ── */}
                    <div
                      className={`flex-1 min-h-0 overflow-y-auto custom-scrollbar border-t px-4 py-4 space-y-3.5 ${
                        isDarkMode
                          ? 'border-white/10 bg-black/50'
                          : 'border-slate-200 bg-slate-50/80'
                      }`}
                    >
                        {/* Sub-tabs del expediente del proceso */}
                        <div
                          className={`flex items-center justify-between flex-wrap gap-2 border-b pb-2.5 ${
                            isDarkMode ? 'border-white/10' : 'border-slate-200/80'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() =>
                                setDetailTabByProcess((prev) => ({ ...prev, [proc.id]: 'schema' }))
                              }
                              className={`px-2.5 py-1.5 rounded-lg text-[10.5px] font-semibold border flex items-center gap-1.5 cursor-pointer transition-all ${
                                activeDetailTab === 'schema'
                                  ? isDarkMode
                                    ? 'bg-white text-zinc-950 border-white font-bold shadow-2xs'
                                    : 'bg-slate-900 text-white border-slate-900 font-bold shadow-2xs'
                                  : isDarkMode
                                  ? 'bg-white/5 text-zinc-300 border-white/15 hover:bg-white/10 hover:text-white'
                                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              <FileCode2 size={11} />
                              <span>Esquema XML &amp; Opciones</span>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                setDetailTabByProcess((prev) => ({ ...prev, [proc.id]: 'audit' }))
                              }
                              className={`px-2.5 py-1.5 rounded-lg text-[10.5px] font-semibold border flex items-center gap-1.5 cursor-pointer transition-all ${
                                activeDetailTab === 'audit'
                                  ? isDarkMode
                                    ? 'bg-white text-zinc-950 border-white font-bold shadow-2xs'
                                    : 'bg-slate-900 text-white border-slate-900 font-bold shadow-2xs'
                                  : isDarkMode
                                  ? 'bg-white/5 text-zinc-300 border-white/15 hover:bg-white/10 hover:text-white'
                                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              <ShieldCheck size={11} />
                              <span>Auditoría IA &amp; Cambios ({proc.changesCount})</span>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                setDetailTabByProcess((prev) => ({ ...prev, [proc.id]: 'chat' }))
                              }
                              className={`px-2.5 py-1.5 rounded-lg text-[10.5px] font-semibold border flex items-center gap-1.5 cursor-pointer transition-all ${
                                activeDetailTab === 'chat'
                                  ? isDarkMode
                                    ? 'bg-white text-zinc-950 border-white font-bold shadow-2xs'
                                    : 'bg-slate-900 text-white border-slate-900 font-bold shadow-2xs'
                                  : isDarkMode
                                  ? 'bg-white/5 text-zinc-300 border-white/15 hover:bg-white/10 hover:text-white'
                                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              <MessageSquare size={11} />
                              <span>Conversación ({proc.chatHistory.length})</span>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                setDetailTabByProcess((prev) => ({ ...prev, [proc.id]: 'events' }))
                              }
                              className={`px-2.5 py-1.5 rounded-lg text-[10.5px] font-semibold border flex items-center gap-1.5 cursor-pointer transition-all ${
                                activeDetailTab === 'events'
                                  ? isDarkMode
                                    ? 'bg-white text-zinc-950 border-white font-bold shadow-2xs'
                                    : 'bg-slate-900 text-white border-slate-900 font-bold shadow-2xs'
                                  : isDarkMode
                                  ? 'bg-white/5 text-zinc-300 border-white/15 hover:bg-white/10 hover:text-white'
                                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              <History size={11} />
                              <span>Pasos Ejecutados ({proc.events.length})</span>
                            </button>
                          </div>

                          {/* Accesos directos a herramientas */}
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() => handleRestoreProcessToWorkspace(proc, 'editor')}
                              disabled={restoringId === proc.id}
                              className={`px-2.5 py-1.5 rounded-lg text-[10px] font-mono font-semibold border flex items-center gap-1.5 cursor-pointer transition-all ${
                                isDarkMode
                                  ? 'bg-white/10 hover:bg-white/20 text-zinc-100 border-white/20'
                                  : 'bg-white hover:bg-slate-100 text-slate-800 border-slate-300'
                              }`}
                            >
                              <Table size={11} />
                              <span>Export Data Client</span>
                            </button>
                            {proc.hasCertifiedXml && (
                              <button
                                type="button"
                                onClick={() => handleRestoreProcessToWorkspace(proc, 'xml_viewer')}
                                disabled={restoringId === proc.id}
                                className={`px-2.5 py-1.5 rounded-lg text-[10px] font-mono font-semibold border flex items-center gap-1.5 cursor-pointer transition-all ${
                                  isDarkMode
                                    ? 'bg-white/10 hover:bg-white/20 text-zinc-100 border-white/20'
                                    : 'bg-white hover:bg-slate-100 text-slate-800 border-slate-300'
                                }`}
                              >
                                <FileCode2 size={11} />
                                <span>Certified XML</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {/* CONTENIDO TAB 1: ESQUEMA XML & ESTRUCTURA */}
                        {activeDetailTab === 'schema' && (
                          <div className="space-y-3">
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                              <div
                                className={`p-2.5 rounded-xl border shadow-2xs ${
                                  isDarkMode
                                    ? 'bg-white/[0.04] border-white/10'
                                    : 'bg-white border-slate-200'
                                }`}
                              >
                                <div
                                  className={`text-[9px] font-bold uppercase tracking-wider ${
                                    isDarkMode ? 'text-zinc-400' : 'text-slate-500'
                                  }`}
                                >
                                  Archivo Maestro
                                </div>
                                <div
                                  className={`text-xs font-extrabold font-mono truncate mt-0.5 ${
                                    isDarkMode ? 'text-white' : 'text-slate-900'
                                  }`}
                                  title={proc.fileName}
                                >
                                  {proc.fileName}
                                </div>
                              </div>
                              <div
                                className={`p-2.5 rounded-xl border shadow-2xs ${
                                  isDarkMode
                                    ? 'bg-white/[0.04] border-white/10'
                                    : 'bg-white border-slate-200'
                                }`}
                              >
                                <div
                                  className={`text-[9px] font-bold uppercase tracking-wider ${
                                    isDarkMode ? 'text-zinc-400' : 'text-slate-500'
                                  }`}
                                >
                                  SKUs / Productos
                                </div>
                                <div
                                  className={`text-xs font-extrabold font-mono mt-0.5 ${
                                    isDarkMode ? 'text-white' : 'text-slate-900'
                                  }`}
                                >
                                  {Number(proc.totalProducts || 0).toLocaleString()} modelos
                                </div>
                              </div>
                              <div
                                className={`p-2.5 rounded-xl border shadow-2xs ${
                                  isDarkMode
                                    ? 'bg-white/[0.04] border-white/10'
                                    : 'bg-white border-slate-200'
                                }`}
                              >
                                <div
                                  className={`text-[9px] font-bold uppercase tracking-wider ${
                                    isDarkMode ? 'text-zinc-400' : 'text-slate-500'
                                  }`}
                                >
                                  Features / Grupos
                                </div>
                                <div
                                  className={`text-xs font-extrabold font-mono mt-0.5 ${
                                    isDarkMode ? 'text-white' : 'text-slate-900'
                                  }`}
                                >
                                  {Number(proc.totalFeatures || 0).toLocaleString()} features
                                </div>
                              </div>
                              <div
                                className={`p-2.5 rounded-xl border shadow-2xs ${
                                  isDarkMode
                                    ? 'bg-white/[0.04] border-white/10'
                                    : 'bg-white border-slate-200'
                                }`}
                              >
                                <div
                                  className={`text-[9px] font-bold uppercase tracking-wider ${
                                    isDarkMode ? 'text-zinc-400' : 'text-slate-500'
                                  }`}
                                >
                                  Opciones de Precio
                                </div>
                                <div
                                  className={`text-xs font-extrabold font-mono mt-0.5 ${
                                    isDarkMode ? 'text-white' : 'text-slate-900'
                                  }`}
                                >
                                  {Number(proc.totalOptions || 0).toLocaleString()} opciones
                                </div>
                              </div>
                            </div>

                            {Array.isArray(proc.struct?.commercial_options_list) &&
                              proc.struct.commercial_options_list.length > 0 && (
                                <div
                                  className={`p-3 rounded-xl border space-y-2 ${
                                    isDarkMode
                                      ? 'bg-black/40 border-white/10'
                                      : 'bg-white border-slate-200'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span
                                      className={`text-[9.5px] font-bold uppercase tracking-wider ${
                                        isDarkMode ? 'text-zinc-400' : 'text-slate-600'
                                      }`}
                                    >
                                      Opciones Comerciales y Recargos en Esquema XML
                                    </span>
                                    <span
                                      className={`text-[9.5px] font-mono font-bold ${
                                        isDarkMode ? 'text-zinc-200' : 'text-slate-800'
                                      }`}
                                    >
                                      {proc.struct.commercial_options_list.length} opciones
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap gap-1 max-h-36 overflow-y-auto custom-scrollbar">
                                    {proc.struct.commercial_options_list.slice(0, 60).map((opt, i) => (
                                      <span
                                        key={`${opt.code || i}-${i}`}
                                        className={`px-2.5 py-1 rounded-md text-[9.5px] font-mono border shadow-2xs ${
                                          isDarkMode
                                            ? 'bg-white/10 border-white/15 text-zinc-200'
                                            : 'bg-slate-50 border-slate-200 text-slate-700'
                                        }`}
                                      >
                                        <strong className={isDarkMode ? 'text-white' : 'text-slate-900'}>
                                          {opt.code}
                                        </strong>
                                        {opt.name ? ` · ${opt.name}` : ''}
                                        {opt.price ? ` (+$${opt.price})` : ''}
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              )}
                          </div>
                        )}

                        {/* CONTENIDO TAB 2: AUDITORÍA IA & CAMBIOS APLICADOS */}
                        {activeDetailTab === 'audit' && (
                          <div className="space-y-3">
                            {!proc.hasAudit && proc.detectedChanges.length === 0 ? (
                              <div
                                className={`py-8 text-center text-xs font-mono border rounded-xl ${
                                  isDarkMode
                                    ? 'border-white/10 bg-black/40 text-zinc-400'
                                    : 'border-slate-200 bg-white text-slate-500'
                                }`}
                              >
                                Este proceso aún no tiene auditoría comparativa registrada (Fase 1-2).
                              </div>
                            ) : (
                              <>
                                {proc.auditMarkdown && (
                                  <div
                                    className={`w-full min-w-0 p-3.5 rounded-xl border text-xs leading-relaxed max-h-72 overflow-y-auto custom-scrollbar ${
                                      isDarkMode
                                        ? 'bg-black/40 border-white/10 text-zinc-200'
                                        : 'bg-white border-slate-200 text-slate-700'
                                    }`}
                                  >
                                    <div
                                      className={`flex items-center justify-between gap-2 pb-2 mb-2.5 border-b ${
                                        isDarkMode ? 'border-white/10' : 'border-slate-200/80'
                                      }`}
                                    >
                                      <span
                                        className={`text-[10px] font-bold uppercase tracking-wider ${
                                          isDarkMode ? 'text-zinc-300' : 'text-slate-700'
                                        }`}
                                      >
                                        Dictamen de Auditoría IA
                                      </span>
                                      <span
                                        className={`px-2 py-0.5 rounded-full text-[9px] font-mono ${
                                          isDarkMode
                                            ? 'bg-white text-zinc-950 font-black'
                                            : 'bg-slate-900 text-white font-bold'
                                        }`}
                                      >
                                        audit_summary_markdown1
                                      </span>
                                    </div>
                                    <div
                                      className={`prose prose-sm max-w-none text-[12.5px] leading-relaxed ${
                                        isDarkMode
                                          ? 'prose-invert prose-p:text-zinc-300 prose-headings:text-white prose-strong:text-white prose-code:text-zinc-100 prose-code:bg-white/10 prose-code:px-1.5 prose-code:py-0.5 prose-code:rounded-xl'
                                          : 'text-slate-700 prose-headings:text-slate-900 prose-strong:text-slate-900 prose-code:text-slate-900 prose-code:bg-slate-100 prose-code:px-1.5 prose-code:py-0.5 prose-code:rounded-xl'
                                      }`}
                                    >
                                      <ReactMarkdown remarkPlugins={[remarkGfm]}>
                                        {proc.auditMarkdown}
                                      </ReactMarkdown>
                                    </div>
                                  </div>
                                )}

                                {proc.detectedChanges.length > 0 && (
                                  <div
                                    className={`w-full min-w-0 rounded-xl border overflow-hidden ${
                                      isDarkMode
                                        ? 'border-white/10 bg-black/40'
                                        : 'border-slate-200 bg-white'
                                    }`}
                                  >
                                    <div
                                      className={`px-3 py-2 border-b flex items-center justify-between text-[10px] font-mono font-bold uppercase tracking-wider ${
                                        isDarkMode
                                          ? 'border-white/10 bg-white/[0.04] text-zinc-300'
                                          : 'border-slate-200 bg-slate-50 text-slate-700'
                                      }`}
                                    >
                                      <span>
                                        Muestra de Cambios Detectados ({proc.detectedChanges.length} total)
                                      </span>
                                      <span className="opacity-70">Primeros 50</span>
                                    </div>
                                    <div className="max-h-64 overflow-auto custom-scrollbar">
                                      <table className="w-full text-left border-collapse text-[11px] font-mono">
                                        <thead>
                                          <tr
                                            className={`border-b text-[9.5px] font-bold uppercase tracking-wider ${
                                              isDarkMode
                                                ? 'border-white/10 bg-white/[0.04] text-zinc-400'
                                                : 'border-slate-200 bg-slate-50 text-slate-600'
                                            }`}
                                          >
                                            <th className="py-2 px-3">SKU / Modelo</th>
                                            <th className="py-2 px-3">Columna / Opción</th>
                                            <th className="py-2 px-3 text-right">Valor Anterior</th>
                                            <th className="py-2 px-3 text-right">Valor Nuevo</th>
                                          </tr>
                                        </thead>
                                        <tbody
                                          className={`divide-y ${
                                            isDarkMode
                                              ? 'divide-white/[0.06] text-zinc-200'
                                              : 'divide-slate-100 text-slate-700'
                                          }`}
                                        >
                                          {proc.detectedChanges.slice(0, 50).map((chg, cIdx) => (
                                            <tr
                                              key={`${chg.sku || chg.model || cIdx}-${cIdx}`}
                                              className={
                                                isDarkMode
                                                  ? 'hover:bg-white/[0.03]'
                                                  : 'hover:bg-slate-50'
                                              }
                                            >
                                              <td
                                                className={`py-1.5 px-3 font-bold ${
                                                  isDarkMode ? 'text-white' : 'text-slate-900'
                                                }`}
                                              >
                                                {chg.sku || chg.model || chg['Model #'] || '-'}
                                              </td>
                                              <td className="py-1.5 px-3 opacity-80">
                                                {chg.column || chg.field || 'List Price'}
                                              </td>
                                              <td className="py-1.5 px-3 text-right opacity-60 line-through">
                                                {chg.old_value ?? chg.oldValue ?? '-'}
                                              </td>
                                              <td
                                                className={`py-1.5 px-3 text-right font-bold ${
                                                  isDarkMode ? 'text-white' : 'text-slate-900'
                                                }`}
                                              >
                                                {chg.new_value ?? chg.newValue ?? '-'}
                                              </td>
                                            </tr>
                                          ))}
                                        </tbody>
                                      </table>
                                    </div>
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        )}

                        {/* CONTENIDO TAB 3: RESPUESTAS DE LA IA & HISTORIAL DE CHAT DEL PROCESO */}
                        {activeDetailTab === 'chat' && (
                          <div className="space-y-2 max-h-72 overflow-y-auto custom-scrollbar">
                            {proc.chatHistory.length === 0 ? (
                              <div
                                className={`py-8 text-center text-xs font-mono border rounded-xl ${
                                  isDarkMode
                                    ? 'border-white/10 bg-black/40 text-zinc-400'
                                    : 'border-slate-200 bg-white text-slate-500'
                                }`}
                              >
                                No hay mensajes de chat guardados en este proceso.
                              </div>
                            ) : (
                              proc.chatHistory.slice(-20).map((msg, mIdx) => {
                                const isUser = msg.from === 'user' || msg.role === 'user';
                                return (
                                  <div
                                    key={msg.id || mIdx}
                                    className={`p-3 rounded-xl border text-xs ${
                                      isUser
                                        ? isDarkMode
                                          ? 'bg-white/10 border-white/20 text-white'
                                          : 'bg-slate-100 border-slate-300 text-slate-900'
                                        : isDarkMode
                                        ? 'bg-black/40 border-white/10 text-zinc-300'
                                        : 'bg-white border-slate-200 text-slate-700'
                                    }`}
                                  >
                                    <div className="flex items-center justify-between text-[9.5px] font-mono opacity-70 mb-1">
                                      <span className="font-bold uppercase tracking-wider">
                                        {isUser ? 'Usuario' : 'Alysa AI / MCP'}
                                      </span>
                                      <span>{msg.time || ''}</span>
                                    </div>
                                    <div className="whitespace-pre-wrap leading-relaxed text-[11.5px]">
                                      {msg.text || msg.content}
                                    </div>
                                  </div>
                                );
                              })
                            )}
                          </div>
                        )}

                        {/* CONTENIDO TAB 4: PASOS EJECUTADOS EN ESTE PROCESO */}
                        {activeDetailTab === 'events' && (
                          <div className="space-y-1.5 max-h-64 overflow-y-auto custom-scrollbar">
                            {proc.events.length === 0 ? (
                              <div
                                className={`py-8 text-center text-xs font-mono border rounded-xl ${
                                  isDarkMode
                                    ? 'border-white/10 bg-black/40 text-zinc-400'
                                    : 'border-slate-200 bg-white text-slate-500'
                                }`}
                              >
                                No hay eventos cronológicos en este proceso.
                              </div>
                            ) : (
                              proc.events.map((ev, eIdx) => (
                                <div
                                  key={`${ev.step || eIdx}-${eIdx}`}
                                  className={`p-2.5 rounded-xl border flex items-start justify-between gap-3 text-xs ${
                                    isDarkMode
                                      ? 'bg-black/40 border-white/10 hover:bg-white/[0.03]'
                                      : 'bg-white border-slate-200 hover:bg-slate-50'
                                  }`}
                                >
                                  <div className="flex items-start gap-2 min-w-0">
                                    <span
                                      className={`px-1.5 py-0.5 rounded-xl font-mono text-[9.5px] font-bold border shrink-0 ${
                                        isDarkMode
                                          ? 'bg-white/10 border-white/15 text-zinc-100'
                                          : 'bg-slate-100 border-slate-300 text-slate-800'
                                      }`}
                                    >
                                      #{ev.step || proc.events.length - eIdx}
                                    </span>
                                    <div className="min-w-0">
                                      <div
                                        className={`font-semibold ${
                                          isDarkMode ? 'text-white' : 'text-slate-900'
                                        }`}
                                      >
                                        {ev.title || ev.type}
                                      </div>
                                      <div
                                        className={`text-[11px] mt-0.5 ${
                                          isDarkMode ? 'text-zinc-400' : 'text-slate-600'
                                        }`}
                                      >
                                        {ev.description}
                                      </div>
                                    </div>
                                  </div>
                                  <span
                                    className={`text-[10px] font-mono shrink-0 ${
                                      isDarkMode ? 'text-zinc-500' : 'text-slate-400'
                                    }`}
                                  >
                                    {ev.time_label || ''}
                                  </span>
                                </div>
                              ))
                            )}
                          </div>
                        )}
                      </div>
              </div>
            </div>,
            document.body
          );
        })()}
    </div>
  );
}
