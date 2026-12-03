'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  ArrowUpRight,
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
  X,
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
  resolveStorageContent,
  flushCurrentWorkspaceDraftToHistory
} from '@/app/lib/supabaseClient';

export default function ProcessGridHistory({ isDarkMode = true, onBack }) {
  const [searchTerm, setSearchTerm] = useState('');
  const [activeTab, setActiveTab] = useState('all'); // 'all' | 'completed' | 'in_progress' | 'timeline'
  const [loading, setLoading] = useState(true);
  const [historyRecords, setHistoryRecords] = useState([]);
  const [liveSessionRecord, setLiveSessionRecord] = useState(null);
  const [selectedProcessId, setSelectedProcessId] = useState(null);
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

      // 1. Consultar metadatos ligeros del historial en ClientsSERVEX_Process_History (SIN descargar xml_raw ni CSVs pesados)
      let historyList = [];
      if (userId) {
        const { data: histData, error: histErr } = await supabase
          .from('ClientsSERVEX_Process_History')
          .select(
            'id, created_at, updated_at, user_id, company_name, process_status, current_phase, phase_label, file_name, xml_name, storage_url, xml_structure_context, audit_report_json, audit_summary_markdown1, seguimiento_client'
          )
          .eq('user_id', userId)
          .order('id', { ascending: false })
          .limit(30);

        if (!histErr && Array.isArray(histData)) {
          historyList = histData;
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
  const handleRestoreProcessToWorkspace = async (proc, targetView = 'chat') => {
    if (!proc?.raw || restoringId) return;
    setRestoringId(proc.id);
    try {
      const tenantKey = await getActiveTenantKey();

      // 1. Respaldo preventivo del catálogo que estaba activo antes de cambiar (evita perder borradores sin comparar)
      if (!proc.isCurrentActive) {
        await flushCurrentWorkspaceDraftToHistory(proc.id);
      }

      // 2. Cargar punteros ligeros del catálogo seleccionado desde ClientsSERVEX_Process_History
      let rec = proc.raw;
      if (!rec.isLiveFallback) {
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
      }

      setActiveProcessHistoryIdSync(proc.id);

      // 3. Montar explícitamente todos los campos (con fallback a null / csv_raw para no arrastrar columnas del catálogo anterior)
      await upsertGeneralProcessRecord(
        {
          company_name: tenantKey,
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
        tenantKey
      );

      // 4. Limpiar caché local del catálogo anterior y notificar al workspace en vivo
      if (typeof window !== 'undefined') {
        try {
          sessionStorage.removeItem('csv_raw');
          sessionStorage.removeItem('csv_new_raw');
          sessionStorage.removeItem('csv_edit_raw');
          sessionStorage.removeItem('xml_actualizer_raw');
          localStorage.removeItem(`csv_edit_raw_${tenantKey}`);
        } catch (_) {}

        window.dispatchEvent(
          new CustomEvent('activeCatalogChanged', {
            detail: {
              historyId: proc.id,
              fileName: proc.fileName,
              targetView
            }
          })
        );
      }

      // 5. Cerrar modal y navegar directo a la herramienta solicitada
      setSelectedProcessId(null);
      if (targetView === 'editor') {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('openCatalogEditor'));
        }
      } else if (targetView === 'xml_viewer') {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('navigateTo', { detail: 'xml_viewer' }));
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
              <p
                className={`text-[10.5px] hidden sm:block truncate ${
                  isDarkMode ? 'text-zinc-400' : 'text-slate-500'
                }`}
              >
                Bóveda multi-catálogo en Supabase (
                <code
                  className={`px-1 py-0.2 rounded-none font-mono text-[10px] border ${
                    isDarkMode
                      ? 'bg-white/10 text-zinc-200 border-white/15'
                      : 'bg-slate-100 text-slate-800 border-slate-200'
                  }`}
                >
                  ClientsSERVEX_Process_History
                </code>
                ) con esquema XML, matriz de cambios, auditorías IA y fases certificadas
              </p>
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
      <main className="flex-1 overflow-y-auto p-4 sm:p-6 custom-scrollbar select-text">
        <div className="w-full max-w-[1080px] mx-auto min-w-0 space-y-4">
          {/* ── BLOQUE 1: MÉTRICAS GLOBALES (IDÉNTICO A AiCatalogIngestionReport / AiComparisonReportCard) ── */}
          <div
            className={`w-full min-w-0 max-w-full box-border p-4 rounded-none border backdrop-blur-md transition-colors ${
              isDarkMode
                ? 'bg-[#09090b]/80 border-white/10 text-zinc-100 shadow-[0_8px_32px_0_rgba(0,0,0,0.5),inset_0_1px_0_0_rgba(255,255,255,0.12)]'
                : 'bg-white/90 border-slate-200/90 text-gray-800 shadow-sm'
            }`}
          >
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-none">
              <div
                className={`p-2.5 rounded-none border transition-all shadow-2xs ${
                  isDarkMode
                    ? 'bg-white/[0.04] border-white/10 hover:bg-white/[0.08] hover:border-white/20'
                    : 'bg-white/90 border-slate-200/80 hover:bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span
                    className={`text-[9px] font-bold uppercase tracking-wider block ${
                      isDarkMode ? 'text-zinc-400' : 'text-slate-500'
                    }`}
                  >
                    Catálogos en Galería
                  </span>
                  <FolderOpen size={11} className={isDarkMode ? 'text-zinc-500' : 'text-slate-400'} />
                </div>
                <span
                  className={`text-base font-extrabold font-mono block mt-0.5 ${
                    isDarkMode ? 'text-white' : 'text-slate-900'
                  }`}
                >
                  {normalizedProcesses.length.toLocaleString()}
                </span>
                <span
                  className={`text-[9px] font-medium block ${
                    isDarkMode ? 'text-zinc-400' : 'text-slate-500'
                  }`}
                >
                  Filas almacenadas por usuario
                </span>
              </div>

              <div
                className={`p-2.5 rounded-none border transition-all shadow-2xs ${
                  isDarkMode
                    ? 'bg-white/[0.04] border-white/10 hover:bg-white/[0.08] hover:border-white/20'
                    : 'bg-white/90 border-slate-200/80 hover:bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span
                    className={`text-[9px] font-bold uppercase tracking-wider block ${
                      isDarkMode ? 'text-zinc-400' : 'text-slate-500'
                    }`}
                  >
                    Procesos Terminados
                  </span>
                  <CheckCircle2 size={11} className={isDarkMode ? 'text-zinc-400' : 'text-slate-500'} />
                </div>
                <span
                  className={`text-base font-extrabold font-mono block mt-0.5 ${
                    isDarkMode ? 'text-white' : 'text-slate-900'
                  }`}
                >
                  {completedCount.toLocaleString()}
                </span>
                <span
                  className={`text-[9px] font-medium block ${
                    isDarkMode ? 'text-zinc-400' : 'text-slate-500'
                  }`}
                >
                  Con XML Certificado (Fase 4)
                </span>
              </div>

              <div
                className={`p-2.5 rounded-none border transition-all shadow-2xs ${
                  isDarkMode
                    ? 'bg-white/[0.04] border-white/10 hover:bg-white/[0.08] hover:border-white/20'
                    : 'bg-white/90 border-slate-200/80 hover:bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span
                    className={`text-[9px] font-bold uppercase tracking-wider block ${
                      isDarkMode ? 'text-zinc-400' : 'text-slate-500'
                    }`}
                  >
                    En Edición / Auditoría
                  </span>
                  <Layers size={11} className={isDarkMode ? 'text-zinc-500' : 'text-slate-400'} />
                </div>
                <span
                  className={`text-base font-extrabold font-mono block mt-0.5 ${
                    isDarkMode ? 'text-white' : 'text-slate-900'
                  }`}
                >
                  {inProgressCount.toLocaleString()}
                </span>
                <span
                  className={`text-[9px] font-medium block ${
                    isDarkMode ? 'text-zinc-400' : 'text-slate-500'
                  }`}
                >
                  Listos para retomar (Fases 1-3)
                </span>
              </div>

              <div
                className={`p-2.5 rounded-none border transition-all shadow-2xs ${
                  isDarkMode
                    ? 'bg-white/[0.04] border-white/10 hover:bg-white/[0.08] hover:border-white/20'
                    : 'bg-white/90 border-slate-200/80 hover:bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span
                    className={`text-[9px] font-bold uppercase tracking-wider block ${
                      isDarkMode ? 'text-zinc-400' : 'text-slate-500'
                    }`}
                  >
                    Cambios Auditados
                  </span>
                  <Activity size={11} className={isDarkMode ? 'text-zinc-500' : 'text-slate-400'} />
                </div>
                <span
                  className={`text-base font-extrabold font-mono block mt-0.5 ${
                    isDarkMode ? 'text-white' : 'text-slate-900'
                  }`}
                >
                  {normalizedProcesses
                    .reduce((acc, p) => acc + (Number(p.changesCount) || 0), 0)
                    .toLocaleString()}
                </span>
                <span
                  className={`text-[9px] font-medium block ${
                    isDarkMode ? 'text-zinc-400' : 'text-slate-500'
                  }`}
                >
                  Modificaciones de precios y celdas
                </span>
              </div>
            </div>
          </div>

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
          ) : filteredProcesses.length === 0 ? (
            /* Estado Vacío */
            <div
              className={`w-full min-w-0 max-w-full box-border border rounded-none py-14 px-6 flex flex-col items-center justify-center text-center backdrop-blur-md ${
                isDarkMode
                  ? 'bg-[#09090b]/70 border-white/10 shadow-[0_8px_32px_0_rgba(0,0,0,0.5),inset_0_1px_0_0_rgba(255,255,255,0.12)]'
                  : 'bg-white/85 border-slate-200/90 shadow-sm'
              }`}
            >
              <div
                className={`w-12 h-12 rounded-none border flex items-center justify-center mb-4 ${
                  isDarkMode
                    ? 'bg-white/[0.04] border-white/15 text-zinc-200'
                    : 'bg-slate-100 border-slate-300 text-slate-800'
                }`}
              >
                <LayoutGrid size={22} />
              </div>

              <h3 className={`text-sm font-bold tracking-tight mb-1 ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                Galería de Procesos Preparada
              </h3>
              <p
                className={`text-xs max-w-md leading-relaxed mb-5 ${
                  isDarkMode ? 'text-zinc-400' : 'text-slate-600'
                }`}
              >
                Cada vez que subas un catálogo XML, edites su matriz, ejecutes la auditoría comparativa o inyectes los cambios al XML final, el proceso completo quedará guardado aquí como una tarjeta histórica independiente.
              </p>

              <div
                className={`inline-flex items-center gap-2 px-3 py-1.5 border text-[11px] font-mono rounded-none ${
                  isDarkMode
                    ? 'bg-white/[0.04] border-white/15 text-zinc-300'
                    : 'bg-slate-50 border-slate-200 text-slate-700'
                }`}
              >
                <Sparkles size={12} />
                <span>Conectado a ClientsSERVEX_Process_History</span>
              </div>
            </div>
          ) : (
            /* ── GRILLA COMPACTA DE CATÁLOGOS (SOLO NOMBRE Y ESTADO; CLICK PARA ABRIR EXPEDIENTE) ── */
            <div className="w-full min-w-0 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
              {filteredProcesses.map((proc) => (
                <button
                  key={proc.id}
                  type="button"
                  onClick={() => setSelectedProcessId(proc.id)}
                  title={`${proc.fileName} — ${proc.shortStatus}`}
                  className={`group w-full min-w-0 text-left p-4 border rounded-none transition-all cursor-pointer flex flex-col justify-between gap-4 backdrop-blur-md ${
                    isDarkMode
                      ? proc.isCurrentActive
                        ? 'bg-[#09090b]/90 border-white/30 hover:border-white/60 hover:bg-white/[0.04] shadow-[0_8px_24px_0_rgba(0,0,0,0.5),inset_0_1px_0_0_rgba(255,255,255,0.14)]'
                        : 'bg-[#09090b]/70 border-white/10 hover:border-white/35 hover:bg-white/[0.03] shadow-[0_4px_18px_0_rgba(0,0,0,0.4),inset_0_1px_0_0_rgba(255,255,255,0.08)]'
                      : proc.isCurrentActive
                      ? 'bg-white border-slate-400 hover:border-slate-900 shadow-xs'
                      : 'bg-white/90 border-slate-200/90 hover:border-slate-500 hover:bg-white shadow-2xs'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2.5 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileCode2
                        size={14}
                        className={`shrink-0 ${
                          isDarkMode ? 'text-zinc-400 group-hover:text-white' : 'text-slate-500 group-hover:text-slate-900'
                        } transition-colors`}
                      />
                      <span
                        className={`text-[12.5px] font-bold font-mono truncate ${
                          isDarkMode ? 'text-white' : 'text-slate-900'
                        }`}
                      >
                        {proc.fileName}
                      </span>
                    </div>
                    <ArrowUpRight
                      size={14}
                      className={`shrink-0 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 ${
                        isDarkMode
                          ? 'text-zinc-600 group-hover:text-white'
                          : 'text-slate-400 group-hover:text-slate-900'
                      }`}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-[10px] font-mono font-bold uppercase tracking-wider px-2 py-0.5 rounded-none border inline-flex items-center gap-1.5 ${
                        proc.isCompleted
                          ? isDarkMode
                            ? 'bg-white text-zinc-950 border-white'
                            : 'bg-slate-900 text-white border-slate-900'
                          : isDarkMode
                          ? 'bg-white/[0.05] text-zinc-200 border-white/15'
                          : 'bg-slate-100 text-slate-800 border-slate-300'
                      }`}
                    >
                      {proc.isCompleted ? <CheckCircle2 size={10} /> : <Clock size={10} />}
                      <span>{proc.shortStatus}</span>
                    </span>

                    {proc.isCurrentActive && (
                      <span
                        className={`text-[9px] font-mono uppercase tracking-wider ${
                          isDarkMode ? 'text-zinc-400' : 'text-slate-500'
                        }`}
                      >
                        Activa
                      </span>
                    )}
                  </div>
                </button>
              ))}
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
                className={`w-full max-w-5xl max-h-[90vh] flex flex-col border rounded-none overflow-hidden shadow-2xl ${
                  isDarkMode
                    ? 'bg-[#09090b] border-white/20 text-zinc-100'
                    : 'bg-white border-slate-300 text-slate-800'
                }`}
              >
                {/* Cabecera fija del modal del proceso */}
                <div className="p-4 space-y-3 shrink-0">
                      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3.5">
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          <div
                            className={`w-11 h-11 rounded-none border flex flex-col items-center justify-center shrink-0 font-mono shadow-2xs ${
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
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`text-[13px] sm:text-[13.5px] font-bold font-mono truncate ${
                                  isDarkMode ? 'text-white' : 'text-slate-900'
                                }`}
                              >
                                {proc.fileName}
                              </span>

                              {proc.isCurrentActive && (
                                <span
                                  className={`text-[9px] font-mono font-black uppercase tracking-wider px-2 py-0.5 rounded-none border ${
                                    isDarkMode
                                      ? 'bg-white text-zinc-950 border-white'
                                      : 'bg-slate-900 text-white border-slate-900'
                                  }`}
                                >
                                  Sesión Activa
                                </span>
                              )}

                              <span
                                className={`text-[9.5px] font-mono font-bold px-2 py-0.5 rounded-none border inline-flex items-center gap-1 ${
                                  proc.isCompleted
                                    ? isDarkMode
                                      ? 'bg-white/15 text-white border-white/30'
                                      : 'bg-slate-900 text-white border-slate-900'
                                    : isDarkMode
                                    ? 'bg-white/[0.05] text-zinc-200 border-white/15'
                                    : 'bg-slate-100 text-slate-800 border-slate-300'
                                }`}
                              >
                                {proc.isCompleted ? <CheckCircle2 size={10} /> : <Clock size={10} />}
                                <span>{proc.phaseLabel}</span>
                              </span>

                              {proc.fileSizeKb && (
                                <span
                                  className={`text-[9.5px] font-mono px-1.5 py-0.5 rounded-none border ${
                                    isDarkMode
                                      ? 'bg-white/[0.04] border-white/10 text-zinc-400'
                                      : 'bg-slate-50 border-slate-200 text-slate-600'
                                  }`}
                                >
                                  {proc.fileSizeKb} KB
                                </span>
                              )}

                              {proc.hasCertifiedXml && (
                                <span
                                  className={`text-[9.5px] font-mono font-bold px-2 py-0.5 rounded-none border inline-flex items-center gap-1 ${
                                    isDarkMode
                                      ? 'bg-white/10 text-zinc-100 border-white/25'
                                      : 'bg-slate-100 text-slate-900 border-slate-300'
                                  }`}
                                  title="Estructura DOM XML, FeatureRefs y Precios certificados para CET Designer"
                                >
                                  <ShieldCheck size={10} />
                                  <span>100% CET Certified</span>
                                </span>
                              )}

                              {proc.draftChangesCount > 0 && (
                                <span
                                  className={`text-[9.5px] font-mono font-bold px-2 py-0.5 rounded-none border inline-flex items-center gap-1 ${
                                    proc.hasCertifiedXml && proc.hasUninjectedEdits
                                      ? isDarkMode
                                        ? 'bg-white/15 text-white border-white/40'
                                        : 'bg-slate-900 text-white border-slate-900'
                                      : isDarkMode
                                      ? 'bg-white/[0.06] text-zinc-200 border-white/20'
                                      : 'bg-slate-100 text-slate-800 border-slate-300'
                                  }`}
                                  title="Cambios guardados en la matriz editable de este catálogo"
                                >
                                  <Table size={10} />
                                  <span>
                                    {proc.draftChangesCount.toLocaleString()} en borrador
                                    {proc.hasCertifiedXml && proc.hasUninjectedEdits ? ' · Sin inyectar' : ''}
                                  </span>
                                </span>
                              )}
                            </div>

                            {/* Métricas resumidas del catálogo y sus cambios */}
                            <div
                              className={`text-[11px] flex flex-wrap items-center gap-x-2.5 gap-y-1 ${
                                isDarkMode ? 'text-zinc-400' : 'text-slate-600'
                              }`}
                            >
                              <span>
                                SKUs:{' '}
                                <strong className={`font-mono ${isDarkMode ? 'text-zinc-100' : 'text-slate-900'}`}>
                                  {Number(proc.totalProducts || 0).toLocaleString()}
                                </strong>
                              </span>
                              <span className="opacity-40">|</span>
                              <span>
                                Features:{' '}
                                <strong className={`font-mono ${isDarkMode ? 'text-zinc-100' : 'text-slate-900'}`}>
                                  {Number(proc.totalFeatures || 0).toLocaleString()}
                                </strong>
                              </span>
                              <span className="opacity-40">|</span>
                              <span>
                                Opciones:{' '}
                                <strong className={`font-mono ${isDarkMode ? 'text-zinc-100' : 'text-slate-900'}`}>
                                  {Number(proc.totalOptions || 0).toLocaleString()}
                                </strong>
                              </span>
                              {proc.hasAudit && (
                                <>
                                  <span className="opacity-40">|</span>
                                  <span>
                                    Cambios:{' '}
                                    <strong className={`font-mono ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                                      {Number(proc.changesCount || 0).toLocaleString()} celdas
                                    </strong>{' '}
                                    <span className="font-mono text-[10px]">
                                      (+{proc.newModelsCount} / -{proc.deletedModelsCount})
                                    </span>
                                  </span>
                                </>
                              )}
                              <span className="opacity-40">|</span>
                              <span className="font-mono text-[10px] opacity-80">
                                {formatDateLabel(proc.updatedAt)}
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* Botones de Acción de cada Proceso */}
                        <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                          <button
                            type="button"
                            onClick={() => handleRestoreProcessToWorkspace(proc, 'editor')}
                            disabled={restoringId === proc.id}
                            className={`px-3 py-1.5 rounded-none text-[11px] font-bold border flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs ${
                              isDarkMode
                                ? 'bg-white text-zinc-950 hover:bg-zinc-200 border-white'
                                : 'bg-[#18181b] text-white hover:bg-zinc-800 border-[#18181b]'
                            }`}
                            title="Montar este catálogo en la mesa de trabajo y abrir directamente su matriz editable (Export Data Client) con los cambios guardados"
                          >
                            <Table size={12} className={restoringId === proc.id ? 'animate-spin' : ''} />
                            <span>{restoringId === proc.id ? 'Montando...' : 'Abrir Matriz'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleRestoreProcessToWorkspace(proc, 'chat')}
                            disabled={restoringId === proc.id}
                            className={`px-2.5 py-1.5 rounded-none text-[11px] font-semibold border flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs ${
                              isDarkMode
                                ? 'bg-white/10 hover:bg-white/20 text-white border-white/20'
                                : 'bg-white hover:bg-slate-100 text-slate-800 border-slate-300'
                            }`}
                            title="Cargar este catálogo en el chat principal para consultar con Alysa o ejecutar /executeProcess"
                          >
                            <RotateCcw size={12} className={restoringId === proc.id ? 'animate-spin' : ''} />
                            <span>{proc.isCurrentActive ? 'Ir al Chat' : 'Montar en Chat'}</span>
                          </button>

                          {proc.hasCertifiedXml && (
                            <button
                              type="button"
                              onClick={() => handleDownloadArtifact(proc, 'xml_certified')}
                              disabled={downloadingKey === `${proc.id}-xml_certified`}
                              className={`px-2.5 py-1.5 rounded-none text-[11px] font-semibold border flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs ${
                                isDarkMode
                                  ? 'bg-white/10 hover:bg-white/20 text-white border-white/20'
                                  : 'bg-white hover:bg-slate-100 text-slate-800 border-slate-300'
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
                              className={`px-2.5 py-1.5 rounded-none text-[11px] font-semibold border flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs ${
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
                              className={`p-1.5 rounded-none border cursor-pointer transition-colors ${
                                isDarkMode
                                  ? 'bg-white/5 hover:bg-white/15 text-zinc-400 hover:text-white border-white/15'
                                  : 'bg-white hover:bg-slate-100 text-slate-500 hover:text-slate-900 border-slate-200'
                              }`}
                              title="Eliminar este proceso del historial"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setSelectedProcessId(null)}
                            className={`p-1.5 rounded-none border cursor-pointer transition-colors ${
                              isDarkMode
                                ? 'bg-white/5 hover:bg-white/15 text-zinc-300 hover:text-white border-white/15'
                                : 'bg-white hover:bg-slate-100 text-slate-600 hover:text-slate-900 border-slate-200'
                            }`}
                            title="Cerrar ventana (Esc)"
                          >
                            <X size={14} />
                          </button>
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
                              className={`px-2.5 py-1.5 rounded-none border text-[10px] font-mono flex items-center gap-1.5 truncate shadow-2xs ${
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
                              className={`px-2.5 py-1.5 rounded-none text-[10.5px] font-semibold border flex items-center gap-1.5 cursor-pointer transition-all ${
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
                              className={`px-2.5 py-1.5 rounded-none text-[10.5px] font-semibold border flex items-center gap-1.5 cursor-pointer transition-all ${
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
                              className={`px-2.5 py-1.5 rounded-none text-[10.5px] font-semibold border flex items-center gap-1.5 cursor-pointer transition-all ${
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
                              className={`px-2.5 py-1.5 rounded-none text-[10.5px] font-semibold border flex items-center gap-1.5 cursor-pointer transition-all ${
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
                              className={`px-2.5 py-1.5 rounded-none text-[10px] font-mono font-semibold border flex items-center gap-1.5 cursor-pointer transition-all ${
                                isDarkMode
                                  ? 'bg-white/10 hover:bg-white/20 text-zinc-100 border-white/20'
                                  : 'bg-white hover:bg-slate-100 text-slate-800 border-slate-300'
                              }`}
                            >
                              <Table size={11} />
                              <span>Export Data Client (STEP 2)</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRestoreProcessToWorkspace(proc, 'xml_viewer')}
                              disabled={restoringId === proc.id}
                              className={`px-2.5 py-1.5 rounded-none text-[10px] font-mono font-semibold border flex items-center gap-1.5 cursor-pointer transition-all ${
                                isDarkMode
                                  ? 'bg-white/10 hover:bg-white/20 text-zinc-100 border-white/20'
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
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                              <div
                                className={`p-2.5 rounded-none border shadow-2xs ${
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
                                className={`p-2.5 rounded-none border shadow-2xs ${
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
                                className={`p-2.5 rounded-none border shadow-2xs ${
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
                                className={`p-2.5 rounded-none border shadow-2xs ${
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
                                  className={`p-3 rounded-none border space-y-2 ${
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
                                        className={`px-2 py-0.5 rounded-none text-[9.5px] font-mono border shadow-2xs ${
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
                                className={`py-8 text-center text-xs font-mono border rounded-none ${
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
                                    className={`w-full min-w-0 p-3.5 rounded-none border text-xs leading-relaxed max-h-72 overflow-y-auto custom-scrollbar ${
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
                                        className={`px-2 py-0.5 rounded-none text-[9px] font-mono ${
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
                                          ? 'prose-invert prose-p:text-zinc-300 prose-headings:text-white prose-strong:text-white prose-code:text-zinc-100 prose-code:bg-white/10 prose-code:px-1.5 prose-code:py-0.5 prose-code:rounded-none'
                                          : 'text-slate-700 prose-headings:text-slate-900 prose-strong:text-slate-900 prose-code:text-slate-900 prose-code:bg-slate-100 prose-code:px-1.5 prose-code:py-0.5 prose-code:rounded-none'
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
                                    className={`w-full min-w-0 rounded-none border overflow-hidden ${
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
                                className={`py-8 text-center text-xs font-mono border rounded-none ${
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
                                    className={`p-3 rounded-none border text-xs ${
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
                                className={`py-8 text-center text-xs font-mono border rounded-none ${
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
                                  className={`p-2.5 rounded-none border flex items-start justify-between gap-3 text-xs ${
                                    isDarkMode
                                      ? 'bg-black/40 border-white/10 hover:bg-white/[0.03]'
                                      : 'bg-white border-slate-200 hover:bg-slate-50'
                                  }`}
                                >
                                  <div className="flex items-start gap-2 min-w-0">
                                    <span
                                      className={`px-1.5 py-0.5 rounded-none font-mono text-[9.5px] font-bold border shrink-0 ${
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
