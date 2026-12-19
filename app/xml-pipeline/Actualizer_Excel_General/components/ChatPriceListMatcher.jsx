'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import { CheckCircle2, Download, Play, Search, Sparkles, Table } from 'lucide-react';
import PriceListMatcherPanel from './PriceListMatcherPanel.jsx';
import { applyExcelVisualStyling } from './XML_Results_General.jsx';
import {
  getActiveProcessHistoryIdSync,
  getActiveTenantKey,
  getActiveTenantKeySync,
  getAuthHeaders,
  resolveStorageContent,
  supabase,
  syncCatalogDraftToHistory,
  uploadToCatalogsStorage,
} from '@/app/lib/supabaseClient';
import { vaultGet, vaultSet } from '@/app/lib/localVault';
import { getActiveChatSessionIdSync } from '@/app/lib/chatSessionsClient';
import { BASE_HEADERS, isBasePriceColumn } from '@/app/lib/xmlMatrixParser';
import { recordClientAction } from '@/app/lib/trackingClient';

const _chatMatcherMemCache = new Map();

function buildMatcherCacheKey(tenantKey) {
  const sessionId = getActiveChatSessionIdSync();
  if (sessionId) return `pricelist_reconcile_${tenantKey}_${sessionId}`;
  const histId = getActiveProcessHistoryIdSync() || 'no_hist';
  return `pricelist_reconcile_${tenantKey}_hist_${histId}`;
}

