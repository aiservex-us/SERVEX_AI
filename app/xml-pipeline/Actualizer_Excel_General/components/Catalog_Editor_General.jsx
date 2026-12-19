'use client';

import React, { useState, useEffect, useMemo, useRef, useCallback, useDeferredValue } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  supabase,
  resolveStorageContent,
  uploadToCatalogsStorage,
  upsertGeneralProcessRecord,
  getActiveTenantKey,
  getActiveTenantKeySync,
  getAuthHeaders,
  getActiveProcessHistoryIdSync,
  syncCatalogDraftToHistory
} from '@/app/lib/supabaseClient';
import { recordClientAction } from '@/app/lib/trackingClient';
import { vaultSet, vaultGet } from '@/app/lib/localVault';
import {
  RefreshCw,
  Search,
  CheckCircle2,
  AlertCircle,
  RotateCcw,
  Plus,
  Trash2,
  Undo2,
  Sparkles,
  ArrowLeft,
  Save,
  SlidersHorizontal,
  Layers,
  Check,
  Copy,
  X,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  FileSpreadsheet,
  Zap,
  Filter,
  Tag,
  Paperclip,
  Mic,
  HelpCircle,
  SendHorizonal,
  Square,
  Download,
  Play
} from 'lucide-react';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import AlysaWordmark from '@/app/xml-pipeline/Actualizer_XML_General/components/comparePDF/REPORT/components/AlysaWordmark';
import PriceListMatcherPanel from './PriceListMatcherPanel';
import { applyExcelVisualStyling } from './XML_Results_General.jsx';
import { parseXmlToCatalogMatrix, isBasePriceColumn } from '@/app/lib/xmlMatrixParser';
import {
  compileMatrixCodeModePlan,
  executeMatrixCodeModePlan,
  extractModelNameFamily,
  normalizeModelPhrase
} from '@/app/lib/matrixCodeModeEngine';

const BASE_HEADERS = ["Model #", "List Price", "Weight", "Classic/ Premium", "Model Name"];

// Sanitizador de texto: Elimina completamente cualquier emoji o pictograma del chat
const stripEmojis = (str) => {
  if (!str) return '';
  return String(str)
    .replace(
      /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B50}\u{200D}\u{FE0F}]/gu,
      ''
    )
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
};

export const PRODUCT_TYPOLOGY_RULES = [
  {
    key: 'Sillas',
    label: 'Sillas',
    matchRegex: /(chair|chairs|seating|seat|seats|task chair|guest chair|stacker|stacking|side chair|armchair|silla|sillas|asiento|asientos|sillón|sillon|sillones)/i,
    queryKeywords: ['silla', 'sillas', 'chair', 'chairs', 'seating', 'seat', 'asiento', 'asientos', 'sillon', 'sillones', 'sillón']
  },
  {
    key: 'Mesas',
    label: 'Mesas',
    matchRegex: /(table|tables|mesa|mesas|conference table|meeting table|coffee table|side table|dining table|mesa redonda|mesa rectangular|occasional table)/i,
    queryKeywords: ['mesa', 'mesas', 'table', 'tables', 'conferencia', 'conference']
  },
  {
    key: 'Escritorios',
    label: 'Escritorios',
    matchRegex: /(desk|desks|workstation|workstations|credenza|credenzas|escritorio|escritorios|puesto de trabajo)/i,
    queryKeywords: ['escritorio', 'escritorios', 'desk', 'desks', 'workstation', 'workstations', 'credenza']
  },
  {
    key: 'Almacenamiento',
    label: 'Almacenamiento',
    matchRegex: /(storage|cabinet|cabinets|pedestal|pedestals|bookcase|bookcases|file|filing|lateral|locker|lockers|wardrobe|almacenamiento|archivero|archiveros|gabinete|gabinetes|armario|armarios|cajonera|cajoneras)/i,
    queryKeywords: ['almacenamiento', 'archivo', 'archivos', 'archivero', 'archiveros', 'storage', 'cabinet', 'cabinets', 'file', 'pedestal', 'gabinete', 'locker', 'lockers', 'armario']
  },
  {
    key: 'Lounge / Sofás',
    label: 'Lounge / Sofás',
    matchRegex: /(lounge|lounges|sofa|sofas|sofá|sofás|settee|settees|ottoman|ottomans|couch|couchs|puff|puffs|modular seating)/i,
    queryKeywords: ['sofa', 'sofas', 'sofá', 'sofás', 'lounge', 'lounges', 'settee', 'ottoman', 'puff', 'couch']
  },
  {
    key: 'Taburetes',
    label: 'Taburetes',
    matchRegex: /(stool|stools|taburete|taburetes|barstool|barstools|counter stool)/i,
    queryKeywords: ['taburete', 'taburetes', 'stool', 'stools', 'barstool']
  },
  {
    key: 'Bancas',
    label: 'Bancas',
    matchRegex: /(bench|benches|benching|banca|bancas|banqueta|banquetas)/i,
    queryKeywords: ['banca', 'bancas', 'bench', 'benches', 'banqueta']
  },
  {
    key: 'Accesorios & Paneles',
    label: 'Accesorios & Paneles',
    matchRegex: /(panel|panels|screen|screens|divider|dividers|pantalla|pantallas|divisor|divisores|accessory|accessories|accesorio|accesorios)/i,
    queryKeywords: ['panel', 'paneles', 'pantalla', 'pantallas', 'screen', 'screens', 'divisor', 'accesorio', 'accesorios']
  }
];

export const getProductTypology = (modelName = '', sku = '') => {
  const text = `${modelName} ${sku}`.toLowerCase();
  
  if (/(stool|stools|taburete|taburetes|barstool|barstools)/i.test(text)) {
    return 'Taburetes';
  }
  if (/(banca|bancas|banqueta|banquetas)/i.test(text) || (/\bbench\b/i.test(text) && !/\bdesk\b/i.test(text))) {
    return 'Bancas';
  }
  
  for (const rule of PRODUCT_TYPOLOGY_RULES) {
    if (rule.matchRegex.test(text)) {
      return rule.key;
    }
  }
  return 'Otros';
};

export const matchTypologiesForQuery = (query = '') => {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const matched = [];
  for (const rule of PRODUCT_TYPOLOGY_RULES) {
    if (rule.queryKeywords.some((kw) => kw === q || q.startsWith(`${kw} `) || q.endsWith(` ${kw}`))) {
      matched.push(rule.key);
    }
  }
  return matched;
};

