'use client';

import React, { useEffect, useState } from 'react';
import Papa from 'papaparse';
import PriceListMatcherPanel from './PriceListMatcherPanel.jsx';
import {
  getActiveTenantKey,
  getActiveTenantKeySync,
  getAuthHeaders,
  resolveStorageContent,
} from '@/app/lib/supabaseClient';
import { vaultGet } from '@/app/lib/localVault';

export default function ChatPriceListMatcher({ isDarkMode = true, onResultsReady }) {
  const [matrixState, setMatrixState] = useState({
    loading: true,
    headers: [],
    rows: [],
    catalogName: 'Catalog',
  });

  const apiURL =
    process.env.NEXT_PUBLIC_API_URL ||
    process.env.NEXT_PUBLIC_BACKEND_URL ||
    'http://127.0.0.1:8000';

  useEffect(() => {
    let mounted = true;
    const loadMatrix = async () => {
      try {
        const tenantKey = getActiveTenantKeySync();
        const rawSource =
          (typeof window !== 'undefined' && (await vaultGet(`csv_edit_raw_${tenantKey}`))) ||
          (typeof window !== 'undefined' && localStorage.getItem(`csv_edit_raw_${tenantKey}`)) ||
          (typeof window !== 'undefined' && sessionStorage.getItem('csv_edit_raw')) ||
          (typeof window !== 'undefined' && (await vaultGet(`csv_raw_${tenantKey}`))) ||
          (typeof window !== 'undefined' && localStorage.getItem(`csv_raw_${tenantKey}`)) ||
          (typeof window !== 'undefined' && sessionStorage.getItem('csv_raw')) ||
          '';

        const csvText = rawSource ? await resolveStorageContent(rawSource) : '';
        if (!csvText || !mounted) {
          if (mounted) setMatrixState((p) => ({ ...p, loading: false }));
          return;
        }

        // Ceder un frame para mantener fluido el render del chat antes de parsear matrices grandes
        await new Promise((r) => setTimeout(r, 30));
        if (!mounted) return;

        const firstLine = csvText.split(/\r?\n/)[0] || '';
        const delimiter = firstLine.includes(';') ? ';' : ',';
        const parsed = Papa.parse(csvText, {
          header: true,
          delimiter,
          skipEmptyLines: true,
        });

        const headers = parsed.meta?.fields || [];
        const rows = parsed.data || [];
        const catName =
          (typeof window !== 'undefined' &&
            (localStorage.getItem(`active_catalog_name_${tenantKey}`) ||
              sessionStorage.getItem('active_catalog_name'))) ||
          'Catalog';

        if (mounted) {
          React.startTransition(() => {
            setMatrixState({
              loading: false,
              headers,
              rows,
              catalogName: catName,
            });
          });
        }
      } catch (_) {
        if (mounted) setMatrixState((p) => ({ ...p, loading: false }));
      }
    };
    loadMatrix();
    return () => {
      mounted = false;
    };
  }, []);

  if (matrixState.loading) {
    return (
      <div className={`p-4 rounded-xl border text-[11px] font-mono ${isDarkMode ? 'bg-zinc-950/80 border-white/10 text-zinc-400' : 'bg-white border-slate-200 text-slate-500'}`}>
        Cargando guía canónica XML para comparar Price List...
      </div>
    );
  }

  return (
    <div className="w-full rounded-xl overflow-hidden border border-white/10">
      <PriceListMatcherPanel
        isDarkMode={isDarkMode}
        apiURL={apiURL}
        getAuthHeaders={getAuthHeaders}
        getActiveTenantKey={getActiveTenantKey}
        catalogName={matrixState.catalogName}
        matrixHeaders={matrixState.headers}
        baseRows={matrixState.rows}
        editRows={matrixState.rows}
        isChatEmbed={true}
        onReconcileComplete={(data, fileName) => {
          onResultsReady?.(data, fileName);
        }}
      />
    </div>
  );
}
