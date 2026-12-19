'use client';

import React, { useState } from 'react';
import {
  Package,
  Sliders,
  Copy,
  Check,
  Edit3,
  Search,
  Layers,
  Tag,
  Info
} from 'lucide-react';

/**
 * Componente ProductInspectionCard
 * Alineado 100% al sistema visual ejecutivo monocromático de AiCatalogIngestionReport:
 * esquinas rectas (rounded-none), paleta zinc/white/slate de alto contraste, cero colores distractores.
 */
export default function ProductInspectionCard({ data, onCommandSelect, isDarkMode = true }) {
  const [copiedSku, setCopiedSku] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');

  const handleCopy = (sku) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(sku);
      setCopiedSku(sku);
      setTimeout(() => setCopiedSku(null), 2000);
    }
  };

  if (!data || !data.products || data.products.length === 0) return null;

  const panelClass = isDarkMode
    ? 'bg-[#09090b]/75 border-white/10 text-zinc-100 shadow-[0_8px_32px_0_rgba(0,0,0,0.5),inset_0_1px_0_0_rgba(255,255,255,0.12)]'
    : 'bg-white/90 border-slate-200/90 text-gray-800 shadow-sm';

  return (
    <div
      className={`mt-2 w-full min-w-0 max-w-full box-border space-y-3.5 font-sans text-left text-[13px] leading-relaxed rounded-none ${
        isDarkMode ? 'text-zinc-100' : 'text-gray-800'
      }`}
    >
      {/* ── BARRA SUPERIOR DE CONTEXTO ── */}
      <div className="flex items-center justify-between flex-wrap gap-2 px-0.5">
        <div className="flex items-center gap-1.5">
          <Package size={13} className={isDarkMode ? 'text-zinc-300' : 'text-slate-700'} />
          <span className={`text-[12px] font-bold uppercase tracking-wider ${isDarkMode ? 'text-zinc-200' : 'text-slate-800'}`}>
            XML Catalog Inspection · CET Designer
          </span>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {data.catalog && (
            <span
              className={`px-2 py-0.5 rounded-none text-[9.5px] font-mono font-bold border ${
                isDarkMode ? 'bg-white/10 text-zinc-100 border-white/15' : 'bg-slate-100 text-slate-800 border-slate-200'
              }`}
            >
              {data.catalog}
            </span>
          )}
          {data.matches && (
            <span
              className={`px-2 py-0.5 rounded-none text-[9.5px] font-mono font-bold border ${
                isDarkMode ? 'bg-white text-zinc-950 border-white' : 'bg-slate-900 text-white border-slate-900'
              }`}
            >
              {data.matches} queried
            </span>
          )}
        </div>
      </div>

      {/* ── PRODUCTOS INSPECCIONADOS ── */}
      {data.products.map((prod, pIdx) => {
        const isNotFound =
          !prod.price ||
          (prod.description &&
            (prod.description.toLowerCase().includes('no localizado') ||
              prod.description.toLowerCase().includes('not found')));

        const filteredOptions = (prod.options || []).filter((opt) => {
          if (!searchTerm) return true;
          const q = searchTerm.toLowerCase();
          return (
            (opt.feature && opt.feature.toLowerCase().includes(q)) ||
            (opt.optionCode && opt.optionCode.toLowerCase().includes(q)) ||
            (opt.description && opt.description.toLowerCase().includes(q)) ||
            (opt.surcharge && opt.surcharge.toLowerCase().includes(q))
          );
        });

        return (
          <div
            key={pIdx}
            className={`w-full min-w-0 max-w-full box-border p-4 backdrop-blur-md rounded-none border space-y-3 transition-colors ${panelClass}`}
          >
            {/* Cabecera del producto */}
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1.5 min-w-0 flex-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span
                    className={`font-mono text-[13px] font-black px-2.5 py-0.5 rounded-none tracking-wider ${
                      isDarkMode ? 'bg-white text-zinc-950' : 'bg-slate-900 text-white'
                    }`}
                  >
                    {prod.sku}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopy(prod.sku)}
                    title="Copy SKU"
                    className={`p-1 rounded-none border transition-colors cursor-pointer ${
                      isDarkMode
                        ? 'bg-white/5 border-white/10 text-zinc-400 hover:text-white hover:border-white/25'
                        : 'bg-slate-50 border-slate-200 text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    {copiedSku === prod.sku ? <Check size={12} /> : <Copy size={12} />}
                  </button>
                  {prod.featuresCount !== undefined && prod.featuresCount !== '' && (
                    <span
                      className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-none inline-flex items-center gap-1 border ${
                        isDarkMode
                          ? 'bg-white/10 text-zinc-200 border-white/15'
                          : 'bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      <Layers size={10} />
                      <span>{prod.featuresCount} features</span>
                    </span>
                  )}
                </div>

                <p className={`text-[12.5px] leading-relaxed ${isDarkMode ? 'text-zinc-300' : 'text-slate-700'}`}>
                  {prod.description}
                </p>
              </div>

              {!isNotFound && prod.price && (
                <div
                  className={`px-3 py-1.5 rounded-none border shrink-0 ${
                    isDarkMode ? 'bg-white/[0.04] border-white/15' : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <span className={`text-[9px] font-bold uppercase tracking-wider block ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                    Base List Price
                  </span>
                  <span className={`font-mono text-[14px] font-extrabold block ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
                    {prod.price}
                  </span>
                </div>
              )}
            </div>

            {/* Desglose de opciones */}
            {prod.options && prod.options.length > 0 && (
              <div className="space-y-2.5">
                <div
                  className={`flex flex-wrap items-center justify-between gap-2 border-t border-b py-2 ${
                    isDarkMode ? 'border-white/10' : 'border-slate-200/80'
                  }`}
                >
                  <div className={`flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider ${isDarkMode ? 'text-zinc-200' : 'text-slate-800'}`}>
                    <Sliders size={12} />
                    <span>Associated Options &amp; Surcharges</span>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-none text-[9.5px] font-mono font-bold ${
                      isDarkMode ? 'bg-white/10 text-zinc-200' : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {prod.options.length} options
                  </span>
                </div>

                {prod.options.length > 4 && (
                  <div className="relative">
                    <Search size={12} className={`absolute left-2.5 top-1/2 -translate-y-1/2 ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`} />
                    <input
                      type="text"
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      placeholder="Filter option code, feature, or description..."
                      className={`w-full pl-8 pr-3 py-1.5 rounded-none border text-[11px] focus:outline-none transition-colors ${
                        isDarkMode
                          ? 'bg-white/5 border-white/15 text-zinc-100 placeholder-zinc-500 focus:border-white/40'
                          : 'bg-slate-50 border-slate-200 text-slate-800 placeholder-slate-400 focus:border-slate-800'
                      }`}
                    />
                  </div>
                )}

                <div
                  className={`alysa-x-scroll custom-scrollbar overflow-x-auto max-h-[340px] overflow-y-auto border rounded-none ${
                    isDarkMode ? 'border-white/10 bg-black/35' : 'border-slate-200 bg-white'
                  } ${!isDarkMode ? 'alysa-light-scroll' : ''}`}
                >
                  <table className="w-max min-w-full border-collapse text-left text-[11.5px]">
                    <thead
                      className={`sticky top-0 z-10 text-[9.5px] uppercase font-bold tracking-wider ${
                        isDarkMode
                          ? 'bg-[#09090b] text-zinc-400 border-b border-white/10'
                          : 'bg-slate-50 text-slate-600 border-b border-slate-200'
                      }`}
                    >
                      <tr>
                        <th className="py-2 px-3">Feature</th>
                        <th className="py-2 px-3">Option Code</th>
                        <th className="py-2 px-3">Description</th>
                        <th className="py-2 px-3 text-right">Surcharge (USD)</th>
                      </tr>
                    </thead>
                    <tbody className={`divide-y ${isDarkMode ? 'divide-white/[0.06]' : 'divide-slate-100'}`}>
                      {filteredOptions.length > 0 ? (
                        filteredOptions.map((opt, oIdx) => {
                          const isZero = String(opt.surcharge || '').includes('0.00') || opt.surcharge === '$0';
                          return (
                            <tr
                              key={oIdx}
                              className={`transition-colors ${isDarkMode ? 'hover:bg-white/[0.04]' : 'hover:bg-slate-50'}`}
                            >
                              <td className={`py-2 px-3 font-medium ${isDarkMode ? 'text-zinc-300' : 'text-slate-700'}`}>
                                {opt.feature}
                              </td>
                              <td className="py-2 px-3">
                                <span
                                  className={`font-mono text-[10.5px] font-bold px-1.5 py-0.5 rounded-none border ${
                                    isDarkMode ? 'bg-white/10 text-white border-white/15' : 'bg-slate-100 text-slate-900 border-slate-200'
                                  }`}
                                >
                                  {opt.optionCode}
                                </span>
                              </td>
                              <td className={`py-2 px-3 ${isDarkMode ? 'text-zinc-200' : 'text-slate-800'}`}>
                                {opt.description}
                              </td>
                              <td className="py-2 px-3 text-right font-mono">
                                {isZero ? (
                                  <span className={`text-[11px] ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`}>
                                    {opt.surcharge}
                                  </span>
                                ) : (
                                  <span
                                    className={`text-[11px] font-bold px-2 py-0.5 rounded-none ${
                                      isDarkMode ? 'bg-white text-zinc-950' : 'bg-slate-900 text-white'
                                    }`}
                                  >
                                    +{opt.surcharge}
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      ) : (
                        <tr>
                          <td colSpan={4} className="py-5 text-center text-xs text-zinc-500">
                            No options found matching &ldquo;{searchTerm}&rdquo;.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Pie de acciones monocromático */}
            <div
              className={`pt-2.5 border-t flex flex-wrap items-center justify-between gap-2.5 ${
                isDarkMode ? 'border-white/10' : 'border-slate-200/80'
              }`}
            >
              <div className={`flex items-center gap-1.5 text-[11px] ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                <Info size={12} />
                <span>Read directly from the in-memory XML structure without altering values.</span>
              </div>

              {!isNotFound && onCommandSelect && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => onCommandSelect(`Update ${prod.sku} to $`)}
                    className={`px-2.5 py-1 rounded-none text-[10.5px] font-mono font-bold transition-all inline-flex items-center gap-1 cursor-pointer ${
                      isDarkMode
                        ? 'bg-white text-zinc-950 hover:bg-zinc-200'
                        : 'bg-slate-900 text-white hover:bg-black'
                    }`}
                  >
                    <Edit3 size={10} />
                    <span>Edit Base Price</span>
                  </button>
                  {prod.options && prod.options.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        onCommandSelect(`Update surcharge ${prod.sku} ${prod.options[0]?.optionCode || ''} to $`)
                      }
                      className={`px-2.5 py-1 rounded-none text-[10.5px] font-mono font-semibold transition-all inline-flex items-center gap-1 cursor-pointer border ${
                        isDarkMode
                          ? 'bg-white/10 text-white hover:bg-white/20 border-white/15'
                          : 'bg-slate-100 text-slate-800 hover:bg-slate-200 border-slate-300'
                      }`}
                    >
                      <Tag size={10} />
                      <span>Edit Surcharge</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