export default function ChatPriceListMatcher({ isDarkMode = true }) {
  const initialKey = typeof window !== 'undefined' ? buildMatcherCacheKey(getActiveTenantKeySync()) : '';
  const initialMem = initialKey ? _chatMatcherMemCache.get(initialKey) : null;

  const [matrixState, setMatrixState] = useState(() =>
    initialMem
      ? {
          loading: false,
          headers: initialMem.headers,
          rows: initialMem.rows,
          catalogName: initialMem.catalogName,
          initialReconcile: initialMem.initialReconcile,
          initialFileName: initialMem.initialFileName,
        }
      : {
          loading: true,
          headers: [],
          rows: [],
          catalogName: 'Catalog',
          initialReconcile: null,
          initialFileName: '',
        }
  );
  const [canUndoInject, setCanUndoInject] = useState(false);
  const [syncNotice, setSyncNotice] = useState('');
  const [showInjectedPreview, setShowInjectedPreview] = useState(() => Boolean(initialMem?.injected));
  const [injectedSkuSet, setInjectedSkuSet] = useState(() => new Set(initialMem?.injectedSkus || []));
  const [previewSearch, setPreviewSearch] = useState('');
  const [previewVisibleLimit, setPreviewVisibleLimit] = useState(100);
  const [isTriggeringCompare, setIsTriggeringCompare] = useState(false);

  const rowsRef = useRef(initialMem?.rows || []);
  const headersRef = useRef(initialMem?.headers || []);
  const preInjectRowsRef = useRef(null);
  const baseCsvTextRef = useRef('');
  const latestEditCsvRef = useRef('');

  const apiURL =
    process.env.NEXT_PUBLIC_API_URL ||
    process.env.NEXT_PUBLIC_BACKEND_URL ||
    'https://servex-ai-back.onrender.com';

  const getCacheKey = useCallback((tenantKey) => buildMatcherCacheKey(tenantKey), []);

  const resolveActiveHistoryId = useCallback(async (sessionId) => {
    const syncHistId = getActiveProcessHistoryIdSync();
    if (syncHistId) return syncHistId;
    if (!sessionId) return null;
    try {
      const { data } = await supabase
        .from('ClientsSERVEX_Chat_Sessions')
        .select('history_id')
        .eq('id', sessionId)
        .maybeSingle();
      return data?.history_id || null;
    } catch (_) {
      return null;
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    const loadMatrixAndSavedReconcile = async () => {
      try {
        const tenantKey = getActiveTenantKeySync();
        const cacheKey = getCacheKey(tenantKey);
        const currentSessionId = getActiveChatSessionIdSync() || '';
        const currentHistId = getActiveProcessHistoryIdSync();

        const [localCachedReconcile, resolvedHistId] = await Promise.all([
          typeof window !== 'undefined' ? vaultGet(cacheKey).catch(() => null) : null,
          currentHistId ? Promise.resolve(currentHistId) : resolveActiveHistoryId(currentSessionId),
        ]);

        let rawSource = '';
        let rawBaseSource = '';
        let histCatalogName = '';
        let histPlUrl = null;
        let histPlFiles = [];

        // 1. Fuente prioritaria por chat/proceso: fila propia en ClientsSERVEX_Process_History
        if (resolvedHistId) {
          try {
            const { data: histRow } = await supabase
              .from('ClientsSERVEX_Process_History')
              .select('csv_edit_raw, csv_new_raw, csv_raw, file_name, xml_name, pricelist_reconcile_url, pricelist_files')
              .eq('id', Number(resolvedHistId))
              .maybeSingle();
            if (histRow) {
              rawBaseSource = histRow.csv_raw || '';
              rawSource = histRow.csv_edit_raw || histRow.csv_new_raw || histRow.csv_raw || '';
              histCatalogName = histRow.file_name || histRow.xml_name || '';
              histPlUrl = histRow.pricelist_reconcile_url || null;
              histPlFiles = Array.isArray(histRow.pricelist_files) ? histRow.pricelist_files : [];
            }
          } catch (_) {}
        }

        // 2. Fallback al workspace activo solo si el proceso aún no tiene matriz en historial
        if (!rawBaseSource) {
          rawBaseSource =
            (typeof window !== 'undefined' && (await vaultGet(`csv_raw_${tenantKey}`))) ||
            (typeof window !== 'undefined' && localStorage.getItem(`csv_raw_${tenantKey}`)) ||
            (typeof window !== 'undefined' && sessionStorage.getItem('csv_raw')) ||
            '';
        }
        if (!rawSource) {
          rawSource =
            (typeof window !== 'undefined' && (await vaultGet(`csv_edit_raw_${tenantKey}`))) ||
            (typeof window !== 'undefined' && localStorage.getItem(`csv_edit_raw_${tenantKey}`)) ||
            (typeof window !== 'undefined' && sessionStorage.getItem('csv_edit_raw')) ||
            rawBaseSource ||
            '';
        }

        const [csvText, baseCsvText] = await Promise.all([
          rawSource ? resolveStorageContent(rawSource) : Promise.resolve(''),
          rawBaseSource && rawBaseSource !== rawSource
            ? resolveStorageContent(rawBaseSource)
            : Promise.resolve(''),
        ]);
        baseCsvTextRef.current = baseCsvText || (rawBaseSource === rawSource ? csvText : '') || '';
        const firstLine = csvText ? csvText.split(/\r?\n/)[0] || '' : '';
        const delimiter = firstLine.includes(';') ? ';' : ',';
        const parsed = csvText
          ? Papa.parse(csvText, {
              header: true,
              delimiter,
              skipEmptyLines: true,
            })
          : { meta: { fields: [] }, data: [] };

        const headers = parsed.meta?.fields || [];
        const rows = parsed.data || [];
        const catName =
          histCatalogName ||
          (typeof window !== 'undefined' &&
            (localStorage.getItem(`active_catalog_name_${tenantKey}`) ||
              sessionStorage.getItem('active_catalog_name'))) ||
          'Catalog';

        const currentSkuCount = rows.length;

        const isCompatibleReconcile = (candidate) => {
          if (!candidate || !candidate.reconciliation) return false;
          const meta = candidate._isolation_meta || {};
          if (meta.session_id && currentSessionId && meta.session_id !== currentSessionId) return false;
          if (meta.history_id && currentHistId && String(meta.history_id) !== String(currentHistId)) return false;
          const savedSkuCount = candidate?.coverage?.total_xml_skus;
          if (savedSkuCount && currentSkuCount && Number(savedSkuCount) !== Number(currentSkuCount)) return false;
          if (meta.catalog_name && catName && meta.catalog_name !== catName) return false;
          return true;
        };

        let initialReconcile = isCompatibleReconcile(localCachedReconcile?.data)
          ? localCachedReconcile.data
          : null;
        let initialFileName = initialReconcile ? localCachedReconcile?.fileName || '' : '';

        let hydratedInjected = Boolean(localCachedReconcile?.injected);
        let hydratedInjectedSkus = Array.isArray(localCachedReconcile?.injectedSkus)
          ? localCachedReconcile.injectedSkus
          : [];

        // Si no está en IndexedDB, hidratar primero desde ClientsSERVEX_Chat_Sessions.metadata.pricelist_state (aislado por chat)
        // y como respaldo desde ClientsSERVEX_Process_History (por history_id)
        if (!initialReconcile && currentSessionId) {
          try {
            let candidateUrl = null;
            let candidateFiles = [];
            let resolvedHistId = currentHistId;

            const { data: sessRow } = await supabase
              .from('ClientsSERVEX_Chat_Sessions')
              .select('history_id, metadata')
              .eq('id', currentSessionId)
              .maybeSingle();

            if (!resolvedHistId && sessRow?.history_id) {
              resolvedHistId = sessRow.history_id;
            }

            const sessPlState = sessRow?.metadata?.pricelist_state;
            if (sessPlState?.injected) {
              hydratedInjected = true;
              if (Array.isArray(sessPlState.injected_skus)) {
                hydratedInjectedSkus = sessPlState.injected_skus;
              }
            }
            if (sessPlState?.pricelist_reconcile_url) {
              candidateUrl = sessPlState.pricelist_reconcile_url;
              candidateFiles = Array.isArray(sessPlState.pricelist_files) ? sessPlState.pricelist_files : [];
            } else if (histPlUrl) {
              candidateUrl = histPlUrl;
              candidateFiles = histPlFiles;
            } else if (resolvedHistId) {
              const { data: histRow } = await supabase
                .from('ClientsSERVEX_Process_History')
                .select('pricelist_reconcile_url, pricelist_files')
                .eq('id', Number(resolvedHistId))
                .maybeSingle();
              if (histRow?.pricelist_reconcile_url) {
                candidateUrl = histRow.pricelist_reconcile_url;
                candidateFiles = Array.isArray(histRow.pricelist_files) ? histRow.pricelist_files : [];
              }
            }

            if (candidateUrl) {
              const jsonText = await resolveStorageContent(candidateUrl);
              if (jsonText) {
                const parsedJson = JSON.parse(jsonText);
                if (isCompatibleReconcile(parsedJson)) {
                  initialReconcile = parsedJson;
                  initialFileName =
                    candidateFiles.map((f) => f?.file_name).filter(Boolean).join(' + ') ||
                    parsedJson.file_name ||
                    'Price List guardado';
                  vaultSet(cacheKey, {
                    data: initialReconcile,
                    fileName: initialFileName,
                    updatedAt: new Date().toISOString(),
                  }).catch(() => {});
                }
              }
            }
          } catch (_) {}
        }

        if (!csvText || !mounted) {
          if (mounted) {
            setMatrixState((p) => ({
              ...p,
              loading: false,
              initialReconcile,
              initialFileName,
            }));
          }
          return;
        }

        // Ceder un frame para mantener fluido el render del chat antes de parsear matrices grandes
        await new Promise((r) => setTimeout(r, 30));
        if (!mounted) return;

        if (mounted) {
          rowsRef.current = rows;
          headersRef.current = headers;
          const nextSnap = {
            loading: false,
            headers,
            rows,
            catalogName: catName,
            initialReconcile,
            initialFileName,
            injected: hydratedInjected,
            injectedSkus: hydratedInjectedSkus,
          };
          if (_chatMatcherMemCache.size >= 12) {
            const oldest = _chatMatcherMemCache.keys().next().value;
            if (oldest) _chatMatcherMemCache.delete(oldest);
          }
          _chatMatcherMemCache.set(cacheKey, nextSnap);
          React.startTransition(() => {
            setMatrixState({
              loading: false,
              headers,
              rows,
              catalogName: catName,
              initialReconcile,
              initialFileName,
            });
            if (hydratedInjected) {
              setShowInjectedPreview(true);
              setInjectedSkuSet(new Set(hydratedInjectedSkus));
            }
          });
        }
      } catch (_) {
        if (mounted) setMatrixState((p) => ({ ...p, loading: false }));
      }
    };
    loadMatrixAndSavedReconcile();
    return () => {
      mounted = false;
    };
  }, [getCacheKey, resolveActiveHistoryId]);

  const handleReconcileComplete = useCallback(
    async (finalData, fileName, sourceFiles = []) => {
      if (!finalData) return;
      const tenantKeySync = getActiveTenantKeySync();
      const cacheKey = getCacheKey(tenantKeySync);

      const currentSessionId = getActiveChatSessionIdSync() || '';
      const activeHistIdSync = await resolveActiveHistoryId(currentSessionId);
      const isolatedPayload = {
        ...finalData,
        file_name: fileName,
        saved_at: new Date().toISOString(),
        _isolation_meta: {
          session_id: currentSessionId,
          history_id: activeHistIdSync || null,
          catalog_name: matrixState.catalogName,
          total_xml_skus: rowsRef.current?.length || finalData?.coverage?.total_xml_skus || 0,
        },
      };

      if (typeof window !== 'undefined') {
        vaultSet(cacheKey, {
          data: isolatedPayload,
          fileName,
          updatedAt: new Date().toISOString(),
        }).catch(() => {});
      }
      _chatMatcherMemCache.set(cacheKey, {
        loading: false,
        headers: headersRef.current,
        rows: rowsRef.current,
        catalogName: matrixState.catalogName,
        initialReconcile: isolatedPayload,
        initialFileName: fileName,
      });

      setSyncNotice('Guardando Price List y análisis en Storage/DB...');
      try {
        const resolvedTenant = await getActiveTenantKey();
        const activeHistId = activeHistIdSync;
        const scopeFolder = activeHistId ? `proc_${activeHistId}` : `session_${currentSessionId || 'general'}`;
        const ts = Date.now();

        const uploadedFilesMeta = [];
        for (const f of Array.isArray(sourceFiles) ? sourceFiles : []) {
          if (!f || !f.name) continue;
          const safeName = f.name.replace(/[^a-zA-Z0-9._-]/g, '_');
          const filePath = `history/${resolvedTenant}/${scopeFolder}/pricelist_source_${ts}_${safeName}`;
          const fileUrl = await uploadToCatalogsStorage(
            f,
            filePath,
            f.type || 'application/octet-stream'
          );
          if (fileUrl) {
            uploadedFilesMeta.push({
              file_name: f.name,
              file_type: (f.name.split('.').pop() || '').toLowerCase(),
              size: f.size || 0,
              storage_url: fileUrl,
              session_id: currentSessionId,
              history_id: activeHistId || null,
              uploaded_at: new Date().toISOString(),
            });
          }
        }

        const reconcileJsonStr = JSON.stringify(isolatedPayload);
        const reconcilePath = `history/${resolvedTenant}/${scopeFolder}/pricelist_reconcile_${ts}.json`;
        const reconcileUrl = await uploadToCatalogsStorage(
          reconcileJsonStr,
          reconcilePath,
          'application/json'
        );

        const updatePayload = {};
        if (uploadedFilesMeta.length > 0) {
          updatePayload.pricelist_files = uploadedFilesMeta;
        }
        if (reconcileUrl) {
          updatePayload.pricelist_reconcile_url = `[STORAGE_URL]: ${reconcileUrl}`;
        }

        if (Object.keys(updatePayload).length > 0) {
          if (currentSessionId) {
            const { data: sessRow } = await supabase
              .from('ClientsSERVEX_Chat_Sessions')
              .select('metadata')
              .eq('id', currentSessionId)
              .maybeSingle();
            const nextMeta = {
              ...(sessRow?.metadata && typeof sessRow.metadata === 'object' ? sessRow.metadata : {}),
              pricelist_state: {
                ...updatePayload,
                file_name: fileName,
                catalog_name: matrixState.catalogName,
                updated_at: new Date().toISOString(),
              },
            };
            await supabase
              .from('ClientsSERVEX_Chat_Sessions')
              .update({ metadata: nextMeta })
              .eq('id', currentSessionId);
          }

          if (activeHistId) {
            await supabase
              .from('ClientsSERVEX_Process_History')
              .update({
                ...updatePayload,
                updated_at: new Date().toISOString(),
              })
              .eq('id', Number(activeHistId));
          } else {
            await supabase
              .from('ClientsSERVEX_General_Procces')
              .update(updatePayload)
              .eq('company_name', resolvedTenant);
          }
        }

        setSyncNotice('Price List y análisis guardados en nube');
      } catch (err) {
        console.warn('⚠️ Advertencia guardando Price List en Storage/DB:', err);
        setSyncNotice('Análisis guardado localmente');
      }
    },
    [getCacheKey, matrixState.catalogName, resolveActiveHistoryId]
  );

  const handleResetReconcile = useCallback(async () => {
    const tenantKeySync = getActiveTenantKeySync();
    const cacheKey = getCacheKey(tenantKeySync);
    if (typeof window !== 'undefined') {
      vaultSet(cacheKey, null).catch(() => {});
    }
    _chatMatcherMemCache.delete(cacheKey);
    setSyncNotice('');
    setShowInjectedPreview(false);
    setInjectedSkuSet(new Set());
    try {
      const currentSessionId = getActiveChatSessionIdSync() || '';
      if (currentSessionId) {
        const { data: sessRow } = await supabase
          .from('ClientsSERVEX_Chat_Sessions')
          .select('metadata')
          .eq('id', currentSessionId)
          .maybeSingle();
        if (sessRow?.metadata?.pricelist_state) {
          const nextMeta = { ...sessRow.metadata };
          delete nextMeta.pricelist_state;
          await supabase
            .from('ClientsSERVEX_Chat_Sessions')
            .update({ metadata: nextMeta })
            .eq('id', currentSessionId);
        }
      }

      const activeHistId = await resolveActiveHistoryId(currentSessionId);
      if (activeHistId) {
        await supabase
          .from('ClientsSERVEX_Process_History')
          .update({
            pricelist_files: null,
            pricelist_reconcile_url: null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', Number(activeHistId));
      }
    } catch (_) {}
  }, [getCacheKey, resolveActiveHistoryId]);

  const persistInjectedRows = useCallback(async (rowsSnapshot, colsSnapshot) => {
    const cleanList = (rowsSnapshot || [])
      .filter((r) => String(r?.['Model #'] || '').trim() !== '')
      .map((r) => {
        const obj = {};
        colsSnapshot.forEach((h) => {
          const val = r[h];
          if (!BASE_HEADERS.includes(h) || h === 'List Price') {
            obj[h] = val !== undefined && val !== null && val !== '' && Number(val) > 0 ? val : '';
          } else {
            obj[h] = val !== undefined && val !== null ? val : '';
          }
        });
        return obj;
      });

    const csvString = Papa.unparse(cleanList, {
      columns: colsSnapshot,
      delimiter: ';',
    });
    if (!csvString) return;
    latestEditCsvRef.current = csvString;

    const tenantKey = getActiveTenantKeySync();
    if (typeof window !== 'undefined') {
      try {
        sessionStorage.setItem('has_active_live_edits', 'true');
      } catch (_) {}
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

    setSyncNotice('Guardando cambios en Export Data Client...');
    try {
      const resolvedTenant = await getActiveTenantKey();
      const activeHistId = await resolveActiveHistoryId(getActiveChatSessionIdSync() || '');
      let csvValueToPersist = csvString;

      const shouldUploadToBucket = activeHistId ? csvString.length > 12_000 : csvString.length > 200_000;
      if (shouldUploadToBucket) {
        const storagePath = activeHistId
          ? `history/${resolvedTenant}/proc_${activeHistId}/csv_edit_live.csv`
          : `csv_matrices/${resolvedTenant}/csv_edit_live.csv`;
        const stgUrl = await uploadToCatalogsStorage(csvString, storagePath, 'text/csv');
        if (stgUrl) {
          csvValueToPersist = `[STORAGE_URL]: ${stgUrl}?v=${Date.now()}`;
        }
      }

      await supabase
        .from('ClientsSERVEX_General_Procces')
        .update({ csv_edit_raw: csvValueToPersist })
        .eq('company_name', resolvedTenant);

      if (activeHistId) {
        syncCatalogDraftToHistory(csvValueToPersist, {
          companyName: resolvedTenant,
          historyId: activeHistId,
        }).catch(() => {});
      }

      setSyncNotice('Sincronizado con Export Data Client');
    } catch (err) {
      console.warn('⚠️ Advertencia guardando csv_edit_raw desde chat:', err);
      setSyncNotice('Guardado localmente (pendiente nube)');
    }
  }, []);

  const handleInjectToMatrix = useCallback(
    (_matchedRows, _clientHeaders = [], options = {}) => {
      const canonicalPriceUpdates = Array.isArray(options.canonicalPriceUpdates) ? options.canonicalPriceUpdates : [];
      const canonicalOptionUpdates = Array.isArray(options.canonicalOptionUpdates) ? options.canonicalOptionUpdates : [];
      const canonicalExtraPriceUpdates = Array.isArray(options.canonicalExtraPriceUpdates) ? options.canonicalExtraPriceUpdates : [];

      if (
        canonicalPriceUpdates.length === 0 &&
        canonicalOptionUpdates.length === 0 &&
        canonicalExtraPriceUpdates.length === 0
      ) {
        return null;
      }

      const protectZeroOptions = options.protectZeroOptions !== false;
      const roundingMode = options.roundingMode || 'exact';
      const applyRounding = (num) => {
        if (roundingMode === 'round') return Math.round(num);
        if (roundingMode === 'ceil') return Math.ceil(num);
        return Number.isInteger(num) ? num : Number(num.toFixed(2));
      };

      const parsePrice = (raw) => {
        if (raw === null || raw === undefined) return null;
        const rawStr = String(raw).trim();
        if (!rawStr || rawStr.includes('%')) return null;
        let s = rawStr.replace(/[^0-9.,-]/g, '');
        if (!s || !/\d/.test(s)) return null;
        const lastComma = s.lastIndexOf(',');
        const lastDot = s.lastIndexOf('.');
        if (lastComma !== -1 && lastDot !== -1) {
          s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
        } else if (lastComma !== -1) {
          const decimals = s.length - lastComma - 1;
          s = decimals === 2 || decimals === 1 ? s.replace(',', '.') : s.replace(/,/g, '');
        }
        const num = parseFloat(s);
        if (!Number.isFinite(num) || num < 0) return null;
        return String(applyRounding(num));
      };

      const skuUpdatesMap = new Map();
      for (const item of canonicalPriceUpdates) {
        const targetSku = String(item?.xml_sku || '').trim();
        const nextLp = parsePrice(item?.proposed_list_price);
        if (!targetSku || nextLp === null) continue;
        const prev = skuUpdatesMap.get(targetSku) || { listPrice: null, options: {}, extraPrices: {} };
        prev.listPrice = nextLp;
        skuUpdatesMap.set(targetSku, prev);
      }
      for (const optItem of canonicalOptionUpdates) {
        const targetSku = String(optItem?.xml_sku || '').trim();
        const optCol = String(optItem?.option_column || '').trim();
        const nextOpt = parsePrice(optItem?.proposed_option_price);
        if (!targetSku || !optCol || nextOpt === null) continue;
        const prev = skuUpdatesMap.get(targetSku) || { listPrice: null, options: {}, extraPrices: {} };
        prev.options[optCol] = nextOpt;
        skuUpdatesMap.set(targetSku, prev);
      }
      for (const epItem of canonicalExtraPriceUpdates) {
        const targetSku = String(epItem?.xml_sku || '').trim();
        const epCol = String(epItem?.price_column || '').trim();
        const nextEp = parsePrice(epItem?.proposed_price);
        if (!targetSku || !epCol || nextEp === null) continue;
        const prev = skuUpdatesMap.get(targetSku) || { listPrice: null, options: {}, extraPrices: {} };
        prev.extraPrices[epCol] = nextEp;
        skuUpdatesMap.set(targetSku, prev);
      }

      const currentRows = rowsRef.current || [];
      let updatedRowsCount = 0;
      let updatedListPriceCount = 0;
      let updatedOptionPriceCount = 0;
      let protectedZeroCells = 0;
      const changedSkus = new Set();

      const nextRows = currentRows.map((row) => {
        const sku = String(row?.['Model #'] || '').trim();
        const upd = skuUpdatesMap.get(sku);
        if (!upd) return row;

        let changed = false;
        const updatedRow = { ...row };

        if (upd.listPrice !== null && String(updatedRow['List Price'] ?? '').trim() !== upd.listPrice) {
          updatedRow['List Price'] = upd.listPrice;
          updatedListPriceCount += 1;
          changed = true;
        }

        for (const [epCol, nextEp] of Object.entries(upd.extraPrices || {})) {
          if (!(epCol in updatedRow)) continue;
          const curEpStr = String(updatedRow[epCol] ?? '').trim();
          if (!curEpStr || curEpStr === '0') continue;
          if (curEpStr !== nextEp) {
            updatedRow[epCol] = nextEp;
            updatedListPriceCount += 1;
            changed = true;
          }
        }

        for (const [optCol, optVal] of Object.entries(upd.options || {})) {
          if (!(optCol in updatedRow)) continue;
          const currOptStr = String(updatedRow[optCol] ?? '').trim();
          const currOptNum = parseFloat(currOptStr);
          if (protectZeroOptions && (currOptStr === '' || currOptStr === '0' || (!Number.isNaN(currOptNum) && currOptNum === 0))) {
            if (parseFloat(optVal) !== 0) protectedZeroCells += 1;
            continue;
          }
          if (currOptStr !== optVal) {
            updatedRow[optCol] = optVal;
            updatedOptionPriceCount += 1;
            changed = true;
          }
        }

        if (changed) {
          updatedRowsCount += 1;
          if (sku) changedSkus.add(sku);
        }
        return changed ? updatedRow : row;
      });

      if (updatedRowsCount > 0) {
        preInjectRowsRef.current = currentRows.map((r) => ({ ...r }));
        setCanUndoInject(true);
        rowsRef.current = nextRows;
        setMatrixState((prev) => ({ ...prev, rows: nextRows }));
        setInjectedSkuSet(changedSkus);
        setShowInjectedPreview(true);
        setPreviewVisibleLimit(100);
        persistInjectedRows(nextRows, headersRef.current);

        // Persistir estado de inyección en caché de sesión y ClientsSERVEX_Chat_Sessions
        const tenantSync = getActiveTenantKeySync();
        const cKey = getCacheKey(tenantSync);
        const changedArr = Array.from(changedSkus);
        const prevMem = _chatMatcherMemCache.get(cKey);
        if (prevMem) {
          _chatMatcherMemCache.set(cKey, {
            ...prevMem,
            rows: nextRows,
            injected: true,
            injectedSkus: changedArr,
          });
        }
        if (typeof window !== 'undefined') {
          vaultGet(cKey)
            .then((existing) => {
              if (existing) {
                vaultSet(cKey, { ...existing, injected: true, injectedSkus: changedArr }).catch(() => {});
              }
            })
            .catch(() => {});
        }
        const currSid = getActiveChatSessionIdSync();
        if (currSid) {
          supabase
            .from('ClientsSERVEX_Chat_Sessions')
            .select('metadata')
            .eq('id', currSid)
            .maybeSingle()
            .then(({ data: sRow }) => {
              const prevMeta = sRow?.metadata && typeof sRow.metadata === 'object' ? sRow.metadata : {};
              const prevPl = prevMeta.pricelist_state && typeof prevMeta.pricelist_state === 'object' ? prevMeta.pricelist_state : {};
              return supabase
                .from('ClientsSERVEX_Chat_Sessions')
                .update({
                  metadata: {
                    ...prevMeta,
                    pricelist_state: {
                      ...prevPl,
                      injected: true,
                      injected_skus: changedArr,
                      injected_at: new Date().toISOString(),
                    },
                  },
                })
                .eq('id', currSid);
            })
            .catch(() => {});
        }

        recordClientAction({
          companyName: getActiveTenantKeySync(),
          eventType: 'PRICE_LIST_INJECTED',
          title: 'Inyección de Price List desde Chat',
          description: `${updatedRowsCount} productos actualizados (${updatedListPriceCount} List Price, ${updatedOptionPriceCount} Option Prices; ${protectedZeroCells} celdas $0 protegidas).`,
          metadata: {
            catalogName: matrixState.catalogName,
            updatedRowsCount,
            updatedListPriceCount,
            updatedOptionPriceCount,
            protectedZeroCells,
          },
        });
      }

      return {
        updatedRows: updatedRowsCount,
        updatedListPriceCount,
        updatedOptionPriceCount,
        protectedZeroCells,
        skippedMismatches: 0,
        skippedDeleted: 0,
      };
    },
    [matrixState.catalogName, persistInjectedRows]
  );

  const handleUndoInject = useCallback(() => {
    if (!preInjectRowsRef.current) return false;
    const restoredRows = preInjectRowsRef.current.map((r) => ({ ...r }));
    preInjectRowsRef.current = null;
    setCanUndoInject(false);
    setShowInjectedPreview(false);
    setInjectedSkuSet(new Set());
    rowsRef.current = restoredRows;
    setMatrixState((prev) => ({ ...prev, rows: restoredRows }));
    persistInjectedRows(restoredRows, headersRef.current);

    recordClientAction({
      companyName: getActiveTenantKeySync(),
      eventType: 'PRICE_LIST_INJECT_UNDONE',
      title: 'Reversión de Inyección desde Chat',
      description: 'Se revirtió la última inyección de precios en el chat.',
      metadata: { catalogName: matrixState.catalogName },
    });
    return true;
  }, [matrixState.catalogName, persistInjectedRows]);

  const filteredPreviewRows = useMemo(() => {
    const q = previewSearch.trim().toLowerCase();
    const rows = matrixState.rows || [];
    if (!q) return rows;
    return rows.filter((r) => {
      const sku = String(r?.['Model #'] || '').toLowerCase();
      const name = String(r?.['Model Name'] || '').toLowerCase();
      const cat = String(r?.['Classic/ Premium'] || '').toLowerCase();
      return sku.includes(q) || name.includes(q) || cat.includes(q);
    });
  }, [matrixState.rows, previewSearch]);

  const handleExportInjectedExcel = useCallback(() => {
    const headers = matrixState.headers || [];
    const rows = matrixState.rows || [];
    if (headers.length === 0 || rows.length === 0) return;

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
    XLSX.utils.book_append_sheet(wb, ws, 'Updated Matrix');
    const safeCat = (matrixState.catalogName || 'Catalog').replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_');
    XLSX.writeFile(wb, `${safeCat}-Updated-Matrix.xlsx`);
  }, [matrixState.headers, matrixState.rows, matrixState.catalogName]);

  const handleRunComparisonFromChat = useCallback(async () => {
    if (isTriggeringCompare || typeof window === 'undefined') return;
    setIsTriggeringCompare(true);
    try {
      const headers = headersRef.current || matrixState.headers || [];
      const rows = rowsRef.current || matrixState.rows || [];
      let csvEditRaw = latestEditCsvRef.current;
      if (!csvEditRaw && headers.length > 0 && rows.length > 0) {
        const cleanList = rows
          .filter((r) => String(r?.['Model #'] || '').trim() !== '')
          .map((r) => {
            const obj = {};
            headers.forEach((h) => {
              const val = r[h];
              if (!BASE_HEADERS.includes(h) || h === 'List Price') {
                obj[h] = val !== undefined && val !== null && val !== '' && Number(val) > 0 ? val : '';
              } else {
                obj[h] = val !== undefined && val !== null ? val : '';
              }
            });
            return obj;
          });
        csvEditRaw = Papa.unparse(cleanList, { columns: headers, delimiter: ';' });
        latestEditCsvRef.current = csvEditRaw;
      }

      let csvRaw = baseCsvTextRef.current;
      if (!csvRaw) {
        const currentSessionId = getActiveChatSessionIdSync() || '';
        const resolvedHistId = await resolveActiveHistoryId(currentSessionId);
        let rawBaseSource = '';
        if (resolvedHistId) {
          try {
            const { data: histRow } = await supabase
              .from('ClientsSERVEX_Process_History')
              .select('csv_raw')
              .eq('id', Number(resolvedHistId))
              .maybeSingle();
            rawBaseSource = histRow?.csv_raw || '';
          } catch (_) {}
        }
        if (!rawBaseSource) {
          const tenantKey = getActiveTenantKeySync();
          rawBaseSource =
            (await vaultGet(`csv_raw_${tenantKey}`).catch(() => null)) ||
            localStorage.getItem(`csv_raw_${tenantKey}`) ||
            sessionStorage.getItem('csv_raw') ||
            '';
        }
        if (rawBaseSource) {
          csvRaw = await resolveStorageContent(rawBaseSource);
          baseCsvTextRef.current = csvRaw || '';
        }
      }

      window.dispatchEvent(
        new CustomEvent('executeComparisonFromEditor', {
          detail: {
            csvRaw: csvRaw || '',
            csvEditRaw: csvEditRaw || '',
          },
        })
      );
    } finally {
      setTimeout(() => setIsTriggeringCompare(false), 1200);
    }
  }, [isTriggeringCompare, matrixState.headers, matrixState.rows]);

  if (matrixState.loading) {
    return (
      <div className={`p-4 rounded-xl border text-[11px] font-mono ${isDarkMode ? 'bg-zinc-950/80 border-white/10 text-zinc-400' : 'bg-white border-slate-200 text-slate-500'}`}>
        Cargando guía canónica XML para comparar Price List...
      </div>
    );
  }

  return (
    <div className="w-full space-y-4">
      <PriceListMatcherPanel
        key={matrixState.initialReconcile ? (matrixState.initialFileName || 'hydrated') : 'chat-matcher'}
        isDarkMode={isDarkMode}
        apiURL={apiURL}
        getAuthHeaders={getAuthHeaders}
        getActiveTenantKey={getActiveTenantKey}
        catalogName={matrixState.catalogName}
        matrixHeaders={matrixState.headers}
        baseRows={matrixState.rows}
        editRows={matrixState.rows}
        initialReconcileResult={matrixState.initialReconcile}
        initialFileName={matrixState.initialFileName}
        isChatEmbed={true}
        onReconcileComplete={handleReconcileComplete}
        onResetReconcile={handleResetReconcile}
        onInjectToMatrix={handleInjectToMatrix}
        canUndoInject={canUndoInject}
        onUndoInject={handleUndoInject}
      />

      {showInjectedPreview && matrixState.rows.length > 0 && (
        <div className="space-y-2.5 pt-2">
          <div className={`text-[11px] leading-relaxed ${isDarkMode ? 'text-zinc-200' : 'text-slate-700'}`}>
            <p className="flex items-center gap-1.5 font-semibold mb-1">
              <CheckCircle2 className={`w-3.5 h-3.5 shrink-0 ${isDarkMode ? 'text-emerald-400' : 'text-emerald-600'}`} />
              <span>Matriz base actualizada en el chat ({injectedSkuSet.size > 0 ? `${injectedSkuSet.size} SKUs modificados` : 'cambios aplicados'}):</span>
            </p>
            <p className={isDarkMode ? 'text-zinc-400' : 'text-slate-500'}>
              Aquí tienes la vista previa de tu matriz con los nuevos precios inyectados. Puedes buscar cualquier SKU o descargar el Excel actualizado.
            </p>
          </div>

          <div className={`rounded-xl border overflow-hidden shadow-sm ${isDarkMode ? 'border-white/15 bg-[#09090b]/90 text-zinc-100' : 'border-slate-200 bg-white text-slate-900'}`}>
            {/* Toolbar idéntica a la vista previa de matriz */}
            <div className={`px-3.5 py-2.5 border-b flex items-center justify-between gap-2 flex-wrap ${isDarkMode ? 'border-white/10 bg-zinc-950/70' : 'border-slate-200 bg-slate-50'}`}>
              <div className="flex items-center gap-2">
                <Table className={`w-3.5 h-3.5 ${isDarkMode ? 'text-zinc-300' : 'text-slate-700'}`} />
                <span className="text-[11.5px] font-bold tracking-tight">Export Data Client</span>
                <span className={`px-1.5 py-0.5 rounded text-[9.5px] font-mono border ${isDarkMode ? 'border-white/15 bg-white/5 text-zinc-300' : 'border-slate-300 bg-white text-slate-700'}`}>
                  {filteredPreviewRows.length} items
                </span>
                <span className={`px-1.5 py-0.5 rounded text-[9px] font-semibold border ${isDarkMode ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' : 'border-emerald-300 bg-emerald-50 text-emerald-700'}`}>
                  Actualizada
                </span>
              </div>

              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className={`w-3 h-3 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`} />
                  <input
                    type="text"
                    value={previewSearch}
                    onChange={(e) => {
                      setPreviewSearch(e.target.value);
                      setPreviewVisibleLimit(100);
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
                  onClick={handleExportInjectedExcel}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all flex items-center gap-1 cursor-pointer shadow-xs ${
                    isDarkMode ? 'bg-white hover:bg-zinc-200 text-zinc-950' : 'bg-slate-900 hover:bg-slate-800 text-white'
                  }`}
                  title="Descargar matriz actualizada en Excel (.xlsx)"
                >
                  <Download size={11} />
                  <span>Excel</span>
                </button>
              </div>
            </div>

            {/* Tabla scrollable de matriz actualizada (mismo formato Export Data Client) */}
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
                    {matrixState.headers.map((h) => (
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
                  {filteredPreviewRows.slice(0, previewVisibleLimit).map((row, rIdx) => {
                    const sku = String(row?.['Model #'] || '').trim();
                    const isUpdatedRow = injectedSkuSet.has(sku);
                    return (
                      <tr
                        key={`${sku}-${rIdx}`}
                        className={
                          isUpdatedRow
                            ? isDarkMode
                              ? 'bg-emerald-500/[0.08] hover:bg-emerald-500/[0.14]'
                              : 'bg-emerald-50/80 hover:bg-emerald-100/70'
                            : isDarkMode
                              ? 'hover:bg-white/[0.04]'
                              : 'hover:bg-slate-50/80'
                        }
                      >
                        <td className={`px-2 py-1.5 text-center text-[9.5px] font-bold border-r border-b sticky left-0 z-10 font-mono select-none ${
                          isDarkMode
                            ? 'text-zinc-400 border-white/5 bg-zinc-900/90'
                            : 'text-slate-500 border-slate-100 bg-slate-50/95'
                        }`}>
                          {rIdx + 1}
                        </td>
                        {matrixState.headers.map((h) => {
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
                                    ? `font-mono ${isUpdatedRow ? (isDarkMode ? 'text-emerald-300 font-bold' : 'text-emerald-700 font-bold') : ''}`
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

            {filteredPreviewRows.length > previewVisibleLimit && (
              <div className={`px-3.5 py-2 border-t flex items-center justify-between text-[10px] ${isDarkMode ? 'border-white/10 bg-zinc-950/60 text-zinc-400' : 'border-slate-200 bg-slate-50 text-slate-600'}`}>
                <span>
                  Mostrando {previewVisibleLimit} de {filteredPreviewRows.length} items
                </span>
                <button
                  type="button"
                  onClick={() => setPreviewVisibleLimit((prev) => prev + 100)}
                  className={`px-2.5 py-1 rounded-md font-semibold border cursor-pointer ${
                    isDarkMode ? 'border-white/15 text-zinc-200 hover:bg-white/10' : 'border-slate-300 text-slate-800 hover:bg-slate-200/70'
                  }`}
                >
                  Mostrar 100 más
                </button>
              </div>
            )}
          </div>
          {syncNotice && (
            <p className={`text-[9.5px] font-mono ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`}>
              {syncNotice}
            </p>
          )}

          {/* Mensaje de Alysa para ejecutar la comparación final (/executeProcess) */}
          <div className={`p-4 rounded-xl border space-y-3 ${isDarkMode ? 'border-white/15 bg-[#09090b]/85 text-zinc-200' : 'border-slate-200 bg-white text-slate-800'}`}>
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className={`flex items-center gap-1.5 text-[11.5px] font-bold ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span>Siguiente Paso · Ejecutar Comparación contra XML (Alysa)</span>
              </div>
              <span className={`px-2 py-0.5 rounded-full text-[9px] font-semibold border ${isDarkMode ? 'border-white/15 bg-white/5 text-zinc-300' : 'border-slate-300 bg-slate-100 text-slate-700'}`}>
                Paso final
              </span>
            </div>
            <p className={`text-[11px] leading-relaxed ${isDarkMode ? 'text-zinc-300' : 'text-slate-600'}`}>
              Tu matriz base ya tiene los nuevos precios inyectados y guardados. Ahora puedes ejecutar la comparación oficial contra el XML maestro para auditar los deltas finales y habilitar la inyección al XML.
            </p>
            <div className="flex items-center gap-2 pt-0.5">
              <button
                type="button"
                disabled={isTriggeringCompare}
                onClick={handleRunComparisonFromChat}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                  isDarkMode ? 'bg-white text-zinc-950 hover:bg-zinc-200' : 'bg-[#18181b] text-white hover:bg-[#27272a]'
                }`}
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>{isTriggeringCompare ? 'Iniciando Comparación...' : 'Ejecutar Comparación'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
