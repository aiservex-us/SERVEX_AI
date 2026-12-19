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
  CheckSquare,
  Square,
  Sparkles,
  MessageSquare,
} from 'lucide-react';
import { applyExcelVisualStyling } from './XML_Results_General.jsx';
import { recordClientAction } from '@/app/lib/trackingClient';
import { getActiveTenantKeySync } from '@/app/lib/supabaseClient';
import { BASE_HEADERS, isBasePriceColumn } from '@/app/lib/xmlMatrixParser';
import ServexLogo from '@/app/components/ServexLogo';

async function extractPdfSpatialPages(arrayBuffer) {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = `https://unpkg.com/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;

  const loadingTask = pdfjs.getDocument({ data: arrayBuffer });
  const pdfDoc = await loadingTask.promise;
  const pages = [];

  for (let p = 1; p <= pdfDoc.numPages; p++) {
    const page = await pdfDoc.getPage(p);
    const viewport = page.getViewport({ scale: 1.0 });
    const content = await page.getTextContent();
    const spans = [];

    for (const item of content.items || []) {
      const str = String(item.str || '').trim();
      if (!str) continue;
      const tx = pdfjs.Util?.transform && item.transform ? pdfjs.Util.transform(viewport.transform, item.transform) : item.transform;
      const x = Number(tx?.[4] || 0);
      const yTop = pdfjs.Util?.transform && item.transform
        ? Math.max(0, Number(tx?.[5] || 0))
        : Math.max(0, viewport.height - Number(item.transform?.[5] || 0));
      const w = Number(item.width || 0);
      const h = Number(item.height || Math.abs(item.transform?.[3] || 9));
      spans.push({ x, y: yTop, w, h, str });
    }

    pages.push({
      page_num: p,
      width: viewport.width,
      height: viewport.height,
      spans,
    });
  }

  return pages;
}

function sanitizeFormulaCell(val) {
  if (val === null || val === undefined) return '';
  const s = String(val);
  return /^[=+\-@]/.test(s) ? `'${s}` : s;
}

