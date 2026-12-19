'use client';

import React, { useState, useMemo } from 'react';
import {
  BarChart3,
  Copy,
  Check,
  Search,
  Tag,
  ArrowRight,
  Eye,
  Info
} from 'lucide-react';

/**
 * Componente CatalogAnalyticsCard
 * Alineado 100% al sistema visual ejecutivo monocromático de AiCatalogIngestionReport:
 * esquinas rectas (rounded-none), grid KPI compacto, paleta zinc/white/slate de alto contraste.
 */
export default function CatalogAnalyticsCard({ data, onCommandSelect, isDarkMode = true }) {
  const [copiedSku, setCopiedSku] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');

  const safeData = data || {};
  const {
    title = 'Catalog Product Exploration',
    company = 'XML Catalog',
    totalSkus = '',
    priceRange = '',
    minPrice = '',
    maxPrice = '',
    avgPrice = '',
    filterBadge = '',
    products = [],
    tipText = '',
    suggestions = []
  } = safeData;

  const handleCopy = (sku) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(sku);
      setCopiedSku(sku);
      setTimeout(() => setCopiedSku(null), 2000);
    }
  };

  const handleInspect = (sku) => {
    if (onCommandSelect && sku) {
      onCommandSelect(`Inspect options for model ${sku}`);
    }
  };

  const handleSuggestion = (cmd) => {
    if (onCommandSelect && cmd) {
      onCommandSelect(cmd);
    }
  };

  const filteredProducts = useMemo(() => {
    if (!searchTerm) return products;
    const q = searchTerm.toLowerCase();
    return products.filter(
      (p) =>
        (p.sku && p.sku.toLowerCase().includes(q)) ||
        (p.description && p.description.toLowerCase().includes(q)) ||
        (p.price && p.price.toLowerCase().includes(q)) ||
        (p.features && p.features.toLowerCase().includes(q))
    );
  }, [products, searchTerm]);

  if (!data) return null;

  const panelClass = isDarkMode
    ? 'bg-[#09090b]/75 border-white/10 text-zinc-100 shadow-[0_8px_32px_0_rgba(0,0,0,0.5),inset_0_1px_0_0_rgba(255,255,255,0.12)]'
    : 'bg-white/90 border-slate-200/90 text-gray-800 shadow-sm';

  const kpiCardClass = isDarkMode
    ? 'p-2.5 rounded-none bg-white/[0.04] border-white/10 hover:bg-white/[0.07] hover:border-white/20 border transition-all'
    : 'p-2.5 rounded-none bg-slate-50/80 border-slate-200 hover:bg-white hover:border-slate-400 border transition-all';

  return (
    <div
      className={`mt-2 w-full min-w-0 max-w-full box-border space-y-3 font-sans text-left text-[13px] leading-relaxed rounded-none ${
        isDarkMode ? 'text-zinc-100' : 'text-gray-800'
      }`}
    >
      {/* ── CONTENEDOR PRINCIPAL RECTO (ESTILO AiCatalogIngestionReport) ── */}
      <div className={`w-full min-w-0 max-w-full box-border p-4 backdrop-blur-md rounded-none border space-y-3 transition-colors ${panelClass}`}>
        {/* Cabecera */}
        <div className="flex flex-wrap items-start justify-between gap-2.5">
          <div className="space-y-0.5">
            <h4 className={`text-[13.5px] font-bold flex items-center gap-1.5 ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
              <BarChart3 size={13} className={isDarkMode ? 'text-zinc-300' : 'text-slate-700'} />
              <span>{title}</span>
            </h4>
            <p className={`text-[11.5px] ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
              Real-time data extracted directly from the in-memory CET master XML.
            </p>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {company && (
              <span
                className={`px-2 py-0.5 rounded-none text-[9.5px] font-mono font-bold border ${
                  isDarkMode ? 'bg-white/10 text-zinc-100 border-white/15' : 'bg-slate-100 text-slate-800 border-slate-200'
                }`}
              >
                {company}
              </span>
            )}
            {filterBadge && (
              <span
                className={`px-2 py-0.5 rounded-none text-[9.5px] font-mono font-bold border ${
                  isDarkMode ? 'bg-white text-zinc-950 border-white' : 'bg-slate-900 text-white border-slate-900'
                }`}
              >
                {filterBadge}
              </span>
            )}
          </div>
        </div>

        {/* Grid de 4 KPIs ejecutivos rectos (idéntico al Proceso 1 de AiCatalogIngestionReport) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-none">
          <div className={kpiCardClass}>
            <span className={`text-[9px] font-bold uppercase tracking-wider block ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
              Total Models
            </span>
            <span className={`text-sm font-extrabold font-mono block mt-0.5 truncate ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
              {totalSkus || `${products.length} SKUs`}
            </span>
            <span className={`text-[9px] block ${isDarkMode ? 'text-zinc-500' : 'text-slate-500'}`}>
              Active catalog
            </span>
          </div>

          <div className={kpiCardClass}>
            <span className={`text-[9px] font-bold uppercase tracking-wider block ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
              Price Range
            </span>
            <span
              className={`text-xs font-extrabold font-mono block mt-1 truncate ${isDarkMode ? 'text-white' : 'text-slate-900'}`}
              title={priceRange}
            >
              {priceRange || (minPrice && maxPrice ? `${minPrice} — ${maxPrice}` : 'N/A')}
            </span>
            <span className={`text-[9px] block ${isDarkMode ? 'text-zinc-500' : 'text-slate-500'}`}>
              Min to Max (USD)
            </span>
          </div>

          <div className={kpiCardClass}>
            <span className={`text-[9px] font-bold uppercase tracking-wider block ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
              Average Price
            </span>
            <span className={`text-sm font-extrabold font-mono block mt-0.5 truncate ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
              {avgPrice || 'N/A'}
            </span>
            <span className={`text-[9px] block ${isDarkMode ? 'text-zinc-500' : 'text-slate-500'}`}>
              Mean List Price
            </span>
          </div>

          <div className={kpiCardClass}>
            <span className={`text-[9px] font-bold uppercase tracking-wider block ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
              Applied Filter
            </span>
            <span
              className={`text-xs font-bold block mt-1 truncate ${isDarkMode ? 'text-zinc-100' : 'text-slate-900'}`}
              title={filterBadge}
            >
              {filterBadge || 'General'}
            </span>
            <span className={`text-[9px] block ${isDarkMode ? 'text-zinc-500' : 'text-slate-500'}`}>
              Selected criteria
            </span>
          </div>
        </div>

        {/* Buscador compacto */}
        {products.length > 3 && (
          <div className="relative rounded-none">
            <Search size={12} className={`absolute left-2.5 top-1/2 -translate-y-1/2 ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`} />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filter by SKU or description..."
              className={`w-full pl-8 pr-3 py-1.5 rounded-none border text-[11px] focus:outline-none transition-colors ${
                isDarkMode
                  ? 'bg-white/5 border-white/15 text-zinc-100 placeholder-zinc-500 focus:border-white/40'
                  : 'bg-slate-50 border-slate-200 text-slate-800 placeholder-slate-400 focus:border-slate-800'
              }`}
            />
          </div>
        )}

        {/* Tabla recta monocromática */}
        <div
          className={`alysa-x-scroll custom-scrollbar overflow-x-auto border rounded-none ${
            isDarkMode ? 'border-white/10 bg-black/35' : 'border-slate-200 bg-white'
          } ${!isDarkMode ? 'alysa-light-scroll' : ''}`}
        >
          <table className="w-max min-w-full text-left border-collapse text-[11.5px]">
            <thead>
              <tr
                className={`border-b text-[9.5px] font-bold uppercase tracking-wider ${
                  isDarkMode
                    ? 'border-white/10 bg-[#09090b] text-zinc-400'
                    : 'border-slate-200 bg-slate-50 text-slate-600'
                }`}
              >
                <th className="px-3 py-2 text-center w-10">#</th>
                <th className="px-3 py-2">SKU / Model</th>
                <th className="px-3 py-2">Commercial Description</th>
                <th className="px-3 py-2 text-right">Base List Price</th>
                <th className="px-3 py-2 text-center">Linked Features</th>
                <th className="px-3 py-2 text-center w-24">Action</th>
              </tr>
            </thead>
            <tbody className={`divide-y ${isDarkMode ? 'divide-white/[0.06] text-zinc-200' : 'divide-slate-100 text-slate-700'}`}>
              {filteredProducts.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-xs text-zinc-500">
                    No products found matching &ldquo;{searchTerm}&rdquo;.
                  </td>
                </tr>
              ) : (
                filteredProducts.map((p, idx) => (
                  <tr
                    key={p.sku || idx}
                    className={`transition-colors ${isDarkMode ? 'hover:bg-white/[0.04]' : 'hover:bg-slate-50'}`}
                  >
                    <td className="px-3 py-2 text-center font-mono text-[10.5px] text-zinc-500">
                      {p.index || idx + 1}
                    </td>

                    <td className="px-3 py-2 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        <span
                          className={`font-mono text-[11px] font-bold px-2 py-0.5 rounded-none ${
                            isDarkMode ? 'bg-white text-zinc-950' : 'bg-slate-900 text-white'
                          }`}
                        >
                          {p.sku}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopy(p.sku)}
                          title="Copy SKU"
                          className={`p-1 rounded-none transition-colors cursor-pointer ${
                            isDarkMode
                              ? 'hover:bg-white/10 text-zinc-400 hover:text-white'
                              : 'hover:bg-slate-200 text-slate-500'
                          }`}
                        >
                          {copiedSku === p.sku ? <Check size={11} /> : <Copy size={11} />}
                        </button>
                      </div>
                    </td>

                    <td className="px-3 py-2 max-w-[260px]">
                      <span className={`line-clamp-2 ${isDarkMode ? 'text-zinc-200' : 'text-slate-800'}`}>
                        {p.description || '—'}
                      </span>
                    </td>

                    <td className="px-3 py-2 text-right whitespace-nowrap font-mono font-bold">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-none border ${
                          isDarkMode
                            ? 'bg-white/[0.04] text-white border-white/15'
                            : 'bg-slate-50 text-slate-900 border-slate-200'
                        }`}
                      >
                        {p.price || '$0.00 USD'}
                      </span>
                    </td>

                    <td className="px-3 py-2 text-center whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-none text-[10px] font-mono border ${
                          isDarkMode
                            ? 'bg-white/5 text-zinc-300 border-white/10'
                            : 'bg-slate-50 text-slate-700 border-slate-200'
                        }`}
                      >
                        <Tag size={9} />
                        <span>{p.features || 'Standard Base'}</span>
                      </span>
                    </td>

                    <td className="px-3 py-2 text-center whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleInspect(p.sku)}
                        title={`Inspect options for ${p.sku}`}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-none text-[10px] font-mono font-bold uppercase tracking-wider transition-all cursor-pointer border ${
                          isDarkMode
                            ? 'bg-white/5 hover:bg-white text-zinc-200 hover:text-zinc-950 border-white/15'
                            : 'bg-slate-50 hover:bg-slate-900 text-slate-800 hover:text-white border-slate-300'
                        }`}
                      >
                        <Eye size={10} />
                        <span>Options</span>
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Footer compacto monocromático */}
        {(tipText || (suggestions && suggestions.length > 0)) && (
          <div className={`pt-2.5 border-t space-y-2 ${isDarkMode ? 'border-white/10' : 'border-slate-200/80'}`}>
            {tipText && (
              <div className="flex items-start gap-2">
                <Info size={13} className={`shrink-0 mt-0.5 ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`} />
                <p className={`text-[11.5px] leading-relaxed ${isDarkMode ? 'text-zinc-400' : 'text-slate-600'}`}>
                  {tipText}
                </p>
              </div>
            )}

            {suggestions && suggestions.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className={`text-[9.5px] font-bold uppercase tracking-wider mr-1 ${isDarkMode ? 'text-zinc-500' : 'text-slate-500'}`}>
                  Quick Actions:
                </span>
                {suggestions.map((sug, sIdx) => (
                  <button
                    key={sIdx}
                    type="button"
                    onClick={() => handleSuggestion(sug.command)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-none text-[10.5px] font-mono font-semibold transition-all cursor-pointer border ${
                      isDarkMode
                        ? 'bg-white/5 hover:bg-white text-zinc-200 hover:text-zinc-950 border-white/15'
                        : 'bg-slate-50 hover:bg-slate-900 text-slate-800 hover:text-white border-slate-300'
                    }`}
                  >
                    <span>{sug.label}</span>
                    <ArrowRight size={10} className="opacity-70" />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
