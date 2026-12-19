'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Papa from 'papaparse';
import PriceListMatcherPanel from './PriceListMatcherPanel.jsx';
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
import { BASE_HEADERS } from '@/app/lib/xmlMatrixParser';
import { recordClientAction } from '@/app/lib/trackingClient';

const _chatMatcherMemCache = new Map();

function buildMatcherCacheKey(tenantKey) {
  const sessionId = getActiveChatSessionIdSync();
  if (sessionId) return `pricelist_reconcile_${tenantKey}_${sessionId}`;
  const histId = getActiveProcessHistoryIdSync() || 'no_hist';
  return `pricelist_reconcile_${tenantKey}_hist_${histId}`;
}

export default function ChatPriceListMatcher({ isDarkMode = true, onOpenExportDataClient }) {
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

  const rowsRef = useRef(initialMem?.rows || []);
  const headersRef = useRef(initialMem?.headers || []);
  const preInjectRowsRef = useRef(null);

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

        const [rawSource, localCachedReconcile] = await Promise.all([
          (async () =>
            (typeof window !== 'undefined' && (await vaultGet(`csv_edit_raw_${tenantKey}`))) ||
            (typeof window !== 'undefined' && localStorage.getItem(`csv_edit_raw_${tenantKey}`)) ||
            (typeof window !== 'undefined' && sessionStorage.getItem('csv_edit_raw')) ||
            (typeof window !== 'undefined' && (await vaultGet(`csv_raw_${tenantKey}`))) ||
            (typeof window !== 'undefined' && localStorage.getItem(`csv_raw_${tenantKey}`)) ||
            (typeof window !== 'undefined' && sessionStorage.getItem('csv_raw')) ||
            '')(),
          typeof window !== 'undefined' ? vaultGet(cacheKey).catch(() => null) : null,
        ]);

        const csvText = rawSource ? await resolveStorageContent(rawSource) : '';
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
          (typeof window !== 'undefined' &&
            (localStorage.getItem(`active_catalog_name_${tenantKey}`) ||
              sessionStorage.getItem('active_catalog_name'))) ||
          'Catalog';

        const currentSessionId = getActiveChatSessionIdSync() || '';
        const currentHistId = getActiveProcessHistoryIdSync();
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
            if (sessPlState?.pricelist_reconcile_url) {
              candidateUrl = sessPlState.pricelist_reconcile_url;
              candidateFiles = Array.isArray(sessPlState.pricelist_files) ? sessPlState.pricelist_files : [];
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
          };
          if (_chatMatcherMemCache.size >= 12) {
            const oldest = _chatMatcherMemCache.keys().next().value;
            if (oldest) _chatMatcherMemCache.delete(oldest);
          }
          _chatMatcherMemCache.set(cacheKey, nextSnap);
          React.startTransition(() => {
            setMatrixState(nextSnap);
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
      const activeHistId = getActiveProcessHistoryIdSync();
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

        if (changed) updatedRowsCount += 1;
        return changed ? updatedRow : row;
      });

      if (updatedRowsCount > 0) {
        preInjectRowsRef.current = currentRows.map((r) => ({ ...r }));
        setCanUndoInject(true);
        rowsRef.current = nextRows;
        setMatrixState((prev) => ({ ...prev, rows: nextRows }));
        persistInjectedRows(nextRows, headersRef.current);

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

  if (matrixState.loading) {
    return (
      <div className={`p-4 rounded-xl border text-[11px] font-mono ${isDarkMode ? 'bg-zinc-950/80 border-white/10 text-zinc-400' : 'bg-white border-slate-200 text-slate-500'}`}>
        Cargando guía canónica XML para comparar Price List...
      </div>
    );
  }

  return (
    <div className="w-full space-y-2.5">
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
        onOpenAlysaChat={onOpenExportDataClient ? () => onOpenExportDataClient() : undefined}
      />
      {(syncNotice || (onOpenExportDataClient && canUndoInject)) && (
        <div className={`px-3.5 py-2 border-t flex items-center justify-between gap-2 text-[10px] font-mono ${isDarkMode ? 'border-white/10 bg-zinc-950/80 text-zinc-300' : 'border-slate-200 bg-slate-50 text-slate-700'}`}>
          <span className="truncate">{syncNotice}</span>
          {onOpenExportDataClient && canUndoInject && (
            <button
              type="button"
              onClick={onOpenExportDataClient}
              className={`px-2.5 py-1 rounded-md font-semibold shrink-0 cursor-pointer transition-colors ${
                isDarkMode ? 'bg-white text-zinc-950 hover:bg-zinc-200' : 'bg-zinc-900 text-white hover:bg-zinc-800'
              }`}
            >
              Ver en Export Data Client
            </button>
          )}
        </div>
      )}
    </div>
  );
}
