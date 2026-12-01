// app/lib/mainChatCodeModeEngine.js
// Unified Cloudflare-inspired Code Mode Engine for the Main Chat (AI_contact) and Certified XML Viewer.
// Compiles natural-language catalog intents into deterministic, zero-token in-memory execution plans
// with transparent fallback to the backend MCP/LLM agent for open-ended or conversational prompts.

import Papa from 'papaparse';
import {
  BASE_HEADERS,
  isBasePriceColumn,
  parseXmlToCatalogMatrix
} from './xmlMatrixParser.js';
import {
  compileMatrixCodeModePlan,
  executeMatrixCodeModePlan,
  inferRowTypology,
  extractRowFamily,
  parseNumericPrice,
  parsePriceMutationFromClause,
  parseFilterCriteriaFromClause,
  rowMatchesCriteria,
  resolveTargetColumnsForMutation
} from './matrixCodeModeEngine.js';

const CSV_MATRIX_CACHE = new Map();
const MAX_CSV_CACHE = 4;
const MAX_STAGED_BOARD_ITEMS = 150;

function nowMs() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function formatMoney(num) {
  const n = Number(num || 0);
  if (Number.isNaN(n)) return '$0.00';
  return `$${n.toLocaleString('en-US', {
    minimumFractionDigits: n % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2
  })}`;
}

