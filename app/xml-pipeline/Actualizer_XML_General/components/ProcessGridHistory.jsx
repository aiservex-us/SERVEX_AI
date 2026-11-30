'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  ArrowLeft,
  LayoutGrid,
  Database,
  History,
  FileCode2,
  Layers,
  Search,
  RefreshCw,
  FolderOpen,
  Sparkles,
  Clock,
  CheckCircle2,
  Table,
  Download,
  RotateCcw,
  Trash2,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  MessageSquare,
  ShieldCheck,
  Activity
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  supabase,
  getActiveTenantKey,
  getActiveUserIdSync,
  upsertGeneralProcessRecord,
  setActiveProcessHistoryIdSync,
  getActiveProcessHistoryIdSync,
  resolveStorageContent
} from '@/app/lib/supabaseClient';

export default function ProcessGridHistory({ isDarkMode = true, onBack }) {
  const [searchTerm, setSearchTerm] = useState('');
  const [activeTab, setActiveTab] = useState('all'); // 'all' | 'completed' | 'in_progress' | 'timeline'
  const [loading, setLoading] = useState(true);
  const [historyRecords, setHistoryRecords] = useState([]);
  const [liveSessionRecord, setLiveSessionRecord] = useState(null);
  const [expandedProcessId, setExpandedProcessId] = useState(null);
  const [detailTabByProcess, setDetailTabByProcess] = useState({}); // { [id]: 'schema' | 'audit' | 'chat' | 'events' }
  const [restoringId, setRestoringId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [downloadingKey, setDownloadingKey] = useState(null);

  const fetchGridData = useCallback(async () => {
    setLoading(true);
    try {
      const tenantKey = await getActiveTenantKey();
      let userId = getActiveUserIdSync();
      if (!userId) {
        try {
          const { data: sData } = await supabase.auth.getSession().catch(() => ({ data: {} }));
          userId = sData?.session?.user?.id || null;
        } catch (_) {}
      }

      // 1. Consultar todas las filas históricas del usuario en ClientsSERVEX_Process_History
      let historyList = [];
      if (userId) {
        const { data: histData, error: histErr } = await supabase
          .from('ClientsSERVEX_Process_History')
          .select(
            'id, created_at, updated_at, user_id, company_name, process_status, current_phase, phase_label, file_name, xml_name, storage_url, xml_raw, XM_CET_import, csv_raw, csv_new_raw, csv_edit_raw, CSV_final, xml_actualizer_raw, xml_structure_context, audit_report_json, audit_report_jsonP, audit_summary_markdown1, seguimiento_client, general_procces_chat'
          )
          .eq('user_id', userId)
          .order('id', { ascending: false })
          .limit(50);

        if (!histErr && Array.isArray(histData)) {
          historyList = histData;
        }
      }

      // 2. Consultar la sesión activa en vivo en ClientsSERVEX_General_Procces
      const { data: liveData } = await supabase
        .from('ClientsSERVEX_General_Procces')
        .select(
          'id, company_name, file_name, xml_name, xml_raw, XM_CET_import, csv_raw, csv_new_raw, csv_edit_raw, CSV_final, xml_actualizer_raw, xml_structure_context, audit_report_json, audit_summary_markdown1, seguimiento_client, general_procces_chat, created_at'
        )
        .eq('company_name', tenantKey)
        .order('id', { ascending: false })
        .limit(1)
        .maybeSingle();

      setLiveSessionRecord(liveData || null);

      // Si hay una sesión activa con catálogo cargado pero aún no estaba en ClientsSERVEX_Process_History, incluirla/sincronizarla
      const liveHasCatalog = Boolean(
        liveData &&
          (liveData.file_name ||
            liveData.xml_name ||
            liveData.xml_structure_context ||
            liveData.xml_actualizer_raw ||
            liveData.audit_report_json)
      );

      if (liveHasCatalog && historyList.length === 0 && userId) {
        try {
          await upsertGeneralProcessRecord(
            {
              company_name: tenantKey,
              file_name: liveData.file_name,
              xml_name: liveData.xml_name,
              xml_structure_context: liveData.xml_structure_context,
              audit_report_json: liveData.audit_report_json,
              audit_summary_markdown1: liveData.audit_summary_markdown1,
              xml_actualizer_raw: liveData.xml_actualizer_raw,
              seguimiento_client: liveData.seguimiento_client,
              general_procces_chat: liveData.general_procces_chat
            },
            tenantKey
          );
          const { data: refreshedHist } = await supabase
            .from('ClientsSERVEX_Process_History')
            .select(
              'id, created_at, updated_at, user_id, company_name, process_status, current_phase, phase_label, file_name, xml_name, storage_url, xml_raw, XM_CET_import, csv_raw, csv_new_raw, csv_edit_raw, CSV_final, xml_actualizer_raw, xml_structure_context, audit_report_json, audit_report_jsonP, audit_summary_markdown1, seguimiento_client, general_procces_chat'
            )
            .eq('user_id', userId)
            .order('id', { ascending: false })
            .limit(50);
          if (Array.isArray(refreshedHist) && refreshedHist.length > 0) {
            historyList = refreshedHist;
          }
        } catch (_) {}
      }

      // Fallback si el usuario es invitado sin user_id pero tiene sesión activa
      if (historyList.length === 0 && liveHasCatalog) {
        const inferredPhase = liveData.xml_actualizer_raw
          ? 4
          : liveData.audit_report_json
          ? 3
          : liveData.csv_new_raw || liveData.csv_edit_raw
          ? 2
          : 1;
        historyList = [
          {
            ...liveData,
            id: liveData.id || 1,
            current_phase: inferredPhase,
            process_status: inferredPhase === 4 ? 'completed' : `phase_${inferredPhase}`,
            phase_label:
              inferredPhase === 4
                ? 'Fase 4: Terminado · XML Certificado'
                : inferredPhase === 3
                ? 'Fase 3: Auditoría Comparativa IA'
                : inferredPhase === 2
                ? 'Fase 2: Matriz de Precios Editada'
                : 'Fase 1: Catálogo XML Ingerido',
            isLiveFallback: true
          }
        ];
      }

      setHistoryRecords(historyList);
      if (historyList.length > 0 && expandedProcessId === null) {
        setExpandedProcessId(historyList[0].id);
      }
    } catch (err) {
      console.warn('Error loading ProcessGridHistory:', err);
    } finally {
      setLoading(false);
    }
  }, [expandedProcessId]);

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

      const hasCertifiedXml = Boolean(rec.xml_actualizer_raw);
      const hasAudit = Boolean(audit || rec.audit_summary_markdown1);
      const hasEditedMatrix = Boolean(rec.csv_edit_raw || rec.csv_new_raw || rec.CSV_final);

      const phase = hasCertifiedXml
        ? 4
        : hasAudit
        ? Math.max(rec.current_phase || 3, 3)
        : hasEditedMatrix
        ? Math.max(rec.current_phase || 2, 2)
        : rec.current_phase || 1;

      const isCompleted = phase === 4 || rec.process_status === 'completed';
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

      return {
        raw: rec,
        id: rec.id,
        processNumber: historyRecords.length - index,
        fileName,
        catalogCode,
        createdAt: rec.created_at,
        updatedAt: rec.updated_at || rec.created_at,
        phase,
        phaseLabel,
        isCompleted,
        isCurrentActive,
        totalProducts,
        totalFeatures,
        totalOptions,
        fileSizeKb,
        hasAudit,
        hasCertifiedXml,
        hasEditedMatrix,
        changesCount,
        newModelsCount,
        deletedModelsCount,
        detectedChanges,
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
      const matchPhase = proc.phaseLabel.toLowerCase().includes(q);
      const matchCode = String(proc.catalogCode || '').toLowerCase().includes(q);
      const matchAudit = String(proc.auditMarkdown || '').toLowerCase().includes(q);
      const matchEvents = proc.events.some(
        (ev) =>
          String(ev.title || '').toLowerCase().includes(q) ||
          String(ev.description || '').toLowerCase().includes(q)
      );
      return matchName || matchPhase || matchCode || matchAudit || matchEvents;
    });
  }, [normalizedProcesses, activeTab, searchTerm]);

  const completedCount = useMemo(
    () => normalizedProcesses.filter((p) => p.isCompleted).length,
    [normalizedProcesses]
  );
  const inProgressCount = useMemo(
    () => normalizedProcesses.filter((p) => !p.isCompleted).length,
    [normalizedProcesses]
  );

  // Restaurar cualquier proceso histórico a la sesión activa (ClientsSERVEX_General_Procces)
  const handleRestoreProcessToWorkspace = async (proc) => {
    if (!proc?.raw || restoringId) return;
    setRestoringId(proc.id);
    try {
      const tenantKey = await getActiveTenantKey();
      const rec = proc.raw;

      setActiveProcessHistoryIdSync(proc.id);

      await upsertGeneralProcessRecord(
        {
          company_name: tenantKey,
          file_name: rec.file_name,
          xml_name: rec.xml_name,
          xml_raw: rec.xml_raw,
          XM_CET_import: rec.XM_CET_import,
          csv_raw: rec.csv_raw,
          csv_new_raw: rec.csv_new_raw,
          csv_edit_raw: rec.csv_edit_raw,
          CSV_final: rec.CSV_final,
          xml_actualizer_raw: rec.xml_actualizer_raw,
          xml_structure_context: rec.xml_structure_context,
          audit_report_json: rec.audit_report_json,
          audit_summary_markdown1: rec.audit_summary_markdown1,
          seguimiento_client: rec.seguimiento_client,
          general_procces_chat: rec.general_procces_chat,
          _skipHistorySync: true
        },
        tenantKey
      );

      if (typeof window !== 'undefined') {
        try {
          sessionStorage.removeItem('csv_raw');
          sessionStorage.removeItem('csv_edit_raw');
          sessionStorage.removeItem('xml_actualizer_raw');
          localStorage.removeItem(`csv_edit_raw_${tenantKey}`);
        } catch (_) {}
      }

      await fetchGridData();
      if (onBack) onBack();
    } catch (err) {
      console.error('Error restaurando proceso a la sesión activa:', err);
    } finally {
      setRestoringId(null);
    }
  };

  // Descargar cualquier artefacto guardado en la fila histórica (XML Original, CSV Editado o XML Certificado)
  const handleDownloadArtifact = async (proc, artifactType) => {
    const dlKey = `${proc.id}-${artifactType}`;
    if (downloadingKey) return;
    setDownloadingKey(dlKey);
    try {
      const rec = proc.raw;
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
      className={`w-full h-full flex flex-col overflow-hidden select-none font-sans ${
        isDarkMode ? 'bg-[#09090b] text-zinc-100' : 'bg-slate-50 text-slate-800'
      }`}
    >
      {/* ── TOP HEADER / ACCIONES ── */}
      <header
        className={`h-14 shrink-0 px-4 flex items-center justify-between border-b backdrop-blur-xl ${
          isDarkMode
            ? 'bg-[#0c0c0e]/80 border-white/10 shadow-[0_4px_24px_rgba(0,0,0,0.4)]'
            : 'bg-white/85 border-slate-200 shadow-xs'
        }`}
      >
        <div className="flex items-center gap-3">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold border transition-all cursor-pointer ${
                isDarkMode
                  ? 'bg-white/5 hover:bg-white/15 text-zinc-300 border-white/15'
                  : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200 shadow-2xs'
              }`}
            >
              <ArrowLeft size={13} />
              <span>Volver</span>
            </button>
          )}

          <div className="h-4 w-[1px] bg-white/10 hidden sm:block" />

          <div className="flex items-center gap-2">
            <div
              className={`p-1.5 rounded-lg border ${
                isDarkMode
                  ? 'bg-white/10 border-white/20 text-white'
                  : 'bg-slate-100 border-slate-300 text-slate-800'
              }`}
            >
              <LayoutGrid size={15} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xs sm:text-sm font-bold tracking-tight">
                  Galería e Historial de Procesos &amp; Catálogos
                </h1>
                <span
                  className={`text-[9.5px] uppercase tracking-wider font-semibold px-1.5 py-0.5 rounded border ${
                    isDarkMode
                      ? 'bg-white/10 text-white border-white/20'
                      : 'bg-zinc-100 text-zinc-900 border-zinc-300'
                  }`}
                >
                  {normalizedProcesses.length} {normalizedProcesses.length === 1 ? 'Proceso' : 'Procesos'}
                </span>
              </div>
              <p
                className={`text-[10.5px] hidden sm:block ${
                  isDarkMode ? 'text-zinc-400' : 'text-slate-500'
                }`}
              >
                Bóveda multi-catálogo en Supabase (<code className="font-mono">ClientsSERVEX_Process_History</code>) con esquema XML, cambios, auditorías IA y fases
              </p>
            </div>
          </div>
        </div>

        {/* Acciones de Cabecera */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={fetchGridData}
            className={`flex items-center gap-1.5 px-2.5 py-1 text-xs border rounded-md cursor-pointer transition-colors ${
              isDarkMode
                ? 'bg-white/5 hover:bg-white/10 border-white/10 text-zinc-300'
                : 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-700'
            }`}
            title="Sincronizar galería desde ClientsSERVEX_Process_History"
          >
            <RefreshCw size={12} className={loading ? 'animate-spin text-zinc-400' : 'text-zinc-400'} />
            <span className="text-[11px] font-mono hidden sm:inline">Sincronizar</span>
          </button>
          <div
            className={`flex items-center gap-1.5 px-2.5 py-1 text-xs border rounded-md ${
              isDarkMode
                ? 'bg-white/5 border-white/10 text-zinc-300'
                : 'bg-slate-100 border-slate-200 text-slate-700'
            }`}
          >
            <Database size={12} className="text-zinc-400" />
            <span className="text-[11px] font-mono">Bóveda RLS Activa</span>
          </div>
        </div>
      </header>

      {/* ── BARRA DE BÚSQUEDA Y FILTROS DE GALERÍA ── */}
      <div
        className={`px-4 py-3 shrink-0 border-b flex flex-wrap items-center justify-between gap-3 ${
          isDarkMode ? 'bg-[#09090b]/60 border-white/10' : 'bg-white/60 border-slate-200'
        }`}
      >
        <div className="flex items-center gap-2 flex-1 min-w-[220px] max-w-md">
          <div
            className={`w-full flex items-center gap-2 px-3 py-1.5 border text-xs rounded-md ${
              isDarkMode
                ? 'bg-white/5 border-white/10 text-white focus-within:border-white/30'
                : 'bg-white border-slate-200 text-slate-900 focus-within:border-slate-400 shadow-2xs'
            }`}
          >
            <Search size={13} className="text-zinc-400 shrink-0" />
            <input
              type="text"
              placeholder="Buscar catálogo, código, fase, cambios o reporte IA..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full bg-transparent outline-none text-xs placeholder:text-zinc-500"
            />
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => setActiveTab('all')}
            className={`px-2.5 py-1 text-[11px] font-medium border rounded-md cursor-pointer transition-all ${
              activeTab === 'all'
                ? isDarkMode
                  ? 'bg-white text-zinc-950 font-bold border-white'
                  : 'bg-slate-900 text-white font-bold border-slate-900'
                : isDarkMode
                ? 'bg-white/5 text-zinc-400 border-white/10 hover:text-white'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
            }`}
          >
            Todos los Procesos ({normalizedProcesses.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('completed')}
            className={`px-2.5 py-1 text-[11px] font-medium border rounded-md cursor-pointer transition-all ${
              activeTab === 'completed'
                ? isDarkMode
                  ? 'bg-white text-zinc-950 font-bold border-white'
                  : 'bg-slate-900 text-white font-bold border-slate-900'
                : isDarkMode
                ? 'bg-white/5 text-zinc-400 border-white/10 hover:text-white'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
            }`}
          >
            Terminados · Fase 4 ({completedCount})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('in_progress')}
            className={`px-2.5 py-1 text-[11px] font-medium border rounded-md cursor-pointer transition-all ${
              activeTab === 'in_progress'
                ? isDarkMode
                  ? 'bg-white text-zinc-950 font-bold border-white'
                  : 'bg-slate-900 text-white font-bold border-slate-900'
                : isDarkMode
                ? 'bg-white/5 text-zinc-400 border-white/10 hover:text-white'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
            }`}
          >
            En Proceso · Fases 1-3 ({inProgressCount})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('timeline')}
            className={`px-2.5 py-1 text-[11px] font-medium border rounded-md cursor-pointer transition-all ${
              activeTab === 'timeline'
                ? isDarkMode
                  ? 'bg-white text-zinc-950 font-bold border-white'
                  : 'bg-slate-900 text-white font-bold border-slate-900'
                : isDarkMode
                ? 'bg-white/5 text-zinc-400 border-white/10 hover:text-white'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
            }`}
          >
            Bitácora de Eventos ({allTrackingEvents.length})
          </button>
        </div>
      </div>

      {/* ── CUERPO PRINCIPAL: GALERÍA DE PROCESOS Y DETALLE ── */}
      <main className="flex-1 overflow-y-auto p-4 sm:p-6 custom-scrollbar select-text">
        <div className="max-w-6xl mx-auto space-y-6">
          {/* Métricas globales del historial del usuario */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div
              className={`p-4 border rounded-xl transition-all ${
                isDarkMode ? 'bg-white/[0.03] border-white/10' : 'bg-white border-slate-200 shadow-xs'
              }`}
            >
              <div className="flex items-center justify-between text-xs mb-1">
                <span className={isDarkMode ? 'text-zinc-400' : 'text-slate-500'}>
                  Catálogos en Galería
                </span>
                <FolderOpen size={14} className={isDarkMode ? 'text-zinc-400' : 'text-slate-500'} />
              </div>
              <div className="text-xl font-bold tracking-tight">{normalizedProcesses.length}</div>
              <div className={`text-[10.5px] mt-1 ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`}>
                Filas almacenadas por usuario
              </div>
            </div>

            <div
              className={`p-4 border rounded-xl transition-all ${
                isDarkMode ? 'bg-white/[0.03] border-white/10' : 'bg-white border-slate-200 shadow-xs'
              }`}
            >
              <div className="flex items-center justify-between text-xs mb-1">
                <span className={isDarkMode ? 'text-zinc-400' : 'text-slate-500'}>
                  Procesos Terminados
                </span>
                <CheckCircle2 size={14} className={isDarkMode ? 'text-zinc-300' : 'text-slate-700'} />
              </div>
              <div className="text-xl font-bold tracking-tight">{completedCount}</div>
              <div className={`text-[10.5px] mt-1 ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`}>
                Con XML Certificado inyectado (Fase 4)
              </div>
            </div>

            <div
              className={`p-4 border rounded-xl transition-all ${
                isDarkMode ? 'bg-white/[0.03] border-white/10' : 'bg-white border-slate-200 shadow-xs'
              }`}
            >
              <div className="flex items-center justify-between text-xs mb-1">
                <span className={isDarkMode ? 'text-zinc-400' : 'text-slate-500'}>
                  En Edición / Auditoría
                </span>
                <Layers size={14} className={isDarkMode ? 'text-zinc-400' : 'text-slate-500'} />
              </div>
              <div className="text-xl font-bold tracking-tight">{inProgressCount}</div>
              <div className={`text-[10.5px] mt-1 ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`}>
                Listos para retomar en Fases 1, 2 o 3
              </div>
            </div>

            <div
              className={`p-4 border rounded-xl transition-all ${
                isDarkMode ? 'bg-white/[0.03] border-white/10' : 'bg-white border-slate-200 shadow-xs'
              }`}
            >
              <div className="flex items-center justify-between text-xs mb-1">
                <span className={isDarkMode ? 'text-zinc-400' : 'text-slate-500'}>
                  Cambios Auditados
                </span>
                <Activity size={14} className={isDarkMode ? 'text-zinc-400' : 'text-slate-500'} />
              </div>
              <div className="text-xl font-bold tracking-tight">
                {normalizedProcesses.reduce((acc, p) => acc + (Number(p.changesCount) || 0), 0)}
              </div>
              <div className={`text-[10.5px] mt-1 ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`}>
                Modificaciones de precios y celdas registradas
              </div>
            </div>
          </div>

          {/* Vista de Bitácora Global si el tab es 'timeline' */}
          {activeTab === 'timeline' ? (
            <div
              className={`border rounded-xl overflow-hidden ${
                isDarkMode ? 'bg-[#0c0c0e]/70 border-white/10' : 'bg-white border-slate-200 shadow-xs'
              }`}
            >
              <div
                className={`px-4 py-3 border-b flex items-center justify-between ${
                  isDarkMode ? 'border-white/10 bg-white/[0.02]' : 'border-slate-200 bg-slate-50/50'
                }`}
              >
                <div className="flex items-center gap-2">
                  <History size={14} className="text-zinc-400" />
                  <h2 className="text-xs font-semibold tracking-wide uppercase">
                    Bitácora Cronológica de Todos los Procesos ({allTrackingEvents.length})
                  </h2>
                </div>
              </div>

              {allTrackingEvents.length === 0 ? (
                <div className="py-12 px-6 text-center text-xs opacity-60">
                  No hay eventos registrados todavía.
                </div>
              ) : (
                <div className="divide-y divide-white/10">
                  {allTrackingEvents.map((ev, idx) => (
                    <div
                      key={`${ev.processId}-${ev.step || idx}-${idx}`}
                      className={`p-3.5 flex items-start justify-between gap-3 text-xs ${
                        isDarkMode ? 'hover:bg-white/[0.03]' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span
                          className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold shrink-0 border ${
                            isDarkMode
                              ? 'bg-white/10 text-zinc-200 border-white/15'
                              : 'bg-slate-100 text-slate-800 border-slate-300'
                          }`}
                        >
                          Proceso #{ev.processNumber} · Paso {ev.step || idx + 1}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold">{ev.title || ev.type}</span>
                            <span className="text-[10px] font-mono opacity-60">({ev.fileName})</span>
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
          ) : filteredProcesses.length === 0 ? (
            /* Estado Vacío */
            <div
              className={`border rounded-xl py-16 px-6 flex flex-col items-center justify-center text-center ${
                isDarkMode ? 'bg-[#0c0c0e]/70 border-white/10' : 'bg-white border-slate-200 shadow-xs'
              }`}
            >
              <div
                className={`w-14 h-14 rounded-xl border flex items-center justify-center mb-4 ${
                  isDarkMode
                    ? 'bg-white/5 border-white/15 text-zinc-300'
                    : 'bg-slate-100 border-slate-300 text-slate-700'
                }`}
              >
                <LayoutGrid size={26} />
              </div>

              <h3 className="text-sm font-bold tracking-tight mb-1">
                Galería de Procesos Preparada
              </h3>
              <p
                className={`text-xs max-w-md leading-relaxed mb-6 ${
                  isDarkMode ? 'text-zinc-400' : 'text-slate-500'
                }`}
              >
                Cada vez que subas un catálogo XML, edites su matriz, ejecutes la auditoría comparativa o inyectes los cambios al XML final, el proceso completo quedará guardado aquí como una tarjeta histórica independiente.
              </p>

              <div
                className={`inline-flex items-center gap-2 px-3 py-1.5 border text-xs font-mono rounded-md ${
                  isDarkMode
                    ? 'bg-white/5 border-white/10 text-zinc-300'
                    : 'bg-slate-50 border-slate-200 text-slate-700'
                }`}
              >
                <Sparkles size={12} />
                <span>Conectado a ClientsSERVEX_Process_History</span>
              </div>
            </div>
          ) : (
            /* ── LISTA DE TARJETAS DE PROCESOS (GALERÍA MULTI-FILA) ── */
            <div className="space-y-4">
              {filteredProcesses.map((proc) => {
                const isExpanded = expandedProcessId === proc.id;
                const activeDetailTab = detailTabByProcess[proc.id] || 'schema';

                return (
                  <div
                    key={proc.id}
                    className={`border rounded-xl overflow-hidden transition-all ${
                      isDarkMode
                        ? proc.isCurrentActive
                          ? 'bg-[#0c0c0e]/90 border-white/30 shadow-[0_8px_30px_rgba(0,0,0,0.45)]'
                          : 'bg-[#0c0c0e]/70 border-white/10 hover:border-white/20'
                        : proc.isCurrentActive
                        ? 'bg-white border-slate-400 shadow-md'
                        : 'bg-white border-slate-200 shadow-xs'
                    }`}
                  >
                    {/* Cabecera principal de la tarjeta del proceso */}
                    <div className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      <div className="flex items-start gap-3.5 min-w-0">
                        <div
                          className={`w-11 h-11 rounded-xl border flex flex-col items-center justify-center shrink-0 font-mono ${
                            proc.isCompleted
                              ? isDarkMode
                                ? 'bg-white text-zinc-950 border-white font-bold'
                                : 'bg-zinc-900 text-white border-zinc-900 font-bold'
                              : isDarkMode
                              ? 'bg-white/5 text-zinc-200 border-white/15'
                              : 'bg-slate-100 text-slate-800 border-slate-300'
                          }`}
                        >
                          <span className="text-[9px] uppercase tracking-wider opacity-70">PROC</span>
                          <span className="text-xs font-bold leading-none">#{proc.processNumber}</span>
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs sm:text-sm font-bold font-mono truncate">
                              {proc.fileName}
                            </span>

                            {proc.isCurrentActive && (
                              <span
                                className={`text-[9.5px] font-mono font-bold uppercase px-2 py-0.5 rounded border ${
                                  isDarkMode
                                    ? 'bg-white text-zinc-950 border-white'
                                    : 'bg-zinc-900 text-white border-zinc-900'
                                }`}
                              >
                                Sesión Activa
                              </span>
                            )}

                            <span
                              className={`text-[10px] font-mono font-semibold px-2 py-0.5 rounded border inline-flex items-center gap-1 ${
                                proc.isCompleted
                                  ? isDarkMode
                                    ? 'bg-white/15 text-white border-white/30'
                                    : 'bg-zinc-900 text-white border-zinc-900'
                                  : isDarkMode
                                  ? 'bg-white/5 text-zinc-300 border-white/15'
                                  : 'bg-slate-100 text-slate-700 border-slate-300'
                              }`}
                            >
                              {proc.isCompleted ? <CheckCircle2 size={10} /> : <Clock size={10} />}
                              <span>{proc.phaseLabel}</span>
                            </span>

                            {proc.fileSizeKb && (
                              <span
                                className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                                  isDarkMode
                                    ? 'bg-white/5 border-white/10 text-zinc-400'
                                    : 'bg-slate-50 border-slate-200 text-slate-600'
                                }`}
                              >
                                {proc.fileSizeKb} KB
                              </span>
                            )}

                            {proc.hasCertifiedXml && (
                              <span
                                className={`text-[9.5px] font-mono font-bold px-2 py-0.5 rounded border inline-flex items-center gap-1 ${
                                  isDarkMode
                                    ? 'bg-white/10 text-zinc-100 border-white/25'
                                    : 'bg-slate-100 text-slate-900 border-slate-300'
                                }`}
                                title="Estructura DOM XML, FeatureRefs y Precios certificados para CET Designer"
                              >
                                <ShieldCheck size={10} />
                                <span>100% CET Schema Certified</span>
                              </span>
                            )}
                          </div>

                          {/* Métricas resumidas del catálogo y sus cambios */}
                          <div
                            className={`text-[11px] mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 ${
                              isDarkMode ? 'text-zinc-400' : 'text-slate-600'
                            }`}
                          >
                            <span>
                              SKUs: <strong className={isDarkMode ? 'text-zinc-200' : 'text-slate-900'}>{proc.totalProducts}</strong>
                            </span>
                            <span>·</span>
                            <span>
                              Features: <strong className={isDarkMode ? 'text-zinc-200' : 'text-slate-900'}>{proc.totalFeatures}</strong>
                            </span>
                            <span>·</span>
                            <span>
                              Opciones: <strong className={isDarkMode ? 'text-zinc-200' : 'text-slate-900'}>{proc.totalOptions}</strong>
                            </span>
                            {proc.hasAudit && (
                              <>
                                <span>·</span>
                                <span>
                                  Cambios aplicados:{' '}
                                  <strong className={isDarkMode ? 'text-white' : 'text-slate-900'}>
                                    {proc.changesCount} celdas
                                  </strong>{' '}
                                  ({proc.newModelsCount} nuevos / {proc.deletedModelsCount} eliminados)
                                </span>
                              </>
                            )}
                            <span>·</span>
                            <span className="font-mono text-[10px] opacity-75">
                              Actualizado: {formatDateLabel(proc.updatedAt)}
                            </span>
                          </div>

                          {/* Barra visual de progreso de las 4 Fases */}
                          <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                            {PHASE_STEPS.map((st) => {
                              const reached = proc.phase >= st.num;
                              const isCurrent = proc.phase === st.num;
                              return (
                                <div
                                  key={st.num}
                                  className={`px-2 py-1 rounded border text-[10px] font-mono flex items-center gap-1.5 truncate ${
                                    reached
                                      ? isCurrent
                                        ? isDarkMode
                                          ? 'bg-white text-zinc-950 border-white font-bold'
                                          : 'bg-zinc-900 text-white border-zinc-900 font-bold'
                                        : isDarkMode
                                        ? 'bg-white/10 text-zinc-200 border-white/20'
                                        : 'bg-slate-200 text-slate-800 border-slate-300'
                                      : isDarkMode
                                      ? 'bg-white/[0.02] text-zinc-600 border-white/5'
                                      : 'bg-slate-50 text-slate-400 border-slate-200'
                                  }`}
                                >
                                  <CheckCircle2 size={10} className="shrink-0" />
                                  <span className="truncate">{st.title}</span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>

                      {/* Botones de Acción de cada Proceso */}
                      <div className="flex items-center gap-2 flex-wrap shrink-0">
                        {proc.hasCertifiedXml && (
                          <button
                            type="button"
                            onClick={() => handleDownloadArtifact(proc, 'xml_certified')}
                            disabled={downloadingKey === `${proc.id}-xml_certified`}
                            className={`px-2.5 py-1.5 rounded-md text-[11px] font-bold border flex items-center gap-1.5 cursor-pointer transition-all ${
                              isDarkMode
                                ? 'bg-white text-zinc-950 hover:bg-zinc-200 border-white'
                                : 'bg-zinc-900 text-white hover:bg-zinc-800 border-zinc-900'
                            }`}
                            title="Descargar XML Certificado con los cambios inyectados"
                          >
                            <Download size={12} />
                            <span>XML Certificado</span>
                          </button>
                        )}

                        {proc.hasEditedMatrix && (
                          <button
                            type="button"
                            onClick={() => handleDownloadArtifact(proc, 'csv_edited')}
                            disabled={downloadingKey === `${proc.id}-csv_edited`}
                            className={`px-2.5 py-1.5 rounded-md text-[11px] font-semibold border flex items-center gap-1.5 cursor-pointer transition-all ${
                              isDarkMode
                                ? 'bg-white/5 hover:bg-white/15 text-zinc-200 border-white/15'
                                : 'bg-white hover:bg-slate-100 text-slate-800 border-slate-300'
                            }`}
                            title="Descargar matriz CSV editada de este proceso"
                          >
                            <FileSpreadsheet size={12} />
                            <span>CSV Matriz</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => handleRestoreProcessToWorkspace(proc)}
                          disabled={restoringId === proc.id}
                          className={`px-2.5 py-1.5 rounded-md text-[11px] font-semibold border flex items-center gap-1.5 cursor-pointer transition-all ${
                            isDarkMode
                              ? 'bg-white/5 hover:bg-white/15 text-zinc-200 border-white/15'
                              : 'bg-white hover:bg-slate-100 text-slate-800 border-slate-300'
                          }`}
                          title="Cargar este proceso en el espacio de trabajo activo para seguir editándolo o inspeccionarlo"
                        >
                          <RotateCcw size={12} className={restoringId === proc.id ? 'animate-spin' : ''} />
                          <span>{proc.isCurrentActive ? 'Abrir en Editor' : 'Retomar Proceso'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setExpandedProcessId(isExpanded ? null : proc.id)}
                          className={`px-2.5 py-1.5 rounded-md text-[11px] font-semibold border flex items-center gap-1 cursor-pointer transition-all ${
                            isDarkMode
                              ? 'bg-white/5 hover:bg-white/15 text-zinc-300 border-white/10'
                              : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
                          }`}
                        >
                          <span>{isExpanded ? 'Ocultar Detalle' : 'Ver Expediente'}</span>
                          {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                        </button>

                        {!proc.raw.isLiveFallback && (
                          <button
                            type="button"
                            onClick={() => handleDeleteHistoryRow(proc.id)}
                            disabled={deletingId === proc.id}
                            className={`p-1.5 rounded-md border cursor-pointer transition-colors ${
                              isDarkMode
                                ? 'bg-white/5 hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300 border-white/10'
                                : 'bg-white hover:bg-rose-50 text-slate-400 hover:text-rose-600 border-slate-200'
                            }`}
                            title="Eliminar este proceso del historial"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* ── EXPEDIENTE EXPANDIBLE DEL PROCESO (ESQUEMA XML, CAMBIOS, AUDITORÍA IA, CHAT Y EVENTOS) ── */}
                    {isExpanded && (
                      <div
                        className={`border-t px-4 py-4 space-y-4 ${
                          isDarkMode ? 'border-white/10 bg-black/40' : 'border-slate-200 bg-slate-50/70'
                        }`}
                      >
                        {/* Sub-tabs del expediente del proceso */}
                        <div className="flex items-center justify-between flex-wrap gap-2 border-b pb-2.5 border-white/10">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() =>
                                setDetailTabByProcess((prev) => ({ ...prev, [proc.id]: 'schema' }))
                              }
                              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border flex items-center gap-1.5 cursor-pointer transition-all ${
                                activeDetailTab === 'schema'
                                  ? isDarkMode
                                    ? 'bg-white text-zinc-950 border-white'
                                    : 'bg-zinc-900 text-white border-zinc-900'
                                  : isDarkMode
                                  ? 'bg-white/5 text-zinc-400 border-white/10 hover:text-white'
                                  : 'bg-white text-slate-600 border-slate-200'
                              }`}
                            >
                              <FileCode2 size={12} />
                              <span>Esquema XML &amp; Opciones</span>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                setDetailTabByProcess((prev) => ({ ...prev, [proc.id]: 'audit' }))
                              }
                              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border flex items-center gap-1.5 cursor-pointer transition-all ${
                                activeDetailTab === 'audit'
                                  ? isDarkMode
                                    ? 'bg-white text-zinc-950 border-white'
                                    : 'bg-zinc-900 text-white border-zinc-900'
                                  : isDarkMode
                                  ? 'bg-white/5 text-zinc-400 border-white/10 hover:text-white'
                                  : 'bg-white text-slate-600 border-slate-200'
                              }`}
                            >
                              <ShieldCheck size={12} />
                              <span>Auditoría IA &amp; Cambios ({proc.changesCount})</span>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                setDetailTabByProcess((prev) => ({ ...prev, [proc.id]: 'chat' }))
                              }
                              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border flex items-center gap-1.5 cursor-pointer transition-all ${
                                activeDetailTab === 'chat'
                                  ? isDarkMode
                                    ? 'bg-white text-zinc-950 border-white'
                                    : 'bg-zinc-900 text-white border-zinc-900'
                                  : isDarkMode
                                  ? 'bg-white/5 text-zinc-400 border-white/10 hover:text-white'
                                  : 'bg-white text-slate-600 border-slate-200'
                              }`}
                            >
                              <MessageSquare size={12} />
                              <span>Respuestas IA &amp; Conversación ({proc.chatHistory.length})</span>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                setDetailTabByProcess((prev) => ({ ...prev, [proc.id]: 'events' }))
                              }
                              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border flex items-center gap-1.5 cursor-pointer transition-all ${
                                activeDetailTab === 'events'
                                  ? isDarkMode
                                    ? 'bg-white text-zinc-950 border-white'
                                    : 'bg-zinc-900 text-white border-zinc-900'
                                  : isDarkMode
                                  ? 'bg-white/5 text-zinc-400 border-white/10 hover:text-white'
                                  : 'bg-white text-slate-600 border-slate-200'
                              }`}
                            >
                              <History size={12} />
                              <span>Pasos Ejecutados ({proc.events.length})</span>
                            </button>
                          </div>

                          {/* Accesos directos a herramientas si es la sesión activa */}
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={async () => {
                                if (!proc.isCurrentActive) {
                                  await handleRestoreProcessToWorkspace(proc);
                                }
                                if (typeof window !== 'undefined') {
                                  window.dispatchEvent(new CustomEvent('openCatalogEditor'));
                                }
                              }}
                              className={`px-2.5 py-1 rounded-md text-[10.5px] font-mono border flex items-center gap-1 cursor-pointer ${
                                isDarkMode
                                  ? 'bg-white/5 hover:bg-white/15 text-zinc-200 border-white/15'
                                  : 'bg-white hover:bg-slate-100 text-slate-800 border-slate-300'
                              }`}
                            >
                              <Table size={11} />
                              <span>Export Data Client (STEP 2)</span>
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                if (!proc.isCurrentActive) {
                                  await handleRestoreProcessToWorkspace(proc);
                                }
                                if (typeof window !== 'undefined') {
                                  window.dispatchEvent(
                                    new CustomEvent('navigateTo', { detail: 'xml_viewer' })
                                  );
                                }
                              }}
                              className={`px-2.5 py-1 rounded-md text-[10.5px] font-mono border flex items-center gap-1 cursor-pointer ${
                                isDarkMode
                                  ? 'bg-white/5 hover:bg-white/15 text-zinc-200 border-white/15'
                                  : 'bg-white hover:bg-slate-100 text-slate-800 border-slate-300'
                              }`}
                            >
                              <FileCode2 size={11} />
                              <span>Visor XML (STEP 3)</span>
                            </button>
                          </div>
                        </div>

                        {/* CONTENIDO TAB 1: ESQUEMA XML & ESTRUCTURA */}
                        {activeDetailTab === 'schema' && (
                          <div className="space-y-3">
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                              <div
                                className={`p-3 rounded-lg border ${
                                  isDarkMode ? 'bg-white/[0.03] border-white/10' : 'bg-white border-slate-200'
                                }`}
                              >
                                <div className="text-[10px] font-mono uppercase opacity-60">Archivo Maestro</div>
                                <div className="text-xs font-bold font-mono truncate mt-0.5">
                                  {proc.fileName}
                                </div>
                              </div>
                              <div
                                className={`p-3 rounded-lg border ${
                                  isDarkMode ? 'bg-white/[0.03] border-white/10' : 'bg-white border-slate-200'
                                }`}
                              >
                                <div className="text-[10px] font-mono uppercase opacity-60">SKUs / Productos</div>
                                <div className="text-xs font-bold font-mono mt-0.5">
                                  {proc.totalProducts} modelos
                                </div>
                              </div>
                              <div
                                className={`p-3 rounded-lg border ${
                                  isDarkMode ? 'bg-white/[0.03] border-white/10' : 'bg-white border-slate-200'
                                }`}
                              >
                                <div className="text-[10px] font-mono uppercase opacity-60">Features / Grupos</div>
                                <div className="text-xs font-bold font-mono mt-0.5">
                                  {proc.totalFeatures} features
                                </div>
                              </div>
                              <div
                                className={`p-3 rounded-lg border ${
                                  isDarkMode ? 'bg-white/[0.03] border-white/10' : 'bg-white border-slate-200'
                                }`}
                              >
                                <div className="text-[10px] font-mono uppercase opacity-60">Opciones de Precio</div>
                                <div className="text-xs font-bold font-mono mt-0.5">
                                  {proc.totalOptions} opciones
                                </div>
                              </div>
                            </div>

                            {Array.isArray(proc.struct?.commercial_options_list) &&
                              proc.struct.commercial_options_list.length > 0 && (
                                <div
                                  className={`p-3 rounded-lg border ${
                                    isDarkMode ? 'bg-white/[0.02] border-white/10' : 'bg-white border-slate-200'
                                  }`}
                                >
                                  <div className="text-[10px] font-mono font-bold uppercase tracking-wider opacity-70 mb-2">
                                    Opciones Comerciales y Recargos Detectados en el Esquema XML (
                                    {proc.struct.commercial_options_list.length})
                                  </div>
                                  <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto custom-scrollbar">
                                    {proc.struct.commercial_options_list.slice(0, 60).map((opt, i) => (
                                      <span
                                        key={`${opt.code || i}-${i}`}
                                        className={`px-2 py-0.5 rounded text-[10px] font-mono border ${
                                          isDarkMode
                                            ? 'bg-white/5 border-white/10 text-zinc-300'
                                            : 'bg-slate-100 border-slate-200 text-slate-700'
                                        }`}
                                      >
                                        <strong>{opt.code}</strong>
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
                              <div className="py-8 text-center text-xs opacity-60 font-mono">
                                Este proceso aún no tiene auditoría comparativa registrada (Fase 1-2).
                              </div>
                            ) : (
                              <>
                                {proc.auditMarkdown && (
                                  <div
                                    className={`p-3.5 rounded-lg border text-xs leading-relaxed max-h-72 overflow-y-auto custom-scrollbar ${
                                      isDarkMode
                                        ? 'bg-white/[0.03] border-white/10 text-zinc-200'
                                        : 'bg-white border-slate-200 text-slate-700'
                                    }`}
                                  >
                                    <div className="text-[10px] font-mono font-bold uppercase tracking-wider opacity-60 mb-2">
                                      Explicación y Dictamen de Auditoría IA (`audit_summary_markdown1`)
                                    </div>
                                    <div className="prose prose-xs max-w-none">
                                      <ReactMarkdown remarkPlugins={[remarkGfm]}>
                                        {proc.auditMarkdown}
                                      </ReactMarkdown>
                                    </div>
                                  </div>
                                )}

                                {proc.detectedChanges.length > 0 && (
                                  <div
                                    className={`rounded-lg border overflow-hidden ${
                                      isDarkMode ? 'border-white/10 bg-white/[0.02]' : 'border-slate-200 bg-white'
                                    }`}
                                  >
                                    <div className="px-3 py-2 border-b border-white/10 flex items-center justify-between text-[10.5px] font-mono font-bold">
                                      <span>
                                        Muestra de Cambios Detectados e Inyectados ({proc.detectedChanges.length} total)
                                      </span>
                                      <span className="opacity-60">Mostrando primeros 50</span>
                                    </div>
                                    <div className="max-h-64 overflow-y-auto custom-scrollbar">
                                      <table className="w-full text-left border-collapse text-[11px] font-mono">
                                        <thead>
                                          <tr
                                            className={`border-b ${
                                              isDarkMode
                                                ? 'border-white/10 bg-white/5 text-zinc-300'
                                                : 'border-slate-200 bg-slate-100 text-slate-700'
                                            }`}
                                          >
                                            <th className="py-1.5 px-3">SKU / Modelo</th>
                                            <th className="py-1.5 px-3">Columna / Opción</th>
                                            <th className="py-1.5 px-3">Valor Anterior</th>
                                            <th className="py-1.5 px-3">Valor Nuevo</th>
                                          </tr>
                                        </thead>
                                        <tbody className="divide-y divide-white/5">
                                          {proc.detectedChanges.slice(0, 50).map((chg, cIdx) => (
                                            <tr key={`${chg.sku || chg.model || cIdx}-${cIdx}`}>
                                              <td className="py-1.5 px-3 font-bold">
                                                {chg.sku || chg.model || chg['Model #'] || '-'}
                                              </td>
                                              <td className="py-1.5 px-3 opacity-80">
                                                {chg.column || chg.field || 'List Price'}
                                              </td>
                                              <td className="py-1.5 px-3 opacity-60 line-through">
                                                {chg.old_value ?? chg.oldValue ?? '-'}
                                              </td>
                                              <td className="py-1.5 px-3 font-bold">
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
                              <div className="py-8 text-center text-xs opacity-60 font-mono">
                                No hay mensajes de chat guardados en este proceso.
                              </div>
                            ) : (
                              proc.chatHistory.slice(-20).map((msg, mIdx) => {
                                const isUser = msg.from === 'user' || msg.role === 'user';
                                return (
                                  <div
                                    key={msg.id || mIdx}
                                    className={`p-2.5 rounded-lg border text-xs ${
                                      isUser
                                        ? isDarkMode
                                          ? 'bg-white/10 border-white/20 text-white'
                                          : 'bg-slate-200 border-slate-300 text-slate-900'
                                        : isDarkMode
                                        ? 'bg-white/[0.03] border-white/10 text-zinc-300'
                                        : 'bg-white border-slate-200 text-slate-700'
                                    }`}
                                  >
                                    <div className="flex items-center justify-between text-[10px] font-mono opacity-60 mb-1">
                                      <span className="font-bold uppercase">
                                        {isUser ? 'Usuario' : 'Alysa AI / MCP'}
                                      </span>
                                      <span>{msg.time || ''}</span>
                                    </div>
                                    <div className="whitespace-pre-wrap leading-relaxed text-[11px]">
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
                              <div className="py-8 text-center text-xs opacity-60 font-mono">
                                No hay eventos cronológicos en este proceso.
                              </div>
                            ) : (
                              proc.events.map((ev, eIdx) => (
                                <div
                                  key={`${ev.step || eIdx}-${eIdx}`}
                                  className={`p-2.5 rounded-lg border flex items-start justify-between gap-3 text-xs ${
                                    isDarkMode
                                      ? 'bg-white/[0.02] border-white/10'
                                      : 'bg-white border-slate-200'
                                  }`}
                                >
                                  <div className="flex items-start gap-2 min-w-0">
                                    <span className="px-1.5 py-0.5 rounded font-mono text-[10px] font-bold bg-white/10">
                                      #{ev.step || proc.events.length - eIdx}
                                    </span>
                                    <div className="min-w-0">
                                      <div className="font-semibold">{ev.title || ev.type}</div>
                                      <div className="text-[11px] opacity-75 mt-0.5">{ev.description}</div>
                                    </div>
                                  </div>
                                  <span className="text-[10px] font-mono opacity-60 shrink-0">
                                    {ev.time_label || ''}
                                  </span>
                                </div>
                              ))
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