export default function CatalogEditorGeneral({ isDarkMode = true, onBack, onRunComparison, initialMatcherPayload = null }) {
  const [headers, setHeaders] = useState(BASE_HEADERS);
  const [baseRows, setBaseRows] = useState([]);
  const [editRows, setEditRows] = useState([]);
  const [deletedSkus, setDeletedSkus] = useState(() => new Set());
  const [catalogName, setCatalogName] = useState('Catalog');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [syncStatus, setSyncStatus] = useState('synced'); // 'synced' | 'saving' | 'error'
  const [lastSavedTime, setLastSavedTime] = useState('');
  const [isRunningAudit, setIsRunningAudit] = useState(false);

  // Filtros y virtualización de scroll continuo
  const [searchTerm, setSearchTerm] = useState('');
  const deferredSearchTerm = useDeferredValue(searchTerm);
  const [filterMode, setFilterMode] = useState('all'); // 'all' | 'modified' | 'new_deleted' | 'pricelist_matches'
  const [priceListMatchedSkuSet, setPriceListMatchedSkuSet] = useState(null);
  const preInjectRowsRef = useRef(null);
  const [canUndoPriceListInject, setCanUndoPriceListInject] = useState(false);
  const tableScrollRef = useRef(null);
  const scrollRafRef = useRef(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(650);
  const ROW_HEIGHT = 29;
  const OVERSCAN = 18;

  // Edición inline de celda: { rowIdx, colKey }
  const [activeCell, setActiveCell] = useState(null);
  const [cellDraft, setCellDraft] = useState('');
  const cellInputRef = useRef(null);
  const [copiedSkuKey, setCopiedSkuKey] = useState(null);
  const copySkuTimerRef = useRef(null);

  const handleCopySku = useCallback((skuValue, rowKey, e) => {
    if (e) e.stopPropagation();
    const text = String(skuValue || '').trim();
    if (!text) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text);
      } else if (typeof document !== 'undefined') {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedSkuKey(rowKey);
      if (copySkuTimerRef.current) clearTimeout(copySkuTimerRef.current);
      copySkuTimerRef.current = setTimeout(() => {
        setCopiedSkuKey(null);
      }, 1400);
    } catch (_) {}
  }, []);

  useEffect(() => {
    return () => {
      if (copySkuTimerRef.current) clearTimeout(copySkuTimerRef.current);
      if (mcpAbortControllerRef.current) mcpAbortControllerRef.current.abort();
    };
  }, []);

  // Herramienta de edición masiva (Bulk Edit)
  const [showBulkBar, setShowBulkBar] = useState(false);
  const [bulkColumn, setBulkColumn] = useState('List Price');
  const [bulkMode, setBulkMode] = useState('percent'); // 'percent' | 'add' | 'set'
  const [bulkValue, setBulkValue] = useState('');
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [chatInputUi, setChatInputUi] = useState('');
  const [chatMessages, setChatMessages] = useState([]);
  const [isMcpThinking, setIsMcpThinking] = useState(false);
  const [rightPanelMode, setRightPanelMode] = useState('matcher'); // 'matcher' | 'chat'
  const [mcpActiveSkuFilter, setMcpActiveSkuFilter] = useState(null);
  const [selectedFamilyFilter, setSelectedFamilyFilter] = useState('');
  const [selectedTypologyFilter, setSelectedTypologyFilter] = useState('');
  const [showSlashMenu, setShowSlashMenu] = useState(false);
  const [expandedSlashCategory, setExpandedSlashCategory] = useState(null);
  const chatScrollEndRef = useRef(null);
  const mcpAbortControllerRef = useRef(null);
  const lastFilteredSkusRef = useRef([]);
  const lastSyncedCsvRef = useRef('');

  // Ancho redimensionable del panel de chat (18vw a 50vw máx)
  const [chatWidthPercent, setChatWidthPercent] = useState(28);
  const [isResizingChat, setIsResizingChat] = useState(false);
  const [isLgScreen, setIsLgScreen] = useState(true);
  const isResizingRef = useRef(false);
  const splitContainerRef = useRef(null);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = sessionStorage.getItem('matrix_editor_chat_width_pct');
        if (saved) {
          const val = parseFloat(saved);
          if (!Number.isNaN(val) && val >= 18 && val <= 50) {
            setChatWidthPercent(val);
          }
        }
      } catch (_) {}

      const checkScreen = () => {
        setIsLgScreen(window.innerWidth >= 1024);
      };
      checkScreen();
      window.addEventListener('resize', checkScreen);
      return () => window.removeEventListener('resize', checkScreen);
    }
  }, []);

  const handleStartResize = useCallback((e) => {
    e.preventDefault();
    setIsResizingChat(true);
    isResizingRef.current = true;
    if (typeof document !== 'undefined') {
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
    }

    const handleMouseMove = (moveEvent) => {
      if (!isResizingRef.current) return;
      const container = splitContainerRef.current;
      if (!container) return;

      const rect = container.getBoundingClientRect();
      const rawWidthPx = rect.right - moveEvent.clientX;
      let newPct = (rawWidthPx / rect.width) * 100;

      // Limitar entre 18% mínimo y 50% (50vw) máximo
      if (newPct < 18) newPct = 18;
      if (newPct > 50) newPct = 50;

      setChatWidthPercent(newPct);
    };

    const handleMouseUp = () => {
      isResizingRef.current = false;
      setIsResizingChat(false);
      if (typeof document !== 'undefined') {
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
      }
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);

      setChatWidthPercent((curr) => {
        try {
          sessionStorage.setItem('matrix_editor_chat_width_pct', String(curr.toFixed(1)));
        } catch (_) {}
        return curr;
      });
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  }, []);

  const handleResetResize = useCallback(() => {
    setChatWidthPercent(28);
    try {
      sessionStorage.setItem('matrix_editor_chat_width_pct', '28');
    } catch (_) {}
  }, []);

  const apiURL =
    process.env.NEXT_PUBLIC_API_URL ||
    process.env.NEXT_PUBLIC_BACKEND_URL ||
    'https://servex-ai-back.onrender.com';

  const saveTimerRef = useRef(null);
  const baseCsvRawRef = useRef('');
  const headersRef = useRef(BASE_HEADERS);
  const deletedSkusRef = useRef(new Set());
  const editRowsRef = useRef([]);

  useEffect(() => {
    headersRef.current = headers;
  }, [headers]);

  useEffect(() => {
    deletedSkusRef.current = deletedSkus;
  }, [deletedSkus]);

  useEffect(() => {
    editRowsRef.current = editRows;
  }, [editRows]);

  // Mapa rápido del catálogo original (csv_raw) por Model #
  const baseRowMap = useMemo(() => {
    const map = new Map();
    baseRows.forEach((r) => {
      const sku = String(r['Model #'] || '').trim();
      if (sku) map.set(sku, r);
    });
    return map;
  }, [baseRows]);

  const normalizeVal = (val, colKey) => {
    if (val === undefined || val === null) return '';
    const str = String(val).trim();
    if (!BASE_HEADERS.includes(colKey) && (str === '0' || str === '0.0' || str === '0.00')) {
      return '';
    }
    return str;
  };

  const isCellModified = useCallback(
    (row, colKey) => {
      if (row._isNewRow) return true;
      const sku = String(row['Model #'] || '').trim();
      const baseRow = baseRowMap.get(sku);
      if (!baseRow) return true;
      const curVal = normalizeVal(row[colKey], colKey);
      const origVal = normalizeVal(baseRow[colKey], colKey);
      if (curVal === origVal) return false;
      const curNum = Number(curVal);
      const origNum = Number(origVal);
      if (curVal !== '' && origVal !== '' && !Number.isNaN(curNum) && !Number.isNaN(origNum)) {
        return Math.abs(curNum - origNum) > 0.0001;
      }
      return true;
    },
    [baseRowMap]
  );

  // Métricas en tiempo real de cambios en csv_edit_raw vs csv_raw
  const diffMetrics = useMemo(() => {
    let modifiedCellsCount = 0;
    let modifiedRowsCount = 0;
    let newProductsCount = 0;
    const modifiedSkuSet = new Set();

    editRows.forEach((row) => {
      const sku = String(row['Model #'] || '').trim();
      if (deletedSkus.has(sku)) return;
      if (row._isNewRow || !baseRowMap.has(sku)) {
        newProductsCount++;
        modifiedSkuSet.add(sku);
        return;
      }
      let rowHasChange = false;
      headers.forEach((h) => {
        if (h === 'Model #') return;
        if (isCellModified(row, h)) {
          modifiedCellsCount++;
          rowHasChange = true;
        }
      });
      if (rowHasChange) {
        modifiedRowsCount++;
        modifiedSkuSet.add(sku);
      }
    });

    const deletedCount = deletedSkus.size;
    const totalChanges = modifiedCellsCount + newProductsCount + deletedCount;

    return {
      modifiedCellsCount,
      modifiedRowsCount,
      newProductsCount,
      deletedCount,
      totalChanges,
      modifiedSkuSet
    };
  }, [editRows, headers, baseRowMap, deletedSkus, isCellModified]);

  const diffChangesCountRef = useRef(0);
  useEffect(() => {
    diffChangesCountRef.current = diffMetrics.totalChanges;
  }, [diffMetrics.totalChanges]);

  // Estado y resumen determinista (0ms) del modal de pre-revisión antes de lanzar /executeProcess
  const [showComparisonConfirm, setShowComparisonConfirm] = useState(false);

  useEffect(() => {
    if (!showComparisonConfirm) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setShowComparisonConfirm(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showComparisonConfirm]);

  const preComparisonSummary = useMemo(() => {
    if (!showComparisonConfirm) return null;

    const listPriceSkus = new Set();
    let listPriceCells = 0;
    const optionMap = new Map(); // colName -> { count, skus }
    const optionProductsSet = new Set();
    let optionCellsCount = 0;
    const metadataMap = new Map(); // colName -> count
    const addedSkus = [];
    const deletedSkusList = Array.from(deletedSkus);
    const modifiedProductsSet = new Set();

    editRows.forEach((row) => {
      const sku = String(row['Model #'] || '').trim();
      if (!sku || deletedSkus.has(sku)) return;
      if (row._isNewRow || !baseRowMap.has(sku)) {
        addedSkus.push(sku);
        return;
      }

      headers.forEach((h) => {
        if (h === 'Model #') return;
        if (!isCellModified(row, h)) return;

        modifiedProductsSet.add(sku);
        if (isBasePriceColumn(h)) {
          listPriceCells++;
          listPriceSkus.add(sku);
        } else if (!BASE_HEADERS.includes(h)) {
          optionCellsCount++;
          optionProductsSet.add(sku);
          const prev = optionMap.get(h) || { col: h, count: 0, skus: [] };
          prev.count += 1;
          if (prev.skus.length < 5) prev.skus.push(sku);
          optionMap.set(h, prev);
        } else {
          metadataMap.set(h, (metadataMap.get(h) || 0) + 1);
        }
      });
    });

    const optionBreakdown = Array.from(optionMap.values()).sort((a, b) => b.count - a.count);
    const metadataBreakdown = Array.from(metadataMap.entries()).map(([col, count]) => ({ col, count }));
    const totalChanges = listPriceCells + optionCellsCount + metadataBreakdown.reduce((a, m) => a + m.count, 0) + addedSkus.length + deletedSkusList.length;

    // Construcción de mensaje plantilla claro y humano en español
    const parts = [];
    if (listPriceSkus.size > 0) {
      parts.push(
        `actualizaste el List Price en ${listPriceSkus.size} ${listPriceSkus.size === 1 ? 'producto' : 'productos'}`
      );
    }
    if (optionBreakdown.length > 0) {
      const topOpts = optionBreakdown
        .slice(0, 4)
        .map((o) => `${o.col} (${o.count} ${o.count === 1 ? 'producto' : 'productos'})`)
        .join(', ');
      const extraOpts = optionBreakdown.length > 4 ? ` y ${optionBreakdown.length - 4} opciones más` : '';
      parts.push(
        `modificaste precios de opción en ${optionProductsSet.size} ${optionProductsSet.size === 1 ? 'producto' : 'productos'} [${topOpts}${extraOpts}]`
      );
    }
    if (metadataBreakdown.length > 0) {
      const metaText = metadataBreakdown.map((m) => `${m.col} (${m.count})`).join(', ');
      parts.push(`editaste atributos de catálogo (${metaText})`);
    }
    if (addedSkus.length > 0) {
      parts.push(
        `agregaste ${addedSkus.length} ${addedSkus.length === 1 ? 'producto nuevo' : 'productos nuevos'}`
      );
    }
    if (deletedSkusList.length > 0) {
      parts.push(
        `eliminaste ${deletedSkusList.length} ${deletedSkusList.length === 1 ? 'elemento' : 'elementos'}`
      );
    }

    let narrative = '';
    if (parts.length === 0) {
      narrative = `No se detectaron modificaciones pendientes respecto a la matriz base de ${catalogName || 'este catálogo'}. Si continúas, la comparación verificará que ambas matrices se encuentren sincronizadas.`;
    } else if (parts.length === 1) {
      narrative = `Antes de ejecutar la comparación real sobre ${catalogName || 'este catálogo'}, confirma tu revisión: ${parts[0]}.`;
    } else {
      const lastPart = parts.pop();
      narrative = `Antes de ejecutar la comparación real sobre ${catalogName || 'este catálogo'}, confirma tu revisión: ${parts.join(', ')} y ${lastPart}.`;
    }

    return {
      listPriceCount: listPriceSkus.size,
      listPriceCells,
      optionProductsCount: optionProductsSet.size,
      optionCellsCount,
      optionBreakdown,
      metadataBreakdown,
      addedSkus,
      deletedSkusList,
      modifiedProductsCount: modifiedProductsSet.size,
      totalChanges,
      narrative
    };
  }, [showComparisonConfirm, editRows, deletedSkus, baseRowMap, headers, isCellModified, catalogName]);

  // Serializar editRows activos a formato CSV (; delimiter) para csv_edit_raw
  const serializeRowsToCsv = useCallback(
    (rowsToSerialize, activeDeletedSkus = deletedSkusRef.current, cols = headersRef.current) => {
      const cleanList = rowsToSerialize
        .filter((r) => {
          const sku = String(r['Model #'] || '').trim();
          return sku && !activeDeletedSkus.has(sku);
        })
        .map((r) => {
          const obj = {};
          cols.forEach((h) => {
            const val = r[h];
            if (!BASE_HEADERS.includes(h)) {
              obj[h] = val !== undefined && val !== null && val !== '' && Number(val) > 0 ? val : '';
            } else if (h === 'List Price') {
              obj[h] = val !== undefined && val !== null && val !== '' && Number(val) > 0 ? val : '';
            } else {
              obj[h] = val !== undefined && val !== null ? val : '';
            }
          });
          return obj;
        });

      return Papa.unparse(cleanList, {
        columns: cols,
        delimiter: ';'
      });
    },
    []
  );

  // Persistir csv_edit_raw directamente en la columna csv_edit_raw de ClientsSERVEX_General_Procces y en memoria local
  const persistCsvEditRaw = useCallback(
    async (rowsSnapshot, deletedSnapshot = deletedSkusRef.current, colsSnapshot = headersRef.current, immediate = false) => {
      const csvString = serializeRowsToCsv(rowsSnapshot, deletedSnapshot, colsSnapshot);
      if (!csvString) return '';

      const tenantKey = getActiveTenantKeySync();

      if (typeof window !== 'undefined') {
        // Persistir siempre de forma asíncrona en IndexedDB y diferir escritura en WebStorage para no bloquear el hilo UI
        vaultSet(`csv_edit_raw_${tenantKey}`, csvString).catch(() => {});
        const scheduleWrite = window.requestIdleCallback || ((cb) => setTimeout(cb, 0));
        scheduleWrite(() => {
          try {
            if (csvString.length < 250_000) {
              sessionStorage.setItem('csv_edit_raw', csvString);
              localStorage.setItem(`csv_edit_raw_${tenantKey}`, csvString);
            } else {
              sessionStorage.removeItem('csv_edit_raw');
              localStorage.removeItem(`csv_edit_raw_${tenantKey}`);
            }
          } catch (_) {}
        });
      }

      const runCloudSave = async () => {
        setSyncStatus('saving');
        try {
          const resolvedTenant = await getActiveTenantKey();
          const activeHistId = getActiveProcessHistoryIdSync();
          let csvValueToPersist = csvString;

          // Aislar el archivo en Storage por catálogo (proc_{id}) para que ningún catálogo sobreescriba a otro
          const shouldUploadToBucket = activeHistId ? csvString.length > 12_000 : csvString.length > 200_000;
          if (shouldUploadToBucket) {
            const storagePath = activeHistId
              ? `history/${resolvedTenant}/proc_${activeHistId}/csv_edit_live.csv`
              : `csv_matrices/${resolvedTenant}/csv_edit_live.csv`;
            const stgUrl = await uploadToCatalogsStorage(
              csvString,
              storagePath,
              'text/csv'
            );
            if (stgUrl) {
              csvValueToPersist = `[STORAGE_URL]: ${stgUrl}?v=${Date.now()}`;
            }
          }

          await supabase
            .from('ClientsSERVEX_General_Procces')
            .update({ csv_edit_raw: csvValueToPersist })
            .eq('company_name', resolvedTenant);

          // Sincronización ligera hacia la fila del catálogo en la Biblioteca (ClientsSERVEX_Process_History)
          if (activeHistId) {
            syncCatalogDraftToHistory(csvValueToPersist, {
              companyName: resolvedTenant,
              historyId: activeHistId,
              draftChangesCount: diffChangesCountRef.current
            }).catch(() => {});
          }

          setSyncStatus('synced');
          setLastSavedTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
        } catch (err) {
          console.warn('⚠️ Advertencia guardando csv_edit_raw en Supabase:', err);
          setSyncStatus('synced');
        }
      };

      if (immediate) {
        if (saveTimerRef.current) {
          clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        await runCloudSave();
      } else {
        setSyncStatus('saving');
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        saveTimerRef.current = setTimeout(() => {
          saveTimerRef.current = null;
          runCloudSave();
        }, 900);
      }

      return csvString;
    },
    [serializeRowsToCsv]
  );

  const sanitizeParsedRows = (rawRows, cols) => {
    return (rawRows || []).map((r) => {
      const clean = {};
      cols.forEach((h) => {
        const v = r[h];
        if (!BASE_HEADERS.includes(h)) {
          clean[h] = v !== undefined && v !== null && v !== '' && Number(v) > 0 ? v : '';
        } else if (h === 'List Price') {
          clean[h] = v !== undefined && v !== null && v !== '' && Number(v) > 0 ? v : '';
        } else {
          clean[h] = v !== undefined && v !== null ? v : '';
        }
      });
      return clean;
    });
  };

  // Parser auxiliar unificado con caché en memoria para convertir catálogo XML nativo a CSV si no se ha generado csv_raw previamente
  const parseCatalogXmlToCsv = (rawXmlStr) => {
    if (!rawXmlStr) return '';
    const parsed = parseXmlToCatalogMatrix(rawXmlStr, { includeCsvString: true });
    return parsed?.csvString || '';
  };

  // Inicializar editor cargando csv_raw y copiando/sincronizando en csv_edit_raw de ClientsSERVEX_General_Procces
  const loadEditorData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      let rawBaseCsv = '';
      let rawEditCsv = '';
      let detectedName = 'Catalog';
      let hasEditInDb = false;

      try {
        const tenantKey = await getActiveTenantKey();
        let dbRecord = null;
        const { data: rowMatch } = await supabase
          .from('ClientsSERVEX_General_Procces')
          .select('csv_raw, csv_edit_raw, csv_new_raw, xml_name, file_name, XM_CET_import, xml_raw')
          .eq('company_name', tenantKey)
          .order('id', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (rowMatch) {
          dbRecord = rowMatch;
        }

        if (dbRecord) {
          detectedName = (dbRecord.xml_name || dbRecord.file_name || 'Catalog').replace(/\.xml$/i, '').trim();
          if (dbRecord.csv_raw && String(dbRecord.csv_raw).trim()) {
            rawBaseCsv = await resolveStorageContent(dbRecord.csv_raw);
          }
          const dbEditSource =
            (dbRecord.csv_edit_raw && String(dbRecord.csv_edit_raw).trim() ? dbRecord.csv_edit_raw : '') ||
            (dbRecord.csv_new_raw && String(dbRecord.csv_new_raw).trim() ? dbRecord.csv_new_raw : '');
          if (dbEditSource) {
            rawEditCsv = await resolveStorageContent(dbEditSource);
            hasEditInDb = true;
          } else {
            // Respaldo: si el registro activo no tiene borrador, verificar el historial vinculado de la biblioteca
            const activeHistId = getActiveProcessHistoryIdSync();
            if (activeHistId) {
              const { data: histRow } = await supabase
                .from('ClientsSERVEX_Process_History')
                .select('csv_edit_raw, csv_new_raw')
                .eq('id', activeHistId)
                .maybeSingle();

              const histEditSource =
                (histRow?.csv_edit_raw && String(histRow.csv_edit_raw).trim() ? histRow.csv_edit_raw : '') ||
                (histRow?.csv_new_raw && String(histRow.csv_new_raw).trim() ? histRow.csv_new_raw : '');
              if (histEditSource) {
                rawEditCsv = await resolveStorageContent(histEditSource);
                hasEditInDb = true;
              }
            }
          }
          if (!rawBaseCsv && !rawEditCsv && (dbRecord.XM_CET_import || dbRecord.xml_raw)) {
            const rawXml = await resolveStorageContent(dbRecord.XM_CET_import || dbRecord.xml_raw);
            if (rawXml && rawXml.trim().startsWith('<')) {
              const parsedXmlCsv = parseCatalogXmlToCsv(rawXml);
              if (parsedXmlCsv) {
                rawBaseCsv = parsedXmlCsv;
                rawEditCsv = parsedXmlCsv;
                upsertGeneralProcessRecord(
                  {
                    company_name: tenantKey,
                    csv_raw: parsedXmlCsv,
                    csv_edit_raw: parsedXmlCsv
                  },
                  tenantKey
                ).catch(() => {});
              }
            }
          }
        }
      } catch (_) {}

      if (!rawBaseCsv && typeof window !== 'undefined') {
        const localBase = sessionStorage.getItem('csv_raw') || '';
        rawBaseCsv = localBase ? await resolveStorageContent(localBase) : '';
      }
      if (!rawEditCsv && typeof window !== 'undefined') {
        const tKeySync = getActiveTenantKeySync();
        const localEdit =
          sessionStorage.getItem('csv_edit_raw') ||
          localStorage.getItem(`csv_edit_raw_${tKeySync}`) ||
          (await vaultGet(`csv_edit_raw_${tKeySync}`)) ||
          '';
        rawEditCsv = localEdit ? await resolveStorageContent(localEdit) : '';
      }

      if (!rawBaseCsv && rawEditCsv) {
        rawBaseCsv = rawEditCsv;
      }
      if (!rawEditCsv && rawBaseCsv) {
        rawEditCsv = rawBaseCsv;
      }

      setCatalogName(detectedName);

      if (!rawBaseCsv || !rawBaseCsv.trim()) {
        throw new Error('No se encontró catálogo procesado. Asegúrate de haber cargado el catálogo XML en el proceso.');
      }

      baseCsvRawRef.current = rawBaseCsv;
      const parsedBase = Papa.parse(rawBaseCsv.trim(), { header: true, skipEmptyLines: true });
      const baseCols = parsedBase.meta?.fields || Object.keys(parsedBase.data?.[0] || {});
      const cleanBaseRows = sanitizeParsedRows(parsedBase.data, baseCols);

      headersRef.current = baseCols;
      setHeaders(baseCols);
      setBaseRows(cleanBaseRows);

      // Validar si existe csv_edit_raw coherente con el catálogo actual; si no, copiar csv_raw -> csv_edit_raw
      let shouldCloneFromBase = !rawEditCsv || !rawEditCsv.trim();
      let cleanEditRows = [];

      if (!shouldCloneFromBase) {
        const parsedEdit = Papa.parse(rawEditCsv.trim(), { header: true, skipEmptyLines: true });
        if (parsedEdit.data && parsedEdit.data.length > 0) {
          const baseSkuSet = new Set(cleanBaseRows.map((r) => String(r['Model #'] || '').trim()));
          const commonCount = parsedEdit.data.filter((r) => baseSkuSet.has(String(r['Model #'] || '').trim())).length;
          if (commonCount === 0 && cleanBaseRows.length > 0) {
            shouldCloneFromBase = true;
          } else {
            cleanEditRows = sanitizeParsedRows(parsedEdit.data, baseCols).map((r) => {
              const sku = String(r['Model #'] || '').trim();
              return baseSkuSet.has(sku) ? r : { ...r, _isNewRow: true };
            });
          }
        } else {
          shouldCloneFromBase = true;
        }
      }

      if (shouldCloneFromBase) {
        cleanEditRows = cleanBaseRows.map((r) => ({ ...r }));
        const emptySet = new Set();
        deletedSkusRef.current = emptySet;
        setDeletedSkus(emptySet);
        await persistCsvEditRaw(cleanEditRows, emptySet, baseCols, true);
      } else {
        const editSkuSet = new Set(cleanEditRows.map((r) => String(r['Model #'] || '').trim()));
        const restoredDeleted = new Set();
        const mergedRows = [...cleanEditRows];
        cleanBaseRows.forEach((bRow) => {
          const sku = String(bRow['Model #'] || '').trim();
          if (sku && !editSkuSet.has(sku)) {
            restoredDeleted.add(sku);
            mergedRows.push({ ...bRow });
          }
        });
        deletedSkusRef.current = restoredDeleted;
        setDeletedSkus(restoredDeleted);
        cleanEditRows = mergedRows;
        if (!hasEditInDb) {
          await persistCsvEditRaw(cleanEditRows, restoredDeleted, baseCols, true);
        } else {
          setLastSavedTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
        }
      }

      editRowsRef.current = cleanEditRows;
      setEditRows(cleanEditRows);
      setLoading(false);
    } catch (err) {
      console.error('Error cargando el Editor de Catálogo:', err);
      setError(err.message || 'No se pudo cargar la matriz editable.');
      setLoading(false);
    }
  }, [persistCsvEditRaw]);

  useEffect(() => {
    loadEditorData();
    const handleCatalogSwitch = () => {
      loadEditorData();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('activeCatalogChanged', handleCatalogSwitch);
    }
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      if (typeof window !== 'undefined') {
        window.removeEventListener('activeCatalogChanged', handleCatalogSwitch);
      }
    };
  }, [loadEditorData]);

  useEffect(() => {
    if (activeCell && cellInputRef.current) {
      cellInputRef.current.focus();
      cellInputRef.current.select();
    }
  }, [activeCell]);

  // Generación reactiva de facetas y filtros MCP inteligentes sobre la matriz activa
  const catalogFacets = useMemo(() => {
    if (!editRows || editRows.length === 0) {
      return {
        options: [],
        familias: [],
        precios: [],
        categorias: [],
        calidad: []
      };
    }

    // Columnas dinámicas de recargo comercial del XML (todas aquellas fuera de los 5 campos fijos)
    const optionCols = headers.filter(
      (h) => !BASE_HEADERS.includes(h) && !h.startsWith('_')
    );

    const activeRows = editRows.filter((r) => {
      const sku = String(r['Model #'] || '').trim();
      return sku && !deletedSkus.has(sku);
    });

    const parsedRows = activeRows.map((r) => {
      const sku = String(r['Model #'] || '').trim();
      const price = parseFloat(String(r['List Price'] || '').replace(/[^0-9.-]/g, '')) || 0;
      const weight = parseFloat(String(r['Weight'] || '').replace(/[^0-9.-]/g, '')) || 0;
      const cat = String(r['Classic/ Premium'] || '').trim();
      const modelName = String(r['Model Name'] || '').trim();

      const activeOpts = [];
      optionCols.forEach((col) => {
        const val = parseFloat(String(r[col] || '').replace(/[^0-9.-]/g, ''));
        if (!isNaN(val) && val > 0) {
          activeOpts.push({ col, val });
        }
      });

      // Extracción determinista de la Familia XML a partir de Col #1 Model #
      let skuFamily = 'GENERAL';
      const cleanSku = sku.toUpperCase();
      if (cleanSku.includes('-')) {
        const parts = cleanSku.split('-');
        if (parts[0].length <= 3 && parts.length > 1 && parts[1].length <= 3 && !/^\d+$/.test(parts[1])) {
          skuFamily = `${parts[0]}-${parts[1]}`;
        } else {
          skuFamily = parts[0];
        }
      } else {
        const match = cleanSku.match(/^([A-Z0-9]{2,8})/);
        if (match) skuFamily = match[1];
      }

      const pType = getProductTypology(modelName, sku);

      return {
        sku,
        skuFamily,
        price,
        weight,
        cat,
        modelName,
        pType,
        optsCount: activeOpts.length,
        activeOpts
      };
    });

    // 1. OPCIONES DE PRECIO EDITABLES DEL CATÁLOGO XML (Columnas dinámicas de recargo comercial activo)
    const optionsFilters = [];

    optionCols.forEach((colName) => {
      const matchingRows = parsedRows.filter((r) => r.activeOpts.some((o) => o.col === colName));
      if (matchingRows.length === 0) return;

      const colSkus = matchingRows.map((r) => r.sku);
      const vals = [];
      matchingRows.forEach((r) => {
        const item = r.activeOpts.find((o) => o.col === colName);
        if (item && item.val > 0) vals.push(item.val);
      });
      vals.sort((a, b) => a - b);
      const minUp = vals.length > 0 ? vals[0] : 0;
      const maxUp = vals.length > 0 ? vals[vals.length - 1] : 0;
      const rangeText = vals.length === 0
        ? ''
        : minUp === maxUp
          ? `+$${minUp % 1 === 0 ? minUp.toFixed(0) : minUp.toFixed(2)}`
          : `+$${minUp.toFixed(0)}–$${maxUp.toFixed(0)}`;

      optionsFilters.push({
        id: `opt-dyn-${colName}`,
        label: colName,
        targetCol: colName,
        prompt: `Filter products with option "${colName}"`,
        skus: colSkus,
        badge: `${colSkus.length} SKUs${rangeText ? ` · ${rangeText}` : ''}`,
        toolCall: {
          name: 'mcp::csv_edit_matrix.advanced_filter',
          parameters: {
            option_col: colName,
            options_any: [colName]
          }
        }
      });
    });

    // 2. TIPOLOGÍAS DE PRODUCTO XML (Mesas, Sillas, Escritorios, Almacenamiento, Lounge, etc.)
    const tipologiaGroups = {};
    parsedRows.forEach((r) => {
      const t = r.pType || 'Otros';
      if (!tipologiaGroups[t]) tipologiaGroups[t] = [];
      tipologiaGroups[t].push(r.sku);
    });

    const TIPOLOGIA_ORDER = ['Sillas', 'Mesas', 'Escritorios', 'Almacenamiento', 'Lounge / Sofás', 'Taburetes', 'Bancas', 'Accesorios & Paneles', 'Otros'];
    const tipologiasFilters = Object.entries(tipologiaGroups)
      .sort((a, b) => {
        const idxA = TIPOLOGIA_ORDER.indexOf(a[0]);
        const idxB = TIPOLOGIA_ORDER.indexOf(b[0]);
        if (idxA !== -1 && idxB !== -1) return idxA - idxB;
        if (idxA !== -1) return -1;
        if (idxB !== -1) return 1;
        return b[1].length - a[1].length;
      })
      .map(([tipo, skus]) => ({
        id: `tipo-${tipo}`,
        label: tipo,
        prompt: `Filter typology "${tipo}"`,
        skus,
        badge: `${skus.length} SKUs`,
        toolCall: { name: 'mcp::csv_edit_matrix.filter_by_category', parameters: { category: tipo } }
      }));

    // 3. COLECCIONES / FAMILIAS REALES DE `Model Name` (prioritarias; fallback a prefijo SKU si no hay delimitador)
    const modelFamilyGroups = {};
    const modelFamilySkuPrefixes = {};
    let structuredModelFamilyRows = 0;

    parsedRows.forEach((r) => {
      const extractedColl = extractModelNameFamily(r.modelName, '');
      const isStructured = Boolean(extractedColl);
      if (isStructured) structuredModelFamilyRows++;
      const famKey = isStructured ? extractedColl : (r.skuFamily || 'GENERAL');
      if (!modelFamilyGroups[famKey]) {
        modelFamilyGroups[famKey] = { label: famKey, isModelCollection: isStructured, skus: [] };
        modelFamilySkuPrefixes[famKey] = new Set();
      }
      modelFamilyGroups[famKey].skus.push(r.sku);
      if (r.skuFamily && r.skuFamily !== 'GENERAL') {
        modelFamilySkuPrefixes[famKey].add(r.skuFamily);
      }
    });

    const useModelCollections = structuredModelFamilyRows >= Math.max(2, Math.floor(parsedRows.length * 0.2));
    let familiasFilters = [];

    if (useModelCollections) {
      familiasFilters = Object.values(modelFamilyGroups)
        .sort((a, b) => b.skus.length - a.skus.length)
        .map((grp) => {
          const prefixes = Array.from(modelFamilySkuPrefixes[grp.label] || []).slice(0, 2).join('/');
          return {
            id: `fam-${grp.label}`,
            label: grp.isModelCollection ? grp.label : `Family ${grp.label}`,
            prompt: `Filter ${grp.isModelCollection ? 'collection' : 'family'} "${grp.label}"`,
            skus: grp.skus,
            badge: `${grp.skus.length} SKUs${prefixes && grp.isModelCollection ? ` · ${prefixes}` : ''}`,
            toolCall: grp.isModelCollection
              ? { name: 'mcp::csv_edit_matrix.filter_by_model_name', parameters: { model_families: [grp.label], query: grp.label } }
              : { name: 'mcp::csv_edit_matrix.advanced_filter', parameters: { families: [grp.label], sku_prefix: grp.label.toLowerCase() } }
          };
        });
    } else {
      const familyGroups = {};
      parsedRows.forEach((r) => {
        const fam = r.skuFamily || 'GENERAL';
        if (!familyGroups[fam]) familyGroups[fam] = [];
        familyGroups[fam].push(r.sku);
      });
      familiasFilters = Object.entries(familyGroups)
        .sort((a, b) => b[1].length - a[1].length)
        .map(([fam, skus]) => ({
          id: `fam-${fam}`,
          label: `Family ${fam}`,
          prompt: `Filter family "${fam}"`,
          skus,
          badge: `${skus.length} SKUs`,
          toolCall: { name: 'mcp::csv_edit_matrix.advanced_filter', parameters: { families: [fam], sku_prefix: fam.toLowerCase() } }
        }));
    }

    // 4. AUDITORÍA ESQUEMA XML (Validación contra las 5 columnas base y recargos)
    const sinPrecio = parsedRows.filter((r) => r.price <= 0).map((r) => r.sku);
    const sinPeso = parsedRows.filter((r) => r.weight <= 0).map((r) => r.sku);
    const sinCat = parsedRows.filter((r) => !r.cat).map((r) => r.sku);
    const sinNombre = parsedRows.filter((r) => !r.modelName).map((r) => r.sku);

    const calidadFilters = [
      ...(sinPrecio.length > 0 ? [{
        id: 'audit-price',
        label: 'Missing List Price ($0 or empty)',
        prompt: 'Audit: Products without List Price',
        skus: sinPrecio,
        badge: `${sinPrecio.length} SKUs · Alert`,
        isAudit: true,
        toolCall: { name: 'mcp::csv_edit_matrix.advanced_filter', parameters: { missing: ['price'] } }
      }] : []),
      ...(sinPeso.length > 0 ? [{
        id: 'audit-weight',
        label: 'Missing registered weight (Weight)',
        prompt: 'Audit: Products without Weight',
        skus: sinPeso,
        badge: `${sinPeso.length} SKUs · Alert`,
        isAudit: true,
        toolCall: { name: 'mcp::csv_edit_matrix.advanced_filter', parameters: { missing: ['weight'] } }
      }] : []),
      ...(sinCat.length > 0 ? [{
        id: 'audit-cat',
        label: 'Missing tier / commercial category',
        prompt: 'Audit: Products without Classic/ Premium',
        skus: sinCat,
        badge: `${sinCat.length} SKUs · Alert`,
        isAudit: true,
        toolCall: { name: 'mcp::csv_edit_matrix.advanced_filter', parameters: { missing: ['category'] } }
      }] : []),
      ...(sinNombre.length > 0 ? [{
        id: 'audit-name',
        label: 'Missing Model Name / Description',
        prompt: 'Audit: Products without Model Name',
        skus: sinNombre,
        badge: `${sinNombre.length} SKUs · Alert`,
        isAudit: true,
        toolCall: { name: 'mcp::csv_edit_matrix.advanced_filter', parameters: { missing: ['name'] } }
      }] : [])
    ];

    return {
      tipologias: tipologiasFilters.filter((f) => f.skus.length > 0),
      options: optionsFilters.filter((f) => f.skus.length > 0),
      familias: familiasFilters.filter((f) => f.skus.length > 0),
      calidad: calidadFilters.filter((f) => f.skus.length > 0)
    };
  }, [editRows, headers, deletedSkus]);

  // Filtrado de filas según búsqueda inteligente, tipologías, pestaña activa y filtro MCP devuelto por el backend
  const filteredRows = useMemo(() => {
    const rawQ = deferredSearchTerm.trim().toLowerCase();
    const matchedTypoKeys = rawQ ? matchTypologiesForQuery(rawQ) : [];

    return editRows
      .map((row, originalIdx) => ({ row, originalIdx }))
      .filter(({ row }) => {
        const sku = String(row['Model #'] || '').trim();
        const isDeleted = deletedSkus.has(sku);
        const isNew = !!row._isNewRow || !baseRowMap.has(sku);
        const isMod = diffMetrics.modifiedSkuSet.has(sku);

        if (mcpActiveSkuFilter?.skuSet && !mcpActiveSkuFilter.skuSet.has(sku)) {
          return false;
        }

        if (filterMode === 'modified' && !isMod && !isDeleted) return false;
        if (filterMode === 'new_deleted' && !isNew && !isDeleted) return false;
        if (filterMode === 'pricelist_matches' && priceListMatchedSkuSet && !priceListMatchedSkuSet.has(sku)) return false;

        if (!rawQ) return true;

        const modelName = String(row['Model Name'] || '');
        const classicPrem = String(row['Classic/ Premium'] || '');

        // 1. Coincidencia directa de subcadena
        if (
          sku.toLowerCase().includes(rawQ) ||
          modelName.toLowerCase().includes(rawQ) ||
          classicPrem.toLowerCase().includes(rawQ)
        ) {
          return true;
        }

        // 1B. Coincidencia normalizada por tokens en `Model Name` (inmune a comas, guiones, orden y typos leves como "coffe" -> "coffee")
        const normQ = normalizeModelPhrase(rawQ);
        if (normQ) {
          const normRowBlob = normalizeModelPhrase(`${sku} ${modelName} ${classicPrem}`);
          if (normRowBlob.includes(normQ)) {
            return true;
          }
          const qTokens = normQ.split(' ').filter((t) => t.length >= 2 || /^\d+$/.test(t));
          const rowTokens = normRowBlob.split(' ').filter(Boolean);
          if (qTokens.length >= 1) {
            const matchesTokenLoose = (qt) => {
              if (normRowBlob.includes(qt)) return true;
              if (qt.length < 4 || /^\d+$/.test(qt)) return false;
              return rowTokens.some((rt) => {
                if (rt.length < 4 || Math.abs(rt.length - qt.length) > 2) return false;
                if (rt.startsWith(qt) || qt.startsWith(rt)) return true;
                // Tolerancia a 1 carácter de diferencia (ej. "coffe" vs "coffee")
                let diffs = 0;
                let i = 0;
                let j = 0;
                while (i < qt.length && j < rt.length) {
                  if (qt[i] === rt[j]) {
                    i++;
                    j++;
                  } else {
                    diffs++;
                    if (diffs > 1) return false;
                    if (qt.length > rt.length) i++;
                    else if (rt.length > qt.length) j++;
                    else {
                      i++;
                      j++;
                    }
                  }
                }
                diffs += (qt.length - i) + (rt.length - j);
                return diffs <= 1;
              });
            };
            if (qTokens.every(matchesTokenLoose)) {
              return true;
            }
          }
        }

        // 2. Coincidencia semántica de tipología (ej. "mesas", "sillas", "escritorios")
        if (matchedTypoKeys.length > 0) {
          const rowTypo = getProductTypology(modelName, sku);
          if (matchedTypoKeys.includes(rowTypo)) {
            const words = rawQ.split(/\s+/).filter(Boolean);
            const nonTypoWords = words.filter((w) => {
              return !PRODUCT_TYPOLOGY_RULES.some((r) => r.queryKeywords.includes(w));
            });
            if (nonTypoWords.length === 0) {
              return true;
            }
            const rowText = `${sku} ${modelName} ${classicPrem}`.toLowerCase();
            return nonTypoWords.every((nw) => rowText.includes(nw));
          }
        }

        return false;
      });
  }, [editRows, deferredSearchTerm, filterMode, deletedSkus, baseRowMap, diffMetrics.modifiedSkuSet, mcpActiveSkuFilter, priceListMatchedSkuSet]);

  const visibleFilteredSkusRef = useRef([]);
  const hasAnyUiFilterRef = useRef(false);
  useEffect(() => {
    const anyFilter = Boolean(
      (mcpActiveSkuFilter?.skuSet && mcpActiveSkuFilter.skuSet.size > 0) ||
        searchTerm.trim().length > 0 ||
        filterMode !== 'all' ||
        selectedFamilyFilter ||
        selectedTypologyFilter
    );
    hasAnyUiFilterRef.current = anyFilter;
    visibleFilteredSkusRef.current = anyFilter
      ? filteredRows
          .map(({ row }) => String(row['Model #'] || '').trim())
          .filter((sku) => sku && !deletedSkus.has(sku))
      : [];
  }, [filteredRows, mcpActiveSkuFilter, searchTerm, filterMode, selectedFamilyFilter, selectedTypologyFilter, deletedSkus]);

  // Columnas visibles en la tabla: cuando hay una opción filtrada, se muestran solo las columnas base + esa opción
  const tableHeaders = useMemo(() => {
    if (!mcpActiveSkuFilter?.targetCol) {
      return headers;
    }
    const activeCol = mcpActiveSkuFilter.targetCol;
    return headers.filter((h) => BASE_HEADERS.includes(h) || isBasePriceColumn(h) || h === activeCol);
  }, [headers, mcpActiveSkuFilter?.targetCol]);

  // Sincronizar automáticamente la columna seleccionada con el panel de ajuste en lote
  useEffect(() => {
    if (mcpActiveSkuFilter?.targetCol) {
      setBulkColumn(mcpActiveSkuFilter.targetCol);
    }
  }, [mcpActiveSkuFilter?.targetCol]);

  const handleStopMatrixChat = useCallback(() => {
    if (mcpAbortControllerRef.current) {
      mcpAbortControllerRef.current.abort();
      mcpAbortControllerRef.current = null;
    }
    setIsMcpThinking(false);
  }, []);

  // Enviar mensaje al servidor MCP + RAG del backend (`/api/v1/General_Procces/matrix-editor/mcp-chat`)
  const handleSendMatrixChat = useCallback(
    async (
      overridePrompt = null,
      explicitToolCall = null,
      precomputedSkus = null,
      filterLabelOverride = null,
      targetColOverride = null
    ) => {
      const rawText = overridePrompt !== null ? overridePrompt : chatInputUi;
      const query = String(rawText || '').trim();
      if (!query || isMcpThinking) return;

      const qLower = query.toLowerCase();

      // Detección proactiva de tipologías solicitadas en lenguaje natural (ej. "filtra las mesas", "pásame las sillas")
      let naturalTypoMatch = null;
      if (Array.isArray(catalogFacets.tipologias)) {
        for (const t of catalogFacets.tipologias) {
          const tLow = t.label.toLowerCase();
          const baseKey = tLow.replace(/s$/, '');
          const ptn = new RegExp(`\\b(${tLow}|${baseKey}|${baseKey}s)\\b`, 'i');
          if (ptn.test(qLower)) {
            naturalTypoMatch = t;
            break;
          }
        }
      }

      const isFilterIntent = /\b(filtra|filtrar|filtro|muestra|muestrame|mostrar|tabla|solo\s+los|solo\s+las|pasame|pásame|dame|aislar|filter|show|only|isolate)\b/i.test(qLower);
      if (naturalTypoMatch && isFilterIntent) {
        if (!precomputedSkus || precomputedSkus.length === 0) {
          precomputedSkus = naturalTypoMatch.skus;
        }
        if (!filterLabelOverride) {
          filterLabelOverride = `Typology: ${naturalTypoMatch.label}`;
        }
      }

      const userTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const userMsg = {
        id: `mcp-u-${Date.now()}`,
        role: 'user',
        text: query,
        time: userTime
      };

      setChatMessages((prev) => [...prev, userMsg]);
      if (overridePrompt === null) setChatInputUi('');
      const abortController = new AbortController();
      mcpAbortControllerRef.current = abortController;
      setIsMcpThinking(true);

      try {
        // ── CODE MODE FAST-PATH (Ejecución Determinista en Memoria para Instrucciones Multi-Regla y Condicionales con Excepciones) ──
        if (!explicitToolCall) {
          const codeModePlan = compileMatrixCodeModePlan(query, headersRef.current, catalogFacets);
          if (codeModePlan && codeModePlan.steps.length > 0 && codeModePlan.isComplexCodeMode) {
            const visibleSkusNow = hasAnyUiFilterRef.current ? visibleFilteredSkusRef.current : [];
            const activeSet =
              visibleSkusNow.length > 0
                ? new Set(visibleSkusNow)
                : mcpActiveSkuFilter?.skuSet && mcpActiveSkuFilter.skuSet.size > 0
                  ? mcpActiveSkuFilter.skuSet
                  : null;
            const codeModeResult = executeMatrixCodeModePlan({
              plan: codeModePlan,
              editRows: editRowsRef.current,
              deletedSkusSet: deletedSkusRef.current,
              activeSkuFilterSet: activeSet
            });

            if (codeModeResult && codeModeResult.affectedSkus.length > 0) {
              editRowsRef.current = codeModeResult.nextRows;
              setEditRows(codeModeResult.nextRows);
              markLiveEditActive();
              lastSyncedCsvRef.current = '';
              lastFilteredSkusRef.current = codeModeResult.affectedSkus;
              persistCsvEditRaw(
                codeModeResult.nextRows,
                deletedSkusRef.current,
                headersRef.current,
                true
              );

              // Reemplazar automáticamente el filtro superior "Filtro activo" con los SKUs recién modificados por Code Mode
              setMcpActiveSkuFilter({
                label: `Code Mode (${codeModeResult.affectedSkus.length} SKUs)`,
                targetCol: codeModeResult.primaryTargetCol,
                skuSet: new Set(codeModeResult.affectedSkus)
              });
              setSelectedFamilyFilter('');
              setSelectedTypologyFilter('');

              recordClientAction({
                companyName: getActiveTenantKeySync(),
                eventType: 'CODE_MODE_MULTI_RULE_EXECUTION',
                title: 'Ejecución Code Mode Multi-Regla en Matriz',
                description: `Code Mode ejecutó ${codeModePlan.steps.length} reglas encadenadas actualizando ${codeModeResult.affectedSkus.length} SKUs en (${codeModeResult.modifiedColumns.join(', ')}).`
              });

              const botMsg = {
                id: `mcp-cm-${Date.now()}`,
                role: 'assistant',
                text: stripEmojis(codeModeResult.replyMarkdown),
                time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                mcpTraces: codeModeResult.mcpTraces,
                matchedSkus: codeModeResult.affectedSkus,
                targetCol: codeModeResult.primaryTargetCol,
                filterLabel: `Code Mode (${codeModeResult.affectedSkus.length} SKUs)`
              };

              setChatMessages((prev) => [...prev, botMsg]);
              return;
            }
          }
        }

        const currentCsvEditRaw = serializeRowsToCsv(
          editRowsRef.current,
          deletedSkusRef.current,
          headersRef.current
        );

        let data = null;

        // Determinar si el usuario está iniciando una NUEVA búsqueda/filtro global vs. editando la selección actual
        const isEditOrFollowUpIntent =
          /\b(sube|subele|subeles|subir|incrementa|aumenta|baja|bajale|reduce|descuenta|fija|pon|ponle|cambia|ajusta|aplica|actualiza|quita|elimina|increase|decrease|set\s+to|add|subtract|a\s+estos|a\s+esos|de\s+estos|sobre\s+estos|que\s+filtraste|filtraste|filtrados|en\s+los\s+productos\s+filtrados|de\s+los\s+filtrados|productos\s+filtrados|actualiza\s+todo|sube\s+todo|aumenta\s+todo|here|these|those)\b/i.test(
            qLower
          ) || /([+-]?\s*\d+(?:\.\d+)?\s*%)|([+-]\s*\$?\s*\d+)/.test(qLower);

        const isNewGlobalQuery =
          !isEditOrFollowUpIntent &&
          (Boolean(explicitToolCall) ||
            Boolean(naturalTypoMatch) ||
            isFilterIntent ||
            /\b(busca|buscar|encuentra|top\s+\d+|m[aá]s\s+caros?|m[aá]s\s+baratos?|arriba\s+de|abajo\s+de|mayor(?:es)?\s+a|menor(?:es)?\s+a|entre\s+\$?\d+|familia|classic|premium|sin\s+precio|sin\s+peso|opci[oó]n|todos\s+los|todo\s+el\s+cat[aá]logo|cheapest|expensive|above|below|between)\b/i.test(
              qLower
            ));

        // Si el usuario hace una nueva consulta/búsqueda global, NO restringir el backend al filtro anterior.
        // Si tiene CUALQUIER filtro activo en pantalla (MCP, familia, tipología, buscador o pestaña) y está editando,
        // enviar los SKUs exactamente visibles en pantalla para que la edición respete su filtro sin cerrarlo.
        const currentVisibleFiltered = hasAnyUiFilterRef.current ? visibleFilteredSkusRef.current : [];
        const activeSkusToSend = isNewGlobalQuery
          ? []
          : currentVisibleFiltered.length > 0
            ? currentVisibleFiltered
            : mcpActiveSkuFilter?.skuSet && mcpActiveSkuFilter.skuSet.size > 0
              ? Array.from(mcpActiveSkuFilter.skuSet)
              : lastFilteredSkusRef.current && lastFilteredSkusRef.current.length > 0
                ? lastFilteredSkusRef.current
                : [];

        const activeTargetColToSend =
          targetColOverride ||
          explicitToolCall?.parameters?.target_column ||
          explicitToolCall?.parameters?.option_col ||
          (explicitToolCall?.parameters?.options_any && explicitToolCall.parameters.options_any[0]) ||
          (isNewGlobalQuery ? null : mcpActiveSkuFilter?.targetCol) ||
          null;

        const tenantKey = await getActiveTenantKey();
        const isCsvAlreadySynced =
          lastSyncedCsvRef.current &&
          lastSyncedCsvRef.current.length === currentCsvEditRaw.length &&
          lastSyncedCsvRef.current === currentCsvEditRaw;

        // 1. Intentar endpoint dedicado del MCP en el backend (enviando csv_edit_raw solo si cambió o es la primera vez)
        try {
          const res = await fetch(`${apiURL}/api/v1/${encodeURIComponent(tenantKey)}/matrix-editor/mcp-chat`, {
            method: 'POST',
            signal: abortController.signal,
            headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({
              message: query,
              company_name: tenantKey,
              history: chatMessages.slice(-6).map((m) => ({
                role: m.role,
                content: m.text
              })),
              csv_edit_raw: isCsvAlreadySynced ? undefined : currentCsvEditRaw,
              tool_call: explicitToolCall || undefined,
              active_skus: activeSkusToSend,
              active_target_col: activeTargetColToSend,
              editor_state: {
                catalog_name: catalogName || '',
                modified_cells: diffMetrics.modifiedCellsCount || 0,
                modified_rows: diffMetrics.modifiedRowsCount || 0,
                added_count: diffMetrics.newProductsCount || 0,
                deleted_count: diffMetrics.deletedCount || 0,
                active_filter_label: mcpActiveSkuFilter?.label || ''
              }
            })
          });

          if (res.ok) {
            data = await res.json();
            lastSyncedCsvRef.current = currentCsvEditRaw;
            // Si hubo actualización masiva en el backend, invalidar la firma para resincronizar en el próximo turno
            if (data?.applied_batch_update || (Array.isArray(data?.mcp_traces) && data.mcp_traces.some((t) => t.tool === 'mcp::csv_edit_matrix.batch_update_matrix'))) {
              lastSyncedCsvRef.current = '';
            }
          }
        } catch (innerErr) {
          if (innerErr?.name === 'AbortError' || abortController.signal.aborted) {
            throw innerErr;
          }
        }

        if (abortController.signal.aborted) return;

        // 2. Si el endpoint dedicado aún no responde (o en despliegue), usar el endpoint unificado con sección del editor
        if (!data || !data.reply) {
          const fallbackRes = await fetch(`${apiURL}/api/v1/${encodeURIComponent(tenantKey)}/agent/chat`, {
            method: 'POST',
            signal: abortController.signal,
            headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({
              messages: [
                ...chatMessages.slice(-6).map((m) => ({
                  role: m.role,
                  content: m.text
                })),
                { role: 'user', content: query }
              ],
              company_name: tenantKey,
              current_section: 'catalog_matrix_live_editor'
            })
          });

          if (fallbackRes.ok) {
            const fallbackData = await fallbackRes.json();
            data = {
              reply: fallbackData?.reply || 'Response generated by the agent.',
              matched_skus: fallbackData?.matched_skus || [],
              mcp_traces: fallbackData?.mcp_traces || []
            };
          } else {
            throw new Error('Could not connect to the MCP server in the backend');
          }
        }

        if (abortController.signal.aborted) return;

        const backendSkus = Array.isArray(data?.matched_skus) ? data.matched_skus : [];
        const matchedSkus = backendSkus.length > 0
          ? backendSkus
          : (Array.isArray(precomputedSkus) && precomputedSkus.length > 0 ? precomputedSkus : []);

        if (matchedSkus.length > 0) {
          lastFilteredSkusRef.current = matchedSkus;
        }

        const mcpTraces = Array.isArray(data?.mcp_traces) ? data.mcp_traces : [];
        const primaryFilter = mcpTraces.find(
          (t) =>
            t.tool === 'mcp::csv_edit_matrix.filter_by_price' ||
            t.tool === 'mcp::csv_edit_matrix.filter_by_category' ||
            t.tool === 'mcp::csv_edit_matrix.filter_products' ||
            t.tool === 'mcp::csv_edit_matrix.advanced_filter' ||
            t.tool === 'mcp::csv_edit_matrix.batch_update_matrix' ||
            t.tool === 'mcp::csv_edit_matrix.code_mode_execute_plan'
        );

        // Si se ejecutó una herramienta de actualización masiva MCP (batch_update_matrix o code_mode_execute_plan), sincronizar en la matriz
        const codeModeTrace = mcpTraces.find((t) => t.tool === 'mcp::csv_edit_matrix.code_mode_execute_plan');
        const batchTrace = mcpTraces.find((t) => t.tool === 'mcp::csv_edit_matrix.batch_update_matrix');

        // Si el backend ejecutó un rollback (`undo`), alta/baja de productos o mutación autoritativa con `full_csv_sync`,
        // sincronizar la tabla 1:1 desde el CSV del backend preservando badges visuales (`_isNewRow` y `deletedSkus`)
        if (data?.full_csv_sync && data?.updated_csv_edit_raw) {
          const parsedUpdated = Papa.parse(String(data.updated_csv_edit_raw).trim(), {
            header: true,
            skipEmptyLines: true
          });
          if (parsedUpdated.data && parsedUpdated.data.length > 0) {
            const colsToUse = headersRef.current.length > 0 ? headersRef.current : (parsedUpdated.meta?.fields || []);
            const syncedActiveRows = sanitizeParsedRows(parsedUpdated.data, colsToUse).map((r) => {
              const sku = String(r['Model #'] || '').trim();
              return baseRowMap.size > 0 && !baseRowMap.has(sku) ? { ...r, _isNewRow: true } : r;
            });
            const syncedSkuSet = new Set(syncedActiveRows.map((r) => String(r['Model #'] || '').trim()));
            const nextDeleted = new Set();
            const mergedRows = [...syncedActiveRows];
            baseRowMap.forEach((bRow, bSku) => {
              if (bSku && !syncedSkuSet.has(bSku)) {
                nextDeleted.add(bSku);
                mergedRows.push({ ...bRow });
              }
            });
            deletedSkusRef.current = nextDeleted;
            setDeletedSkus(nextDeleted);
            editRowsRef.current = mergedRows;
            setEditRows(mergedRows);
            markLiveEditActive();
            lastSyncedCsvRef.current = String(data.updated_csv_edit_raw);
            if (typeof window !== 'undefined') {
              try {
                sessionStorage.setItem('csv_edit_raw', String(data.updated_csv_edit_raw));
                localStorage.setItem(`csv_edit_raw_${getActiveTenantKeySync()}`, String(data.updated_csv_edit_raw));
              } catch (_) {}
            }
            if (Array.isArray(data?.added_skus) && data.added_skus.length > 0 && tableScrollRef.current) {
              tableScrollRef.current.scrollTop = 0;
              setScrollTop(0);
            }
          }
        } else if (codeModeTrace && Array.isArray(codeModeTrace.step_results) && codeModeTrace.step_results.length > 0) {
          codeModeTrace.step_results.forEach((stepRes) => {
            const stepSkus = stepRes.affected_skus || [];
            const stepCols = stepRes.target_columns || ['List Price'];
            const stepMode = stepRes.mode || 'percent';
            const stepVal = stepRes.value;
            if (stepSkus.length > 0 && stepVal !== undefined && stepVal !== null) {
              handleApplyBulkUpdate(stepSkus, stepCols, stepMode, stepVal, stepCols, {
                includeZeros: Boolean(stepRes.include_zeros)
              });
            }
          });
        } else if (batchTrace || data?.applied_batch_update) {
          const batchInfo = batchTrace?.params || data?.applied_batch_update || {};
          const targetSkus =
            batchTrace?.affected_skus ||
            data?.affected_skus ||
            (mcpActiveSkuFilter?.skuSet && mcpActiveSkuFilter.skuSet.size > 0
              ? Array.from(mcpActiveSkuFilter.skuSet)
              : lastFilteredSkusRef.current);
          const targetCol = batchTrace?.applied_column || batchInfo.target_column || activeTargetColToSend || 'List Price';
          const targetCols = batchTrace?.columns_modified || null;
          const targetMode = batchTrace?.mode || batchInfo.mode || 'percent';
          const targetVal =
            batchTrace?.value !== undefined ? batchTrace.value : batchInfo.value;

          if (targetSkus.length > 0 && targetVal !== undefined && targetVal !== null) {
            handleApplyBulkUpdate(
              targetSkus,
              targetCols && targetCols.length > 0 ? targetCols : targetCol,
              targetMode,
              targetVal,
              targetCols,
              { includeZeros: Boolean(batchTrace?.include_zeros || batchInfo?.include_zeros) }
            );
          }
        }

        const resolvedTargetCol =
          targetColOverride ||
          batchTrace?.applied_column ||
          primaryFilter?.params?.target_column ||
          primaryFilter?.params?.option_col ||
          (primaryFilter?.params?.options_any && primaryFilter.params.options_any[0]) ||
          (isNewGlobalQuery ? null : mcpActiveSkuFilter?.targetCol) ||
          null;

        // Reemplazar automáticamente el filtro superior "Filtro activo" cuando llega una nueva consulta/búsqueda con resultados (sin obligar al usuario a cerrar el filtro anterior)
        const isFilterToolResult = Boolean(
          primaryFilter &&
            [
              'mcp::csv_edit_matrix.filter_by_price',
              'mcp::csv_edit_matrix.filter_by_category',
              'mcp::csv_edit_matrix.filter_products',
              'mcp::csv_edit_matrix.advanced_filter'
            ].includes(primaryFilter.tool)
        );

        const multiColumnsModified = Boolean(
          (Array.isArray(codeModeTrace?.columns_modified) && codeModeTrace.columns_modified.length > 1) ||
            (Array.isArray(data?.applied_batch_update?.columns_modified) &&
              data.applied_batch_update.columns_modified.length > 1)
        );

        if (data?.clear_active_filter) {
          setMcpActiveSkuFilter(null);
          setSelectedTypologyFilter('');
          setSelectedFamilyFilter('');
          lastFilteredSkusRef.current = [];
        } else if (
          matchedSkus.length > 0 &&
          (isNewGlobalQuery ||
            isFilterToolResult ||
            /\b(filtra|filtrar|filtro|muestra|muestrame|mostrar|tabla|solo\s+los|solo\s+las|deja\s+solo|pasame|pásame|dame|aislar|filter|show|only|isolate)\b/.test(
              qLower
            ))
        ) {
          const filterTag =
            filterLabelOverride ||
            (primaryFilter
              ? `${primaryFilter.tool.replace('mcp::csv_edit_matrix.', '')} (${matchedSkus.length})`
              : `${matchedSkus.length} SKUs`);
          setMcpActiveSkuFilter({
            label: filterTag,
            targetCol: multiColumnsModified ? null : resolvedTargetCol,
            skuSet: new Set(matchedSkus)
          });
          if (naturalTypoMatch) {
            setSelectedTypologyFilter(naturalTypoMatch.label);
            setSelectedFamilyFilter('');
          } else if (isNewGlobalQuery) {
            setSelectedTypologyFilter('');
            setSelectedFamilyFilter('');
          }
        } else if (multiColumnsModified && mcpActiveSkuFilter?.skuSet?.size > 0 && mcpActiveSkuFilter?.targetCol) {
          // Si se actualizaron múltiples columnas (List Price + Option Price) sobre el filtro activo,
          // conservar el mismo conjunto de SKUs filtrados y mostrar todas las columnas para ver todos los cambios
          setMcpActiveSkuFilter((prev) => (prev ? { ...prev, targetCol: null } : prev));
        } else if (
          /\b(mostrar\s+todos|ver\s+todos|quitar\s+filtro|limpiar\s+filtro|show\s+all|clear\s+filter)\b/i.test(qLower)
        ) {
          setMcpActiveSkuFilter(null);
          setSelectedTypologyFilter('');
          setSelectedFamilyFilter('');
        }

        const botMsg = {
          id: `mcp-b-${Date.now()}`,
          role: 'assistant',
          text: stripEmojis(data?.reply) || (naturalTypoMatch && isFilterIntent
            ? `I have isolated in the matrix the ${matchedSkus.length} products belonging to the ${naturalTypoMatch.label} typology.`
            : 'Query processed on `csv_edit_raw`.'),
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          mcpTraces,
          matchedSkus,
          targetCol: resolvedTargetCol,
          filterLabel: filterLabelOverride || (primaryFilter
            ? `${primaryFilter.tool.replace('mcp::csv_edit_matrix.', '')} (${matchedSkus.length} SKUs)`
            : `${matchedSkus.length} SKUs`)
        };

        setChatMessages((prev) => [...prev, botMsg]);
      } catch (err) {
        if (err?.name === 'AbortError' || abortController.signal.aborted) {
          setChatMessages((prev) => [
            ...prev,
            {
              id: `mcp-stop-${Date.now()}`,
              role: 'assistant',
              text: 'Query cancelled by user.',
              time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              mcpTraces: [],
              matchedSkus: []
            }
          ]);
          return;
        }
        if (naturalTypoMatch && isFilterIntent && precomputedSkus?.length > 0) {
          setMcpActiveSkuFilter({
            label: `Typology: ${naturalTypoMatch.label}`,
            targetCol: null,
            skuSet: new Set(precomputedSkus)
          });
          setSelectedTypologyFilter(naturalTypoMatch.label);
          setChatMessages((prev) => [
            ...prev,
            {
              id: `mcp-b-${Date.now()}`,
              role: 'assistant',
              text: `I have deterministically isolated in the matrix the ${precomputedSkus.length} products of the ${naturalTypoMatch.label} typology.`,
              time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              mcpTraces: [],
              matchedSkus: precomputedSkus,
              filterLabel: `Typology: ${naturalTypoMatch.label} (${precomputedSkus.length} SKUs)`
            }
          ]);
        } else {
          setChatMessages((prev) => [
            ...prev,
            {
              id: `mcp-err-${Date.now()}`,
              role: 'assistant',
              text: `Error querying backend MCP: ${err?.message || 'Network failure'}`,
              time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              mcpTraces: [],
              matchedSkus: []
            }
          ]);
        }
      } finally {
        if (mcpAbortControllerRef.current === abortController) {
          mcpAbortControllerRef.current = null;
          setIsMcpThinking(false);
        }
        setTimeout(() => {
          chatScrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
        }, 60);
      }
    },
    [chatInputUi, isMcpThinking, apiURL, chatMessages, serializeRowsToCsv, mcpActiveSkuFilter, catalogFacets]
  );

  // Catálogo dinámico de Herramientas (Slash Commands) para Alysa: EXCLUSIVAMENTE las opciones de precio editables del catálogo
  const availableCatalogTools = useMemo(() => {
    const tools = [];

    if (Array.isArray(catalogFacets?.options)) {
      catalogFacets.options.forEach((o) => {
        if (!o.targetCol) return;
        const codePart = o.targetCol.split('(')[0].trim() || o.targetCol;
        const cleanSlug =
          codePart
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9_-]/g, '-')
            .replace(/-+/g, '-')
            .replace(/^(-)+|(-)+$/g, '') ||
          o.targetCol
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9_-]/g, '-')
            .replace(/-+/g, '-')
            .replace(/^-|-$/g, '');

        const displayCode = codePart.startsWith('-') ? codePart : `/${cleanSlug}`;
        const slashLabel = displayCode.startsWith('/') ? displayCode : `/${displayCode}`;

        tools.push({
          id: `cmd-opt-${o.targetCol}`,
          label: slashLabel,
          displayName: o.targetCol,
          desc: o.badge || `${o.skus.length} SKUs`,
          category: 'Editable Price Options (XML Surcharges)',
          icon: SlidersHorizontal,
          prompt: o.prompt,
          skus: o.skus,
          filterLabel: o.targetCol,
          targetCol: o.targetCol,
          toolCall: o.toolCall
        });
      });
    }

    return tools;
  }, [catalogFacets]);

  // Detectar si hay un comando slash activo en cualquier parte del input (al inicio o tras un espacio)
  const activeSlashMatch = useMemo(() => {
    const match = chatInputUi.match(/(?:^|\s)\/([^\s]*)$/);
    if (!match) return null;
    const tokenWithSpace = match[0];
    const hasLeadingSpace = /^\s/.test(tokenWithSpace);
    const slashTokenStart = match.index + (hasLeadingSpace ? 1 : 0);
    return {
      query: match[1] || '',
      prefix: chatInputUi.slice(0, slashTokenStart)
    };
  }, [chatInputUi]);

  // Herramientas filtradas dinámicamente cuando el usuario teclea '/' en el input (al inicio o en medio del texto)
  const filteredSlashCommands = useMemo(() => {
    if (!activeSlashMatch) return availableCatalogTools;
    const search = activeSlashMatch.query.trim().toLowerCase();
    if (!search) return availableCatalogTools;
    return availableCatalogTools.filter(
      (t) =>
        t.label.toLowerCase().includes(search) ||
        t.displayName.toLowerCase().includes(search) ||
        t.category.toLowerCase().includes(search)
    );
  }, [activeSlashMatch, availableCatalogTools]);

  // Ejecutor conversacional de herramientas (por clic o comando)
  const handleToolCommandClick = useCallback(
    (rawCmd) => {
      const currentPrefix = activeSlashMatch ? activeSlashMatch.prefix.trim() : '';
      setShowSlashMenu(false);
      setChatInputUi('');

      if (!rawCmd) return;

      let tool = null;
      if (typeof rawCmd === 'object' && rawCmd.label) {
        tool = rawCmd;
      } else {
        const normalized = String(rawCmd).trim().toLowerCase();
        const cleanCmd = normalized.startsWith('/') ? normalized : `/${normalized}`;
        tool = availableCatalogTools.find(
          (t) =>
            t.label.toLowerCase() === cleanCmd ||
            t.label.toLowerCase() === normalized ||
            t.id.toLowerCase() === normalized ||
            t.displayName.toLowerCase() === normalized
        );
      }

      if (!tool) {
        handleSendMatrixChat(String(rawCmd));
        return;
      }

      // 1. Aislar de forma reactiva e inmediata en la tabla matriz (0ms)
      if (tool.label === '/todos') {
        setMcpActiveSkuFilter(null);
        setSelectedTypologyFilter('');
      } else if (Array.isArray(tool.skus) && tool.skus.length > 0) {
        setMcpActiveSkuFilter({
          label: tool.filterLabel || tool.displayName || tool.label,
          targetCol: tool.targetCol || null,
          skuSet: new Set(tool.skus)
        });
        if (tool.category === 'Tipologías de Producto' || tool.category === 'Product Typologies') {
          setSelectedTypologyFilter(tool.displayName);
        }
      }

      // Si el usuario ya había escrito texto antes de escribir '/', insertar la opción seleccionada en el input para que continúe o envíe su instrucción combinada
      if (currentPrefix) {
        setChatInputUi(`${currentPrefix} ${tool.displayName || tool.label} `);
        return;
      }

      // 2. Disparar a Alysa MCP para análisis estadístico, RAG y sugerencias de edición masiva
      handleSendMatrixChat(
        tool.prompt,
        tool.toolCall,
        tool.skus,
        tool.filterLabel || tool.displayName || tool.label,
        tool.targetCol
      );
    },
    [availableCatalogTools, handleSendMatrixChat, activeSlashMatch]
  );

  // Medición de viewport y scroll virtualizado con requestAnimationFrame
  useEffect(() => {
    const el = tableScrollRef.current;
    if (!el) return undefined;
    const updateSize = () => {
      if (tableScrollRef.current) {
        setViewportHeight(tableScrollRef.current.clientHeight || 650);
      }
    };
    updateSize();
    let ro;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(updateSize);
      ro.observe(el);
    } else if (typeof window !== 'undefined') {
      window.addEventListener('resize', updateSize);
    }
    return () => {
      if (ro) ro.disconnect();
      else if (typeof window !== 'undefined') window.removeEventListener('resize', updateSize);
      if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
    };
  }, [loading]);

  const handleTableScroll = useCallback((e) => {
    const top = e.currentTarget.scrollTop;
    if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
    scrollRafRef.current = requestAnimationFrame(() => {
      setScrollTop(top);
    });
  }, []);

  useEffect(() => {
    if (tableScrollRef.current) {
      tableScrollRef.current.scrollTop = 0;
    }
    setScrollTop(0);
  }, [searchTerm, filterMode]);

  // Ventana virtualizada para renderizar únicamente las filas visibles + overscan
  const virtualWindow = useMemo(() => {
    const total = filteredRows.length;
    if (total === 0) {
      return { startIdx: 0, endIdx: 0, visibleRows: [], topSpacerHeight: 0, bottomSpacerHeight: 0 };
    }
    let startIdx = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
    let endIdx = Math.min(total, Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN);

    // Garantizar que la celda activa en edición nunca se desmonte al hacer scroll
    if (activeCell) {
      const activeFilteredIdx = filteredRows.findIndex((r) => r.originalIdx === activeCell.rowIdx);
      if (activeFilteredIdx !== -1) {
        startIdx = Math.min(startIdx, Math.max(0, activeFilteredIdx - 2));
        endIdx = Math.max(endIdx, Math.min(total, activeFilteredIdx + 3));
      }
    }

    return {
      startIdx,
      endIdx,
      visibleRows: filteredRows.slice(startIdx, endIdx),
      topSpacerHeight: startIdx * ROW_HEIGHT,
      bottomSpacerHeight: Math.max(0, (total - endIdx) * ROW_HEIGHT),
    };
  }, [filteredRows, scrollTop, viewportHeight, activeCell]);

  const markLiveEditActive = () => {
    if (typeof window !== 'undefined') {
      try {
        sessionStorage.setItem('has_active_live_edits', 'true');
      } catch (_) {}
    }
  };

  // Guardar valor de celda editada directamente en csv_edit_raw
  const commitCellEdit = useCallback(
    (targetCell = activeCell, valueToSave = cellDraft, immediate = true) => {
      if (!targetCell) return;
      const { rowIdx, colKey } = targetCell;
      const isNumericCol = colKey === 'List Price' || !BASE_HEADERS.includes(colKey);

      let finalVal = String(valueToSave ?? '').trim();
      if (isNumericCol) {
        const cleanNumberStr = finalVal.replace(/[$,\s]/g, '');
        if (cleanNumberStr === '' || Number(cleanNumberStr) <= 0 || Number.isNaN(Number(cleanNumberStr))) {
          finalVal = '';
        } else {
          finalVal = Number(cleanNumberStr);
        }
      }

      const currentList = editRowsRef.current;
      if (!currentList || !currentList[rowIdx]) return;

      const next = [...currentList];
      next[rowIdx] = { ...next[rowIdx], [colKey]: finalVal };
      editRowsRef.current = next;
      setEditRows(next);
      markLiveEditActive();
      persistCsvEditRaw(next, deletedSkusRef.current, headersRef.current, immediate);
    },
    [activeCell, cellDraft, persistCsvEditRaw]
  );

  const handleCellDraftChange = (newVal) => {
    setCellDraft(newVal);
    if (activeCell) {
      commitCellEdit(activeCell, newVal, false);
    }
  };

  const startCellEdit = (rowIdx, colKey, currentVal, isRowDeleted) => {
    if (isRowDeleted) return;
    if (colKey === 'Model #' && !editRows[rowIdx]?._isNewRow) return;
    if (activeCell && (activeCell.rowIdx !== rowIdx || activeCell.colKey !== colKey)) {
      commitCellEdit(activeCell, cellDraft, true);
    }
    setActiveCell({ rowIdx, colKey });
    setCellDraft(currentVal !== undefined && currentVal !== null ? String(currentVal) : '');
  };

  const handleCellKeyDown = (e, filteredIdx, colIdx) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setActiveCell(null);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      commitCellEdit(activeCell, cellDraft, true);
      const nextFilteredRow = filteredRows[filteredIdx + 1];
      if (nextFilteredRow) {
        const colKey = tableHeaders[colIdx];
        startCellEdit(
          nextFilteredRow.originalIdx,
          colKey,
          nextFilteredRow.row[colKey],
          deletedSkus.has(String(nextFilteredRow.row['Model #'] || '').trim())
        );
        if (tableScrollRef.current) {
          const targetBottom = (filteredIdx + 2) * ROW_HEIGHT;
          const currentBottom = tableScrollRef.current.scrollTop + tableScrollRef.current.clientHeight - 36;
          if (targetBottom > currentBottom) {
            tableScrollRef.current.scrollTop += ROW_HEIGHT;
          }
        }
      } else {
        setActiveCell(null);
      }
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      commitCellEdit(activeCell, cellDraft, true);
      const dir = e.shiftKey ? -1 : 1;
      let nextColIdx = colIdx + dir;
      const currentRowObj = filteredRows[filteredIdx];
      if (!currentRowObj) {
        setActiveCell(null);
        return;
      }
      const minCol = currentRowObj.row._isNewRow ? 0 : 1;
      if (nextColIdx >= minCol && nextColIdx < tableHeaders.length) {
        const nextColKey = tableHeaders[nextColIdx];
        startCellEdit(currentRowObj.originalIdx, nextColKey, currentRowObj.row[nextColKey], false);
      } else {
        setActiveCell(null);
      }
    }
  };

  // Revertir una celda individual a su valor en csv_raw
  const revertSingleCell = (rowIdx, colKey, e) => {
    if (e) e.stopPropagation();
    const currentList = editRowsRef.current;
    const row = currentList[rowIdx];
    if (!row) return;
    const sku = String(row['Model #'] || '').trim();
    const baseRow = baseRowMap.get(sku);
    if (!baseRow) return;

    const origVal = baseRow[colKey] !== undefined && baseRow[colKey] !== null ? baseRow[colKey] : '';
    const next = [...currentList];
    next[rowIdx] = { ...next[rowIdx], [colKey]: origVal };
    editRowsRef.current = next;
    setEditRows(next);
    markLiveEditActive();
    persistCsvEditRaw(next, deletedSkusRef.current, headersRef.current, true);

    if (activeCell?.rowIdx === rowIdx && activeCell?.colKey === colKey) {
      setActiveCell(null);
    }
  };

  // Descarga directa de la matriz editada en formato Excel (.xlsx) con estilos de cliente
  const exportToExcel = useCallback(() => {
    try {
      const activeRows = editRowsRef.current.filter((r) => {
        const sku = String(r['Model #'] || '').trim();
        return sku && !deletedSkusRef.current.has(sku);
      });

      const isFilteredView = Boolean(filteredRows && filteredRows.length > 0 && (searchTerm || mcpActiveSkuFilter || filterMode !== 'all'));
      let rowsToUse = isFilteredView
        ? filteredRows.map((item) => item.row)
        : activeRows;

      if (isFilteredView && activeRows.length > rowsToUse.length) {
        const exportAll = window.confirm(
          `Tienes un filtro activo (${rowsToUse.length} de ${activeRows.length} productos visibles).\n\n¿Deseas exportar el catálogo COMPLETO (${activeRows.length} productos) para re-inyectar al XML? (Aceptar = Catálogo completo recomendado · Cancelar = Solo los ${rowsToUse.length} filtrados)`
        );
        if (exportAll) {
          rowsToUse = activeRows;
        }
      }

      if (!rowsToUse || rowsToUse.length === 0) {
        alert('No hay productos disponibles en la matriz para exportar.');
        return;
      }

      const currentHeaders = headersRef.current && headersRef.current.length > 0 ? headersRef.current : BASE_HEADERS;

      const rowsToExport = rowsToUse.map((row) => {
        const cleanRow = {};
        currentHeaders.forEach((h) => {
          const val = row[h];
          if (!BASE_HEADERS.includes(h)) {
            cleanRow[h] = val !== undefined && val !== null && val !== '' && Number(val) > 0 ? Number(val) : '';
          } else if (h === 'List Price') {
            cleanRow[h] = val !== undefined && val !== null && val !== '' && Number(val) > 0 ? Number(val) : '';
          } else {
            cleanRow[h] = val !== undefined && val !== null ? val : '';
          }
        });
        return cleanRow;
      });

      recordClientAction(
        'DOWNLOAD_EXCEL',
        `El usuario descargó la matriz editable en formato Excel (.xlsx) (${rowsToExport.length} productos).`,
        'Descarga de Matriz Excel desde Editor',
        { total_products: rowsToExport.length, format: 'xlsx' }
      );

      const worksheet = XLSX.utils.json_to_sheet(rowsToExport, { header: currentHeaders });

      worksheet['!cols'] = currentHeaders.map((h) => {
        if (h === 'Model #') return { wch: 16 };
        if (isBasePriceColumn(h)) return { wch: Math.max(String(h || '').length + 4, 14) };
        if (h === 'Weight') return { wch: 12 };
        if (h === 'Classic/ Premium') return { wch: 18 };
        if (h === 'Model Name') return { wch: 36 };
        return { wch: Math.max(String(h || '').length + 5, 15) };
      });
      worksheet['!rows'] = [
        { hpt: 28 },
        ...rowsToExport.map(() => ({ hpt: 20 }))
      ];
      if (worksheet['!ref']) {
        worksheet['!autofilter'] = { ref: worksheet['!ref'] };
      }

      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Catalog Data');

      const cleanPrefix = (catalogName || 'Catalog').replace(/\.xml$/i, '').trim();
      const fileName = `${cleanPrefix}-Editable-ALYSAsistemai-${new Date().toISOString().slice(0, 10)}.xlsx`;

      const rawExcelBuffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
      let finalExcelBytes;
      try {
        finalExcelBytes = applyExcelVisualStyling(rawExcelBuffer, currentHeaders);
      } catch (styleErr) {
        console.warn('Fallback a Excel sin estilos adicionales:', styleErr);
        finalExcelBytes = rawExcelBuffer;
      }

      const blob = new Blob([finalExcelBytes], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;charset=UTF-8'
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
    } catch (err) {
      console.error('Error al exportar a Excel desde el editor:', err);
      alert('Error al generar el archivo Excel: ' + (err.message || err));
    }
  }, [filteredRows, searchTerm, mcpActiveSkuFilter, filterMode, catalogName]);

  // Agregar nuevo producto a csv_edit_raw
  const handleAddNewProduct = () => {
    const currentList = editRowsRef.current;
    const newSku = `NEW-SKU-${currentList.filter((r) => r._isNewRow).length + 1}`;
    const newRow = { _isNewRow: true };
    headersRef.current.forEach((h) => {
      if (h === 'Model #') newRow[h] = newSku;
      else if (h === 'List Price') newRow[h] = 100;
      else if (h === 'Weight') newRow[h] = 'N/A';
      else if (h === 'Classic/ Premium') newRow[h] = 'Standard';
      else if (h === 'Model Name') newRow[h] = 'Nuevo Producto Editable';
      else newRow[h] = '';
    });

    const next = [newRow, ...currentList];
    editRowsRef.current = next;
    setEditRows(next);
    markLiveEditActive();
    persistCsvEditRaw(next, deletedSkusRef.current, headersRef.current, true);
    if (tableScrollRef.current) {
      tableScrollRef.current.scrollTop = 0;
    }
    setScrollTop(0);
    setTimeout(() => {
      startCellEdit(0, 'Model #', newSku, false);
    }, 60);
  };

  // Marcar / desmarcar baja de producto o eliminar fila nueva
  const handleToggleDeleteRow = (rowIdx) => {
    const currentList = editRowsRef.current;
    const targetRow = currentList[rowIdx];
    if (!targetRow) return;
    const sku = String(targetRow['Model #'] || '').trim();

    if (targetRow._isNewRow) {
      const next = currentList.filter((_, idx) => idx !== rowIdx);
      editRowsRef.current = next;
      setEditRows(next);
      markLiveEditActive();
      persistCsvEditRaw(next, deletedSkusRef.current, headersRef.current, true);
      return;
    }

    const nextDeleted = new Set(deletedSkusRef.current);
    if (nextDeleted.has(sku)) nextDeleted.delete(sku);
    else nextDeleted.add(sku);
    deletedSkusRef.current = nextDeleted;
    setDeletedSkus(nextDeleted);
    markLiveEditActive();
    persistCsvEditRaw(currentList, nextDeleted, headersRef.current, true);
  };

  // Aplicar ajuste masivo sobre las filas filtradas actualmente o sobre un lote de SKUs específico (soporta una o múltiples columnas)
  const handleApplyBulkUpdate = (
    overrideSkus = null,
    overrideCol = null,
    overrideMode = null,
    overrideVal = null,
    overrideCols = null,
    options = {}
  ) => {
    const includeZeros = Boolean(options?.includeZeros);
    let targetColsList = null;
    if (Array.isArray(overrideCols) && overrideCols.length > 0) {
      targetColsList = overrideCols;
    } else if (Array.isArray(overrideCol) && overrideCol.length > 0) {
      targetColsList = overrideCol;
    } else {
      let activeCol = overrideCol || bulkColumn;
      if (overrideCol) {
        const match = (headersRef.current || []).find(
          (h) =>
            h.toLowerCase() === overrideCol.toLowerCase() ||
            h.toLowerCase().includes(overrideCol.toLowerCase()) ||
            overrideCol.toLowerCase().includes(h.toLowerCase())
        );
        if (match) activeCol = match;
      }
      targetColsList = [activeCol];
    }

    const activeMode = overrideMode || bulkMode;
    const rawVal = overrideVal !== null && overrideVal !== undefined ? overrideVal : bulkValue;
    const numVal = parseFloat(rawVal);
    if (Number.isNaN(numVal)) return false;

    let targetIndices;
    if (overrideSkus && Array.isArray(overrideSkus) && overrideSkus.length > 0) {
      const skuSet = new Set(overrideSkus.map((s) => String(s).trim().toLowerCase()));
      targetIndices = new Set();
      editRowsRef.current.forEach((row, idx) => {
        const sku = String(row['Model #'] || '').trim().toLowerCase();
        if (skuSet.has(sku)) targetIndices.add(idx);
      });
    } else {
      targetIndices = new Set(filteredRows.map((item) => item.originalIdx));
    }

    if (targetIndices.size === 0) return false;

    const allowZeroEdit = includeZeros || (targetIndices.size === 1 && activeMode !== 'percent');
    const currentList = editRowsRef.current;
    const next = currentList.map((row, idx) => {
      if (!targetIndices.has(idx)) return row;
      const sku = String(row['Model #'] || '').trim();
      if (deletedSkusRef.current.has(sku)) return row;

      const updatedRow = { ...row };
      targetColsList.forEach((colName) => {
        const currentRaw = row[colName];
        const cleanedNum = parseFloat(String(currentRaw ?? '').replace(/[^0-9.-]/g, ''));
        const currentNum = Number.isNaN(cleanedNum) ? 0 : cleanedNum;

        // Protección estricta de celdas en $0 (Option Price y List Price):
        // Permanecen en $0 salvo que el usuario apunte a 1 SKU concreto o active `includeZeros`.
        if (currentNum <= 0) {
          if (activeMode === 'percent' || !allowZeroEdit) return;
          if (activeMode === 'add' && numVal <= 0) return;
        }

        let updatedNum = currentNum;
        if (activeMode === 'percent') {
          updatedNum = Math.round(currentNum * (1 + numVal / 100) * 100) / 100;
        } else if (activeMode === 'add') {
          updatedNum = Math.round((currentNum + numVal) * 100) / 100;
        } else if (activeMode === 'set') {
          updatedNum = Math.round(numVal * 100) / 100;
        }

        if (updatedNum < 0) updatedNum = 0;
        updatedRow[colName] = updatedNum > 0 ? updatedNum : '';
      });

      return updatedRow;
    });

    editRowsRef.current = next;
    setEditRows(next);
    markLiveEditActive();
    persistCsvEditRaw(next, deletedSkusRef.current, headersRef.current, true);

    const appliedColsDesc = targetColsList.length > 1
      ? `${targetColsList.length} columnas (${targetColsList.slice(0, 3).join(', ')}...)`
      : `"${targetColsList[0]}"`;

    recordClientAction({
      companyName: getActiveTenantKeySync(),
      eventType: 'BULK_EDIT_MATRIX',
      title: 'Edición Masiva en Matriz (csv_edit_raw)',
      description: `Ajuste masivo (${activeMode}: ${rawVal}) aplicado en ${appliedColsDesc} sobre ${targetIndices.size} productos.`
    });
    if (!overrideSkus) {
      setBulkValue('');
    }
    return true;
  };

  // Restaurar toda la matriz csv_edit_raw al estado original de csv_raw
  const handleResetAllToBase = async () => {
    const resetRows = baseRows.map((r) => ({ ...r }));
    const emptyDeleted = new Set();
    setActiveCell(null);
    deletedSkusRef.current = emptyDeleted;
    editRowsRef.current = resetRows;
    setDeletedSkus(emptyDeleted);
    setEditRows(resetRows);
    setShowResetConfirm(false);
    if (typeof window !== 'undefined') {
      try {
        sessionStorage.removeItem('has_active_live_edits');
      } catch (_) {}
    }
    await persistCsvEditRaw(resetRows, emptyDeleted, headersRef.current, true);
  };

  // Ejecutar proceso de comparación final (csv_raw vs csv_edit_raw)
  const handleExecuteComparison = async () => {
    if (activeCell) {
      commitCellEdit(activeCell, cellDraft);
      setActiveCell(null);
    }

    setIsRunningAudit(true);
    try {
      const finalEditedCsv = await persistCsvEditRaw(editRows, deletedSkus, headers, true);
      const baseCsv = baseCsvRawRef.current || serializeRowsToCsv(baseRows, new Set(), headers);

      // Sincronizar también con csv_new_raw para que todo el pipeline (/executeProcess, /applyChanges, reportes) opere de forma nativa
      if (typeof window !== 'undefined') {
        try {
          sessionStorage.setItem('csv_edit_raw', finalEditedCsv);
          sessionStorage.setItem('csv_new_raw', finalEditedCsv);
          window.dispatchEvent(new CustomEvent('catalogCsvNewUpdated', { detail: { csvNewRaw: finalEditedCsv } }));
        } catch (_) {}
      }

      // Enviar al caché en memoria del backend
      const backendUrl =
        process.env.NEXT_PUBLIC_API_URL ||
        process.env.NEXT_PUBLIC_BACKEND_URL ||
        'https://servex-ai-back.onrender.com';

      const tenantKey = await getActiveTenantKey();

      try {
        const fd = new FormData();
        fd.append('company_name', tenantKey);
        fd.append('csv_new_raw', finalEditedCsv);
        await fetch(`${backendUrl}/api/v1/${encodeURIComponent(tenantKey)}/pipeline/cache-csv-new`, {
          method: 'POST',
          headers: getAuthHeaders(),
          body: fd
        });
      } catch (_) {}

      // Guardar en Supabase (con respaldo automático en Storage Bucket si supera 200 KB)
      let csvRefToPersist = finalEditedCsv;
      if (finalEditedCsv && finalEditedCsv.length > 200_000) {
        const stgUrl = await uploadToCatalogsStorage(
          finalEditedCsv,
          `csv_matrices/${tenantKey}/csv_new_${Date.now()}.csv`,
          'text/csv'
        );
        if (stgUrl) {
          csvRefToPersist = `[STORAGE_URL]: ${stgUrl}`;
        }
      }

      await supabase
        .from('ClientsSERVEX_General_Procces')
        .update({
          csv_edit_raw: csvRefToPersist,
          csv_new_raw: csvRefToPersist,
          CSV_final: csvRefToPersist
        })
        .eq('company_name', tenantKey);

      recordClientAction({
        companyName: tenantKey,
        eventType: 'EXECUTE_COMPARISON_FROM_EDITOR',
        title: 'Auditoría Comparativa desde Editor en Vivo',
        description: `El usuario finalizó la edición en csv_edit_raw (${diffMetrics.totalChanges} cambios) y ejecutó la comparación contra csv_raw.`
      });

      if (typeof onRunComparison === 'function') {
        onRunComparison({
          csvRaw: baseCsv,
          csvEditRaw: finalEditedCsv,
          metrics: diffMetrics
        });
      } else if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('executeComparisonFromEditor', {
            detail: {
              csvRaw: baseCsv,
              csvEditRaw: finalEditedCsv,
              metrics: diffMetrics
            }
          })
        );
      }

      if (typeof onBack === 'function') {
        onBack();
      }
    } catch (err) {
      console.error('Error ejecutando comparación desde el editor:', err);
      alert('Error al preparar la comparación: ' + (err.message || err));
    } finally {
      setIsRunningAudit(false);
    }
  };

  // Inyectar en vivo SOLO List Price y Option Prices de las coincidencias del Price List (cumpliendo estándares CET/SERVEX)
  const handleInjectPriceListMatches = useCallback(
    (matchedRows, clientHeaders = [], options = {}) => {
      const canonicalPriceUpdates = Array.isArray(options.canonicalPriceUpdates) ? options.canonicalPriceUpdates : null;
      const canonicalOptionUpdates = Array.isArray(options.canonicalOptionUpdates) ? options.canonicalOptionUpdates : null;
      const canonicalExtraPriceUpdates = Array.isArray(options.canonicalExtraPriceUpdates) ? options.canonicalExtraPriceUpdates : null;
      const isCanonicalMode = Boolean(canonicalPriceUpdates || canonicalOptionUpdates || canonicalExtraPriceUpdates);
      if (!isCanonicalMode && (!Array.isArray(matchedRows) || matchedRows.length === 0)) return null;

      const protectZeroOptions = options.protectZeroOptions !== false;
      const includeMismatches = options.includeMismatches === true;
      const applyPercentToOptions = options.applyPercentToOptions === true;
      const roundingMode = options.roundingMode || 'exact';
      const applyRounding = (num) => {
        if (roundingMode === 'round') return Math.round(num);
        if (roundingMode === 'ceil') return Math.ceil(num);
        return Number.isInteger(num) ? num : Number(num.toFixed(2));
      };
      const selectedOptionUpdates = options.selectedOptionUpdates && typeof options.selectedOptionUpdates === 'object'
        ? options.selectedOptionUpdates
        : {};
      const hasGlobalOptionUpdates = Object.keys(selectedOptionUpdates).length > 0;

      const parseFlexiblePrice = (raw) => {
        if (raw === null || raw === undefined) return null;
        const rawStr = String(raw).trim();
        // Guardrail estricto: un porcentaje (%) JAMÁS se interpreta como precio monetario ($)
        if (!rawStr || rawStr.includes('%')) return null;
        let s = rawStr.replace(/[^0-9.,-]/g, '');
        if (!s || !/\d/.test(s)) return null;

        const lastComma = s.lastIndexOf(',');
        const lastDot = s.lastIndexOf('.');

        if (lastComma !== -1 && lastDot !== -1) {
          if (lastComma > lastDot) {
            s = s.replace(/\./g, '').replace(',', '.');
          } else {
            s = s.replace(/,/g, '');
          }
        } else if (lastComma !== -1) {
          const decimals = s.length - lastComma - 1;
          if (decimals === 2 || decimals === 1) {
            s = s.replace(',', '.');
          } else {
            s = s.replace(/,/g, '');
          }
        }

        const num = parseFloat(s);
        if (!Number.isFinite(num) || num < 0) return null;
        return String(applyRounding(num));
      };

      const normKey = (k) => String(k || '').toLowerCase().replace(/[^a-z0-9]/g, '');

      // 1. Detectar columna de List Price guiada por SchemaPlan MCP (excluyendo siempre columnas de %)
      const schemaPlan = options.schemaPlan || null;
      const isPercentCol = (h) => /(%|percent|pct|increase|increment|rate|factor|ajuste|cambio)/i.test(String(h || '').trim());
      let listPriceCol = null;
      if (schemaPlan) {
        if (schemaPlan.document_mode !== 'percentage_adjustment' && Array.isArray(schemaPlan.price_columns) && schemaPlan.price_columns.length > 0) {
          listPriceCol = schemaPlan.price_columns.find((c) => !isPercentCol(c)) || null;
        }
      } else {
        listPriceCol =
          clientHeaders.find((h) => !isPercentCol(h) && /^(202\d\s*)?(list\s*price|list|msrp|base\s*price|unit\s*price|precio(\s*lista)?)$/i.test(String(h || '').trim())) ||
          clientHeaders.find((h) => !isPercentCol(h) && /(list\s*price|202\d\s*list|\blist\b|msrp|price|precio)/i.test(String(h || '').trim())) ||
          null;
      }

      // 2. Detectar columnas de Option Prices excluyendo BASE_HEADERS y columnas multi-precio base (isBasePriceColumn)
      const matrixOptionCols = (headersRef.current || []).filter(
        (h) => !BASE_HEADERS.includes(h) && !isBasePriceColumn(h)
      );
      const optionColMapping = [];
      for (const mCol of matrixOptionCols) {
        const mNorm = normKey(mCol);
        if (!mNorm) continue;
        const matchedClientCol = clientHeaders.find((cCol) => {
          if (cCol === listPriceCol) return false;
          const cNorm = normKey(cCol);
          return cNorm === mNorm || (mNorm.length >= 2 && (cNorm.endsWith(mNorm) || cNorm.includes(mNorm)));
        });
        if (matchedClientCol) {
          optionColMapping.push({ matrixCol: mCol, clientCol: matchedClientCol });
        }
      }

      // 3. Construir mapa SKU XML -> actualizaciones (modo canónico exacto o modo legacy)
      const skuUpdatesMap = new Map();
      let skippedMismatches = 0;

      if (isCanonicalMode) {
        for (const item of canonicalPriceUpdates || []) {
          const targetSku = String(item?.xml_sku || '').trim();
          const nextLp = parseFlexiblePrice(item?.proposed_list_price);
          if (!targetSku || nextLp === null) continue;
          const prev = skuUpdatesMap.get(targetSku) || { listPrice: null, percentDelta: null, options: {} };
          prev.listPrice = nextLp;
          skuUpdatesMap.set(targetSku, prev);
        }
        for (const optItem of canonicalOptionUpdates || []) {
          const targetSku = String(optItem?.xml_sku || '').trim();
          const optCol = String(optItem?.option_column || '').trim();
          const nextOpt = parseFlexiblePrice(optItem?.proposed_option_price);
          if (!targetSku || !optCol || nextOpt === null) continue;
          const prev = skuUpdatesMap.get(targetSku) || { listPrice: null, percentDelta: null, options: {}, extraPrices: {} };
          prev.options[optCol] = nextOpt;
          skuUpdatesMap.set(targetSku, prev);
        }
        for (const epItem of canonicalExtraPriceUpdates || []) {
          const targetSku = String(epItem?.xml_sku || '').trim();
          const epCol = String(epItem?.price_column || '').trim();
          const nextEp = parseFlexiblePrice(epItem?.proposed_price);
          if (!targetSku || !epCol || nextEp === null) continue;
          const prev = skuUpdatesMap.get(targetSku) || { listPrice: null, percentDelta: null, options: {}, extraPrices: {} };
          prev.extraPrices = prev.extraPrices || {};
          prev.extraPrices[epCol] = nextEp;
          skuUpdatesMap.set(targetSku, prev);
        }
      } else {
        const sortedMatches = [...(matchedRows || [])].sort((a, b) => (a.match_type === 'exact' ? -1 : 1) - (b.match_type === 'exact' ? -1 : 1));

        for (const m of sortedMatches) {
          if (!includeMismatches && m.name_status === 'mismatch') {
            skippedMismatches += 1;
            continue;
          }

          const rowData = m?.row_data || {};
          const nextListPrice = listPriceCol ? parseFlexiblePrice(rowData[listPriceCol]) : null;
          const percentDelta =
            typeof m?.extracted_percent === 'number' && Number.isFinite(m.extracted_percent)
              ? m.extracted_percent
              : null;
          const nextOptions = {};
          for (const { matrixCol, clientCol } of optionColMapping) {
            const parsedOpt = parseFlexiblePrice(rowData[clientCol]);
            if (parsedOpt !== null) {
              nextOptions[matrixCol] = parsedOpt;
            }
          }

          if (nextListPrice === null && percentDelta === null && Object.keys(nextOptions).length === 0) continue;

          for (const xMatch of m.matched_xml_skus || []) {
            const targetSku = String(xMatch?.sku || '').trim();
            if (!targetSku || skuUpdatesMap.has(targetSku)) continue;
            skuUpdatesMap.set(targetSku, {
              listPrice: nextListPrice,
              percentDelta,
              options: nextOptions,
            });
          }
        }
      }

      let updatedRowsCount = 0;
      let updatedListPriceCount = 0;
      let updatedOptionPriceCount = 0;
      let protectedZeroCells = 0;
      let skippedDeleted = 0;

      const currentRows = editRowsRef.current || [];
      const activeDeleted = deletedSkusRef.current || new Set();
      const nextRows = currentRows.map((row) => {
        const sku = String(row['Model #'] || '').trim();
        const upd = skuUpdatesMap.get(sku);
        if (!upd && !hasGlobalOptionUpdates) return row;

        if (activeDeleted.has(sku)) {
          if (upd) skippedDeleted += 1;
          return row;
        }

        let changed = false;
        const updatedRow = { ...row };

        if (upd && upd.listPrice !== null && String(updatedRow['List Price'] ?? '').trim() !== upd.listPrice) {
          updatedRow['List Price'] = upd.listPrice;
          updatedListPriceCount += 1;
          changed = true;
        } else if (upd && upd.percentDelta !== null) {
          const currBase = parseFloat(String(updatedRow['List Price'] ?? '').trim());
          if (Number.isFinite(currBase) && currBase > 0) {
            const calc = currBase * (1 + upd.percentDelta / 100);
            const formatted = String(Number.isInteger(calc) ? calc : Number(calc.toFixed(2)));
            if (String(updatedRow['List Price'] ?? '').trim() !== formatted) {
              updatedRow['List Price'] = formatted;
              updatedListPriceCount += 1;
              changed = true;
            }
          }
        }

        // Inyectar múltiples List Prices (List Price (P2), (P3), (P4), etc.)
        if (upd && upd.extraPrices) {
          for (const [epCol, nextEp] of Object.entries(upd.extraPrices)) {
            if (!(epCol in updatedRow)) continue;
            const curEpStr = String(updatedRow[epCol] ?? '').trim();
            if (!curEpStr || curEpStr === '0') continue;
            if (curEpStr !== nextEp) {
              updatedRow[epCol] = nextEp;
              updatedListPriceCount += 1;
              changed = true;
            }
          }
        }

        // Si viene ajuste porcentual y el usuario activó aplicarlo también a Option Prices (> $0)
        if (upd && upd.percentDelta !== null && applyPercentToOptions) {
          for (const optCol of matrixOptionCols) {
            if (!(optCol in updatedRow)) continue;
            const currOpt = parseFloat(String(updatedRow[optCol] ?? '').trim());
            if (protectZeroOptions && (!Number.isNaN(currOpt) ? currOpt === 0 : String(updatedRow[optCol] ?? '').trim() === '0')) {
              protectedZeroCells += 1;
              continue;
            }
            if (Number.isFinite(currOpt) && currOpt > 0) {
              const calcOpt = currOpt * (1 + upd.percentDelta / 100);
              const fmtOpt = String(Number.isInteger(calcOpt) ? calcOpt : Number(calcOpt.toFixed(2)));
              if (String(updatedRow[optCol] ?? '').trim() !== fmtOpt) {
                updatedRow[optCol] = fmtOpt;
                updatedOptionPriceCount += 1;
                changed = true;
              }
            }
          }
        }

        const mergedOptions = {
          ...selectedOptionUpdates,
          ...(upd?.options || {}),
        };

        for (const [optCol, optVal] of Object.entries(mergedOptions)) {
          if (!(optCol in updatedRow)) continue;
          const currOptStr = String(updatedRow[optCol] ?? '').trim();
          const currOptNum = parseFloat(currOptStr);
          // Regla CET de protección de acabados estándar $0 o inactivos ('')
          if (protectZeroOptions && (currOptStr === '' || currOptStr === '0' || (!Number.isNaN(currOptNum) && currOptNum === 0))) {
            if (parseFloat(optVal) !== 0) {
              protectedZeroCells += 1;
            }
            continue;
          }
          if (String(updatedRow[optCol] ?? '').trim() !== optVal) {
            updatedRow[optCol] = optVal;
            updatedOptionPriceCount += 1;
            changed = true;
          }
        }

        if (changed) updatedRowsCount += 1;
        return changed ? updatedRow : row;
      });

      if (updatedRowsCount > 0) {
        preInjectRowsRef.current = currentRows.map((r) => ({ ...r }));
        setCanUndoPriceListInject(true);
        editRowsRef.current = nextRows;
        setEditRows(nextRows);
        markLiveEditActive();
        persistCsvEditRaw(nextRows, deletedSkusRef.current, headersRef.current, false);
        setFilterMode('pricelist_matches');

        recordClientAction({
          companyName: getActiveTenantKeySync(),
          eventType: 'PRICE_LIST_INJECTED',
          title: 'Inyección de Price List en Export Data Client',
          description: `${updatedRowsCount} productos actualizados (${updatedListPriceCount} List Price, ${updatedOptionPriceCount} Option Prices; ${protectedZeroCells} celdas $0 protegidas).`,
          metadata: {
            catalogName,
            updatedRowsCount,
            updatedListPriceCount,
            updatedOptionPriceCount,
            protectedZeroCells,
            skippedMismatches,
            skippedDeleted,
          },
        });
      }

      return {
        updatedRows: updatedRowsCount,
        updatedListPriceCount,
        updatedOptionPriceCount,
        protectedZeroCells,
        skippedMismatches,
        skippedDeleted,
      };
    },
    [catalogName, markLiveEditActive, persistCsvEditRaw]
  );

  const handleUndoPriceListInject = useCallback(() => {
    if (!preInjectRowsRef.current) return false;
    const restoredRows = preInjectRowsRef.current.map((r) => ({ ...r }));
    preInjectRowsRef.current = null;
    setCanUndoPriceListInject(false);
    editRowsRef.current = restoredRows;
    setEditRows(restoredRows);
    markLiveEditActive();
    persistCsvEditRaw(restoredRows, deletedSkusRef.current, headersRef.current, false);

    recordClientAction({
      companyName: getActiveTenantKeySync(),
      eventType: 'PRICE_LIST_INJECT_UNDONE',
      title: 'Reversión de Inyección de Price List',
      description: 'Se revirtió la última inyección de precios desde Price List SKU Matcher.',
      metadata: { catalogName },
    });
    return true;
  }, [catalogName, markLiveEditActive, persistCsvEditRaw]);

  if (loading) {
    return (
      <div className={`w-full h-full flex flex-col items-center justify-center py-16 font-sans ${isDarkMode ? 'text-zinc-300' : 'text-slate-600'}`}>
        <div className={`flex items-center gap-3 px-5 py-3 rounded-xl border ${
          isDarkMode ? 'border-white/10 bg-[#09090b]/95 text-zinc-200' : 'border-slate-200 bg-white text-slate-800'
        }`}>
          <RefreshCw size={15} className="animate-spin" />
          <span className="text-xs font-semibold tracking-wide">
            Sincronizando matriz (<code className="font-mono">csv_raw</code> ➔ <code className="font-mono">csv_edit_raw</code>)...
          </span>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center py-12 px-4 text-center font-sans">
        <AlertCircle className={isDarkMode ? 'text-zinc-400 mb-2' : 'text-slate-500 mb-2'} size={28} />
        <h3 className={`text-sm font-bold ${isDarkMode ? 'text-white' : 'text-slate-900'} mb-1`}>
          Matriz Base No Disponible
        </h3>
        <p className={`text-xs ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'} max-w-md mb-4`}>{error}</p>
        <div className="flex items-center gap-2">
          {onBack && (
            <button
              onClick={onBack}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold border cursor-pointer ${
                isDarkMode ? 'bg-white/10 hover:bg-white/15 text-white border-white/15' : 'bg-slate-100 hover:bg-slate-200 text-slate-900 border-slate-200'
              }`}
            >
              <ArrowLeft size={13} /> Volver
            </button>
          )}
          <button
            onClick={loadEditorData}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold border cursor-pointer ${
              isDarkMode ? 'bg-white text-zinc-950 border-white hover:bg-zinc-200' : 'bg-[#18181b] text-white border-[#18181b] hover:bg-zinc-800'
            }`}
          >
            <RefreshCw size={13} /> Reintentar
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`w-full h-full flex flex-col font-sans antialiased select-none ${isDarkMode ? 'text-zinc-100' : 'text-slate-900'}`}>
      {/* ── CONTENEDOR PRINCIPAL DIVIDIDO: IZQUIERDA TABLA EDITABLE / DERECHA INTERFAZ CHAT ALYSA (RESIZABLE HASTA 50VW) ── */}
      <div
        ref={splitContainerRef}
        className="flex-1 w-full min-h-0 flex flex-col lg:flex-row overflow-hidden relative"
      >
        {/* Overlay invisible mientras se arrastra para evitar interferencias de eventos */}
        {isResizingChat && (
          <div className="fixed inset-0 z-[9999] cursor-col-resize select-none" />
        )}

        {/* ── COLUMNA IZQUIERDA: HERRAMIENTAS, TABLA INTERACTIVA Y PAGINACIÓN ── */}
        <div
          style={isLgScreen ? { width: `${100 - chatWidthPercent}%` } : undefined}
          className="w-full min-w-0 h-full flex flex-col overflow-hidden"
        >
          {/* ── SUB-BARRA DE HERRAMIENTAS: BÚSQUEDA, FILTROS Y ACCIONES RÁPIDAS (OCUPA 100% HASTA EL CHAT) ── */}
          <div
            className={`w-full min-w-full flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b ${
              isDarkMode ? 'bg-zinc-950/95 border-white/10' : 'bg-white/95 border-slate-200'
            }`}
          >
            <div className="flex flex-wrap items-center gap-2">
              {/* Buscador inteligente */}
              <div className="relative flex items-center">
                <Search size={11} className={`absolute left-2.5 ${isDarkMode ? 'text-zinc-400' : 'text-slate-400'} pointer-events-none`} />
                <input
                  type="text"
                  placeholder="Buscar por Model #, descripción o tipo (mesas, sillas)..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className={`rounded-md pl-7 pr-6 py-1 text-[10.5px] w-[180px] sm:w-[245px] focus:outline-none border transition-all ${
                    isDarkMode
                      ? 'bg-white/5 border-white/10 text-white placeholder:text-zinc-500 focus:border-white/30 focus:bg-white/10'
                      : 'bg-slate-100/80 border-slate-200 text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:bg-white'
                  }`}
                />
                {searchTerm && (
                  <button
                    type="button"
                    onClick={() => setSearchTerm('')}
                    className="absolute right-2 text-zinc-400 hover:text-white cursor-pointer"
                  >
                    <X size={10} />
                  </button>
                )}
              </div>

              {/* Pestañas de filtro de estado */}
              <div className={`flex items-center border rounded-md overflow-hidden ${
                isDarkMode ? 'bg-white/5 border-white/10' : 'bg-slate-100 border-slate-200'
              }`}>
                <button
                  type="button"
                  onClick={() => setFilterMode('all')}
                  className={`px-2.5 py-1 text-[10px] font-semibold transition-all cursor-pointer ${
                    filterMode === 'all'
                      ? isDarkMode
                        ? 'bg-white text-zinc-950 font-bold'
                        : 'bg-[#18181b] text-white font-bold'
                      : isDarkMode
                        ? 'text-zinc-400 hover:text-white'
                        : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Todos ({editRows.length})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterMode('modified')}
                  className={`px-2.5 py-1 text-[10px] font-semibold transition-all cursor-pointer border-l ${
                    isDarkMode ? 'border-white/10' : 'border-slate-200'
                  } ${
                    filterMode === 'modified'
                      ? isDarkMode
                        ? 'bg-white text-zinc-950 font-bold'
                        : 'bg-[#18181b] text-white font-bold'
                      : isDarkMode
                        ? 'text-zinc-400 hover:text-white'
                        : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span>Modificados ({diffMetrics.modifiedRowsCount})</span>
                </button>
                {(diffMetrics.newProductsCount > 0 || diffMetrics.deletedCount > 0) && (
                  <button
                    type="button"
                    onClick={() => setFilterMode('new_deleted')}
                    className={`px-2.5 py-1 text-[10px] font-semibold transition-all cursor-pointer border-l ${
                      isDarkMode ? 'border-white/10' : 'border-slate-200'
                    } ${
                      filterMode === 'new_deleted'
                        ? isDarkMode
                          ? 'bg-white text-zinc-950 font-bold'
                          : 'bg-[#18181b] text-white font-bold'
                        : isDarkMode
                          ? 'text-zinc-400 hover:text-white'
                          : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Altas / Bajas ({diffMetrics.newProductsCount + diffMetrics.deletedCount})
                  </button>
                )}
                {priceListMatchedSkuSet && priceListMatchedSkuSet.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setFilterMode('pricelist_matches')}
                    className={`px-2.5 py-1 text-[10px] font-semibold transition-all cursor-pointer border-l ${
                      isDarkMode ? 'border-white/10' : 'border-slate-200'
                    } ${
                      filterMode === 'pricelist_matches'
                        ? isDarkMode
                          ? 'bg-white text-zinc-950 font-bold'
                          : 'bg-[#18181b] text-white font-bold'
                        : isDarkMode
                          ? 'text-zinc-400 hover:text-white'
                          : 'text-slate-600 hover:text-slate-900'
                    }`}
                    title="Mostrar únicamente los productos que coinciden con el Price List para editarlos"
                  >
                    Coincidencias ({priceListMatchedSkuSet.size})
                  </button>
                )}
              </div>

              {/* Indicador de filtro activo ejecutado por el MCP o Tipología */}
              {mcpActiveSkuFilter && (
                <div
                  className={`flex items-center gap-1.5 px-2 py-1 border rounded-md text-[9.5px] font-mono select-none ${
                    isDarkMode
                      ? 'bg-white/10 border-white/20 text-white'
                      : 'bg-slate-900 text-white border-slate-900'
                  }`}
                >
                  <Sparkles size={10} className={`${isDarkMode ? 'text-zinc-300' : 'text-zinc-200'} shrink-0`} />
                  <span>Filtro activo: {mcpActiveSkuFilter.label}</span>
                  {mcpActiveSkuFilter.targetCol && (
                    <span className="opacity-80">
                      · Columna: <strong className="underline underline-offset-2">{mcpActiveSkuFilter.targetCol}</strong>
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setMcpActiveSkuFilter(null);
                      setSelectedFamilyFilter('');
                      setSelectedTypologyFilter('');
                    }}
                    className="ml-0.5 opacity-70 hover:opacity-100 cursor-pointer"
                    title="Quitar filtro de la tabla"
                  >
                    <X size={10} />
                  </button>
                </div>
              )}
            </div>

            {/* Acciones de matriz: Nuevo Producto, Ajuste Masivo, Restaurar */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleAddNewProduct}
                className={`px-2.5 py-1 rounded-md text-[10.5px] font-semibold border flex items-center gap-1 transition-all cursor-pointer ${
                  isDarkMode
                    ? 'bg-white/5 hover:bg-white/15 text-zinc-200 border-white/15'
                    : 'bg-white hover:bg-slate-100 text-slate-800 border-slate-200'
                }`}
              >
                <Plus size={11} />
                <span>Nuevo Producto</span>
              </button>

              {/* Botón directo de Ejecutar Proceso / Comparación en Vivo (abre modal de pre-revisión) */}
              <button
                type="button"
                disabled={isRunningAudit}
                onClick={() => {
                  if (activeCell) {
                    commitCellEdit(activeCell, cellDraft);
                    setActiveCell(null);
                  }
                  setShowComparisonConfirm(true);
                }}
                className={`px-2.5 py-1 rounded-md text-[10.5px] font-semibold border flex items-center gap-1.5 transition-all cursor-pointer ${
                  isRunningAudit ? 'opacity-60 cursor-not-allowed' : ''
                } ${
                  isDarkMode
                    ? 'bg-white/5 hover:bg-white/15 text-zinc-200 border-white/15'
                    : 'bg-white hover:bg-slate-100 text-slate-800 border-slate-200'
                }`}
                title="Pre-revisar resumen de cambios y ejecutar /executeProcess"
              >
                {isRunningAudit ? (
                  <RefreshCw size={11} className="animate-spin" />
                ) : (
                  <Play size={11} />
                )}
                <span>{isRunningAudit ? 'Comparando...' : 'Ejecutar Comparación'}</span>
              </button>

              {/* Botón oficial de Exportar a Excel (.xlsx) */}
              <button
                type="button"
                onClick={exportToExcel}
                className={`px-2.5 py-1 rounded-md text-[10.5px] font-semibold border flex items-center gap-1.5 transition-all cursor-pointer shadow-xs ${
                  isDarkMode
                    ? 'bg-white text-zinc-950 hover:bg-zinc-200 border-white font-bold'
                    : 'bg-[#18181b] text-white hover:bg-zinc-800 border-[#18181b] font-bold'
                }`}
                title="Descargar matriz en formato Excel (.xlsx)"
              >
                <Download size={11} />
                <span>Export Excel</span>
              </button>

              {diffMetrics.totalChanges > 0 && (
                <button
                  type="button"
                  onClick={() => persistCsvEditRaw(editRowsRef.current, deletedSkusRef.current, headersRef.current, true)}
                  disabled={syncStatus === 'saving'}
                  className={`px-2.5 py-1 rounded-md text-[10.5px] font-semibold border flex items-center gap-1 transition-all cursor-pointer disabled:opacity-50 ${
                    isDarkMode
                      ? 'bg-white/10 hover:bg-white/20 text-white border-white/20'
                      : 'bg-white hover:bg-slate-100 text-slate-800 border-slate-300'
                  }`}
                  title="Guardar borrador actual en la Biblioteca de Procesos & Catálogos"
                >
                  <Save size={11} />
                  <span className="hidden sm:inline">
                    {syncStatus === 'saving' ? 'Guardando...' : 'Guardar Borrador'}
                  </span>
                </button>
              )}

              {diffMetrics.totalChanges > 0 && (
                <button
                  type="button"
                  onClick={() => setShowResetConfirm(true)}
                  className={`px-2.5 py-1 rounded-md text-[10.5px] font-semibold border flex items-center gap-1 transition-all cursor-pointer ${
                    isDarkMode
                      ? 'bg-white/5 hover:bg-white/15 text-zinc-300 border-white/15'
                      : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                  }`}
                  title="Descartar todos los cambios y restaurar desde csv_raw"
                >
                  <RotateCcw size={11} />
                  <span className="hidden sm:inline">Restaurar Base</span>
                </button>
              )}

              {onBack && (
                <button
                  type="button"
                  onClick={async () => {
                    if (saveTimerRef.current || syncStatus === 'saving') {
                      await persistCsvEditRaw(editRowsRef.current, deletedSkusRef.current, headersRef.current, true);
                    }
                    onBack();
                  }}
                  className={`px-2.5 py-1 rounded-md text-[10.5px] font-semibold border flex items-center gap-1 transition-all cursor-pointer ${
                    isDarkMode
                      ? 'bg-white/5 hover:bg-white/15 text-zinc-300 border-white/15'
                      : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                  }`}
                  title="Guardar cambios pendientes y volver al proceso principal"
                >
                  <ArrowLeft size={11} />
                  <span className="hidden sm:inline">Volver</span>
                </button>
              )}
            </div>
          </div>

          {/* ── BARRA DESPLEGABLE DE EDICIÓN MASIVA (BULK EDIT) ── */}
          {showBulkBar && (
            <div
              className={`w-full px-3 py-2 border-b flex flex-wrap items-center justify-between gap-2 ${
                isDarkMode ? 'bg-white/[0.03] border-white/10' : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="flex flex-wrap items-center gap-2 text-[10.5px]">
                <span className="font-bold uppercase tracking-wider text-[9.5px] opacity-80">
                  Aplicar a {filteredRows.length} productos:
                </span>

                <select
                  value={bulkColumn}
                  onChange={(e) => setBulkColumn(e.target.value)}
                  className={`px-2 py-1 rounded-md border text-[10.5px] font-semibold focus:outline-none ${
                    isDarkMode ? 'bg-[#09090b] border-white/15 text-white' : 'bg-white border-slate-300 text-slate-900'
                  }`}
                >
                  <option value="List Price">List Price (Precio Base)</option>
                  {headers
                    .filter((h) => !BASE_HEADERS.includes(h))
                    .map((optCol) => (
                      <option key={optCol} value={optCol}>
                        Opción: {optCol}
                      </option>
                    ))}
                </select>

                <select
                  value={bulkMode}
                  onChange={(e) => setBulkMode(e.target.value)}
                  className={`px-2 py-1 rounded-md border text-[10.5px] font-semibold focus:outline-none ${
                    isDarkMode ? 'bg-[#09090b] border-white/15 text-white' : 'bg-white border-slate-300 text-slate-900'
                  }`}
                >
                  <option value="percent">Incremento / Descuento (%)</option>
                  <option value="add">Sumar / Restar Monto ($)</option>
                  <option value="set">Fijar Precio Exacto ($)</option>
                </select>

                <input
                  type="number"
                  step="any"
                  placeholder={bulkMode === 'percent' ? 'Ej: 5 o -10' : 'Ej: 45'}
                  value={bulkValue}
                  onChange={(e) => setBulkValue(e.target.value)}
                  className={`w-24 px-2 py-1 rounded-md border text-[10.5px] font-mono font-bold focus:outline-none ${
                    isDarkMode ? 'bg-[#09090b] border-white/20 text-white' : 'bg-white border-slate-300 text-slate-900'
                  }`}
                />

                <button
                  type="button"
                  onClick={handleApplyBulkUpdate}
                  disabled={bulkValue === ''}
                  className={`px-3 py-1 rounded-md text-[10.5px] font-bold cursor-pointer transition-all disabled:opacity-40 ${
                    isDarkMode ? 'bg-white text-zinc-950 hover:bg-zinc-200' : 'bg-[#18181b] text-white hover:bg-zinc-800'
                  }`}
                >
                  Aplicar
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowBulkBar(false)}
                className="text-[10.5px] opacity-70 hover:opacity-100 cursor-pointer flex items-center gap-1"
              >
                <X size={12} /> Cerrar
              </button>
            </div>
          )}

          {/* ── MODAL DE CONFIRMACIÓN PARA RESTAURAR MATRIZ BASE ── */}
          {showResetConfirm && (
            <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
              <div
                className={`max-w-sm w-full rounded-xl p-5 border shadow-2xl ${
                  isDarkMode ? 'bg-[#09090b] border-white/15 text-white' : 'bg-white border-slate-200 text-slate-900'
                }`}
              >
                <h4 className="text-sm font-bold mb-1.5">¿Restaurar matriz a valores originales?</h4>
                <p className={`text-xs leading-relaxed mb-4 ${isDarkMode ? 'text-zinc-400' : 'text-slate-600'}`}>
                  Se descartarán las <strong>{diffMetrics.totalChanges} modificaciones</strong> actuales en{' '}
                  <code className="font-mono">csv_edit_raw</code> y volverá a ser idéntica a <code className="font-mono">csv_raw</code>.
                </p>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowResetConfirm(false)}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold border cursor-pointer ${
                      isDarkMode ? 'border-white/15 bg-white/5 hover:bg-white/10' : 'border-slate-200 bg-slate-100'
                    }`}
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={handleResetAllToBase}
                    className={`px-3 py-1.5 rounded-md text-xs font-bold cursor-pointer ${
                      isDarkMode ? 'bg-white text-zinc-950 hover:bg-zinc-200' : 'bg-[#18181b] text-white hover:bg-zinc-800'
                    }`}
                  >
                    Sí, restaurar todo
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ── ÁREA DE LA TABLA INTERACTIVA CON SCROLL CONTINUO VIRTUALIZADO ── */}
          <div
            ref={tableScrollRef}
            onScroll={handleTableScroll}
            className={`flex-1 w-full min-h-0 overflow-auto relative custom-scrollbar ${
              isDarkMode ? 'bg-transparent' : 'bg-white/90'
            }`}
          >
            {filteredRows.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-center bg-transparent">
                <div className={`w-9 h-9 rounded-lg flex items-center justify-center mb-2 border ${
                  isDarkMode ? 'bg-white/5 border-white/10' : 'bg-slate-100 border-slate-200'
                }`}>
                  <Search className={`w-4 h-4 ${isDarkMode ? 'text-zinc-400' : 'text-slate-400'}`} />
                </div>
                <h4 className={`text-[11px] font-semibold ${isDarkMode ? 'text-zinc-200' : 'text-slate-800'}`}>
                  No se encontraron productos con el filtro actual
                </h4>
                {filterMode !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setFilterMode('all')}
                    className={`mt-2 text-[10.5px] font-bold underline cursor-pointer ${
                      isDarkMode ? 'text-white' : 'text-slate-900'
                    }`}
                  >
                    Mostrar todos los productos
                  </button>
                )}
              </div>
            ) : (
              <table className="w-full min-w-full table-auto border-collapse text-left text-[10px] bg-transparent">
                <thead
                  className={`sticky top-0 z-20 border-b ${
                    isDarkMode ? 'bg-zinc-900/95 border-white/10' : 'bg-slate-100/95 border-slate-200'
                  }`}
                >
                  <tr>
                    {/* Columna de acción (Baja / Estado) */}
                    <th
                      className={`w-10 min-w-[40px] px-2 py-2 text-center text-[9px] font-bold uppercase tracking-wider sticky left-0 z-30 border-r border-b select-none ${
                        isDarkMode
                          ? 'text-zinc-400 bg-zinc-900/95 border-white/10'
                          : 'text-slate-500 bg-slate-100/95 border-slate-200'
                      }`}
                    >
                      #
                    </th>
                    {tableHeaders.map((h) => {
                      const isSelectedOptionCol = h === mcpActiveSkuFilter?.targetCol;
                      return (
                        <th
                          key={h}
                          className={`px-3 py-2 text-[10px] font-bold border-r border-b whitespace-nowrap uppercase tracking-wider select-none sticky top-0 transition-colors ${
                            isSelectedOptionCol
                              ? isDarkMode
                                ? 'bg-white/15 text-white border-white/30 font-black ring-1 ring-inset ring-white/20'
                                : 'bg-zinc-200 text-zinc-950 border-zinc-300 font-black ring-1 ring-inset ring-zinc-300'
                              : isDarkMode
                                ? 'bg-zinc-900/95 text-zinc-300 border-white/10'
                                : 'bg-slate-100/95 text-slate-700 border-slate-200'
                          }`}
                        >
                          <div className="flex items-center gap-1.5">
                            <span>{h || '(Empty)'}</span>
                            {isSelectedOptionCol && (
                              <span
                                className={`px-1 py-0.2 rounded text-[8px] font-mono tracking-normal uppercase ${
                                  isDarkMode
                                    ? 'bg-white text-zinc-950 font-bold'
                                    : 'bg-zinc-900 text-white font-bold'
                                }`}
                              >
                                Activa
                              </span>
                            )}
                          </div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>

                <tbody className={`bg-transparent divide-y ${isDarkMode ? 'divide-white/5' : 'divide-slate-100'}`}>
                  {virtualWindow.topSpacerHeight > 0 && (
                    <tr aria-hidden="true" style={{ height: `${virtualWindow.topSpacerHeight}px` }}>
                      <td colSpan={tableHeaders.length + 1} className="p-0 border-0" />
                    </tr>
                  )}

                  {virtualWindow.visibleRows.map(({ row, originalIdx }, localIdx) => {
                    const filteredIdx = virtualWindow.startIdx + localIdx;
                    const sku = String(row['Model #'] || '').trim();
                    const isRowDeleted = deletedSkus.has(sku);
                    const isNewRow = !!row._isNewRow;
                    const baseRow = baseRowMap.get(sku);

                    const isOptionSelected = Boolean(mcpActiveSkuFilter?.targetCol && !isRowDeleted);

                    return (
                      <tr
                        key={`${sku}-${originalIdx}`}
                        style={{ height: `${ROW_HEIGHT}px` }}
                        className={`transition-colors group ${
                          isRowDeleted
                            ? 'opacity-40 line-through bg-transparent'
                            : isOptionSelected
                              ? isDarkMode
                                ? 'bg-white/[0.06] hover:bg-white/[0.10]'
                                : 'bg-zinc-100/85 hover:bg-zinc-200/75'
                              : isDarkMode
                                ? 'bg-transparent hover:bg-white/[0.04]'
                                : 'bg-transparent hover:bg-slate-50/80'
                        }`}
                      >
                        {/* Celda de Acción (Eliminar / Restaurar fila) */}
                        <td
                          className={`px-2 py-1 text-center text-[9.5px] font-bold border-r border-b sticky left-0 z-10 font-mono select-none ${
                            isDarkMode
                              ? isOptionSelected
                                ? 'text-zinc-200 border-white/10 bg-zinc-800/95 group-hover:bg-zinc-750/95'
                                : 'text-zinc-400 border-white/5 bg-zinc-900/95 group-hover:bg-zinc-800/95'
                              : isOptionSelected
                                ? 'text-slate-700 border-slate-200 bg-slate-100/95 group-hover:bg-slate-200/95'
                                : 'text-slate-500 border-slate-100 bg-slate-50/95 group-hover:bg-slate-100'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => handleToggleDeleteRow(originalIdx)}
                            className={`p-0.5 rounded transition-colors cursor-pointer ${
                              isDarkMode
                                ? 'text-zinc-400 hover:text-white'
                                : 'text-slate-400 hover:text-slate-900'
                            }`}
                            title={isRowDeleted ? 'Restaurar producto al catálogo' : 'Dar de baja este producto en csv_edit_raw'}
                          >
                            {isRowDeleted ? <Undo2 size={11} /> : <Trash2 size={11} />}
                          </button>
                        </td>

                        {tableHeaders.map((colKey, colIdx) => {
                          const isSkuCol = colIdx === 0;
                          const isPriceCol = isBasePriceColumn(colKey);
                          const isTargetCol = colKey === mcpActiveSkuFilter?.targetCol;
                          const isOptionCol = !BASE_HEADERS.includes(colKey) && !isPriceCol;
                          const isNumeric = isPriceCol || isOptionCol;
                          const isHighlight = colKey === 'Model #' || isPriceCol || isTargetCol;

                          const currentVal = row[colKey];
                          const origVal = baseRow ? baseRow[colKey] : '';
                          const cellChanged = !isRowDeleted && !isSkuCol && isCellModified(row, colKey);
                          const isEditingThis =
                            activeCell?.rowIdx === originalIdx && activeCell?.colKey === colKey;

                          return (
                            <td
                              key={colKey}
                              onClick={() => startCellEdit(originalIdx, colKey, currentVal, isRowDeleted)}
                              className={`p-0 border-r border-b whitespace-nowrap relative transition-all ${
                                isDarkMode ? 'border-white/5' : 'border-slate-100'
                              } ${
                                isSkuCol ? '' : 'cursor-text'
                              } ${
                                cellChanged
                                  ? isDarkMode
                                    ? 'bg-white/[0.12] ring-1 ring-inset ring-white/30'
                                    : 'bg-slate-200 ring-1 ring-inset ring-slate-400'
                                  : isTargetCol
                                    ? isDarkMode
                                      ? 'bg-white/[0.08] font-semibold text-white'
                                      : 'bg-zinc-200/60 font-semibold text-zinc-950'
                                    : 'bg-transparent'
                              }`}
                            >
                              {isEditingThis ? (
                                <input
                                  ref={cellInputRef}
                                  type={isNumeric ? 'number' : 'text'}
                                  step="any"
                                  value={cellDraft}
                                  onChange={(e) => handleCellDraftChange(e.target.value)}
                                  onBlur={() => {
                                    commitCellEdit(activeCell, cellDraft, true);
                                    setActiveCell(null);
                                  }}
                                  onKeyDown={(e) => handleCellKeyDown(e, filteredIdx, colIdx)}
                                  className={`w-full min-w-[75px] px-2.5 py-1 rounded text-[10.5px] font-mono focus:outline-none ring-1 ${
                                    isDarkMode
                                      ? 'bg-[#09090b] text-white ring-white'
                                      : 'bg-white text-slate-950 ring-slate-900'
                                  }`}
                                />
                              ) : (
                                <div
                                  className={`px-3 py-1 text-[10.5px] flex items-center justify-between gap-1.5 h-[28px] ${
                                    isHighlight || cellChanged
                                      ? isDarkMode
                                        ? 'font-bold text-white font-mono'
                                        : 'font-bold text-slate-900 font-mono'
                                      : isDarkMode
                                        ? 'font-medium text-zinc-300'
                                        : 'font-medium text-slate-700'
                                  }`}
                                >
                                  <div className="flex items-center gap-1.5 truncate">
                                    {isSkuCol && isNewRow && (
                                      <span
                                        className={`px-1 py-0.2 rounded text-[8px] font-extrabold uppercase ${
                                          isDarkMode ? 'bg-white text-zinc-950' : 'bg-[#18181b] text-white'
                                        }`}
                                      >
                                        NEW
                                      </span>
                                    )}
                                    <span
                                      className={
                                        colKey === 'Model Name'
                                          ? 'max-w-[420px] 2xl:max-w-none truncate block'
                                          : isSkuCol
                                            ? 'select-text'
                                            : ''
                                      }
                                    >
                                      {currentVal !== '' && currentVal !== undefined && currentVal !== null ? (
                                        isPriceCol && !Number.isNaN(Number(currentVal)) && Number(currentVal) > 0 ? (
                                          `$${Number(currentVal).toLocaleString()}`
                                        ) : (
                                          String(currentVal)
                                        )
                                      ) : (
                                        ''
                                      )}
                                    </span>
                                  </div>

                                  {/* Botón discreto para copiar el SKU al portapapeles sin alterar la edición ni la tabla */}
                                  {isSkuCol && sku && (
                                    <button
                                      type="button"
                                      onClick={(e) => handleCopySku(sku, `${sku}-${originalIdx}`, e)}
                                      className={`p-0.5 rounded-none transition-all cursor-pointer shrink-0 ${
                                        copiedSkuKey === `${sku}-${originalIdx}`
                                          ? isDarkMode
                                            ? 'opacity-100 text-white'
                                            : 'opacity-100 text-zinc-900'
                                          : isDarkMode
                                            ? 'opacity-35 group-hover:opacity-100 text-zinc-400 hover:text-white'
                                            : 'opacity-35 group-hover:opacity-100 text-slate-400 hover:text-slate-900'
                                      }`}
                                      title={copiedSkuKey === `${sku}-${originalIdx}` ? `Copiado: ${sku}` : `Copiar SKU ${sku}`}
                                      aria-label={`Copiar SKU ${sku}`}
                                    >
                                      {copiedSkuKey === `${sku}-${originalIdx}` ? (
                                        <Check size={11} />
                                      ) : (
                                        <Copy size={11} />
                                      )}
                                    </button>
                                  )}

                                  {/* Si la celda fue modificada respecto a csv_raw, mostrar valor previo y botón revertir */}
                                  {cellChanged && !isNewRow && (
                                    <div className="flex items-center gap-1 shrink-0">
                                      <span
                                        className={`text-[9px] font-mono line-through opacity-55 ${
                                          isDarkMode ? 'text-zinc-400' : 'text-slate-500'
                                        }`}
                                        title={`Valor original en csv_raw: ${origVal !== '' ? origVal : 'Vacío'}`}
                                      >
                                        {origVal !== '' && origVal !== undefined && origVal !== null
                                          ? isPriceCol
                                            ? `$${origVal}`
                                            : String(origVal).slice(0, 10)
                                          : 'vacío'}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={(e) => revertSingleCell(originalIdx, colKey, e)}
                                        className={`p-0.5 rounded transition-colors cursor-pointer ${
                                          isDarkMode ? 'text-zinc-300 hover:text-white' : 'text-slate-600 hover:text-black'
                                        }`}
                                        title="Restaurar celda al valor original de csv_raw"
                                      >
                                        <RotateCcw size={10} />
                                      </button>
                                    </div>
                                  )}
                                </div>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}

                  {virtualWindow.bottomSpacerHeight > 0 && (
                    <tr aria-hidden="true" style={{ height: `${virtualWindow.bottomSpacerHeight}px` }}>
                      <td colSpan={tableHeaders.length + 1} className="p-0 border-0" />
                    </tr>
                  )}
                </tbody>
              </table>
            )}
          </div>

          {/* ── BARRA DE ESTADO INFERIOR (SIN PAGINACIÓN, CON RESUMEN DE FILAS) ── */}
          <div
            className={`w-full flex items-center justify-between py-1.5 px-3 bg-transparent border-t text-[10px] font-medium select-none ${
              isDarkMode ? 'border-white/10 text-zinc-400' : 'border-slate-200 text-slate-500'
            }`}
          >
            <div className="flex items-center gap-2">
              <span>
                Cols: <strong className={isDarkMode ? 'text-zinc-200' : 'text-slate-700'}>{tableHeaders.length}</strong>
                {tableHeaders.length !== headers.length && (
                  <span className="opacity-75"> (de {headers.length} totales)</span>
                )}
              </span>
              <span className={isDarkMode ? 'text-white/20' : 'text-slate-300'}>•</span>
              <span>
                Showing <strong className={isDarkMode ? 'text-zinc-200' : 'text-slate-700'}>{filteredRows.length}</strong> of{' '}
                <strong className={isDarkMode ? 'text-zinc-200' : 'text-slate-700'}>{editRows.length}</strong> rows
              </span>
            </div>

            <div className="flex items-center gap-1.5 font-mono text-[9.5px] opacity-80">
              <span>
                {filteredRows.length > 0
                  ? `${virtualWindow.startIdx + 1}–${virtualWindow.endIdx} rendered`
                  : '0 rendered'}
              </span>
            </div>
          </div>
        </div>

        {/* ── SEPARADOR INTERACTIVO ARRASTRABLE (SPLITTER REDIMENSIONABLE HASTA 50VW) ── */}
        <div
          role="separator"
          aria-orientation="vertical"
          onMouseDown={handleStartResize}
          onDoubleClick={handleResetResize}
          className={`hidden lg:flex flex-col items-center justify-center w-2 relative z-30 shrink-0 cursor-col-resize select-none group transition-colors ${
            isResizingChat
              ? isDarkMode ? 'bg-white/10' : 'bg-slate-300'
              : isDarkMode ? 'bg-transparent hover:bg-white/5' : 'bg-transparent hover:bg-slate-100'
          }`}
          title="Arrastra para redimensionar el panel de Alysa (hasta 50vw). Doble clic para restablecer (28%)."
        >
          {/* Línea divisoria */}
          <div
            className={`w-px h-full transition-colors ${
              isResizingChat
                ? isDarkMode ? 'bg-white shadow-[0_0_8px_rgba(255,255,255,0.6)]' : 'bg-zinc-900'
                : isDarkMode ? 'bg-white/10 group-hover:bg-white/30' : 'bg-slate-200 group-hover:bg-slate-400'
            }`}
          />
          {/* Manija central de agarre táctil */}
          <div
            className={`absolute w-1 h-9 rounded-full transition-all duration-150 pointer-events-none ${
              isResizingChat
                ? isDarkMode ? 'bg-white scale-y-125' : 'bg-zinc-950 scale-y-125'
                : isDarkMode
                  ? 'bg-zinc-600 group-hover:bg-zinc-300'
                  : 'bg-slate-400 group-hover:bg-slate-700'
            }`}
          />

          {/* Badge flotante que muestra el ancho exacto durante el arrastre */}
          {isResizingChat && (
            <div className="absolute top-3 right-3 px-2 py-0.5 rounded text-[9.5px] font-mono font-bold bg-zinc-950/95 border border-white/20 text-white shadow-2xl pointer-events-none z-50 whitespace-nowrap">
              Chat: {Math.round(chatWidthPercent)}% / 50vw máx
            </div>
          )}
        </div>

        {/* ── COLUMNA DERECHA: PRICE LIST SKU MATCHER + CHAT ALYSA (RESIZABLE HASTA 50VW) ── */}
        <aside
          style={isLgScreen ? { width: `${chatWidthPercent}%` } : undefined}
          className={`w-full shrink-0 h-[340px] lg:h-full border-t lg:border-t-0 flex flex-col overflow-hidden relative ${
            isDarkMode ? 'bg-transparent' : 'bg-white/60'
          }`}
        >
          {/* Selector superior sobre el recuadro para alternar entre Price List Matcher y Chat Alysa */}
          <div
            className={`px-3 py-1.5 border-b flex items-center gap-1 shrink-0 ${
              isDarkMode ? 'border-white/10 bg-zinc-950/70' : 'border-slate-200 bg-slate-100/80'
            }`}
          >
            <button
              type="button"
              onClick={() => setRightPanelMode('matcher')}
              className={`flex-1 py-1 px-2 rounded text-[10px] font-semibold transition-colors cursor-pointer ${
                rightPanelMode === 'matcher'
                  ? isDarkMode
                    ? 'bg-white text-zinc-950 font-bold'
                    : 'bg-[#18181b] text-white font-bold'
                  : isDarkMode
                    ? 'text-zinc-400 hover:text-white'
                    : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Price List Matcher
            </button>
            <button
              type="button"
              onClick={() => setRightPanelMode('chat')}
              className={`flex-1 py-1 px-2 rounded text-[10px] font-semibold transition-colors cursor-pointer ${
                rightPanelMode === 'chat'
                  ? isDarkMode
                    ? 'bg-white text-zinc-950 font-bold'
                    : 'bg-[#18181b] text-white font-bold'
                  : isDarkMode
                    ? 'text-zinc-400 hover:text-white'
                    : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Chat Alysa (MCP)
            </button>
          </div>

          {rightPanelMode === 'matcher' ? (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <PriceListMatcherPanel
                key={initialMatcherPayload?.fileName || 'default'}
                isDarkMode={isDarkMode}
                initialReconcileResult={initialMatcherPayload?.data || null}
                initialFileName={initialMatcherPayload?.fileName || ''}
                apiURL={apiURL}
                getAuthHeaders={getAuthHeaders}
                getActiveTenantKey={getActiveTenantKey}
                catalogName={catalogName}
                matrixHeaders={headers}
                baseRows={baseRows}
                editRows={editRows}
                mcpActiveSkuFilter={mcpActiveSkuFilter}
                onApplySkuFilter={(skus, label) => {
                  if (!Array.isArray(skus) || skus.length === 0) return;
                  setMcpActiveSkuFilter({
                    label: label || `Price List (${skus.length} SKUs)`,
                    targetCol: null,
                    skuSet: new Set(skus)
                  });
                }}
                onClearSkuFilter={() => {
                  setMcpActiveSkuFilter(null);
                }}
                onMatchComplete={(skus) => {
                  if (Array.isArray(skus) && skus.length > 0) {
                    setPriceListMatchedSkuSet(new Set(skus));
                  } else {
                    setPriceListMatchedSkuSet(null);
                    setFilterMode((prev) => (prev === 'pricelist_matches' ? 'all' : prev));
                  }
                }}
                onInjectToMatrix={handleInjectPriceListMatches}
                canUndoInject={canUndoPriceListInject}
                onUndoInject={handleUndoPriceListInject}
                onOpenAlysaChat={(summaryPrompt) => {
                  setRightPanelMode('chat');
                  if (summaryPrompt) {
                    setChatInputUi(summaryPrompt);
                  }
                }}
              />
            </div>
          ) : (
            <>
              {/* Área de mensajes del chat conectado al MCP del Backend */}
              <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-4 space-y-3.5 custom-scrollbar select-text cursor-text">
                <div className="flex items-start gap-2.5">
                  <div className="flex-shrink-0 flex items-center justify-center pt-0.5">
                    <svg viewBox="0 0 1000 1000" xmlns="http://www.w3.org/2000/svg" className="w-5 h-5 flex-shrink-0 drop-shadow-sm">
                      <rect x="593" y="197" width="153" height="149" rx="32" fill={isDarkMode ? '#d4d4d8' : '#27272a'} />
                      <rect x="766" y="232" width="106" height="101" rx="22" fill="#a1a1aa" />
                      <rect x="740" y="350" width="176" height="174" rx="36" fill={isDarkMode ? '#ffffff' : '#18181b'} />
                      <path
                        d="M 353 202 L 340 221 L 223 471 L 72 773 L 69 784 L 72 795 L 88 805 L 258 805 L 269 801 L 278 791 L 440 452 L 445 449 L 527 606 L 389 608 L 383 611 L 375 626 L 371 697 L 377 706 L 567 707 L 581 718 L 621 793 L 629 801 L 640 805 L 840 804 L 847 799 L 852 789 L 849 776 L 702 542 L 590 356 L 506 205 L 491 197 L 365 197 Z"
                        fill={isDarkMode ? '#ffffff' : '#18181b'}
                      />
                    </svg>
                  </div>
                  <div className="flex flex-col min-w-0 flex-1 gap-1.5">
                    <div className="flex items-baseline gap-1.5 px-0.5">
                      <span className={`text-[10px] font-bold tracking-wide ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>Alysa</span>
                      <span className={`text-[9px] font-mono ${isDarkMode ? 'text-zinc-500' : 'text-gray-400'}`}>mcp::csv_edit_matrix + RAG</span>
                    </div>
                    <div className={`p-3 border rounded-xl text-[11px] leading-relaxed space-y-2 shadow-sm ${isDarkMode ? 'bg-[#09090b]/80 border-white/10 text-zinc-300' : 'bg-white border-slate-200 text-gray-700'}`}>
                      <p>
                        Welcome to the <strong className={isDarkMode ? 'text-white' : 'text-slate-900'}>Catalog Matrix Live Editor</strong>. Ask me to filter by price, category, or Model Name, or apply batch updates on <code className="font-mono text-[10px]">csv_edit_raw</code>.
                      </p>
                      <div className={`pt-2 border-t text-[10px] font-mono ${isDarkMode ? 'border-white/10 text-zinc-400' : 'border-slate-200 text-slate-600'}`}>
                        Type <strong className={isDarkMode ? 'text-white' : 'text-zinc-900'}>/</strong> to filter by options and typologies.
                      </div>
                    </div>
                  </div>
                </div>

                {chatMessages.map((msg) =>
                  msg.role === 'user' ? (
                    <div key={msg.id} className="flex justify-end">
                      <div className={`max-w-[88%] px-3 py-2 border rounded-xl text-[11px] leading-relaxed ${isDarkMode ? 'bg-white/10 border-white/15 text-white' : 'bg-zinc-900 border-zinc-900 text-white'}`}>
                        {msg.text}
                      </div>
                    </div>
                  ) : (
                    <div key={msg.id} className="flex items-start gap-2.5">
                      <div className="flex flex-col min-w-0 flex-1 gap-1">
                        <div className={`p-3 border rounded-xl text-[11px] leading-relaxed ${isDarkMode ? 'bg-[#09090b]/80 border-white/10 text-zinc-200' : 'bg-white border-slate-200 text-slate-800'}`}>
                          <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.text || ''}</ReactMarkdown>
                        </div>
                      </div>
                    </div>
                  )
                )}

                {isMcpThinking && (
                  <div className={`px-3 py-2 rounded-xl border text-[10.5px] font-mono ${isDarkMode ? 'bg-white/[0.03] border-white/10 text-zinc-400' : 'bg-slate-50 border-slate-200 text-slate-500'}`}>
                    Alysa está procesando tu solicitud en la matriz...
                  </div>
                )}
                <div ref={chatScrollEndRef} />
              </div>

              {/* Footer de entrada del chat + menú / */}
              <footer className={`p-3 border-t relative shrink-0 ${isDarkMode ? 'border-white/10 bg-zinc-950/60' : 'border-slate-200 bg-white/90'}`}>
                {activeSlashMatch && (
                  <div className={`absolute bottom-full left-3 right-3 mb-2 max-h-48 overflow-y-auto rounded-xl border shadow-xl z-40 p-1.5 space-y-0.5 ${isDarkMode ? 'bg-zinc-950 border-white/15 text-zinc-200' : 'bg-white border-slate-200 text-slate-800'}`}>
                    {filteredSlashCommands.length === 0 ? (
                      <div className="px-2.5 py-2 text-[10px] opacity-60">
                        No tools found matching &quot;{`/${activeSlashMatch.query}`}&quot;
                      </div>
                    ) : (
                      filteredSlashCommands.slice(0, 12).map((tool) => (
                        <button
                          key={tool.id || tool.command || tool.label}
                          type="button"
                          onClick={() => handleToolCommandClick(tool)}
                          className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[10.5px] flex items-center justify-between gap-2 cursor-pointer ${isDarkMode ? 'hover:bg-white/10' : 'hover:bg-slate-100'}`}
                        >
                          <span className="font-mono font-semibold truncate">{tool.displayName || tool.label}</span>
                          <span className="text-[9px] opacity-60 truncate">{tool.group || tool.description || ''}</span>
                        </button>
                      ))
                    )}
                  </div>
                )}

                <div className={`rounded-xl border p-2 space-y-1.5 ${isDarkMode ? 'bg-black/40 border-white/15' : 'bg-slate-50 border-slate-300'}`}>
                  <textarea
                    rows={2}
                    value={chatInputUi}
                    onChange={(e) => setChatInputUi(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        handleSendMatrixChat();
                      }
                    }}
                    placeholder="Pregunta o instruye a Alysa (ej. 'Filter chairs', '+5% List Price', '/undo')..."
                    className={`w-full bg-transparent text-[11px] outline-none resize-none ${isDarkMode ? 'text-white placeholder:text-zinc-500' : 'text-slate-900 placeholder:text-slate-400'}`}
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-[9px] font-mono ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`}>
                      {chatInputUi.length > 0 ? `${chatInputUi.length} chars` : 'Escribe / para comandos'}
                    </span>
                    {isMcpThinking ? (
                      <button
                        type="button"
                        onClick={handleStopMatrixChat}
                        className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-semibold cursor-pointer border ${isDarkMode ? 'bg-white/10 text-white border-white/25 hover:bg-white/15' : 'bg-slate-200 text-slate-900 border-slate-300'}`}
                      >
                        <Square size={10} className="fill-current" />
                        <span>Stop</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleSendMatrixChat()}
                        disabled={!chatInputUi.trim()}
                        className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-semibold transition-all ${
                          chatInputUi.trim()
                            ? isDarkMode
                              ? 'bg-white text-zinc-950 hover:bg-zinc-200 font-bold cursor-pointer'
                              : 'bg-[#18181b] text-white hover:bg-[#27272a] cursor-pointer'
                            : isDarkMode
                              ? 'bg-white/10 text-zinc-500 border border-white/10 cursor-not-allowed'
                              : 'bg-gray-100 text-gray-400 border border-gray-200 cursor-not-allowed'
                        }`}
                      >
                        <span>Send</span>
                        <SendHorizonal size={11} />
                      </button>
                    )}
                  </div>
                </div>
              </footer>
            </>
          )}
        </aside>
      </div>

      {/* ── MODAL DE PRE-REVISIÓN Y CONFIRMACIÓN ANTES DE EJECUTAR COMPARACIÓN ── */}
      {showComparisonConfirm &&
        preComparisonSummary &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[10000] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 select-text"
            onClick={() => setShowComparisonConfirm(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-xl border rounded-none shadow-2xl overflow-hidden font-sans ${
                isDarkMode
                  ? 'bg-[#09090b] border-white/20 text-zinc-100'
                  : 'bg-white border-slate-300 text-slate-900'
              }`}
            >
              {/* Barra superior monocromática */}
              <div
                className={`px-5 py-3 border-b flex items-center justify-between gap-3 ${
                  isDarkMode ? 'bg-white/[0.03] border-white/10' : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`px-1.5 py-0.5 text-[9px] font-mono font-bold uppercase tracking-widest border rounded-none shrink-0 ${
                      isDarkMode
                        ? 'bg-white text-zinc-950 border-white'
                        : 'bg-slate-900 text-white border-slate-900'
                    }`}
                  >
                    Pre-Revisión
                  </span>
                  <span className="text-xs font-bold font-mono truncate">
                    {catalogName || 'Catálogo Activo'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowComparisonConfirm(false)}
                  className={`p-1 border rounded-none transition-colors cursor-pointer ${
                    isDarkMode
                      ? 'bg-white/5 border-white/15 text-zinc-400 hover:text-white hover:bg-white/15'
                      : 'bg-white border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-100'
                  }`}
                  title="Cerrar (Esc)"
                >
                  <X size={13} />
                </button>
              </div>

              {/* Cuerpo con mensaje plantilla y desglose exacto */}
              <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto custom-scrollbar">
                <div className="space-y-1.5">
                  <h3 className={`text-sm font-bold tracking-tight ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                    Confirmación previa a la comparación
                  </h3>
                  <p
                    className={`text-xs leading-relaxed p-3.5 border rounded-none ${
                      isDarkMode
                        ? 'bg-white/[0.03] border-white/10 text-zinc-200'
                        : 'bg-slate-50 border-slate-200 text-slate-700'
                    }`}
                  >
                    {preComparisonSummary.narrative}
                  </p>
                </div>

                {/* Resumen numérico en 4 bloques */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div
                    className={`p-2.5 border rounded-none ${
                      isDarkMode ? 'bg-white/[0.02] border-white/10' : 'bg-white border-slate-200'
                    }`}
                  >
                    <div className={`text-[9px] font-mono uppercase tracking-wider ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                      List Price
                    </div>
                    <div className="text-base font-extrabold font-mono mt-0.5">
                      {preComparisonSummary.listPriceCount}
                    </div>
                    <div className={`text-[9.5px] ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`}>
                      {preComparisonSummary.listPriceCount === 1 ? 'producto' : 'productos'}
                    </div>
                  </div>

                  <div
                    className={`p-2.5 border rounded-none ${
                      isDarkMode ? 'bg-white/[0.02] border-white/10' : 'bg-white border-slate-200'
                    }`}
                  >
                    <div className={`text-[9px] font-mono uppercase tracking-wider ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                      Option Prices
                    </div>
                    <div className="text-base font-extrabold font-mono mt-0.5">
                      {preComparisonSummary.optionCellsCount}
                    </div>
                    <div className={`text-[9.5px] ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`}>
                      en {preComparisonSummary.optionProductsCount} {preComparisonSummary.optionProductsCount === 1 ? 'prod.' : 'prods.'}
                    </div>
                  </div>

                  <div
                    className={`p-2.5 border rounded-none ${
                      isDarkMode ? 'bg-white/[0.02] border-white/10' : 'bg-white border-slate-200'
                    }`}
                  >
                    <div className={`text-[9px] font-mono uppercase tracking-wider ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                      Agregados
                    </div>
                    <div className="text-base font-extrabold font-mono mt-0.5">
                      +{preComparisonSummary.addedSkus.length}
                    </div>
                    <div className={`text-[9.5px] ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`}>
                      nuevos
                    </div>
                  </div>

                  <div
                    className={`p-2.5 border rounded-none ${
                      isDarkMode ? 'bg-white/[0.02] border-white/10' : 'bg-white border-slate-200'
                    }`}
                  >
                    <div className={`text-[9px] font-mono uppercase tracking-wider ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                      Eliminados
                    </div>
                    <div className="text-base font-extrabold font-mono mt-0.5">
                      -{preComparisonSummary.deletedSkusList.length}
                    </div>
                    <div className={`text-[9.5px] ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`}>
                      bajas
                    </div>
                  </div>
                </div>

                {/* Desglose detallado por cada Option Price modificado */}
                {preComparisonSummary.optionBreakdown.length > 0 && (
                  <div
                    className={`border rounded-none ${
                      isDarkMode ? 'border-white/10 bg-black/40' : 'border-slate-200 bg-slate-50/70'
                    }`}
                  >
                    <div
                      className={`px-3 py-1.5 border-b text-[9.5px] font-mono font-bold uppercase tracking-wider ${
                        isDarkMode ? 'border-white/10 text-zinc-400' : 'border-slate-200 text-slate-600'
                      }`}
                    >
                      Detalle de Option Prices actualizados ({preComparisonSummary.optionBreakdown.length})
                    </div>
                    <div className="max-h-32 overflow-y-auto divide-y divide-white/[0.06] custom-scrollbar">
                      {preComparisonSummary.optionBreakdown.map((opt) => (
                        <div
                          key={opt.col}
                          className="px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] font-mono"
                        >
                          <span className="truncate font-semibold">{opt.col}</span>
                          <span className={`shrink-0 ${isDarkMode ? 'text-zinc-400' : 'text-slate-600'}`}>
                            {opt.count} {opt.count === 1 ? 'producto' : 'productos'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Muestra de SKUs agregados o eliminados si existen */}
                {(preComparisonSummary.addedSkus.length > 0 || preComparisonSummary.deletedSkusList.length > 0) && (
                  <div className="space-y-1.5 text-[10.5px] font-mono">
                    {preComparisonSummary.addedSkus.length > 0 && (
                      <div className={isDarkMode ? 'text-zinc-300' : 'text-slate-700'}>
                        <span className="opacity-65">Nuevos: </span>
                        <span className="font-bold">
                          {preComparisonSummary.addedSkus.slice(0, 8).join(', ')}
                          {preComparisonSummary.addedSkus.length > 8
                            ? ` (+${preComparisonSummary.addedSkus.length - 8} más)`
                            : ''}
                        </span>
                      </div>
                    )}
                    {preComparisonSummary.deletedSkusList.length > 0 && (
                      <div className={isDarkMode ? 'text-zinc-300' : 'text-slate-700'}>
                        <span className="opacity-65">Eliminados: </span>
                        <span className="font-bold">
                          {preComparisonSummary.deletedSkusList.slice(0, 8).join(', ')}
                          {preComparisonSummary.deletedSkusList.length > 8
                            ? ` (+${preComparisonSummary.deletedSkusList.length - 8} más)`
                            : ''}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Pie de acciones */}
              <div
                className={`px-5 py-3 border-t flex items-center justify-end gap-2 ${
                  isDarkMode ? 'bg-white/[0.02] border-white/10' : 'bg-slate-50 border-slate-200'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setShowComparisonConfirm(false)}
                  className={`px-3.5 py-1.5 rounded-none text-xs font-semibold border transition-colors cursor-pointer ${
                    isDarkMode
                      ? 'bg-white/5 hover:bg-white/10 text-zinc-300 border-white/15'
                      : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300'
                  }`}
                >
                  Seguir editando
                </button>
                <button
                  type="button"
                  disabled={isRunningAudit}
                  onClick={() => {
                    setShowComparisonConfirm(false);
                    handleExecuteComparison();
                  }}
                  className={`px-4 py-1.5 rounded-none text-xs font-bold border flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
                    isDarkMode
                      ? 'bg-white text-zinc-950 hover:bg-zinc-200 border-white'
                      : 'bg-[#18181b] text-white hover:bg-zinc-800 border-[#18181b]'
                  }`}
                >
                  <Play size={11} />
                  <span>Confirmar y Ejecutar Comparación</span>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