function formatMoneyFixed(num) {
  const n = Number(num || 0);
  if (Number.isNaN(n)) return '$0.00';
  return `$${n.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
}

function isUsableCsvText(raw) {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length < 15) return false;
  if (
    trimmed.startsWith('[STORAGE_URL]:') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://')
  ) {
    return false;
  }
  return trimmed.includes('\n') && (trimmed.includes(';') || trimmed.includes(','));
}

function quickStringSignature(str) {
  const len = str.length;
  const head = str.slice(0, 120);
  const mid = str.slice(Math.floor(len / 2), Math.floor(len / 2) + 80);
  const tail = str.slice(Math.max(0, len - 120));
  return `${len}::${head}::${mid}::${tail}`;
}

function parseCsvMatrixCached(csvText, sourceLabel) {
  const key = `${sourceLabel}::${quickStringSignature(csvText)}`;
  if (CSV_MATRIX_CACHE.has(key)) {
    return CSV_MATRIX_CACHE.get(key);
  }

  const firstLine = csvText.split(/\r?\n/)[0] || '';
  const semiCount = (firstLine.match(/;/g) || []).length;
  const commaCount = (firstLine.match(/,/g) || []).length;
  const delimiter = semiCount >= commaCount ? ';' : ',';

  const parsed = Papa.parse(csvText, {
    header: true,
    delimiter,
    skipEmptyLines: true
  });

  const headers = Array.isArray(parsed.meta?.fields)
    ? parsed.meta.fields.map((h) => String(h || '').trim()).filter(Boolean)
    : [];
  const rows = Array.isArray(parsed.data)
    ? parsed.data.filter((r) => r && String(r['Model #'] || '').trim() !== '')
    : [];

  const result = buildCatalogIndex(headers, rows, sourceLabel);
  if (CSV_MATRIX_CACHE.size >= MAX_CSV_CACHE) {
    const oldestKey = CSV_MATRIX_CACHE.keys().next().value;
    CSV_MATRIX_CACHE.delete(oldestKey);
  }
  CSV_MATRIX_CACHE.set(key, result);
  return result;
}

export function buildCatalogIndex(headers = [], rows = [], sourceLabel = 'csv_edit_raw') {
  const cleanHeaders = Array.isArray(headers) ? headers.filter((h) => h && !String(h).startsWith('_')) : [];
  const optionHeaders = cleanHeaders.filter((h) => !BASE_HEADERS.includes(h) && !isBasePriceColumn(h));
  const basePriceHeaders = cleanHeaders.filter((h) => isBasePriceColumn(h));
  const skuMap = new Map();
  const familySet = new Set();

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const sku = String(row['Model #'] || '').trim();
    if (!sku) continue;
    skuMap.set(sku.toUpperCase(), { row, index: i });
    const fam = extractRowFamily(sku);
    if (fam && fam !== 'GENERAL') familySet.add(fam);
  }

  const knownFamilies = Array.from(familySet);
  const catalogFacets = {
    familias: knownFamilies.map((f) => ({ label: `Family ${f}` }))
  };

  return {
    headers: cleanHeaders,
    optionHeaders,
    basePriceHeaders: basePriceHeaders.length > 0 ? basePriceHeaders : ['List Price'],
    rows,
    skuMap,
    knownFamilies,
    catalogFacets,
    sourceLabel
  };
}

/**
 * Resuelve la matriz activa del catálogo desde RAM / sessionStorage / XML cacheado (0ms en hits).
 * Prioridad: csv_edit_raw (cambios en vivo) > csv_new_raw > csv_raw > xml_raw.
 */
export function resolveCatalogMatrixForCodeMode({
  csvEditRaw = null,
  csvNewRaw = null,
  csvRaw = null,
  xmlRaw = null
} = {}) {
  if (isUsableCsvText(csvEditRaw)) {
    const idx = parseCsvMatrixCached(csvEditRaw, 'csv_edit_raw');
    if (idx.rows.length > 0) return idx;
  }
  if (isUsableCsvText(csvNewRaw)) {
    const idx = parseCsvMatrixCached(csvNewRaw, 'csv_new_raw');
    if (idx.rows.length > 0) return idx;
  }
  if (isUsableCsvText(csvRaw)) {
    const idx = parseCsvMatrixCached(csvRaw, 'csv_raw');
    if (idx.rows.length > 0) return idx;
  }
  if (xmlRaw && typeof xmlRaw === 'string' && xmlRaw.includes('<')) {
    const parsedXml = parseXmlToCatalogMatrix(xmlRaw, { includeCsvString: false });
    if (parsedXml && Array.isArray(parsedXml.rows) && parsedXml.rows.length > 0) {
      return buildCatalogIndex(parsedXml.allHeaders, parsedXml.rows, 'xml_raw');
    }
  }
  return null;
}

/**
 * Guard conversacional: detecta preguntas conceptuales, tutoriales, saludos o dudas abiertas
 * que DEBEN ir al LLM/MCP del backend para una respuesta conversacional rica.
 */
function shouldDeferToAgentLLM(promptText) {
  const q = String(promptText || '').trim();
  if (!q) return true;
  if (q.startsWith('/')) return true;

  const qLower = q.toLowerCase();

  // Saludos o conversación corta pura
  if (/^(hola|hi|hello|hey|buenos\s+d[ií]as|buenas\s+tardes|buenas\s+noches|gracias|thanks|thank\s+you|ok|vale|listo|perfecto)[!.,?\s]*$/i.test(qLower)) {
    return true;
  }

  // Preguntas de ayuda / documentación / explicación de uso de la plataforma
  const isPlatformHelpQuestion =
    /\b(how\s+do\s+i|how\s+does|how\s+to\s+use|what\s+is\s+export\s+data|what\s+slash\s+commands|when\s+should\s+i|why\s+does|can\s+you\s+explain|c[oó]mo\s+(?:hago|uso|funciona|puedo|se\s+usa)|qu[eé]\s+(?:es|hace|son\s+los\s+comandos)|para\s+qu[eé]\s+sirve|expl[ií]came|explicame|qui[eé]n\s+eres|ayuda\s+con\s+la\s+plataforma|slash\s+commands|comandos\s+disponibles)\b/i.test(
      qLower
    );

  if (isPlatformHelpQuestion) return true;

  return false;
}

/**
 * Extrae SKUs exactos presentes en el catálogo cargados en memoria (`skuMap`).
 */
export function extractExplicitSkusFromPrompt(promptText, skuMap) {
  if (!promptText || !skuMap || skuMap.size === 0) return [];
  const found = [];
  const seen = new Set();

  // Capturar tokens alfanuméricos con posibles guiones, slashes o underscores
  const tokens = promptText.match(/[A-Za-z0-9][A-Za-z0-9_./-]{1,32}/g) || [];
  const hasExplicitSkuKeyword = /\b(sku|model|modelo|c[oó]digo|code|producto|product|item|ref)\b/i.test(promptText);

  for (const rawTok of tokens) {
    const clean = rawTok.replace(/^[('"[\s]+|[.,;:!?)'"\]]+$/g, '');
    if (!clean) continue;
    const upper = clean.toUpperCase();
    if (seen.has(upper)) continue;

    // Evitar falsos positivos con palabras de 1-2 letras salvo que haya keyword explícito o guión/dígito
    if (upper.length < 3 && !hasExplicitSkuKeyword && !/\d|-/.test(upper)) continue;

    if (skuMap.has(upper)) {
      seen.add(upper);
      found.push(skuMap.get(upper).row['Model #']);
    }
  }

  return found;
}

function getRowActiveOptions(row, optionHeaders) {
  const active = [];
  for (const col of optionHeaders) {
    const val = parseNumericPrice(row[col]);
    if (val > 0) {
      const parenIdx = col.indexOf('(');
      const code = parenIdx > 0 ? col.slice(0, parenIdx).trim() : col.trim();
      const desc =
        parenIdx > 0
          ? col.slice(parenIdx + 1).replace(/\)\s*$/, '').trim()
          : col.trim();
      active.push({ col, code, description: desc || code, price: val });
    }
  }
  return active;
}

function hasAnyFilterCriteria(criteria) {
  if (!criteria) return false;
  return (
    (criteria.families && criteria.families.length > 0) ||
    (criteria.typologies && criteria.typologies.length > 0) ||
    Boolean(criteria.categoryTier) ||
    (criteria.requiredOptionCols && criteria.requiredOptionCols.length > 0) ||
    criteria.minPrice !== null ||
    criteria.maxPrice !== null
  );
}

function buildFilterBadgeLabel(criteria, extraTags = []) {
  const parts = [...extraTags];
  if (criteria?.families?.length > 0) parts.push(`Family ${criteria.families.join('/')}`);
  if (criteria?.typologies?.length > 0) parts.push(criteria.typologies.join('/'));
  if (criteria?.categoryTier) parts.push(criteria.categoryTier);
  if (criteria?.requiredOptionCols?.length > 0) {
    parts.push(`Option ${criteria.requiredOptionCols.map((c) => c.split('(')[0].trim()).join('/')}`);
  }
  if (criteria?.minPrice !== null && criteria?.minPrice !== undefined) {
    parts.push(`> $${Math.floor(criteria.minPrice).toLocaleString('en-US')}`);
  }
  if (criteria?.maxPrice !== null && criteria?.maxPrice !== undefined) {
    parts.push(`< $${Math.ceil(criteria.maxPrice).toLocaleString('en-US')}`);
  }
  return parts.join(' · ');
}

function buildCodeModeTrace(tool, matches, latencyMs, extra = {}) {
  return {
    tool,
    total_matches: matches,
    latency_ms: Math.max(1, Math.round(latencyMs)),
    tokens_saved: true,
    ...extra
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// MODO 1: AUDIT QUERY (Consultas deterministas sobre la auditoría comparativa)
// ─────────────────────────────────────────────────────────────────────────────
function tryExecuteAuditQuery(promptText, comparisonReport) {
  if (!comparisonReport || typeof comparisonReport !== 'object') return null;

  const qLower = promptText.toLowerCase();
  const isAuditIntent =
    /\b(auditor[ií]a|comparaci[oó]n|discrepancias?|anomal[ií]as?|descontinuad[oa]s?|eliminad[oa]s?|productos?\s+nuevos?|modelos?\s+nuevos?|cambios?\s+detectados?|mayores?\s+(?:aumentos?|cambios?|subidas?|bajas?|variaciones?)|audit|anomal(?:y|ies)|discontinued|deleted\s+models?|new\s+models?|detected\s+changes?|biggest\s+(?:changes?|increases?|decreases?))\b/i.test(
      qLower
    );

  if (!isAuditIntent) return null;

  const t0 = nowMs();
  const changes = Array.isArray(comparisonReport.detected_changes) ? comparisonReport.detected_changes : [];
  const newModels = Array.isArray(comparisonReport.new_models)
    ? comparisonReport.new_models
    : Array.isArray(comparisonReport.added_models)
      ? comparisonReport.added_models
      : [];
  const deletedModels = Array.isArray(comparisonReport.deleted_models)
    ? comparisonReport.deleted_models
    : Array.isArray(comparisonReport.discontinued_models)
      ? comparisonReport.discontinued_models
      : [];
  const anomalies = Array.isArray(comparisonReport.anomalies) ? comparisonReport.anomalies : [];

  const limitMatch = qLower.match(/\b(?:top|primeros?|first|mayores?)\s+(\d{1,2})\b/i);
  const limit = limitMatch ? Math.min(30, Math.max(1, parseInt(limitMatch[1], 10))) : 10;

  const asksDeleted = /\b(descontinuad[oa]s?|eliminad[oa]s?|borrad[oa]s?|deleted|discontinued|removed)\b/i.test(qLower);
  const asksNew = /\b(nuev[oa]s?|agregad[oa]s?|added|new\s+models?|new\s+products?)\b/i.test(qLower);
  const asksAnomalies = /\b(anomal[ií]as?|anomal(?:y|ies)|at[ií]pic[oa]s?|sospechos[oa]s?|outliers?)\b/i.test(qLower);
  const pctThresholdMatch = qLower.match(/(?:m[aá]s\s+de|arriba\s+de|mayor(?:es)?\s+a|above|over|>)\s*(\d+(?:\.\d+)?)\s*%/i);
  const pctThreshold = pctThresholdMatch ? parseFloat(pctThresholdMatch[1]) : null;

  const normalizeChange = (c) => {
    const sku = c.sku || c.model || c['Model #'] || 'N/A';
    const col = c.column || c.field || c.option || 'List Price';
    const oldVal = parseNumericPrice(c.old_value ?? c.old_price ?? c.base_price ?? c.before);
    const newVal = parseNumericPrice(c.new_value ?? c.new_price ?? c.after);
    let pct = c.percent_delta ?? c.pct_change ?? c.variation_pct;
    if (pct === undefined || pct === null) {
      pct = oldVal > 0 ? Math.round(((newVal - oldVal) / oldVal) * 10000) / 100 : 0;
    } else {
      pct = Number(pct);
    }
    return { sku, col, oldVal, newVal, diff: newVal - oldVal, pct };
  };

  let replyLines = [];
  let matchCount = changes.length;
  let traceAction = 'query_audit_summary';

  if (asksDeleted) {
    traceAction = 'query_deleted_models';
    matchCount = deletedModels.length;
    if (deletedModels.length === 0) {
      replyLines = [
        '**Audit Diff Query (`deleted_models`)**',
        '',
        'No discontinued or deleted models were detected in the latest comparative audit.'
      ];
    } else {
      const sample = deletedModels.slice(0, limit);
      replyLines = [
        `**Discontinued / Deleted Models Detected (${deletedModels.length} total)**`,
        '',
        '| # | SKU / Model | Description | Last List Price |',
        '|---|---|---|---|',
        ...sample.map((m, i) => {
          const sku = typeof m === 'string' ? m : m.sku || m['Model #'] || m.code || 'N/A';
          const desc = typeof m === 'string' ? '—' : m.description || m['Model Name'] || '—';
          const lp = typeof m === 'string' ? '—' : formatMoney(parseNumericPrice(m.list_price ?? m['List Price']));
          return `| ${i + 1} | \`${sku}\` | ${desc} | ${lp} |`;
        })
      ];
      if (deletedModels.length > sample.length) {
        replyLines.push('', `Showing first **${sample.length}** of **${deletedModels.length}** discontinued models.`);
      }
    }
  } else if (asksNew) {
    traceAction = 'query_new_models';
    matchCount = newModels.length;
    if (newModels.length === 0) {
      replyLines = [
        '**Audit Diff Query (`new_models`)**',
        '',
        'No new models were detected in the latest comparative audit.'
      ];
    } else {
      const sample = newModels.slice(0, limit);
      replyLines = [
        `**New Models Detected (${newModels.length} total)**`,
        '',
        '| # | SKU / Model | Description | List Price |',
        '|---|---|---|---|',
        ...sample.map((m, i) => {
          const sku = typeof m === 'string' ? m : m.sku || m['Model #'] || m.code || 'N/A';
          const desc = typeof m === 'string' ? '—' : m.description || m['Model Name'] || '—';
          const lp = typeof m === 'string' ? '—' : formatMoney(parseNumericPrice(m.list_price ?? m['List Price']));
          return `| ${i + 1} | \`${sku}\` | ${desc} | ${lp} |`;
        })
      ];
      if (newModels.length > sample.length) {
        replyLines.push('', `Showing first **${sample.length}** of **${newModels.length}** new models.`);
      }
    }
  } else if (asksAnomalies || pctThreshold !== null) {
    traceAction = 'query_anomalies';
    const normChanges = changes.map(normalizeChange);
    const threshold = pctThreshold !== null ? pctThreshold : 20;
    const filtered =
      pctThreshold !== null
        ? normChanges.filter((c) => Math.abs(c.pct) >= threshold).sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct))
        : anomalies.length > 0
          ? anomalies.map(normalizeChange).sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct))
          : normChanges.filter((c) => Math.abs(c.pct) >= threshold).sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct));

    matchCount = filtered.length;
    if (filtered.length === 0) {
      replyLines = [
        `**Audit Anomaly Check (threshold >= ${threshold}%)**`,
        '',
        `No price variations exceeding **+/-${threshold}%** were found across the **${changes.length}** detected changes.`
      ];
    } else {
      const sample = filtered.slice(0, limit);
      replyLines = [
        `**Audit Price Anomalies (>= ${threshold}% variation · ${filtered.length} matches)**`,
        '',
        '| # | SKU | Field / Option | Previous | New | Variation |',
        '|---|---|---|---:|---:|---:|',
        ...sample.map(
          (c, i) =>
            `| ${i + 1} | \`${c.sku}\` | ${c.col} | ${formatMoney(c.oldVal)} | ${formatMoney(c.newVal)} | **${c.pct >= 0 ? `+${c.pct}%` : `${c.pct}%`}** |`
        )
      ];
    }
  } else {
    traceAction = 'query_top_changes';
    const normChanges = changes.map(normalizeChange);
    const wantsDecreases = /\b(bajas?|reducciones?|descuentos?|decreases?|drops?)\b/i.test(qLower);
    const sorted = [...normChanges].sort((a, b) =>
      wantsDecreases ? a.pct - b.pct : Math.abs(b.pct) - Math.abs(a.pct)
    );
    const sample = sorted.slice(0, limit);
    const totalEval = comparisonReport.total_evaluated ?? comparisonReport.summary?.total_common_models_evaluated ?? 0;

    replyLines = [
      `**Comparative Audit Breakdown** (${totalEval} models evaluated)`,
      '',
      `- **Cell / Price Changes:** **${changes.length}**`,
      `- **New Models:** **${newModels.length}**`,
      `- **Discontinued Models:** **${deletedModels.length}**`
    ];

    if (sample.length > 0) {
      replyLines.push(
        '',
        `**Top ${sample.length} ${wantsDecreases ? 'Largest Decreases' : 'Largest Price Variations'}:**`,
        '',
        '| # | SKU | Field / Option | Previous | New | Variation |',
        '|---|---|---|---:|---:|---:|',
        ...sample.map(
          (c, i) =>
            `| ${i + 1} | \`${c.sku}\` | ${c.col} | ${formatMoney(c.oldVal)} | ${formatMoney(c.newVal)} | **${c.pct >= 0 ? `+${c.pct}%` : `${c.pct}%`}** |`
        )
      );
    }

    if (changes.length > 0) {
      replyLines.push('', 'Run `/injectXML` when ready to inject these audited changes into the master XML.');
    }
  }

  const latency = nowMs() - t0;
  return {
    mode: 'AUDIT_QUERY',
    reply: replyLines.join('\n'),
    mcpTraces: [buildCodeModeTrace(`code_mode::audit_engine.${traceAction}`, matchCount, latency)],
    codeModeMeta: {
      engine: 'Code Mode',
      mode: 'AUDIT_QUERY',
      latencyMs: Math.max(1, Math.round(latency)),
      matchedCount: matchCount,
      source: 'comparison_report'
    }
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// MODO 2: MULTI-RULE & EXPLICIT-SKU MUTATION + STAGING BOARD
// ─────────────────────────────────────────────────────────────────────────────
function tryExecuteMutationMode(promptText, catalogIndex) {
  const { headers, rows, skuMap, catalogFacets, sourceLabel } = catalogIndex;
  const qLower = promptText.toLowerCase();

  // Debe existir una mutación aritmética explícita (%, +$, -$, o fijar precio)
  const hasMutationVerbOrOperator =
    /\b(s[uú]be(?:le|les)?|subir|incrementa(?:r|le|les)?|aumenta(?:r|le|les)?|b[aá]ja(?:r|le|les)?|red[uú]ce(?:le|les)?|reducir|descuenta|descontar|r[eé]sta(?:r|le|les)?|f[ií]ja(?:r|le|les)?|establece(?:r)?|p[oó]n(?:le|les|er)?|c[aá]mbia(?:r|le|les)?|actualiza(?:r)?|aj[uú]sta(?:r)?|increase|raise|decrease|lower|discount|subtract|set\s+(?:price\s+)?to|change\s+(?:price\s+)?to|update\s+price)\b/i.test(
      qLower
    ) || /([+-]\s*\d+(?:[.,]\d+)?\s*%)|([+-]\s*\$\s*\d+)/.test(qLower);

  if (!hasMutationVerbOrOperator) return null;

  // Descartar preguntas hipotéticas ("qué pasaría si subo...")
  if (/\b(qu[eé]\s+pasar[ií]a|what\s+if|simula|simulate|si\s+subiera|hypothetical)\b/i.test(qLower)) {
    return null;
  }

  const t0 = nowMs();
  const explicitSkus = extractExplicitSkusFromPrompt(promptText, skuMap);

  // Caso A: Mutación dirigida a 1 o más SKUs explícitos (ej. "cambia el precio de ALS-101 a $850" o "sube 5% a ALS-101 y ALS-102")
  const isGroupScopePrompt = /\b(excepto|salvo|adem[aá]s|except|excluding|familia|family|l[ií]nea|line|todas?\s+las|todos?\s+los|sillas?|mesas?|escritorios?|taburetes?|bancas?|chairs?|tables?|desks?|stools?|benches)\b/i.test(
    qLower
  );
  if (explicitSkus.length > 0 && !isGroupScopePrompt) {
    const mutation = parsePriceMutationFromClause(promptText);
    if (!mutation) return null;

    const criteria = parseFilterCriteriaFromClause(promptText, headers, catalogIndex.knownFamilies);
    const targetCols = resolveTargetColumnsForMutation(promptText, criteria, [], headers);

    const workingRows = rows.map((r) => ({ ...r }));
    const stagedItems = [];
    const affectedSkus = [];

    for (const targetSku of explicitSkus) {
      const entry = skuMap.get(String(targetSku).toUpperCase());
      if (!entry) continue;
      const row = workingRows[entry.index];
      let changed = false;

      for (const colName of targetCols) {
        const currentNum = parseNumericPrice(row[colName]);
        const isOptionCol = !BASE_HEADERS.includes(colName) && !isBasePriceColumn(colName);
        if (isOptionCol && currentNum <= 0) continue;

        let updatedNum = currentNum;
        if (mutation.mode === 'percent') {
          if (currentNum <= 0) continue;
          updatedNum = Math.round(currentNum * (1 + mutation.value / 100) * 100) / 100;
        } else if (mutation.mode === 'add') {
          if (currentNum <= 0 && mutation.value <= 0) continue;
          updatedNum = Math.round((currentNum + mutation.value) * 100) / 100;
        } else if (mutation.mode === 'set') {
          updatedNum = Math.round(mutation.value * 100) / 100;
        }

        if (updatedNum !== currentNum) {
          row[colName] = updatedNum > 0 ? updatedNum : '';
          changed = true;
          const pctDelta =
            currentNum > 0 ? Math.round(((updatedNum - currentNum) / currentNum) * 10000) / 100 : null;
          const optCode = isOptionCol ? colName.split('(')[0].trim() : null;
          stagedItems.push({
            sku: targetSku,
            target_type: isOptionCol ? 'option' : 'price',
            option_code: optCode,
            option_name: isOptionCol ? colName : 'Base Price',
            matched_option_name: isOptionCol ? colName : 'List Price',
            old_price: currentNum,
            new_price: updatedNum,
            percent_delta: pctDelta,
            status: 'MATCHED'
          });
        }
      }

      if (changed) affectedSkus.push(targetSku);
    }

    if (stagedItems.length === 0) return null;

    const nextCsvString = Papa.unparse(workingRows, { columns: headers, delimiter: ';' });
    const latency = nowMs() - t0;

    return {
      mode: 'MUTATION_STAGING',
      reply: [
        `**Code Mode Price Update Applied** (${Math.max(1, Math.round(latency))}ms in-memory · \`${sourceLabel}\`)`,
        '',
        `Updated **${stagedItems.length} ${stagedItems.length === 1 ? 'node' : 'nodes'}** across **${affectedSkus.length} ${affectedSkus.length === 1 ? 'SKU' : 'SKUs'}** in the live matrix (\`csv_edit_raw\`).`,
        '',
        'Your changes are synchronized with **Export Data Client** (`/exportCETcsv`). Run `/executeProcess` to audit differences against the base catalog, then `/injectXML` to certify the XML.'
      ].join('\n'),
      staged_result: {
        items: stagedItems.slice(0, MAX_STAGED_BOARD_ITEMS),
        total_changes: stagedItems.length
      },
      nextCsvString,
      affectedSkus,
      mcpTraces: [
        buildCodeModeTrace('code_mode::matrix_mutator.update_sku', stagedItems.length, latency, {
          applied_column: targetCols.join(', '),
          mode: mutation.mode,
          value: mutation.value
        })
      ],
      codeModeMeta: {
        engine: 'Code Mode',
        mode: 'MUTATION_STAGING',
        latencyMs: Math.max(1, Math.round(latency)),
        matchedCount: affectedSkus.length,
        source: 'csv_edit_raw'
      }
    };
  }

  // Caso B: Compilación completa con matrixCodeModeEngine (soporta reglas simples, multi-regla y excepciones)
  const plan = compileMatrixCodeModePlan(promptText, headers, catalogFacets);
  if (!plan || !plan.steps || plan.steps.length === 0) return null;

  // Verificar que al menos un paso tenga un selector explícito O que el usuario pida explícitamente todo el catálogo
  const mentionsWholeCatalog =
    /\b(todo\s+el\s+cat[aá]logo|todos?\s+los\s+(?:productos?|modelos?|precios?|skus?|art[ií]culos?)|toda\s+la\s+lista|all\s+(?:products?|models?|prices?|skus?|items?)|entire\s+catalog|whole\s+catalog)\b/i.test(
      qLower
    );

  const hasValidScope = plan.steps.some(
    (s) => hasAnyFilterCriteria(s.criteria) || Boolean(s.excludeCriteria)
  );

  if (!hasValidScope && !mentionsWholeCatalog) {
    return null;
  }

  const originalRowsSnapshot = rows.map((r) => ({ ...r }));
  const execResult = executeMatrixCodeModePlan({
    plan,
    editRows: rows,
    deletedSkusSet: new Set(),
    activeSkuFilterSet: null
  });

  if (!execResult || !execResult.affectedSkus || execResult.affectedSkus.length === 0) {
    return null;
  }

  // Construir staged_result exacto comparando originalRowsSnapshot vs execResult.nextRows
  const stagedItems = [];
  const colsToInspect = execResult.modifiedColumns.length > 0 ? execResult.modifiedColumns : ['List Price'];

  for (let i = 0; i < execResult.nextRows.length; i++) {
    const beforeRow = originalRowsSnapshot[i];
    const afterRow = execResult.nextRows[i];
    const sku = String(afterRow['Model #'] || '').trim();
    if (!sku) continue;

    for (const colName of colsToInspect) {
      const oldVal = parseNumericPrice(beforeRow[colName]);
      const newVal = parseNumericPrice(afterRow[colName]);
      if (oldVal !== newVal) {
        const isOptionCol = !BASE_HEADERS.includes(colName) && !isBasePriceColumn(colName);
        const pctDelta =
          oldVal > 0 ? Math.round(((newVal - oldVal) / oldVal) * 10000) / 100 : null;
        stagedItems.push({
          sku,
          target_type: isOptionCol ? 'option' : 'price',
          option_code: isOptionCol ? colName.split('(')[0].trim() : null,
          option_name: isOptionCol ? colName : 'Base Price',
          matched_option_name: isOptionCol ? colName : 'List Price',
          old_price: oldVal,
          new_price: newVal,
          percent_delta: pctDelta,
          status: 'MATCHED'
        });
      }
    }
  }

  const nextCsvString = Papa.unparse(execResult.nextRows, { columns: headers, delimiter: ';' });
  const totalLatency = nowMs() - t0;

  const extraFooter =
    stagedItems.length > MAX_STAGED_BOARD_ITEMS
      ? `\n\nShowing the first **${MAX_STAGED_BOARD_ITEMS}** changes in the Staging Board below (**${stagedItems.length}** total cell updates saved to \`csv_edit_raw\`). Open \`/exportCETcsv\` to inspect all rows live, or run \`/executeProcess\` to audit and prepare \`/injectXML\`.`
      : `\n\nAll changes are now synchronized in \`csv_edit_raw\`. Open \`/exportCETcsv\` to inspect in the live matrix, or run \`/executeProcess\` followed by \`/injectXML\`.`;

  return {
    mode: 'MUTATION_STAGING',
    reply: `${execResult.replyMarkdown}${extraFooter}`,
    staged_result: {
      items: stagedItems.slice(0, MAX_STAGED_BOARD_ITEMS),
      total_changes: stagedItems.length
    },
    nextCsvString,
    affectedSkus: execResult.affectedSkus,
    mcpTraces: execResult.mcpTraces.map((tr) => ({
      ...tr,
      tool: tr.tool.replace('mcp::csv_edit_matrix.', 'code_mode::matrix_mutator.'),
      tokens_saved: true
    })),
    codeModeMeta: {
      engine: 'Code Mode',
      mode: 'MUTATION_STAGING',
      latencyMs: Math.max(1, Math.round(totalLatency)),
      matchedCount: execResult.affectedSkus.length,
      rulesCount: plan.steps.length,
      source: 'csv_edit_raw'
    }
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// MODO 3: SKU INSPECT & COMPARE (Renderiza nativamente en ProductInspectionCard)
// ─────────────────────────────────────────────────────────────────────────────
function tryExecuteSkuInspect(promptText, catalogIndex, catalogName) {
  const { optionHeaders, skuMap } = catalogIndex;
  const matchedSkus = extractExplicitSkusFromPrompt(promptText, skuMap);
  if (matchedSkus.length === 0 || matchedSkus.length > 8) return null;

  const t0 = nowMs();
  const inspectionReport = [];
  const markdownBlocks = [];

  for (const sku of matchedSkus) {
    const entry = skuMap.get(String(sku).toUpperCase());
    if (!entry) continue;
    const row = entry.row;
    const modelName = String(row['Model Name'] || '').trim() || 'Standard Product';
    const listPrice = parseNumericPrice(row['List Price']);
    const weight = String(row['Weight'] || '').trim();
    const tier = String(row['Classic/ Premium'] || '').trim();
    const activeOptions = getRowActiveOptions(row, optionHeaders);

    const features = activeOptions.map((opt) => ({
      feature_code: opt.code,
      feature_name: opt.description !== opt.code ? opt.description : 'Commercial Surcharge',
      options: [
        {
          code: opt.code,
          description: opt.description,
          current_price: opt.price.toFixed(2)
        }
      ]
    }));

    const descParts = [modelName];
    if (tier && tier !== 'Standard') descParts.push(`Tier: ${tier}`);
    if (weight) descParts.push(`Weight: ${weight}`);

    inspectionReport.push({
      code: sku,
      query_sku: sku,
      description: descParts.join(' · '),
      list_price: listPrice > 0 ? listPrice.toFixed(2) : '0.00',
      features_count: activeOptions.length,
      features
    });

    markdownBlocks.push(
      `#### Product: \`${sku}\`\n- **Description:** ${descParts.join(' · ')}\n- **Base List Price:** ${formatMoneyFixed(listPrice)} USD\n- **Total Linked Features:** ${activeOptions.length}`
    );
  }

  if (inspectionReport.length === 0) return null;

  const latency = nowMs() - t0;
  const reply = [
    `Active Catalog: **${catalogName}** | Exact Matches: **${inspectionReport.length} of ${inspectionReport.length}**`,
    '',
    ...markdownBlocks
  ].join('\n');

  return {
    mode: 'SKU_INSPECT',
    reply,
    inspection_report: inspectionReport,
    mcpTraces: [
      buildCodeModeTrace('code_mode::catalog_index.inspect_sku', inspectionReport.length, latency)
    ],
    codeModeMeta: {
      engine: 'Code Mode',
      mode: 'SKU_INSPECT',
      latencyMs: Math.max(1, Math.round(latency)),
      matchedCount: inspectionReport.length,
      source: catalogIndex.sourceLabel
    }
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// MODO 4: CATALOG SUMMARY & UP-CHARGE OPTIONS (Renderiza en CatalogSummaryCard)
// ─────────────────────────────────────────────────────────────────────────────
function tryExecuteCatalogSummary(promptText, catalogIndex, catalogName) {
  const qLower = promptText.toLowerCase();
  const isSummaryIntent =
    /\b(resumen\s+del\s+cat[aá]logo|catalog\s+summary|listas?\s+de\s+precios?|price\s+lists?|qu[eé]\s+(?:opciones|recargos|caracter[ií]sticas|features|surcharges)|opciones\s+con\s+recargo|recargos?\s+comerciales?|columnas?\s+editables?|up-?charge\s+features?|commercial\s+surcharges?|editable\s+options?)\b/i.test(
      qLower
    );

  if (!isSummaryIntent) return null;
  if (catalogIndex.optionHeaders.length === 0) return null;

  const t0 = nowMs();
  const { rows, optionHeaders, basePriceHeaders } = catalogIndex;

  const pricelists = basePriceHeaders.map((h, i) => {
    const m = h.match(/\(([^)]+)\)/);
    return { code: m ? m[1] : `P${i + 1}`, currency: 'USD' };
  });

  const features = [];
  for (const col of optionHeaders) {
    const vals = [];
    for (let i = 0; i < rows.length; i++) {
      const v = parseNumericPrice(rows[i][col]);
      if (v > 0) vals.push(v);
    }
    if (vals.length === 0) continue;

    vals.sort((a, b) => a - b);
    const minV = vals[0];
    const maxV = vals[vals.length - 1];
    const parenIdx = col.indexOf('(');
    const code = parenIdx > 0 ? col.slice(0, parenIdx).trim() : col.trim();
    const desc =
      parenIdx > 0 ? col.slice(parenIdx + 1).replace(/\)\s*$/, '').trim() : col.trim();
    const priceLabel =
      minV === maxV ? `${minV.toFixed(2)}` : `${minV.toFixed(0)}–$${maxV.toFixed(0)}`;

    features.push({
      feature_code: code,
      feature_description: `${desc} (${vals.length} SKUs)`,
      options: [
        {
          code,
          description: `${desc} · Active on ${vals.length} models`,
          price: priceLabel,
          has_upcharge: true
        }
      ]
    });
  }

  if (features.length === 0) return null;

  const sampleOpt = features[0].feature_code;
  const sampleFam = catalogIndex.knownFamilies[0] || 'ALS';
  const latency = nowMs() - t0;

  const catalogData = {
    company: catalogName,
    catalog: catalogName,
    pricelists,
    features
  };

  const reply = [
    `Catalog Summary & Price Lists for catalog \`${catalogName}\``,
    '',
    `Note: Detected **${rows.length} SKUs** and **${features.length} commercial surcharge columns** (> $0 USD) active in memory. Base $0 finishes are automatically protected.`,
    '',
    `Example ready to copy:\nIf you wish to apply a multi-rule update directly from this chat:\nHello, please increase List Price by 5% for family ${sampleFam}, except models above $1,200 (increase those by 3%), and add $5 to option ${sampleOpt}`,
    '',
    `Tip: You can also open /exportCETcsv to edit cell-by-cell or run /executeProcess after applying changes.`
  ].join('\n');

  return {
    mode: 'CATALOG_SUMMARY',
    reply,
    catalog_data: catalogData,
    mcpTraces: [
      buildCodeModeTrace('code_mode::catalog_schema.summarize_options', features.length, latency)
    ],
    codeModeMeta: {
      engine: 'Code Mode',
      mode: 'CATALOG_SUMMARY',
      latencyMs: Math.max(1, Math.round(latency)),
      matchedCount: features.length,
      source: catalogIndex.sourceLabel
    }
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// MODO 5: ANALYTICS, RANKINGS, COUNTS & COMPOSITE FILTERS (CatalogAnalyticsCard)
// ─────────────────────────────────────────────────────────────────────────────
function tryExecuteCatalogAnalytics(promptText, catalogIndex, catalogName, lastAnalyticsOffset = 0) {
  const { headers, optionHeaders, rows, knownFamilies, sourceLabel } = catalogIndex;
  const qLower = promptText.toLowerCase();

  // Detectar intención analítica / exploración / conteo / ranking / breakdown / calidad de datos
  const wantsMostExpensive =
    /\b(m[aá]s\s+car[oa]s?|mayor\s+precio|precios?\s+m[aá]s\s+alt[oa]s?|most\s+expensive|highest\s+pric(?:e|ed)|priciest)\b/i.test(
      qLower
    );
  const wantsCheapest =
    /\b(m[aá]s\s+barat[oa]s?|m[aá]s\s+econ[oó]mic[oa]s?|menor\s+precio|precios?\s+m[aá]s\s+baj[oa]s?|cheapest|most\s+affordable|lowest\s+pric(?:e|ed))\b/i.test(
      qLower
    );
  const wantsNextPage = /\b(siguientes?|next)\s+(\d{1,2})\b/i.test(qLower);
  const wantsFirstN = /\b(primer[oa]s?|first|top)\s+(\d{1,2})\b/i.test(qLower);
  const wantsLastN = /\b([uú]ltim[oa]s?|last)\s+(\d{1,2})\b/i.test(qLower);
  const wantsNoPrice =
    /\b(sin\s+precio|precio\s+(?:en\s+)?0|precio\s+cero|without\s+price|no\s+price|missing\s+price|zero\s+price)\b/i.test(
      qLower
    );
  const wantsNoWeight =
    /\b(sin\s+peso|peso\s+(?:en\s+)?0|without\s+weight|no\s+weight|missing\s+weight)\b/i.test(qLower);
  const wantsConfigurable =
    /\b(configurables?|con\s+opciones|con\s+recargos?|with\s+options?|with\s+surcharges?)\b/i.test(qLower);
  const wantsFamilyBreakdown =
    /\b(por\s+familia|desglose\s+de\s+familias|resumen\s+de\s+familias|qu[eé]\s+familias|cu[aá]les\s+familias|by\s+famil(?:y|ies)|family\s+breakdown|list\s+families)\b/i.test(
      qLower
    );
  const wantsTypologyBreakdown =
    /\b(por\s+tipolog[ií]a|por\s+tipo\s+de\s+mueble|por\s+categor[ií]a|desglose\s+por\s+tipolog[ií]a|by\s+typolog(?:y|ies)|typology\s+breakdown|category\s+breakdown)\b/i.test(
      qLower
    );
  const wantsCountOrStats =
    /\b(cu[aá]nt[oa]s?|how\s+many|total\s+de\s+(?:productos?|modelos?|skus?)|precio\s+promedio|average\s+price|rango\s+de\s+precios?|price\s+range|estad[ií]sticas|statistics|stats)\b/i.test(
      qLower
    );
  const wantsListOrFilter =
    /\b(muestra|mu[eé]strame|mostrar|filtra(?:r)?|lista(?:r)?|dame|p[aá]same|busca(?:r)?|encuentra|show|list|filter|find|get)\b/i.test(
      qLower
    );

  const criteria = parseFilterCriteriaFromClause(promptText, headers, knownFamilies);
  const hasCriteria = hasAnyFilterCriteria(criteria);

  const isMatchedIntent =
    wantsMostExpensive ||
    wantsCheapest ||
    wantsNextPage ||
    wantsFirstN ||
    wantsLastN ||
    wantsNoPrice ||
    wantsNoWeight ||
    wantsConfigurable ||
    wantsFamilyBreakdown ||
    wantsTypologyBreakdown ||
    wantsCountOrStats ||
    (wantsListOrFilter && hasCriteria);

  if (!isMatchedIntent) return null;

  const t0 = nowMs();

  // Sub-caso 5A: Desglose por Familias o Tipologías (Markdown ejecutivo ultra-preciso)
  if (wantsFamilyBreakdown || wantsTypologyBreakdown) {
    const groups = new Map();
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const sku = String(r['Model #'] || '').trim();
      const modelName = String(r['Model Name'] || '').trim();
      const price = parseNumericPrice(r['List Price']);
      const groupKey = wantsFamilyBreakdown
        ? extractRowFamily(sku)
        : inferRowTypology(modelName, sku);

      if (!groups.has(groupKey)) {
        groups.set(groupKey, { key: groupKey, count: 0, pricedCount: 0, sum: 0, min: Infinity, max: -Infinity });
      }
      const g = groups.get(groupKey);
      g.count += 1;
      if (price > 0) {
        g.pricedCount += 1;
        g.sum += price;
        if (price < g.min) g.min = price;
        if (price > g.max) g.max = price;
      }
    }

    const sortedGroups = Array.from(groups.values()).sort((a, b) => b.count - a.count);
    const displayGroups = sortedGroups.slice(0, 25);
    const label = wantsFamilyBreakdown ? 'SKU Family' : 'Product Typology';
    const latency = nowMs() - t0;

    const replyLines = [
      `**Catalog Breakdown by ${label}** (\`${catalogName}\` · **${rows.length}** total SKUs across **${sortedGroups.length}** ${wantsFamilyBreakdown ? 'families' : 'typologies'})`,
      '',
      `| ${label} | SKUs | Min Price | Avg Price | Max Price |`,
      '|---|---:|---:|---:|---:|',
      ...displayGroups.map((g) => {
        const avg = g.pricedCount > 0 ? formatMoney(g.sum / g.pricedCount) : '—';
        const minStr = g.pricedCount > 0 ? formatMoney(g.min) : '—';
        const maxStr = g.pricedCount > 0 ? formatMoney(g.max) : '—';
        return `| \`${g.key}\` | **${g.count}** | ${minStr} | ${avg} | ${maxStr} |`;
      })
    ];

    if (sortedGroups.length > displayGroups.length) {
      replyLines.push('', `Showing top **${displayGroups.length}** of **${sortedGroups.length}** groups.`);
    }

    return {
      mode: 'CATALOG_ANALYTICS',
      reply: replyLines.join('\n'),
      mcpTraces: [
        buildCodeModeTrace(
          wantsFamilyBreakdown
            ? 'code_mode::catalog_analytics.group_by_family'
            : 'code_mode::catalog_analytics.group_by_typology',
          sortedGroups.length,
          latency
        )
      ],
      codeModeMeta: {
        engine: 'Code Mode',
        mode: 'CATALOG_ANALYTICS',
        latencyMs: Math.max(1, Math.round(latency)),
        matchedCount: rows.length,
        source: sourceLabel
      }
    };
  }

  // Sub-caso 5B: Filtrado, ranking y estadísticas -> CatalogAnalyticsCard nativo
  const extraTags = [];
  let filteredRows = rows.filter((r) => {
    if (hasCriteria && !rowMatchesCriteria(r, criteria, null)) return false;
    if (wantsNoPrice && parseNumericPrice(r['List Price']) > 0) return false;
    if (wantsNoWeight && parseNumericPrice(r['Weight']) > 0) return false;
    if (wantsConfigurable) {
      const hasOpt = optionHeaders.some((col) => parseNumericPrice(r[col]) > 0);
      if (!hasOpt) return false;
    }
    return true;
  });

  if (wantsNoPrice) extraTags.push('Missing List Price');
  if (wantsNoWeight) extraTags.push('Missing Weight');
  if (wantsConfigurable) extraTags.push('Configurable (With Surcharges)');

  // Estadísticas exactas sobre el conjunto filtrado
  let pricedCount = 0;
  let sumPrice = 0;
  let minVal = Infinity;
  let maxVal = -Infinity;

  for (let i = 0; i < filteredRows.length; i++) {
    const p = parseNumericPrice(filteredRows[i]['List Price']);
    if (p > 0) {
      pricedCount += 1;
      sumPrice += p;
      if (p < minVal) minVal = p;
      if (p > maxVal) maxVal = p;
    }
  }

  // Ordenamiento
  let sortLabel = '';
  let sortedRows = [...filteredRows];
  if (wantsMostExpensive) {
    sortedRows.sort((a, b) => parseNumericPrice(b['List Price']) - parseNumericPrice(a['List Price']));
    sortLabel = 'Most Expensive';
  } else if (wantsCheapest) {
    sortedRows = sortedRows
      .filter((r) => wantsNoPrice || parseNumericPrice(r['List Price']) > 0)
      .sort((a, b) => parseNumericPrice(a['List Price']) - parseNumericPrice(b['List Price']));
    sortLabel = 'Most Affordable';
  }

  // Límite y paginación
  let limit = 15;
  let offset = 0;
  const numMatch = qLower.match(/\b(?:top|primer[oa]s?|first|siguientes?|next|[uú]ltim[oa]s?|last|mostrar|show|dame)\s+(?:the\s+)?(\d{1,2})\b/i);
  if (numMatch) {
    limit = Math.min(50, Math.max(1, parseInt(numMatch[1], 10)));
  } else if (wantsMostExpensive || wantsCheapest) {
    const anyCount = qLower.match(/\b(\d{1,2})\s+(?:m[aá]s\s+car|m[aá]s\s+barat|most\s+expensive|most\s+affordable|cheapest|productos?|models?|skus?)/i);
    limit = anyCount ? Math.min(50, Math.max(1, parseInt(anyCount[1], 10))) : 10;
  }

  if (wantsNextPage) {
    offset = Math.min(Math.max(0, lastAnalyticsOffset), Math.max(0, sortedRows.length - 1));
    if (offset === 0 && sortedRows.length > limit) offset = limit;
  } else if (wantsLastN) {
    offset = Math.max(0, sortedRows.length - limit);
  }

  const pageRows = sortedRows.slice(offset, offset + limit);
  const nextOffset = offset + pageRows.length;

  const productsForCard = pageRows.map((r, idx) => {
    const sku = String(r['Model #'] || '').trim();
    const desc = String(r['Model Name'] || '').trim() || 'Standard Product';
    const lp = parseNumericPrice(r['List Price']);
    const activeOpts = getRowActiveOptions(r, optionHeaders);
    const featSummary =
      activeOpts.length > 0
        ? `${activeOpts.length} opts (${activeOpts
            .slice(0, 3)
            .map((o) => o.code)
            .join(', ')}${activeOpts.length > 3 ? '...' : ''})`
        : 'Standard Base';
    return {
      index: String(offset + idx + 1),
      sku,
      description: desc,
      price: lp > 0 ? `${formatMoneyFixed(lp)} USD` : '$0.00 USD',
      features: featSummary
    };
  });

  const minPriceStr = pricedCount > 0 ? `${formatMoney(minVal)} USD` : 'N/A';
  const maxPriceStr = pricedCount > 0 ? `${formatMoney(maxVal)} USD` : 'N/A';
  const avgPriceStr = pricedCount > 0 ? `${formatMoney(sumPrice / pricedCount)} USD` : 'N/A';
  const priceRangeStr = pricedCount > 0 ? `${minPriceStr} — ${maxPriceStr}` : 'N/A';

  const filterBadge =
    buildFilterBadgeLabel(criteria, sortLabel ? [sortLabel, ...extraTags] : extraTags) ||
    `Position ${offset + 1}–${nextOffset} of ${filteredRows.length}`;

  let title = 'Catalog Product Exploration';
  if (wantsMostExpensive) title = `Top ${pageRows.length} Most Expensive Products`;
  else if (wantsCheapest) title = `Top ${pageRows.length} Most Affordable Products`;
  else if (wantsNoPrice) title = 'Products Without List Price';
  else if (wantsNoWeight) title = 'Products Without Weight';
  else if (wantsConfigurable) title = 'Configurable Products (With Surcharges)';
  else if (hasCriteria) title = `Filtered Catalog Results (${filteredRows.length} SKUs)`;
  else if (wantsCountOrStats) title = 'Catalog Price & SKU Statistics';

  const suggestions = [];
  if (nextOffset < sortedRows.length) {
    suggestions.push({
      label: `View next ${Math.min(limit, sortedRows.length - nextOffset)}`,
      command: `show the next ${Math.min(limit, sortedRows.length - nextOffset)} products in the catalog`
    });
  }
  if (!wantsMostExpensive) {
    suggestions.push({
      label: 'Most expensive',
      command: 'show the 5 most expensive products in the catalog'
    });
  }
  if (!wantsCheapest) {
    suggestions.push({
      label: 'Most affordable',
      command: 'show the 5 most affordable products in the catalog'
    });
  }
  if (productsForCard.length > 0) {
    suggestions.push({
      label: `Options for ${productsForCard[0].sku}`,
      command: `inspect options for model ${productsForCard[0].sku}`
    });
  }

  const analyticsData = {
    title,
    company: catalogName,
    totalSkus: `${filteredRows.length} of ${rows.length} SKUs`,
    priceRange: priceRangeStr,
    minPrice: minPriceStr,
    maxPrice: maxPriceStr,
    avgPrice: avgPriceStr,
    filterBadge,
    products: productsForCard,
    tipText:
      filteredRows.length === 0
        ? 'No models matched all combined criteria. Try widening the price threshold or removing one filter.'
        : 'Click any SKU eye icon to inspect all its commercial options in 0 tokens, or ask for a multi-rule price update directly here.',
    suggestions
  };

  const latency = nowMs() - t0;
  const replyFallback = `**${title}** (${catalogName}) — **${filteredRows.length}** matched SKUs out of **${rows.length}**. Price range: ${priceRangeStr} (Avg: ${avgPriceStr}).`;

  return {
    mode: 'CATALOG_ANALYTICS',
    reply: replyFallback,
    analytics_data: analyticsData,
    nextAnalyticsOffset: nextOffset,
    mcpTraces: [
      buildCodeModeTrace('code_mode::catalog_analytics.run_query', filteredRows.length, latency)
    ],
    codeModeMeta: {
      engine: 'Code Mode',
      mode: 'CATALOG_ANALYTICS',
      latencyMs: Math.max(1, Math.round(latency)),
      matchedCount: filteredRows.length,
      source: sourceLabel
    }
  };
}

/**
 * Punto de entrada principal del Interceptor Code Mode para el Chat Principal (AI_contact.jsx).
 * Retorna un resultado ejecutable completo si el prompt coincide con alta confianza determinista,
 * o `null` para delegar transparentemente al backend MCP/LLM (/agent/chat).
 */
export function runMainChatCodeMode({
  promptText,
  catalogName = 'Active Catalog',
  csvEditRaw = null,
  csvNewRaw = null,
  csvRaw = null,
  xmlRaw = null,
  comparisonReport = null,
  lastAnalyticsOffset = 0
} = {}) {
  if (shouldDeferToAgentLLM(promptText)) return null;

  const cleanPrompt = String(promptText || '').trim();

  // 1. Consultas sobre la auditoría comparativa en memoria (funciona incluso sin re-parsear CSV)
  const auditResult = tryExecuteAuditQuery(cleanPrompt, comparisonReport);
  if (auditResult) return auditResult;

  // 2. Resolver la matriz activa del catálogo en RAM (con caché)
  const catalogIndex = resolveCatalogMatrixForCodeMode({
    csvEditRaw,
    csvNewRaw,
    csvRaw,
    xmlRaw
  });
  if (!catalogIndex || catalogIndex.rows.length === 0) return null;

  const resolvedName = String(catalogName || 'Active Catalog').replace(/\.xml$/i, '').trim() || 'Active Catalog';

  // 3. Prioridad a mutaciones de precio (simples, SKU explícito o multi-regla con excepciones)
  const mutationResult = tryExecuteMutationMode(cleanPrompt, catalogIndex);
  if (mutationResult) return mutationResult;

  // 4. Inspección exacta de SKU(s) -> ProductInspectionCard nativo
  const inspectResult = tryExecuteSkuInspect(cleanPrompt, catalogIndex, resolvedName);
  if (inspectResult) return inspectResult;

  // 5. Resumen de catálogo, listas de precios y opciones con recargo -> CatalogSummaryCard nativo
  const summaryResult = tryExecuteCatalogSummary(cleanPrompt, catalogIndex, resolvedName);
  if (summaryResult) return summaryResult;

  // 6. Analítica, filtros combinados, conteos, rankings y breakdowns -> CatalogAnalyticsCard nativo
  const analyticsResult = tryExecuteCatalogAnalytics(
    cleanPrompt,
    catalogIndex,
    resolvedName,
    lastAnalyticsOffset
  );
  if (analyticsResult) return analyticsResult;

  // 7. Sin coincidencia determinista de alta confianza -> fallback limpio al backend /agent/chat
  return null;
}

/**
 * Motor Code Mode estrictamente SOLO-LECTURA para el Certified XML & Matrix Viewer (XML_Actualizer_Viewer.jsx).
 * Reemplaza los filtros básicos por un motor compuesto (familia, tipología, Classic/Premium, opciones,
 * umbrales de precio, rankings top N, sin precio/peso y búsqueda exacta de SKU) en < 3ms y 0 tokens.
 */
export function runCertifiedViewerCodeModeQuery({
  promptText,
  rows = [],
  headers = []
} = {}) {
  const userTxt = String(promptText || '').trim();
  if (!userTxt || !Array.isArray(rows)) return null;

  const t0 = nowMs();
  const qLower = userTxt.toLowerCase();

  // 1. Bloqueo estricto de mutaciones (modo solo lectura certificado)
  const isMutationAttempt =
    /\b(c[aá]mbia(?:r|le|les)?|s[uú]be(?:le|les)?|subir|b[aá]ja(?:r|le|les)?|actualiza(?:r)?|edita(?:r)?|borra(?:r)?|elimina(?:r)?|f[ií]ja(?:r|le|les)?|p[oó]n(?:le|les)?|incrementa(?:r)?|aumenta(?:r)?|descuenta|red[uú]ce(?:le|les)?|change\s+price|update\s+price|increase|decrease|delete|edit\s+price|set\s+to)\b/i.test(
      qLower
    ) || /([+-]\s*\d+(?:[.,]\d+)?\s*%)|([+-]\s*\$\s*\d+)/.test(qLower);

  if (isMutationAttempt) {
    return {
      action: 'blocked_mutation',
      reply:
        'This viewer operates exclusively in **read-only and certification mode** for `xml_actualizer_raw`. To apply price modifications or Code Mode batch rules, use **Export Data Client (Live Matrix Editor)** or the **Main Chat**.',
      matchedSkus: null,
      filterLabel: null,
      targetCol: null,
      mcpTraces: []
    };
  }

  // 2. Reset de filtros
  if (
    /\b(quitar\s+filtro|limpiar\s+filtro|mostrar\s+todos?|ver\s+todos?|reset|clear\s+filter|show\s+all)\b/i.test(
      qLower
    ) ||
    /^(todos|all|limpiar|clear|reset)$/i.test(qLower)
  ) {
    const latency = nowMs() - t0;
    return {
      action: 'reset',
      reply: `Filters reset. Showing all **${rows.length} certified products** from \`xml_actualizer_raw\`.`,
      matchedSkus: null,
      filterLabel: null,
      targetCol: null,
      mcpTraces: [buildCodeModeTrace('code_mode::certified_viewer.reset_filters', rows.length, latency)]
    };
  }

  const catalogIndex = buildCatalogIndex(headers, rows, 'xml_actualizer_raw');
  const { optionHeaders, skuMap, knownFamilies } = catalogIndex;

  // 3. Lookup exacto por SKU(s)
  const explicitSkus = extractExplicitSkusFromPrompt(userTxt, skuMap);
  if (explicitSkus.length > 0) {
    const latency = nowMs() - t0;
    const summaryLines = explicitSkus.slice(0, 5).map((sku) => {
      const r = skuMap.get(String(sku).toUpperCase())?.row;
      const lp = formatMoney(parseNumericPrice(r?.['List Price']));
      const opts = getRowActiveOptions(r || {}, optionHeaders);
      return `- \`${sku}\` — **${lp}** (${opts.length} active surcharge ${opts.length === 1 ? 'option' : 'options'})`;
    });

    return {
      action: 'filter',
      reply: `Isolated **${explicitSkus.length} exact ${explicitSkus.length === 1 ? 'SKU' : 'SKUs'}** in the certified matrix:\n${summaryLines.join('\n')}`,
      matchedSkus: explicitSkus,
      filterLabel: explicitSkus.length === 1 ? `SKU: ${explicitSkus[0]}` : `${explicitSkus.length} SKUs`,
      targetCol: null,
      mcpTraces: [buildCodeModeTrace('code_mode::certified_viewer.lookup_sku', explicitSkus.length, latency)]
    };
  }

  // 4. Filtros combinados + rankings + calidad de datos
  const criteria = parseFilterCriteriaFromClause(userTxt, headers, knownFamilies);
  const hasCriteria = hasAnyFilterCriteria(criteria);
  const wantsMostExpensive = /\b(m[aá]s\s+car[oa]s?|most\s+expensive|highest\s+price)\b/i.test(qLower);
  const wantsCheapest = /\b(m[aá]s\s+barat[oa]s?|cheapest|most\s+affordable|lowest\s+price)\b/i.test(qLower);
  const wantsNoPrice = /\b(sin\s+precio|without\s+price|no\s+price|precio\s+0)\b/i.test(qLower);
  const wantsNoWeight = /\b(sin\s+peso|without\s+weight|no\s+weight)\b/i.test(qLower);
  const wantsConfigurable = /\b(configurables?|con\s+opciones|con\s+recargos?|with\s+options?)\b/i.test(qLower);

  if (hasCriteria || wantsMostExpensive || wantsCheapest || wantsNoPrice || wantsNoWeight || wantsConfigurable) {
    let matchedRows = rows.filter((r) => {
      if (hasCriteria && !rowMatchesCriteria(r, criteria, null)) return false;
      if (wantsNoPrice && parseNumericPrice(r['List Price']) > 0) return false;
      if (wantsNoWeight && parseNumericPrice(r['Weight']) > 0) return false;
      if (wantsConfigurable && !optionHeaders.some((c) => parseNumericPrice(r[c]) > 0)) return false;
      return true;
    });

    const extraTags = [];
    if (wantsNoPrice) extraTags.push('No Price');
    if (wantsNoWeight) extraTags.push('No Weight');
    if (wantsConfigurable) extraTags.push('Configurable');

    if (wantsMostExpensive || wantsCheapest) {
      const limitMatch = qLower.match(/\b(?:top|primer[oa]s?|first)?\s*(\d{1,2})\b/);
      const limit = limitMatch ? Math.min(50, Math.max(1, parseInt(limitMatch[1], 10))) : 10;
      matchedRows = [...matchedRows]
        .filter((r) => wantsNoPrice || parseNumericPrice(r['List Price']) > 0)
        .sort((a, b) =>
          wantsMostExpensive
            ? parseNumericPrice(b['List Price']) - parseNumericPrice(a['List Price'])
            : parseNumericPrice(a['List Price']) - parseNumericPrice(b['List Price'])
        )
        .slice(0, limit);
      extraTags.unshift(wantsMostExpensive ? `Top ${matchedRows.length} Expensive` : `Top ${matchedRows.length} Cheapest`);
    }

    const matchedSkus = matchedRows.map((r) => String(r['Model #'] || '').trim()).filter(Boolean);
    const targetCol =
      criteria.requiredOptionCols && criteria.requiredOptionCols.length === 1
        ? criteria.requiredOptionCols[0]
        : null;
    const filterLabel =
      buildFilterBadgeLabel(criteria, extraTags) || `Code Mode (${matchedSkus.length} SKUs)`;
    const latency = nowMs() - t0;

    return {
      action: 'filter',
      reply:
        matchedSkus.length > 0
          ? `Isolated **${matchedSkus.length} certified products** matching **${filterLabel}** (${Math.max(1, Math.round(latency))}ms in-memory).`
          : `No certified products matched **${filterLabel}**. Try widening the criteria or type \`reset\` to view all **${rows.length}** SKUs.`,
      matchedSkus,
      filterLabel,
      targetCol,
      mcpTraces: [buildCodeModeTrace('code_mode::certified_viewer.filter_matrix', matchedSkus.length, latency)]
    };
  }

  // 5. Búsqueda de texto determinista sobre SKU / Descripción
  const needle = qLower.replace(/^(?:busca|buscar|search|find|filtra|filter)\s+/i, '').trim();
  const textMatches = rows
    .filter(
      (r) =>
        String(r['Model #'] || '').toLowerCase().includes(needle) ||
        String(r['Model Name'] || '').toLowerCase().includes(needle)
    )
    .map((r) => String(r['Model #'] || '').trim())
    .filter(Boolean);

  const latency = nowMs() - t0;
  return {
    action: textMatches.length > 0 ? 'filter' : 'search_term',
    searchTerm: needle,
    reply:
      textMatches.length > 0
        ? `Found **${textMatches.length} certified products** matching \`"${needle}"\` in the matrix.`
        : `Applying live search filter for \`"${needle}"\`. No direct SKU or name matches found in the certified catalog.`,
    matchedSkus: textMatches.length > 0 ? textMatches : null,
    filterLabel: textMatches.length > 0 ? `Search: "${needle}" (${textMatches.length})` : null,
    targetCol: null,
    mcpTraces: [buildCodeModeTrace('code_mode::certified_viewer.text_search', textMatches.length, latency)]
  };
}
