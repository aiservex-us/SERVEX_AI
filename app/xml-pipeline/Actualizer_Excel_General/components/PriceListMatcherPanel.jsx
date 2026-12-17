'use client';

import React, { useState, useRef, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import {
  Upload,
  FileSpreadsheet,
  FileText,
  CheckCircle2,
  AlertTriangle,
  Filter,
  Download,
  X,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  Layers,
  ShieldAlert,
  Undo2,
  Search,
  Mail,
  ExternalLink,
} from 'lucide-react';
import { applyExcelVisualStyling } from './XML_Results_General.jsx';
import { recordClientAction } from '@/app/lib/trackingClient';
import { getActiveTenantKeySync } from '@/app/lib/supabaseClient';
import { BASE_HEADERS, isBasePriceColumn } from '@/app/lib/xmlMatrixParser';
import ServexLogo from '@/app/components/ServexLogo';

const SKU_HEADER_REGEX = /^(part\s*no\.?|part\s*#|part\s*number|model\s*#|model\s*no\.?|model|sku|item\s*#?|item\s*no\.?|code|catalog\s*#?|cat\s*#?|product\s*code|codigo)$/i;
const NAME_HEADER_REGEX = /^(description|model\s*name|product\s*name|base\s*product\s*title|product\s*title|item\s*description|desc|title|name|nombre|descripcion)$/i;
const PRICE_HEADER_REGEX = /(price|list|msrp|cost|net|upcharge|option|adder|\$)/i;

function detectBestColumns(headers) {
  let skuCol = '';
  let nameCol = '';

  for (const h of headers) {
    const clean = String(h || '').trim();
    if (!clean) continue;
    if (!skuCol && SKU_HEADER_REGEX.test(clean)) skuCol = clean;
    if (!nameCol && NAME_HEADER_REGEX.test(clean)) nameCol = clean;
  }

  // Fallback por substring si no hubo match exacto (si tampoco hay columna de SKU, dejar '' para modo Model Name)
  if (!skuCol) {
    skuCol =
      headers.find((h) => h !== nameCol && /part|sku|model\s*#|item\s*#|code/i.test(String(h || '')) && !PRICE_HEADER_REGEX.test(String(h || ''))) ||
      '';
  }

  if (!nameCol) {
    nameCol =
      headers.find((h) => h !== skuCol && /desc|name|title|product|series|line|family|category/i.test(String(h || '')) && !PRICE_HEADER_REGEX.test(String(h || ''))) ||
      headers.find((h) => h !== skuCol && !PRICE_HEADER_REGEX.test(String(h || ''))) ||
      '';
  }

  // Si no se detectó ni SKU ni Model Name, usar primera columna no-precio como SKU
  if (!skuCol && !nameCol) {
    skuCol = headers.find((h) => !PRICE_HEADER_REGEX.test(String(h || ''))) || headers[0] || '';
  }

  return { skuCol, nameCol };
}

function findHeaderRowIndex(matrixRows) {
  const limit = Math.min(matrixRows.length, 15);
  let bestIdx = 0;
  let bestScore = -1;

  for (let i = 0; i < limit; i++) {
    const row = Array.isArray(matrixRows[i]) ? matrixRows[i] : [];
    const nonEmpty = row.map((c) => String(c ?? '').trim()).filter(Boolean);
    if (nonEmpty.length < 2) continue;

    let score = nonEmpty.length;
    for (const cell of nonEmpty) {
      if (SKU_HEADER_REGEX.test(cell)) score += 10;
      if (NAME_HEADER_REGEX.test(cell)) score += 8;
      if (/part|sku|model|desc|price|list|item/i.test(cell)) score += 3;
    }

    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  return bestIdx;
}

function matrixToStructuredRows(matrixRows, sourceName) {
  if (!Array.isArray(matrixRows) || matrixRows.length === 0) return { headers: [], rows: [] };

  const headerIdx = findHeaderRowIndex(matrixRows);
  const rawHeaders = Array.isArray(matrixRows[headerIdx]) ? matrixRows[headerIdx] : [];
  const headers = rawHeaders.map((h, idx) => {
    const trimmed = String(h ?? '').trim();
    return trimmed || `Col_${idx + 1}`;
  });

  // Filtrar columnas completamente vacías al final
  const validIndices = [];
  headers.forEach((h, idx) => {
    if (!h.startsWith('Col_') || matrixRows.slice(headerIdx + 1, headerIdx + 20).some((r) => String(r?.[idx] ?? '').trim())) {
      validIndices.push(idx);
    }
  });

  const cleanHeaders = validIndices.map((idx) => headers[idx]);
  const rows = [];

  for (let r = headerIdx + 1; r < matrixRows.length; r++) {
    const rawRow = Array.isArray(matrixRows[r]) ? matrixRows[r] : [];
    const rowObj = {};
    let hasValue = false;

    validIndices.forEach((colIdx, pos) => {
      const val = rawRow[colIdx] !== undefined && rawRow[colIdx] !== null ? String(rawRow[colIdx]).trim() : '';
      if (val) hasValue = true;
      rowObj[cleanHeaders[pos]] = val;
    });

    if (hasValue) {
      rows.push({
        row_id: `${sourceName}#${r + 1}`,
        source: sourceName,
        row_data: rowObj,
      });
    }
  }

  return { headers: cleanHeaders, rows };
}

async function parsePdfToStructuredRows(arrayBuffer, fileName) {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = `https://unpkg.com/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;

  const loadingTask = pdfjs.getDocument({ data: arrayBuffer });
  const pdfDoc = await loadingTask.promise;
  const rows = [];
  const headers = ['SKU', 'Description', 'Raw Line'];

  for (let p = 1; p <= pdfDoc.numPages; p++) {
    const page = await pdfDoc.getPage(p);
    const content = await page.getTextContent();
    const linesMap = new Map();

    for (const item of content.items) {
      const str = String(item.str || '').trim();
      if (!str) continue;
      const y = Math.round((item.transform?.[5] || 0) / 3) * 3;
      if (!linesMap.has(y)) linesMap.set(y, []);
      linesMap.get(y).push({ x: item.transform?.[4] || 0, str });
    }

    const sortedYs = Array.from(linesMap.keys()).sort((a, b) => b - a);
    sortedYs.forEach((y, lineIdx) => {
      const tokens = linesMap.get(y).sort((a, b) => a.x - b.x).map((t) => t.str);
      const fullLine = tokens.join(' ').replace(/\s+/g, ' ').trim();
      if (!fullLine || fullLine.length < 4) return;

      // Primer token alfanumérico candidato a SKU (ej. C7305, 100074-BKR, 1214K-L)
      const firstToken = tokens[0] || '';
      if (!/^[A-Za-z0-9][A-Za-z0-9\-/._]{2,}$/.test(firstToken) || !/\d/.test(firstToken)) return;

      const restText = tokens.slice(1).join(' ').replace(/\$[\d.,]+/g, '').replace(/\s+/g, ' ').trim();
      const sourceName = `${fileName} (Pág ${p})`;

      rows.push({
        row_id: `${sourceName}#${lineIdx + 1}`,
        source: sourceName,
        row_data: {
          SKU: firstToken,
          Description: restText,
          'Raw Line': fullLine,
        },
      });
    });
  }

  return { headers, rows };
}