const PriceListMatcherPanel = React.memo(function PriceListMatcherPanel({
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
  onOpenAlysaChat,
  initialReconcileResult = null,
  initialFileName = '',
  isChatEmbed = false,
  onReconcileComplete,
  onResetReconcile,
}) {
  const fileInputRef = useRef(null);
  const sourceFilesRef = useRef([]);
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [uploadedFileName, setUploadedFileName] = useState(initialFileName || '');
  const [reconcileResult, setReconcileResult] = useState(initialReconcileResult || null);
  const [injectSummary, setInjectSummary] = useState(null);
  const [protectZeroOptions, setProtectZeroOptions] = useState(true);
  const [applyPercentToOptions, setApplyPercentToOptions] = useState(true);
  const [roundingMode, setRoundingMode] = useState('exact'); // 'exact' | 'round' | 'ceil'
  const [mergeWithCurrent, setMergeWithCurrent] = useState(false);
  const [stagedFiles, setStagedFiles] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [approvedPriceSkus, setApprovedPriceSkus] = useState(() => {
    const init = {};
    for (const pu of initialReconcileResult?.reconciliation?.price_updates || []) {
      init[pu.xml_sku] = !pu.extreme_change;
    }
    return init;
  });
  const [approvedOptionKeys, setApprovedOptionKeys] = useState(() => {
    const init = {};
    for (const ou of initialReconcileResult?.reconciliation?.option_updates || []) {
      init[`${ou.xml_sku}::${ou.option_column}`] = (ou.match_confidence || 0) >= 0.65;
    }
    return init;
  });
  const [expandedRowIds, setExpandedRowIds] = useState({});
  const [showSupportModal, setShowSupportModal] = useState(false);
  const [openSections, setOpenSections] = useState({
    priceUpdates: false,
    optionUpdates: false,
    verifiedUnchanged: false,
    missingInClient: false,
    newInClient: false,
    specialPricing: false,
  });

  const toggleSection = (key) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Fuente de la verdad: matriz XML actual (solo lectura)
  const sourceMatrixRows = useMemo(() => {
    return Array.isArray(baseRows) && baseRows.length > 0 ? baseRows : editRows || [];
  }, [baseRows, editRows]);

  const optionColumnsPayload = useMemo(() => {
    const optCols = (matrixHeaders || []).filter((h) => !BASE_HEADERS.includes(h) && !isBasePriceColumn(h));
    return optCols.map((colName) => {
      let activeCount = 0;
      let minVal = null;
      let maxVal = null;
      for (const r of sourceMatrixRows) {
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
  }, [matrixHeaders, sourceMatrixRows]);

  const extraListPriceCols = useMemo(() => {
    return (matrixHeaders || []).filter((h) => isBasePriceColumn(h) && h !== 'List Price');
  }, [matrixHeaders]);

  const catalogRowsPayload = useMemo(() => {
    const optCols = optionColumnsPayload.map((o) => o.column_name);
    const seen = new Set();
    const items = [];
    for (const r of sourceMatrixRows) {
      const sku = String(r?.['Model #'] || '').trim();
      if (!sku || seen.has(sku)) continue;
      seen.add(sku);
      const opts = {};
      for (const oc of optCols) {
        if (r?.[oc] !== undefined && r?.[oc] !== '') {
          opts[oc] = r[oc];
        }
      }
      const extraLp = {};
      for (const ec of extraListPriceCols) {
        if (r?.[ec] !== undefined && r?.[ec] !== '') {
          extraLp[ec] = r[ec];
        }
      }
      items.push({
        sku,
        model_name: String(r?.['Model Name'] || '').trim(),
        category: String(r?.['Classic/ Premium'] || '').trim(),
        collection: String(r?.__collection || '').trim(),
        list_price: r?.['List Price'] ?? '',
        extra_list_prices: extraLp,
        options: opts,
      });
    }
    return items;
  }, [sourceMatrixRows, optionColumnsPayload, extraListPriceCols]);

  const executeCompileAndReconcile = useCallback(
    async ({ fileName, fileType, pdfPages = null, sheetMatrices = null, filesBundle = null }) => {
      if (catalogRowsPayload.length === 0) {
        setErrorMsg('No hay productos XML cargados en Export Data Client.');
        return;
      }

      setIsProcessing(true);
      setErrorMsg('');

      try {
        const tenantKey = await getActiveTenantKey();
        const res = await fetch(`${apiURL}/api/v1/${encodeURIComponent(tenantKey)}/matrix-editor/compile-and-reconcile`, {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            company_name: tenantKey,
            file_name: fileName,
            file_type: fileType,
            pdf_pages: pdfPages,
            sheet_matrices: sheetMatrices,
            files_bundle: filesBundle,
            catalog_rows: catalogRowsPayload,
            option_columns: optionColumnsPayload,
          }),
        });

        if (!res.ok) {
          const errPayload = await res.json().catch(() => ({}));
          throw new Error(errPayload?.detail || `Error ${res.status} al compilar y reconciliar Price List`);
        }

        const data = await res.json();
        let finalData = data;
        if (mergeWithCurrent && reconcileResult?.reconciliation) {
          const prevRec = reconcileResult.reconciliation;
          const nextRec = data?.reconciliation || {};

          const mergedPriceMap = new Map();
          for (const p of prevRec.price_updates || []) mergedPriceMap.set(p.xml_sku, p);
          for (const p of nextRec.price_updates || []) {
            const existing = mergedPriceMap.get(p.xml_sku);
            const isPrevPct = existing?.rule_used?.includes('PERCENT');
            const isNextPct = p?.rule_used?.includes('PERCENT');
            // Priorizar precio fijo exacto sobre estimación porcentual
            if (!existing || isPrevPct || !isNextPct) {
              mergedPriceMap.set(p.xml_sku, p);
            }
          }

          const mergedExtraMap = new Map();
          for (const ep of prevRec.extra_price_updates || []) mergedExtraMap.set(`${ep.xml_sku}::${ep.price_column}`, ep);
          for (const ep of nextRec.extra_price_updates || []) mergedExtraMap.set(`${ep.xml_sku}::${ep.price_column}`, ep);

          const mergedOptMap = new Map();
          for (const o of prevRec.option_updates || []) mergedOptMap.set(`${o.xml_sku}::${o.option_column}`, o);
          for (const o of nextRec.option_updates || []) {
            const key = `${o.xml_sku}::${o.option_column}`;
            const ex = mergedOptMap.get(key);
            if (!ex || ex.is_percent_option || !o.is_percent_option) {
              mergedOptMap.set(key, o);
            }
          }

          const mergedVerifiedMap = new Map();
          for (const v of prevRec.verified_unchanged || []) mergedVerifiedMap.set(v.xml_sku, v);
          for (const v of nextRec.verified_unchanged || []) mergedVerifiedMap.set(v.xml_sku, v);
          for (const sku of mergedPriceMap.keys()) mergedVerifiedMap.delete(sku);

          const coveredSet = new Set([...mergedPriceMap.keys(), ...mergedVerifiedMap.keys()]);
          const mergedMissing = (prevRec.missing_in_client || []).filter((m) => !coveredSet.has(m.xml_sku));
          const mergedDisc = Array.from(new Set([...(prevRec.discontinued_skus || []), ...(nextRec.discontinued_skus || [])]));
          const totalXml = data?.coverage?.total_xml_skus || reconcileResult?.coverage?.total_xml_skus || 0;

          finalData = {
            ...data,
            coverage: {
              ...(data?.coverage || {}),
              total_xml_skus: totalXml,
              covered_xml_skus: coveredSet.size,
              coverage_pct: totalXml > 0 ? Number(((coveredSet.size / totalXml) * 100).toFixed(1)) : 0,
              price_updates_count: mergedPriceMap.size,
              extra_price_updates_count: mergedExtraMap.size,
              option_updates_count: mergedOptMap.size,
              verified_unchanged_count: mergedVerifiedMap.size,
              missing_in_client_count: mergedMissing.length,
              discontinued_count: mergedDisc.length,
            },
            reconciliation: {
              ...(nextRec || {}),
              price_updates: Array.from(mergedPriceMap.values()),
              extra_price_updates: Array.from(mergedExtraMap.values()),
              option_updates: Array.from(mergedOptMap.values()),
              verified_unchanged: Array.from(mergedVerifiedMap.values()),
              missing_in_client: mergedMissing,
              discontinued_skus: mergedDisc,
            },
          };
          setUploadedFileName((prev) => (prev && !prev.includes(fileName) ? `${prev} + ${fileName}` : fileName));
        }

        setReconcileResult(finalData);

        // Pre-aprobar actualizaciones de List Price no extremas y Option Prices con confianza >= 0.65
        const initPrices = {};
        for (const pu of finalData?.reconciliation?.price_updates || []) {
          initPrices[pu.xml_sku] = !pu.extreme_change;
        }
        setApprovedPriceSkus(initPrices);

        const initOpts = {};
        for (const ou of finalData?.reconciliation?.option_updates || []) {
          const key = `${ou.xml_sku}::${ou.option_column}`;
          initOpts[key] = (ou.match_confidence || 0) >= 0.65;
        }
        setApplyPercentToOptions(true);
        setApprovedOptionKeys(initOpts);

        const coveredSkus = [
          ...(finalData?.reconciliation?.price_updates || []).map((x) => x.xml_sku),
          ...(finalData?.reconciliation?.verified_unchanged || []).map((x) => x.xml_sku),
        ];
        onMatchComplete?.(coveredSkus);
        onReconcileComplete?.(finalData, fileName, sourceFilesRef.current);

        recordClientAction({
          companyName: tenantKey,
          eventType: 'PRICE_LIST_MATCHED',
          title: 'Compilación y Reconciliación CET en Export Data Client',
          description: `${data?.coverage?.covered_xml_skus || 0}/${data?.coverage?.total_xml_skus || 0} SKUs cubiertos (${data?.coverage?.price_updates_count || 0} cambios de precio) en ${fileName}.`,
          metadata: {
            catalogName,
            coverage: data?.coverage || {},
          },
        });
      } catch (err) {
        setErrorMsg(err?.message || 'Error procesando el archivo contra la matriz base XML.');
      } finally {
        setIsProcessing(false);
      }
    },
    [apiURL, catalogRowsPayload, optionColumnsPayload, getActiveTenantKey, getAuthHeaders, catalogName, onMatchComplete]
  );

  const parseClientFilePayload = useCallback(async (file) => {
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (ext === 'pdf') {
      const buffer = await file.arrayBuffer();
      const pages = await extractPdfSpatialPages(buffer);
      if (!pages.length || pages.every((p) => !p.spans?.length)) {
        throw new Error('El PDF no contiene texto vectorial legible (puede ser un documento escaneado como imagen).');
      }
      return { file_name: file.name, file_type: 'pdf', pdf_pages: pages, sheet_matrices: null };
    }
    if (ext === 'xlsx' || ext === 'xls') {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const sheetMatrices = workbook.SheetNames.map((sheetName) => ({
        sheet_name: sheetName,
        matrix: XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, defval: '', raw: false }),
      }));
      return { file_name: file.name, file_type: 'excel', pdf_pages: null, sheet_matrices: sheetMatrices };
    }
    if (ext === 'csv' || ext === 'txt') {
      const text = await file.text();
      const parsed = Papa.parse(text, { header: false, skipEmptyLines: true });
      return {
        file_name: file.name,
        file_type: 'csv',
        pdf_pages: null,
        sheet_matrices: [{ sheet_name: file.name, matrix: parsed.data || [] }],
      };
    }
    throw new Error('Formato no soportado. Sube un archivo Excel (.xlsx, .xls), .csv o .pdf.');
  }, []);

  const handleAnalyzeStagedFiles = useCallback(async () => {
    if (!stagedFiles.length) return;
    if (stagedFiles.length === 1) {
      const f = stagedFiles[0];
      setUploadedFileName(f.file_name);
      await executeCompileAndReconcile({
        fileName: f.file_name,
        fileType: f.file_type,
        pdfPages: f.pdf_pages,
        sheetMatrices: f.sheet_matrices,
      });
    } else {
      const combinedName = stagedFiles.map((f) => f.file_name).join(' + ');
      setUploadedFileName(combinedName);
      await executeCompileAndReconcile({
        fileName: combinedName,
        fileType: stagedFiles[0].file_type,
        filesBundle: stagedFiles,
      });
    }
    setStagedFiles([]);
  }, [stagedFiles, executeCompileAndReconcile]);

  const handleFile = useCallback(
    async (file) => {
      if (!file) return;
      setErrorMsg('');
      setInjectSummary(null);

      try {
        const parsed = await parseClientFilePayload(file);
        sourceFilesRef.current = [
          ...sourceFilesRef.current.filter((f) => f.name !== file.name),
          file,
        ];
        if (!reconcileResult && !mergeWithCurrent) {
          // Pre-análisis guiado: encolar archivo para confirmar si es único o lleva complemento
          setStagedFiles((prev) => {
            const filtered = prev.filter((x) => x.file_name !== parsed.file_name);
            return [...filtered, parsed];
          });
          if (fileInputRef.current) fileInputRef.current.value = '';
          return;
        }

        if (!mergeWithCurrent) {
          setReconcileResult(null);
          setUploadedFileName(file.name);
        }
        await executeCompileAndReconcile({
          fileName: parsed.file_name,
          fileType: parsed.file_type,
          pdfPages: parsed.pdf_pages,
          sheetMatrices: parsed.sheet_matrices,
        });
      } catch (err) {
        setErrorMsg(err?.message || 'No se pudo leer el archivo del cliente.');
        setIsProcessing(false);
      }
    },
    [parseClientFilePayload, reconcileResult, mergeWithCurrent, executeCompileAndReconcile]
  );

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) handleFile(file);
  };

  const handleReset = () => {
    sourceFilesRef.current = [];
    setUploadedFileName('');
    setStagedFiles([]);
    setReconcileResult(null);
    setInjectSummary(null);
    setApprovedPriceSkus({});
    setApprovedOptionKeys({});
    setSearchQuery('');
    onResetReconcile?.();
    setErrorMsg('');
    setExpandedRowIds({});
    if (fileInputRef.current) fileInputRef.current.value = '';
    onClearSkuFilter?.();
    onMatchComplete?.([]);
  };

  const downloadStyledWorkbook = (sheetsSpec, fileName) => {
    const wb = XLSX.utils.book_new();
    let firstHeaders = [];
    for (const { name, rows } of sheetsSpec) {
      if (!rows || rows.length === 0) continue;
      const headers = Object.keys(rows[0]);
      if (firstHeaders.length === 0) firstHeaders = headers;
      const ws = XLSX.utils.json_to_sheet(rows, { header: headers });
      ws['!cols'] = headers.map((h) => ({ wch: Math.max(String(h || '').length + 5, 16) }));
      ws['!rows'] = [{ hpt: 28 }, ...rows.map(() => ({ hpt: 20 }))];
      if (ws['!ref']) ws['!autofilter'] = { ref: ws['!ref'] };
      XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
    }

    if (wb.SheetNames.length === 0) return;

    const rawBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    let styledBytes;
    try {
      styledBytes = applyExcelVisualStyling(rawBuffer, firstHeaders);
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
  };

  const handleExportCanonicalMatrix = () => {
    const cm = reconcileResult?.canonical_matrix;
    if (!cm?.rows?.length) return;
    const sanitized = cm.rows.map((r) => {
      const obj = {};
      for (const h of cm.headers || Object.keys(r)) {
        obj[h] = sanitizeFormulaCell(r[h] ?? '');
      }
      return obj;
    });
    const safeCatalog = String(catalogName || 'Catalogo').replace(/[^a-zA-Z0-9_-]/g, '_');
    downloadStyledWorkbook([{ name: 'Catalog Data', rows: sanitized }], `Matriz_Convertida_${safeCatalog}.xlsx`);
  };

  const handleExportReconciliationDossier = () => {
    const rec = reconcileResult?.reconciliation;
    if (!rec) return;
    const safeCatalog = String(catalogName || 'Catalogo').replace(/[^a-zA-Z0-9_-]/g, '_');

    const formatRows = (list, mapper) => (list || []).map(mapper);
    const sheets = [
      {
        name: '1_Price_Updates',
        rows: formatRows(rec.price_updates, (r) => ({
          'XML Model #': sanitizeFormulaCell(r.xml_sku),
          'XML Model Name': sanitizeFormulaCell(r.xml_model_name),
          'XML List Price': r.xml_list_price ?? '',
          'Client Proposed Price': r.proposed_list_price ?? '',
          'Delta ($)': r.delta_amount ?? '',
          'Delta (%)': r.delta_pct !== null && r.delta_pct !== undefined ? `${r.delta_pct}%` : '',
          'Extreme Alert': r.extreme_change ? 'REVIEW' : 'OK',
          'Rule Used': r.rule_used,
          'Source Origin': sanitizeFormulaCell(`${r.source_ref?.page_or_sheet || ''} · ${r.source_ref?.table_title || ''}`),
        })),
      },
      {
        name: '2_Option_Updates',
        rows: formatRows(rec.option_updates, (o) => ({
          'XML Model #': sanitizeFormulaCell(o.xml_sku),
          'Option Column': sanitizeFormulaCell(o.option_column),
          'XML Option Price': o.xml_option_price ?? '',
          'Proposed Option Price': o.proposed_option_price ?? '',
          'Confidence': o.match_confidence,
          'Source Origin': sanitizeFormulaCell(`${o.source_ref?.page_or_sheet || ''} · ${o.source_ref?.table_title || ''}`),
        })),
      },
      {
        name: '3_Verified_Unchanged',
        rows: formatRows(rec.verified_unchanged, (r) => ({
          'XML Model #': sanitizeFormulaCell(r.xml_sku),
          'XML Model Name': sanitizeFormulaCell(r.xml_model_name),
          'Confirmed List Price': r.proposed_list_price ?? '',
          'Source Origin': sanitizeFormulaCell(`${r.source_ref?.page_or_sheet || ''} · ${r.source_ref?.table_title || ''}`),
        })),
      },
      {
        name: '4_Missing_In_Client',
        rows: formatRows(rec.missing_in_client, (r) => ({
          'XML Model #': sanitizeFormulaCell(r.xml_sku),
          'XML Model Name': sanitizeFormulaCell(r.xml_model_name),
          'Category': sanitizeFormulaCell(r.xml_category),
          'Current XML Price': r.xml_list_price ?? '',
        })),
      },
      {
        name: '5_New_Products',
        rows: formatRows(rec.new_in_client, (r) => ({
          'Client SKU': sanitizeFormulaCell(r.client_sku),
          'Client Description': sanitizeFormulaCell(r.client_name),
          'Proposed List Price': r.proposed_list_price ?? '',
          'Source Origin': sanitizeFormulaCell(`${r.source_ref?.page_or_sheet || ''} · ${r.source_ref?.table_title || ''}`),
        })),
      },
      {
        name: '6_Special_Pricing',
        rows: formatRows(rec.special_pricing, (r) => ({
          'Client SKU': sanitizeFormulaCell(r.client_sku),
          'Client Description': sanitizeFormulaCell(r.client_name),
          'Raw Price Text': sanitizeFormulaCell(r.raw_price_text),
          'Reason': sanitizeFormulaCell(r.reason),
          'Source Origin': sanitizeFormulaCell(`${r.source_ref?.page_or_sheet || ''} · ${r.source_ref?.table_title || ''}`),
        })),
      },
    ];

    downloadStyledWorkbook(sheets, `Dossier_Reconciliacion_CET_${safeCatalog}.xlsx`);
  };

  const rec = reconcileResult?.reconciliation;
  const cov = reconcileResult?.coverage;

  const filterBySearch = useCallback(
    (list, fieldsExtractor) => {
      const q = searchQuery.trim().toLowerCase();
      if (!q) return list || [];
      return (list || []).filter((item) =>
        fieldsExtractor(item).some((val) => String(val || '').toLowerCase().includes(q))
      );
    },
    [searchQuery]
  );

  const filteredPriceUpdates = useMemo(
    () =>
      filterBySearch(rec?.price_updates, (r) => [
        r.xml_sku,
        r.client_sku,
        r.xml_model_name,
        r.source_ref?.table_title,
        r.source_ref?.page_or_sheet,
      ]),
    [rec, filterBySearch]
  );

  const filteredOptionUpdates = useMemo(
    () =>
      filterBySearch(rec?.option_updates, (o) => [
        o.xml_sku,
        o.option_column,
        o.option_hint,
        o.source_ref?.table_title,
      ]),
    [rec, filterBySearch]
  );

  const filteredUnchanged = useMemo(
    () => filterBySearch(rec?.verified_unchanged, (r) => [r.xml_sku, r.xml_model_name]),
    [rec, filterBySearch]
  );

  const filteredMissing = useMemo(
    () => filterBySearch(rec?.missing_in_client, (r) => [r.xml_sku, r.xml_model_name, r.xml_category]),
    [rec, filterBySearch]
  );

  const filteredNew = useMemo(
    () => filterBySearch(rec?.new_in_client, (r) => [r.client_sku, r.client_name, r.source_ref?.table_title]),
    [rec, filterBySearch]
  );

  const filteredSpecial = useMemo(
    () => filterBySearch(rec?.special_pricing, (r) => [r.client_sku, r.client_name, r.raw_price_text]),
    [rec, filterBySearch]
  );

  const approvedPriceCount = useMemo(
    () => (rec?.price_updates || []).filter((r) => approvedPriceSkus[r.xml_sku]).length,
    [rec, approvedPriceSkus]
  );

  const approvedOptionCount = useMemo(
    () =>
      (rec?.option_updates || []).filter((o) => approvedOptionKeys[`${o.xml_sku}::${o.option_column}`]).length,
    [rec, approvedOptionKeys]
  );

  const isSearching = searchQuery.trim().length > 0;

  const isChatResultsMode = Boolean(isChatEmbed && reconcileResult && !isProcessing);

  return (
    <div
      className={`flex flex-col select-text ${
        isChatResultsMode
          ? `space-y-4 bg-transparent ${isDarkMode ? 'text-zinc-100' : 'text-slate-900'}`
          : `h-full min-h-0 overflow-hidden ${isDarkMode ? 'bg-[#09090b]/95 text-zinc-100' : 'bg-white text-slate-900'}`
      }`}
    >
      {/* Cabecera de la herramienta */}
      <div
        className={`flex items-center justify-between gap-2 shrink-0 ${
          isChatResultsMode
            ? `px-3.5 py-2.5 rounded-xl border ${isDarkMode ? 'border-white/10 bg-[#09090b]/80' : 'border-slate-200 bg-white'}`
            : `px-3.5 py-2.5 border-b ${isDarkMode ? 'border-white/10 bg-zinc-950/60' : 'border-slate-200 bg-slate-50/80'}`
        }`}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Layers className={`w-3.5 h-3.5 shrink-0 ${isDarkMode ? 'text-zinc-200' : 'text-slate-800'}`} />
            <span className={`text-[11px] font-bold tracking-wide truncate ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
              CET Pricebook Compiler &amp; Matcher
            </span>
          </div>
          <p className={`text-[9.5px] font-mono truncate mt-0.5 ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
            Base XML: {catalogRowsPayload.length.toLocaleString()} SKUs (guía canónica)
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
      <div
        className={
          isChatResultsMode
            ? 'space-y-5'
            : 'flex-1 min-h-0 overflow-y-auto px-3.5 py-3 space-y-3 custom-scrollbar'
        }
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,.xls,.csv,.pdf"
          className="hidden"
          onChange={(e) => handleFile(e.target.files?.[0])}
        />

        {!reconcileResult && !isProcessing && (
          <div className="min-h-full flex flex-col justify-between gap-3">
            <div
              className={`p-5 rounded-xl border space-y-4 shadow-sm ${
                isDarkMode
                  ? 'bg-[#09090b]/85 border-white/15 text-zinc-300 shadow-[0_6px_28px_rgba(0,0,0,0.45)]'
                  : 'bg-white border-slate-200 text-slate-700 shadow-sm'
              }`}
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-dashed border-white/10">
                  <ServexLogo className={`h-4 w-auto ${isDarkMode ? 'text-white' : 'text-[#18181b]'}`} />
                  <span
                    className={`px-2 py-0.5 rounded text-[8.5px] font-mono font-semibold uppercase border ${
                      isDarkMode ? 'bg-white/10 border-white/20 text-white' : 'bg-slate-100 border-slate-300 text-slate-800'
                    }`}
                  >
                    CET Compiler
                  </span>
                </div>
                <div className={`text-[13.5px] font-bold tracking-wide ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                  Pricebook Compiler &amp; Reconciler
                </div>
                <p className={`text-[11px] leading-relaxed ${isDarkMode ? 'text-zinc-300' : 'text-slate-600'}`}>
                  Convierte catálogos PDF multipágina, Excels complejos o listas de % en una Matriz Canónica compatible con tu XML base y audita cada cambio celda por celda.
                </p>
              </div>

              <ul className={`space-y-2 pl-4 list-disc text-[10.5px] leading-relaxed ${isDarkMode ? 'text-zinc-300' : 'text-slate-700'}`}>
                <li>
                  <strong className={isDarkMode ? 'text-white' : 'text-slate-900'}>Lectura espacial XY:</strong> separa tablas paralelas de 2 columnas, hereda títulos y captura notas <code className="font-mono text-[10px]">Options:</code> / <code className="font-mono text-[10px]">ADD $</code>.
                </li>
                <li>
                  <strong className={isDarkMode ? 'text-white' : 'text-slate-900'}>Expansión guiada por XML:</strong> resuelve sufijos/prefijos por columna (ej. <code className="font-mono text-[10px]">-FG</code>, <code className="font-mono text-[10px]">CL-MCS</code>) y despivota filas multi-SKU.
                </li>
                <li>
                  <strong className={isDarkMode ? 'text-white' : 'text-slate-900'}>Auditoría CET en 6 vistas:</strong> cambios <code className="font-mono text-[10px]">Δ$ / Δ%</code>, confirmados sin cambio, ausentes, nuevos y tarifas especiales.
                </li>
              </ul>

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsDragging(true);
                }}
                onDragLeave={(e) => {
                  e.stopPropagation();
                  setIsDragging(false);
                }}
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
                    {stagedFiles.length > 0
                      ? 'Arrastra otro archivo complemento aquí si lo necesitas'
                      : 'Arrastra aquí o haz clic para seleccionar archivo'}
                  </p>
                  <p className={`text-[10px] font-mono ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                    .PDF · .XLSX · .XLS · .CSV
                  </p>
                </div>
              </div>

              {stagedFiles.length > 0 && (
                <div className={`p-3.5 rounded-xl border space-y-3 ${isDarkMode ? 'bg-white/[0.03] border-white/15' : 'bg-slate-50 border-slate-200'}`}>
                  <div className="space-y-1">
                    <div className={`text-[11px] font-bold ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                      {stagedFiles.length === 1
                        ? 'Archivo cargado. ¿Solo es este archivo o hay un complemento (Opciones / %)?'
                        : `${stagedFiles.length} archivos listos para correlación cruzada contra el XML:`}
                    </div>
                    <div className="space-y-1">
                      {stagedFiles.map((sf, idx) => (
                        <div
                          key={sf.file_name}
                          className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-[10.5px] ${
                            isDarkMode ? 'bg-black/40 border-white/10 text-zinc-200' : 'bg-white border-slate-200 text-slate-800'
                          }`}
                        >
                          <span className="truncate font-medium">
                            {idx + 1}. {sf.file_name}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setStagedFiles((prev) => prev.filter((x) => x.file_name !== sf.file_name));
                            }}
                            className={`p-0.5 rounded hover:bg-white/10 cursor-pointer ${isDarkMode ? 'text-zinc-400 hover:text-white' : 'text-slate-400 hover:text-slate-700'}`}
                            title="Quitar archivo"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleAnalyzeStagedFiles();
                      }}
                      className={`flex-1 py-2 px-3 rounded-lg text-[10.5px] font-bold transition-colors cursor-pointer ${
                        isDarkMode ? 'bg-white text-zinc-950 hover:bg-zinc-200' : 'bg-[#18181b] text-white hover:bg-[#27272a]'
                      }`}
                    >
                      {stagedFiles.length === 1
                        ? 'Solo es este archivo — Analizar ahora'
                        : `Analizar paquete completo (${stagedFiles.length} archivos)`}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        fileInputRef.current?.click();
                      }}
                      className={`py-2 px-3 rounded-lg text-[10.5px] font-semibold border transition-colors cursor-pointer ${
                        isDarkMode
                          ? 'border-white/20 text-zinc-200 hover:bg-white/10'
                          : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
                      }`}
                    >
                      + Agregar archivo complemento
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div
              className={`mt-auto p-3 rounded-xl border space-y-2 ${
                isDarkMode
                  ? 'bg-[#09090b]/70 border-white/10 text-zinc-400'
                  : 'bg-slate-50/90 border-slate-200 text-slate-600'
              }`}
            >
              <div className="flex items-center gap-3">
                <div className={`p-1 rounded-lg border bg-white shrink-0 ${isDarkMode ? 'border-white/15' : 'border-slate-200'}`}>
                  <img src="/servex_qr.jpg" alt="Servex Copilot Support QR" className="w-14 h-14 object-contain rounded" />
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

        {isProcessing && (
          <div
            className={`p-5 rounded-xl border text-center space-y-2 ${
              isDarkMode ? 'bg-white/[0.03] border-white/10 text-zinc-200' : 'bg-white border-slate-200 text-slate-800'
            }`}
          >
            <RefreshCw className="w-5 h-5 animate-spin mx-auto text-zinc-400" />
            <p className="text-[11px] font-semibold">Compilando {uploadedFileName} a Matriz Canónica...</p>
            <p className={`text-[10px] ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
              Extrayendo tablas espaciales y reconciliando contra {catalogRowsPayload.length.toLocaleString()} SKUs del XML.
            </p>
          </div>
        )}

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

        {reconcileResult && cov && !isProcessing && (() => {
          const rawPriceUpdates = rec?.price_updates || [];
          const rawOptionUpdates = rec?.option_updates || [];
          const rawVerified = rec?.verified_unchanged || [];
          const rawMissing = rec?.missing_in_client || [];
          const rawNew = rec?.new_in_client || [];
          const deltas = rawPriceUpdates
            .map((p) => Number(p?.delta_pct))
            .filter((v) => Number.isFinite(v));
          const avgPct = deltas.length > 0 ? (deltas.reduce((a, b) => a + b, 0) / deltas.length) : null;
          const minPct = deltas.length > 0 ? Math.min(...deltas) : null;
          const maxPct = deltas.length > 0 ? Math.max(...deltas) : null;
          const fmtPct = (v) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;
          const covPct = cov?.coverage_pct ?? 0;
          const totalXml = cov?.total_xml_skus ?? 0;
          const coveredCnt = cov?.covered_xml_skus ?? 0;
          const qa = reconcileResult?.quality_assessment || null;
          const cardTheme = isDarkMode
            ? 'border-white/15 bg-[#09090b]/80'
            : 'border-slate-200 bg-white';
          const badgeTheme = isDarkMode
            ? 'border-white/15 bg-white/5 text-zinc-200'
            : 'border-slate-300 bg-slate-100 text-slate-800';

          const alisaContextPrompt = [
            `Analicé "${uploadedFileName || 'Price List'}" contra ${catalogName || 'el catálogo XML'} (${coveredCnt}/${totalXml} SKUs · ${covPct}% cobertura).`,
            `• Cambios de List Price: ${rawPriceUpdates.length}${avgPct !== null ? ` (promedio ${fmtPct(avgPct)}, rango ${fmtPct(minPct)} a ${fmtPct(maxPct)})` : ''}.`,
            `• Option Prices acotados: ${rawOptionUpdates.length}.`,
            `• Verificados sin cambio: ${rawVerified.length} | Ausentes en archivo: ${rawMissing.length} | Nuevos SKUs: ${rawNew.length}.`,
            `Ayúdame a revisar anomalías, validar opciones o aplicar ajustes masivos sobre estos SKUs.`,
          ].join('\n');

          return (
            <div className="space-y-5">
              {/* Sección 1: Auditoría de Cobertura & KPIs */}
              <section className="space-y-2.5">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <h3 className={`text-[12px] font-bold tracking-tight ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                      1. Price List Reconciled &amp; Coverage Audit
                    </h3>
                    <div className="flex items-center gap-1.5">
                      {qa?.label && (
                        <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold border ${badgeTheme}`}>
                          {qa.label}
                        </span>
                      )}
                      <span className={`px-2 py-0.5 rounded-full text-[9px] font-mono border ${badgeTheme}`}>
                        {reconcileResult.extracted_tables_count || 0} tablas · {covPct}% cobertura
                      </span>
                    </div>
                  </div>
                  <p className={`text-[11px] leading-relaxed ${isDarkMode ? 'text-zinc-300' : 'text-slate-600'}`}>
                    Se procesó <span className="font-semibold">{uploadedFileName || 'el archivo'}</span> frente a{' '}
                    <span className="font-semibold">{totalXml} SKUs</span> del XML ({coveredCnt} cubiertos) sin modificar el archivo base.
                  </p>
                </div>

                <div className={`grid gap-2.5 ${isChatEmbed ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-2'}`}>
                  <div className={`p-3 rounded-xl border ${cardTheme}`}>
                    <div className={`text-[9.5px] font-medium ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>Cambios List Price</div>
                    <div className={`text-[18px] font-bold font-mono mt-0.5 ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>{cov.price_updates_count}</div>
                    <div className={`text-[9px] mt-0.5 ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                      {avgPct !== null ? `Promedio ${fmtPct(avgPct)}` : 'Sin variación'}
                    </div>
                  </div>
                  <div className={`p-3 rounded-xl border ${cardTheme}`}>
                    <div className={`text-[9.5px] font-medium ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>Option Prices</div>
                    <div className={`text-[18px] font-bold font-mono mt-0.5 ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>{rawOptionUpdates.length}</div>
                    <div className={`text-[9px] mt-0.5 ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                      {cov?.options_update_mode && cov.options_update_mode !== 'none'
                        ? cov.options_update_mode === 'selective' ? 'Modo Selectivo' : cov.options_update_mode === 'general' ? 'Modo General (%)' : 'Modo Híbrido'
                        : 'Acotados'}
                    </div>
                  </div>
                  <div className={`p-3 rounded-xl border ${cardTheme}`}>
                    <div className={`text-[9.5px] font-medium ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>Sin Cambio</div>
                    <div className={`text-[18px] font-bold font-mono mt-0.5 ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>{cov.verified_unchanged_count}</div>
                    <div className={`text-[9px] mt-0.5 ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>Verificados en XML</div>
                  </div>
                  <div className={`p-3 rounded-xl border ${cardTheme}`}>
                    <div className={`text-[9.5px] font-medium ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>Ausentes en Archivo</div>
                    <div className={`text-[18px] font-bold font-mono mt-0.5 ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>{cov.missing_in_client_count}</div>
                    <div className={`text-[9px] mt-0.5 ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                      {rawNew.length} nuevos SKUs
                    </div>
                  </div>
                </div>
              </section>

              {/* Sección 2: Resumen IA & Diagnóstico */}
              <section className="space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <h3 className={`text-[12px] font-bold tracking-tight flex items-center gap-1.5 ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                    <Sparkles className="w-3.5 h-3.5 shrink-0" />
                    <span>2. Resumen IA &amp; Diagnóstico de Calidad</span>
                  </h3>
                </div>
                <div className={`rounded-xl border p-3.5 space-y-2 ${cardTheme}`}>
                  <div className={`text-[10.5px] leading-relaxed space-y-1.5 ${isDarkMode ? 'text-zinc-200' : 'text-slate-700'}`}>
                    <ul className="space-y-1 pl-4 list-disc">
                      <li>
                        <span className="font-semibold">List Price:</span> {rawPriceUpdates.length} cambios
                        {avgPct !== null && (
                          <span className={`ml-1 font-mono ${isDarkMode ? 'text-zinc-300' : 'text-slate-700'}`}>
                            (promedio {fmtPct(avgPct)} · rango {fmtPct(minPct)} a {fmtPct(maxPct)})
                          </span>
                        )}
                      </li>
                      {cov?.has_multi_list_price && (
                        <li>
                          <span className="font-semibold">Multi-List Price:</span> {(cov?.extra_list_price_cols || []).join(', ')} ({(rec?.extra_price_updates || []).length} actualizaciones)
                        </li>
                      )}
                      <li>
                        <span className="font-semibold">Option Prices:</span> {rawOptionUpdates.length} actualizaciones acotadas ·{' '}
                        <span className="font-semibold">Sin cambio:</span> {rawVerified.length}
                      </li>
                      <li>
                        <span className="font-semibold">Brechas:</span> {rawMissing.length} ausentes en archivo · {rawNew.length} nuevos SKUs
                        {(cov?.discontinued_count || 0) > 0 && (
                          <span className={`ml-1 font-semibold ${isDarkMode ? 'text-zinc-300' : 'text-slate-700'}`}>
                            · {cov.discontinued_count} descontinuados
                          </span>
                        )}
                      </li>
                    </ul>
                    {Array.isArray(qa?.reasons) && qa.reasons.length > 0 && (
                      <div className={`mt-2 pt-2 border-t space-y-1 text-[10px] ${isDarkMode ? 'border-white/10 text-zinc-300' : 'border-slate-200 text-slate-700'}`}>
                        {qa.reasons.map((reason, rIdx) => (
                          <div key={rIdx} className="flex items-start gap-1.5">
                            <span className="mt-0.5 shrink-0 font-mono">•</span>
                            <span>{reason}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    <div
                      className={`mt-2 p-2.5 rounded-lg border text-[10px] leading-relaxed flex items-start gap-2 ${
                        isDarkMode
                          ? 'bg-amber-500/10 border-amber-400/25 text-amber-200'
                          : 'bg-amber-50 border-amber-200 text-amber-900'
                      }`}
                    >
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>
                        <strong>Revisión humana recomendada:</strong> herramienta muy exacta en archivos tabulares (.xlsx / .csv); en PDFs complejos revisa siempre las alertas de cobertura y los cambios extremos antes de inyectar.
                      </span>
                    </div>
                  </div>

                  {onOpenAlysaChat && (
                    <div className="pt-1 flex justify-end">
                      <button
                        type="button"
                        onClick={() => onOpenAlysaChat(alisaContextPrompt)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[10px] font-semibold transition-colors cursor-pointer ${
                          isDarkMode
                            ? 'bg-white/10 hover:bg-white/20 text-white border border-white/15'
                            : 'bg-[#18181b] hover:bg-[#27272a] text-white'
                        }`}
                      >
                        <MessageSquare className="w-3 h-3" />
                        <span>{isChatEmbed ? 'Abrir en Export Data Client' : 'Pasar a Chat Alysa (MCP)'}</span>
                      </button>
                    </div>
                  )}
                </div>
              </section>

              {/* Sección 3: Exportación CET & Multi-File Merge */}
              <section className="space-y-2">
                <h3 className={`text-[12px] font-bold tracking-tight ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                  3. Exportación CET &amp; Acumulación de Archivos
                </h3>
                <div className={`p-3.5 rounded-xl border space-y-2.5 ${cardTheme}`}>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {uploadedFileName.toLowerCase().endsWith('.pdf') ? (
                        <FileText className={`w-3.5 h-3.5 shrink-0 ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`} />
                      ) : (
                        <FileSpreadsheet className={`w-3.5 h-3.5 shrink-0 ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`} />
                      )}
                      <span className={`text-[10.5px] font-semibold truncate ${isDarkMode ? 'text-zinc-200' : 'text-slate-800'}`}>
                        {uploadedFileName}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={handleExportCanonicalMatrix}
                        className={`py-1.5 px-2.5 rounded-lg text-[9.5px] font-semibold border flex items-center gap-1 cursor-pointer ${
                          isDarkMode ? 'border-white/20 bg-white/5 text-white hover:bg-white/10' : 'border-slate-300 bg-slate-50 text-slate-900 hover:bg-slate-100'
                        }`}
                      >
                        <Download className="w-3 h-3" />
                        Matriz Convertida (.xlsx)
                      </button>
                      <button
                        type="button"
                        onClick={handleExportReconciliationDossier}
                        className={`py-1.5 px-2.5 rounded-lg text-[9.5px] font-semibold border flex items-center gap-1 cursor-pointer ${
                          isDarkMode ? 'border-white/20 bg-white/5 text-white hover:bg-white/10' : 'border-slate-300 bg-slate-50 text-slate-900 hover:bg-slate-100'
                        }`}
                      >
                        <Download className="w-3 h-3" />
                        Dossier CET (.xlsx)
                      </button>
                      {!isChatEmbed && cov.covered_xml_skus > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const skus = [
                              ...(rec?.price_updates || []).map((x) => x.xml_sku),
                              ...(rec?.verified_unchanged || []).map((x) => x.xml_sku),
                            ];
                            onApplySkuFilter?.(skus, `Cubiertos (${skus.length} SKUs)`);
                          }}
                          className={`py-1.5 px-2.5 rounded-lg text-[9.5px] font-semibold border flex items-center gap-1 cursor-pointer ${
                            isDarkMode ? 'border-white/20 bg-white/5 text-white hover:bg-white/10' : 'border-slate-300 bg-slate-50 text-slate-900 hover:bg-slate-100'
                          }`}
                        >
                          <Filter className="w-3 h-3" />
                          Filtrar
                        </button>
                      )}
                      {!isChatEmbed && mcpActiveSkuFilter && (
                        <button
                          type="button"
                          onClick={() => onClearSkuFilter?.()}
                          className={`py-1.5 px-2 rounded-lg text-[9.5px] border cursor-pointer ${
                            isDarkMode ? 'border-white/15 text-zinc-300 hover:bg-white/10' : 'border-slate-300 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                  <label className={`flex items-center gap-1.5 cursor-pointer select-none text-[10px] pt-1 border-t ${isDarkMode ? 'border-white/10 text-zinc-300' : 'border-slate-200 text-slate-700'}`}>
                    <input
                      type="checkbox"
                      checked={mergeWithCurrent}
                      onChange={(e) => setMergeWithCurrent(e.target.checked)}
                      className="accent-emerald-500 cursor-pointer"
                    />
                    <span>Acumular siguiente archivo (Multi-File Merge)</span>
                  </label>
                </div>
              </section>

              {/* Sección 4: Auditoría Detallada por Categoría */}
              <section className="space-y-2.5">
                <div className="space-y-1">
                  <h3 className={`text-[12px] font-bold tracking-tight ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                    4. Auditoría Detallada por Categoría
                  </h3>
                  <p className={`text-[10.5px] ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                    Abre cada categoría para revisar o aprobar las cards de producto antes de inyectar.
                  </p>
                </div>

                {/* Buscador */}
                <div className="relative">
                  <Search className={`w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`} />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Buscar SKU, serie, página o tabla..."
                    className={`w-full pl-8 pr-7 py-2 text-[10.5px] rounded-lg border outline-none transition-colors ${
                      isDarkMode
                        ? 'bg-zinc-950/60 border-white/10 text-zinc-100 placeholder:text-zinc-500 focus:border-white/30'
                        : 'bg-white border-slate-200 text-slate-900 placeholder:text-slate-400 focus:border-slate-400'
                    }`}
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className={`absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer ${isDarkMode ? 'text-zinc-400 hover:text-white' : 'text-slate-400 hover:text-slate-700'}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

            {/* 1. Actualizaciones de List Price */}
            <div className={`rounded-xl border overflow-hidden ${isDarkMode ? 'border-white/15 bg-white/[0.02] text-zinc-100' : 'border-slate-200 bg-white text-slate-900'}`}>
              <button
                type="button"
                onClick={() => toggleSection('priceUpdates')}
                className={`w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left cursor-pointer transition-colors ${
                  isDarkMode ? 'hover:bg-white/[0.04]' : 'hover:bg-slate-50'
                }`}
              >
                <div className={`text-[10.5px] font-bold flex items-center gap-1.5 min-w-0 ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                  <span>1. Cambios de List Price</span>
                  <span className={`px-1.5 py-0.5 rounded text-[9px] font-mono border ${isDarkMode ? 'border-white/15 bg-white/5 text-zinc-200' : 'border-slate-300 bg-slate-100 text-slate-800'}`}>
                    {filteredPriceUpdates.length}
                  </span>
                </div>
                {(openSections.priceUpdates || isSearching) ? (
                  <ChevronDown className={`w-3.5 h-3.5 shrink-0 ${isDarkMode ? 'text-zinc-300' : 'text-slate-600'}`} />
                ) : (
                  <ChevronRight className={`w-3.5 h-3.5 shrink-0 ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`} />
                )}
              </button>
              {(openSections.priceUpdates || isSearching) && (
                <div className={`px-3 pb-3 pt-2 space-y-2.5 border-t ${isDarkMode ? 'border-white/10' : 'border-slate-200'}`}>
                  <p className={`text-[9.5px] font-medium ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                    Comparación XML Actual → Propuesto (Δ% y evidencia de origen)
                  </p>
                  {filteredPriceUpdates.length === 0 ? (
                    <p className={`text-[10px] py-2 text-center ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                      Sin cambios de precio detectados.
                    </p>
                  ) : (
                    <div className={`grid gap-2 ${isChatEmbed ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3' : 'grid-cols-1'}`}>
                      {filteredPriceUpdates.slice(0, 80).map((r) => {
                        const isChecked = !!approvedPriceSkus[r.xml_sku];
                        const isExp = !!expandedRowIds[r.xml_sku];
                        return (
                          <div
                            key={r.xml_sku}
                            className={`p-2.5 rounded-xl border text-[10px] flex flex-col justify-between gap-2 transition-colors ${
                              isDarkMode
                                ? 'bg-zinc-900/75 border-white/10 hover:border-white/25 text-zinc-200'
                                : 'bg-slate-50 border-slate-200 hover:border-slate-300 text-slate-800'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => setApprovedPriceSkus((prev) => ({ ...prev, [r.xml_sku]: !prev[r.xml_sku] }))}
                                className="flex items-center gap-1.5 text-left cursor-pointer min-w-0"
                              >
                                {isChecked ? (
                                  <CheckSquare className={`w-3.5 h-3.5 shrink-0 ${isDarkMode ? 'text-white' : 'text-slate-900'}`} />
                                ) : (
                                  <Square className={`w-3.5 h-3.5 shrink-0 ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`} />
                                )}
                                <span className={`font-mono font-bold truncate ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                                  {r.xml_sku}
                                </span>
                              </button>
                              {r.delta_pct !== null && (
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[8.5px] font-mono font-semibold border shrink-0 ${
                                    r.extreme_change
                                      ? isDarkMode
                                        ? 'border-amber-400/50 bg-amber-500/10 text-amber-300'
                                        : 'border-amber-500/60 bg-amber-50 text-amber-700'
                                      : isDarkMode
                                        ? 'border-white/15 bg-white/5 text-zinc-200'
                                        : 'border-slate-300 bg-white text-slate-700'
                                  }`}
                                >
                                  {r.delta_pct > 0 ? `+${r.delta_pct}%` : `${r.delta_pct}%`}
                                </span>
                              )}
                            </div>

                            <div className={`flex items-center gap-1.5 font-mono text-[11px] px-2 py-1.5 rounded-lg border ${
                              isDarkMode ? 'bg-black/40 border-white/10' : 'bg-white border-slate-200'
                            }`}>
                              <span className={`line-through ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`}>
                                ${r.xml_list_price ?? '—'}
                              </span>
                              <span className={isDarkMode ? 'text-zinc-500' : 'text-slate-400'}>→</span>
                              <span className={`font-bold ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                                ${r.proposed_list_price}
                              </span>
                            </div>

                            <div className={`flex items-center justify-between gap-2 text-[9px] ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                              <span className="truncate" title={`${r.source_ref?.page_or_sheet || ''} · ${r.source_ref?.table_title || ''}`}>
                                {r.source_ref?.page_or_sheet} · {r.source_ref?.table_title}
                              </span>
                              <button
                                type="button"
                                onClick={() => setExpandedRowIds((p) => ({ ...p, [r.xml_sku]: !p[r.xml_sku] }))}
                                className={`underline cursor-pointer shrink-0 font-medium ${isDarkMode ? 'text-zinc-300 hover:text-white' : 'text-slate-700 hover:text-slate-950'}`}
                              >
                                {isExp ? 'Ocultar' : 'Evidencia'}
                              </button>
                            </div>

                            {isExp && (
                              <div className={`p-2 rounded-lg border text-[9px] font-mono space-y-0.5 ${isDarkMode ? 'bg-black/50 border-white/10 text-zinc-300' : 'bg-white border-slate-200 text-slate-700'}`}>
                                <div className="truncate" title={r.xml_model_name}>XML: {r.xml_model_name}</div>
                                <div>Regla: {r.rule_used} ({r.match_type})</div>
                                <div>Columna: {r.source_ref?.column || '—'}</div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 2. Option Prices Acotados */}
            {filteredOptionUpdates.length > 0 && (
              <div className={`rounded-xl border overflow-hidden ${isDarkMode ? 'border-white/15 bg-white/[0.02] text-zinc-100' : 'border-slate-200 bg-white text-slate-900'}`}>
                <button
                  type="button"
                  onClick={() => toggleSection('optionUpdates')}
                  className={`w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left cursor-pointer transition-colors ${
                    isDarkMode ? 'hover:bg-white/[0.04]' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className={`text-[10.5px] font-bold flex items-center gap-1.5 ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                    <span>2. Option Prices Acotados</span>
                    <span className={`px-1.5 py-0.5 rounded text-[9px] font-mono border ${isDarkMode ? 'border-white/15 bg-white/5 text-zinc-200' : 'border-slate-300 bg-slate-100 text-slate-800'}`}>
                      {filteredOptionUpdates.length}
                    </span>
                  </div>
                  {(openSections.optionUpdates || isSearching) ? (
                    <ChevronDown className={`w-3.5 h-3.5 shrink-0 ${isDarkMode ? 'text-zinc-300' : 'text-slate-600'}`} />
                  ) : (
                    <ChevronRight className={`w-3.5 h-3.5 shrink-0 ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`} />
                  )}
                </button>
                {(openSections.optionUpdates || isSearching) && (
                  <div className={`px-3 pb-3 pt-2 border-t ${isDarkMode ? 'border-white/10' : 'border-slate-200'}`}>
                    <div className={`grid gap-2 ${isChatEmbed ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3' : 'grid-cols-1'}`}>
                      {filteredOptionUpdates.slice(0, 60).map((o) => {
                        const key = `${o.xml_sku}::${o.option_column}`;
                        const checked = !!approvedOptionKeys[key];
                        return (
                          <div
                            key={key}
                            className={`p-2.5 rounded-xl border text-[9.5px] flex flex-col justify-between gap-2 transition-colors ${
                              isDarkMode
                                ? 'bg-zinc-900/75 border-white/10 hover:border-white/25 text-zinc-200'
                                : 'bg-slate-50 border-slate-200 hover:border-slate-300 text-slate-800'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => setApprovedOptionKeys((p) => ({ ...p, [key]: !p[key] }))}
                              className="flex items-start gap-1.5 min-w-0 text-left cursor-pointer"
                            >
                              {checked ? (
                                <CheckSquare className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${isDarkMode ? 'text-white' : 'text-slate-900'}`} />
                              ) : (
                                <Square className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`} />
                              )}
                              <div className="min-w-0 space-y-1">
                                <div className={`font-mono font-bold truncate ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                                  {o.xml_sku}
                                </div>
                                <div className={`text-[9px] truncate ${isDarkMode ? 'text-zinc-300' : 'text-slate-700'}`} title={o.option_column}>
                                  {o.option_column}
                                </div>
                              </div>
                            </button>
                            <div className="flex items-center justify-between gap-2">
                              <span className={`font-mono font-bold text-[10px] ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                                ${o.xml_option_price ?? '0'} → ${o.proposed_option_price}
                              </span>
                              {o.option_rule_label && (
                                <span className={`px-1.5 py-0.5 rounded text-[8px] font-sans font-semibold border shrink-0 ${isDarkMode ? 'border-white/15 bg-white/5 text-zinc-300' : 'border-slate-300 bg-white text-slate-700'}`}>
                                  {o.option_rule_label}
                                </span>
                              )}
                            </div>
                            <div className={`text-[8.5px] truncate ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                              {o.source_ref?.page_or_sheet} · {o.option_hint}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 3. Confirmados Sin Cambio */}
            <div className={`rounded-xl border overflow-hidden ${isDarkMode ? 'border-white/15 bg-white/[0.02] text-zinc-100' : 'border-slate-200 bg-white text-slate-900'}`}>
              <button
                type="button"
                onClick={() => toggleSection('verifiedUnchanged')}
                className={`w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left cursor-pointer transition-colors ${
                  isDarkMode ? 'hover:bg-white/[0.04]' : 'hover:bg-slate-50'
                }`}
              >
                <div className={`text-[10.5px] font-bold flex items-center gap-1.5 ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                  <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`} />
                  <span>3. Verificados Sin Cambio</span>
                  <span className={`px-1.5 py-0.5 rounded text-[9px] font-mono border ${isDarkMode ? 'border-white/15 bg-white/5 text-zinc-200' : 'border-slate-300 bg-slate-100 text-slate-800'}`}>
                    {filteredUnchanged.length}
                  </span>
                </div>
                {(openSections.verifiedUnchanged || isSearching) ? (
                  <ChevronDown className={`w-3.5 h-3.5 shrink-0 ${isDarkMode ? 'text-zinc-300' : 'text-slate-600'}`} />
                ) : (
                  <ChevronRight className={`w-3.5 h-3.5 shrink-0 ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`} />
                )}
              </button>
              {(openSections.verifiedUnchanged || isSearching) && (
                <div className={`px-3 pb-3 pt-2 border-t ${isDarkMode ? 'border-white/10' : 'border-slate-200'}`}>
                  {filteredUnchanged.length === 0 ? (
                    <p className={`text-[10px] py-2 text-center ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                      Sin registros verificados sin cambio.
                    </p>
                  ) : (
                    <div className={`grid gap-2 ${isChatEmbed ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3' : 'grid-cols-1'}`}>
                      {filteredUnchanged.slice(0, 60).map((r) => (
                        <div
                          key={r.xml_sku}
                          className={`p-2.5 rounded-xl border text-[9.5px] font-mono space-y-1 ${
                            isDarkMode ? 'bg-zinc-900/75 border-white/10 text-zinc-200' : 'bg-slate-50 border-slate-200 text-slate-800'
                          }`}
                        >
                          <div className={`font-bold truncate ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>{r.xml_sku}</div>
                          <div className="flex items-center justify-between gap-2">
                            <span className={`font-semibold ${isDarkMode ? 'text-zinc-200' : 'text-slate-800'}`}>${r.proposed_list_price}</span>
                            <span className={`text-[8.5px] truncate ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>{r.source_ref?.page_or_sheet}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 4. Ausentes en Archivo del Cliente */}
            <div className={`rounded-xl border overflow-hidden ${isDarkMode ? 'border-white/15 bg-white/[0.02] text-zinc-100' : 'border-slate-200 bg-white text-slate-900'}`}>
              <button
                type="button"
                onClick={() => toggleSection('missingInClient')}
                className={`w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left cursor-pointer transition-colors ${
                  isDarkMode ? 'hover:bg-white/[0.04]' : 'hover:bg-slate-50'
                }`}
              >
                <div className={`text-[10.5px] font-bold flex items-center gap-1.5 ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                  <ShieldAlert className={`w-3.5 h-3.5 shrink-0 ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`} />
                  <span>4. En XML pero Ausentes en Archivo</span>
                  <span className={`px-1.5 py-0.5 rounded text-[9px] font-mono border ${isDarkMode ? 'border-white/15 bg-white/5 text-zinc-200' : 'border-slate-300 bg-slate-100 text-slate-800'}`}>
                    {filteredMissing.length}
                  </span>
                </div>
                {(openSections.missingInClient || isSearching) ? (
                  <ChevronDown className={`w-3.5 h-3.5 shrink-0 ${isDarkMode ? 'text-zinc-300' : 'text-slate-600'}`} />
                ) : (
                  <ChevronRight className={`w-3.5 h-3.5 shrink-0 ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`} />
                )}
              </button>
              {(openSections.missingInClient || isSearching) && (
                <div className={`px-3 pb-3 pt-2 border-t ${isDarkMode ? 'border-white/10' : 'border-slate-200'}`}>
                  {filteredMissing.length === 0 ? (
                    <p className={`text-[10px] py-2 text-center ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                      Todos los SKUs del XML están cubiertos.
                    </p>
                  ) : (
                    <div className={`grid gap-2 ${isChatEmbed ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3' : 'grid-cols-1'}`}>
                      {filteredMissing.slice(0, 60).map((r) => (
                        <div
                          key={r.xml_sku}
                          className={`p-2.5 rounded-xl border text-[9.5px] font-mono space-y-1 ${
                            isDarkMode ? 'bg-zinc-900/75 border-white/10 text-zinc-200' : 'bg-slate-50 border-slate-200 text-slate-800'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className={`font-bold truncate ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>{r.xml_sku}</span>
                            <span className={`shrink-0 ${isDarkMode ? 'text-zinc-300' : 'text-slate-700'}`}>${r.xml_list_price ?? '—'}</span>
                          </div>
                          <div className={`text-[8.5px] font-sans truncate ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`} title={r.xml_model_name}>
                            {r.xml_model_name}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 5. Nuevos SKUs en Archivo del Cliente */}
            {filteredNew.length > 0 && (
              <div className={`rounded-xl border overflow-hidden ${isDarkMode ? 'border-white/15 bg-white/[0.02] text-zinc-100' : 'border-slate-200 bg-white text-slate-900'}`}>
                <button
                  type="button"
                  onClick={() => toggleSection('newInClient')}
                  className={`w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left cursor-pointer transition-colors ${
                    isDarkMode ? 'hover:bg-white/[0.04]' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className={`text-[10.5px] font-bold flex items-center gap-1.5 ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                    <span>5. Nuevos SKUs (No existen en XML)</span>
                    <span className={`px-1.5 py-0.5 rounded text-[9px] font-mono border ${isDarkMode ? 'border-white/15 bg-white/5 text-zinc-200' : 'border-slate-300 bg-slate-100 text-slate-800'}`}>
                      {filteredNew.length}
                    </span>
                  </div>
                  {(openSections.newInClient || isSearching) ? (
                    <ChevronDown className={`w-3.5 h-3.5 shrink-0 ${isDarkMode ? 'text-zinc-300' : 'text-slate-600'}`} />
                  ) : (
                    <ChevronRight className={`w-3.5 h-3.5 shrink-0 ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`} />
                  )}
                </button>
                {(openSections.newInClient || isSearching) && (
                  <div className={`px-3 pb-3 pt-2 border-t ${isDarkMode ? 'border-white/10' : 'border-slate-200'}`}>
                    <div className={`grid gap-2 ${isChatEmbed ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3' : 'grid-cols-1'}`}>
                      {filteredNew.slice(0, 60).map((r, idx) => (
                        <div
                          key={`${r.client_sku}-${idx}`}
                          className={`p-2.5 rounded-xl border text-[9.5px] font-mono space-y-1 ${
                            isDarkMode ? 'bg-zinc-900/75 border-white/10 text-zinc-200' : 'bg-slate-50 border-slate-200 text-slate-800'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className={`font-bold truncate ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>{r.client_sku}</span>
                            <span className={`font-bold shrink-0 ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>${r.proposed_list_price}</span>
                          </div>
                          <div className={`text-[8.5px] font-sans truncate ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                            {r.source_ref?.page_or_sheet}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 6. Tarifas Especiales (CALL / TBD / sq.ft.) */}
            {filteredSpecial.length > 0 && (
              <div className={`rounded-xl border overflow-hidden ${isDarkMode ? 'border-white/15 bg-white/[0.02] text-zinc-100' : 'border-slate-200 bg-white text-slate-900'}`}>
                <button
                  type="button"
                  onClick={() => toggleSection('specialPricing')}
                  className={`w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left cursor-pointer transition-colors ${
                    isDarkMode ? 'hover:bg-white/[0.04]' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className={`text-[10.5px] font-bold flex items-center gap-1.5 ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                    <span>6. Tarifas Especiales (CALL / TBD / Sq.Ft.)</span>
                    <span className={`px-1.5 py-0.5 rounded text-[9px] font-mono border ${isDarkMode ? 'border-white/15 bg-white/5 text-zinc-200' : 'border-slate-300 bg-slate-100 text-slate-800'}`}>
                      {filteredSpecial.length}
                    </span>
                  </div>
                  {(openSections.specialPricing || isSearching) ? (
                    <ChevronDown className={`w-3.5 h-3.5 shrink-0 ${isDarkMode ? 'text-zinc-300' : 'text-slate-600'}`} />
                  ) : (
                    <ChevronRight className={`w-3.5 h-3.5 shrink-0 ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`} />
                  )}
                </button>
                {(openSections.specialPricing || isSearching) && (
                  <div className={`px-3 pb-3 pt-2 border-t ${isDarkMode ? 'border-white/10' : 'border-slate-200'}`}>
                    <div className={`grid gap-2 ${isChatEmbed ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3' : 'grid-cols-1'}`}>
                      {filteredSpecial.slice(0, 60).map((r, idx) => (
                        <div
                          key={`${r.client_sku}-${idx}`}
                          className={`p-2.5 rounded-xl border text-[9.5px] font-mono space-y-1 ${
                            isDarkMode ? 'bg-zinc-900/75 border-white/10 text-zinc-200' : 'bg-slate-50 border-slate-200 text-slate-800'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className={`font-bold truncate ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>{r.client_sku}</span>
                            <span className={`shrink-0 ${isDarkMode ? 'text-zinc-200' : 'text-slate-800'}`}>{r.raw_price_text}</span>
                          </div>
                          <div className={`text-[8.5px] font-sans truncate ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                            {r.reason}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
              </section>

              {/* Sección 5 (Final): Paso Prioritario de Alysa para Inyectar a la Matriz Base */}
              {onInjectToMatrix && (
                <section className="space-y-2.5 pt-1">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <h3 className={`text-[12px] font-bold tracking-tight flex items-center gap-1.5 ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                      <Sparkles className="w-3.5 h-3.5 shrink-0" />
                      <span>5. Paso Prioritario · Integrar Cambios en la Matriz Base (Alysa)</span>
                    </h3>
                    <span className={`px-2 py-0.5 rounded-full text-[9px] font-semibold border ${badgeTheme}`}>
                      Acción recomendada
                    </span>
                  </div>

                  <div className={`p-4 rounded-xl border space-y-3 ${cardTheme}`}>
                    <div className={`text-[11px] leading-relaxed space-y-1.5 ${isDarkMode ? 'text-zinc-200' : 'text-slate-700'}`}>
                      <p>
                        Analicé <span className="font-semibold">{uploadedFileName || 'el Price List'}</span> frente a tu catálogo maestro XML y extraje{' '}
                        <span className="font-semibold">{approvedPriceCount} actualizaciones de List Price</span>
                        {approvedOptionCount > 0 ? (
                          <> y <span className="font-semibold">{approvedOptionCount} ajustes de Option Prices</span></>
                        ) : null}
                        .
                      </p>
                      <p>
                        Para integrar estos cambios aprobados en tu <span className="font-semibold">matriz base (Export Data Client)</span>, confirma las reglas de redondeo y presiona el botón de abajo:
                      </p>
                    </div>

                    <div className={`pt-2 border-t grid gap-2 ${isChatEmbed ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'} ${isDarkMode ? 'border-white/10' : 'border-slate-200'}`}>
                      <label className={`flex items-center gap-1.5 cursor-pointer select-none text-[10px] ${isDarkMode ? 'text-zinc-300' : 'text-slate-700'}`}>
                        <input
                          type="checkbox"
                          checked={protectZeroOptions}
                          onChange={(e) => setProtectZeroOptions(e.target.checked)}
                          className="accent-zinc-500 cursor-pointer"
                        />
                        <span>Proteger opciones $0 (estándar CET)</span>
                      </label>
                      {(rec?.option_updates || []).some((o) => o.is_percent_option) && (
                        <label className={`flex items-center gap-1.5 cursor-pointer select-none text-[10px] ${isDarkMode ? 'text-zinc-300' : 'text-slate-700'}`}>
                          <input
                            type="checkbox"
                            checked={applyPercentToOptions}
                            onChange={(e) => {
                              const nextVal = e.target.checked;
                              setApplyPercentToOptions(nextVal);
                              setApprovedOptionKeys((prev) => {
                                const updated = { ...prev };
                                for (const ou of rec?.option_updates || []) {
                                  if (ou.is_percent_option) {
                                    updated[`${ou.xml_sku}::${ou.option_column}`] = nextVal;
                                  }
                                }
                                return updated;
                              });
                            }}
                            className="accent-zinc-500 cursor-pointer"
                          />
                          <span>Aplicar % también a Option Prices (&gt; $0)</span>
                        </label>
                      )}
                      <div className={`flex items-center gap-2 text-[10px] ${isDarkMode ? 'text-zinc-300' : 'text-slate-700'}`}>
                        <span>Redondeo al inyectar:</span>
                        <select
                          value={roundingMode}
                          onChange={(e) => setRoundingMode(e.target.value)}
                          className={`px-2 py-1 rounded border text-[10px] outline-none cursor-pointer ${
                            isDarkMode ? 'bg-zinc-900 border-white/15 text-zinc-200' : 'bg-white border-slate-300 text-slate-800'
                          }`}
                        >
                          <option value="exact">Exacto (2 decimales)</option>
                          <option value="round">Redondear al dólar ($1)</option>
                          <option value="ceil">Redondear hacia arriba ($1)</option>
                        </select>
                      </div>
                    </div>

                    <div className="flex gap-2 pt-1">
                      <button
                        type="button"
                        disabled={approvedPriceCount === 0 && approvedOptionCount === 0}
                        onClick={() => {
                          const canonicalPriceUpdates = (rec?.price_updates || []).filter(
                            (r) => approvedPriceSkus[r.xml_sku]
                          );
                          const canonicalOptionUpdates = (rec?.option_updates || []).filter(
                            (o) => approvedOptionKeys[`${o.xml_sku}::${o.option_column}`]
                          );
                          const canonicalExtraPriceUpdates = (rec?.extra_price_updates || []).filter(
                            (ep) => approvedPriceSkus[ep.xml_sku] && !ep.extreme_change
                          );
                          const res = onInjectToMatrix([], [], {
                            protectZeroOptions,
                            roundingMode,
                            canonicalPriceUpdates,
                            canonicalOptionUpdates,
                            canonicalExtraPriceUpdates,
                          });
                          if (res) setInjectSummary(res);
                        }}
                        className={`flex-1 py-2.5 px-3 text-[11.5px] font-bold rounded-lg transition-colors cursor-pointer disabled:opacity-40 ${
                          isDarkMode ? 'bg-white text-zinc-950 hover:bg-zinc-200' : 'bg-[#18181b] text-white hover:bg-[#27272a]'
                        }`}
                      >
                        Inyectar aprobados ({approvedPriceCount} SKUs{approvedOptionCount > 0 ? ` + ${approvedOptionCount} opc.` : ''})
                      </button>

                      {canUndoInject && onUndoInject && (
                        <button
                          type="button"
                          onClick={() => {
                            if (onUndoInject()) setInjectSummary(null);
                          }}
                          className={`px-3 py-2 text-[10.5px] font-semibold rounded-lg border flex items-center gap-1 transition-colors cursor-pointer ${
                            isDarkMode ? 'border-white/20 text-zinc-200 hover:bg-white/10' : 'border-slate-300 text-slate-800 hover:bg-slate-100'
                          }`}
                        >
                          <Undo2 className="w-3.5 h-3.5" />
                          Deshacer
                        </button>
                      )}
                    </div>

                    {injectSummary && (
                      <div className={`p-2.5 rounded-lg border text-[10.5px] leading-snug ${isDarkMode ? 'bg-white/[0.04] border-white/20 text-zinc-200' : 'bg-slate-100 border-slate-300 text-slate-800'}`}>
                        Inyección completada en la matriz base: <strong>{injectSummary.updatedRows}</strong> productos actualizados (
                        <strong>{injectSummary.updatedListPriceCount}</strong> List Price, <strong>{injectSummary.updatedOptionPriceCount}</strong> Option Prices
                        {injectSummary.protectedZeroCells > 0 ? `, ${injectSummary.protectedZeroCells} celdas $0 protegidas` : ''}).
                      </div>
                    )}

                    <p className={`text-[10px] leading-relaxed pt-1 border-t ${isDarkMode ? 'border-white/10 text-zinc-400' : 'border-slate-200 text-slate-500'}`}>
                      <strong>Siguiente paso del flujo CET:</strong> este botón actualiza únicamente tu <strong>matriz base</strong> (<span className="font-mono">Export Data Client</span>). Después de verificarla allí, podrás inyectar definitivamente todos estos cambios al <strong>archivo XML final</strong>.
                    </p>
                  </div>
                </section>
              )}
            </div>
          );
        })()}
      </div>

      {/* Modal de Soporte Servex Copilot / GLYNNE */}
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
                    <img src="/servex_qr.jpg" alt="Servex Copilot Support QR" className="w-28 h-28 object-contain rounded" />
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
                        href={`mailto:gateway@axglynne.com?subject=${encodeURIComponent(`Servex Copilot Support - ${catalogName || 'Price List Matcher'}`)}`}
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
});

export default PriceListMatcherPanel;
