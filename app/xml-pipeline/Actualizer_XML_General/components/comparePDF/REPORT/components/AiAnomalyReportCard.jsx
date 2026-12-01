'use client';

import React, { useState, useMemo } from 'react';
import {
  AlertTriangle,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
  TrendingDown,
  AlertCircle,
  CheckCircle2,
  Copy,
  Check,
  Search,
  Download,
  ChevronLeft,
  ChevronRight,
  Filter
} from 'lucide-react';
import Papa from 'papaparse';

/**
 * Componente AiAnomalyReportCard
 * Renderiza de forma ejecutiva, moderna y con esquinas angulares rectas (sin border-radius)
 * la detección heurística de anomalías comerciales (precios disparados, caídas drásticas,
 * precios a $0, celdas vaciadas y altas sin precio).
 *
 * Mantiene perfecta armonía tipográfica (text-xs para datos, text-base para métricas)
 * y el diseño monocromático con acentos semánticos reservados para la severidad.
 */
export default function AiAnomalyReportCard({
  data,
  onCommandSelect,
  isDarkMode = true
}) {
  const [activeTab, setActiveTab] = useState('all'); // 'all' | 'critical' | 'warning'
  const [searchTerm, setSearchTerm] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [copiedSku, setCopiedSku] = useState(null);
  const itemsPerPage = 4;

  // ── EXTRACCIÓN Y DETECCIÓN HEURÍSTICA DE ANOMALÍAS ──
  const anomalies = useMemo(() => {
    if (!data) return [];
    // 1. Si el backend ya calculó anomalías estructuradas, priorizarlas
    if (Array.isArray(data.anomalies) && data.anomalies.length > 0) {
      return data.anomalies;
    }

    // 2. Cálculo heurístico de respaldo en el cliente
    const detected = [];
    const changes = data.detected_changes || [];
    const added = data.added_products || data.summary?.added_products_detailed || [];

    // Inspeccionar modificaciones de celdas
    for (const c of changes) {
      const m = String(c.model_id || '').trim();
      const col = String(c.column_name || c.original_column_name || 'List Price').trim();
      const oldVal = String(c.old_value ?? '').trim();
      const newVal = String(c.new_value ?? '').trim();

      const cleanOld = oldVal.replace(/[\$,\s]/g, '');
      const cleanNew = newVal.replace(/[\$,\s]/g, '');

      const ov = parseFloat(cleanOld);
      const nv = parseFloat(cleanNew);

      // Anomalía 1: Precio negativo
      if (!isNaN(nv) && nv < 0) {
        detected.push({
          model_id: m,
          column_name: col,
          old_value: oldVal,
          new_value: newVal,
          pct_change: null,
          severity: 'CRITICAL',
          type: 'NEGATIVE_PRICE',
          title: 'Invalid Negative Price',
          description: `The resulting value (${newVal}) is a negative number, which is commercially invalid.`
        });
        continue;
      }

      // Anomalía 2: Precio colapsado a $0.00
      if (!isNaN(nv) && nv === 0 && !isNaN(ov) && ov > 0) {
        detected.push({
          model_id: m,
          column_name: col,
          old_value: oldVal,
          new_value: newVal,
          pct_change: -100.0,
          severity: 'CRITICAL',
          type: 'ZERO_PRICE',
          title: 'Price Collapsed to $0.00',
          description: `The price for '${col}' dropped to $0.00 from ${oldVal}. Possible unintended omission when saving in Excel.`
        });
        continue;
      }

      // Anomalía 3: Variaciones extremas de precio
      if (!isNaN(ov) && !isNaN(nv) && ov > 0) {
        const pct = ((nv - ov) / ov) * 100;
        if (pct > 100) {
          detected.push({
            model_id: m,
            column_name: col,
            old_value: oldVal,
            new_value: newVal,
            pct_change: Number(pct.toFixed(1)),
            severity: pct >= 300 ? 'CRITICAL' : 'WARNING',
            type: 'EXTREME_INCREASE',
            title: `Drastic Increase (+${pct.toFixed(1)}%)`,
            description: `The price increased from ${oldVal} to ${newVal} (+${pct.toFixed(1)}%), far exceeding the normal commercial increase range.`
          });
        } else if (pct < -40) {
          detected.push({
            model_id: m,
            column_name: col,
            old_value: oldVal,
            new_value: newVal,
            pct_change: Number(pct.toFixed(1)),
            severity: pct <= -60 ? 'CRITICAL' : 'WARNING',
            type: 'EXTREME_DECREASE',
            title: `Drastic Decrease (${pct.toFixed(1)}%)`,
            description: `The price dropped from ${oldVal} to ${newVal} (${pct.toFixed(1)}%). Verify whether this steep discount is intentional to prevent margin loss.`
          });
        }
      } else if (oldVal && !newVal) {
        // Celda vaciada
        detected.push({
          model_id: m,
          column_name: col,
          old_value: oldVal,
          new_value: '--- (Empty)',
          pct_change: null,
          severity: 'WARNING',
          type: 'CLEARED_CELL',
          title: 'Cleared or Null Cell',
          description: `The column '${col}' had the value '${oldVal}' in the original catalog and is now empty.`
        });
      }
    }

    // Inspeccionar altas sin precio
    for (const p of added) {
      const m = String(p.model_id || p['Model #'] || '').trim();
      const fields = p.fields || p;
      let lpVal = null;
      for (const [k, v] of Object.entries(fields)) {
        if (String(k).toUpperCase().includes('LIST') && String(k).toUpperCase().includes('PRICE')) {
          lpVal = String(v ?? '').trim();
          break;
        }
      }
      if (lpVal !== null) {
        const flp = parseFloat(lpVal.replace(/[\$,\s]/g, ''));
        if (flp === 0 || lpVal === '$0' || lpVal === '$0.00') {
          detected.push({
            model_id: m,
            column_name: 'List Price',
            old_value: 'N/A (New)',
            new_value: lpVal || '$0.00',
            pct_change: null,
            severity: 'WARNING',
            type: 'NEW_PRODUCT_ZERO_PRICE',
            title: 'New SKU with $0.00 Price',
            description: `The new product '${m}' was added to the catalog with a $0.00 list price.`
          });
        }
      }
    }

    return detected;
  }, [data]);

  // Contadores por severidad
  const criticalCount = useMemo(() => anomalies.filter(a => a.severity === 'CRITICAL').length, [anomalies]);
  const warningCount = useMemo(() => anomalies.filter(a => a.severity === 'WARNING').length, [anomalies]);

  // Filtrado por pestaña y búsqueda
  const filteredAnomalies = useMemo(() => {
    let list = anomalies;
    if (activeTab === 'critical') list = list.filter(a => a.severity === 'CRITICAL');
    if (activeTab === 'warning') list = list.filter(a => a.severity === 'WARNING');

    if (!searchTerm.trim()) return list;
    const q = searchTerm.toLowerCase().trim();
    return list.filter(a =>
      String(a.model_id || '').toLowerCase().includes(q) ||
      String(a.column_name || '').toLowerCase().includes(q) ||
      String(a.title || '').toLowerCase().includes(q) ||
      String(a.description || '').toLowerCase().includes(q)
    );
  }, [anomalies, activeTab, searchTerm]);

  // Paginación
  const totalPages = Math.ceil(filteredAnomalies.length / itemsPerPage) || 1;
  const paginatedAnomalies = useMemo(() => {
    const start = (currentPage - 1) * itemsPerPage;
    return filteredAnomalies.slice(start, start + itemsPerPage);
  }, [filteredAnomalies, currentPage]);

  if (!data) return null;

  const handleCopySku = (sku) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard && sku) {
      navigator.clipboard.writeText(sku);
      setCopiedSku(sku);
      setTimeout(() => setCopiedSku(null), 1800);
    }
  };

  const handleDownloadAnomaliesCsv = () => {
    if (!anomalies.length) return;
    const csvData = anomalies.map(a => ({
      'Model #': a.model_id,
      'Severity': a.severity,
      'Type': a.type,
      'Title': a.title,
      'Field / Option': a.column_name,
      'Old Value': a.old_value,
      'New Value': a.new_value,
      'Variation %': a.pct_change !== null ? `${a.pct_change}%` : '---',
      'Description': a.description
    }));
    const csv = Papa.unparse(csvData, { delimiter: ';' });
    const blob = new Blob(["\uFEFF" + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Catalog_Anomalies_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div
      style={{ transform: 'translateZ(0)', contain: 'content' }}
      className={`w-full min-w-0 max-w-full box-border space-y-4 font-sans text-left text-[13px] md:text-[13.5px] leading-relaxed rounded-none ${isDarkMode ? 'text-zinc-100' : 'text-gray-800'}`}
    >
      {/* ── BLOQUE 2: DETECCIÓN HEURÍSTICA DE ANOMALÍAS (IDÉNTICO A AiCatalogIngestionReport) ── */}
      <div
        className={`w-full min-w-0 max-w-full box-border p-4 ${isDarkMode
          ? 'bg-[#09090b]/70 border-white/10 text-zinc-100 shadow-[0_8px_32px_0_rgba(0,0,0,0.5),inset_0_1px_0_0_rgba(255,255,255,0.12)]'
          : 'bg-white/85 border-slate-200/90 text-gray-800 shadow-sm'
          } backdrop-blur-md rounded-none border space-y-3 transition-colors`}
      >
        {/* Cabecera narrativa limpia */}
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-none">
          <div className="space-y-1">
            <h4 className={`text-[13.5px] font-bold ${isDarkMode ? 'text-white' : 'text-slate-900'} flex items-center gap-1.5`}>
              <span>2. Anomaly &amp; Inconsistency Detection (Heuristic Audit)</span>
            </h4>
            <p className={`text-[13px] ${isDarkMode ? 'text-zinc-300' : 'text-gray-700'} leading-relaxed`}>
              Automatic identification of extreme price jumps, $0 values, empty cells, and potential typographical errors across the updated matrix.
            </p>
          </div>

          {anomalies.length > 0 && (
            <button
              onClick={handleDownloadAnomaliesCsv}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-none text-xs font-bold border transition-all cursor-pointer shadow-2xs ${isDarkMode
                ? 'bg-white text-zinc-950 hover:bg-zinc-200 border-white'
                : 'bg-[#18181b] text-white hover:bg-zinc-800 border-[#18181b]'
                }`}
              title="Download anomalies and inconsistencies list in CSV"
            >
              <Download size={13} />
              <span>Export Anomalies (.csv)</span>
            </button>
          )}
        </div>

        {/* Barra divisoria con badge recto */}
        <div className={`flex items-center justify-between gap-2 border-t border-b ${isDarkMode ? 'border-white/10' : 'border-slate-200/80'} py-2 rounded-none`}>
          <span className={`text-[11px] font-bold ${isDarkMode ? 'text-zinc-200' : 'text-slate-800'} uppercase tracking-wider`}>
            Integrity &amp; Commercial Heuristics
          </span>
          <span className={`px-2.5 py-0.5 rounded-none text-[9.5px] font-mono font-bold inline-flex items-center gap-1 shadow-2xs ${anomalies.length === 0
            ? isDarkMode
              ? 'bg-white text-zinc-950 font-black'
              : 'bg-slate-900 text-white font-bold'
            : isDarkMode
              ? 'bg-white/10 text-zinc-100 border border-white/20'
              : 'bg-slate-100 text-slate-800 border border-slate-300'
            }`}>
            {criticalCount > 0 && (
              <span className="inline-block w-1.5 h-1.5 rounded-full bg-rose-500/80 mr-1 shrink-0" />
            )}
            {anomalies.length === 0 ? '100% Safe Catalog' : `${anomalies.length} Unusual Cases`}
          </span>
        </div>

        {/* ── KPIS DE ANOMALÍAS (IDÉNTICA ESCALA A LOS 4 KPI DE INGESTA) ── */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-none">
          <div className={`p-2.5 rounded-none ${isDarkMode ? 'bg-white/[0.04] border-white/10 hover:bg-white/[0.08] hover:border-white/20' : 'bg-white/90 border-slate-200/80 hover:bg-white hover:border-slate-300'} border transition-all shadow-2xs`}>
            <span className={`text-[9px] font-bold uppercase tracking-wider block ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
              Total Inconsistencies
            </span>
            <span className={`text-base font-mono font-extrabold mt-0.5 block ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
              {anomalies.length}
            </span>
            <span className={`text-[9px] font-medium block ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
              Atypical cases
            </span>
          </div>

          <div className={`p-2.5 rounded-none ${isDarkMode ? 'bg-white/[0.04] border-white/10 hover:bg-white/[0.08] hover:border-white/20' : 'bg-white/90 border-slate-200/80 hover:bg-white hover:border-slate-300'} border transition-all shadow-2xs`}>
            <span className={`text-[9px] font-bold uppercase tracking-wider block ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
              Critical Risk
            </span>
            <span className={`text-base font-mono font-extrabold mt-0.5 inline-flex items-center gap-1.5 ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
              <span>{criticalCount}</span>
              {criticalCount > 0 && (
                <span className="w-1.5 h-1.5 rounded-full bg-rose-500/80 inline-block" title="Critical issues detected" />
              )}
            </span>
            <span className={`text-[9px] font-medium block ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
              $0 prices or drops &gt; 40%
            </span>
          </div>

          <div className={`p-2.5 rounded-none ${isDarkMode ? 'bg-white/[0.04] border-white/10 hover:bg-white/[0.08] hover:border-white/20' : 'bg-white/90 border-slate-200/80 hover:bg-white hover:border-slate-300'} border transition-all shadow-2xs`}>
            <span className={`text-[9px] font-bold uppercase tracking-wider block ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
              Warnings
            </span>
            <span className={`text-base font-mono font-extrabold mt-0.5 block ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
              {warningCount}
            </span>
            <span className={`text-[9px] font-medium block ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
              Increases &gt; 100% or empty
            </span>
          </div>

          <div className={`p-2.5 rounded-none ${isDarkMode ? 'bg-white/[0.04] border-white/10 hover:bg-white/[0.08] hover:border-white/20' : 'bg-white/90 border-slate-200/80 hover:bg-white hover:border-slate-300'} border transition-all shadow-2xs`}>
            <span className={`text-[9px] font-bold uppercase tracking-wider block ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
              AI Assessment
            </span>
            <span className={`text-base font-mono font-extrabold mt-0.5 block ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
              {anomalies.length === 0 ? 'Reliable' : criticalCount > 0 ? 'Adjust' : 'Review'}
            </span>
            <span className={`text-[9px] font-medium block ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
              Catalog Heuristics
            </span>
          </div>
        </div>

        {/* ── BARRA DE PESTAÑAS Y BUSCADOR (SI EXISTEN ANOMALÍAS) ── */}
        {anomalies.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 rounded-none">
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => { setActiveTab('all'); setCurrentPage(1); }}
                className={`px-2.5 py-1.5 rounded-none text-[10.5px] font-semibold transition-all cursor-pointer flex items-center gap-1.5 border ${activeTab === 'all'
                  ? isDarkMode
                    ? 'bg-white text-zinc-950 border-white shadow-2xs font-bold'
                    : 'bg-slate-900 text-white border-slate-900 shadow-2xs font-bold'
                  : isDarkMode
                    ? 'bg-white/5 text-zinc-300 hover:bg-white/10 border-white/15'
                    : 'bg-slate-50 text-slate-600 hover:bg-slate-100 border-slate-200'
                  }`}
              >
                <Filter size={11} />
                <span>All ({anomalies.length})</span>
              </button>

              <button
                onClick={() => { setActiveTab('critical'); setCurrentPage(1); }}
                className={`px-2.5 py-1.5 rounded-none text-[10.5px] font-semibold transition-all cursor-pointer flex items-center gap-1.5 border ${activeTab === 'critical'
                  ? isDarkMode
                    ? 'bg-white text-zinc-950 border-white shadow-2xs font-bold'
                    : 'bg-slate-900 text-white border-slate-900 shadow-2xs font-bold'
                  : isDarkMode
                    ? 'bg-white/5 text-zinc-300 hover:bg-white/10 border-white/15'
                    : 'bg-slate-50 text-slate-600 hover:bg-slate-100 border-slate-200'
                  }`}
              >
                <AlertTriangle size={11} className={criticalCount > 0 ? 'text-rose-400/80' : 'opacity-70'} />
                <span>Critical ({criticalCount})</span>
              </button>

              <button
                onClick={() => { setActiveTab('warning'); setCurrentPage(1); }}
                className={`px-2.5 py-1.5 rounded-none text-[10.5px] font-semibold transition-all cursor-pointer flex items-center gap-1.5 border ${activeTab === 'warning'
                  ? isDarkMode
                    ? 'bg-white text-zinc-950 border-white shadow-2xs font-bold'
                    : 'bg-slate-900 text-white border-slate-900 shadow-2xs font-bold'
                  : isDarkMode
                    ? 'bg-white/5 text-zinc-300 hover:bg-white/10 border-white/15'
                    : 'bg-slate-50 text-slate-600 hover:bg-slate-100 border-slate-200'
                  }`}
              >
                <AlertCircle size={11} className="opacity-70" />
                <span>Warnings ({warningCount})</span>
              </button>
            </div>

            <div className="relative flex items-center flex-1 sm:flex-initial">
              <Search size={12} className={`absolute left-2.5 pointer-events-none ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`} />
              <input
                type="text"
                placeholder="Search anomalies..."
                value={searchTerm}
                onChange={(e) => { setSearchTerm(e.target.value); setCurrentPage(1); }}
                className={`rounded-none pl-8 pr-3 py-1.5 text-[10.5px] font-medium transition-all w-full sm:w-[200px] border focus:outline-none shadow-2xs ${isDarkMode
                  ? 'bg-white/5 border-white/15 text-zinc-100 placeholder-zinc-500 focus:border-white/40'
                  : 'bg-slate-50 border-slate-200 text-slate-700 placeholder-slate-400 focus:border-slate-800'
                  }`}
              />
            </div>
          </div>
        )}

        {/* ── CONTENIDO PRINCIPAL: LISTA DE ANOMALÍAS O BANNER DE INTEGRIDAD ── */}
        <div className="space-y-2 rounded-none">
          {anomalies.length === 0 ? (
            <div className={`p-3.5 rounded-none border flex items-start gap-3 ${isDarkMode
              ? 'bg-black/50 border-white/15 text-zinc-200'
              : 'bg-slate-50/80 border-slate-200 text-slate-700'
              }`}>
              <CheckCircle2 size={16} className={`shrink-0 mt-0.5 ${isDarkMode ? 'text-white' : 'text-slate-900'}`} />
              <div className="space-y-0.5">
                <h4 className={`text-[11px] font-bold uppercase tracking-wider ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                  Certified Integrity Audit
                </h4>
                <p className={`text-[11.5px] leading-relaxed ${isDarkMode ? 'text-zinc-300' : 'text-slate-600'}`}>
                  No anomalous values or commercial inconsistencies were detected. All updated prices, options, and cells comply with expected catalog margins and rules.
                </p>
              </div>
            </div>
          ) : filteredAnomalies.length === 0 ? (
            <div className={`py-8 text-center text-[11px] font-mono ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
              <CheckCircle2 size={20} className="mx-auto mb-1.5 opacity-60" />
              No anomalies match the selected filter.
            </div>
          ) : (
            <div key={`anom-${activeTab}-${currentPage}-${searchTerm}`} className="grid grid-cols-1 gap-2 rounded-none">
              {paginatedAnomalies.map((anom, idx) => {
                const isCrit = anom.severity === 'CRITICAL';
                return (
                  <div
                    key={`${anom.model_id}-${anom.column_name}-${idx}`}
                    className={`p-3 rounded-none border transition-all shadow-2xs ${isCrit
                      ? isDarkMode
                        ? 'bg-white/[0.03] border-white/15 hover:border-white/25 border-l-2 border-l-rose-500/80'
                        : 'bg-white border-slate-200 hover:border-slate-400 border-l-2 border-l-rose-500/80'
                      : isDarkMode
                        ? 'bg-white/[0.03] border-white/10 hover:border-white/25'
                        : 'bg-white border-slate-200 hover:border-slate-400'
                      }`}
                  >
                    <div className={`flex flex-wrap items-center justify-between gap-2 border-b pb-2 ${isDarkMode ? 'border-white/10' : 'border-slate-100'}`}>
                      <div className="flex items-center gap-2">
                        <span className={`px-1.5 py-0.5 rounded-none text-[9px] font-mono font-bold uppercase border tracking-wider inline-flex items-center ${isCrit
                          ? isDarkMode
                            ? 'bg-white/10 text-zinc-100 border-white/20'
                            : 'bg-slate-100 text-slate-800 border-slate-300'
                          : isDarkMode
                            ? 'bg-white/5 text-zinc-300 border-white/15'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                          }`}>
                          {isCrit && (
                            <span className="inline-block w-1.5 h-1.5 rounded-full bg-rose-500/80 mr-1.5 shrink-0" />
                          )}
                          {isCrit ? 'Critical' : 'Warning'}
                        </span>
                        <h4 className={`text-[11.5px] font-bold ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                          {anom.title}
                        </h4>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <span className={`font-mono text-[10px] font-bold px-1.5 py-0.5 rounded-none ${isDarkMode ? 'bg-white text-zinc-950 shadow-2xs' : 'bg-slate-900 text-white'}`}>
                          {anom.model_id}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopySku(anom.model_id)}
                          title="Copy SKU"
                          className={`p-1 rounded-none transition-colors cursor-pointer ${isDarkMode
                            ? 'text-zinc-500 hover:text-white hover:bg-white/10'
                            : 'text-zinc-400 hover:text-zinc-900 hover:bg-slate-200'
                            }`}
                        >
                          {copiedSku === anom.model_id ? (
                            <Check size={11} className={isDarkMode ? 'text-white' : 'text-zinc-900'} />
                          ) : (
                            <Copy size={11} />
                          )}
                        </button>
                      </div>
                    </div>

                    <p className={`text-[11.5px] mt-2 leading-relaxed ${isDarkMode ? 'text-zinc-300' : 'text-slate-600'}`}>
                      {anom.description}
                    </p>

                    <div className={`flex flex-wrap items-center gap-2.5 mt-2 pt-2 border-t ${isDarkMode ? 'border-white/10' : 'border-slate-100'} text-[10.5px]`}>
                      <div className="flex items-center gap-1.5">
                        <span className={`text-[9.5px] font-bold uppercase tracking-wider ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`}>
                          Field:
                        </span>
                        <span className={`font-mono px-1.5 py-0.5 rounded-none text-[10px] border ${isDarkMode ? 'bg-white/10 border-white/15 text-zinc-200' : 'bg-slate-100 border-slate-200 text-slate-800'}`}>
                          {anom.column_name}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <span className={`text-[9.5px] font-bold uppercase tracking-wider ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`}>
                          Original Base:
                        </span>
                        <span className={`font-mono text-[10.5px] ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                          {anom.old_value || '---'}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <span className={`text-[9.5px] font-bold uppercase tracking-wider ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`}>
                          New Value:
                        </span>
                        <span className={`font-mono text-[10.5px] font-bold ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                          {anom.new_value || '---'}
                        </span>
                      </div>

                      {anom.pct_change !== null && (
                        <div className="flex items-center gap-1.5">
                          <span className={`text-[9.5px] font-bold uppercase tracking-wider ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`}>
                            Variation:
                          </span>
                          <span className={`px-1.5 py-0.5 rounded-none font-mono text-[10px] font-bold border ${anom.pct_change < 0
                            ? isDarkMode
                              ? 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                              : 'bg-rose-50 text-rose-700 border-rose-200'
                            : isDarkMode
                              ? 'bg-white/10 text-zinc-100 border-white/15'
                              : 'bg-slate-100 text-slate-800 border-slate-200'
                            }`}>
                            {anom.pct_change > 0 ? `+${anom.pct_change}%` : `${anom.pct_change}%`}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Paginación */}
          {totalPages > 1 && (
            <div className={`flex items-center justify-between pt-2 text-[10.5px] select-none ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
              <span>
                Showing <strong className={isDarkMode ? 'text-white' : 'text-slate-900'}>{paginatedAnomalies.length}</strong> of <strong className={isDarkMode ? 'text-white' : 'text-slate-900'}>{filteredAnomalies.length}</strong> inconsistencies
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

        {/* ── FOOTER SOBRIO INTEGRADO ── */}
        <div className={`pt-2 border-t flex flex-wrap items-center justify-between gap-2 text-[10.5px] ${isDarkMode ? 'border-white/10 text-zinc-400' : 'border-slate-200/80 text-slate-500'}`}>
          <span>
            {anomalies.length > 0
              ? 'Reviewing the detected inconsistencies is recommended before publishing the catalog.'
              : 'The catalog has passed all heuristic validation tests with 100% consistency.'}
          </span>
          <span className="font-mono text-[10px]">
            Integrity Monitor: <strong className={isDarkMode ? 'text-zinc-200' : 'text-slate-800'}>SERVEX Heuristic Engine</strong>
          </span>
        </div>
      </div>
    </div>
  );
}
