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
  Table
} from 'lucide-react';
import { supabase, getActiveTenantKey } from '@/app/lib/supabaseClient';

export default function ProcessGridHistory({ isDarkMode = true, onBack }) {
  const [searchTerm, setSearchTerm] = useState('');
  const [activeTab, setActiveTab] = useState('all');
  const [loading, setLoading] = useState(true);
  const [sessionRecord, setSessionRecord] = useState(null);

  const fetchGridData = useCallback(async () => {
    setLoading(true);
    try {
      const tenantKey = await getActiveTenantKey();
      const { data } = await supabase
        .from('ClientsSERVEX_General_Procces')
        .select('id, company_name, file_name, xml_name, xml_structure_context, audit_report_json, seguimiento_client, created_at')
        .eq('company_name', tenantKey)
        .order('id', { ascending: false })
        .limit(1)
        .maybeSingle();

      setSessionRecord(data || null);
    } catch (err) {
      console.warn('Error loading ProcessGridHistory:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchGridData();
  }, [fetchGridData]);

  const catalogInfo = useMemo(() => {
    if (!sessionRecord) return null;
    const struct = sessionRecord.xml_structure_context || {};
    const fileName = sessionRecord.file_name || sessionRecord.xml_name || struct.file_name || null;
    if (!fileName) return null;

    const totalProducts = struct.total_products ?? struct.product_count ?? struct.total_skus ?? 0;
    const totalFeatures = struct.total_features ?? struct.features_count ?? 0;
    const totalOptions = struct.total_options ?? struct.options_count ?? 0;
    const fileSizeKb = struct.file_size_kb ?? null;
    const audit = sessionRecord.audit_report_json || null;
    const changesCount = audit?.summary_metrics?.cell_changes_detected_count ?? audit?.detected_changes?.length ?? 0;

    return {
      fileName: fileName.endsWith('.xml') ? fileName : `${fileName}.xml`,
      totalProducts,
      totalFeatures,
      totalOptions,
      fileSizeKb,
      hasAudit: Boolean(audit),
      changesCount
    };
  }, [sessionRecord]);

  const trackingEvents = useMemo(() => {
    const events = sessionRecord?.seguimiento_client?.events;
    if (!Array.isArray(events)) return [];
    return [...events].reverse();
  }, [sessionRecord]);

  const filteredEvents = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return trackingEvents;
    return trackingEvents.filter(
      (ev) =>
        String(ev.title || '').toLowerCase().includes(q) ||
        String(ev.description || '').toLowerCase().includes(q) ||
        String(ev.type || '').toLowerCase().includes(q)
    );
  }, [trackingEvents, searchTerm]);

  const showCatalogCard = useMemo(() => {
    if (!catalogInfo) return false;
    if (activeTab === 'processes') return false;
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return catalogInfo.fileName.toLowerCase().includes(q);
  }, [catalogInfo, activeTab, searchTerm]);

  const showEventsList = activeTab === 'all' || activeTab === 'processes';

  return (
    <div
      className={`w-full h-full flex flex-col overflow-hidden select-none font-sans ${
        isDarkMode
          ? 'bg-[#09090b] text-zinc-100'
          : 'bg-slate-50 text-slate-800'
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
                  Grilla de Procesos &amp; Catálogos
                </h1>
                <span
                  className={`text-[9.5px] uppercase tracking-wider font-semibold px-1.5 py-0.5 rounded border ${
                    isDarkMode
                      ? 'bg-white/10 text-white border-white/20'
                      : 'bg-zinc-100 text-zinc-900 border-zinc-300'
                  }`}
                >
                  {catalogInfo ? 'Sesión Activa' : 'Espacio Preparado'}
                </span>
              </div>
              <p
                className={`text-[10.5px] hidden sm:block ${
                  isDarkMode ? 'text-zinc-400' : 'text-slate-500'
                }`}
              >
                Historial centralizado de catálogos subidos por el usuario y procesos ejecutados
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
            title="Actualizar registro"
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
            <Clock size={12} className="text-zinc-400" />
            <span className="text-[11px] font-mono">Registro Activo</span>
          </div>
        </div>
      </header>

      {/* ── BARRA DE BÚSQUEDA Y FILTROS ── */}
      <div
        className={`px-4 py-3 shrink-0 border-b flex flex-wrap items-center justify-between gap-3 ${
          isDarkMode
            ? 'bg-[#09090b]/60 border-white/10'
            : 'bg-white/60 border-slate-200'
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
              placeholder="Buscar por nombre de catálogo o proceso ejecutado..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full bg-transparent outline-none text-xs placeholder:text-zinc-500"
            />
          </div>
        </div>

        <div className="flex items-center gap-1.5">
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
            Todos
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('catalogs')}
            className={`px-2.5 py-1 text-[11px] font-medium border rounded-md cursor-pointer transition-all ${
              activeTab === 'catalogs'
                ? isDarkMode
                  ? 'bg-white text-zinc-950 font-bold border-white'
                  : 'bg-slate-900 text-white font-bold border-slate-900'
                : isDarkMode
                ? 'bg-white/5 text-zinc-400 border-white/10 hover:text-white'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
            }`}
          >
            Catálogos Subidos ({catalogInfo ? 1 : 0})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('processes')}
            className={`px-2.5 py-1 text-[11px] font-medium border rounded-md cursor-pointer transition-all ${
              activeTab === 'processes'
                ? isDarkMode
                  ? 'bg-white text-zinc-950 font-bold border-white'
                  : 'bg-slate-900 text-white font-bold border-slate-900'
                : isDarkMode
                ? 'bg-white/5 text-zinc-400 border-white/10 hover:text-white'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
            }`}
          >
            Procesos Ejecutados ({trackingEvents.length})
          </button>
        </div>
      </div>

      {/* ── CUERPO PRINCIPAL: GRILLA Y CONTENEDOR DE HISTORIAL ── */}
      <main className="flex-1 overflow-y-auto p-4 sm:p-6 custom-scrollbar">
        <div className="max-w-6xl mx-auto space-y-6">
          {/* Métricas / Resumen rápido */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div
              className={`p-4 border rounded-xl transition-all ${
                isDarkMode
                  ? 'bg-white/[0.03] border-white/10 hover:border-white/20'
                  : 'bg-white border-slate-200 shadow-xs'
              }`}
            >
              <div className="flex items-center justify-between text-xs mb-1">
                <span className={isDarkMode ? 'text-zinc-400' : 'text-slate-500'}>
                  Catálogos Subidos
                </span>
                <FolderOpen size={14} className={isDarkMode ? 'text-zinc-400' : 'text-slate-500'} />
              </div>
              <div className="text-xl font-bold tracking-tight">{catalogInfo ? 1 : 0}</div>
              <div
                className={`text-[10.5px] mt-1 ${
                  isDarkMode ? 'text-zinc-500' : 'text-slate-400'
                }`}
              >
                {catalogInfo ? `${catalogInfo.fileName} (${catalogInfo.totalProducts} SKUs)` : 'Archivos ingeridos y registrados'}
              </div>
            </div>

            <div
              className={`p-4 border rounded-xl transition-all ${
                isDarkMode
                  ? 'bg-white/[0.03] border-white/10 hover:border-white/20'
                  : 'bg-white border-slate-200 shadow-xs'
              }`}
            >
              <div className="flex items-center justify-between text-xs mb-1">
                <span className={isDarkMode ? 'text-zinc-400' : 'text-slate-500'}>
                  Procesos Realizados
                </span>
                <Layers size={14} className={isDarkMode ? 'text-zinc-400' : 'text-slate-500'} />
              </div>
              <div className="text-xl font-bold tracking-tight">{trackingEvents.length}</div>
              <div
                className={`text-[10.5px] mt-1 ${
                  isDarkMode ? 'text-zinc-500' : 'text-slate-400'
                }`}
              >
                {catalogInfo?.hasAudit
                  ? `Auditoría activa (${catalogInfo.changesCount} cambios detectados)`
                  : 'Actualizaciones y transformaciones'}
              </div>
            </div>

            <div
              className={`p-4 border rounded-xl transition-all ${
                isDarkMode
                  ? 'bg-white/[0.03] border-white/10 hover:border-white/20'
                  : 'bg-white border-slate-200 shadow-xs'
              }`}
            >
              <div className="flex items-center justify-between text-xs mb-1">
                <span className={isDarkMode ? 'text-zinc-400' : 'text-slate-500'}>
                  Estado de la Grilla
                </span>
                <Database size={14} className={isDarkMode ? 'text-zinc-400' : 'text-slate-500'} />
              </div>
              <div className={`text-xl font-bold tracking-tight ${isDarkMode ? 'text-white' : 'text-zinc-950'}`}>
                {catalogInfo ? 'Sincronizado' : 'Listo'}
              </div>
              <div
                className={`text-[10.5px] mt-1 ${
                  isDarkMode ? 'text-zinc-500' : 'text-slate-400'
                }`}
              >
                {sessionRecord?.seguimiento_client?.session_summary || 'Estructura base preparada para persistencia'}
              </div>
            </div>
          </div>

          {/* Tarjeta de Grilla Principal */}
          <div
            className={`border rounded-xl overflow-hidden ${
              isDarkMode
                ? 'bg-[#0c0c0e]/70 border-white/10'
                : 'bg-white border-slate-200 shadow-xs'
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
                  Registro de Versiones y Catálogos
                </h2>
              </div>
              <span
                className={`text-[10px] font-mono ${
                  isDarkMode ? 'text-zinc-400' : 'text-slate-500'
                }`}
              >
                Base de Datos / Logs
              </span>
            </div>

            {!catalogInfo && trackingEvents.length === 0 ? (
              /* Estado Vacío cuando no se ha subido catálogo aún */
              <div className="py-16 px-6 flex flex-col items-center justify-center text-center">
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
                  Grilla de Catálogos y Procesos Preparada
                </h3>
                <p
                  className={`text-xs max-w-md leading-relaxed mb-6 ${
                    isDarkMode ? 'text-zinc-400' : 'text-slate-500'
                  }`}
                >
                  Sube tu archivo XML maestro en el chat principal para ver aquí el registro en vivo del catálogo, sus métricas estructurales y el historial cronológico de procesos ejecutados.
                </p>

                <div
                  className={`inline-flex items-center gap-2 px-3 py-1.5 border text-xs font-mono rounded-md ${
                    isDarkMode
                      ? 'bg-white/5 border-white/10 text-zinc-300'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
                  }`}
                >
                  <Sparkles size={12} className={`${isDarkMode ? 'text-zinc-300' : 'text-zinc-600'}`} />
                  <span>Conectado en tiempo real a tu sesión activa</span>
                </div>
              </div>
            ) : (
              <div className="p-4 space-y-4">
                {/* Tarjeta del Catálogo Activo */}
                {showCatalogCard && (
                  <div
                    className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                      isDarkMode
                        ? 'bg-white/[0.03] border-white/15'
                        : 'bg-slate-50/70 border-slate-200'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <div
                        className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 ${
                          isDarkMode
                            ? 'bg-white text-zinc-950 border-white'
                            : 'bg-zinc-900 text-white border-zinc-900'
                        }`}
                      >
                        <FileCode2 size={18} />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs sm:text-sm font-bold font-mono">
                            {catalogInfo.fileName}
                          </span>
                          {catalogInfo.fileSizeKb && (
                            <span
                              className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                                isDarkMode
                                  ? 'bg-white/5 border-white/10 text-zinc-300'
                                  : 'bg-white border-slate-200 text-slate-600'
                              }`}
                            >
                              {catalogInfo.fileSizeKb} KB
                            </span>
                          )}
                          <span
                            className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded inline-flex items-center gap-1 ${
                              isDarkMode
                                ? 'bg-white/10 text-white'
                                : 'bg-zinc-900 text-white'
                            }`}
                          >
                            <CheckCircle2 size={10} /> 100% CET
                          </span>
                        </div>
                        <p
                          className={`text-[11px] mt-1 ${
                            isDarkMode ? 'text-zinc-400' : 'text-slate-600'
                          }`}
                        >
                          SKUs indexados: <strong>{catalogInfo.totalProducts}</strong> · Features:{' '}
                          <strong>{catalogInfo.totalFeatures}</strong> · Opciones:{' '}
                          <strong>{catalogInfo.totalOptions}</strong>
                          {catalogInfo.hasAudit && (
                            <span>
                              {' '}
                              · Cambios auditados: <strong>{catalogInfo.changesCount}</strong>
                            </span>
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => {
                          if (typeof window !== 'undefined') {
                            window.dispatchEvent(new CustomEvent('openCatalogEditor'));
                          }
                        }}
                        className={`px-3 py-1.5 rounded-md text-xs font-bold border flex items-center gap-1.5 cursor-pointer transition-all ${
                          isDarkMode
                            ? 'bg-white text-zinc-950 hover:bg-zinc-200 border-white'
                            : 'bg-zinc-900 text-white hover:bg-zinc-800 border-zinc-900'
                        }`}
                      >
                        <Table size={12} />
                        <span>Abrir Export Data Client (STEP 2)</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (typeof window !== 'undefined') {
                            window.dispatchEvent(new CustomEvent('navigateTo', { detail: 'xml_viewer' }));
                          }
                        }}
                        className={`px-3 py-1.5 rounded-md text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition-all ${
                          isDarkMode
                            ? 'bg-white/5 hover:bg-white/15 text-zinc-200 border-white/15'
                            : 'bg-white hover:bg-slate-100 text-slate-800 border-slate-300'
                        }`}
                      >
                        <FileCode2 size={12} />
                        <span>Visor XML (STEP 3)</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Línea de tiempo de Procesos Ejecutados */}
                {showEventsList && filteredEvents.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-[10.5px] font-bold uppercase tracking-wider opacity-70 px-1">
                      Historial Cronológico de Procesos ({filteredEvents.length})
                    </div>
                    <div className="divide-y divide-white/10 border border-white/10 rounded-xl overflow-hidden">
                      {filteredEvents.map((ev, idx) => (
                        <div
                          key={`${ev.step || idx}-${ev.timestamp || idx}`}
                          className={`p-3 flex items-start justify-between gap-3 text-xs ${
                            isDarkMode
                              ? 'bg-white/[0.02] hover:bg-white/[0.04]'
                              : 'bg-white hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-start gap-2.5 min-w-0">
                            <span
                              className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-bold shrink-0 ${
                                isDarkMode
                                  ? 'bg-white/10 text-zinc-200'
                                  : 'bg-slate-200 text-slate-800'
                              }`}
                            >
                              #{ev.step || filteredEvents.length - idx}
                            </span>
                            <div className="min-w-0">
                              <div className="font-semibold truncate">{ev.title || ev.type}</div>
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
                            {ev.time_label || ''}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
