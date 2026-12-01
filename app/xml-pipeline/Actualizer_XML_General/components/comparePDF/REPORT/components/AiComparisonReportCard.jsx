'use client';

import React, { useState, useMemo } from 'react';
import {
  Sliders,
  TrendingUp,
  TrendingDown,
  PlusCircle,
  MinusCircle,
  Search,
  Download,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ShieldCheck,
  Table,
  Copy,
  Check,
  FileCode2,
  AlertCircle
} from 'lucide-react';
import Papa from 'papaparse';

/**
 * Componente AiComparisonReportCard
 * Renderiza de forma ejecutiva, moderna y 100% armónica con la paleta de Servex AI
 * la auditoría comparativa matricial celda por celda entre catálogos.
 *
 * Paleta monocromática de lujo (blanco y negro / escala de grises zinc)
 * con esquinas angulares rectas (sin border-radius):
 * COLOR RESERVADO EXCLUSIVAMENTE PARA LOS PORCENTAJES DE VARIACIÓN (+% / -%).
 */
export default function AiComparisonReportCard({
  data,
  onCommandSelect,
  isDarkMode = true,
  isXmlInjected = false,
  onInjectXml = null
}) {
  const [activeTab, setActiveTab] = useState('changes'); // 'changes' | 'added' | 'deleted'
  const [searchTerm, setSearchTerm] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [copiedSku, setCopiedSku] = useState(null);
  const itemsPerPage = 6;

  const safeData = data || {};
  const changes = safeData.detected_changes || [];
  const added = safeData.added_products || safeData.summary?.added_products_detailed || [];
  const deleted = safeData.deleted_products || [];
  const newModelsList = safeData.summary?.new_models_list || [];
  const deletedModelsList = safeData.summary?.deleted_models_list || [];

  const totalEvaluated = safeData.total_evaluated ?? (safeData.summary?.total_common_models_evaluated || 0);
  const changesCount = safeData.changes_detected_count ?? changes.length;
  const newCount = safeData.new_models_count ?? (safeData.summary?.new_models_detected_count || added.length || newModelsList.length);
  const deletedCount = safeData.deleted_models_count ?? (safeData.summary?.deleted_models_detected_count || deleted.length || deletedModelsList.length);

  // Copiado interactivo de SKU
  const handleCopySku = (sku) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard && sku) {
      navigator.clipboard.writeText(sku);
      setCopiedSku(sku);
      setTimeout(() => setCopiedSku(null), 1800);
    }
  };

  // Filtrado de cambios de celdas
  const filteredChanges = useMemo(() => {
    if (!searchTerm.trim()) return changes;
    const q = searchTerm.toLowerCase().trim();
    return changes.filter(c =>
      String(c.model_id || '').toLowerCase().includes(q) ||
      String(c.column_name || '').toLowerCase().includes(q) ||
      String(c.original_column_name || '').toLowerCase().includes(q) ||
      String(c.old_value || '').toLowerCase().includes(q) ||
      String(c.new_value || '').toLowerCase().includes(q)
    );
  }, [changes, searchTerm]);

  // Paginación de cambios
  const totalPages = Math.ceil(filteredChanges.length / itemsPerPage) || 1;
  const paginatedChanges = useMemo(() => {
    const start = (currentPage - 1) * itemsPerPage;
    return filteredChanges.slice(start, start + itemsPerPage);
  }, [filteredChanges, currentPage]);

  if (!data) return null;

  // Helper para formatear valores monetarios
  const formatVal = (val) => {
    if (val === null || val === undefined || val === '') return '---';
    const num = parseFloat(String(val).replace(/[\$,\s]/g, ''));
    if (!isNaN(num) && isFinite(num) && !isNaN(val)) {
      return `$${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }
    return String(val);
  };

  // Helper para impacto porcentual
  const getImpact = (c) => {
    if (c.financial_impact) return c.financial_impact;
    try {
      const o = parseFloat(String(c.old_value).replace(/[\$,\s]/g, ''));
      const n = parseFloat(String(c.new_value).replace(/[\$,\s]/g, ''));
      if (!isNaN(o) && !isNaN(n) && o !== 0) {
        const pct = ((n - o) / Math.abs(o)) * 100;
        return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
      }
    } catch (_) { }
    return '---';
  };

  // Descarga de las diferencias en CSV
  const handleDownloadDiffCsv = () => {
    if (!changes.length) return;
    const csvData = changes.map(c => ({
      'Model #': c.model_id,
      'Field / Option': c.column_name || c.original_column_name,
      'Old Value': c.old_value,
      'New Value': c.new_value,
      'Impact %': getImpact(c)
    }));
    const csv = Papa.unparse(csvData, { delimiter: ';' });
    const blob = new Blob(["\uFEFF" + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Catalog_Audit_Diffs_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const [isDownloadingXml, setIsDownloadingXml] = useState(false);

  const handleDownloadUpdatedXml = async () => {
    try {
      setIsDownloadingXml(true);
      let xmlContent = typeof window !== 'undefined' ? sessionStorage.getItem('xml_actualizer_raw') : null;
      if (!xmlContent) {
        const { supabase, getActiveTenantKey } = await import('@/app/lib/supabaseClient');
        const tenantKey = await getActiveTenantKey();
        const { data } = await supabase
          .from('ClientsSERVEX_General_Procces')
          .select('xml_actualizer_raw, xml_raw, XM_CET_import')
          .eq('company_name', tenantKey)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        xmlContent = data?.xml_actualizer_raw || data?.xml_raw || data?.XM_CET_import;
      }

      if (!xmlContent) {
        alert("No XML content available for download.");
        setIsDownloadingXml(false);
        return;
      }

      if (typeof xmlContent === 'string' && (xmlContent.startsWith('http://') || xmlContent.startsWith('https://') || xmlContent.startsWith('[STORAGE_URL]:'))) {
        const cleanUrl = xmlContent.replace('[STORAGE_URL]:', '').trim();
        const res = await fetch(cleanUrl);
        if (res.ok) xmlContent = await res.text();
      }

      const blob = new Blob([xmlContent], { type: 'application/xml;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `General_Procces_actualizado_${new Date().toISOString().slice(0, 10)}.xml`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error("[-] Error descargando XML actualizado:", err);
    } finally {
      setIsDownloadingXml(false);
    }
  };

  return (
    <div
      style={{ transform: 'translateZ(0)', contain: 'content' }}
      className={`mt-3 w-full min-w-0 max-w-full box-border space-y-4 font-sans text-left text-[13px] md:text-[13.5px] leading-relaxed rounded-none ${isDarkMode ? 'text-zinc-100' : 'text-gray-800'}`}
    >
      {/* ── BLOQUE 1: KPIS DE AUDITORÍA MATRICIAL (IDÉNTICO A AiCatalogIngestionReport) ── */}
      <div
        className={`w-full min-w-0 max-w-full box-border p-4 ${isDarkMode
          ? 'bg-[#09090b]/80 border-white/10 text-zinc-100 shadow-[0_8px_32px_0_rgba(0,0,0,0.5),inset_0_1px_0_0_rgba(255,255,255,0.12)]'
          : 'bg-white/90 border-slate-200/90 text-gray-800 shadow-sm'
          } backdrop-blur-md rounded-none border transition-colors`}
      >
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-none">
          <div className={`p-2.5 rounded-none ${isDarkMode ? 'bg-white/[0.04] border-white/10 hover:bg-white/[0.08] hover:border-white/20' : 'bg-white/90 border-slate-200/80 hover:bg-white hover:border-slate-300'} border transition-all shadow-2xs`}>
            <span className={`text-[9px] font-bold ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'} uppercase tracking-wider block`}>
              Prices / Cells
            </span>
            <span className={`text-base font-extrabold ${isDarkMode ? 'text-white' : 'text-slate-900'} font-mono block mt-0.5`}>
              {changesCount.toLocaleString()}
            </span>
            <span className={`text-[9px] ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'} font-medium block`}>
              Modifications detected
            </span>
          </div>

          <div className={`p-2.5 rounded-none ${isDarkMode ? 'bg-white/[0.04] border-white/10 hover:bg-white/[0.08] hover:border-white/20' : 'bg-white/90 border-slate-200/80 hover:bg-white hover:border-slate-300'} border transition-all shadow-2xs`}>
            <span className={`text-[9px] font-bold ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'} uppercase tracking-wider block`}>
              New Products
            </span>
            <span className={`text-base font-extrabold ${isDarkMode ? 'text-white' : 'text-slate-900'} font-mono block mt-0.5`}>
              +{newCount.toLocaleString()}
            </span>
            <span className={`text-[9px] ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'} font-medium block`}>
              Catalog additions
            </span>
          </div>

          <div className={`p-2.5 rounded-none ${isDarkMode ? 'bg-white/[0.04] border-white/10 hover:bg-white/[0.08] hover:border-white/20' : 'bg-white/90 border-slate-200/80 hover:bg-white hover:border-slate-300'} border transition-all shadow-2xs`}>
            <span className={`text-[9px] font-bold ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'} uppercase tracking-wider block`}>
              Discontinued
            </span>
            <span className={`text-base font-extrabold ${isDarkMode ? 'text-white' : 'text-slate-900'} font-mono block mt-0.5`}>
              -{deletedCount.toLocaleString()}
            </span>
            <span className={`text-[9px] ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'} font-medium block`}>
              Catalog removals
            </span>
          </div>

          <div className={`p-2.5 rounded-none ${isDarkMode ? 'bg-white/[0.04] border-white/10 hover:bg-white/[0.08] hover:border-white/20' : 'bg-white/90 border-slate-200/80 hover:bg-white hover:border-slate-300'} border transition-all shadow-2xs`}>
            <span className={`text-[9px] font-bold ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'} uppercase tracking-wider block`}>
              Models Evaluated
            </span>
            <span className={`text-base font-extrabold ${isDarkMode ? 'text-white' : 'text-slate-900'} font-mono block mt-0.5`}>
              {totalEvaluated.toLocaleString()}
            </span>
            <span className={`text-[9px] ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'} font-medium block`}>
              Common catalog SKUs
            </span>
          </div>
        </div>
      </div>

      {/* ── BLOQUE 2: MATRIZ COMPARATIVA Y DISCREPANCIAS (ESTILO RECTO MONOCROMÁTICO) ── */}
      <div
        className={`w-full min-w-0 max-w-full box-border p-4 ${isDarkMode
          ? 'bg-[#09090b]/70 border-white/10 text-zinc-100 shadow-[0_8px_32px_0_rgba(0,0,0,0.5),inset_0_1px_0_0_rgba(255,255,255,0.12)]'
          : 'bg-white/85 border-slate-200/90 text-gray-800 shadow-sm'
          } backdrop-blur-md rounded-none border space-y-3 transition-colors`}
      >
        {/* Título narrativo y acciones */}
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-none">
          <div className="space-y-1">
            <h4 className={`text-[13.5px] font-bold ${isDarkMode ? 'text-white' : 'text-slate-900'} flex items-center gap-1.5`}>
              <span>1. Matrix Comparative Audit (Cell-by-Cell Discrepancies)</span>
            </h4>
            <p className={`text-[13px] ${isDarkMode ? 'text-zinc-300' : 'text-gray-700'} leading-relaxed`}>
              Deterministic cell-by-cell comparison between the original base matrix and the updated price catalog.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleDownloadDiffCsv}
              disabled={!changes.length}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-none text-xs font-semibold border transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shadow-2xs ${isDarkMode
                ? 'bg-white/10 hover:bg-white/20 text-white border-white/20'
                : 'bg-white hover:bg-slate-100 text-slate-800 border-slate-300'
                }`}
              title="Download only detected differences in CSV"
            >
              <Download size={13} />
              <span>Export Discrepancies (.csv)</span>
            </button>

            {changes.length > 0 && !isXmlInjected && onInjectXml ? (
              <button
                onClick={onInjectXml}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-none text-xs font-bold border transition-all cursor-pointer shadow-2xs ${isDarkMode
                  ? 'bg-white text-zinc-950 hover:bg-zinc-200 border-white'
                  : 'bg-[#18181b] text-white hover:bg-zinc-800 border-[#18181b]'
                  }`}
                title="Inject modifications into the master XML tree to generate xml_actualizer_raw"
              >
                <FileCode2 size={13} />
                <span>Inject into XML ({changes.length})</span>
              </button>
            ) : (
              <button
                onClick={handleDownloadUpdatedXml}
                disabled={isDownloadingXml}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-none text-xs font-bold border transition-all cursor-pointer shadow-2xs ${isDarkMode
                  ? 'bg-white text-zinc-950 hover:bg-zinc-200 border-white'
                  : 'bg-[#18181b] text-white hover:bg-zinc-800 border-[#18181b]'
                  }`}
                title="Download the master XML with injected modifications ready for CET Designer"
              >
                <FileCode2 size={13} />
                <span>{isDownloadingXml ? 'Downloading...' : 'Download Updated .xml'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Separador tipo sub-barra de sección (mismo patrón que AiCatalogIngestionReport) */}
        <div className={`flex items-center justify-between gap-2 border-t border-b ${isDarkMode ? 'border-white/10' : 'border-slate-200/80'} py-2 rounded-none`}>
          <span className={`text-[11px] font-bold ${isDarkMode ? 'text-zinc-200' : 'text-slate-800'} uppercase tracking-wider`}>
            Comparison Status &amp; Discrepancy Matrix
          </span>
          {changes.length > 0 ? (
            isXmlInjected ? (
              <span className={`px-2.5 py-0.5 rounded-none ${isDarkMode ? 'bg-white text-zinc-950 font-black' : 'bg-slate-900 text-white font-bold'} text-[9.5px] font-mono shadow-2xs inline-flex items-center gap-1`}>
                <CheckCircle2 size={10} />
                <span>xml_actualizer_raw Updated ({changes.length})</span>
              </span>
            ) : (
              <span className={`px-2.5 py-0.5 rounded-none ${isDarkMode ? 'bg-white/10 text-zinc-100 border border-white/20' : 'bg-slate-100 text-slate-800 border border-slate-300'} text-[9.5px] font-mono font-bold shadow-2xs inline-flex items-center gap-1`}>
                <AlertCircle size={10} />
                <span>{changes.length} Changes Detected (Step 1)</span>
              </span>
            )
          ) : (
            <span className={`px-2.5 py-0.5 rounded-none ${isDarkMode ? 'bg-white/10 text-zinc-200 border border-white/15' : 'bg-slate-100 text-slate-700 border border-slate-200'} text-[9.5px] font-mono font-bold inline-flex items-center gap-1`}>
              <ShieldCheck size={10} />
              <span>Catalog Synchronized</span>
            </span>
          )}
        </div>

        {/* ── BARRA DE PESTAÑAS Y BUSCADOR MONOCROMÁTICA RECTA ── */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-none">
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => { setActiveTab('changes'); setCurrentPage(1); }}
              className={`px-2.5 py-1.5 rounded-none text-[10.5px] font-semibold transition-all cursor-pointer flex items-center gap-1.5 border ${activeTab === 'changes'
                ? isDarkMode
                  ? 'bg-white text-zinc-950 border-white shadow-2xs font-bold'
                  : 'bg-slate-900 text-white border-slate-900 shadow-2xs font-bold'
                : isDarkMode
                  ? 'bg-white/5 text-zinc-300 hover:bg-white/10 border-white/15'
                  : 'bg-slate-50 text-slate-600 hover:bg-slate-100 border-slate-200'
                }`}
            >
              <Table size={12} />
              <span>Discrepancies ({changesCount})</span>
            </button>

            <button
              onClick={() => { setActiveTab('added'); setCurrentPage(1); }}
              className={`px-2.5 py-1.5 rounded-none text-[10.5px] font-semibold transition-all cursor-pointer flex items-center gap-1.5 border ${activeTab === 'added'
                ? isDarkMode
                  ? 'bg-white text-zinc-950 border-white shadow-2xs font-bold'
                  : 'bg-slate-900 text-white border-slate-900 shadow-2xs font-bold'
                : isDarkMode
                  ? 'bg-white/5 text-zinc-300 hover:bg-white/10 border-white/15'
                  : 'bg-slate-50 text-slate-600 hover:bg-slate-100 border-slate-200'
                }`}
            >
              <PlusCircle size={12} />
              <span>Added (+{newCount})</span>
            </button>

            <button
              onClick={() => { setActiveTab('deleted'); setCurrentPage(1); }}
              className={`px-2.5 py-1.5 rounded-none text-[10.5px] font-semibold transition-all cursor-pointer flex items-center gap-1.5 border ${activeTab === 'deleted'
                ? isDarkMode
                  ? 'bg-white text-zinc-950 border-white shadow-2xs font-bold'
                  : 'bg-slate-900 text-white border-slate-900 shadow-2xs font-bold'
                : isDarkMode
                  ? 'bg-white/5 text-zinc-300 hover:bg-white/10 border-white/15'
                  : 'bg-slate-50 text-slate-600 hover:bg-slate-100 border-slate-200'
                }`}
            >
              <MinusCircle size={12} />
              <span>Removed (-{deletedCount})</span>
            </button>
          </div>

          {activeTab === 'changes' && changes.length > 0 && (
            <div className="relative flex items-center flex-1 sm:flex-initial">
              <Search size={12} className={`absolute left-2.5 pointer-events-none ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`} />
              <input
                type="text"
                placeholder="Search SKU or column..."
                value={searchTerm}
                onChange={(e) => { setSearchTerm(e.target.value); setCurrentPage(1); }}
                className={`rounded-none pl-8 pr-3 py-1.5 text-[10.5px] font-medium transition-all w-full sm:w-[210px] border focus:outline-none shadow-2xs ${isDarkMode
                  ? 'bg-white/5 border-white/15 text-zinc-100 placeholder-zinc-500 focus:border-white/40'
                  : 'bg-slate-50 border-slate-200 text-slate-700 placeholder-slate-400 focus:border-slate-800'
                  }`}
              />
            </div>
          )}
        </div>

        {/* ── CONTENIDO PRINCIPAL: TABLA O LISTAS ── */}
        <div className={`w-full min-w-0 max-w-full border rounded-none overflow-hidden ${isDarkMode ? 'border-white/10 bg-black/40' : 'border-slate-200 bg-white'}`}>
          {activeTab === 'changes' && (
            <div className="rounded-none">
              {filteredChanges.length === 0 ? (
                <div className={`py-8 text-center text-[11px] font-mono ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                  <CheckCircle2 size={20} className="mx-auto mb-1.5 opacity-60" />
                  No price or option discrepancies detected for this filter.
                </div>
              ) : (
                <div className={`alysa-x-scroll custom-scrollbar w-full overflow-x-auto pb-1 cursor-grab active:cursor-grabbing ${!isDarkMode ? 'alysa-light-scroll' : ''}`}>
                  <table className="w-max min-w-full text-left border-collapse">
                    <thead>
                      <tr className={`border-b text-[9.5px] font-bold uppercase tracking-wider select-none ${isDarkMode
                        ? 'border-white/10 bg-white/[0.04] text-zinc-400'
                        : 'border-slate-200 bg-slate-50 text-slate-600'
                        }`}>
                        <th className="py-2 px-3">Model # (SKU)</th>
                        <th className="py-2 px-3">Field / Option</th>
                        <th className="py-2 px-3 text-right">Previous Base</th>
                        <th className="py-2 px-3 text-right">New Value</th>
                        <th className="py-2 px-3 text-center">Variation</th>
                      </tr>
                    </thead>
                    <tbody
                      key={`changes-page-${currentPage}-${searchTerm}`}
                      className={`divide-y text-[11px] ${isDarkMode ? 'divide-white/[0.06] text-zinc-200' : 'divide-slate-100 text-slate-700'
                        }`}>
                      {paginatedChanges.map((c, idx) => {
                        const impact = getImpact(c);
                        const isPositive = impact.startsWith('+');
                        const isNegative = impact.startsWith('-');
                        return (
                          <tr
                            key={`${c.model_id}-${c.column_name}-${idx}`}
                            className={`transition-colors duration-150 ${isDarkMode ? 'hover:bg-white/[0.04]' : 'hover:bg-slate-50'
                              }`}
                          >
                            {/* Model # (SKU) */}
                            <td className="py-2 px-3 whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                <span className={`font-mono text-[10px] font-bold px-1.5 py-0.5 rounded-none tracking-wide ${isDarkMode
                                  ? 'bg-white text-zinc-950 shadow-2xs'
                                  : 'bg-slate-900 text-white'
                                  }`}>
                                  {c.model_id}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleCopySku(c.model_id)}
                                  title="Copy SKU"
                                  className={`p-1 rounded-none transition-colors cursor-pointer ${isDarkMode
                                    ? 'text-zinc-500 hover:text-white hover:bg-white/10'
                                    : 'text-zinc-400 hover:text-zinc-900 hover:bg-slate-200'
                                    }`}
                                >
                                  {copiedSku === c.model_id ? (
                                    <Check size={11} className={isDarkMode ? 'text-white' : 'text-zinc-900'} />
                                  ) : (
                                    <Copy size={11} />
                                  )}
                                </button>
                              </div>
                            </td>

                            {/* Campo / Opción */}
                            <td className="py-2 px-3">
                              <span className={`inline-block px-1.5 py-0.5 rounded-none text-[10px] font-mono font-medium border ${isDarkMode
                                ? 'bg-white/10 border-white/15 text-zinc-200'
                                : 'bg-slate-100 border-slate-200 text-slate-700'
                                }`}>
                                {c.column_name || c.original_column_name || 'List Price'}
                              </span>
                            </td>

                            {/* Base Anterior */}
                            <td className={`py-2 px-3 font-mono text-[10.5px] text-right ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'
                              }`}>
                              {formatVal(c.old_value)}
                            </td>

                            {/* Nuevo Valor */}
                            <td className={`py-2 px-3 font-mono font-bold text-[10.5px] text-right ${isDarkMode ? 'text-white' : 'text-slate-900'
                              }`}>
                              {formatVal(c.new_value)}
                            </td>

                            {/* Variación */}
                            <td className="py-2 px-3 text-center">
                              <span className={`px-1.5 py-0.5 rounded-none text-[10px] font-mono font-bold inline-flex items-center gap-1 border shadow-2xs ${isPositive
                                ? isDarkMode
                                  ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : isNegative
                                  ? isDarkMode
                                    ? 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                                    : 'bg-rose-50 text-rose-700 border-rose-200'
                                  : isDarkMode
                                    ? 'bg-white/5 text-zinc-400 border-white/10'
                                    : 'bg-slate-100 text-slate-600 border-slate-200'
                                }`}>
                                {isPositive && <TrendingUp size={10} />}
                                {isNegative && <TrendingDown size={10} />}
                                {impact}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Paginación monocromática recta */}
              {totalPages > 1 && (
                <div className={`flex items-center justify-between px-3 py-2 border-t text-[10.5px] select-none ${isDarkMode ? 'border-white/10 text-zinc-400 bg-white/[0.02]' : 'border-slate-200 text-slate-500 bg-slate-50/70'
                  }`}>
                  <span>
                    Showing <strong className={isDarkMode ? 'text-white' : 'text-slate-900'}>{paginatedChanges.length}</strong> of <strong className={isDarkMode ? 'text-white' : 'text-slate-900'}>{filteredChanges.length}</strong> discrepancies
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      disabled={currentPage === 1}
                      onClick={() => setCurrentPage(p => Math.max(p - 1, 1))}
                      className={`p-1 rounded-none border transition-all cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${isDarkMode
                        ? 'bg-white/5 hover:bg-white/10 border-white/15 text-zinc-200'
                        : 'bg-white hover:bg-slate-100 border-slate-200 text-slate-700'
                        }`}
                    >
                      <ChevronLeft size={12} />
                    </button>
                    <span className={`font-mono px-2 text-[10.5px] font-semibold ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                      {currentPage} / {totalPages}
                    </span>
                    <button
                      disabled={currentPage === totalPages}
                      onClick={() => setCurrentPage(p => Math.min(p + 1, totalPages))}
                      className={`p-1 rounded-none border transition-all cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${isDarkMode
                        ? 'bg-white/5 hover:bg-white/10 border-white/15 text-zinc-200'
                        : 'bg-white hover:bg-slate-100 border-slate-200 text-slate-700'
                        }`}
                    >
                      <ChevronRight size={12} />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'added' && (
            <div className="p-3 space-y-2 rounded-none">
              {newCount === 0 ? (
                <div className={`text-[11px] font-mono text-center py-8 ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                  <CheckCircle2 size={20} className="mx-auto mb-1.5 opacity-60" />
                  No new models were added in this version.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-[240px] overflow-y-auto custom-scrollbar p-0.5 rounded-none">
                  {(added.length > 0 ? added : newModelsList).map((item, i) => {
                    const modelId = typeof item === 'object' ? (item.model_id || item['Model #']) : item;
                    return (
                      <div
                        key={i}
                        className={`p-2 rounded-none border flex items-center justify-between ${isDarkMode ? 'bg-white/[0.04] border-white/10' : 'bg-slate-50 border-slate-200'
                          }`}
                      >
                        <div className="flex items-center gap-2">
                          <PlusCircle size={12} className={isDarkMode ? 'text-zinc-400' : 'text-slate-500'} />
                          <span className={`font-mono font-bold text-[10px] px-1.5 py-0.5 rounded-none ${isDarkMode ? 'bg-white text-zinc-950' : 'bg-slate-900 text-white'
                            }`}>
                            {modelId}
                          </span>
                        </div>
                        <span className={`px-1.5 py-0.5 rounded-none text-[9.5px] font-mono font-semibold border ${isDarkMode ? 'bg-white/10 text-zinc-200 border-white/15' : 'bg-white text-slate-700 border-slate-200'
                          }`}>
                          New SKU
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === 'deleted' && (
            <div className="p-3 space-y-2 rounded-none">
              {deletedCount === 0 ? (
                <div className={`text-[11px] font-mono text-center py-8 ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                  <CheckCircle2 size={20} className="mx-auto mb-1.5 opacity-60" />
                  No models were removed from the base catalog.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-[240px] overflow-y-auto custom-scrollbar p-0.5 rounded-none">
                  {(deleted.length > 0 ? deleted : deletedModelsList).map((item, i) => {
                    const modelId = typeof item === 'object' ? (item.model_id || item['Model #']) : item;
                    return (
                      <div
                        key={i}
                        className={`p-2 rounded-none border flex items-center justify-between ${isDarkMode ? 'bg-white/[0.04] border-white/10' : 'bg-slate-50 border-slate-200'
                          }`}
                      >
                        <div className="flex items-center gap-2">
                          <MinusCircle size={12} className={isDarkMode ? 'text-zinc-400' : 'text-slate-500'} />
                          <span className={`font-mono font-bold text-[10px] line-through ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'
                            }`}>
                            {modelId}
                          </span>
                        </div>
                        <span className={`px-1.5 py-0.5 rounded-none text-[9.5px] font-mono font-semibold border ${isDarkMode ? 'bg-white/5 text-zinc-400 border-white/10' : 'bg-white text-slate-500 border-slate-200'
                          }`}>
                          Discontinued
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* ── FOOTER SOBRIO INTEGRADO ── */}
        <div className={`pt-2 border-t flex flex-wrap items-center justify-between gap-2 text-[10.5px] ${isDarkMode ? 'border-white/10 text-zinc-400' : 'border-slate-200/80 text-slate-500'
          }`}>
          <span>Cell-by-cell matrix comparative audit completed.</span>
          <span className="font-mono text-[10px]">
            Comparison Engine: <strong className={isDarkMode ? 'text-zinc-200' : 'text-slate-800'}>SERVEX Deterministic Engine</strong>
          </span>
        </div>
      </div>
    </div>
  );
}
