'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import * as XLSX from 'xlsx';
import { CheckCircle2, Download, ExternalLink, Mail, Search, Table, X } from 'lucide-react';
import {
  getActiveProcessHistoryIdSync,
  getActiveTenantKey,
  resolveStorageContent,
  supabase,
} from '@/app/lib/supabaseClient';
import { getActiveChatSessionIdSync } from '@/app/lib/chatSessionsClient';
import {
  BASE_HEADERS,
  isBasePriceColumn,
  parseXmlToCatalogMatrix,
} from '@/app/lib/xmlMatrixParser';
import { applyExcelVisualStyling } from './XML_Results_General.jsx';

export default function CertifiedXmlMatrixPreview({ isDarkMode = true, catalogName = 'Catalog' }) {
  const [state, setState] = useState({
    loading: true,
    headers: [],
    rows: [],
    error: '',
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(100);
  const [showSupportModal, setShowSupportModal] = useState(false);

  useEffect(() => {
    let mounted = true;
    const loadCertifiedXmlMatrix = async () => {
      try {
        let xmlText = '';

        // 1. Memoria caliente de la inyección más reciente
        if (typeof window !== 'undefined' && window.__LATEST_CERTIFIED_XML__?.xml) {
          xmlText = window.__LATEST_CERTIFIED_XML__.xml;
        }

        // 2. sessionStorage de la pestaña actual
        if (!xmlText && typeof window !== 'undefined') {
          const localXml = sessionStorage.getItem('xml_actualizer_raw');
          if (localXml) {
            xmlText = await resolveStorageContent(localXml);
          }
        }

        // 3. Fila propia en ClientsSERVEX_Process_History (resuelta por history_id o session_id)
        if (!xmlText) {
          let histId = getActiveProcessHistoryIdSync();
          if (!histId) {
            const sid = getActiveChatSessionIdSync();
            if (sid) {
              const { data: sRow } = await supabase
                .from('ClientsSERVEX_Chat_Sessions')
                .select('history_id')
                .eq('id', sid)
                .maybeSingle();
              histId = sRow?.history_id || null;
            }
          }

          if (histId) {
            const { data: hRow } = await supabase
              .from('ClientsSERVEX_Process_History')
              .select('xml_actualizer_raw')
              .eq('id', Number(histId))
              .maybeSingle();
            if (hRow?.xml_actualizer_raw) {
              xmlText = await resolveStorageContent(hRow.xml_actualizer_raw);
            }
          }
        }

        // 4. Fallback a ClientsSERVEX_General_Procces
        if (!xmlText) {
          const tenantKey = await getActiveTenantKey();
          const { data: gRow } = await supabase
            .from('ClientsSERVEX_General_Procces')
            .select('xml_actualizer_raw')
            .eq('company_name', tenantKey)
            .maybeSingle();
          if (gRow?.xml_actualizer_raw) {
            xmlText = await resolveStorageContent(gRow.xml_actualizer_raw);
          }
        }

        if (!xmlText || !mounted) {
          if (mounted) setState((p) => ({ ...p, loading: false }));
          return;
        }

        await new Promise((r) => setTimeout(r, 30));
        if (!mounted) return;
        const parsed = parseXmlToCatalogMatrix(xmlText, { includeCsvString: false });
        if (!mounted) return;

        setState({
          loading: false,
          headers: parsed?.allHeaders || [],
          rows: parsed?.rows || [],
          error: '',
        });
      } catch (err) {
        if (mounted) {
          setState({
            loading: false,
            headers: [],
            rows: [],
            error: err?.message || 'No se pudo cargar la matriz del XML certificado.',
          });
        }
      }
    };

    loadCertifiedXmlMatrix();
    return () => {
      mounted = false;
    };
  }, []);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const rows = state.rows || [];
    if (!q) return rows;
    return rows.filter((r) => {
      const sku = String(r?.['Model #'] || '').toLowerCase();
      const name = String(r?.['Model Name'] || '').toLowerCase();
      const cat = String(r?.['Classic/ Premium'] || '').toLowerCase();
      return sku.includes(q) || name.includes(q) || cat.includes(q);
    });
  }, [state.rows, searchQuery]);

  const handleDownloadExcel = useCallback(() => {
    const { headers, rows } = state;
    if (!headers.length || !rows.length) return;
    const cleanRows = rows.map((r) => {
      const obj = {};
      headers.forEach((h) => {
        const val = r?.[h];
        obj[h] = val !== undefined && val !== null && val !== '' ? val : '';
      });
      return obj;
    });
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(cleanRows, { header: headers });
    applyExcelVisualStyling(ws, headers, cleanRows);
    XLSX.utils.book_append_sheet(wb, ws, 'Certified XML Matrix');
    const safeCat = (catalogName || 'Catalog').replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_');
    XLSX.writeFile(wb, `${safeCat}-Certified-XML-Matrix.xlsx`);
  }, [state, catalogName]);

  if (state.loading) {
    return (
      <div className={`mt-3 p-3.5 rounded-xl border text-[11px] font-mono ${isDarkMode ? 'border-white/10 bg-[#09090b]/70 text-zinc-400' : 'border-slate-200 bg-white text-slate-500'}`}>
        Generating matrix preview from Certified XML...
      </div>
    );
  }

  if (state.error || state.rows.length === 0) {
    return null;
  }

  return (
    <div className="mt-3.5 space-y-2.5 w-full min-w-0">
      <div className={`text-[11px] leading-relaxed ${isDarkMode ? 'text-zinc-200' : 'text-slate-700'}`}>
        <p className="flex items-center gap-1.5 font-semibold mb-1">
          <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${isDarkMode ? 'text-emerald-400' : 'text-emerald-600'}`} />
          <span>Certified XML Matrix ready for CET ({state.rows.length.toLocaleString()} SKUs):</span>
        </p>
        <p className={isDarkMode ? 'text-zinc-400' : 'text-slate-500'}>
          This preview is generated directly from the injected and validated <strong>Certified XML</strong> file, ready to load into <strong>CET Designer</strong>.
        </p>
      </div>

      <div className={`rounded-xl border overflow-hidden shadow-sm ${isDarkMode ? 'border-white/15 bg-[#09090b]/90 text-zinc-100' : 'border-slate-200 bg-white text-slate-900'}`}>
        <div className={`px-3.5 py-2.5 border-b flex items-center justify-between gap-2 flex-wrap ${isDarkMode ? 'border-white/10 bg-zinc-950/70' : 'border-slate-200 bg-slate-50'}`}>
          <div className="flex items-center gap-2">
            <Table className={`w-3.5 h-3.5 ${isDarkMode ? 'text-zinc-300' : 'text-slate-700'}`} />
            <span className="text-[11.5px] font-bold tracking-tight">Certified XML Matrix</span>
            <span className={`px-1.5 py-0.5 rounded text-[9.5px] font-mono border ${isDarkMode ? 'border-white/15 bg-white/5 text-zinc-300' : 'border-slate-300 bg-white text-slate-700'}`}>
              {filteredRows.length} items
            </span>
            <span className={`px-1.5 py-0.5 rounded text-[9px] font-semibold border ${isDarkMode ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' : 'border-emerald-300 bg-emerald-50 text-emerald-700'}`}>
              Ready for CET
            </span>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className={`w-3 h-3 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setVisibleLimit(100);
                }}
                placeholder="Search..."
                className={`pl-6 pr-2.5 py-1 text-[10.5px] rounded-lg border outline-none w-36 sm:w-48 ${
                  isDarkMode
                    ? 'bg-black/40 border-white/15 text-zinc-100 placeholder:text-zinc-500'
                    : 'bg-white border-slate-300 text-slate-900 placeholder:text-slate-400'
                }`}
              />
            </div>

            <button
              type="button"
              onClick={handleDownloadExcel}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all flex items-center gap-1 cursor-pointer shadow-xs ${
                isDarkMode ? 'bg-white hover:bg-zinc-200 text-zinc-950' : 'bg-slate-900 hover:bg-slate-800 text-white'
              }`}
              title="Download certified XML matrix as Excel (.xlsx)"
            >
              <Download size={11} />
              <span>Excel</span>
            </button>
          </div>
        </div>

        <div
          className={`alysa-x-scroll custom-scrollbar w-full max-w-full min-w-0 overflow-x-auto pb-1.5 relative max-h-[380px] ${
            isDarkMode ? 'bg-transparent' : 'alysa-light-scroll bg-white/90'
          }`}
        >
          <table className="table-auto border-collapse text-left text-[10px] w-max min-w-full bg-transparent">
            <thead className={`sticky top-0 z-20 backdrop-blur-md border-b ${
              isDarkMode ? 'bg-zinc-900/90 border-white/10' : 'bg-slate-100/95 border-slate-200'
            }`}>
              <tr>
                <th className={`w-9 px-2 py-2 text-center text-[9px] font-bold uppercase tracking-wider sticky left-0 z-30 border-r border-b select-none ${
                  isDarkMode
                    ? 'text-zinc-400 bg-zinc-900/95 border-white/10'
                    : 'text-slate-500 bg-slate-100/95 border-slate-200'
                }`}>
                  #
                </th>
                {state.headers.map((h) => (
                  <th
                    key={h}
                    className={`px-3 py-2 text-[10px] font-bold border-r border-b whitespace-nowrap uppercase tracking-wider select-none ${
                      isDarkMode ? 'text-zinc-300 border-white/10' : 'text-slate-700 border-slate-200'
                    }`}
                  >
                    {h || '(Empty)'}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className={`divide-y ${isDarkMode ? 'divide-white/5' : 'divide-slate-100'}`}>
              {filteredRows.slice(0, visibleLimit).map((row, rIdx) => {
                const sku = String(row?.['Model #'] || '').trim();
                return (
                  <tr
                    key={`${sku}-${rIdx}`}
                    className={isDarkMode ? 'hover:bg-white/[0.04]' : 'hover:bg-slate-50/80'}
                  >
                    <td className={`px-2 py-1.5 text-center text-[9.5px] font-bold border-r border-b sticky left-0 z-10 font-mono select-none ${
                      isDarkMode
                        ? 'text-zinc-400 border-white/5 bg-zinc-900/90'
                        : 'text-slate-500 border-slate-100 bg-slate-50/95'
                    }`}>
                      {rIdx + 1}
                    </td>
                    {state.headers.map((h) => {
                      const rawVal = row?.[h];
                      let valStr = rawVal !== undefined && rawVal !== null && rawVal !== '' ? String(rawVal) : '';
                      if (!BASE_HEADERS.includes(h) && (valStr === '0' || Number(valStr) === 0)) {
                        valStr = '';
                      }
                      const isBaseP = isBasePriceColumn(h);
                      const isOptP = !BASE_HEADERS.includes(h);
                      const displayVal = valStr
                        ? (isBaseP || isOptP) && /^\d+(\.\d+)?$/.test(valStr)
                          ? `$${Number(valStr).toLocaleString()}`
                          : valStr
                        : '';
                      return (
                        <td
                          key={h}
                          className={`px-3 py-1.5 border-r border-b whitespace-nowrap ${
                            isDarkMode ? 'border-white/5' : 'border-slate-100'
                          } ${
                            h === 'Model #'
                              ? 'font-mono font-semibold'
                              : (isBaseP || isOptP) && valStr
                                ? 'font-mono'
                                : ''
                          }`}
                        >
                          {displayVal}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {filteredRows.length > visibleLimit && (
          <div className={`px-3.5 py-2 border-t flex items-center justify-between text-[10px] ${isDarkMode ? 'border-white/10 bg-zinc-950/60 text-zinc-400' : 'border-slate-200 bg-slate-50 text-slate-600'}`}>
            <span>
              Showing {visibleLimit} of {filteredRows.length} items
            </span>
            <button
              type="button"
              onClick={() => setVisibleLimit((prev) => prev + 100)}
              className={`px-2.5 py-1 rounded-md font-semibold border cursor-pointer ${
                isDarkMode ? 'border-white/15 text-zinc-200 hover:bg-white/10' : 'border-slate-300 text-slate-800 hover:bg-slate-200/70'
              }`}
            >
              Mostrar 100 más
            </button>
          </div>
        )}
      </div>

      {/* Servex Copilot Support QR al finalizar el proceso */}
      <div
        className={`p-4 sm:p-5 rounded-xl border space-y-3.5 ${
          isDarkMode
            ? 'bg-[#09090b]/80 border-white/15 text-zinc-300'
            : 'bg-slate-50/95 border-slate-200 text-slate-600'
        }`}
      >
        <div className="flex flex-col sm:flex-row items-center gap-4">
          <button
            type="button"
            onClick={() => setShowSupportModal(true)}
            title="Click to enlarge QR & support channels"
            className={`p-2 rounded-xl border bg-white shrink-0 shadow-sm transition-transform hover:scale-[1.03] cursor-pointer ${
              isDarkMode ? 'border-white/20' : 'border-slate-200'
            }`}
          >
            <img
              src="/servex_qr.jpg"
              alt="Servex Copilot Support QR"
              className="w-24 h-24 sm:w-28 sm:h-28 object-contain rounded"
            />
          </button>
          <div className="min-w-0 flex-1 space-y-2 text-center sm:text-left">
            <div className={`text-[10px] font-mono font-bold uppercase tracking-widest ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
              Servex Copilot Support · GLYNNE
            </div>
            <p className={`text-[12px] sm:text-[12.5px] italic font-medium leading-snug ${isDarkMode ? 'text-zinc-100' : 'text-slate-900'}`}>
              &ldquo;Precision at the source is freedom in the outcome.&rdquo;
            </p>
            <div className="flex items-center justify-center sm:justify-between gap-2.5 flex-wrap pt-0.5">
              <span className={`text-[11px] ${isDarkMode ? 'text-zinc-300' : 'text-slate-600'}`}>
                Questions about any format?
              </span>
              <button
                type="button"
                onClick={() => setShowSupportModal(true)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                  isDarkMode
                    ? 'bg-white text-zinc-950 border-white hover:bg-zinc-200'
                    : 'bg-[#18181b] text-white border-[#18181b] hover:bg-[#27272a]'
                }`}
              >
                <Mail className="w-3.5 h-3.5" />
                Access Support
              </button>
            </div>
          </div>
        </div>
        <div className={`pt-2.5 border-t text-[9.5px] leading-relaxed font-mono text-center ${isDarkMode ? 'border-white/10 text-zinc-400' : 'border-slate-200 text-slate-500'}`}>
          <strong className={isDarkMode ? 'text-zinc-200' : 'text-slate-700'}>EXCLUSIVE TO SERVEX COPILOT</strong> · Private operational tool; session-isolated processing.
        </div>
      </div>

      {showSupportModal &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="fixed inset-0 z-[10000] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 select-text" onClick={() => setShowSupportModal(false)}>
            <div
              role="dialog"
              aria-modal="true"
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-md rounded-xl border shadow-2xl overflow-hidden font-sans ${
                isDarkMode ? 'bg-[#09090b] border-white/20 text-zinc-100' : 'bg-white border-slate-300 text-slate-900'
              }`}
            >
              <div className={`px-4 py-3 border-b flex items-center justify-between gap-2 ${isDarkMode ? 'bg-white/[0.03] border-white/10' : 'bg-slate-50 border-slate-200'}`}>
                <div className="flex items-center gap-2">
                  <Mail className="w-4 h-4" />
                  <span className="text-[12px] font-bold tracking-wide">Servex Copilot Support · GLYNNE</span>
                </div>
                <button type="button" onClick={() => setShowSupportModal(false)} className={`p-1 rounded cursor-pointer ${isDarkMode ? 'text-zinc-400 hover:text-white' : 'text-slate-500 hover:text-slate-900'}`}>
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-4 space-y-3.5">
                <div className="flex justify-center">
                  <div className={`p-2 rounded-xl border bg-white ${isDarkMode ? 'border-white/15' : 'border-slate-200'}`}>
                    <img src="/servex_qr.jpg" alt="Servex Copilot Support QR" className="w-36 h-36 object-contain rounded" />
                  </div>
                </div>
                <p className={`text-[11px] text-center leading-relaxed ${isDarkMode ? 'text-zinc-300' : 'text-slate-600'}`}>
                  Official technical support, operational assistance, and engineering service channels by <strong>GLYNNE S.A.S.</strong> for <strong>Servex Copilot</strong>:
                </p>
                <div className="space-y-2">
                  <div className={`p-3 rounded-lg border space-y-1.5 ${isDarkMode ? 'bg-white/[0.03] border-white/15' : 'bg-slate-50 border-slate-200'}`}>
                    <div className={`text-[10px] font-bold uppercase tracking-wider ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>Direct Support Email</div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11.5px] font-semibold">gateway@axglynne.com</span>
                      <a
                        href={`mailto:gateway@axglynne.com?subject=${encodeURIComponent(`Servex Copilot Support - ${catalogName || 'Certified XML'}`)}`}
                        className={`px-3 py-1.5 rounded-md text-[10.5px] font-bold inline-flex items-center gap-1.5 transition-colors ${isDarkMode ? 'bg-white text-zinc-950 hover:bg-zinc-200' : 'bg-[#18181b] text-white hover:bg-[#27272a]'}`}
                      >
                        <Mail className="w-3.5 h-3.5" />
                        Send Email
                      </a>
                    </div>
                  </div>
                  <div className={`p-3 rounded-lg border space-y-1.5 ${isDarkMode ? 'bg-white/[0.03] border-white/15' : 'bg-slate-50 border-slate-200'}`}>
                    <div className={`text-[10px] font-bold uppercase tracking-wider ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>GLYNNE Contact &amp; Services Portal</div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11.5px] font-semibold truncate">https://axglynne.com/contact</span>
                      <a
                        href="https://axglynne.com/contact"
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`px-3 py-1.5 rounded-md text-[10.5px] font-semibold border inline-flex items-center gap-1.5 transition-colors shrink-0 ${isDarkMode ? 'border-white/25 text-white hover:bg-white/10' : 'border-slate-300 bg-white text-slate-900 hover:bg-slate-100'}`}
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Open Portal
                      </a>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
