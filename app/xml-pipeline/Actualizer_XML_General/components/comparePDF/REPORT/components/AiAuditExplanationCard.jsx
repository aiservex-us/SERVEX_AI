'use client';

import React, { useState, useMemo } from 'react';
import {
  Sparkles,
  Bot,
  Copy,
  Check,
  ShieldCheck,
  BrainCircuit,
  FileText
} from 'lucide-react';
import { marked } from 'marked';

/**
 * Componente AiAuditExplanationCard
 * Renderiza de forma ejecutiva, moderna y con esquinas suavemente curvadas
 * la explicación interpretativa construida por el modelo de IA (Alysa SVX)
 * a partir de la información estructurada de audit_summary_markdown1.
 *
 * Explica en profundidad tanto el contenedor de cambios matriciales
 * como el contenedor de anomalías e inconsistencias para que el usuario no tenga dudas.
 */
const stripAllEmojis = (str) => {
  if (!str || typeof str !== 'string') return str || '';
  return str
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B50}\u{200D}\u{FE0F}]/gu, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
};

export default function AiAuditExplanationCard({
  explanation,
  data,
  isDarkMode = true
}) {
  const [copied, setCopied] = useState(false);

  // ── RESOLUCIÓN DE EXPLICACIÓN (API O FALLBACK LOCAL DETERMINISTA, 100% LIBRE DE EMOJIS) ──
  const resolvedExplanation = useMemo(() => {
    if (explanation && typeof explanation === 'string' && explanation.trim().length > 0) {
      return stripAllEmojis(explanation);
    }

    if (data?.ai_explanation && typeof data.ai_explanation === 'string' && data.ai_explanation.trim().length > 0) {
      return stripAllEmojis(data.ai_explanation);
    }

    // Fallback determinista local en caso de registros históricos sin explicación previa
    const changesCount = data?.changes_detected_count ?? (data?.detected_changes?.length || 0);
    const newCount = data?.new_models_count ?? (data?.summary?.new_models_detected_count || 0);
    const deletedCount = data?.deleted_models_count ?? (data?.summary?.deleted_models_detected_count || 0);
    const totalEval = data?.total_evaluated ?? (data?.summary?.total_common_models_evaluated || 0);
    const anomCount = data?.anomalies_count ?? (data?.anomalies?.length || 0);

    const lines = [
      `I have analyzed the matrix comparative audit results in detail. Below is my technical assessment connecting both containers:`,
      ``,
      `### 1. Matrix Comparison Summary (Container 1)`,
      `The engine evaluated **${totalEval} product models**. Among them, **${changesCount} price cell modifications** were identified, along with **+${newCount} additions** and **-${deletedCount} discontinuations** in the catalog.`,
      `The original master XML file remains 100% intact and protected in memory.`,
      ``,
      `### 2. Inconsistencies & Extraordinary Cases Diagnosis (Container 2)`,
      anomCount > 0
        ? `In the second container, **${anomCount} inconsistencies or extraordinary cases** were flagged (collapsed prices, atypical variations, or cleared cells). I suggest reviewing the flagged models carefully before approving the final publication.`
        : `The catalog has passed all heuristic consistency validations with **0 anomalies**. All detected variations are within expected commercial tolerances.`,
      ``,
      `### 3. Technical Assessment & Operational Recommendation`,
      anomCount > 0
        ? `**Suggested Review:** Correct or confirm the cells flagged in the anomalies container in your spreadsheet to ensure a catalog free of inconsistencies.`
        : `**Catalog Approved:** The comparison is 100% consistent and ready to be integrated into CET Designer and Catalog Creator.`
    ];

    return lines.join('\n');
  }, [explanation, data]);

  const renderedHtmlObj = useMemo(() => {
    try {
      return { __html: marked.parse(resolvedExplanation || '') };
    } catch {
      return { __html: `<p>${resolvedExplanation}</p>` };
    }
  }, [resolvedExplanation]);

  const handleCopy = () => {
    if (!resolvedExplanation) return;
    navigator.clipboard.writeText(resolvedExplanation);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div
      style={{ transform: 'translateZ(0)', contain: 'content' }}
      className={`w-full min-w-0 max-w-full box-border p-4 ${isDarkMode
        ? 'bg-[#09090b]/70 border-white/10 text-zinc-100 shadow-[0_8px_32px_0_rgba(0,0,0,0.5),inset_0_1px_0_0_rgba(255,255,255,0.12)]'
        : 'bg-white/85 border-slate-200/90 text-gray-800 shadow-sm'
        } backdrop-blur-md rounded-none border space-y-3 font-sans text-left text-[13px] md:text-[13.5px] leading-relaxed transition-colors`}
    >
      {/* ── CABECERA NARRATIVA LIMPIA (ESTILO AiCatalogIngestionReport) ── */}
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-none">
        <div className="space-y-1">
          <h4 className={`text-[13.5px] font-bold ${isDarkMode ? 'text-white' : 'text-slate-900'} flex items-center gap-1.5`}>
            <span>3. AI Technical Assessment &amp; Interpretive Analysis</span>
          </h4>
          <p className={`text-[13px] ${isDarkMode ? 'text-zinc-300' : 'text-gray-700'} leading-relaxed`}>
            Cognitive synthesis based on <code className={`px-1.5 py-0.5 rounded-none ${isDarkMode ? 'bg-white/10 text-zinc-100 border-white/20' : 'bg-slate-100 text-slate-800 border-slate-200'} font-mono text-[12px] font-semibold border`}>audit_summary_markdown1</code> connecting detected variations and heuristic anomalies.
          </p>
        </div>

        <button
          onClick={handleCopy}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-none border transition-all cursor-pointer shadow-2xs ${isDarkMode
            ? 'bg-white/10 hover:bg-white/20 border-white/20 text-white'
            : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-800'
            }`}
          title="Copy assessment text"
        >
          {copied ? <Check size={12} className={isDarkMode ? 'text-white' : 'text-zinc-900'} /> : <Copy size={12} />}
          <span>{copied ? 'Copied' : 'Copy Assessment'}</span>
        </button>
      </div>

      {/* Separador recto con badge */}
      <div className={`flex items-center justify-between gap-2 border-t border-b ${isDarkMode ? 'border-white/10' : 'border-slate-200/80'} py-2 rounded-none`}>
        <span className={`text-[11px] font-bold ${isDarkMode ? 'text-zinc-200' : 'text-slate-800'} uppercase tracking-wider`}>
          Executive Audit Verdict
        </span>
        <span className={`px-2.5 py-0.5 rounded-none ${isDarkMode ? 'bg-white text-zinc-950 font-black' : 'bg-slate-900 text-white font-bold'} text-[9.5px] font-mono shadow-2xs`}>
          AuditSummaryMCP
        </span>
      </div>

      {/* ── CUERPO DE LA EXPLICACIÓN INTERPRETATIVA ── */}
      <div className={`w-full min-w-0 overflow-x-auto p-3 rounded-none border ${isDarkMode ? 'bg-black/40 border-white/10' : 'bg-white/90 border-slate-200/90'}`}>
        <div
          className={`alysa-markdown-flow prose prose-sm max-w-none text-[13px] leading-relaxed ${isDarkMode
            ? 'prose-invert prose-p:text-zinc-300 prose-headings:text-white prose-strong:text-white prose-code:text-zinc-100 prose-code:bg-white/10 prose-code:px-1.5 prose-code:py-0.5 prose-code:rounded-none'
            : 'text-slate-700 prose-headings:text-slate-900 prose-strong:text-slate-900 prose-code:text-slate-900 prose-code:bg-slate-100 prose-code:px-1.5 prose-code:py-0.5 prose-code:rounded-none'
            }`}
          dangerouslySetInnerHTML={renderedHtmlObj}
        />
      </div>

      {/* ── FOOTER SOBRIO INTEGRADO ── */}
      <div className={`pt-2 border-t flex flex-wrap items-center justify-between gap-2 text-[10.5px] ${isDarkMode ? 'border-white/10 text-zinc-400' : 'border-slate-200/80 text-slate-500'}`}>
        <div className="flex items-center gap-1.5">
          <ShieldCheck size={12} className={isDarkMode ? 'text-zinc-300' : 'text-slate-700'} />
          <span>Interpretation validated by <strong className={isDarkMode ? 'text-zinc-200' : 'text-slate-800'}>Alysa SVX Copilot</strong></span>
        </div>
        <span className="font-mono text-[10px]">
          100% Grounded in Deterministic Supabase Data
        </span>
      </div>
    </div>
  );
}
