'use client';

import React, { useState, useMemo } from 'react';
import {
  Layers,
  Database,
  Copy,
  Check,
  Edit3,
  Search,
  Info,
  Send,
  ArrowRight,
  Sliders
} from 'lucide-react';

// Limpia tokens crudos de markdown (**texto**, `codigo`) para evitar que se muestren literales dentro de cards
function cleanInlineMarkdown(str = '') {
  return String(str || '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^:\s*/, '')
    .trim();
}

/**
 * Componente CatalogSummaryCard
 * Alineado 100% al sistema visual ejecutivo monocromático de AiCatalogIngestionReport:
 * esquinas rectas (rounded-none), paleta zinc/white/slate de alto contraste, cero colores amarillos/ámbar/verdes.
 */
export default function CatalogSummaryCard({ data, onCommandSelect, isDarkMode = true }) {
  const [copiedExample, setCopiedExample] = useState(false);
  const [copiedFeature, setCopiedFeature] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');

  const safeData = data || {};
  const {
    catalog = 'XML Catalog',
    pricelists = [{ code: 'P1', currency: 'USD' }],
    note = '',
    exampleIntro = '',
    examplePrompt = '',
    tipText = ''
  } = safeData;

  const features = useMemo(() => (Array.isArray(data?.features) ? data.features : []), [data]);

  const totalOptionsCount = useMemo(() => {
    return features.reduce((acc, f) => acc + (Array.isArray(f.options) ? f.options.length : 0), 0);
  }, [features]);

  const filteredFeatures = useMemo(() => {
    if (!searchTerm) return features;
    const q = searchTerm.toLowerCase();
    return features.filter((f) => {
      const matchCode = f.featureCode && f.featureCode.toLowerCase().includes(q);
      const matchDesc = f.description && f.description.toLowerCase().includes(q);
      const matchOpts = (f.options || []).some(
        (opt) =>
          (opt.code && opt.code.toLowerCase().includes(q)) ||
          (opt.description && opt.description.toLowerCase().includes(q)) ||
          (opt.price && opt.price.toLowerCase().includes(q))
      );
      return matchCode || matchDesc || matchOpts;
    });
  }, [features, searchTerm]);

  if (!data) return null;

  const handleCopyExample = () => {
    if (!examplePrompt) return;
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(examplePrompt);
      setCopiedExample(true);
      setTimeout(() => setCopiedExample(false), 2000);
    }
  };

  const handleCopyCode = (code) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(code);
      setCopiedFeature(code);
      setTimeout(() => setCopiedFeature(null), 1800);
    }
  };

  const handleUsePrompt = (promptText) => {
    if (onCommandSelect && promptText) {
      onCommandSelect(promptText);
    }
  };

  const cleanNote = cleanInlineMarkdown(note.replace(/^(?:nota|note):\s*/i, ''));
  const cleanTip = cleanInlineMarkdown(tipText);

  const panelClass = isDarkMode
    ? 'bg-[#09090b]/75 border-white/10 text-zinc-100 shadow-[0_8px_32px_0_rgba(0,0,0,0.5),inset_0_1px_0_0_rgba(255,255,255,0.12)]'
    : 'bg-white/90 border-slate-200/90 text-gray-800 shadow-sm';

  return (
    <div
      className={`mt-2 w-full min-w-0 max-w-full box-border space-y-3.5 font-sans text-left text-[13px] leading-relaxed rounded-none ${
        isDarkMode ? 'text-zinc-100' : 'text-gray-800'
      }`}
    >
      {/* ── BLOQUE 1: RESUMEN EJECUTIVO Y CARACTERÍSTICAS CON RECARGO ── */}
      <div className={`w-full min-w-0 max-w-full box-border p-4 backdrop-blur-md rounded-none border space-y-3 transition-colors ${panelClass}`}>
        {/* Cabecera estilo AiCatalogIngestionReport */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-none">
          <div className="space-y-0.5">
            <h4 className={`text-[13.5px] font-bold flex items-center gap-1.5 ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
              <Database size={13} className={isDarkMode ? 'text-zinc-300' : 'text-slate-700'} />
              <span>Catalog Summary &amp; Commercial Surcharges (CET XML)</span>
            </h4>
            {cleanNote && (
              <p className={`text-[12px] leading-relaxed ${isDarkMode ? 'text-zinc-300' : 'text-slate-600'}`}>
                {cleanNote}
              </p>
            )}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {catalog && (
              <span
                className={`px-2 py-0.5 rounded-none text-[9.5px] font-mono font-bold border ${
                  isDarkMode ? 'bg-white/10 text-zinc-100 border-white/15' : 'bg-slate-100 text-slate-800 border-slate-200'
                }`}
              >
                {catalog}
              </span>
            )}
            {pricelists &&
              pricelists.map((pl, plIdx) => (
                <span
                  key={plIdx}
                  className={`px-2 py-0.5 rounded-none text-[9.5px] font-mono font-bold border ${
                    isDarkMode ? 'bg-white text-zinc-950 border-white' : 'bg-slate-900 text-white border-slate-900'
                  }`}
                >
                  {pl.code} · {pl.currency || 'USD'}
                </span>
              ))}
          </div>
        </div>

        {/* Barra divisora de sección */}
        <div
          className={`flex flex-wrap items-center justify-between gap-2 border-t border-b py-2 rounded-none ${
            isDarkMode ? 'border-white/10' : 'border-slate-200/80'
          }`}
        >
          <div className={`flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider ${isDarkMode ? 'text-zinc-200' : 'text-slate-800'}`}>
            <Layers size={12} className={isDarkMode ? 'text-zinc-300' : 'text-slate-700'} />
            <span>Active Up-charge Features</span>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`px-2.5 py-0.5 rounded-none text-[9.5px] font-mono font-bold ${
                isDarkMode ? 'bg-white text-zinc-950' : 'bg-slate-900 text-white'
              }`}
            >
              {features.length} features · {totalOptionsCount} options
            </span>
          </div>
        </div>

        {/* Buscador compacto estilo AiCatalogIngestionReport */}
        {features.length > 2 && (
          <div className="relative rounded-none">
            <Search size={12} className={`absolute left-2.5 top-1/2 -translate-y-1/2 ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`} />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filter by feature code, option, or surcharge..."
              className={`w-full pl-8 pr-3 py-1.5 rounded-none border text-[11px] focus:outline-none transition-colors ${
                isDarkMode
                  ? 'bg-white/5 border-white/15 text-zinc-100 placeholder-zinc-500 focus:border-white/40'
                  : 'bg-slate-50 border-slate-200 text-slate-800 placeholder-slate-400 focus:border-slate-800'
              }`}
            />
          </div>
        )}

        {/* Grid modular de Features y Opciones (mismo patrón visual que Base Model Columns / Families) */}
        {filteredFeatures.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 rounded-none">
            {filteredFeatures.map((feat, fIdx) => (
              <div
                key={fIdx}
                className={`p-3 rounded-none border transition-all flex flex-col justify-between gap-2.5 ${
                  isDarkMode
                    ? 'bg-white/[0.03] border-white/10 hover:bg-white/[0.05] hover:border-white/25'
                    : 'bg-slate-50/80 border-slate-200 hover:bg-white hover:border-slate-400'
                }`}
              >
                {/* Header del Feature */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`font-mono font-bold text-[11px] px-2 py-0.5 rounded-none border ${
                          isDarkMode ? 'bg-white/10 text-white border-white/15' : 'bg-white text-slate-900 border-slate-300'
                        }`}
                      >
                        {feat.featureCode}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyCode(feat.featureCode)}
                        title="Copy feature code"
                        className={`p-1 rounded-none transition-colors cursor-pointer ${
                          isDarkMode ? 'text-zinc-400 hover:text-white hover:bg-white/10' : 'text-slate-500 hover:text-slate-900 hover:bg-slate-200'
                        }`}
                      >
                        {copiedFeature === feat.featureCode ? <Check size={11} /> : <Copy size={11} />}
                      </button>
                    </div>
                    <p className={`text-[11px] mt-1 leading-snug ${isDarkMode ? 'text-zinc-400' : 'text-slate-600'}`}>
                      {feat.description || 'Commercial option family'}
                    </p>
                  </div>

                  {onCommandSelect && (
                    <button
                      type="button"
                      onClick={() =>
                        handleUsePrompt(`Update surcharge ${feat.featureCode} ${feat.options?.[0]?.code || ''} to $`)
                      }
                      className={`px-2 py-1 rounded-none text-[10px] font-mono font-bold uppercase tracking-wider transition-all inline-flex items-center gap-1 cursor-pointer border shrink-0 ${
                        isDarkMode
                          ? 'bg-white/5 text-zinc-200 hover:bg-white hover:text-zinc-950 border-white/15'
                          : 'bg-white text-slate-800 hover:bg-slate-900 hover:text-white border-slate-300'
                      }`}
                    >
                      <Edit3 size={10} />
                      <span>Edit</span>
                    </button>
                  )}
                </div>

                {/* Lista de opciones con recargo */}
                <div className={`space-y-1 pt-2 border-t ${isDarkMode ? 'border-white/10' : 'border-slate-200/80'}`}>
                  {feat.options && feat.options.length > 0 ? (
                    feat.options.map((opt, optIdx) => (
                      <div
                        key={optIdx}
                        className={`flex items-center justify-between gap-2 px-2 py-1 rounded-none border text-[11px] ${
                          isDarkMode ? 'bg-black/40 border-white/10' : 'bg-white border-slate-200'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          {opt.code && (
                            <span
                              className={`font-mono text-[10px] font-bold px-1.5 py-0.5 rounded-none shrink-0 ${
                                isDarkMode ? 'bg-white/10 text-white' : 'bg-slate-100 text-slate-900'
                              }`}
                            >
                              {opt.code}
                            </span>
                          )}
                          <span className={`truncate ${isDarkMode ? 'text-zinc-300' : 'text-slate-700'}`}>
                            {opt.description}
                          </span>
                        </div>
                        {opt.price && (
                          <span
                            className={`font-mono text-[10.5px] font-bold px-2 py-0.5 rounded-none shrink-0 ${
                              isDarkMode ? 'bg-white text-zinc-950' : 'bg-slate-900 text-white'
                            }`}
                          >
                            +{opt.price}
                          </span>
                        )}
                      </div>
                    ))
                  ) : (
                    <span className={`text-[10.5px] ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`}>
                      No surcharges recorded
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className={`py-6 text-center text-xs border rounded-none ${isDarkMode ? 'border-white/10 text-zinc-500' : 'border-slate-200 text-slate-400'}`}>
            No features found matching &ldquo;{searchTerm}&rdquo;.
          </div>
        )}

        {/* Tira compacta de vista previa de códigos (estilo Header Row Preview de AiCatalogIngestionReport) */}
        {features.length > 0 && (
          <div
            className={`p-2.5 rounded-none border space-y-1.5 ${
              isDarkMode ? 'bg-black/50 border-white/15' : 'bg-white/90 border-slate-200/90'
            }`}
          >
            <div className={`flex items-center justify-between text-[9px] font-bold uppercase tracking-wider ${isDarkMode ? 'text-zinc-400' : 'text-slate-600'}`}>
              <span className="flex items-center gap-1">
                <Sliders size={10} />
                <span>Quick Feature Inspection</span>
              </span>
              <span className={`font-mono ${isDarkMode ? 'text-zinc-200' : 'text-slate-800'}`}>
                {features.length} active families
              </span>
            </div>
            <div className="flex items-center gap-1 flex-wrap text-[9.5px] font-mono font-bold">
              {features.slice(0, 8).map((f, sIdx) => (
                <button
                  key={sIdx}
                  type="button"
                  onClick={() => handleUsePrompt(`give me info about ${f.featureCode}`)}
                  className={`px-2 py-1 rounded-none border transition-all inline-flex items-center gap-1 cursor-pointer ${
                    isDarkMode
                      ? 'bg-white/10 hover:bg-white text-zinc-100 hover:text-zinc-950 border-white/15'
                      : 'bg-slate-50 hover:bg-slate-900 text-slate-800 hover:text-white border-slate-200'
                  }`}
                >
                  <span>{f.featureCode}</span>
                  <ArrowRight size={9} className="opacity-70" />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* ── BLOQUE 2: EJEMPLO DE ACTUALIZACIÓN Y ACCESO DIRECTO (MONOCROMÁTICO) ── */}
      {(examplePrompt || cleanTip) && (
        <div className={`w-full min-w-0 max-w-full box-border p-4 backdrop-blur-md rounded-none border space-y-3 transition-colors ${panelClass}`}>
          {examplePrompt && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className={`text-[11px] font-bold uppercase tracking-wider ${isDarkMode ? 'text-zinc-200' : 'text-slate-800'}`}>
                  Ready-to-Apply Request Example
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleCopyExample}
                    className={`px-2.5 py-1 rounded-none text-[10.5px] font-mono font-bold transition-all inline-flex items-center gap-1.5 cursor-pointer ${
                      isDarkMode
                        ? 'bg-white text-zinc-950 hover:bg-zinc-200'
                        : 'bg-slate-900 text-white hover:bg-black'
                    }`}
                  >
                    {copiedExample ? <Check size={11} /> : <Copy size={11} />}
                    <span>{copiedExample ? 'Copied' : 'Copy'}</span>
                  </button>
                  {onCommandSelect && (
                    <button
                      type="button"
                      onClick={() => handleUsePrompt(examplePrompt)}
                      className={`px-2.5 py-1 rounded-none text-[10.5px] font-mono font-semibold transition-all inline-flex items-center gap-1.5 cursor-pointer border ${
                        isDarkMode
                          ? 'bg-white/10 text-white hover:bg-white/20 border-white/15'
                          : 'bg-slate-100 text-slate-800 hover:bg-slate-200 border-slate-300'
                      }`}
                    >
                      <Send size={10} />
                      <span>Run in Chat</span>
                    </button>
                  )}
                </div>
              </div>

              {exampleIntro && (
                <p className={`text-[11.5px] ${isDarkMode ? 'text-zinc-400' : 'text-slate-600'}`}>
                  {cleanInlineMarkdown(exampleIntro)}
                </p>
              )}

              <pre
                className={`p-3 rounded-none text-[11.5px] font-mono leading-relaxed whitespace-pre-wrap select-all border ${
                  isDarkMode
                    ? 'bg-black/55 border-white/15 text-zinc-200'
                    : 'bg-slate-50 border-slate-200 text-slate-800'
                }`}
              >
                {examplePrompt}
              </pre>
            </div>
          )}

          {cleanTip && (
            <div
              className={`pt-2.5 border-t flex items-start justify-between flex-wrap gap-2 text-[11.5px] ${
                isDarkMode ? 'border-white/10 text-zinc-300' : 'border-slate-200/80 text-slate-600'
              }`}
            >
              <div className="flex items-start gap-2 min-w-0 flex-1">
                <Info size={13} className={`shrink-0 mt-0.5 ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`} />
                <p className="leading-relaxed">{cleanTip}</p>
              </div>
              {onCommandSelect && cleanTip.includes('/exportCETcsv') && (
                <button
                  type="button"
                  onClick={() => handleUsePrompt('/exportCETcsv')}
                  className={`px-2.5 py-1 rounded-none text-[10.5px] font-mono font-bold border transition-all cursor-pointer shrink-0 ${
                    isDarkMode
                      ? 'bg-white text-zinc-950 border-white hover:bg-zinc-200'
                      : 'bg-slate-900 text-white border-slate-900 hover:bg-black'
                  }`}
                >
                  Open /exportCETcsv
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