export default function PriceListMatcherPanel({
  isDarkMode,
  apiURL,
  getAuthHeaders,
  getActiveTenantKey,
  catalogName,
  matrixHeaders = [],
  baseRows,
  editRows,
  mcpActiveSkuFilter,
  onApplySkuFilter,
  onClearSkuFilter,
  onMatchComplete,
  onInjectToMatrix,
  canUndoInject = false,
  onUndoInject,
}) {
  const fileInputRef = useRef(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [uploadedFileName, setUploadedFileName] = useState('');
  const [parsedDataset, setParsedDataset] = useState(null); // { headers, rows }
  const [selectedSkuCol, setSelectedSkuCol] = useState('');
  const [selectedNameCol, setSelectedNameCol] = useState('');

  const [matchResult, setMatchResult] = useState(null);
  const [injectSummary, setInjectSummary] = useState(null);
  const [protectZeroOptions, setProtectZeroOptions] = useState(true);
  const [includeMismatches, setIncludeMismatches] = useState(false);
  const [applyPercentToOptions, setApplyPercentToOptions] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedOptionPrices, setSelectedOptionPrices] = useState({});
  const [expandedRowIds, setExpandedRowIds] = useState({});
  const [showSupportModal, setShowSupportModal] = useState(false);
  const [openSections, setOpenSections] = useState({
    alerts: true,
    options: true,
    modelNameOnly: true,
    exact: false,
    variants: false,
    sheets: false,
  });

  const toggleSection = (key) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Fuente de la verdad: base XML actual (csv_raw / csv_edit_raw) sin modificar nada
  const catalogItems = useMemo(() => {
    const sourceRows = Array.isArray(baseRows) && baseRows.length > 0 ? baseRows : editRows || [];
    const seen = new Set();
    const items = [];
    for (const r of sourceRows) {
      const sku = String(r?.['Model #'] || '').trim();
      if (!sku || seen.has(sku)) continue;
      seen.add(sku);
      items.push({
        sku,
        model_name: String(r?.['Model Name'] || '').trim(),
      });
    }
    return items;
  }, [baseRows, editRows]);

  // Diccionario de columnas dinámicas de Option Prices de la matriz XML
  const optionColumnsPayload = useMemo(() => {
    const sourceRows = Array.isArray(baseRows) && baseRows.length > 0 ? baseRows : editRows || [];
    const optCols = (matrixHeaders || []).filter((h) => !BASE_HEADERS.includes(h) && !isBasePriceColumn(h));
    return optCols.map((colName) => {
      let activeCount = 0;
      let minVal = null;
      let maxVal = null;
      for (const r of sourceRows) {
        const num = parseFloat(String(r?.[colName] ?? '').trim());
        if (Number.isFinite(num) && num > 0) {
          activeCount += 1;
          if (minVal === null || num < minVal) minVal = num;
          if (maxVal === null || num > maxVal) maxVal = num;
        }
      }
      return {
        column_name: colName,
        active_sku_count: activeCount,
        min_price: minVal,
        max_price: maxVal,
      };
    });
  }, [matrixHeaders, baseRows, editRows]);

  const executeBackendMatch = useCallback(
    async (dataset, skuCol, nameCol) => {
      if (!dataset || !Array.isArray(dataset.rows) || dataset.rows.length === 0) {
        setErrorMsg('No se encontraron filas válidas en el archivo.');
        return;
      }
      if (catalogItems.length === 0) {
        setErrorMsg('No hay productos XML cargados en Export Data Client.');
        return;
      }

      setIsProcessing(true);
      setErrorMsg('');

      try {
        const tenantKey = await getActiveTenantKey();
        const clientRows = dataset.rows.map((r) => ({
          row_id: r.row_id,
          source: r.source,
          raw_sku: skuCol ? String(r.row_data?.[skuCol] ?? '').trim() : '',
          raw_name: nameCol ? String(r.row_data?.[nameCol] ?? '').trim() : '',
          row_data: r.row_data,
        }));

        const res = await fetch(`${apiURL}/api/v1/${encodeURIComponent(tenantKey)}/matrix-editor/match-price-list`, {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            company_name: tenantKey,
            catalog_items: catalogItems,
            client_rows: clientRows,
            client_headers: dataset.headers || [],
            option_columns: optionColumnsPayload,
          }),
        });

        if (!res.ok) {
          const errPayload = await res.json().catch(() => ({}));
          throw new Error(errPayload?.detail || `Error ${res.status} al cruzar Price List`);
        }

        const data = await res.json();
        setMatchResult(data);

        // Preseleccionar automáticamente el mejor candidato sin conflicto para cada Option Price detectada
        const initOptions = {};
        for (const opt of data?.matched_options || []) {
          const topWithPrice = (opt.candidates || []).find((c) => c.extracted_price !== null && c.extracted_price !== undefined);
          if (topWithPrice && !opt.has_price_conflict) {
            initOptions[opt.column_name] = {
              enabled: true,
              price: topWithPrice.extracted_price,
              candidateId: topWithPrice.row_id,
            };
          } else if (topWithPrice) {
            initOptions[opt.column_name] = {
              enabled: false,
              price: topWithPrice.extracted_price,
              candidateId: topWithPrice.row_id,
            };
          }
        }
        setSelectedOptionPrices(initOptions);

        onMatchComplete?.(data?.matched_xml_sku_list || []);

        recordClientAction({
          companyName: tenantKey,
          eventType: 'PRICE_LIST_MATCHED',
          title: 'Análisis de Price List en Export Data Client',
          description: `${data?.summary?.matched_client_rows || 0} filas coincidentes (${data?.summary?.matched_unique_xml_skus || 0} XML SKUs) en ${uploadedFileName || 'archivo'}.`,
          metadata: {
            catalogName,
            summary: data?.summary || {},
          },
        });
      } catch (err) {
        setErrorMsg(err?.message || 'Error procesando el cruce contra la base XML.');
      } finally {
        setIsProcessing(false);
      }
    },
    [apiURL, catalogItems, getActiveTenantKey, getAuthHeaders]
  );

  const handleFile = useCallback(
    async (file) => {
      if (!file) return;
      setErrorMsg('');
      setIsProcessing(true);
      setMatchResult(null);
      setUploadedFileName(file.name);

      try {
        const ext = (file.name.split('.').pop() || '').toLowerCase();
        let allHeaders = [];
        let allRows = [];

        if (ext === 'csv' || ext === 'txt') {
          const text = await file.text();
          const parsed = Papa.parse(text, {
            header: false,
            skipEmptyLines: true,
          });
          const structured = matrixToStructuredRows(parsed.data || [], file.name);
          allHeaders = structured.headers;
          allRows = structured.rows;
        } else if (ext === 'xlsx' || ext === 'xls') {
          const buffer = await file.arrayBuffer();
          const workbook = XLSX.read(buffer, { type: 'array' });
          const headerSet = new Set();

          for (const sheetName of workbook.SheetNames) {
            const sheet = workbook.Sheets[sheetName];
            const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false });
            const structured = matrixToStructuredRows(matrix, sheetName);
            structured.headers.forEach((h) => headerSet.add(h));
            allRows.push(...structured.rows);
          }
          allHeaders = Array.from(headerSet);
        } else if (ext === 'pdf') {
          const buffer = await file.arrayBuffer();
          const structured = await parsePdfToStructuredRows(buffer, file.name);
          allHeaders = structured.headers;
          allRows = structured.rows;
        } else {
          throw new Error('Formato no soportado. Sube un archivo Excel (.xlsx, .xls), .csv o .pdf.');
        }

        if (allRows.length === 0) {
          throw new Error('El archivo no contiene filas legibles con productos.');
        }

        const { skuCol, nameCol } = detectBestColumns(allHeaders);
        const dataset = { headers: allHeaders, rows: allRows };
        setParsedDataset(dataset);
        setSelectedSkuCol(skuCol);
        setSelectedNameCol(nameCol);

        await executeBackendMatch(dataset, skuCol, nameCol);
      } catch (err) {
        setErrorMsg(err?.message || 'No se pudo leer el archivo del cliente.');
        setIsProcessing(false);
      }
    },
    [executeBackendMatch]
  );

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) handleFile(file);
  };

  const searchedMatches = useMemo(() => {
    const list = matchResult?.matched_rows || [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return list;

    return list.filter((m) => {
      if (String(m.raw_sku || '').toLowerCase().includes(q)) return true;
      if (String(m.raw_name || '').toLowerCase().includes(q)) return true;
      if ((m.matched_xml_skus || []).some((x) => String(x.sku || '').toLowerCase().includes(q) || String(x.model_name || '').toLowerCase().includes(q))) {
        return true;
      }
      return Object.values(m.row_data || {}).some((v) => String(v || '').toLowerCase().includes(q));
    });
  }, [matchResult, searchQuery]);

  const alertMatches = useMemo(() => searchedMatches.filter((m) => m.name_status === 'mismatch'), [searchedMatches]);
  const modelNameMatches = useMemo(() => searchedMatches.filter((m) => m.match_type === 'model_name_only' && m.name_status !== 'mismatch'), [searchedMatches]);
  const exactMatches = useMemo(() => searchedMatches.filter((m) => m.match_type === 'exact' && m.name_status !== 'mismatch'), [searchedMatches]);
  const variantMatches = useMemo(() => searchedMatches.filter((m) => m.match_type !== 'exact' && m.match_type !== 'model_name_only' && m.name_status !== 'mismatch'), [searchedMatches]);

  const handleExportFilteredExcel = () => {
    if (!matchResult?.matched_rows?.length) return;

    const sanitizeFormulaCell = (val) => {
      if (val === null || val === undefined) return '';
      const s = String(val);
      return /^[=+\-@]/.test(s) ? `'${s}` : s;
    };

    const exportRows = matchResult.matched_rows.map((m) => {
      const xmlSkus = (m.matched_xml_skus || []).map((x) => x.sku).join(', ');
      const xmlNames = (m.matched_xml_skus || []).map((x) => x.model_name).filter(Boolean).slice(0, 3).join(' | ');
      const sanitizedRowData = {};
      Object.entries(m.row_data || {}).forEach(([k, v]) => {
        sanitizedRowData[k] = sanitizeFormulaCell(v);
      });
      return {
        'Origen (Hoja / Pág)': sanitizeFormulaCell(m.source),
        'XML Matched SKUs': sanitizeFormulaCell(xmlSkus),
        'XML Model Names': sanitizeFormulaCell(xmlNames),
        'Tipo de Match': m.match_type,
        'Check Model Name': m.name_status,
        'Comentario Sistema': sanitizeFormulaCell(m.comment),
        ...sanitizedRowData,
      };
    });

    const exportHeaders = Object.keys(exportRows[0] || {});
    const ws = XLSX.utils.json_to_sheet(exportRows, { header: exportHeaders });
    ws['!cols'] = exportHeaders.map((h) => ({ wch: Math.max(String(h || '').length + 5, 16) }));
    ws['!rows'] = [{ hpt: 28 }, ...exportRows.map(() => ({ hpt: 20 }))];
    if (ws['!ref']) {
      ws['!autofilter'] = { ref: ws['!ref'] };
    }

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Catalog Data');

    // Segunda hoja opcional con el diagnóstico de Option Prices detectadas
    const optionExportRows = [];
    for (const opt of matchResult.matched_options || []) {
      for (const cand of opt.candidates || []) {
        optionExportRows.push({
          'XML Option Column': opt.column_name,
          'Active XML SKUs (> $0)': opt.active_sku_count,
          'Client Origin': sanitizeFormulaCell(cand.source),
          'Client SKU': sanitizeFormulaCell(cand.raw_sku),
          'Client Description': sanitizeFormulaCell(cand.raw_name),
          'Extracted Price': cand.extracted_price ?? '',
          'Match Score': cand.score,
          'Match Reason': sanitizeFormulaCell(cand.reason),
        });
      }
    }
    if (optionExportRows.length > 0) {
      const optHeaders = Object.keys(optionExportRows[0]);
      const optWs = XLSX.utils.json_to_sheet(optionExportRows, { header: optHeaders });
      optWs['!cols'] = optHeaders.map((h) => ({ wch: Math.max(String(h || '').length + 5, 16) }));
      optWs['!rows'] = [{ hpt: 28 }, ...optionExportRows.map(() => ({ hpt: 20 }))];
      if (optWs['!ref']) optWs['!autofilter'] = { ref: optWs['!ref'] };
      XLSX.utils.book_append_sheet(wb, optWs, 'Option Prices Match');
    }
    const safeCatalog = String(catalogName || 'Catalogo').replace(/[^a-zA-Z0-9_-]/g, '_');
    const fileName = `Extracto_PriceList_${safeCatalog}.xlsx`;

    const rawBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    let styledBytes;
    try {
      styledBytes = applyExcelVisualStyling(rawBuffer, exportHeaders);
    } catch (_) {
      styledBytes = rawBuffer;
    }

    const blob = new Blob([styledBytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;charset=UTF-8',
    });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', fileName);
    document.body.appendChild(link);
    link.click();
    setTimeout(() => {
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
    }, 150);

    recordClientAction({
      companyName: getActiveTenantKeySync(),
      eventType: 'PRICE_LIST_EXTRACT_EXPORTED',
      title: 'Exportación de Extracto Price List (.xlsx)',
      description: `Descargado ${fileName} con ${exportRows.length} filas compatibles.`,
      metadata: { catalogName, rowsCount: exportRows.length },
    });
  };

  const handleReset = () => {
    setUploadedFileName('');
    setParsedDataset(null);
    setMatchResult(null);
    setInjectSummary(null);
    setSelectedOptionPrices({});
    setSearchQuery('');
    setErrorMsg('');
    setExpandedRowIds({});
    if (fileInputRef.current) fileInputRef.current.value = '';
    onClearSkuFilter?.();
    onMatchComplete?.([]);
  };

  const toggleRowExpand = (rowId) => {
    setExpandedRowIds((prev) => ({ ...prev, [rowId]: !prev[rowId] }));
  };

  const summary = matchResult?.summary;
  const matchedXmlSkuList = matchResult?.matched_xml_sku_list || [];
  const sheetEntries = Object.entries(matchResult?.sheet_stats || {});

  return (
    <div className="flex flex-col h-full min-h-0 overflow-hidden select-text">
      {/* Cabecera de la herramienta */}
      <div
        className={`px-3.5 py-2.5 border-b flex items-center justify-between gap-2 shrink-0 ${
          isDarkMode ? 'border-white/10 bg-zinc-950/60' : 'border-slate-200 bg-slate-50/80'
        }`}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Layers className={`w-3.5 h-3.5 shrink-0 ${isDarkMode ? 'text-zinc-200' : 'text-slate-800'}`} />
            <span className={`text-[11px] font-bold tracking-wide truncate ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
              Price List SKU Matcher
            </span>
          </div>
          <p className={`text-[9.5px] font-mono truncate mt-0.5 ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
            Base XML: {catalogItems.length.toLocaleString()} SKUs (solo lectura)
          </p>
        </div>

        {uploadedFileName && (
          <button
            type="button"
            onClick={handleReset}
            className={`px-2 py-1 text-[10px] font-medium rounded border flex items-center gap-1 transition-colors cursor-pointer ${
              isDarkMode
                ? 'border-white/15 text-zinc-300 hover:bg-white/10'
                : 'border-slate-300 text-slate-700 hover:bg-slate-200/70'
            }`}
            title="Cargar otro archivo"
          >
            <X className="w-3 h-3" />
            Limpiar
          </button>
        )}
      </div>

      {/* Contenido principal */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-3 space-y-3 custom-scrollbar">
        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,.xls,.csv,.pdf"
          className="hidden"
          onChange={(e) => handleFile(e.target.files?.[0])}
        />

        {/* Contenedor principal inicial (Extractor protagonista) + recuadro compacto de soporte/QR abajo */}
        {!matchResult && !isProcessing && (
          <div className="min-h-full flex flex-col justify-between gap-3">
          <div
            className={`p-5 rounded-xl border space-y-4 shadow-sm ${
              isDarkMode
                ? 'bg-[#09090b]/85 border-white/15 text-zinc-300 shadow-[0_6px_28px_rgba(0,0,0,0.45)]'
                : 'bg-white border-slate-200 text-slate-700 shadow-sm'
            }`}
          >
            {/* Cabecera informativa del módulo con logo SVG oficial de Servex */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-dashed border-white/10">
                <ServexLogo className={`h-4 w-auto ${isDarkMode ? 'text-white' : 'text-[#18181b]'}`} />
                <span className={`px-2 py-0.5 rounded text-[8.5px] font-mono font-semibold uppercase border ${isDarkMode ? 'bg-white/10 border-white/20 text-white' : 'bg-slate-100 border-slate-300 text-slate-800'}`}>
                  MCP Engine
                </span>
              </div>
              <div className={`text-[13.5px] font-bold tracking-wide ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                Price List Extractor &amp; Injector
              </div>
              <p className={`text-[11px] leading-relaxed ${isDarkMode ? 'text-zinc-300' : 'text-slate-600'}`}>
                Automatically analyzes the client&apos;s price list against the loaded XML matrix, isolating only the compatible products for this catalog.
              </p>
            </div>

            {/* Qué hace el motor paso a paso */}
            <ul className={`space-y-2 pl-4 list-disc text-[10.5px] leading-relaxed ${isDarkMode ? 'text-zinc-300' : 'text-slate-700'}`}>
              <li>
                <strong className={isDarkMode ? 'text-white' : 'text-slate-900'}>Smart matching:</strong> detects exact SKUs, root variants (e.g. <code className="font-mono text-[10px]">C7305</code> → <code className="font-mono text-[10px]">C730530-CA</code>), and SKU-less files by <code className="font-mono text-[10px]">Model Name</code> + <code className="font-mono text-[10px]">%</code>.
              </li>
              <li>
                <strong className={isDarkMode ? 'text-white' : 'text-slate-900'}>Validation &amp; options:</strong> verifies <code className="font-mono text-[10px]">Model Name</code> consistency, detects <code className="font-mono text-[10px]">Option Prices</code> surcharges, and filters out mixed catalogs.
              </li>
              <li>
                <strong className={isDarkMode ? 'text-white' : 'text-slate-900'}>Full control:</strong> review matches, export a clean extract, or inject live with <code className="font-mono text-[10px]">$0</code> protection and undo support.
              </li>
            </ul>

            {/* Zona interactiva Drag & Drop */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`p-6 rounded-xl border-2 border-dashed transition-all cursor-pointer text-center space-y-2.5 ${
                isDragging
                  ? isDarkMode
                    ? 'border-white/50 bg-white/10'
                    : 'border-slate-900 bg-slate-100'
                  : isDarkMode
                  ? 'border-white/20 bg-black/35 hover:border-white/40 hover:bg-white/[0.04]'
                  : 'border-slate-300 bg-slate-50/90 hover:border-slate-500 hover:bg-slate-100/80'
              }`}
            >
              <div className="flex justify-center">
                <div
                  className={`w-11 h-11 rounded-full flex items-center justify-center border ${
                    isDarkMode ? 'bg-white/10 border-white/15 text-white' : 'bg-white border-slate-200 text-slate-800 shadow-xs'
                  }`}
                >
                  <Upload className="w-5 h-5" />
                </div>
              </div>
              <div className="space-y-1">
                <p className={`text-[12px] font-semibold ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                  Drag &amp; drop here or click to select file
                </p>
                <p className={`text-[10px] font-mono ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                  .XLSX · .XLS · .CSV · .PDF
                </p>
              </div>
            </div>
          </div>

          {/* Recuadro compacto inferior: QR + Soporte + Uso exclusivo */}
          <div
            className={`mt-auto p-3 rounded-xl border space-y-2 ${
              isDarkMode
                ? 'bg-[#09090b]/70 border-white/10 text-zinc-400'
                : 'bg-slate-50/90 border-slate-200 text-slate-600'
            }`}
          >
            <div className="flex items-center gap-3">
              <div
                className={`p-1 rounded-lg border bg-white shrink-0 ${
                  isDarkMode ? 'border-white/15' : 'border-slate-200'
                }`}
              >
                <img
                  src="/servex_qr.jpg"
                  alt="Servex Copilot Support QR"
                  className="w-14 h-14 object-contain rounded"
                />
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <p className={`text-[10px] italic leading-snug ${isDarkMode ? 'text-zinc-200' : 'text-slate-800'}`}>
                  &ldquo;Precision at the source is freedom in the outcome.&rdquo;
                </p>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[9px]">Questions about any format?</span>
                  <button
                    type="button"
                    onClick={() => setShowSupportModal(true)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[9.5px] font-semibold border transition-colors cursor-pointer ${
                      isDarkMode
                        ? 'bg-white text-zinc-950 border-white hover:bg-zinc-200'
                        : 'bg-[#18181b] text-white border-[#18181b] hover:bg-[#27272a]'
                    }`}
                  >
                    <Mail className="w-3 h-3" />
                    Access Support
                  </button>
                </div>
              </div>
            </div>

            <div className={`pt-2 border-t text-[8.5px] leading-relaxed font-mono text-center ${isDarkMode ? 'border-white/10 text-zinc-500' : 'border-slate-200 text-slate-500'}`}>
              <strong className={isDarkMode ? 'text-zinc-300' : 'text-slate-700'}>EXCLUSIVE TO SERVEX COPILOT</strong> · Private operational tool; session-isolated processing.
            </div>
          </div>
          </div>
        )}

        {/* Estado de carga */}
        {isProcessing && (
          <div
            className={`p-5 rounded-xl border text-center space-y-2 ${
              isDarkMode ? 'bg-white/[0.03] border-white/10 text-zinc-200' : 'bg-white border-slate-200 text-slate-800'
            }`}
          >
            <RefreshCw className="w-5 h-5 animate-spin mx-auto text-zinc-400" />
            <p className="text-[11px] font-semibold">Analizando {uploadedFileName}...</p>
            <p className={`text-[10px] ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
              Cruzando SKUs y validando Model Name contra {catalogItems.length.toLocaleString()} productos del XML.
            </p>
          </div>
        )}

        {/* Error */}
        {errorMsg && (
          <div
            className={`p-3 rounded-xl border text-[10.5px] flex items-start gap-2 ${
              isDarkMode ? 'bg-white/[0.04] border-white/20 text-zinc-200' : 'bg-slate-100 border-slate-300 text-slate-900'
            }`}
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Archivo cargado + Inyectar a la matriz */}
        {parsedDataset && !isProcessing && (
          <div
            className={`p-2.5 rounded-xl border space-y-2 ${
              isDarkMode ? 'bg-white/[0.02] border-white/10' : 'bg-white border-slate-200'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                {uploadedFileName.toLowerCase().endsWith('.pdf') ? (
                  <FileText className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
                ) : (
                  <FileSpreadsheet className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
                )}
                <span className={`text-[10.5px] font-semibold truncate ${isDarkMode ? 'text-zinc-200' : 'text-slate-800'}`}>
                  {uploadedFileName}
                </span>
              </div>
              <span className={`text-[9.5px] font-mono shrink-0 ${isDarkMode ? 'text-zinc-500' : 'text-slate-500'}`}>
                {parsedDataset.rows.length.toLocaleString()} filas
              </span>
            </div>

            {matchResult?.schema_plan && (
              <div className={`px-2 py-1 rounded border text-[9px] font-mono leading-snug ${isDarkMode ? 'bg-black/30 border-white/10 text-zinc-300' : 'bg-slate-50 border-slate-200 text-slate-700'}`}>
                <span className="font-bold uppercase">
                  {matchResult.schema_plan.document_mode === 'percentage_adjustment'
                    ? 'Modo: Ajuste Porcentual (%)'
                    : matchResult.schema_plan.document_mode === 'mixed'
                    ? 'Modo: Mixto ($ + %)'
                    : 'Modo: Precios Fijos ($)'}
                </span>
                {matchResult.schema_plan.confidence_notes ? ` — ${matchResult.schema_plan.confidence_notes}` : ''}
              </div>
            )}

            {(matchResult?.matched_rows?.length > 0 || (summary?.matched_options_count || 0) > 0) && onInjectToMatrix && (() => {
              const enabledOptionsCount = Object.values(selectedOptionPrices).filter((c) => c?.enabled && c.price !== null && c.price !== undefined).length;
              const conflictOptionsCount = (matchResult?.matched_options || []).filter((o) => o.has_price_conflict && !(selectedOptionPrices[o.column_name]?.enabled)).length;
              return (
              <div className="space-y-1.5">
                <div className={`flex flex-col gap-1 text-[9.5px] ${isDarkMode ? 'text-zinc-400' : 'text-slate-600'}`}>
                  <label className="flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={protectZeroOptions}
                      onChange={(e) => setProtectZeroOptions(e.target.checked)}
                      className="accent-zinc-500 cursor-pointer"
                    />
                    <span>Proteger opciones $0 (estándar CET)</span>
                  </label>
                  {(matchResult.summary?.name_mismatch_count || 0) > 0 && (
                    <label className="flex items-center gap-1.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={includeMismatches}
                        onChange={(e) => setIncludeMismatches(e.target.checked)}
                        className="accent-zinc-500 cursor-pointer"
                      />
                      <span>Incluir alertas Model Name ({matchResult.summary.name_mismatch_count})</span>
                    </label>
                  )}
                  {(matchResult.summary?.model_name_only_count || 0) > 0 && (
                    <label className="flex items-center gap-1.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={applyPercentToOptions}
                        onChange={(e) => setApplyPercentToOptions(e.target.checked)}
                        className="accent-zinc-500 cursor-pointer"
                      />
                      <span>Aplicar % también a Option Prices (&gt; $0)</span>
                    </label>
                  )}
                </div>

                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const selectedOptionUpdates = {};
                      Object.entries(selectedOptionPrices).forEach(([colName, cfg]) => {
                        if (cfg?.enabled && cfg.price !== null && cfg.price !== undefined) {
                          selectedOptionUpdates[colName] = String(
                            Number.isInteger(cfg.price) ? cfg.price : Number(Number(cfg.price).toFixed(2))
                          );
                        }
                      });
                      const res = onInjectToMatrix(matchResult.matched_rows || [], parsedDataset.headers || [], {
                        protectZeroOptions,
                        includeMismatches,
                        applyPercentToOptions,
                        selectedOptionUpdates,
                        schemaPlan: matchResult.schema_plan || null,
                      });
                      if (res) setInjectSummary(res);
                    }}
                    className={`flex-1 py-1.5 px-2.5 text-[10.5px] font-bold rounded-lg transition-colors cursor-pointer ${
                      isDarkMode
                        ? 'bg-white text-zinc-950 hover:bg-zinc-200'
                        : 'bg-[#18181b] text-white hover:bg-[#27272a]'
                    }`}
                  >
                    Inyectar a la matriz ({matchResult.summary?.matched_unique_xml_skus || 0} SKUs{enabledOptionsCount > 0 ? ` + ${enabledOptionsCount} opc.` : ''})
                  </button>

                  {canUndoInject && onUndoInject && (
                    <button
                      type="button"
                      onClick={() => {
                        if (onUndoInject()) setInjectSummary(null);
                      }}
                      className={`px-2 py-1.5 text-[10px] font-semibold rounded-lg border flex items-center gap-1 transition-colors cursor-pointer ${
                        isDarkMode
                          ? 'border-white/20 text-zinc-200 hover:bg-white/10'
                          : 'border-slate-300 text-slate-800 hover:bg-slate-100'
                      }`}
                      title="Revertir la última inyección de precios"
                    >
                      <Undo2 className="w-3 h-3" />
                      Deshacer
                    </button>
                  )}
                </div>
                {conflictOptionsCount > 0 && (
                  <p className={`text-[9.5px] leading-snug ${isDarkMode ? 'text-zinc-400' : 'text-slate-600'}`}>
                    {conflictOptionsCount} opción(es) tienen múltiples precios en el archivo; selecciona el precio deseado en <strong>Option Prices del Catálogo</strong> para incluirlas.
                  </p>
                )}
              </div>
              );
            })()}

            {injectSummary && (
              <div
                className={`p-2 rounded-lg border text-[10px] leading-snug ${
                  isDarkMode ? 'bg-white/[0.04] border-white/20 text-zinc-200' : 'bg-slate-100 border-slate-300 text-slate-800'
                }`}
              >
                Inyección completada: <strong>{injectSummary.updatedRows}</strong> productos actualizados (
                <strong>{injectSummary.updatedListPriceCount}</strong> List Price,{' '}
                <strong>{injectSummary.updatedOptionPriceCount}</strong> Option Prices
                {injectSummary.protectedZeroCells > 0 ? `, ${injectSummary.protectedZeroCells} celdas $0 protegidas` : ''}
                {injectSummary.skippedMismatches > 0 ? `, ${injectSummary.skippedMismatches} alertas omitidas` : ''}). Lo que no aparece quedó intacto.
              </div>
            )}
          </div>
        )}

        {/* Resultados del cruce organizados por contenedores independientes */}
        {matchResult && summary && !isProcessing && (() => {
          const isSearching = searchQuery.trim().length > 0;
          const filteredOptions = (matchResult.matched_options || []).filter((opt) => {
            const q = searchQuery.trim().toLowerCase();
            if (!q) return true;
            if (String(opt.column_name || "").toLowerCase().includes(q)) return true;
            return (opt.candidates || []).some(
              (c) => String(c.raw_sku || "").toLowerCase().includes(q) || String(c.raw_name || "").toLowerCase().includes(q)
            );
          });

          const renderMatchCard = (m) => {
            const isMismatch = m.name_status === "mismatch";
            const isExpanded = !!expandedRowIds[m.row_id];
            const xmlSkus = (m.matched_xml_skus || []).map((x) => x.sku);
            const extraCols = Object.entries(m.row_data || {}).filter(([col, val]) => {
              const strVal = String(val ?? "").trim();
              if (!strVal) return false;
              if (col === selectedSkuCol || col === selectedNameCol) return false;
              return true;
            });

            return (
              <div
                key={m.row_id}
                className={`p-2.5 rounded-lg border text-[10.5px] space-y-1.5 ${
                  isMismatch
                    ? isDarkMode
                      ? "bg-white/[0.04] border-white/25"
                      : "bg-slate-100/80 border-slate-400"
                    : isDarkMode
                    ? "bg-black/25 border-white/10"
                    : "bg-slate-50/70 border-slate-200"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className={`font-mono font-bold text-[11px] ${isDarkMode ? "text-white" : "text-slate-900"}`}>
                        {m.raw_sku || m.raw_name}
                      </span>
                      {m.extracted_percent !== null && m.extracted_percent !== undefined && (
                        <span className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold border ${isDarkMode ? "border-white/25 bg-white/10 text-white" : "border-slate-400 bg-white text-slate-900"}`}>
                          {m.extracted_percent > 0 ? `+${m.extracted_percent}%` : `${m.extracted_percent}%`}
                        </span>
                      )}
                      {isMismatch ? (
                        <ShieldAlert className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                      )}
                    </div>
                    {m.raw_name && (
                      <p className={`text-[10px] truncate mt-0.5 ${isDarkMode ? "text-zinc-300" : "text-slate-700"}`} title={m.raw_name}>
                        {m.raw_name}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => toggleRowExpand(m.row_id)}
                    className={`px-1.5 py-0.5 rounded text-[9px] font-mono border shrink-0 cursor-pointer ${
                      isDarkMode ? "border-white/15 text-zinc-300 hover:bg-white/10" : "border-slate-300 text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    {isExpanded ? "Ocultar" : "Ver fila"}
                  </button>
                </div>

                {extraCols.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {extraCols.slice(0, 6).map(([col, val]) => (
                      <span
                        key={col}
                        className={`px-1.5 py-0.5 rounded text-[9px] font-mono border ${
                          isDarkMode
                            ? "bg-white/[0.04] border-white/15 text-zinc-200"
                            : "bg-white border-slate-300 text-slate-800"
                        }`}
                        title={`${col}: ${val}`}
                      >
                        <span className="opacity-70">{col}:</span> <strong>{String(val)}</strong>
                      </span>
                    ))}
                  </div>
                )}

                <p className={`text-[9.5px] leading-snug ${isMismatch ? (isDarkMode ? "text-zinc-200" : "text-slate-900") : isDarkMode ? "text-zinc-400" : "text-slate-600"}`}>
                  {m.comment}
                </p>

                <div className="flex flex-wrap gap-1 pt-0.5">
                  {xmlSkus.slice(0, 6).map((xSku) => (
                    <button
                      key={xSku}
                      type="button"
                      onClick={() => onApplySkuFilter?.([xSku], `SKU ${xSku}`)}
                      className={`px-1.5 py-0.5 rounded text-[9px] font-mono border cursor-pointer transition-colors ${
                        isDarkMode
                          ? "bg-zinc-900 border-white/10 text-zinc-200 hover:border-white/30"
                          : "bg-white border-slate-200 text-slate-800 hover:bg-slate-200"
                      }`}
                      title="Clic para aislar este SKU en la tabla"
                    >
                      {xSku}
                    </button>
                  ))}
                  {xmlSkus.length > 6 && (
                    <span className={`text-[9px] font-mono self-center ${isDarkMode ? "text-zinc-500" : "text-slate-500"}`}>
                      +{xmlSkus.length - 6} más
                    </span>
                  )}
                </div>

                {isExpanded && m.row_data && (
                  <div className={`mt-1.5 p-2 rounded-lg border text-[9.5px] font-mono space-y-1 ${isDarkMode ? "bg-black/40 border-white/10 text-zinc-300" : "bg-white border-slate-200 text-slate-700"}`}>
                    <div className={`text-[8.5px] uppercase font-bold ${isDarkMode ? "text-zinc-500" : "text-slate-400"}`}>
                      Datos completos en archivo ({m.source})
                    </div>
                    {Object.entries(m.row_data).map(([col, val]) => (
                      <div key={col} className="flex justify-between gap-2 border-b border-dashed border-white/5 pb-0.5 last:border-b-0">
                        <span className={isDarkMode ? "text-zinc-400" : "text-slate-500"}>{col}:</span>
                        <span className="text-right break-all">{String(val || "—")}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          };

          return (
            <>
              {/* Resumen compacto + Acciones rápidas */}
              <div className={`p-2.5 rounded-xl border space-y-2 ${isDarkMode ? "bg-white/[0.02] border-white/10" : "bg-white border-slate-200"}`}>
                <div className="flex items-center justify-between text-[10px]">
                  <span className={isDarkMode ? "text-zinc-300" : "text-slate-700"}>
                    <strong className={isDarkMode ? "text-white" : "text-slate-900"}>{summary.matched_client_rows.toLocaleString()}</strong> filas compat. →{" "}
                    <strong className={isDarkMode ? "text-white" : "text-slate-900"}>{summary.matched_unique_xml_skus.toLocaleString()}</strong> XML SKUs
                  </span>
                  <span className={`font-mono text-[9.5px] ${isDarkMode ? "text-zinc-500" : "text-slate-500"}`}>
                    {summary.discarded_count.toLocaleString()} otros cat.
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {matchedXmlSkuList.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        onApplySkuFilter?.(
                          matchedXmlSkuList,
                          `Price List: ${uploadedFileName} (${matchedXmlSkuList.length} SKUs)`
                        )
                      }
                      className={`flex-1 min-w-[120px] py-1.5 px-2.5 rounded-lg text-[10px] font-semibold border flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                        isDarkMode
                          ? "border-white/20 bg-white/5 text-white hover:bg-white/10"
                          : "border-slate-300 bg-slate-50 text-slate-900 hover:bg-slate-100"
                      }`}
                    >
                      <Filter className="w-3 h-3" />
                      Filtrar tabla ({matchedXmlSkuList.length})
                    </button>
                  )}

                  {mcpActiveSkuFilter && (
                    <button
                      type="button"
                      onClick={() => onClearSkuFilter?.()}
                      className={`py-1.5 px-2 rounded-lg text-[10px] font-medium border flex items-center gap-1 cursor-pointer ${
                        isDarkMode ? "border-white/15 text-zinc-300 hover:bg-white/10" : "border-slate-300 text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}

                  {matchResult.matched_rows?.length > 0 && (
                    <button
                      type="button"
                      onClick={handleExportFilteredExcel}
                      className={`flex-1 min-w-[120px] py-1.5 px-2.5 rounded-lg text-[10px] font-semibold border flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                        isDarkMode
                          ? "border-white/20 bg-white/5 text-white hover:bg-white/10"
                          : "border-slate-300 bg-slate-50 text-slate-900 hover:bg-slate-100"
                      }`}
                    >
                      <Download className="w-3 h-3" />
                      Exportar (.xlsx)
                    </button>
                  )}
                </div>
              </div>

              {/* Buscador global sobre todas las secciones */}
              <div className="relative">
                <Search className={`w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none ${isDarkMode ? "text-zinc-500" : "text-slate-400"}`} />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar SKU, Model Name, opción o precio..."
                  className={`w-full pl-8 pr-7 py-1.5 text-[10.5px] rounded-lg border outline-none transition-colors ${
                    isDarkMode
                      ? "bg-zinc-950/60 border-white/10 text-zinc-100 placeholder:text-zinc-500 focus:border-white/30"
                      : "bg-white border-slate-200 text-slate-900 placeholder:text-slate-400 focus:border-slate-400"
                  }`}
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className={`absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer ${isDarkMode ? "text-zinc-400 hover:text-white" : "text-slate-400 hover:text-slate-700"}`}
                    title="Limpiar búsqueda"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              {/* SECCIÓN 1: Alertas de Model Name */}
              <div className={`rounded-xl border overflow-hidden ${isDarkMode ? "border-white/15 bg-white/[0.02]" : "border-slate-200 bg-white"}`}>
                <button
                  type="button"
                  onClick={() => toggleSection("alerts")}
                  className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className={`text-[10.5px] font-bold flex items-center gap-1.5 ${isDarkMode ? "text-white" : "text-slate-900"}`}>
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
                      <span>Alertas de Model Name</span>
                      <span className={`px-1.5 py-0.5 rounded text-[9px] font-mono border ${isDarkMode ? "border-white/15 bg-white/5 text-zinc-200" : "border-slate-300 bg-slate-100 text-slate-800"}`}>
                        {alertMatches.length}
                      </span>
                    </div>
                    <p className={`text-[9px] mt-0.5 ${isDarkMode ? "text-zinc-400" : "text-slate-500"}`}>
                      {alertMatches.length === 0 ? "Todo validado — sin discrepancias" : "SKU coincide pero la descripción difiere del XML"}
                    </p>
                  </div>
                  {alertMatches.length > 0 && ((openSections.alerts || isSearching) ? <ChevronDown className="w-3.5 h-3.5 shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 shrink-0" />)}
                </button>
                {alertMatches.length > 0 && (openSections.alerts || isSearching) && (
                  <div className={`px-2.5 pb-2.5 pt-1.5 space-y-2 border-t ${isDarkMode ? "border-white/10" : "border-slate-200"}`}>
                    {alertMatches.slice(0, 80).map(renderMatchCard)}
                  </div>
                )}
              </div>

              {/* SECCIÓN 2: Option Prices Detectadas (solo mostrar si hay opciones coincidentes en el archivo) */}
              {(summary.matched_options_count || 0) > 0 && (
                <div className={`rounded-xl border overflow-hidden ${isDarkMode ? "border-white/15 bg-white/[0.02]" : "border-slate-200 bg-white"}`}>
                  <button
                    type="button"
                    onClick={() => toggleSection("options")}
                    className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className={`text-[10.5px] font-bold flex items-center gap-1.5 ${isDarkMode ? "text-white" : "text-slate-900"}`}>
                        <span>Option Prices del Catálogo</span>
                        <span className={`px-1.5 py-0.5 rounded text-[9px] font-mono border ${isDarkMode ? "border-white/15 bg-white/5 text-zinc-200" : "border-slate-300 bg-slate-100 text-slate-800"}`}>
                          {summary.matched_options_count}/{matchResult.matched_options.length}
                        </span>
                      </div>
                      <p className={`text-[9px] mt-0.5 ${isDarkMode ? "text-zinc-400" : "text-slate-500"}`}>
                        Recargos de opciones detectados para aplicar a SKUs activos (&gt; $0)
                      </p>
                    </div>
                    {(openSections.options || isSearching) ? <ChevronDown className="w-3.5 h-3.5 shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 shrink-0" />}
                  </button>
                  {(openSections.options || isSearching) && (
                    <div className={`px-2.5 pb-2.5 pt-1.5 space-y-2 border-t ${isDarkMode ? "border-white/10" : "border-slate-200"}`}>
                      {filteredOptions.filter((opt) => (opt.candidates || []).length > 0).map((opt) => {
                        const sel = selectedOptionPrices[opt.column_name];
                        const hasCands = (opt.candidates || []).length > 0;
                        return (
                          <div
                            key={opt.column_name}
                            className={`p-2 rounded-lg border text-[10px] space-y-1.5 ${
                              isDarkMode ? "bg-black/25 border-white/10" : "bg-slate-50/70 border-slate-200"
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className={`font-mono font-bold text-[10.5px] ${isDarkMode ? "text-white" : "text-slate-900"}`}>
                                    {opt.column_name}
                                  </span>
                                  <span className={`px-1.5 py-0.5 rounded text-[8.5px] font-mono border ${isDarkMode ? "bg-white/5 border-white/15 text-zinc-300" : "bg-white border-slate-300 text-slate-700"}`}>
                                    {opt.active_sku_count} SKUs
                                  </span>
                                </div>
                                {opt.min_price !== null && opt.max_price !== null && (
                                  <p className={`text-[9px] font-mono mt-0.5 ${isDarkMode ? "text-zinc-400" : "text-slate-500"}`}>
                                    XML actual: ${opt.min_price} {opt.max_price !== opt.min_price ? `- $${opt.max_price}` : ""}
                                  </p>
                                )}
                              </div>
                              {hasCands && sel && (
                                <label className="flex items-center gap-1 text-[9.5px] cursor-pointer select-none shrink-0">
                                  <input
                                    type="checkbox"
                                    checked={!!sel.enabled}
                                    onChange={(e) =>
                                      setSelectedOptionPrices((prev) => ({
                                        ...prev,
                                        [opt.column_name]: { ...prev[opt.column_name], enabled: e.target.checked },
                                      }))
                                    }
                                    className="accent-zinc-500 cursor-pointer"
                                  />
                                  <span className={isDarkMode ? "text-zinc-300" : "text-slate-700"}>Inyectar</span>
                                </label>
                              )}
                            </div>

                            {opt.has_price_conflict && (
                              <p className={`text-[9px] font-medium ${isDarkMode ? 'text-zinc-300' : 'text-slate-700'}`}>
                                Múltiples precios encontrados; haz clic en uno para activar su inyección:
                              </p>
                            )}

                            {!hasCands ? (
                              <p className={`text-[9px] ${isDarkMode ? "text-zinc-500" : "text-slate-400"}`}>
                                Sin coincidencias en este archivo.
                              </p>
                            ) : (
                              <div className="space-y-1">
                                {opt.candidates.slice(0, 4).map((cand) => {
                                  const isChosen = sel?.candidateId === cand.row_id;
                                  return (
                                    <div
                                      key={`${opt.column_name}-${cand.row_id}`}
                                      onClick={() => {
                                        if (cand.extracted_price === null || cand.extracted_price === undefined) return;
                                        setSelectedOptionPrices((prev) => ({
                                          ...prev,
                                          [opt.column_name]: {
                                            enabled: true,
                                            price: cand.extracted_price,
                                            candidateId: cand.row_id,
                                          },
                                        }));
                                      }}
                                      className={`p-1.5 rounded border text-[9.5px] flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                                        isChosen
                                          ? isDarkMode
                                            ? "bg-white/10 border-white/30 text-white"
                                            : "bg-white border-slate-400 text-slate-900"
                                          : isDarkMode
                                          ? "bg-black/20 border-white/10 text-zinc-300 hover:border-white/20"
                                          : "bg-white/60 border-slate-200 text-slate-700 hover:border-slate-300"
                                      }`}
                                    >
                                      <div className="min-w-0">
                                        <div className="font-mono font-semibold truncate">
                                          {cand.raw_sku || "—"} · {cand.raw_name || cand.reason}
                                        </div>
                                        <div className={`text-[8.5px] truncate ${isDarkMode ? "text-zinc-400" : "text-slate-500"}`}>
                                          {cand.source} · {cand.reason}
                                        </div>
                                      </div>
                                      <span className={`font-mono font-bold shrink-0 px-1.5 py-0.5 rounded border ${isDarkMode ? "border-white/15 bg-white/5 text-white" : "border-slate-300 bg-slate-50 text-slate-900"}`}>
                                        {cand.extracted_price !== null && cand.extracted_price !== undefined ? `$${cand.extracted_price}` : "—"}
                                      </span>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* SECCIÓN 2B: Actualización por Model Name (%) */}
              {modelNameMatches.length > 0 && (
                <div className={`rounded-xl border overflow-hidden ${isDarkMode ? "border-white/15 bg-white/[0.02]" : "border-slate-200 bg-white"}`}>
                  <button
                    type="button"
                    onClick={() => toggleSection("modelNameOnly")}
                    className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className={`text-[10.5px] font-bold flex items-center gap-1.5 ${isDarkMode ? "text-white" : "text-slate-900"}`}>
                        <span>Por Model Name (%)</span>
                        <span className={`px-1.5 py-0.5 rounded text-[9px] font-mono border ${isDarkMode ? "border-white/15 bg-white/5 text-zinc-200" : "border-slate-300 bg-slate-100 text-slate-800"}`}>
                          {modelNameMatches.length}
                        </span>
                      </div>
                      <p className={`text-[9px] mt-0.5 ${isDarkMode ? "text-zinc-400" : "text-slate-500"}`}>
                        Filas sin SKU emparejadas por Model Name y ajuste porcentual
                      </p>
                    </div>
                    {(openSections.modelNameOnly || isSearching) ? <ChevronDown className="w-3.5 h-3.5 shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 shrink-0" />}
                  </button>
                  {(openSections.modelNameOnly || isSearching) && (
                    <div className={`px-2.5 pb-2.5 pt-1.5 space-y-2 border-t ${isDarkMode ? "border-white/10" : "border-slate-200"}`}>
                      {modelNameMatches.slice(0, 80).map(renderMatchCard)}
                    </div>
                  )}
                </div>
              )}

              {/* SECCIÓN 3: Coincidencias Exactas (List Price) */}
              <div className={`rounded-xl border overflow-hidden ${isDarkMode ? "border-white/15 bg-white/[0.02]" : "border-slate-200 bg-white"}`}>
                <button
                  type="button"
                  onClick={() => toggleSection("exact")}
                  className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className={`text-[10.5px] font-bold flex items-center gap-1.5 ${isDarkMode ? "text-white" : "text-slate-900"}`}>
                      <span>Productos Exactos (List Price)</span>
                      <span className={`px-1.5 py-0.5 rounded text-[9px] font-mono border ${isDarkMode ? "border-white/15 bg-white/5 text-zinc-200" : "border-slate-300 bg-slate-100 text-slate-800"}`}>
                        {exactMatches.length}
                      </span>
                    </div>
                    <p className={`text-[9px] mt-0.5 ${isDarkMode ? "text-zinc-400" : "text-slate-500"}`}>
                      SKU idéntico entre el archivo del cliente y el XML
                    </p>
                  </div>
                  {(openSections.exact || isSearching) ? <ChevronDown className="w-3.5 h-3.5 shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 shrink-0" />}
                </button>
                {(openSections.exact || isSearching) && (
                  <div className={`px-2.5 pb-2.5 pt-1.5 space-y-2 border-t ${isDarkMode ? "border-white/10" : "border-slate-200"}`}>
                    {exactMatches.length === 0 ? (
                      <p className={`text-[10px] py-2 text-center ${isDarkMode ? "text-zinc-500" : "text-slate-500"}`}>Sin coincidencias exactas para mostrar.</p>
                    ) : (
                      <>
                        {exactMatches.slice(0, 80).map(renderMatchCard)}
                        {exactMatches.length > 80 && (
                          <p className={`text-center text-[9px] ${isDarkMode ? "text-zinc-500" : "text-slate-500"}`}>
                            Mostrando 80 de {exactMatches.length}. Usa el buscador o exporta el Excel para ver todos.
                          </p>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* SECCIÓN 4: Variantes / SKU Base */}
              <div className={`rounded-xl border overflow-hidden ${isDarkMode ? "border-white/15 bg-white/[0.02]" : "border-slate-200 bg-white"}`}>
                <button
                  type="button"
                  onClick={() => toggleSection("variants")}
                  className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className={`text-[10.5px] font-bold flex items-center gap-1.5 ${isDarkMode ? "text-white" : "text-slate-900"}`}>
                      <span>Variantes / SKU Base</span>
                      <span className={`px-1.5 py-0.5 rounded text-[9px] font-mono border ${isDarkMode ? "border-white/15 bg-white/5 text-zinc-200" : "border-slate-300 bg-slate-100 text-slate-800"}`}>
                        {variantMatches.length}
                      </span>
                    </div>
                    <p className={`text-[9px] mt-0.5 ${isDarkMode ? "text-zinc-400" : "text-slate-500"}`}>
                      Coincidencias por raíz o sufijos (ej. C7305 → C730530-CA)
                    </p>
                  </div>
                  {(openSections.variants || isSearching) ? <ChevronDown className="w-3.5 h-3.5 shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 shrink-0" />}
                </button>
                {(openSections.variants || isSearching) && (
                  <div className={`px-2.5 pb-2.5 pt-1.5 space-y-2 border-t ${isDarkMode ? "border-white/10" : "border-slate-200"}`}>
                    {variantMatches.length === 0 ? (
                      <p className={`text-[10px] py-2 text-center ${isDarkMode ? "text-zinc-500" : "text-slate-500"}`}>Sin variantes para mostrar.</p>
                    ) : (
                      <>
                        {variantMatches.slice(0, 80).map(renderMatchCard)}
                        {variantMatches.length > 80 && (
                          <p className={`text-center text-[9px] ${isDarkMode ? "text-zinc-500" : "text-slate-500"}`}>
                            Mostrando 80 de {variantMatches.length}. Usa el buscador o exporta el Excel para ver todos.
                          </p>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* SECCIÓN 5: Resumen por Hoja / Página */}
              {sheetEntries.length > 1 && (
                <div className={`rounded-xl border overflow-hidden ${isDarkMode ? "border-white/10 bg-white/[0.02]" : "border-slate-200 bg-white"}`}>
                  <button
                    type="button"
                    onClick={() => toggleSection("sheets")}
                    className="w-full px-3 py-2 flex items-center justify-between text-[10px] font-semibold cursor-pointer"
                  >
                    <span className={isDarkMode ? "text-zinc-300" : "text-slate-700"}>
                      Resumen por hoja / página ({sheetEntries.length})
                    </span>
                    {openSections.sheets ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                  </button>
                  {openSections.sheets && (
                    <div className={`px-3 pb-2.5 space-y-1 border-t text-[9.5px] font-mono ${isDarkMode ? "border-white/10 text-zinc-400" : "border-slate-200 text-slate-600"}`}>
                      {sheetEntries.map(([name, st]) => (
                        <div key={name} className="flex items-center justify-between pt-1">
                          <span className="truncate max-w-[160px]" title={name}>{name}</span>
                          <span>
                            <strong>{st.matched}</strong>/{st.total} match
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          );
        })()}
      </div>

      {/* Modal de Soporte Servex Copilot / GLYNNE */}
      {showSupportModal &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[10000] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 select-text"
            onClick={() => setShowSupportModal(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-md rounded-xl border shadow-2xl overflow-hidden font-sans ${
                isDarkMode ? 'bg-[#09090b] border-white/20 text-zinc-100' : 'bg-white border-slate-300 text-slate-900'
              }`}
            >
              <div
                className={`px-4 py-3 border-b flex items-center justify-between gap-2 ${
                  isDarkMode ? 'bg-white/[0.03] border-white/10' : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="flex items-center gap-2">
                  <Mail className="w-4 h-4" />
                  <span className="text-[12px] font-bold tracking-wide">Servex Copilot Support · GLYNNE</span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowSupportModal(false)}
                  className={`p-1 rounded cursor-pointer ${isDarkMode ? 'text-zinc-400 hover:text-white' : 'text-slate-500 hover:text-slate-900'}`}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 space-y-3.5">
                <div className="flex justify-center">
                  <div className={`p-2 rounded-xl border bg-white ${isDarkMode ? 'border-white/15' : 'border-slate-200'}`}>
                    <img
                      src="/servex_qr.jpg"
                      alt="Servex Copilot Support QR"
                      className="w-28 h-28 object-contain rounded"
                    />
                  </div>
                </div>

                <p className={`text-[11px] text-center leading-relaxed ${isDarkMode ? 'text-zinc-300' : 'text-slate-600'}`}>
                  Official technical support, operational assistance, and engineering service channels by <strong>GLYNNE S.A.S.</strong> for <strong>Servex Copilot</strong>:
                </p>

                <div className="space-y-2">
                  <div className={`p-3 rounded-lg border space-y-1.5 ${isDarkMode ? 'bg-white/[0.03] border-white/15' : 'bg-slate-50 border-slate-200'}`}>
                    <div className={`text-[10px] font-bold uppercase tracking-wider ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                      Direct Support Email
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11.5px] font-semibold">gateway@axglynne.com</span>
                      <a
                        href={`mailto:gateway@axglynne.com?subject=${encodeURIComponent(`Servex Copilot Support - ${catalogName || 'Price List Matcher'}`)}`}
                        className={`px-3 py-1.5 rounded-md text-[10.5px] font-bold inline-flex items-center gap-1.5 transition-colors ${
                          isDarkMode
                            ? 'bg-white text-zinc-950 hover:bg-zinc-200'
                            : 'bg-[#18181b] text-white hover:bg-[#27272a]'
                        }`}
                      >
                        <Mail className="w-3.5 h-3.5" />
                        Send Email
                      </a>
                    </div>
                  </div>

                  <div className={`p-3 rounded-lg border space-y-1.5 ${isDarkMode ? 'bg-white/[0.03] border-white/15' : 'bg-slate-50 border-slate-200'}`}>
                    <div className={`text-[10px] font-bold uppercase tracking-wider ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                      GLYNNE Contact &amp; Services Portal
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11.5px] font-semibold truncate">https://axglynne.com/contact</span>
                      <a
                        href="https://axglynne.com/contact"
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`px-3 py-1.5 rounded-md text-[10.5px] font-semibold border inline-flex items-center gap-1.5 transition-colors shrink-0 ${
                          isDarkMode
                            ? 'border-white/25 text-white hover:bg-white/10'
                            : 'border-slate-300 bg-white text-slate-900 hover:bg-slate-100'
                        }`}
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
