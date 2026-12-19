"use client";

import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { marked } from "marked";
import * as XLSX from "xlsx";
import Papa from "papaparse";
import { applyExcelVisualStyling } from '@/app/xml-pipeline/Actualizer_Excel_General/components/XML_Results_General.jsx';
import {
  supabase,
  resolveStorageContent,
  uploadToCatalogsStorage,
  upsertGeneralProcessRecord,
  saveProcessHistoryCheckpoint,
  ensureGeneralProcessBaseRecord,
  getActiveTenantKey,
  getActiveTenantKeySync,
  getActiveProcessHistoryIdSync,
  restoreProcessHistoryToWorkspace,
  getAuthHeaders
} from '@/app/lib/supabaseClient';
import {
  Plus, Mic, MicOff, ChevronDown, Database, Sparkles,
  Check, Settings, HelpCircle, Zap, SendHorizonal,
  Brain, Shield, Activity, Cpu, BarChart2, Trash2, RefreshCw, Search, BrainCircuit, CheckCircle2,
  Download, User, X, ChevronRight, UploadCloud, Table, CheckCheck, FileCode2, Paperclip, AlertCircle,
  Layers, Box, Tag, Palette
} from 'lucide-react';
import CatalogProcessConsole from '@/app/cet-ai-engine/components/CatalogProcessConsole.jsx';
import AiCatalogIngestionReport from '@/app/cet-ai-engine/components/AiCatalogIngestionReport.jsx';
import AlysaWordmark from './AlysaWordmark.jsx';
import ProductInspectionCard from './ProductInspectionCard.jsx';
import CatalogSummaryCard from './CatalogSummaryCard.jsx';
import CatalogAnalyticsCard from './CatalogAnalyticsCard.jsx';
import AiComparisonReportCard from './AiComparisonReportCard.jsx';
import AiAnomalyReportCard from './AiAnomalyReportCard.jsx';
import UserStructuredMessage, { parseUserMessage } from './UserStructuredMessage.jsx';
import { recordClientAction } from '@/app/lib/trackingClient';
import { saveGeneralProcessChat, loadGeneralProcessChat } from '@/app/lib/chatStorageClient';
import { linkChatSessionToProcess, getActiveChatSessionIdSync } from '@/app/lib/chatSessionsClient';
import { parseXmlToCatalogMatrix, extractCatalogMatrixColumnsShared, isBasePriceColumn } from '@/app/lib/xmlMatrixParser';
import CertifiedXmlMatrixPreview from '@/app/xml-pipeline/Actualizer_Excel_General/components/CertifiedXmlMatrixPreview.jsx';
import {
  applySharedFeatureIsolationOnDom,
  syncProductLifecycleOnDom,
  validateCetXmlIntegrity,
  normalizeExternalManufacturerCsv,
  resolveProductFeatureGraph,
  parseOptionColumnSpec,
  optionMatchesSpec,
  getDirectFeatureOptions,
  getDirectXmlDescription,
  applyCoherentOptionPriceUpdates
} from '@/app/lib/cetXmlCertifier';
// Función utilitaria para eliminar emojis de respuestas y textos (prohibición estricta de emojis en interfaz y chat)
export const stripEmojis = (str) => {
  if (!str || typeof str !== 'string') return str || '';
  return str
    .replace(/[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F700}-\u{1F77F}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{2300}-\u{23FF}\u{2B50}\u{200D}\u{FE0F}]/gu, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
};


const CONTEXTS = ['Servex US', 'Servex LATAM', 'General HQ'];

const SLASH_COMMANDS = [
  { id: 'exportCETcsv', icon: Table, label: '/exportCETcsv', desc: 'Matrix Preview, Edit & Update and Complementary Excel Export', phase: 2, category: 'Catalog Matrix & Excel Preview' },
  { id: 'import', icon: Database, label: '/importBase', desc: 'Complementary flow: Upload edited price Excel/CSV matrix', phase: 1, category: 'Data Ingestion' },
  { id: 'deleteData', icon: Trash2, label: '/deleteData', desc: 'Delete Tenant Data', phase: 2, category: 'Data Ingestion' },
  { id: 'execute', icon: Cpu, label: '/executeProcess', desc: 'Compare matrices and audit catalog discrepancies', phase: 3, category: 'XML Audit & Injection Engine' },
  { id: 'injectXML', icon: FileCode2, label: '/injectXML', desc: 'Inject audited modifications into master XML tree', phase: 3, category: 'XML Audit & Injection Engine' }
];

// Helper determinista compartido con caché LRU para resolver las columnas de la matriz generadas a partir del XML
const extractCatalogMatrixColumns = (xmlText) => {
  return extractCatalogMatrixColumnsShared(xmlText);
};

/**
 * Inyecta fielmente las modificaciones detectadas en una copia limpia del XML maestro (xml_raw).
 * Soporta actualización de 'List Price' en <Product><Price><Value> y opciones comerciales
 * (como '-FG (Felt Glide)', '-SG (Steel Glide)', etc.) en <Option><OptionPrice><Value>.
 * Preserva al 100% la estructura del árbol XML, namespaces, declaraciones y nodos existentes.
 */
export const injectChangesIntoXml = (xmlString, detectedChanges = [], lifecycleOptions = {}) => {
  if (!xmlString || typeof xmlString !== 'string' || !xmlString.includes('<')) {
    return xmlString;
  }
  const hasCellChanges = Array.isArray(detectedChanges) && detectedChanges.length > 0;
  const addedModels = Array.isArray(lifecycleOptions?.addedModels) ? lifecycleOptions.addedModels : [];
  const deletedModels = Array.isArray(lifecycleOptions?.deletedModels) ? lifecycleOptions.deletedModels : [];

  if (!hasCellChanges && addedModels.length === 0 && deletedModels.length === 0) {
    return xmlString;
  }

  try {
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(xmlString, "text/xml");
    const parseError = xmlDoc.getElementsByTagName("parsererror");
    if (parseError.length > 0) {
      console.warn("[-] Parser error en injectChangesIntoXml:", parseError[0].textContent);
      return xmlString;
    }

    const getDirectCode = (node) => {
      const children = node?.children || node?.childNodes || [];
      for (let i = 0; i < children.length; i++) {
        const ch = children[i];
        if ((ch.localName || ch.nodeName) === "Code") {
          return ch.textContent?.trim() || "";
        }
      }
      return (node?.getElementsByTagName?.("Code")?.[0]?.textContent || node?.getAttribute?.("Code") || node?.getAttribute?.("code") || "").trim();
    };

    // Mapa de Features globales por Code para resolución recursiva multi-nivel
    const globalFeatures = Array.from(xmlDoc.getElementsByTagName("Feature"));
    const featureListMap = new Map();
    for (const f of globalFeatures) {
      const fCode = getDirectCode(f);
      if (fCode) {
        const key = fCode.toLowerCase();
        if (!featureListMap.has(key)) featureListMap.set(key, []);
        featureListMap.get(key).push(f);
      }
    }

    // Resolución recursiva N-niveles: Product -> FeatureRef -> Feature -> Option -> Features -> FeatureRef -> Feature ...
    const productReachableFeaturesCache = new Map();
    const getProductReachableFeatures = (pNode) => {
      if (!pNode) return [];
      const pCode = getDirectCode(pNode).toLowerCase();
      if (pCode && productReachableFeaturesCache.has(pCode)) {
        return productReachableFeaturesCache.get(pCode);
      }

      const reachableFeatures = [];
      const visitedCodes = new Set();
      const visitedNodes = new Set();

      const traverseFeatureNode = (fNode) => {
        if (!fNode || visitedNodes.has(fNode)) return;
        visitedNodes.add(fNode);
        reachableFeatures.push(fNode);

        // Recorrer cualquier <FeatureRef> anidado dentro de este Feature o dentro de sus <Option><Features><FeatureRef>
        const subRefs = Array.from(fNode.getElementsByTagName("FeatureRef"));
        for (const sub of subRefs) {
          const subCode = sub.textContent?.trim().toLowerCase();
          if (subCode) traverseFeatureCode(subCode);
        }

        // Recorrer también cualquier <Feature> anidado inline dentro de este Feature u Option
        const inlineSubFeatures = Array.from(fNode.getElementsByTagName("Feature"));
        for (const inf of inlineSubFeatures) {
          traverseFeatureNode(inf);
        }
      };

      const traverseFeatureCode = (fCodeLower) => {
        if (!fCodeLower || visitedCodes.has(fCodeLower)) return;
        visitedCodes.add(fCodeLower);
        const fNodes = featureListMap.get(fCodeLower) || [];
        for (const fn of fNodes) {
          traverseFeatureNode(fn);
        }
      };

      const directRefs = Array.from(pNode.getElementsByTagName("FeatureRef"));
      for (const ref of directRefs) {
        const fCodeLower = ref.textContent?.trim().toLowerCase();
        if (fCodeLower) traverseFeatureCode(fCodeLower);
      }

      const directInlineFeatures = Array.from(pNode.getElementsByTagName("Feature"));
      for (const inf of directInlineFeatures) {
        traverseFeatureNode(inf);
      }

      if (pCode) {
        productReachableFeaturesCache.set(pCode, reachableFeatures);
      }
      return reachableFeatures;
    };

    // Mapa de Products por Code
    const allProducts = Array.from(xmlDoc.getElementsByTagName("Product"));
    const productMap = new Map();
    for (const p of allProducts) {
      const pCode = getDirectCode(p);
      if (pCode) {
        productMap.set(pCode.toLowerCase(), p);
      }
    }

    // Todos los Options para fallback pre-indexados en listas O(1) para soportar opciones en múltiples Features anidados
    const allOptions = Array.from(xmlDoc.getElementsByTagName("Option"));
    const optionsListByCode = new Map();
    const optionsListByDesc = new Map();
    for (const opt of allOptions) {
      const oCode = getDirectCode(opt).toLowerCase();
      const oDesc = getDirectXmlDescription(opt).toLowerCase();
      if (oCode) {
        if (!optionsListByCode.has(oCode)) optionsListByCode.set(oCode, []);
        optionsListByCode.get(oCode).push(opt);
      }
      if (oDesc) {
        if (!optionsListByDesc.has(oDesc)) optionsListByDesc.set(oDesc, []);
        optionsListByDesc.get(oDesc).push(opt);
      }
    }

    // PriceListRef por defecto
    let defaultPriceListRef = "P1";
    const existingPriceList = xmlDoc.getElementsByTagName("PriceListRef")[0];
    if (existingPriceList?.textContent?.trim()) {
      defaultPriceListRef = existingPriceList.textContent.trim();
    }

    let appliedUpdates = 0;

    // ── PASE 2 ADITIVO: Desacoplamiento inteligente N-niveles de opciones compartidas (divergentes o parciales) ──
    const { isolatedChangeIndexes, isolatedFeaturesCreated } = applySharedFeatureIsolationOnDom({
      xmlDoc,
      detectedChanges,
      productMap,
      featureListMap,
      getProductReachableFeatures,
      defaultPriceListRef
    });
    if (isolatedFeaturesCreated > 0) {
      productReachableFeaturesCache.clear();
    }
    if (isolatedChangeIndexes.size > 0) {
      appliedUpdates += isolatedChangeIndexes.size;
    }

    // Guarda de idempotencia por columna: evita re-escalar un mismo nodo <Option> compartido
    // cuando múltiples SKUs reciben exactamente el mismo cambio uniforme en un Feature compartido.
    const mutatedOptionNodesByCol = new Map();

    for (let chIdx = 0; chIdx < detectedChanges.length; chIdx++) {
      if (isolatedChangeIndexes.has(chIdx)) continue;
      const ch = detectedChanges[chIdx];
      const modelId = (ch.model_id || ch.sku || ch.code || "").trim();
      const colName = (ch.column_name || ch.column || "").trim();
      const newVal = ch.new_value !== undefined ? ch.new_value : ch.value;
      const oldVal = ch.old_value !== undefined ? ch.old_value : ch.previous_value;

      if (!modelId || !colName || newVal === undefined || newVal === null) continue;

      const cleanVal = String(newVal).replace(/[$,\s]/g, "").trim();
      if (cleanVal === "" || isNaN(Number(cleanVal))) continue;

      const baseCode = modelId.split("/")[0].trim().toLowerCase();
      const isListPrice = /^(list\s*price|precio|price|2026\s*list\s*price|precio\s*lista)$/i.test(colName) || isBasePriceColumn(colName);

      const targetProduct = productMap.get(baseCode);

      if (isListPrice && targetProduct) {
        // Localizar nodos <Price> hijos directos del <Product> (soporta 1 o múltiples List Price base)
        const directPrices = Array.from(targetProduct.children || targetProduct.childNodes || []).filter((n) => {
          const t = n.localName || n.nodeName;
          return t === "Price" || t === "ListPrice";
        });
        const priceNodes = directPrices.length > 0 ? directPrices : Array.from(targetProduct.getElementsByTagName("Price"));

        let priceNode = priceNodes[0] || null;
        const refMatch = colName.match(/^List\s+Price\s*\(([^)]+)\)$/i);
        const idxMatch = colName.match(/^List\s+Price\s+#?(\d+)$/i);

        if (refMatch && refMatch[1]) {
          const wantedRef = refMatch[1].trim().toLowerCase();
          const byRef = priceNodes.find((pn) => {
            const pRef = (
              pn.getElementsByTagName("PriceListRef")[0]?.textContent ||
              pn.getElementsByTagName("Code")[0]?.textContent ||
              pn.getElementsByTagName("Grade")[0]?.textContent ||
              pn.getAttribute?.("PriceListRef") ||
              ""
            ).trim().toLowerCase();
            return pRef === wantedRef;
          });
          if (byRef) priceNode = byRef;
        } else if (idxMatch && idxMatch[1]) {
          const targetIdx = parseInt(idxMatch[1], 10) - 1;
          if (targetIdx >= 0 && targetIdx < priceNodes.length) {
            priceNode = priceNodes[targetIdx];
          }
        }

        if (!priceNode) {
          priceNode = xmlDoc.createElement("Price");
          const pref = xmlDoc.createElement("PriceListRef");
          pref.textContent = refMatch && refMatch[1] ? refMatch[1].trim() : defaultPriceListRef;
          priceNode.appendChild(pref);
          targetProduct.appendChild(priceNode);
        }
        let valNode = priceNode.getElementsByTagName("Value")[0];
        if (!valNode) {
          valNode = xmlDoc.createElement("Value");
          priceNode.appendChild(valNode);
        }
        valNode.textContent = cleanVal;
        appliedUpdates++;
      } else {
        // Actualizar Recargo / Opción (OptionPrice) con propagación coherente N-niveles
        const spec = parseOptionColumnSpec(colName);
        if (spec.candidates.length === 0 && !spec.optDesc) continue;

        const matchedOptsSet = new Set();

        // 1. Buscar recursivamente en toda la jerarquía de Features (Nivel 1, Nivel 2, ..., Nivel N) del producto target
        if (targetProduct) {
          const graph = resolveProductFeatureGraph(targetProduct, featureListMap);
          for (const fNode of graph.reachableFeatures) {
            const fOptions = getDirectFeatureOptions(fNode);
            for (const opt of fOptions) {
              if (optionMatchesSpec(opt, spec)) {
                matchedOptsSet.add(opt);
              }
            }
          }

          // 2. Buscar en Options locales dentro de targetProduct
          if (matchedOptsSet.size === 0) {
            const localOpts = Array.from(targetProduct.getElementsByTagName("Option"));
            for (const opt of localOpts) {
              if (optionMatchesSpec(opt, spec)) {
                matchedOptsSet.add(opt);
              }
            }
          }
        }

        // 3. Fallback ultra-rápido O(1): buscar en índice global de opciones pre-indexadas
        if (matchedOptsSet.size === 0) {
          for (const cand of spec.candidates) {
            const foundList = optionsListByCode.get(cand);
            if (foundList && foundList.length > 0) {
              for (const fo of foundList) matchedOptsSet.add(fo);
              break;
            }
          }
          if (matchedOptsSet.size === 0 && spec.optDesc) {
            const foundByDesc = optionsListByDesc.get(spec.optDesc);
            if (foundByDesc && foundByDesc.length > 0) {
              for (const fo of foundByDesc) matchedOptsSet.add(fo);
            }
          }
        }

        if (matchedOptsSet.size > 0) {
          if (!mutatedOptionNodesByCol.has(colName)) {
            mutatedOptionNodesByCol.set(colName, new Set());
          }
          const mutatedForCol = mutatedOptionNodesByCol.get(colName);

          const allMatchedOpts = Array.from(matchedOptsSet);
          const pendingOpts = allMatchedOpts.filter((o) => !mutatedForCol.has(o));

          if (pendingOpts.length > 0) {
            const { updatedCount } = applyCoherentOptionPriceUpdates({
              xmlDoc,
              optionNodes: pendingOpts,
              oldValue: oldVal,
              newValue: cleanVal,
              defaultPriceListRef
            });
            for (const po of pendingOpts) {
              mutatedForCol.add(po);
            }
            if (updatedCount > 0) {
              appliedUpdates++;
            }
          } else {
            // Todos los nodos <Option> de este SKU ya fueron actualizados uniformemente en el Feature compartido
            appliedUpdates++;
          }
        }
      }
    }

    // ── PASE 3 ADITIVO: Sincronización de altas (new_models) y bajas (deleted_models) de nodos <Product> en el DOM XML ──
    const { deletedXmlProductsCount, addedXmlProductsCount } = syncProductLifecycleOnDom({
      xmlDoc,
      productMap,
      featureListMap,
      addedModels,
      deletedModels,
      editedCsvString: lifecycleOptions?.editedCsvString || '',
      defaultPriceListRef
    });

    console.log(
      `[+] injectChangesIntoXml completado: ${appliedUpdates} celdas modificadas (${isolatedFeaturesCreated} features aislados), ${addedXmlProductsCount} SKUs nuevos insertados, ${deletedXmlProductsCount} SKUs descontinuados removidos.`
    );
    const serializer = new XMLSerializer();
    return serializer.serializeToString(xmlDoc);
  } catch (err) {
    console.error("[-] Error ejecutando injectChangesIntoXml:", err);
    return xmlString;
  }
};

const getCatalogExcelColumns = (summary, fallbackCsvRaw = null, fallbackXmlRaw = null) => {
  const DEFAULT_BASE_COLUMNS = [
    { code: "Model #", label: "Model #", type: "SKU Identifier", desc: "Base product model code" },
    { code: "List Price", label: "List Price", type: "Base Price (USD)", desc: "Standard list price without surcharges" },
    { code: "Weight", label: "Weight", type: "Specification", desc: "Physical product weight (N/A if not applicable)" },
    { code: "Classic/ Premium", label: "Classic/ Premium", type: "Classification", desc: "Product tier or category" },
    { code: "Model Name", label: "Model Name", type: "Description", desc: "Commercial model name and description" }
  ];

  let safeSummary = (typeof summary === 'object' && summary !== null) ? summary : {};
  let safeCsvRaw = fallbackCsvRaw;
  let safeXmlRaw = fallbackXmlRaw;

  if (typeof summary === 'string') {
    if (summary.trim().startsWith('<')) {
      safeXmlRaw = summary;
    } else if (summary.includes(',') || summary.includes(';')) {
      safeCsvRaw = summary;
    }
  }

  // 0. FAST PATH ABSOLUTO (0ms): Columnas provistas directamente por el backend
  if (safeSummary?.base_columns && safeSummary?.commercial_columns) {
    return {
      baseColumns: safeSummary.base_columns,
      commercialColumns: safeSummary.commercial_columns,
      totalColumns: safeSummary.total_columns || (safeSummary.base_columns.length + safeSummary.commercial_columns.length)
    };
  }

  if (safeSummary?.commercial_columns && Array.isArray(safeSummary.commercial_columns)) {
    return {
      baseColumns: safeSummary.base_columns || DEFAULT_BASE_COLUMNS,
      commercialColumns: safeSummary.commercial_columns,
      totalColumns: (safeSummary.base_columns || DEFAULT_BASE_COLUMNS).length + safeSummary.commercial_columns.length
    };
  }

  // 1. PRIORIDAD SECUNDARIA: Si existe csv_raw (almacenado en DB o en memoria tras convertir el XML a Excel)
  const csvSource = safeSummary?.csv_raw || safeCsvRaw;
  if (csvSource && typeof csvSource === 'string' && csvSource.trim()) {
    try {
      const firstLine = csvSource.trim().split(/\r?\n/)[0];
      const delimiter = firstLine.includes(';') ? ';' : ',';
      const headers = firstLine.split(delimiter).map(h => h.trim().replace(/^"|"$/g, '')).filter(Boolean);

      if (headers.length > 0) {
        const baseLabels = ["Model #", "List Price", "Weight", "Classic/ Premium", "Model Name"];
        const baseCols = [];
        const commCols = [];

        headers.forEach((h, idx) => {
          const matchBase = DEFAULT_BASE_COLUMNS.find(b => b.code.toLowerCase() === h.toLowerCase() || b.label.toLowerCase() === h.toLowerCase());
          if (matchBase) {
            baseCols.push(matchBase);
          } else if (isBasePriceColumn(h)) {
            baseCols.push({
              code: h,
              label: h,
              type: "Base Price (USD)",
              desc: "Additional base list price detected in XML"
            });
          } else if (idx < 5 && baseLabels.some(bl => bl.toLowerCase().includes(h.toLowerCase()))) {
            baseCols.push({
              code: h,
              label: h,
              type: "Base Field",
              desc: `Standard column #${idx + 1}`
            });
          } else {
            let code = h;
            let desc = h;
            const parenMatch = h.match(/^([^(]+)\s*\((.+)\)$/);
            if (parenMatch) {
              code = parenMatch[1].trim();
              desc = parenMatch[2].trim();
            }

            const matchedOpt = (safeSummary?.commercial_options_list || safeSummary?.price_options_list || [])
              .find(o => (o.code && o.code.toLowerCase() === code.toLowerCase()) || (o.name && o.name.toLowerCase() === desc.toLowerCase()));

            commCols.push({
              code: code,
              label: h,
              price: matchedOpt?.price || (matchedOpt?.prices ? matchedOpt.prices.join(' / ') : 'Surcharge'),
              featureName: matchedOpt?.feature_name || matchedOpt?.feature_code || 'Active Commercial Option'
            });
          }
        });

        const finalBase = baseCols.length > 0 ? baseCols : DEFAULT_BASE_COLUMNS;
        return {
          baseColumns: finalBase,
          commercialColumns: commCols,
          totalColumns: headers.length
        };
      }
    } catch (e) {
      console.warn("Error resolving columns from csv_raw:", e);
    }
  }

  // 2. Columnas provistas directamente por el motor backend desde el XML real
  if (safeSummary?.base_columns && safeSummary?.commercial_columns) {
    return {
      baseColumns: safeSummary.base_columns,
      commercialColumns: safeSummary.commercial_columns,
      totalColumns: safeSummary.total_columns || (safeSummary.base_columns.length + safeSummary.commercial_columns.length)
    };
  }

  if (safeSummary?.commercial_columns && Array.isArray(safeSummary.commercial_columns)) {
    return {
      baseColumns: safeSummary.base_columns || DEFAULT_BASE_COLUMNS,
      commercialColumns: safeSummary.commercial_columns,
      totalColumns: (safeSummary.base_columns || DEFAULT_BASE_COLUMNS).length + safeSummary.commercial_columns.length
    };
  }

  // 3. Parseo en tiempo real del XML nativo
  const xmlSource = safeSummary?.xml_raw || safeSummary?.XM_CET_import || safeXmlRaw;
  if (xmlSource && typeof xmlSource === 'string' && xmlSource.includes('<')) {
    const parsed = extractCatalogMatrixColumns(xmlSource);
    if (parsed && parsed.allHeaders && parsed.allHeaders.length > 0) {
      const commCols = (parsed.commercialColumns || []).map(c => ({
        code: c.optCode,
        label: c.label,
        price: String(c.maxPrice),
        featureName: c.featureCode || 'Commercial Option'
      }));
      const dynamicBaseCols = Array.isArray(parsed.baseHeaders) && parsed.baseHeaders.length > 5
        ? parsed.baseHeaders.map((bh) => {
          const found = DEFAULT_BASE_COLUMNS.find((d) => d.code === bh);
          return found || {
            code: bh,
            label: bh,
            type: "Base Price (USD)",
            desc: "Additional base list price detected in XML"
          };
        })
        : DEFAULT_BASE_COLUMNS;
      return {
        baseColumns: dynamicBaseCols,
        commercialColumns: commCols,
        totalColumns: dynamicBaseCols.length + commCols.length
      };
    }
  }

  // 4. Mapeo de listas de opciones extraídas del XML
  let commCols = [];
  if (safeSummary?.commercial_options_list && safeSummary.commercial_options_list.length > 0) {
    commCols = safeSummary.commercial_options_list.map(opt => ({
      code: opt.code,
      label: opt.label || (opt.name && !opt.name.includes(opt.code) ? `${opt.code} (${opt.name})` : (opt.name || opt.code)),
      price: opt.price || (opt.prices ? opt.prices.join(' / ') : '0'),
      featureName: opt.feature_name || opt.feature_code || 'Commercial Option'
    }));
  } else if (safeSummary?.price_options_list && safeSummary.price_options_list.some(p => p.has_upcharge || parseFloat(p.price || 0) > 0)) {
    commCols = safeSummary.price_options_list
      .filter(p => p.has_upcharge || parseFloat(p.price || 0) > 0)
      .map(opt => ({
        code: opt.code,
        label: opt.label || (opt.name && !opt.name.includes(opt.code) ? `${opt.code} (${opt.name})` : (opt.name || opt.code)),
        price: opt.price,
        featureName: opt.feature_name || opt.feature_code || 'Commercial Option'
      }));
  }

  // IMPORTANTE: Si el catálogo no tiene recargos, retorna commCols vacío [] (cero recargos, 100% real sin datos ficticios)
  return {
    baseColumns: DEFAULT_BASE_COLUMNS,
    commercialColumns: commCols,
    totalColumns: DEFAULT_BASE_COLUMNS.length + commCols.length
  };
};

const QUICK_PROMPTS = [
  {
    icon: Table,
    label: "Export Data Client (Live Editor)",
    q: "How do I integrate and generate all price changes live inside Export Data Client, and how does the complementary Excel export work?"
  },
  {
    icon: Cpu,
    label: "Complete Update Flow",
    q: "Explain step by step how to update my XML catalog from start to finish using the primary live workflow and the complementary options."
  },
  {
    icon: BarChart2,
    label: "Audit & XML Injection",
    q: "How do you audit price variations, detect anomalies, and inject the approved changes into the final XML for CET Designer?"
  },
  {
    icon: Shield,
    label: "Session Status",
    q: "What files do I currently have loaded in this session and what is the recommended next step?"
  },
];

const AI_GUIDE_QUESTIONS = [
  {
    category: "Ingestion & Upload",
    tag: "Zero Effort",
    q: "What do I need to do as a user to start processing in the XML Pipeline?",
    desc: "Simply upload your master .xml file; Alysa autonomously destructures all SKUs, features, and surcharge options in memory and enables Export Data Client."
  },
  {
    category: "Ingestion & Upload",
    tag: "File Formats",
    q: "What file formats can I upload (Master XML, CSV, XLSX, CET export)?",
    desc: "Native compatibility with CET Designer XML schemas as the primary source, plus complementary CSV/XLSX price matrices via /importBase."
  },
  {
    category: "Ingestion & Upload",
    tag: "Auto-Detection",
    q: "How does the AI recognize file schema and manufacturer structures without setup?",
    desc: "Intelligent heuristic classification that instantly detects node hierarchies, pricing attributes, and product SKUs upon upload."
  },
  {
    category: "Ingestion & Upload",
    tag: "Auto-Repair",
    q: "What happens if the original XML file has broken syntax or missing nodes?",
    desc: "The AI automatically heals, closes broken tags, and normalizes the XML schema, guaranteeing total data integrity without human repair."
  },
  {
    category: "Ingestion & Upload",
    tag: "Large Catalogs",
    q: "Can the pipeline process massive enterprise catalogs with thousands of references?",
    desc: "High-throughput parallel ingestion engine optimized to parse and transform enterprise catalogs in seconds."
  },
  {
    category: "XML Conversion",
    tag: "Export Data Client",
    q: "How do I open Export Data Client from a catalog card to filter and edit my matrix live?",
    desc: "Select any catalog card in Historial de Procesos & Catálogos (or use Edit & Update inside /exportCETcsv) to open the interactive virtualized matrix with Alysa."
  },
  {
    category: "XML Conversion",
    tag: "CET Designer",
    q: "How does the AI generate a catalog ready to import directly into CET Designer?",
    desc: "Surgical DOM injection via /injectXML that transfers your audited changes into the master XML while preserving 100% of CET namespaces and tags."
  },
  {
    category: "XML Conversion",
    tag: "Complementary Excel",
    q: "When should I use the Excel export in /exportCETcsv as a complementary flow?",
    desc: "Download the styled .xlsx matrix to share a clean price sheet with clients, or to edit prices offline and re-upload via /importBase."
  },
  {
    category: "XML Conversion",
    tag: "Download",
    q: "How do I inspect and download the updated, certified XML result file?",
    desc: "After running the comparison and clicking Inject into XML (/injectXML), download it directly from the chat or inspect it in Certified XML & Matrix Viewer."
  },
  {
    category: "XML Conversion",
    tag: "Dynamic Options",
    q: "How does the AI handle dynamic product options, finishes, and dimensional modifiers?",
    desc: "Protects $0 USD base finishes and dynamically maps active commercial surcharges (> $0 USD) as editable columns in Export Data Client."
  },
  {
    category: "AI Comparison",
    tag: "Process",
    q: "How does the AI cross-reference the base XML against my live edits or uploaded Excel?",
    desc: "Click Run Comparison in Export Data Client (or /executeProcess) to compare cell by cell and identify price updates, added items, and discontinued SKUs."
  },
  {
    category: "AI Comparison",
    tag: "Discrepancies",
    q: "How does Alysa detect and audit list price discrepancies and margins?",
    desc: "Item-by-item audit engine with instant percentage delta calculation, anomaly flagging, and error margin verification rendered in the chat cards."
  },
  {
    category: "AI Comparison",
    tag: "Tolerances",
    q: "Does the AI classify pricing discrepancies by financial impact or tolerance thresholds?",
    desc: "Predictive risk segmentation separating critical margin variances, $0 price alerts, and normal price index shifts."
  },
  {
    category: "Autonomous Pipeline",
    tag: "Weeks to Seconds",
    q: "Why does the pipeline compress 3 weeks of manual engineering into seconds?",
    desc: "Full end-to-end automation: upload the XML, generate changes live in Export Data Client with Alysa, audit discrepancies, and inject directly into the XML."
  },
  {
    category: "Autonomous Pipeline",
    tag: "Slash Commands",
    q: "What slash commands ('/') are available in the main chat and inside Export Data Client?",
    desc: "Main chat: /exportCETcsv, /executeProcess, /injectXML, /importBase, /deleteData. Inside Export Data Client: /sillas, /mesas, /configurables, /sin-precio, and more."
  },
  {
    category: "Autonomous Pipeline",
    tag: "Telemetry & Graphs",
    q: "How can I view graphical analytics and catalog performance metrics?",
    desc: "Interactive dashboard displaying parsing speed, node volume distribution, price variance histograms, and sync health telemetry."
  },
  {
    category: "Autonomous Pipeline",
    tag: "Audit History",
    q: "Is there a persistent historical record of versions and AI-applied transformations?",
    desc: "Full chronological traceability available in Historial de Procesos & Catálogos, where each catalog card opens its complete audit log and Export Data Client."
  },
  {
    category: "Autonomous Pipeline",
    tag: "Architecture",
    q: "How does the proprietary AI architecture developed by GLYNNE S.A.S. operate?",
    desc: "Proprietary high-throughput multi-agent architecture and live matrix engine engineered by GLYNNE S.A.S."
  }
];

const AlysaSvgIcon = ({ className = "w-7 h-7 flex-shrink-0", ...props }) => (
  <svg
    viewBox="60 180 870 640"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    {...props}
  >
    <rect x="593" y="197" width="153" height="149" rx="32" fill="#27272a" />
    <rect x="766" y="232" width="106" height="101" rx="22" fill="#a1a1aa" />
    <rect x="740" y="350" width="176" height="174" rx="36" fill="#18181b" />
    <path
      d="M 353 202 L 340 221 L 223 471 L 72 773 L 69 784 L 72 795 L 88 805 L 258 805 L 269 801 L 278 791 L 440 452 L 445 449 L 527 606 L 389 608 L 383 611 L 375 626 L 371 697 L 377 706 L 567 707 L 581 718 L 621 793 L 629 801 L 640 805 L 840 804 L 847 799 L 852 789 L 849 776 L 702 542 L 590 356 L 506 205 L 491 197 L 365 197 Z"
      fill="#18181b"
    />
  </svg>
);

// Motor de puntuación, gramática, acentuación y estandarización corporativa para Speech-to-Text
function formatProfessionalSpeechText(rawText) {
  if (!rawText || !rawText.trim()) return "";

  let text = rawText.trim();

  // 1. Sustituir comandos de puntuación hablados (Español / Inglés)
  const punctuationMap = [
    { regex: /\b(signo de interrogaci[oó]n|question mark)\b/gi, replacement: '?' },
    { regex: /\b(signo de exclamaci[oó]n|exclamation mark)\b/gi, replacement: '!' },
    { regex: /\b(punto y coma|semicolon)\b/gi, replacement: ';' },
    { regex: /\b(dos puntos|colon)\b/gi, replacement: ':' },
    { regex: /\b(punto y aparte|nueva l[ií]nea|new line)\b/gi, replacement: '\n' },
    { regex: /\b(punto seguido|punto final|punto|period|full stop)\b/gi, replacement: '.' },
    { regex: /\b(coma|comma)\b/gi, replacement: ',' },
  ];

  punctuationMap.forEach(({ regex, replacement }) => {
    text = text.replace(regex, replacement);
  });

  // 2. Limpieza de espaciados alrededor de signos
  text = text
    .replace(/\s+([.,;:!?])/g, '$1')
    .replace(/([.,;:!?])(?=[^\s\d])/g, '$1 ')
    .replace(/\s+/g, ' ');

  // 3. Diccionario corporativo y acrónimos clave
  const termsMap = [
    { regex: /\b(servex ai|servex copilot|servex)\b/gi, replacement: 'SERVEX' },
    { regex: /\balysa\b/gi, replacement: 'Alysa' },
    { regex: /\bglynne\b/gi, replacement: 'GLYNNE' },
    { regex: /\bxml\b/gi, replacement: 'XML' },
    { regex: /\bcsv\b/gi, replacement: 'CSV' },
    { regex: /\bpdf\b/gi, replacement: 'PDF' },
    { regex: /\bapi\b/gi, replacement: 'API' },
    { regex: /\bcet designer\b/gi, replacement: 'CET Designer' },
    { regex: /\bcet\b/gi, replacement: 'CET' },
    { regex: /\bxlsx?\b/gi, replacement: 'Excel' },
    { regex: /\bwbs\b/gi, replacement: 'WBS' },
    { regex: /\bwbg\b/gi, replacement: 'WBG' },
    { regex: /\bwbo\b/gi, replacement: 'WBO' },
    { regex: /\bwbd\b/gi, replacement: 'WBD' },
    { regex: /\bwba\b/gi, replacement: 'WBA' },
    { regex: /\bwbt\b/gi, replacement: 'WBT' },
    { regex: /\blesro\b/gi, replacement: 'LESRO' },
    { regex: /\bteknion\b/gi, replacement: 'Teknion' },
  ];

  termsMap.forEach(({ regex, replacement }) => {
    text = text.replace(regex, replacement);
  });

  // 4. Saludos y fórmulas comunes en español
  const accentsMap = [
    { regex: /\b(como estas|como esta)\b/gi, replacement: '¿cómo estás?' },
    { regex: /\b(hola alysa)\b/gi, replacement: '¡Hola Alysa!' },
    { regex: /\b(hola)\b/gi, replacement: '¡Hola!' },
    { regex: /\bque tal\b/gi, replacement: '¿qué tal?' },
    { regex: /\bcatalogo\b/gi, replacement: 'catálogo' },
    { regex: /\bcatalogos\b/gi, replacement: 'catálogos' },
    { regex: /\bauditoria\b/gi, replacement: 'auditoría' },
    { regex: /\bauditorias\b/gi, replacement: 'auditorías' },
    { regex: /\blinea\b/gi, replacement: 'línea' },
    { regex: /\blineas\b/gi, replacement: 'líneas' },
    { regex: /\bcodigo\b/gi, replacement: 'código' },
    { regex: /\bcodigos\b/gi, replacement: 'códigos' },
  ];

  accentsMap.forEach(({ regex, replacement }) => {
    text = text.replace(regex, replacement);
  });

  // 5. División en oraciones y puntuación automática de preguntas y cierres
  const questionStartersEs = [
    'cómo', 'como', 'cuál', 'cual', 'cuáles', 'cuales', 'qué', 'que',
    'por qué', 'quién', 'quien', 'cuándo', 'cuando',
    'dónde', 'donde', 'cuánto', 'cuanto', 'puedes', 'podrías', 'me ayudas', 'ayúdame'
  ];

  const segments = text.split(/(?<=[.!?\n])\s+/);

  const formattedSegments = segments.map(seg => {
    let s = seg.trim();
    if (!s) return "";

    s = s.charAt(0).toUpperCase() + s.slice(1);

    const isQuestionEs = questionStartersEs.some(q => s.toLowerCase().startsWith(q + ' ') || s.toLowerCase() === q);
    const isQuestionEn = /^(how|what|why|when|where|who|can you|could you|is there|are there|will you)\b/i.test(s);

    if ((isQuestionEs || isQuestionEn) && !s.endsWith('?') && !s.endsWith('!')) {
      if (!s.startsWith('¿') && isQuestionEs) {
        s = '¿' + s + '?';
      } else if (!s.endsWith('?')) {
        s = s + '?';
      }
    } else if (!/[.!?]$/.test(s)) {
      s = s + '.';
    }

    s = s.replace(/\?+\./g, '?').replace(/!+\./g, '!').replace(/\.{2,}/g, '.');

    return s;
  });

  let result = formattedSegments.filter(Boolean).join(' ');

  result = result
    .replace(/\s+([.,;:!?])/g, '$1')
    .replace(/([¿¡])\s+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  return result;
}

// Configuración global del renderizador de Marked para estructura HTML limpia adaptable por CSS
const origRenderer = new marked.Renderer();
marked.use({
  renderer: {
    table(token) {
      const orig = origRenderer.table.call(this, token);
      return `<div class="alysa-table-wrapper alysa-x-scroll custom-scrollbar my-4 overflow-x-auto pb-1 rounded-lg border shadow-md block max-w-full w-full cursor-grab active:cursor-grabbing">
        ${orig.replace('<table>', '<table class="w-max min-w-full text-left text-[12.5px]">')
          .replace('<thead>', '<thead class="border-b font-bold uppercase tracking-wider text-[11px]">')
          .replace('<tbody>', '<tbody class="divide-y">')}
      </div>`;
    },
    tablerow(token) {
      const orig = origRenderer.tablerow.call(this, token);
      return orig.replace('<tr>', '<tr class="transition-colors duration-150">');
    },
    tablecell(token) {
      const orig = origRenderer.tablecell.call(this, token);
      const padding = token.header ? 'px-4 py-3' : 'px-4 py-2.5';
      return orig.replace(/^<(th|td)>/, `<$1 class="${padding} whitespace-nowrap">`);
    },
    list(token) {
      const orig = origRenderer.list.call(this, token);
      const classes = token.ordered
        ? 'list-decimal list-outside ml-5 space-y-2 my-3'
        : 'list-disc list-outside ml-5 space-y-2 my-3';
      return orig.replace(/^<(ul|ol)>/, `<$1 class="${classes}">`);
    },
    listitem(token) {
      const orig = origRenderer.listitem.call(this, token);
      return orig.replace(/^<li>/, '<li class="leading-relaxed pl-1">');
    },
    paragraph(token) {
      const orig = origRenderer.paragraph.call(this, token);
      return orig.replace(/^<p>/, '<p class="leading-relaxed mb-3">');
    },
    heading(token) {
      const orig = origRenderer.heading.call(this, token);
      const sizes = {
        1: 'text-2xl font-bold mt-6 mb-3 tracking-tight',
        2: 'text-xl font-bold mt-5 mb-2.5 tracking-tight border-b pb-2',
        3: 'text-lg font-semibold mt-4 mb-2 tracking-tight',
        4: 'text-base font-semibold mt-3 mb-1.5',
      };
      const cls = sizes[token.depth] || sizes[4];
      return orig.replace(/^<h[1-6]>/, `<h${token.depth} class="${cls}">`);
    },
    codespan(token) {
      const orig = origRenderer.codespan.call(this, token);
      return orig.replace('<code>', '<code class="px-1.5 py-0.5 rounded font-mono text-[11.5px] font-semibold border shadow-xs">');
    },
    code(token) {
      const orig = origRenderer.code.call(this, token);
      return `<div class="alysa-code-wrapper my-3 rounded-lg overflow-hidden border shadow-md">
            <div class="p-3 overflow-x-auto custom-scrollbar">
              ${orig.replace(/<pre><code[^>]*>/, '<pre class="text-[12.5px] font-mono leading-relaxed inline-block"><code class="block">')}
            </div>
          </div>`;
    },
    blockquote(token) {
      const orig = origRenderer.blockquote.call(this, token);
      return orig.replace('<blockquote>', '<blockquote class="border-l-4 italic py-2.5 px-4 rounded-r-md my-4 shadow-xs">');
    }
  }
});

// Parser inteligente para detectar y estructurar respuestas de filtrado de productos CET Designer
const parseProductInspection = (text, inspectionReport = null) => {
  // Fast path: Si el backend ya devolvió el reporte estructurado en JSON
  if (inspectionReport && Array.isArray(inspectionReport) && inspectionReport.length > 0) {
    const catMatch = text?.match(/(?:Cat[aá]logo Activo|Active Catalog):\s*\**([^\*|\n]+?)\**\s*(?:\||$)/i);
    const catalog = catMatch ? catMatch[1].trim() : 'XML';
    const matchCount = text?.match(/(?:Coincidencias Exactas|Exact Matches):\s*\**([^\*|\n]+?)\**(?:\s*(?:consultados|queried)|\n|$)/i);
    const matchesStr = matchCount ? matchCount[1].trim() : `${inspectionReport.length} of ${inspectionReport.length}`;

    const products = inspectionReport.map(p => {
      const options = [];
      if (p.features && Array.isArray(p.features)) {
        p.features.forEach(feat => {
          const fName = feat.feature_name || feat.feature_code || '';
          const fCode = feat.feature_code || '';
          const fLabel = fName && fName !== fCode ? `${fCode} (${fName})` : fCode;
          (feat.options || []).forEach(opt => {
            let surcharge = opt.current_price !== undefined ? String(opt.current_price) : '0.00';
            if (!surcharge.startsWith('$')) surcharge = `$${surcharge}`;
            options.push({
              feature: fLabel,
              optionCode: opt.code,
              description: opt.description,
              surcharge: surcharge
            });
          });
        });
      }
      let price = p.list_price || '';
      if (price && !price.startsWith('$')) price = `$${price} USD`;
      return {
        sku: p.code || p.query_sku,
        description: p.description,
        price: price,
        featuresCount: p.features_count || (p.features ? p.features.length : 0),
        options
      };
    });

    return { catalog, matches: matchesStr, products };
  }

  if (!text || typeof text !== 'string') return null;
  const isInspection =
    text.includes('Filtrado de Productos') ||
    text.includes('Product Filtering') ||
    text.includes('Desglose de Opciones y Recargos') ||
    text.includes('Options & Surcharges Breakdown') ||
    (text.includes('Producto:') && (text.includes('Precio Base') || text.includes('Recargo'))) ||
    (text.includes('Product:') && (text.includes('Base Price') || text.includes('Surcharge')));

  if (!isInspection) return null;

  try {
    const catMatch = text.match(/(?:Cat[aá]logo Activo|Active Catalog):\s*\**([^\*|\n]+?)\**\s*(?:\||$)/i);
    const catalog = catMatch ? catMatch[1].trim() : 'XML';

    const matchCount = text.match(/(?:Coincidencias Exactas|Exact Matches):\s*\**([^\*|\n]+?)\**(?:\s*(?:consultados|queried)|\n|$)/i);
    const matchesStr = matchCount ? matchCount[1].trim() : '';

    const products = [];
    const prodBlocks = text.split(/(?:####\s*(?:Producto|Product):|\b(?:Producto|Product):)\s*/i);

    if (prodBlocks.length > 1) {
      for (let i = 1; i < prodBlocks.length; i++) {
        const block = prodBlocks[i];
        const lines = block.split('\n');
        const sku = lines[0].replace(/[`*]/g, '').trim();
        const body = lines.slice(1).join('\n');

        const descM = body.match(/(?:^|\n)\s*(?:-\s*)?(?:\*\*|__)?(?:Descripci[oó]n|Description|Estado|Status)(?:\*\*|__)?\s*:?\s*(?:\*\*|__)?([^\n]+)/i);
        const priceM = body.match(/(?:^|\n)\s*(?:-\s*)?(?:\*\*|__)?(?:Precio Base(?: de Lista)?|Base(?: List)? Price)(?:\*\*|__)?\s*:?\s*(?:\*\*|__)?([^\n]+)/i);
        const featCountM = body.match(/(?:^|\n)\s*(?:-\s*)?(?:\*\*|__)?(?:Total Caracter[ií]sticas Vinculadas|Total Linked Features)(?:\*\*|__)?\s*:?\s*(?:\*\*|__)?([^\n]+)/i);

        const options = [];
        const bodyLines = body.split('\n');
        for (const line of bodyLines) {
          const trimmed = line.trim();
          if (
            trimmed.startsWith('|') &&
            !trimmed.toLowerCase().includes('| feature') &&
            !trimmed.includes(':---') &&
            !trimmed.includes('---|')
          ) {
            const parts = trimmed.split('|').slice(1, -1).map(p => p.replace(/[`*]/g, '').trim());
            if (parts.length >= 4) {
              options.push({
                feature: parts[0],
                optionCode: parts[1],
                description: parts[2],
                surcharge: parts[3]
              });
            }
          } else if (trimmed.includes('\t') && !trimmed.toLowerCase().includes('feature\t')) {
            const parts = trimmed.split('\t').map(p => p.replace(/[`*]/g, '').trim()).filter(Boolean);
            if (parts.length >= 4) {
              options.push({
                feature: parts[0],
                optionCode: parts[1],
                description: parts[2],
                surcharge: parts[3]
              });
            }
          } else if (!trimmed.startsWith('|') && !trimmed.toLowerCase().startsWith('feature') && !trimmed.startsWith('#') && !trimmed.startsWith('-')) {
            const parts = trimmed.split(/\s{2,}/).map(p => p.replace(/[`*]/g, '').trim()).filter(Boolean);
            if (parts.length >= 4) {
              options.push({
                feature: parts[0],
                optionCode: parts[1],
                description: parts[2],
                surcharge: parts[3]
              });
            }
          }
        }

        products.push({
          sku,
          description: descM ? descM[1].replace(/[`*]/g, '').trim() : '',
          price: priceM ? priceM[1].replace(/[`*]/g, '').trim() : '',
          featuresCount: featCountM ? featCountM[1].replace(/[`*]/g, '').trim() : '',
          options
        });
      }
    }

    return products.length > 0 ? { catalog, matches: matchesStr, products } : null;
  } catch {
    return null;
  }
};

// Parser inteligente para detectar y estructurar resúmenes de catálogo y características con recargo
const parseCatalogSummary = (text, catalogData = null) => {
  // Fast path: Si el backend envió catalog_data estructurado
  if (catalogData && typeof catalogData === 'object' && catalogData.features) {
    const catalog = catalogData.company || catalogData.catalog || 'XML Catalog';
    const pricelists = (catalogData.pricelists && catalogData.pricelists.length > 0)
      ? catalogData.pricelists.map(pl => ({ code: pl.code, currency: pl.currency || 'USD' }))
      : [{ code: 'P1', currency: 'USD' }];

    const features = (catalogData.features || []).map(f => {
      const options = (f.options || [])
        .filter(o => o.has_upcharge || (o.price && parseFloat(o.price) > 0))
        .map(o => ({
          code: o.code,
          description: o.description,
          price: o.price ? (String(o.price).startsWith('$') ? String(o.price) : `$${o.price}`) : ''
        }));
      return {
        featureCode: f.feature_code || f.code,
        description: f.feature_description || f.description || '',
        options
      };
    }).filter(f => f.options.length > 0);

    let examplePrompt = '';
    let exampleIntro = '';
    let tipText = '';
    let note = '';
    if (text && typeof text === 'string') {
      const exMatch = text.match(/(?:📋\s*)?(?:Ejemplo(?: listo para copiar)?|Example(?: ready to copy)?)[\s\S]*?(?=💡\s*Tip|###|$)/i);
      if (exMatch) {
        const promptM = exMatch[0].match(/((?:Hola,\s*por favor|Hello,\s*please)[\s\S]*?)(?=\n\s*(?:Solo copia|Just copy|💡|Tip|$))/i);
        if (promptM) examplePrompt = promptM[1].trim();
        const introM = exMatch[0].match(/(?:Si deseas aplicar|If you wish to apply)[\s\S]*?:/i);
        if (introM) exampleIntro = introM[0].trim();
      }
      const tipM = text.match(/(?:💡\s*)?Tip(?: amigable)?[\s\S]*$/i);
      if (tipM) tipText = tipM[0].replace(/^(?:💡\s*)?Tip(?: amigable)?\s*/i, '').trim();
      const noteM = text.match(/(?:Nota|Note):\s*([^\n]+(?:\n(?!📋|💡|✨)[^\n]+)*)/i);
      if (noteM) note = noteM[1].trim();
    }

    return {
      catalog,
      pricelists,
      features,
      note,
      exampleIntro,
      examplePrompt,
      tipText
    };
  }

  if (!text || typeof text !== 'string') return null;

  const isSummary =
    text.includes('Resumen de Catálogo & Listas de Precios') ||
    text.includes('Resumen de Catalogo & Listas de Precios') ||
    text.includes('Catalog Summary & Price Lists') ||
    text.includes('Características con recargo') ||
    text.includes('Caracteristicas con recargo') ||
    text.includes('Up-charge Features') ||
    text.includes('up‑charge') ||
    text.includes('up-charge') ||
    (text.includes('Lista de precios activa') && (text.includes('Código de característica') || text.includes('Codigo de caracteristica')));

  if (!isSummary) return null;

  try {
    const catM = text.match(/(?:cat[aá]logo|catalog)\s+([A-Za-z0-9_\-]+)/i) || text.match(/(?:cat[aá]logo|catalog)\s*[`*]+([A-Za-z0-9_\-]+)[`*]+/i);
    const catalog = catM ? catM[1].trim() : 'XML Catalog';

    const pricelists = [];
    const plBlockM = text.match(/(?:Lista(?:s)? de precios activa(?:s)?|Active price list(?:s)?)[\s\S]*?(?=✨|Características|Caracteristicas|Código de característica|Codigo de caracteristica|Feature Code|$)/i);
    if (plBlockM) {
      const plLines = plBlockM[0].split('\n');
      for (const line of plLines) {
        const trimmed = line.trim();
        if (trimmed.includes('\t') && !trimmed.toLowerCase().includes('moneda')) {
          const parts = trimmed.split('\t').map(p => p.trim());
          if (parts.length >= 2) {
            pricelists.push({ code: parts[0], currency: parts[1] });
          }
        } else if (trimmed.includes('|') && !trimmed.toLowerCase().includes('moneda') && !trimmed.includes('---')) {
          const parts = trimmed.split('|').slice(1, -1).map(p => p.trim());
          if (parts.length >= 2) {
            pricelists.push({ code: parts[0], currency: parts[1] });
          }
        } else if (trimmed.startsWith('•') || trimmed.startsWith('-')) {
          const m = trimmed.match(/[•\-]\s*[`*]*([A-Za-z0-9_\-]+)[`*]*\s*(?:[—–-]\s*(?:Moneda|Currency):\s*[`*]*([A-Za-z0-9_\-]+)[`*]*)?/i);
          if (m && m[1] && !m[1].toLowerCase().includes('lista')) {
            pricelists.push({ code: m[1], currency: m[2] || 'USD' });
          }
        }
      }
    }
    if (pricelists.length === 0) {
      pricelists.push({ code: 'P1', currency: 'USD' });
    }

    const features = [];
    let featSection = '';
    const featSectionM = text.match(/(?:(?:Caracter[ií]sticas con recargo|Up-charge Features)[\s\S]*?)(?=📋\s*(?:Ejemplo|Example)|💡\s*Tip|###|$)/i);
    if (featSectionM) {
      featSection = featSectionM[0];
    } else {
      featSection = text;
    }

    let note = '';
    const noteM = featSection.match(/(?:Nota|Note):\s*([^\n]+(?:\n(?!📋|💡|✨)[^\n]+)*)/i);
    if (noteM) {
      note = noteM[1].trim();
    }

    const lines = featSection.split('\n');
    let inTable = false;
    let currentFeature = null;

    const parseOptionsInto = (feat, rawStr) => {
      const optLines = rawStr.split(/(?:<br\s*\/?>|\n)/);
      for (const ol of optLines) {
        const cleanOl = ol.trim();
        if (!cleanOl) continue;
        const optM = cleanOl.match(/[•\-*]?\s*([A-Za-z0-9_\-]+)\s*[—–-]\s*([^\–—\-]+?)\s*[—–-]\s*(\$?\d+(?:\.\d{2})?(?:\s*USD)?)/i);
        if (optM) {
          let price = optM[3].trim();
          if (!price.startsWith('$')) price = `$${price}`;
          feat.options.push({
            code: optM[1].trim(),
            description: optM[2].trim(),
            price: price
          });
        } else {
          const simpleM = cleanOl.match(/[•\-*]?\s*([^\–—\-]+)/);
          if (simpleM && simpleM[1].trim()) {
            feat.options.push({
              code: '',
              description: simpleM[1].trim(),
              price: ''
            });
          }
        }
      }
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();

      if (trimmed.toLowerCase().includes('código de característica') || trimmed.toLowerCase().includes('codigo de caracteristica') || trimmed.toLowerCase().includes('feature code')) {
        inTable = true;
        continue;
      }
      if (!inTable) continue;
      if (trimmed.toLowerCase().startsWith('nota:') || trimmed.toLowerCase().startsWith('note:') || trimmed.startsWith('📋') || trimmed.startsWith('💡')) {
        inTable = false;
        break;
      }

      if (trimmed.includes('\t')) {
        const parts = trimmed.split('\t').map(p => p.trim());
        if (parts.length >= 2) {
          const fCode = parts[0];
          const fDesc = parts[1];
          const optStr = parts[2] || '';

          currentFeature = {
            featureCode: fCode,
            description: fDesc,
            options: []
          };
          features.push(currentFeature);

          if (optStr) {
            parseOptionsInto(currentFeature, optStr);
          }
        }
      } else if (trimmed.startsWith('|') && !trimmed.includes('---')) {
        const parts = trimmed.split('|').slice(1, -1).map(p => p.trim());
        if (parts.length >= 2) {
          const fCode = parts[0].replace(/[`*]/g, '');
          const fDesc = parts[1].replace(/[`*]/g, '');
          const optStr = parts[2] ? parts[2].replace(/[`*]/g, '') : '';

          currentFeature = {
            featureCode: fCode,
            description: fDesc,
            options: []
          };
          features.push(currentFeature);

          if (optStr) {
            parseOptionsInto(currentFeature, optStr);
          }
        }
      } else if (currentFeature && (trimmed.startsWith('•') || trimmed.startsWith('-') || trimmed.startsWith('*'))) {
        parseOptionsInto(currentFeature, trimmed);
      }
    }

    let examplePrompt = '';
    let exampleIntro = '';
    const exMatch = text.match(/(?:📋\s*)?(?:Ejemplo(?: listo para copiar)?|Example(?: ready to copy)?)[\s\S]*?(?=💡\s*Tip|###|$)/i);
    if (exMatch) {
      const exBlock = exMatch[0];
      const promptM = exBlock.match(/((?:Hola,\s*por favor|Hello,\s*please)[\s\S]*?)(?=\n\s*(?:Solo copia|Just copy|💡|Tip|$))/i);
      if (promptM) {
        examplePrompt = promptM[1].trim();
      }
      const introM = exBlock.match(/(?:Si deseas aplicar|If you wish to apply)[\s\S]*?:/i);
      if (introM) {
        exampleIntro = introM[0].trim();
      }
    }

    let tipText = '';
    const tipM = text.match(/(?:💡\s*)?Tip(?: amigable)?[\s\S]*$/i);
    if (tipM) {
      tipText = tipM[0].replace(/^(?:💡\s*)?Tip(?: amigable)?\s*/i, '').trim();
    }

    if (!features || features.length === 0) {
      return null;
    }

    return {
      catalog,
      pricelists,
      features,
      note,
      exampleIntro,
      examplePrompt,
      tipText
    };
  } catch {
    return null;
  }
};

// Parser inteligente para detectar y estructurar respuestas analíticas del catálogo CET
const parseCatalogAnalytics = (text) => {
  if (!text || typeof text !== 'string') return null;

  const isAnalytics =
    (text.includes('Total de Modelos') || text.includes('Total Models') || text.includes('SKU / Modelo') || text.includes('SKU / Model') || text.includes('Precio de Lista Base') || text.includes('Base List Price')) &&
    (text.includes('Primeros') || text.includes('First') || text.includes('Últimos') || text.includes('Ultimos') || text.includes('Last') || text.includes('Top') || text.includes('Productos del Catálogo') || text.includes('Catalog Products') || text.includes('Productos con Precio') || text.includes('Resumen General de Productos') || text.includes('📋'));

  if (!isAnalytics) return null;

  try {
    // 1. Extraer Título y Empresa
    let title = "Catalog Product Exploration";
    let company = "";

    const titleMatch = text.match(/(?:###\s*)?📋\s*([^\n(]+)(?:\(([^)]+)\))?/i);
    if (titleMatch) {
      title = titleMatch[1].replace(/[`*#]/g, '').trim();
      if (titleMatch[2]) company = titleMatch[2].replace(/[`*#]/g, '').trim();
    }

    // 2. Extraer KPIs
    let totalSkus = "";
    const totalMatch = text.match(/(?:Total de Modelos(?: en Cat[aá]logo)?|Total Models(?: in Catalog)?)\s*[*:]+\s*[`*]*([0-9]+(?:\s*[^\n•`*]+)?)/i);
    if (totalMatch) {
      totalSkus = totalMatch[1].replace(/[`*]/g, '').trim();
    }

    let priceRange = "";
    let minPrice = "";
    let maxPrice = "";
    const minM = text.match(/(?:M[ií]nimo|Minimum|Min)\s*[`*]*\$?([0-9,.]+(?:\s*USD)?)[`*]*/i);
    const maxM = text.match(/(?:M[aá]ximo|Maximum|Max)\s*[`*]*\$?([0-9,.]+(?:\s*USD)?)[`*]*/i);
    if (minM) minPrice = minM[1].includes('$') ? minM[1] : `$${minM[1]}`;
    if (maxM) maxPrice = maxM[1].includes('$') ? maxM[1] : `$${maxM[1]}`;
    if (minPrice && !minPrice.includes('USD')) minPrice += ' USD';
    if (maxPrice && !maxPrice.includes('USD')) maxPrice += ' USD';
    if (minPrice && maxPrice) {
      priceRange = `${minPrice} — ${maxPrice}`;
    }

    let avgPrice = "";
    const avgM = text.match(/(?:Precio de Lista Promedio|Average List Price)\s*[*:]+\s*[`*]*\$?([0-9,.]+(?:\s*USD)?)[`*]*/i);
    if (avgM) {
      avgPrice = avgM[1].includes('$') ? avgM[1] : `$${avgM[1]}`;
      if (!avgPrice.includes('USD')) avgPrice += ' USD';
    }

    let filterBadge = "";
    const filterM = text.match(/(?:Filtro Aplicado|Applied Filter)\s*[*:]+\s*[`*]*([^\n`*•]+)[`*]*/i);
    if (filterM) {
      filterBadge = filterM[1].replace(/[`*]/g, '').trim();
    }

    // 3. Extraer Productos
    const products = [];
    const lines = text.split('\n');
    let inTable = false;

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      if (trimmed.includes('SKU / Modelo') || trimmed.includes('SKU / Model') || (trimmed.startsWith('#') && trimmed.includes('SKU'))) {
        inTable = true;
        continue;
      }
      if (trimmed.includes('---')) continue;
      if (trimmed.startsWith('💡') || trimmed.toLowerCase().startsWith('nota:') || trimmed.toLowerCase().startsWith('note:')) {
        inTable = false;
        continue;
      }

      if (inTable) {
        let cols = [];
        if (trimmed.includes('\t')) {
          cols = trimmed.split('\t').map(c => c.trim());
        } else if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
          cols = trimmed.split('|').slice(1, -1).map(c => c.trim());
        }

        if (cols.length >= 4) {
          const idx = cols[0].replace(/[`*]/g, '').trim();
          const sku = cols[1].replace(/[`*]/g, '').trim();
          const desc = cols[2].replace(/[`*]/g, '').trim();
          let price = cols[3].replace(/[`*]/g, '').trim();
          if (price && !price.startsWith('$')) price = `$${price}`;
          const feat = cols[4] ? cols[4].replace(/[`*]/g, '').trim() : 'Standard Base';

          if (sku && sku !== 'SKU / Modelo' && sku !== 'SKU / Model') {
            products.push({
              index: idx,
              sku,
              description: desc,
              price,
              features: feat
            });
          }
        }
      }
    }

    // 4. Extraer Tip / Sugerencia
    let tipText = "";
    const tipM = text.match(/💡\s*\*?(?:Puedes indicarme[^:\n]*:)?([^\n*]+(?:\n[^\n*]+)*)\*?/i);
    if (tipM) {
      tipText = tipM[0].replace(/💡\s*\*?/g, '').replace(/\*?$/g, '').trim();
    }

    // 5. Sugerencias interactivas
    const suggestions = [];
    const isFirstN = title.toLowerCase().includes('primeros') || title.toLowerCase().includes('first') || (filterBadge && (filterBadge.toLowerCase().includes('posición 1') || filterBadge.toLowerCase().includes('position 1')));
    if (isFirstN) {
      suggestions.push({
        label: 'View next 5',
        command: 'show the next 5 products in the catalog'
      });
    }
    suggestions.push({
      label: 'Most expensive',
      command: 'show the 5 most expensive products in the catalog'
    });
    suggestions.push({
      label: 'Most affordable',
      command: 'show the 5 most affordable products in the catalog'
    });
    if (products.length > 0 && products[0].sku) {
      suggestions.push({
        label: `Options for ${products[0].sku}`,
        command: `inspect options for model ${products[0].sku}`
      });
    }

    return {
      title,
      company: company || 'XML Catalog',
      totalSkus: totalSkus || `${products.length} SKUs`,
      priceRange,
      minPrice,
      maxPrice,
      avgPrice,
      filterBadge: filterBadge || `${products.length} products shown`,
      products,
      tipText,
      suggestions
    };
  } catch {
    return null;
  }
};

const BotMessage = React.memo(({ text, inspectionReport, catalogData, onCommandSelect, isDarkMode = true }) => {
  const cleanText = useMemo(() => stripEmojis(text), [text]);

  // 1. Detectar si el texto corresponde a una ficha técnica / inspección de producto
  const productInspection = useMemo(() => {
    return parseProductInspection(cleanText, inspectionReport);
  }, [cleanText, inspectionReport]);

  // 2. Detectar si el texto corresponde a un resumen de catálogo / características con recargo
  const catalogSummary = useMemo(() => {
    return parseCatalogSummary(cleanText, catalogData);
  }, [cleanText, catalogData]);

  // 3. Detectar si el texto corresponde a analítica de catálogo / exploración de productos
  const catalogAnalytics = useMemo(() => {
    return parseCatalogAnalytics(cleanText);
  }, [cleanText]);

  const processedText = useMemo(() => {
    if (!cleanText) return "";
    let finalStr = cleanText;
    if (cleanText.includes('\t') && !cleanText.includes('|---')) {
      const lines = cleanText.split('\n');
      let inTable = false;
      let newText = [];
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (line.includes('\t')) {
          const cols = line.split('\t').map(c => c.trim().replace(/\|/g, '-'));
          const mdRow = '| ' + cols.join(' | ') + ' |';
          if (!inTable) {
            inTable = true;
            newText.push(mdRow);
            newText.push('|' + cols.map(() => '---|').join(''));
          } else {
            newText.push(mdRow);
          }
        } else if (inTable && (line.trim().startsWith('•') || line.trim().startsWith('-') || line.trim().startsWith('*'))) {
          // Continuación de celda en la fila anterior (ej. lista de viñetas en la última columna)
          if (newText.length > 0) {
            const lastIdx = newText.length - 1;
            newText[lastIdx] = newText[lastIdx].replace(/\s*\|\s*$/, ' <br> ' + line.trim() + ' |');
          }
        } else {
          inTable = false;
          newText.push(line);
        }
      }
      finalStr = newText.join('\n');
    }
    return finalStr;
  }, [cleanText]);

  const htmlContent = useMemo(() => {
    let html = "";
    if (typeof processedText === 'string') {
      html = marked.parse(processedText);
    } else {
      html = marked.parse(String(processedText || ""));
    }

    // Inyectar botones interactivos para comandos de barra después del markdown
    const COMMANDS_REGEX = /(\/(?:SaveXMLcet|exportCETcsv|exportExcel|downloadExcel|importBase|saveCatalog|deleteData|executeProcess|injectXML))\b/gi;
    const btnClass = isDarkMode
      ? 'text-zinc-100 hover:text-white font-semibold underline cursor-pointer inline-flex items-center mx-0.5 alysa-cmd-btn bg-transparent p-0 border-none shadow-none'
      : 'text-[#18181b] hover:text-[#27272a] font-semibold hover:underline cursor-pointer inline-flex items-center mx-0.5 alysa-cmd-btn bg-transparent p-0 border-none shadow-none';

    html = html.replace(COMMANDS_REGEX, `<button class="${btnClass}" data-cmd="$1">$1</button>`);
    html = html.replace(/<code[^>]*>(\s*<button[^>]*alysa-cmd-btn[^>]*>.*?<\/button>\s*)<\/code>/gi, '$1');
    html = html.replace(/<pre[^>]*>(\s*<button[^>]*alysa-cmd-btn[^>]*>.*?<\/button>\s*)<\/pre>/gi, '$1');
    html = html.replace(/<pre[^>]*>\s*<code[^>]*>(\s*<button[^>]*alysa-cmd-btn[^>]*>.*?<\/button>\s*)<\/code>\s*<\/pre>/gi, '$1');
    return html;
  }, [processedText, isDarkMode]);

  const innerHtmlObj = useMemo(() => ({ __html: htmlContent }), [htmlContent]);

  const handleClick = useCallback((e) => {
    const btn = e.target.closest('.alysa-cmd-btn');
    if (btn && onCommandSelect) {
      const cmd = btn.getAttribute('data-cmd');
      onCommandSelect(cmd);
    }
  }, [onCommandSelect]);

  if (productInspection) {
    return (
      <ProductInspectionCard
        data={productInspection}
        onCommandSelect={onCommandSelect}
        isDarkMode={isDarkMode}
      />
    );
  }

  if (catalogSummary) {
    return (
      <CatalogSummaryCard
        data={catalogSummary}
        onCommandSelect={onCommandSelect}
        isDarkMode={isDarkMode}
      />
    );
  }

  if (catalogAnalytics) {
    return (
      <CatalogAnalyticsCard
        data={catalogAnalytics}
        onCommandSelect={onCommandSelect}
        isDarkMode={isDarkMode}
      />
    );
  }

  return (
    <div
      onClick={handleClick}
      className={`alysa-markdown-flow text-sm font-sans flex flex-col gap-2 w-full max-w-full min-w-0 overflow-visible ${isDarkMode
        ? `text-zinc-100 
             [&_p]:text-zinc-100 [&_p]:leading-relaxed [&_p]:my-1.5
             [&_strong]:text-white [&_strong]:font-bold
             [&_h1]:text-lg [&_h1]:font-bold [&_h1]:text-white [&_h1]:mt-4 [&_h1]:mb-2 [&_h1]:tracking-tight
             [&_h2]:text-base [&_h2]:font-bold [&_h2]:text-white [&_h2]:mt-3.5 [&_h2]:mb-2 [&_h2]:tracking-tight
             [&_h3]:text-[14px] [&_h3]:font-bold [&_h3]:text-zinc-100 [&_h3]:mt-3 [&_h3]:mb-1.5 [&_h3]:tracking-tight
             [&_h4]:text-[13px] [&_h4]:font-semibold [&_h4]:text-zinc-200 [&_h4]:mt-2.5 [&_h4]:mb-1
             [&_ul]:my-2 [&_ul]:space-y-1 [&_ul]:pl-5 [&_ul]:list-disc
             [&_ol]:my-2 [&_ol]:space-y-1 [&_ol]:pl-5 [&_ol]:list-decimal
             [&_li]:text-zinc-200 [&_li]:text-[13px] [&_li]:leading-relaxed
             [&_a]:text-blue-400 [&_a]:underline hover:[&_a]:text-blue-300
             [&_code]:font-mono [&_code]:text-[11.5px] [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:rounded [&_code]:bg-white/10 [&_code]:text-white [&_code]:border [&_code]:border-white/15
             [&_.alysa-code-wrapper]:bg-[#09090b]/80 [&_.alysa-code-wrapper]:border-white/10
             [&_pre]:bg-transparent [&_pre]:p-0 [&_pre]:my-0 [&_pre]:overflow-x-auto [&_pre]:text-zinc-200
             [&_blockquote]:border-white/30 [&_blockquote]:bg-white/[0.03] [&_blockquote]:text-zinc-300
             [&_hr]:border-white/10 [&_hr]:my-3
             [&_.alysa-table-wrapper]:border-white/10 [&_.alysa-table-wrapper]:bg-[#09090b]/70 [&_.alysa-table-wrapper]:backdrop-blur-md [&_.alysa-table-wrapper]:shadow-lg
             [&_table]:w-max [&_table]:min-w-full [&_table]:border-collapse [&_table]:text-zinc-200
             [&_thead]:bg-white/[0.06] [&_thead]:border-b [&_thead]:border-white/10 [&_thead]:text-zinc-300
             [&_th]:px-3.5 [&_th]:py-2.5 [&_th]:text-left [&_th]:text-[11px] [&_th]:font-bold [&_th]:uppercase [&_th]:tracking-wider [&_th]:text-zinc-300 [&_th]:border-b [&_th]:border-white/10 [&_th]:whitespace-nowrap
             [&_tbody]:divide-y [&_tbody]:divide-white/[0.06]
             [&_td]:px-3.5 [&_td]:py-2.5 [&_td]:text-xs [&_td]:text-zinc-300 [&_td]:border-b [&_td]:border-white/[0.05] [&_td]:whitespace-nowrap
             [&_tr:last-child_td]:border-b-0
             [&_tbody_tr]:transition-colors hover:[&_tbody_tr]:bg-white/[0.04]`
        : `text-gray-800
             [&_p]:text-gray-800 [&_p]:leading-relaxed [&_p]:my-1.5
             [&_strong]:text-gray-900 [&_strong]:font-bold
             [&_h1]:text-lg [&_h1]:font-bold [&_h1]:text-gray-900 [&_h1]:mt-4 [&_h1]:mb-2
             [&_h2]:text-base [&_h2]:font-bold [&_h2]:text-gray-900 [&_h2]:mt-3.5 [&_h2]:mb-2
             [&_h3]:text-[14px] [&_h3]:font-bold [&_h3]:text-gray-900 [&_h3]:mt-3 [&_h3]:mb-1.5
             [&_h4]:text-[13px] [&_h4]:font-semibold [&_h4]:text-gray-900 [&_h4]:mt-2.5 [&_h4]:mb-1
             [&_ul]:my-2 [&_ul]:space-y-1 [&_ul]:pl-5 [&_ul]:list-disc
             [&_ol]:my-2 [&_ol]:space-y-1 [&_ol]:pl-5 [&_ol]:list-decimal
             [&_li]:text-gray-700 [&_li]:text-[13px] [&_li]:leading-relaxed
             [&_a]:text-blue-600 [&_a]:underline hover:[&_a]:text-blue-700
             [&_code]:font-mono [&_code]:text-[11.5px] [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:rounded [&_code]:bg-slate-100 [&_code]:text-slate-900 [&_code]:border [&_code]:border-slate-200
             [&_.alysa-code-wrapper]:bg-slate-50 [&_.alysa-code-wrapper]:border-slate-200
             [&_pre]:bg-transparent [&_pre]:p-0 [&_pre]:my-0 [&_pre]:overflow-x-auto [&_pre]:text-slate-800
             [&_blockquote]:border-slate-300 [&_blockquote]:bg-slate-50 [&_blockquote]:text-slate-700
             [&_hr]:border-slate-200 [&_hr]:my-3
             [&_.alysa-table-wrapper]:border-slate-200 [&_.alysa-table-wrapper]:bg-white/95 [&_.alysa-table-wrapper]:shadow-xs
             [&_table]:w-max [&_table]:min-w-full [&_table]:border-collapse [&_table]:text-slate-800
             [&_thead]:bg-slate-100 [&_thead]:border-b [&_thead]:border-slate-200 [&_thead]:text-slate-700
             [&_th]:px-3.5 [&_th]:py-2.5 [&_th]:text-left [&_th]:text-[11px] [&_th]:font-bold [&_th]:uppercase [&_th]:tracking-wider [&_th]:text-slate-700 [&_th]:border-b [&_th]:border-slate-200 [&_th]:whitespace-nowrap
             [&_tbody]:divide-y [&_tbody]:divide-slate-100
             [&_td]:px-3.5 [&_td]:py-2.5 [&_td]:text-xs [&_td]:text-slate-700 [&_td]:border-b [&_td]:border-slate-100 [&_td]:whitespace-nowrap
             [&_tr:last-child_td]:border-b-0
             [&_tbody_tr]:transition-colors hover:[&_tbody_tr]:bg-slate-50`
        }`}
      dangerouslySetInnerHTML={innerHtmlObj}
    />
  );
}, (prevProps, nextProps) => (
  prevProps.text === nextProps.text &&
  prevProps.isDarkMode === nextProps.isDarkMode &&
  prevProps.inspectionReport === nextProps.inspectionReport &&
  prevProps.catalogData === nextProps.catalogData
));
BotMessage.displayName = "BotMessage";

export default function TeamsAgentChat({ currentSection, renderTool, onOpenToolPanel, isDarkMode = true }) {
  const [selectedAgent] = useState({ agent_name: "Alysa", role: "AI Engine" });

  const getInitialPhase = () => {
    if (typeof window !== 'undefined') {
      const stored = localStorage.getItem('alysa_phase_' + window.location.pathname.split('/')[1]);
      if (stored) return parseInt(stored, 10);
    }
    return 1;
  };
  const [unlockedPhase, setUnlockedPhase] = useState(getInitialPhase);

  const updatePhase = (newPhase) => {
    setUnlockedPhase(newPhase);
    if (typeof window !== 'undefined') {
      localStorage.setItem('alysa_phase_' + window.location.pathname.split('/')[1], newPhase);
    }
  };

  const userIdRef = useRef(null);

  useEffect(() => {
    let deferredTimer = null;
    const checkDbPhase = async () => {
      try {
        // 0. Cachear user_id localmente desde sesión activa (0ms de red al enviar mensajes)
        supabase.auth.getSession().then(({ data: sData }) => {
          if (sData?.session?.user?.id) {
            userIdRef.current = sData.session.user.id;
          }
        }).catch(() => { });

        const modName = (typeof window !== 'undefined' && window.location.pathname.split('/')[1]) || 'xml-pipeline';
        const tableName = 'ClientsSERVEX_General_Procces';
        const tenantKey = await getActiveTenantKey();

        // 1. Consulta ultraligera de metadatos (< 2 KB) exclusiva para el usuario/tenant actual
        const { data: meta } = await supabase
          .from(tableName)
          .select('id, file_name, xml_name, xml_structure_context, audit_summary_markdown1')
          .eq('company_name', tenantKey)
          .maybeSingle();

        if (!meta) {
          setUnlockedPhase(1);
          localStorage.setItem('alysa_phase_' + modName, 1);
          // Montar de inmediato el registro base en Supabase para este usuario
          ensureGeneralProcessBaseRecord(tenantKey).catch(() => { });
          return;
        }

        const fname = meta.file_name || meta.xml_name || meta.xml_structure_context?.file_name;
        if (fname) {
          setActiveCatalogName(fname);
          activeCatalogRef.current = fname;
        }

        const hasAuditMd = !!(meta.audit_summary_markdown1 && String(meta.audit_summary_markdown1).trim());
        const hasStructXml = !!(fname || meta.xml_structure_context);

        if (hasAuditMd) {
          setUnlockedPhase(4);
          localStorage.setItem('alysa_phase_' + modName, 4);
        } else if (hasStructXml) {
          setUnlockedPhase(prev => (prev < 2 ? 2 : prev));
        } else {
          setUnlockedPhase(1);
          localStorage.setItem('alysa_phase_' + modName, 1);
          return;
        }

        // 2. Diferir la descarga de columnas pesadas (MBs de XML/CSV) para dejar 100% libre el canal de la primera consulta al modelo
        deferredTimer = setTimeout(async () => {
          try {
            const { data } = await supabase
              .from(tableName)
              .select('xml_raw, XM_CET_import, csv_raw, csv_new_raw, xml_actualizer_raw')
              .eq('id', meta.id)
              .maybeSingle();

            if (data) {
              const localCsvBase = typeof window !== 'undefined' ? sessionStorage.getItem('csv_raw') : null;
              const localCsvNew = typeof window !== 'undefined' ? sessionStorage.getItem('csv_new_raw') : null;

              if (data.csv_raw && String(data.csv_raw).trim()) {
                setDbCsvRaw(data.csv_raw);
              } else if (localCsvBase && localCsvBase.trim()) {
                setDbCsvRaw(localCsvBase);
              }
              if (data.csv_new_raw && String(data.csv_new_raw).trim()) {
                setDbCsvNewRaw(data.csv_new_raw);
              } else if (localCsvNew && localCsvNew.trim()) {
                setDbCsvNewRaw(localCsvNew);
              }
              const rawXml = (data.XM_CET_import && String(data.XM_CET_import).trim()) || (data.xml_raw && String(data.xml_raw).trim());
              if (rawXml) {
                setDbXmlRaw(rawXml);
              }

              const hasXml = !!((data.xml_raw && String(data.xml_raw).trim()) || (data.XM_CET_import && String(data.XM_CET_import).trim()) || hasStructXml);
              const hasCsvBase = !!((data.csv_raw && String(data.csv_raw).trim()) || (localCsvBase && localCsvBase.trim()));
              const hasCsvNew = !!((data.csv_new_raw && String(data.csv_new_raw).trim()) || (localCsvNew && localCsvNew.trim()));
              const hasFinalXml = !!((data.xml_actualizer_raw && String(data.xml_actualizer_raw).trim()) || hasAuditMd);

              if (hasFinalXml) {
                setUnlockedPhase(4);
                localStorage.setItem('alysa_phase_' + modName, 4);
              } else if (hasXml && hasCsvBase && hasCsvNew) {
                setUnlockedPhase(3);
                localStorage.setItem('alysa_phase_' + modName, 3);
              } else if (hasXml) {
                setUnlockedPhase(2);
                localStorage.setItem('alysa_phase_' + modName, 2);
              } else {
                setUnlockedPhase(1);
                localStorage.setItem('alysa_phase_' + modName, 1);
              }
            }
          } catch (_) { }
        }, 1200);
      } catch (err) {
        console.error("Error validando la fase en DB:", err);
      }
    };
    checkDbPhase();
    return () => {
      if (deferredTimer) clearTimeout(deferredTimer);
    };
  }, []);

  const [dbCsvRaw, setDbCsvRaw] = useState(null);
  const [dbXmlRaw, setDbXmlRaw] = useState(null);

  // Sincronización en tiempo real al modificarse o generarse la matriz Excel/CSV
  useEffect(() => {
    const handleMatrixUpdate = (e) => {
      const { csvRaw } = e.detail || {};
      if (csvRaw) {
        setDbCsvRaw(csvRaw);
      }
    };
    window.addEventListener('catalogMatrixUpdated', handleMatrixUpdate);
    return () => window.removeEventListener('catalogMatrixUpdated', handleMatrixUpdate);
  }, []);

  const [dbCsvNewRaw, setDbCsvNewRaw] = useState(null);

  // Sincronización en tiempo real al cargarse el CSV actualizado (csv_new_raw)
  useEffect(() => {
    const handleCsvNewUpdate = (e) => {
      const { csvNewRaw } = e.detail || {};
      if (csvNewRaw) {
        setDbCsvNewRaw(csvNewRaw);
      }
    };
    window.addEventListener('catalogCsvNewUpdated', handleCsvNewUpdate);
    return () => window.removeEventListener('catalogCsvNewUpdated', handleCsvNewUpdate);
  }, []);

  // Sincronización inmediata al montar otro catálogo o limpiar el espacio de trabajo (Menú Lateral / Biblioteca)
  useEffect(() => {
    const handleActiveCatalogChanged = async (e) => {
      try {
        const { fileName, chatHistory, isNewEmptyWorkspace, skipChatHydration } = e.detail || {};
        if (typeof window !== 'undefined') {
          try {
            delete window.__LATEST_CERTIFIED_XML__;
          } catch (_) { }
        }

        const modName = (typeof window !== 'undefined' && window.location.pathname.split('/')[1]) || 'xml-pipeline';

        setDbCsvRaw(null);
        setDbCsvNewRaw(null);
        setDbXmlRaw(null);
        setReadyToExecuteModal(null);

        if (isNewEmptyWorkspace) {
          setActiveCatalogName('');
          activeCatalogRef.current = '';
          lastComparisonReportRef.current = null;
          pendingComparisonDataRef.current = null;
          setUnlockedPhase(1);
          try {
            localStorage.setItem('alysa_phase_' + modName, '1');
          } catch (_) { }
          return;
        }

        if (fileName) {
          setActiveCatalogName(fileName);
          activeCatalogRef.current = fileName;
        }

        if (!skipChatHydration && Array.isArray(chatHistory)) {
          isHydratingSessionRef.current = true;
          setMessages(chatHistory);
          setTimeout(() => {
            isHydratingSessionRef.current = false;
          }, 250);
        }

        const tenantKey = await getActiveTenantKey();
        const { data } = await supabase
          .from('ClientsSERVEX_General_Procces')
          .select('file_name, xml_name, xml_raw, XM_CET_import, csv_raw, csv_new_raw, csv_edit_raw, xml_actualizer_raw, audit_summary_markdown1')
          .eq('company_name', tenantKey)
          .order('id', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (!data) return;
        const resolvedName = data.file_name || data.xml_name || fileName;
        if (resolvedName) {
          setActiveCatalogName(resolvedName);
          activeCatalogRef.current = resolvedName;
        }
        if (data.csv_raw && String(data.csv_raw).trim()) setDbCsvRaw(data.csv_raw);
        const editOrNew = (data.csv_new_raw && String(data.csv_new_raw).trim()) || (data.csv_edit_raw && String(data.csv_edit_raw).trim());
        if (editOrNew) setDbCsvNewRaw(editOrNew);
        const rawXml = (data.XM_CET_import && String(data.XM_CET_import).trim()) || (data.xml_raw && String(data.xml_raw).trim());
        if (rawXml) setDbXmlRaw(rawXml);

        const nextPhase =
          (data.xml_actualizer_raw && String(data.xml_actualizer_raw).trim()) || (data.audit_summary_markdown1 && String(data.audit_summary_markdown1).trim())
            ? 4
            : rawXml && editOrNew
              ? 3
              : rawXml
                ? 2
                : 1;
        setUnlockedPhase(nextPhase);
        localStorage.setItem('alysa_phase_' + modName, nextPhase);
      } catch (err) {
        console.warn('Advertencia refrescando catálogo activo en AI_contact:', err);
      }
    };

    window.addEventListener('activeCatalogChanged', handleActiveCatalogChanged);
    return () => window.removeEventListener('activeCatalogChanged', handleActiveCatalogChanged);
  }, []);

  useEffect(() => {
    const handleEditorCompare = (e) => {
      const { csvRaw, csvEditRaw } = e.detail || {};
      if (csvRaw) {
        setDbCsvRaw(csvRaw);
        try {
          sessionStorage.setItem('csv_raw', csvRaw);
        } catch (_) { }
      }
      if (csvEditRaw) {
        setDbCsvNewRaw(csvEditRaw);
        try {
          sessionStorage.setItem('csv_edit_raw', csvEditRaw);
          sessionStorage.setItem('csv_new_raw', csvEditRaw);
        } catch (_) { }
      }
      if (unlockedPhase < 3) updatePhase(3);
      setTimeout(() => {
        if (sendMessageRef.current) {
          sendMessageRef.current('/executeProcess');
        }
      }, 150);
    };
    window.addEventListener('executeComparisonFromEditor', handleEditorCompare);
    return () => window.removeEventListener('executeComparisonFromEditor', handleEditorCompare);
  }, [unlockedPhase]);

  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [context, setContext] = useState('Servex US');
  const [activeCatalogName, setActiveCatalogName] = useState('General Process.xml');
  const activeCatalogRef = useRef('General Process.xml');
  const [showSlashMenu, setShowSlashMenu] = useState(false);
  const [expandedCategory, setExpandedCategory] = useState(null);
  const [isInjectingXml, setIsInjectingXml] = useState(false);
  const [downloadingAuditPdfId, setDownloadingAuditPdfId] = useState(null);
  const [downloadingExcelId, setDownloadingExcelId] = useState(null);
  const [exportingCsvId, setExportingCsvId] = useState(null);
  const pendingComparisonDataRef = useRef(null);
  const lastComparisonReportRef = useRef(null);

  // Estados de Guía IA, Modal de ejecución automática (/executeProcess) y Micrófono STT
  const [showAiGuideModal, setShowAiGuideModal] = useState(false);
  const [readyToExecuteModal, setReadyToExecuteModal] = useState(null);
  const [guideSearch, setGuideSearch] = useState("");
  const [guideCategory, setGuideCategory] = useState("all");
  const [isRecording, setIsRecording] = useState(false);

  const recognitionRef = useRef(null);
  const ignoreSpeechRef = useRef(false);
  const speechBaseTextRef = useRef("");
  const currentTranscriptRef = useRef("");

  const inputRef = useRef(null);
  const scrollContainerRef = useRef(null);
  const messagesEndRef = useRef(null);
  const xmlFileInputRef = useRef(null);

  const [isCommitting, setIsCommitting] = useState(false);
  const [isUploadingXml, setIsUploadingXml] = useState(false);
  const [dragActiveXml, setDragActiveXml] = useState(false);

  const apiURL =
    process.env.NEXT_PUBLIC_API_URL ||
    process.env.NEXT_PUBLIC_BACKEND_URL ||
    'https://servex-ai-back.onrender.com';

  // Listener para el botón "Guía IA" ubicado en el header de page.jsx
  useEffect(() => {
    const handleOpenAiGuide = () => setShowAiGuideModal(true);
    window.addEventListener('openAiGuide', handleOpenAiGuide);
    return () => window.removeEventListener('openAiGuide', handleOpenAiGuide);
  }, []);

  useEffect(() => {
    if (!readyToExecuteModal) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setReadyToExecuteModal(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [readyToExecuteModal]);

  const handleConfirmExecuteProcess = () => {
    setReadyToExecuteModal(null);
    setTimeout(() => {
      if (sendMessageRef.current) {
        sendMessageRef.current('/executeProcess');
      }
    }, 80);
  };

  // Filtro de preguntas de la Guía IA
  const filteredGuideQuestions = useMemo(() => {
    return AI_GUIDE_QUESTIONS.filter(item => {
      const matchesCat = guideCategory === "all" || item.category === guideCategory;
      const matchesSearch = !guideSearch.trim() ||
        item.q.toLowerCase().includes(guideSearch.toLowerCase()) ||
        item.desc.toLowerCase().includes(guideSearch.toLowerCase()) ||
        item.tag.toLowerCase().includes(guideSearch.toLowerCase());
      return matchesCat && matchesSearch;
    });
  }, [guideCategory, guideSearch]);

  // Listener de mensajes globales y pasos de importación
  useEffect(() => {
    const handleGlobalMessage = (e) => {
      const { from, text, toolId } = e.detail;
      setMessages(prev => [...prev, { from, text, toolId, isNew: true, time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }]);
      setTimeout(() => {
        if (messagesEndRef.current) {
          messagesEndRef.current.scrollIntoView({ behavior: 'smooth' });
        }
      }, 100);
      setTimeout(() => {
        if (messagesEndRef.current) {
          messagesEndRef.current.scrollIntoView({ behavior: 'smooth' });
        }
      }, 350);
    };
    window.addEventListener('globalChatMessage', handleGlobalMessage);

    const handleGeneralImportStep = (e) => {
      const { step } = e.detail;
      if (step === 'csv_base') {
        setMessages(prev => [
          ...prev,
          { from: 'bot', text: 'XML saved successfully. Base CSV is already registered in the system. Now, please upload the Updated CSV file.', isNew: true, time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) },
          { from: 'tool', toolId: 'incert_wbs_csv_new' }
        ]);
      } else if (step === 'csv_new') {
        setMessages(prev => [
          ...prev,
          { from: 'bot', text: 'Base CSV saved successfully. Finally, please upload the Updated CSV file.', isNew: true, time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) },
          { from: 'tool', toolId: 'incert_wbs_csv_new' }
        ]);
      } else if (step === 'done') {
        const { fileName, skipDefaultDoneMsg } = e.detail || {};
        if (!skipDefaultDoneMsg) {
          setMessages(prev => [
            ...prev,
            {
              from: 'bot',
              text: fileName
                ? `Price matrix \`${fileName}\` validated and saved. Ready to run **/executeProcess**.`
                : 'Price matrix validated and saved. Ready to run **/executeProcess**.',
              isNew: true,
              time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            }
          ]);
        }
        updatePhase(3);
        setReadyToExecuteModal({
          fileName: fileName || '',
          catalogName: activeCatalogRef.current || ''
        });
      }
      setTimeout(() => scrollToBottom(true), 100);
    };
    window.addEventListener('wbsImportStep', handleGeneralImportStep);

    return () => {
      window.removeEventListener('globalChatMessage', handleGlobalMessage);
      window.removeEventListener('wbsImportStep', handleGeneralImportStep);
    };
  }, []);

  // Restaurar cualquier conversación guardada al seleccionarla desde el Menú Lateral (estilo Gemini)
  const isHydratingSessionRef = useRef(false);
  useEffect(() => {
    const handleLoadChatSession = (e) => {
      const { messages: loadedMsgs, catalogName: loadedCat } = e.detail || {};
      isHydratingSessionRef.current = true;
      const safeMsgs = Array.isArray(loadedMsgs) ? loadedMsgs : [];
      setMessages(safeMsgs);
      const nextCat = loadedCat ? String(loadedCat) : '';
      setActiveCatalogName(nextCat);
      activeCatalogRef.current = nextCat;
      // Restaurar referencias de reporte comparativo si existen en el chat cargado
      lastComparisonReportRef.current = null;
      pendingComparisonDataRef.current = null;
      for (let i = safeMsgs.length - 1; i >= 0; i--) {
        if (safeMsgs[i]?.comparisonReport) {
          lastComparisonReportRef.current = safeMsgs[i].comparisonReport;
          if (!safeMsgs[i].isXmlInjected) {
            pendingComparisonDataRef.current = safeMsgs[i].comparisonReport;
          }
          break;
        }
      }
      setTimeout(() => {
        isHydratingSessionRef.current = false;
      }, 250);
    };
    window.addEventListener('loadChatSession', handleLoadChatSession);
    return () => window.removeEventListener('loadChatSession', handleLoadChatSession);
  }, []);

  // Carga de historial desde ClientsSERVEX_Chat_Sessions + ClientsSERVEX_Chat_Messages y precalentamiento único
  useEffect(() => {
    let isCancelled = false;
    let hasHydratedHistory = false;
    const tKey = getActiveTenantKeySync();
    // 0. Disparo único de precalentamiento (warmup) del backend y Groq
    const warmupHeaders = getAuthHeaders();
    fetch(`${apiURL}/api/v1/${encodeURIComponent(tKey)}/agent/warmup`, { method: 'POST', headers: warmupHeaders }).catch(() => null);

    const fetchHistory = async () => {
      if (isCancelled || hasHydratedHistory) return;
      try {
        const resolvedKey = await getActiveTenantKey();
        const { history: dbHistory, catalogName: dbCat, historyId: sessionHistoryId } = await loadGeneralProcessChat();
        if (isCancelled) return;

        if (Array.isArray(dbHistory) && dbHistory.length > 0) {
          hasHydratedHistory = true;
          isHydratingSessionRef.current = true;
          setMessages(dbHistory);
          if (dbCat) {
            setActiveCatalogName(dbCat);
            activeCatalogRef.current = dbCat;
          }
          // Restaurar referencias de reporte comparativo si existen en el historial cargado
          lastComparisonReportRef.current = null;
          pendingComparisonDataRef.current = null;
          for (let i = dbHistory.length - 1; i >= 0; i--) {
            if (dbHistory[i]?.comparisonReport) {
              lastComparisonReportRef.current = dbHistory[i].comparisonReport;
              if (!dbHistory[i].isXmlInjected) {
                pendingComparisonDataRef.current = dbHistory[i].comparisonReport;
              }
              break;
            }
          }
          setTimeout(() => {
            isHydratingSessionRef.current = false;
          }, 250);

          // Si la sesión restaurada tiene un proceso histórico vinculado distinto al montado actualmente, sincronizar mesa de trabajo
          const activeHistId = getActiveProcessHistoryIdSync();
          if (sessionHistoryId && Number(activeHistId) !== Number(sessionHistoryId)) {
            restoreProcessHistoryToWorkspace(sessionHistoryId, {
              targetView: 'chat',
              skipChatHydration: true
            }).catch(() => { });
          }
          return;
        }

        // Asegurar registro base de la mesa de trabajo si aún no existe
        ensureGeneralProcessBaseRecord(resolvedKey).catch(() => { });
      } catch (e) {
        // Silenciosamente ignorar si el backend está offline
      }
    };
    fetchHistory();

    // Si tras refrescar (F5) la sesión de Supabase Auth termina de hidratarse unos ms después, recuperar el historial
    const { data: authSub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!isCancelled && !hasHydratedHistory && session?.user?.id) {
        fetchHistory();
      }
    });

    return () => {
      isCancelled = true;
      authSub?.subscription?.unsubscribe?.();
    };
  }, [apiURL]);

  useEffect(() => { inputRef.current?.focus(); }, []);

  // Soporte universal de Drag-to-Scroll (arrastrar con el mouse hacia izquierda/derecha) y Wheel-X en todas las tablas del chat
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    let activeEl = null;
    let isDown = false;
    let startX = 0;
    let scrollLeft = 0;

    const handleMouseDown = (e) => {
      if (e.button !== 0) return;
      if (e.target.closest('button, a, input, textarea, select')) return;
      const scrollable = e.target.closest('.alysa-x-scroll, .alysa-table-wrapper, .custom-scrollbar');
      if (!scrollable || scrollable.scrollWidth <= scrollable.clientWidth) return;

      activeEl = scrollable;
      isDown = true;
      startX = e.pageX - scrollable.offsetLeft;
      scrollLeft = scrollable.scrollLeft;
    };

    const handleMouseMove = (e) => {
      if (!isDown || !activeEl) return;
      const x = e.pageX - activeEl.offsetLeft;
      const walk = (x - startX) * 1.35;
      if (Math.abs(walk) > 5) {
        activeEl.scrollLeft = scrollLeft - walk;
      }
    };

    const handleMouseUp = () => {
      isDown = false;
      activeEl = null;
    };

    const handleWheel = (e) => {
      const scrollable = e.target.closest('.alysa-x-scroll, .alysa-table-wrapper, .custom-scrollbar');
      if (!scrollable || scrollable.scrollWidth <= scrollable.clientWidth) return;
      const hasVerticalOverflow = scrollable.scrollHeight > scrollable.clientHeight + 4;
      // Si el usuario usa Shift+Rueda, o si la tabla solo tiene scroll horizontal (sin scroll vertical interno), convertir rueda vertical en scroll horizontal suave
      if (e.shiftKey || (!hasVerticalOverflow && Math.abs(e.deltaY) > Math.abs(e.deltaX))) {
        const atLeft = scrollable.scrollLeft <= 0 && e.deltaY < 0;
        const atRight = scrollable.scrollLeft + scrollable.clientWidth >= scrollable.scrollWidth - 1 && e.deltaY > 0;
        if (!atLeft && !atRight) {
          e.preventDefault();
          scrollable.scrollLeft += e.deltaY;
        }
      }
    };

    container.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    container.addEventListener('wheel', handleWheel, { passive: false });

    return () => {
      container.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      container.removeEventListener('wheel', handleWheel);
    };
  }, []);

  // Cleanup de reconocimiento de voz al desmontar
  useEffect(() => {
    return () => {
      ignoreSpeechRef.current = true;
      if (recognitionRef.current) {
        try { recognitionRef.current.abort(); } catch (e) { }
      }
    };
  }, []);

  // Función STT para grabar voz y transcribir directamente al input
  const toggleRecording = useCallback(() => {
    if (isRecording) {
      if (recognitionRef.current) {
        try { recognitionRef.current.stop(); } catch (e) { }
      }
      setIsRecording(false);
      if (currentTranscriptRef.current) {
        const polished = formatProfessionalSpeechText(currentTranscriptRef.current);
        currentTranscriptRef.current = polished;
        setInput(polished);
      }
      return;
    }

    const SpeechRecognition = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
    if (!SpeechRecognition) {
      alert("Voice recognition is not supported in this browser. Please use Chrome, Edge, or Safari.");
      return;
    }

    try {
      if (recognitionRef.current) {
        try { recognitionRef.current.abort(); } catch (e) { }
      }

      const recognition = new SpeechRecognition();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = typeof navigator !== 'undefined' ? (navigator.language || "en-US") : "en-US";

      ignoreSpeechRef.current = false;
      const initialVal = inputRef.current ? inputRef.current.value : input;
      speechBaseTextRef.current = initialVal ? (initialVal.trim() + " ") : "";
      currentTranscriptRef.current = initialVal || "";

      recognition.onstart = () => {
        setIsRecording(true);
      };

      recognition.onresult = (event) => {
        if (ignoreSpeechRef.current) return;

        let interimTranscript = "";
        let finalTranscript = "";

        for (let i = 0; i < event.results.length; i++) {
          const res = event.results[i];
          if (res.isFinal) {
            finalTranscript += res[0].transcript + " ";
          } else {
            interimTranscript += res[0].transcript;
          }
        }

        if (ignoreSpeechRef.current) return;

        const currentSpoken = (finalTranscript + interimTranscript).trim();
        const newText = speechBaseTextRef.current ? (speechBaseTextRef.current + currentSpoken) : currentSpoken;
        currentTranscriptRef.current = newText;
        setInput(newText);
        if (inputRef.current) {
          inputRef.current.scrollTop = inputRef.current.scrollHeight;
        }
      };

      recognition.onerror = (event) => {
        console.warn("Speech recognition notice:", event.error);
        if (event.error !== "no-speech") {
          setIsRecording(false);
        }
      };

      recognition.onend = () => {
        setIsRecording(false);
        recognitionRef.current = null;
        if (!ignoreSpeechRef.current && currentTranscriptRef.current) {
          const polished = formatProfessionalSpeechText(currentTranscriptRef.current);
          currentTranscriptRef.current = polished;
          setInput(polished);
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch (err) {
      console.error("Speech recognition start error:", err);
      setIsRecording(false);
    }
  }, [isRecording, input]);

  const scrollToBottom = useCallback((immediate = false) => {
    if (scrollContainerRef.current) {
      const { scrollHeight, scrollTop, clientHeight } = scrollContainerRef.current;
      const isNearBottom = scrollHeight - scrollTop - clientHeight < 250;

      // Si el usuario subió haciendo scroll para leer la información, no interrumpir ni forzar abajo
      if (!isNearBottom && !immediate) return;

      scrollContainerRef.current.scrollTo({
        top: scrollHeight,
        behavior: immediate ? "auto" : "smooth"
      });
    }
  }, []);

  useEffect(() => { scrollToBottom(); }, [messages, scrollToBottom]);

  // Persistencia automática de todos los mensajes, reportes, tablas y componentes del chat ante cualquier cambio
  useEffect(() => {
    if (isHydratingSessionRef.current) return;
    if (!Array.isArray(messages) || messages.length === 0) return;
    saveGeneralProcessChat(messages, activeCatalogRef.current || 'General Process.xml');
  }, [messages]);

  const handleInputChange = (e) => {
    const val = e.target.value;
    setInput(val);
    currentTranscriptRef.current = val;
    if (val === "/") {
      setShowSlashMenu(true);
    } else if (showSlashMenu && !val.startsWith("/")) {
      setShowSlashMenu(false);
    }
  };

  const sendMessageRef = useRef(null);

  // ── PASO 2: INYECCIÓN CONTROLADA AL CATÁLOGO XML MAESTRO (/injectXML) ──
  const handleExecuteXmlInjection = useCallback(async (compDataOverride = null) => {
    if (isInjectingXml) return;
    setIsInjectingXml(true);

    let targetCompData = compDataOverride || pendingComparisonDataRef.current || lastComparisonReportRef.current;
    if (!targetCompData && typeof window !== 'undefined') {
      try {
        const stored = sessionStorage.getItem('pending_comparison_changes');
        if (stored) {
          targetCompData = { detected_changes: JSON.parse(stored) };
        }
      } catch (_) { }
    }

    const tenantKey = await getActiveTenantKey();

    if (!targetCompData?.detected_changes?.length && !targetCompData?.added_products?.length && !targetCompData?.deleted_products?.length && !targetCompData?.summary?.new_models_list?.length && !targetCompData?.summary?.deleted_models_list?.length) {
      try {
        const { data: dbRec } = await supabase
          .from('ClientsSERVEX_General_Procces')
          .select('audit_report_json')
          .eq('company_name', tenantKey)
          .order('id', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (dbRec?.audit_report_json) {
          targetCompData = dbRec.audit_report_json;
        }
      } catch (_) { }
    }

    const detectedChangesList = targetCompData?.detected_changes || [];
    const addedModelsList =
      targetCompData?.added_products ||
      targetCompData?.summary?.added_products_detailed ||
      targetCompData?.summary?.new_models_list ||
      [];
    const deletedModelsList =
      targetCompData?.deleted_products ||
      targetCompData?.summary?.deleted_models_list ||
      [];
    const totalLifecycleMods =
      detectedChangesList.length + addedModelsList.length + deletedModelsList.length;

    if (totalLifecycleMods === 0) {
      setMessages(prev => [
        ...prev,
        {
          id: `no-changes-${Date.now()}`,
          from: "bot",
          role: "assistant",
          text: "No pending modifications were found to inject into the master XML catalog. Run **/executeProcess** first to audit the catalog.",
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        }
      ]);
      setIsInjectingXml(false);
      return;
    }

    const startMsgTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setMessages(prev => [
      ...prev,
      {
        id: `injecting-start-${Date.now()}`,
        from: "bot",
        role: "assistant",
        text: `Starting **precise injection of ${totalLifecycleMods} modifications** (${detectedChangesList.length} price/option changes, ${addedModelsList.length} new SKUs, ${deletedModelsList.length} discontinued SKUs) into the original master XML tree... Preserving 100% of the structure, namespaces, and commercial tags.`,
        time: startMsgTime
      }
    ]);

    try {
      // 1. Obtener xml_raw disponible (desde DB o sessionStorage o Storage)
      let xmlRawToSend = dbXmlRaw || (typeof window !== 'undefined' ? (sessionStorage.getItem('xml_raw') || sessionStorage.getItem('XM_CET_import')) : null) || null;

      if (!xmlRawToSend) {
        const { data: xmlRow } = await supabase
          .from('ClientsSERVEX_General_Procces')
          .select('xml_raw, XM_CET_import')
          .eq('company_name', tenantKey)
          .order('id', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (xmlRow) {
          xmlRawToSend = xmlRow.xml_raw || xmlRow.XM_CET_import;
        }
      }

      // Fallback desde ClientsSERVEX_Process_History si xml_raw quedó en la bóveda histórica
      if (!xmlRawToSend) {
        const { data: histRow } = await supabase
          .from('ClientsSERVEX_Process_History')
          .select('xml_raw, XM_CET_import')
          .eq('company_name', tenantKey)
          .order('id', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (histRow) {
          xmlRawToSend = histRow.xml_raw || histRow.XM_CET_import;
        }
      }

      if (!xmlRawToSend) {
        throw new Error("Master XML file ('xml_raw') was not found in the database to inject the modifications. Please make sure you have uploaded the XML catalog.");
      }

      let baseXmlStr = xmlRawToSend;
      if (typeof baseXmlStr === 'string' && (baseXmlStr.startsWith('http://') || baseXmlStr.startsWith('https://') || baseXmlStr.startsWith('[STORAGE_URL]:'))) {
        const cleanUrl = baseXmlStr.replace('[STORAGE_URL]:', '').trim();
        const urlResp = await fetch(cleanUrl);
        if (urlResp.ok) {
          baseXmlStr = await urlResp.text();
        }
      }

      // 2. Obtener csv_new_raw (prioritario) o csv_edit_raw para hidratar atributos completos de nuevos SKUs si existen
      let activeEditedCsvStr =
        dbCsvNewRaw ||
        (typeof window !== 'undefined'
          ? sessionStorage.getItem('csv_new_raw') ||
          sessionStorage.getItem('csv_edit_raw') ||
          localStorage.getItem(`csv_edit_raw_${tenantKey}`)
          : '') ||
        '';

      // 3. Inyección exacta de cambios (Pases 1, 2 y 3) sobre el árbol DOM XML
      const finalUpdatedXml = injectChangesIntoXml(baseXmlStr, detectedChangesList, {
        addedModels: addedModelsList,
        deletedModels: deletedModelsList,
        editedCsvString: activeEditedCsvStr
      });
      const appliedXmlCount = totalLifecycleMods;

      // 4. Pase 4: Certificación de Integridad XSD / CET Pre-Descarga
      const cetCertification = validateCetXmlIntegrity(finalUpdatedXml);

      // 3. Persistencia segura en Supabase: Si es un archivo masivo (> 200KB), se sube a Storage para evitar límite de PostgREST
      let xmlRefToPersist = finalUpdatedXml;
      if (finalUpdatedXml && finalUpdatedXml.length > 200_000) {
        try {
          const fileName = `xml_results/${tenantKey}/xml_actualizer_${Date.now()}.xml`;
          const storageUrl = await uploadToCatalogsStorage(finalUpdatedXml, fileName, 'application/xml');
          if (storageUrl) {
            xmlRefToPersist = `[STORAGE_URL]: ${storageUrl}`;
            console.log('[+] Catálogo masivo guardado en Storage:', storageUrl);
          }
        } catch (storageErr) {
          console.warn('[-] Advertencia subiendo catálogo a Storage, intentando guardado directo:', storageErr);
        }
      }

      await upsertGeneralProcessRecord({
        xml_actualizer_raw: xmlRefToPersist
      }, tenantKey);

      // Checkpoint Hito 3 (No-bloqueante, solo puntero URL en ClientsSERVEX_Process_History)
      saveProcessHistoryCheckpoint(
        {
          company_name: tenantKey,
          current_phase: 4,
          xml_actualizer_raw: xmlRefToPersist
        },
        tenantKey
      ).catch(() => { });

      // 4. Persistencia local segura en memoria viva y sessionStorage (garantiza que el visor muestre siempre el último proceso hecho)
      if (typeof window !== 'undefined') {
        window.__LATEST_CERTIFIED_XML__ = {
          xml: finalUpdatedXml,
          catalogName: (activeCatalogRef.current || 'Catalog').replace(/\.xml$/i, '').trim(),
          isFallback: false,
          timestamp: Date.now()
        };
        try {
          if (finalUpdatedXml.length > 2_500_000) {
            // Guardar referencia ligera para proteger los 5MB de sessionStorage
            sessionStorage.setItem('xml_actualizer_raw', xmlRefToPersist);
          } else {
            sessionStorage.setItem('xml_actualizer_raw', finalUpdatedXml);
          }
        } catch (quotaErr) {
          console.warn('[-] Cuota de sessionStorage excedida (catálogo masivo), conservado en memoria y Supabase:', quotaErr);
          try {
            sessionStorage.setItem('xml_actualizer_raw', xmlRefToPersist);
          } catch (_) { }
        }
        window.dispatchEvent(new CustomEvent('xmlActualizerUpdated', {
          detail: {
            xml: finalUpdatedXml,
            changesCount: appliedXmlCount
          }
        }));
      }

      // 5. Marcar los reportes de mensajes como inyectados
      setMessages(prev =>
        prev.map(m => (m.comparisonReport ? { ...m, isXmlInjected: true } : m))
      );

      if (unlockedPhase < 4) updatePhase(4);

      const successTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const nowTs = Date.now();

      setMessages(prev => {
        // Extraer el resumen de ingestión más reciente de la conversación (si existe) para enriquecer el dossier PDF
        let latestUploadSummary = null;
        for (let i = prev.length - 1; i >= 0; i--) {
          if (prev[i]?.uploadSummary) {
            latestUploadSummary = prev[i].uploadSummary;
            break;
          }
        }

        const resolvedCatalogName =
          latestUploadSummary?.file_name ||
          latestUploadSummary?.xml_name ||
          activeCatalogRef.current ||
          'Catalog.xml';

        const computedCols = getCatalogExcelColumns(
          latestUploadSummary,
          dbCsvRaw || latestUploadSummary?.csv_raw || null,
          baseXmlStr || dbXmlRaw || null
        );
        const matrixColumnsList = Array.isArray(computedCols?.allHeaders) ? computedCols.allHeaders : [];

        const auditPdfPayload = {
          catalog_name: resolvedCatalogName,
          file_size_kb: latestUploadSummary?.file_size_kb ?? null,
          applied_xml_count: appliedXmlCount,
          ingestion_summary: latestUploadSummary
            ? {
              total_products: latestUploadSummary.total_products ?? cetCertification?.totalProducts ?? 0,
              total_features: latestUploadSummary.total_features ?? cetCertification?.totalFeatures ?? 0,
              total_options: latestUploadSummary.total_options ?? cetCertification?.totalOptions ?? 0,
              base_families_count: latestUploadSummary.base_families_count ?? latestUploadSummary.total_features ?? cetCertification?.totalFeatures ?? 0,
            }
            : {
              total_products: cetCertification?.totalProducts ?? 0,
              total_features: cetCertification?.totalFeatures ?? 0,
              total_options: cetCertification?.totalOptions ?? 0,
              base_families_count: cetCertification?.totalFeatures ?? 0,
            },
          matrix_columns: matrixColumnsList,
          base_families: Array.isArray(latestUploadSummary?.base_families)
            ? latestUploadSummary.base_families.slice(0, 12)
            : [],
          sample_product: latestUploadSummary?.sample_product || latestUploadSummary?.product_sample || null,
          comparison_report: targetCompData || null,
          anomalies: targetCompData?.anomalies || [],
          audit_explanation: targetCompData?.ai_audit_explanation || '',
          audit_summary_markdown1: targetCompData?.markdown_report_1 || '',
          cet_certification: cetCertification || null,
          stats: {
            changes_count: detectedChangesList.length,
            added_count: addedModelsList.length,
            deleted_count: deletedModelsList.length,
            total_evaluated:
              targetCompData?.summary?.total_models_evaluated ??
              targetCompData?.summary?.total_evaluated ??
              cetCertification?.totalProducts ??
              0,
            anomalies_count: Array.isArray(targetCompData?.anomalies) ? targetCompData.anomalies.length : 0,
            matrix_columns_count: matrixColumnsList.length,
          }
        };

        const activeSkusLabel = cetCertification?.totalProducts ? ` · ${cetCertification.totalProducts} SKUs` : '';
        const domCheckLabel = cetCertification && !cetCertification.isValidCetXml ? 'Schema Review Required' : '0 DOM errors · 100% CET Certified';

        return [
          ...prev,
          {
            id: `inject-success-${nowTs}`,
            from: "bot",
            role: "assistant",
            text: `**XML Catalog Updated** — **${appliedXmlCount} changes** injected into **${resolvedCatalogName}** (${domCheckLabel}${activeSkusLabel}).`,
            isXmlSuccess: true,
            xmlDownloadAvailable: true,
            cetCertification,
            auditPdfReport: auditPdfPayload,
            time: successTime
          }
        ];
      });
    } catch (err) {
      console.error('[-] Error en inyección XML:', err);
      setMessages(prev => [
        ...prev,
        {
          id: `inject-err-${Date.now()}`,
          from: "bot",
          role: "assistant",
          text: `**Error during XML changes injection**\n\n${err.message}`,
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        }
      ]);
    } finally {
      setIsInjectingXml(false);
    }
  }, [isInjectingXml, dbXmlRaw, dbCsvRaw, dbCsvNewRaw, unlockedPhase, updatePhase]);

  const handleCommandSelect = useCallback((cmdLabel) => {
    setInput("");
    setShowSlashMenu(false);
    if (cmdLabel === '/injectXML' || cmdLabel === '/injectxml') {
      handleExecuteXmlInjection();
      return;
    }
    setTimeout(() => {
      if (sendMessageRef.current) {
        sendMessageRef.current(cmdLabel);
      }
    }, 50);
  }, [handleExecuteXmlInjection]);

  const sendMessage = async (overrideText) => {
    // Interrumpir cualquier captura de voz activa
    ignoreSpeechRef.current = true;
    speechBaseTextRef.current = "";
    currentTranscriptRef.current = "";
    if (recognitionRef.current) {
      try { recognitionRef.current.abort(); } catch (e) { }
      recognitionRef.current = null;
    }
    setIsRecording(false);

    const queryToSend = (overrideText || input).trim();
    if (!queryToSend || isLoading) return;

    // Garantizar que un envío real del usuario nunca quede bloqueado por la ventana de hidratación previa
    isHydratingSessionRef.current = false;

    const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const userMsg = {
      id: `msg-user-${Date.now()}`,
      from: "user",
      role: "user",
      text: queryToSend,
      content: queryToSend,
      time: now,
      timestamp: new Date().toISOString(),
      catalog: activeCatalogRef.current || 'General Process.xml'
    };
    setMessages(prev => [...prev, userMsg]);
    setInput("");
    setShowSlashMenu(false);
    setIsLoading(true);

    // CONTROLADORES DE HERRAMIENTAS Y COMANDOS DE BARRA
    const qLower = queryToSend.toLowerCase();
    if (qLower === '/importbase' && unlockedPhase < 2) updatePhase(2);
    if (qLower === '/executeprocess' && unlockedPhase < 3) updatePhase(3);
    if (qLower === '/injectxml' && unlockedPhase < 4) updatePhase(4);
    if (qLower === '/deletedata') updatePhase(1);

    if (qLower === '/injectxml' || qLower === '/inyectarxml') {
      await handleExecuteXmlInjection();
      setIsLoading(false);
      return;
    }

    if (qLower === '/deletedata') {
      setTimeout(() => {
        setMessages(prev => [...prev, { from: 'bot', text: 'Opening tenant data deletion panel...', isNew: true }, { from: 'tool', toolId: 'delete_data' }]);
        setIsLoading(false);
        scrollToBottom(true);
      }, 500);
      return;
    }

    if (qLower === '/importcetxml') {
      setTimeout(() => {
        setMessages(prev => [
          ...prev,
          {
            from: 'bot',
            text: '**Direct Master XML Catalog Upload**\n\nThe `/importCETxml` command has been retired. The XML catalog is now uploaded and destructured directly from the input option (by clicking the attachment icon or dragging and dropping your `.xml` file here).',
            needs_upload: true,
            isNew: true
          }
        ]);
        setIsLoading(false);
        scrollToBottom(true);
      }, 300);
      return;
    }

    if (qLower === '/importbase') {
      setTimeout(() => {
        setMessages(prev => [
          ...prev,
          {
            from: 'bot',
            text: 'Please upload or drag your new price matrix file (**CSV / Excel**) to update the catalog (`csv_new_raw`).\n\nYou can drag it directly into the chat or use the module below:',
            isNew: true
          },
          { from: 'tool', toolId: 'incert_wbs_csv_new' }
        ]);
        setIsLoading(false);
        scrollToBottom(true);
      }, 300);
      return;
    }

    if (qLower === '/exportcetcsv' || qLower === '/downloadexcel' || qLower === '/exportexcel') {
      if (typeof window !== 'undefined') {
        try {
          sessionStorage.setItem('init_csv_edit_on_export', 'true');
        } catch (_) { }
      }
      recordClientAction({
        companyName: getActiveTenantKeySync(),
        eventType: 'OPEN_XML_MATRIX',
        title: 'Apertura de Matriz de Catálogo',
        description: 'El usuario solicitó abrir la tabla y matriz de edición/exportación del catálogo.'
      });
      setTimeout(() => {
        setMessages(prev => [
          ...prev,
          {
            from: 'bot',
            text: 'Here is the catalog matrix preview:\n• **Complementary Excel Export:** Click **Excel** to download the styled `.xlsx` matrix for client delivery or offline editing via **/importBase**.\n• **Live Matrix Editor:** Once you inject your Price List updates below, you can open **Export Data Client** directly from the chat or via **Historial de Procesos & Catálogos**.',
            toolId: 'xml_results',
            isNew: true
          }
        ]);
        setIsLoading(false);
        setTimeout(() => scrollToBottom(true), 150);

        // Mostrar el cargador de Price List en un segundo mensaje después de que cargue la tabla
        setTimeout(() => {
          setMessages(prev => [
            ...prev,
            {
              from: 'bot',
              text: 'You can now upload your **Price List** (PDF, Excel, or CSV) here to compare it against the base XML matrix. Once the analysis completes, the summary and change cards will appear right here for review and injection:',
              toolId: 'chat_price_list_matcher',
              isNew: true
            }
          ]);
          setTimeout(() => scrollToBottom(true), 150);
        }, 700);
      }, 350);
      return;
    }

    if (qLower === '/comparecet') {
      setTimeout(() => {
        setMessages(prev => [
          ...prev,
          {
            from: 'bot',
            text: 'Here is the integrated **CET Comparator** to audit changes:',
            toolId: 'compare_cet',
            isNew: true
          }
        ]);
        setIsLoading(false);
        setTimeout(() => scrollToBottom(true), 150);
      }, 500);
      return;
    }



    if (qLower === '/executeprocess') {
      const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      setMessages(prev => [
        ...prev,
        {
          from: "bot",
          text: "**Starting matrix comparative audit** (`csv_raw` vs `csv_new_raw`)...\nAnalyzing differences in catalog, base prices, options, new additions, and discontinued products.",
          time: nowTime
        }
      ]);

      try {
        // 1. Recopilar de múltiples fuentes locales/estado priorizando csv_new_raw (subido por /importBase o sincronizado desde Export Data Client)
        let csvRawToSend = dbCsvRaw || (typeof window !== 'undefined' ? sessionStorage.getItem('csv_raw') : null) || null;
        let csvNewRawToSend =
          (typeof window !== 'undefined'
            ? sessionStorage.getItem('csv_new_raw')
            : null) ||
          dbCsvNewRaw ||
          (typeof window !== 'undefined'
            ? sessionStorage.getItem('csv_edit_raw')
            : null) ||
          null;
        let xmlRawToSend = dbXmlRaw || (typeof window !== 'undefined' ? (sessionStorage.getItem('xml_raw') || sessionStorage.getItem('XM_CET_import')) : null) || null;

        const tenantKey = await getActiveTenantKey();

        // 2. Si falta alguno, enriquecer desde Supabase con la fila exclusiva del usuario/tenant
        try {
          const { data: rowMatch } = await supabase
            .from('ClientsSERVEX_General_Procces')
            .select('csv_raw, csv_new_raw, csv_edit_raw, xml_raw, XM_CET_import, xml_actualizer_raw')
            .eq('company_name', tenantKey)
            .order('id', { ascending: false })
            .limit(1)
            .maybeSingle();

          const catData = rowMatch || null;

          if (catData) {
            if (!csvNewRawToSend) csvNewRawToSend = catData.csv_new_raw || catData.csv_edit_raw;
            if (!csvRawToSend) csvRawToSend = catData.csv_raw;
            if (!xmlRawToSend) {
              xmlRawToSend = catData.xml_raw || catData.XM_CET_import;
            }
          }
        } catch (dbErr) {
          console.warn('[-] Advertencia en consulta Supabase previa a comparación:', dbErr);
        }

        const formData = new FormData();
        formData.append('company_name', tenantKey);
        if (csvRawToSend) {
          formData.append('csv_raw', typeof csvRawToSend === 'string' ? csvRawToSend : JSON.stringify(csvRawToSend));
        }
        if (csvNewRawToSend) {
          formData.append('csv_new_raw', typeof csvNewRawToSend === 'string' ? csvNewRawToSend : JSON.stringify(csvNewRawToSend));
        }
        // NOTA DE OPTIMIZACIÓN CRÍTICA: NO enviamos xml_raw al backend en el Paso 1
        // para que la comparación sea ultrarrápida (menos de 1 segundo incluso con miles de modelos)

        const headers = {};
        try {
          const { data: authData } = await supabase.auth.getSession();
          if (authData?.session?.access_token) {
            headers['Authorization'] = `Bearer ${authData.session.access_token}`;
          }
          if (authData?.session?.user?.id) {
            formData.append('user_id', authData.session.user.id);
          }
        } catch (_) { }

        const response = await fetch(`${apiURL}/api/v1/${encodeURIComponent(tenantKey)}/pipeline/compare-only`, {
          method: 'POST',
          headers,
          body: formData,
        });

        if (!response.ok) {
          const errData = await response.json().catch(() => ({}));
          throw new Error(errData.detail || 'Comparison engine response failed');
        }

        const resData = await response.json();

        const changesCount = resData.changes_detected_count ?? (resData.detected_changes?.length || 0);
        const newCount = resData.new_models_count ?? (resData.summary?.new_models_detected_count || 0);
        const deletedCount = resData.deleted_models_count ?? (resData.summary?.deleted_models_detected_count || 0);
        const totalEvaluated = resData.total_evaluated ?? (resData.summary?.total_common_models_evaluated || 0);

        // Guardar referencia de cambios detectados para el Paso 2 (Inyección XML)
        pendingComparisonDataRef.current = resData;
        lastComparisonReportRef.current = resData;
        if (typeof window !== 'undefined') {
          try {
            sessionStorage.setItem('pending_comparison_changes', JSON.stringify(resData.detected_changes || []));
          } catch (_) { }
        }

        // ── PERSISTENCIA EXCLUSIVA DE LA AUDITORÍA EN SUPABASE (SIN TOCAR xml_actualizer_raw EN EL PASO 1) ──
        (async () => {
          try {
            const { data: authUser } = await supabase.auth.getUser().catch(() => ({ data: {} }));
            const currentUserId = authUser?.user?.id || null;
            const persistencePayload = {
              company_name: tenantKey,
              audit_summary_markdown1: resData.markdown_report_1,
              audit_report_json: resData
            };
            if (currentUserId) persistencePayload.user_id = currentUserId;

            await upsertGeneralProcessRecord(persistencePayload, tenantKey);
            // Checkpoint Hito 2 (No-bloqueante, resumen compacto en ClientsSERVEX_Process_History)
            saveProcessHistoryCheckpoint(
              {
                company_name: tenantKey,
                user_id: currentUserId || undefined,
                current_phase: 3,
                audit_summary_markdown1: resData.markdown_report_1,
                audit_report_json: resData
              },
              tenantKey
            ).catch(() => { });
            console.log('[+] Auditoría comparativa matricial sincronizada con éxito en ClientsSERVEX_General_Procces');
          } catch (syncErr) {
            console.warn('[-] Advertencia persistiendo auditoría en Supabase:', syncErr);
          }
        })();

        const hasDifferences = changesCount > 0 || newCount > 0 || deletedCount > 0;
        const botReplyTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

        const summaryText = hasDifferences
          ? `I have completed the **matrix comparative audit** (Step 1 of 2).\n\nIdentified **${changesCount} price/cell changes**, **${newCount} new products**, and **${deletedCount} discontinued products** (${totalEvaluated} models evaluated).\n\nAutomatically starting **Step 2 of 2: Master XML Injection** while preserving CET structure and namespaces.`
          : `I have completed the **matrix comparative audit**. Both data matrices are **100% identical** (${totalEvaluated} models evaluated). The base catalog is synchronized and requires no modifications.`;

        setMessages(prev => [
          ...prev,
          {
            id: `comparison-audit-${Date.now()}`,
            from: "bot",
            role: "assistant",
            text: summaryText,
            comparisonReport: resData,
            isXmlInjected: false,
            time: botReplyTime
          }
        ]);

        if (hasDifferences) {
          setTimeout(() => {
            handleExecuteXmlInjection(resData);
          }, 300);
        }
      } catch (err) {
        const isMismatch =
          err.message?.toLowerCase().includes('no coincide') ||
          err.message?.toLowerCase().includes('productos diferentes') ||
          err.message?.toLowerCase().includes('no corresponden') ||
          err.message?.toLowerCase().includes('does not match');

        setMessages(prev => [
          ...prev,
          {
            id: `err-comp-${Date.now()}`,
            from: "bot",
            role: "assistant",
            text: isMismatch
              ? `**Dataset Incompatible with Base Catalog**\n\n${err.message}\n\nPlease use **/importBase** to upload the CSV matrix with the correct products corresponding to this catalog.`
              : `Error during matrix comparison: ${err.message}`,
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          }
        ]);
      }
      setIsLoading(false);
      return;
    }

    // Solicitud ordinaria al agente IA
    try {
      // Optimización de payload: enviar solo los últimos 8 mensajes para evitar latencia de red y sobrecarga de tokens
      const historyPayload = messages.filter(msg => msg.text).slice(-8).map(msg => ({
        role: msg.from === "user" ? "user" : "assistant",
        content: msg.text
      }));
      historyPayload.push({ role: "user", content: queryToSend });

      // Lectura instantánea (0ms) de user_id y tenantKey cacheados sin bloquear el envío
      const chatUserId = userIdRef.current || null;
      const tenantKey = await getActiveTenantKey();

      const activeSessionId = getActiveChatSessionIdSync() || null;
      let activeHistoryId = null;
      if (typeof window !== 'undefined') {
        const rawHistId = sessionStorage.getItem('active_process_history_id');
        if (rawHistId && /^\d+$/.test(rawHistId.trim())) {
          activeHistoryId = Number(rawHistId.trim());
        }
      }
      const activeCatName =
        activeCatalogRef.current && activeCatalogRef.current !== 'General Process.xml'
          ? activeCatalogRef.current
          : null;

      const res = await fetch(`${apiURL}/api/v1/${encodeURIComponent(tenantKey)}/agent/chat`, {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          messages: historyPayload,
          raw_messages: [...messages.filter(msg => msg.text).slice(-15), { from: "user", text: queryToSend, time: now }],
          company_name: tenantKey,
          current_section: currentSection,
          unlocked_phase: unlockedPhase,
          user_id: chatUserId,
          session_id: activeSessionId,
          history_id: activeHistoryId,
          catalog_name: activeCatName,
        }),
      });
      const data = await res.json();
      const botTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const botMsg = {
        id: `msg-bot-${Date.now()}`,
        from: "bot",
        role: "assistant",
        text: stripEmojis(data?.reply) || "No response received.",
        content: stripEmojis(data?.reply) || "No response received.",
        staged_result: data?.staged_result || null,
        inspection_report: data?.inspection_report || null,
        catalog_data: data?.catalog_data || null,
        can_commit: Boolean(data?.can_commit),
        needs_upload: Boolean(data?.needs_upload),
        showDownloadCard: Boolean(data?.showDownloadCard),
        xmlDownloadAvailable: Boolean(data?.xmlDownloadAvailable),
        isXmlSuccess: Boolean(data?.isXmlSuccess),
        committed: false,
        time: botTime,
        timestamp: new Date().toISOString(),
        catalog: activeCatalogRef.current || 'General Process.xml'
      };
      setMessages(prev => {
        const nextList = [...prev, botMsg];
        saveGeneralProcessChat(nextList, activeCatalogRef.current || 'General Process.xml');
        return nextList;
      });
    } catch {
      const errTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const errMsg = {
        id: `msg-err-${Date.now()}`,
        from: "bot",
        role: "assistant",
        text: "Connection error.",
        content: "Connection error.",
        time: errTime,
        timestamp: new Date().toISOString(),
        catalog: activeCatalogRef.current || 'General Process.xml'
      };
      setMessages(prev => {
        const nextList = [...prev, errMsg];
        saveGeneralProcessChat(nextList, activeCatalogRef.current || 'General Process.xml');
        return nextList;
      });
    } finally {
      setIsLoading(false);
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  };

  // Manejo de Carga e Ingesta de XML Directo en el Chat
  const handleXmlFileUpload = async (file) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.xml')) {
      alert('Only .xml files (CET Designer / Catalog Creator) are supported.');
      return;
    }

    setIsUploadingXml(true);
    const userTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const uploadId = `xml-upload-${Date.now()}`;
    activeCatalogRef.current = file.name;
    setActiveCatalogName(file.name);

    // Obtener sesión de usuario al inicio de la función para usarla en todos los pasos
    const { data: authData } = await supabase.auth.getUser().catch(() => ({ data: {} }));
    const currentUser = authData?.user;

    const uploadUserMsg = {
      id: uploadId,
      from: 'user',
      role: 'user',
      isXmlUpload: true,
      fileName: file.name,
      fileSizeKb: (file.size / 1024).toFixed(1),
      uploadStatus: 'uploading',
      text: `**XML file attached for ingestion:** \`${file.name}\` (${(file.size / 1024).toFixed(1)} KB)`,
      content: `XML file attached for ingestion: ${file.name} (${(file.size / 1024).toFixed(1)} KB)`,
      time: userTime,
      timestamp: new Date().toISOString(),
      catalog: file.name
    };
    setMessages((prev) => {
      const nextList = [...prev, uploadUserMsg];
      saveGeneralProcessChat(nextList, file.name);
      return nextList;
    });

    try {
      const tenantKey = await getActiveTenantKey();
      const fileText = await file.text().catch(() => '');
      if (fileText) setDbXmlRaw(fileText);
      if (typeof window !== 'undefined') {
        if (fileText) {
          window.__LATEST_CERTIFIED_XML__ = {
            xml: fileText,
            catalogName: (file.name || 'Catalog').replace(/\.xml$/i, '').trim(),
            isFallback: true,
            timestamp: Date.now()
          };
        } else {
          delete window.__LATEST_CERTIFIED_XML__;
        }
        try {
          sessionStorage.removeItem('xml_actualizer_raw');
          sessionStorage.removeItem('csv_new_raw');
          sessionStorage.removeItem('pending_comparison_changes');
          sessionStorage.removeItem('csv_edit_raw');
          localStorage.removeItem(`csv_edit_raw_${tenantKey}`);
          localStorage.removeItem('csv_edit_raw_General_Procces');
        } catch (_) { }
      }

      // ── PASO 1: Subida ultrarrápida al bucket de Supabase (catalogs-storage) aislado por tenant ──
      let uploadedPublicUrl = '';
      try {
        const cleanName = (file.name || 'catalog.xml').replace(/[^a-zA-Z0-9._-]/g, '_');
        const storageFilePath = `${tenantKey}/${Date.now()}_${cleanName}`;

        const { data: storageData, error: storageErr } = await supabase.storage
          .from('catalogs-storage')
          .upload(storageFilePath, file, {
            cacheControl: '3600',
            upsert: true,
            contentType: 'application/xml'
          });

        if (!storageErr && storageData) {
          const { data: publicUrlObj } = supabase.storage
            .from('catalogs-storage')
            .getPublicUrl(storageData.path);
          if (publicUrlObj?.publicUrl) {
            uploadedPublicUrl = publicUrlObj.publicUrl;
          }
        }

        // Persistir referencia en la tabla de Supabase sin saturar postgres y limpiar xml_actualizer_raw de procesos previos
        const baseXmlName = (file.name || '').replace(/\.xml$/i, '').trim();
        const payload = {
          company_name: tenantKey,
          file_name: file.name,
          xml_name: baseXmlName,
          xml_raw: uploadedPublicUrl ? `[STORAGE_URL]: ${uploadedPublicUrl}` : fileText,
          XM_CET_import: uploadedPublicUrl ? `[STORAGE_URL]: ${uploadedPublicUrl}` : fileText,
          xml_actualizer_raw: null,
          _forceNewHistoryRow: true
        };
        if (currentUser?.id) payload.user_id = currentUser.id;

        await upsertGeneralProcessRecord(payload, tenantKey);
      } catch (stgErr) {
        console.warn('[-] Advertencia en almacenamiento primario Supabase:', stgErr);
      }

      // Marcar de inmediato el check en la barra del mensaje del usuario
      setMessages((prev) =>
        prev.map((m) =>
          m.id === uploadId ? { ...m, uploadStatus: 'completed' } : m
        )
      );

      // Respuesta instantánea de confirmación del guardado en Supabase con consola en vivo
      const ackTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const processConsoleId = Date.now() + 1;
      setMessages((prev) => [
        ...prev,
        {
          id: processConsoleId,
          from: 'bot',
          text: `**Catalog saved successfully in Supabase Storage.**\n\nThe file \`${file.name}\` has been backed up in the secure bucket. Starting in-memory destructuring and analysis of its products, prices, and features...`,
          isProcessingConsole: true,
          processFileName: file.name,
          processCompleted: false,
          time: ackTime
        }
      ]);

      // ── PASO 2: Ingesta y análisis estructural en el motor de memoria ──
      const formData = new FormData();
      formData.append('company_name', tenantKey);
      formData.append('xml_file', file);
      if (currentUser?.id) {
        formData.append('user_id', currentUser.id);
      }
      if (uploadedPublicUrl) {
        formData.append('storage_url', uploadedPublicUrl);
      }

      const res = await fetch(`${apiURL}/api/v1/${encodeURIComponent(tenantKey)}/agent/upload-xml`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: formData
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.detail || 'Failed to destructure XML');
      }

      const data = await res.json();
      if (fileText) data.xml_raw = fileText;

      // Pre-generar y cachear en memoria csv_raw y csv_edit_raw inmediatamente tras subir el XML (apertura en 0ms de Export Data Client)
      let precomputedCsv = '';
      if (fileText) {
        const parsedMatrix = parseXmlToCatalogMatrix(fileText, { includeCsvString: true });
        if (parsedMatrix?.csvString) {
          precomputedCsv = parsedMatrix.csvString;
          setDbCsvRaw(precomputedCsv);
          data.csv_raw = precomputedCsv;
          if (typeof window !== 'undefined') {
            try {
              sessionStorage.setItem('csv_raw', precomputedCsv);
              sessionStorage.setItem('csv_edit_raw', precomputedCsv);
              localStorage.setItem(`csv_edit_raw_${tenantKey}`, precomputedCsv);
            } catch (_) { }
          }
          // Pre-calentar caché del backend en segundo plano sin bloquear
          try {
            const fdBase = new FormData();
            fdBase.append('company_name', tenantKey);
            fdBase.append('csv_raw', precomputedCsv);
            fetch(`${apiURL}/api/v1/${encodeURIComponent(tenantKey)}/pipeline/cache-csv-base`, {
              method: 'POST',
              headers: getAuthHeaders(),
              body: fdBase
            }).catch(() => { });
          } catch (_) { }
        }
      }

      // Persistir en 1 sola escritura consolidada xml_structure_context + csv_raw + csv_edit_raw (con soporte Storage > 200KB)
      try {
        const structureToStore = { ...data };
        delete structureToStore.xml_raw;
        delete structureToStore.csv_raw;
        delete structureToStore.products;
        delete structureToStore.options;

        let csvRefToStore = precomputedCsv || null;
        if (precomputedCsv && precomputedCsv.length > 200_000) {
          const csvStoragePath = `csv_matrices/${tenantKey}/csv_base_${Date.now()}.csv`;
          const stgCsvUrl = await uploadToCatalogsStorage(precomputedCsv, csvStoragePath, 'text/csv');
          if (stgCsvUrl) {
            csvRefToStore = `[STORAGE_URL]: ${stgCsvUrl}`;
          }
        }

        const payloadContext = {
          company_name: tenantKey,
          file_name: file.name,
          xml_name: (file.name || '').replace(/\.xml$/i, '').trim(),
          xml_structure_context: structureToStore
        };
        if (csvRefToStore) {
          payloadContext.csv_raw = csvRefToStore;
          payloadContext.csv_edit_raw = csvRefToStore;
        }
        if (currentUser?.id) payloadContext.user_id = currentUser.id;

        await upsertGeneralProcessRecord(payloadContext, tenantKey);

        // Checkpoint Hito 1 (No-bloqueante, solo URLs y resumen compacto en ClientsSERVEX_Process_History)
        // y vínculo inmediato de la sesión activa de chat con el history_id recién creado
        saveProcessHistoryCheckpoint(
          {
            isNewProcess: true,
            company_name: tenantKey,
            user_id: currentUser?.id || undefined,
            file_name: file.name,
            xml_name: (file.name || '').replace(/\.xml$/i, '').trim(),
            storage_url: uploadedPublicUrl || null,
            xml_raw: uploadedPublicUrl ? `[STORAGE_URL]: ${uploadedPublicUrl}` : fileText,
            csv_raw: csvRefToStore,
            xml_structure_context: structureToStore
          },
          tenantKey
        )
          .then((savedHist) => {
            if (savedHist?.id) {
              linkChatSessionToProcess(null, {
                historyId: savedHist.id,
                catalogName: file.name
              }).catch(() => { });
            }
          })
          .catch(() => { });
      } catch (saveContextErr) {
        console.warn('[-] Advertencia persistiendo contexto y matriz base en Supabase:', saveContextErr);
      }

      const botTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

      if (unlockedPhase < 2) updatePhase(2);

      // Marcar consola de proceso como completada
      setMessages((prev) =>
        prev.map((m) =>
          m.id === processConsoleId
            ? { ...m, processCompleted: true, processSummary: data }
            : m
        )
      );

      // Emitir mensaje enriquecido con el análisis completo
      const catalogIngestMsg = {
        id: Date.now() + 2,
        from: 'bot',
        role: 'assistant',
        text: `**Master XML Catalog Ingested and Destructured in Memory**\n\nThe file \`${file.name}\` was analyzed without touching Excel. The catalog is ready to receive price update instructions or feature queries.`,
        content: `Master XML Catalog Ingested and Destructured in Memory: ${file.name}. Ready to receive instructions.`,
        uploadSummary: data,
        time: botTime,
        timestamp: new Date().toISOString(),
        catalog: file.name
      };
      setMessages((prev) => {
        const nextList = [...prev, catalogIngestMsg];
        saveGeneralProcessChat(nextList, file.name);
        return nextList;
      });

      // Abrir automáticamente la vista previa de matriz (xml_results) y luego el cargador de Price List
      setTimeout(() => {
        setMessages((prev) => [
          ...prev,
          {
            id: Date.now() + 3,
            from: 'bot',
            role: 'assistant',
            text: 'Here is the catalog matrix preview:\n• **Complementary Excel Export:** Click **Excel** to download the styled `.xlsx` matrix for client delivery or offline editing via **/importBase**.\n• **Live Matrix Editor:** Once you inject your Price List updates below, you can open **Export Data Client** directly from the chat or via **Historial de Procesos & Catálogos**.',
            toolId: 'xml_results',
            isNew: true,
            time: botTime,
          },
        ]);
        setTimeout(() => scrollToBottom(true), 150);

        setTimeout(() => {
          setMessages((prev) => [
            ...prev,
            {
              id: Date.now() + 4,
              from: 'bot',
              role: 'assistant',
              text: 'You can now upload your **Price List** (PDF, Excel, or CSV) here to compare it against the base XML matrix. Once the analysis completes, the summary and change cards will appear right here for review and injection:',
              toolId: 'chat_price_list_matcher',
              isNew: true,
              time: botTime,
            },
          ]);
          setTimeout(() => scrollToBottom(true), 150);
        }, 700);
      }, 350);
    } catch (err) {
      console.error('Error subiendo XML:', err);
      // Marcar mensaje de subida con error
      setMessages((prev) =>
        prev.map((m) =>
          m.id === uploadId ? { ...m, uploadStatus: 'error' } : m
        )
      );
      const botTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      setMessages((prev) => [
        ...prev,
        {
          from: 'bot',
          text: `**Error ingesting XML file:** ${err.message}`,
          time: botTime
        }
      ]);
    } finally {
      setIsUploadingXml(false);
    }
  };

  // Validador de Coherencia entre Catálogo Base y CSV Cargado
  const checkClientCsvCoherence = (baseCsv, newCsv) => {
    if (!baseCsv || !newCsv) return { canEvaluate: false, coherent: true };
    const strBase = String(baseCsv).trim();
    const strNew = String(newCsv).trim();
    if (strBase.startsWith('[STORAGE_URL]:') || strNew.startsWith('[STORAGE_URL]:')) {
      return { canEvaluate: false, coherent: true };
    }

    try {
      const extractModels = (csvStr) => {
        const models = new Set();
        let str = String(csvStr).replace(/^\uFEFF/, '').trim();
        if (str.startsWith('[')) {
          try {
            const arr = JSON.parse(str);
            arr.forEach(item => {
              const key = Object.keys(item).find(k => k.toLowerCase().includes('model') || k.toLowerCase().includes('code') || k.toLowerCase().includes('sku'));
              const val = key ? item[key] : Object.values(item)[0];
              if (val && String(val).trim()) models.add(String(val).trim().toUpperCase());
            });
            return models;
          } catch (_) { }
        }
        const lines = str.split(/\r?\n/).filter(l => l.trim().length > 0 && !l.trim().startsWith('#') && !l.trim().startsWith('<!--'));
        if (lines.length <= 1) return models;

        const sample = lines.slice(0, 10).join('\n');
        const countSemi = (sample.match(/;/g) || []).length;
        const countComma = (sample.match(/,/g) || []).length;
        const countTab = (sample.match(/\t/g) || []).length;
        let delim = ',';
        if (countTab > countSemi && countTab > countComma) delim = '\t';
        else if (countSemi >= countComma && countSemi > 0) delim = ';';

        const headerCols = lines[0].split(delim).map(c => c.trim().replace(/^["']|["']$/g, ''));
        let modelColIdx = headerCols.findIndex(c => {
          const u = c.toUpperCase();
          return u.includes('MODEL') || u.includes('MODELO') || u.includes('CODE') || u.includes('CÓDIGO') || u.includes('SKU');
        });
        if (modelColIdx === -1) modelColIdx = 0;

        for (let i = 1; i < lines.length; i++) {
          const parts = lines[i].split(delim);
          const rawVal = parts[modelColIdx];
          if (rawVal !== undefined && rawVal !== null) {
            const val = String(rawVal).trim().replace(/^["']|["']$/g, '').trim().toUpperCase();
            if (val) models.add(val);
          }
        }
        return models;
      };

      const baseModels = extractModels(strBase);
      const newModels = extractModels(strNew);

      if (baseModels.size === 0) return { canEvaluate: false, coherent: true };
      let commonCount = 0;
      newModels.forEach(m => {
        if (baseModels.has(m)) commonCount++;
      });

      // Multi-tier matching si la coincidencia exacta arrojó 0
      if (baseModels.size > 0 && commonCount === 0) {
        const normKey = (v) => String(v).replace(/[\s\-_/'"`]/g, '').toUpperCase();
        const baseNormMap = new Map();
        baseModels.forEach(m => {
          const k = normKey(m);
          if (k) baseNormMap.set(k, m);
        });

        newModels.forEach(m => {
          const k = normKey(m);
          if (k && baseNormMap.has(k)) commonCount++;
        });

        // Comprobación de ceros a la izquierda (00123 -> 123)
        if (commonCount === 0) {
          const baseLstripMap = new Map();
          baseNormMap.forEach((v, k) => {
            const lk = k.replace(/^0+/, '');
            if (lk) baseLstripMap.set(lk, v);
          });
          newModels.forEach(m => {
            const lk = normKey(m).replace(/^0+/, '');
            if (lk && baseLstripMap.has(lk)) commonCount++;
          });
        }
      }

      const totalBase = baseModels.size;
      const totalNew = newModels.size;
      let isCoherent = true;
      if (totalBase > 0 && commonCount === 0) isCoherent = false;
      else if (totalBase >= 10 && (commonCount / totalBase) < 0.03 && (totalNew - commonCount) > 0) isCoherent = false;

      return { canEvaluate: true, coherent: isCoherent, totalBase, totalNew, commonCount };
    } catch (err) {
      return { canEvaluate: false, coherent: true };
    }
  };

  // Manejo de Carga e Ingesta de CSV Nuevo Directo en el Chat
  const handleCsvFileUpload = async (file) => {
    if (!file) return;
    const isCsvOrExcel = file.name.toLowerCase().endsWith('.csv') || file.name.toLowerCase().endsWith('.xlsx') || file.name.toLowerCase().endsWith('.xls');
    if (!isCsvOrExcel) {
      alert('Only .csv or .xlsx files are supported for the new price matrix.');
      return;
    }

    setIsUploadingXml(true);
    const userTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const uploadId = `csv-upload-${Date.now()}`;

    // Obtener sesión de usuario al inicio de la función
    const { data: authData } = await supabase.auth.getUser().catch(() => ({ data: {} }));
    const currentUser = authData?.user;

    const uploadUserMsg = {
      id: uploadId,
      from: 'user',
      role: 'user',
      isCsvUpload: true,
      fileName: file.name,
      fileSizeKb: (file.size / 1024).toFixed(1),
      uploadStatus: 'uploading',
      text: `**New Price CSV Matrix attached:** \`${file.name}\` (${(file.size / 1024).toFixed(1)} KB)`,
      content: `New Price CSV Matrix attached: ${file.name} (${(file.size / 1024).toFixed(1)} KB)`,
      time: userTime,
      timestamp: new Date().toISOString()
    };
    setMessages((prev) => {
      const nextList = [...prev, uploadUserMsg];
      saveGeneralProcessChat(nextList);
      return nextList;
    });

    try {
      let fileText = '';
      const lowerName = file.name.toLowerCase();
      if (lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls')) {
        const arrayBuffer = await file.arrayBuffer();
        const workbook = XLSX.read(arrayBuffer, { type: 'array' });
        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];
        fileText = XLSX.utils.sheet_to_csv(worksheet, { FS: ';' });
      } else {
        fileText = await file.text().catch(() => '');
      }
      if (!fileText || !fileText.trim()) {
        throw new Error('The selected file is empty or could not be read.');
      }

      // ── PASO 0: Auto-Mapper Determinista de Encabezados del Fabricante y Validación de Coherencia ──
      fileText = typeof fileText === 'string' ? fileText.replace(/^\uFEFF/, '') : fileText;
      const baseCsvContent = dbCsvRaw || (typeof window !== 'undefined' ? sessionStorage.getItem('csv_raw') : null);
      const { normalizedCsv } = normalizeExternalManufacturerCsv(fileText, baseCsvContent);
      if (normalizedCsv && normalizedCsv.trim()) {
        fileText = normalizedCsv;
      }
      const clientCoh = checkClientCsvCoherence(baseCsvContent, fileText);

      // Notificar y consultar al backend para validación contra DB y memoria viva del usuario/tenant actual
      const tenantKey = await getActiveTenantKey();
      let backendCoh = null;
      try {
        const authHeaders = await getAuthHeaders();
        const fd = new FormData();
        fd.append('company_name', tenantKey);
        fd.append('csv_new_raw', fileText);
        const cacheRes = await fetch(`${apiURL}/api/v1/${encodeURIComponent(tenantKey)}/pipeline/cache-csv-new`, {
          method: 'POST',
          headers: authHeaders,
          body: fd
        });
        backendCoh = await cacheRes.json().catch(() => ({}));
      } catch (cacheErr) {
        console.warn('[-] Advertencia en validación de caché:', cacheErr);
      }

      const isMismatch = (clientCoh.canEvaluate && !clientCoh.coherent) || (backendCoh && backendCoh.coherent === false);
      if (isMismatch) {
        const totalB = backendCoh?.total_base ?? clientCoh.totalBase ?? 'Registered';
        const commonC = backendCoh?.common_count ?? clientCoh.commonCount ?? 0;
        const totalN = backendCoh?.total_new ?? clientCoh.totalNew ?? 'N/A';

        // Marcar mensaje del usuario como alerta/error
        setMessages((prev) =>
          prev.map((m) =>
            m.id === uploadId ? { ...m, uploadStatus: 'error' } : m
          )
        );

        const botTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const mismatchBotMsg = {
          id: Date.now() + 2,
          from: 'bot',
          role: 'assistant',
          text: `**The uploaded dataset does not match the catalog in process**\n\nThe file \`${file.name}\` contains different products and models that **do not correspond** to the downloaded/base matrix of this catalog.\n\n• **Expected models in base catalog:** ${totalB}\n• **Models in uploaded file:** ${totalN}\n• **Matching models found:** ${commonC}\n\n**It is not coherent for comparison.** Please verify the file and upload the correct CSV dataset corresponding to this catalog to continue.`,
          content: `The uploaded dataset does not match the catalog in process. Please upload the correct CSV file.`,
          time: botTime,
          timestamp: new Date().toISOString()
        };
        setMessages((prev) => {
          const nextList = [...prev, mismatchBotMsg];
          saveGeneralProcessChat(nextList);
          return nextList;
        });
        return;
      }

      setDbCsvNewRaw(fileText);

      // Persistir en sessionStorage/localStorage (sincronizando csv_new_raw y csv_edit_raw) y dispatch evento
      if (typeof window !== 'undefined') {
        sessionStorage.setItem('csv_new_raw', fileText);
        sessionStorage.setItem('csv_edit_raw', fileText);
        try {
          localStorage.setItem(`csv_edit_raw_${tenantKey}`, fileText);
        } catch (_) { }
        window.dispatchEvent(new CustomEvent('catalogCsvNewUpdated', { detail: { csvNewRaw: fileText } }));
      }

      let valToStore = fileText;
      // Subir a catalogs-storage si supera 200 KB (aislado por tenant)
      if (fileText.length > 200 * 1024) {
        try {
          const cleanName = (file.name || 'csv_new.csv').replace(/\.(xlsx|xls)$/i, '.csv').replace(/[^a-zA-Z0-9._-]/g, '_');
          const storageFilePath = `${tenantKey}/csv_new_${Date.now()}_${cleanName}`;
          const csvBlob = new Blob([fileText], { type: 'text/csv;charset=utf-8;' });

          const { data: storageData, error: storageErr } = await supabase.storage
            .from('catalogs-storage')
            .upload(storageFilePath, csvBlob, {
              cacheControl: '3600',
              upsert: true,
              contentType: 'text/csv'
            });

          if (!storageErr && storageData) {
            const { data: publicUrlObj } = supabase.storage
              .from('catalogs-storage')
              .getPublicUrl(storageData.path);
            if (publicUrlObj?.publicUrl) {
              valToStore = `[STORAGE_URL]: ${publicUrlObj.publicUrl}`;
            }
          }
        } catch (stgErr) {
          console.warn('[-] Advertencia en almacenamiento Storage para CSV:', stgErr);
        }
      }

      // Guardar en tabla ClientsSERVEX_General_Procces (manteniendo sincronizado csv_edit_raw)
      const payload = {
        company_name: tenantKey,
        csv_new_raw: valToStore,
        csv_edit_raw: valToStore,
        CSV_final: valToStore
      };
      if (currentUser?.id) payload.user_id = currentUser.id;

      await upsertGeneralProcessRecord(payload, tenantKey);

      // Desbloquear fase 3 y emitir step 'done' para abrir el modal de confirmación de /executeProcess
      window.dispatchEvent(
        new CustomEvent('wbsImportStep', {
          detail: { step: 'done', fileName: file.name, skipDefaultDoneMsg: true }
        })
      );
      if (unlockedPhase < 3) updatePhase(3);

      // Actualizar mensaje de usuario a completed
      setMessages((prev) =>
        prev.map((m) =>
          m.id === uploadId ? { ...m, uploadStatus: 'completed' } : m
        )
      );

      const botTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const botResponseMsg = {
        id: Date.now() + 2,
        from: 'bot',
        role: 'assistant',
        text: `Price matrix \`${file.name}\` validated and saved as \`csv_new_raw\`. Ready to execute **/executeProcess**.`,
        content: `Price matrix ${file.name} validated and saved. Ready to run /executeProcess.`,
        time: botTime,
        timestamp: new Date().toISOString()
      };
      setMessages((prev) => {
        const nextList = [...prev, botResponseMsg];
        saveGeneralProcessChat(nextList);
        return nextList;
      });
    } catch (err) {
      console.error('Error subiendo CSV:', err);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === uploadId ? { ...m, uploadStatus: 'error' } : m
        )
      );
      const botTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      setMessages((prev) => [
        ...prev,
        {
          from: 'bot',
          text: `**Error ingesting CSV file:** ${err.message}`,
          time: botTime
        }
      ]);
    } finally {
      setIsUploadingXml(false);
    }
  };

  // Enrutador universal para archivos arrastrados o adjuntos al chat
  const handleUniversalFileUpload = (file) => {
    if (!file) return;
    const nameLower = file.name.toLowerCase();
    if (nameLower.endsWith('.xml')) {
      handleXmlFileUpload(file);
    } else if (nameLower.endsWith('.csv') || nameLower.endsWith('.xlsx') || nameLower.endsWith('.xls')) {
      handleCsvFileUpload(file);
    } else {
      alert('Unsupported format. Please drag a master .xml file or a price matrix in .csv / .xlsx.');
    }
  };

  // Aplicar cambios quirúrgicos al XML desde el Staging Board
  const handleCommitStaged = async (msgIdx, stagedItems) => {
    if (!stagedItems || stagedItems.length === 0) return;
    setIsCommitting(true);
    try {
      const tenantKey = await getActiveTenantKey();
      const res = await fetch(`${apiURL}/api/v1/${encodeURIComponent(tenantKey)}/agent/commit`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          company_name: tenantKey,
          staged_items: stagedItems
        })
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.detail || 'Failed during catalog injection');
      }

      const data = await res.json();

      recordClientAction({
        companyName: tenantKey,
        eventType: 'COMMIT_XML',
        title: 'Inyección Quirúrgica en XML',
        description: `El usuario confirmó y aplicó ${data.applied_count || stagedItems.length} cambio(s) directo(s) sobre el catálogo XML.`,
        details: { applied_count: data.applied_count || stagedItems.length }
      });

      setMessages((prev) =>
        prev.map((msg, i) =>
          i === msgIdx ? { ...msg, committed: true, appliedCount: data.applied_count || stagedItems.length } : msg
        )
      );

      const botTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const commitConfirmMsg = {
        id: `msg-commit-${Date.now()}`,
        from: 'bot',
        role: 'assistant',
        text: `**1-to-1 Surgical Injection Completed Successfully**\n\n• **Modified Nodes:** **${data.applied_count || stagedItems.length}**\n• **Affected Catalog:** \`${activeCatalogRef.current || 'General_Procces'}\`\n• **XML Integrity:** 100% Certified for CET Designer and Catalog Creator.\n\nThe master XML file now contains the new prices. You can download it directly below:`,
        content: `1-to-1 Surgical Injection Completed Successfully. Modified Nodes: ${data.applied_count || stagedItems.length}. Catalog: ${activeCatalogRef.current || 'General Process'}`,
        showDownloadCard: true,
        time: botTime,
        timestamp: new Date().toISOString(),
        catalog: activeCatalogRef.current || 'General Process.xml'
      };
      setMessages((prev) => {
        const nextList = [...prev, commitConfirmMsg];
        saveGeneralProcessChat(nextList, activeCatalogRef.current || 'General Process.xml');
        return nextList;
      });
    } catch (err) {
      console.error('Error inyectando en XML:', err);
      alert(`Error applying changes: ${err.message}`);
    } finally {
      setIsCommitting(false);
    }
  };

  sendMessageRef.current = sendMessage;

  // Descarga directa del XML actualizado
  const handleDownloadXml = useCallback(async () => {
    const tenantKey = await getActiveTenantKey();
    recordClientAction({
      companyName: tenantKey,
      eventType: 'DOWNLOAD_RESULT_XML',
      title: 'Descarga de Catálogo XML',
      description: 'El usuario descargó el archivo XML actualizado certificado.'
    });

    // 1. Intentar descargar directamente desde sessionStorage
    if (typeof window !== 'undefined') {
      try {
        const localXml = sessionStorage.getItem('xml_actualizer_raw');
        if (localXml && !localXml.startsWith('http://') && !localXml.startsWith('https://') && !localXml.startsWith('[STORAGE_URL]:')) {
          const blob = new Blob([localXml], { type: 'application/xml;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `General_Process_actualizer_${Date.now()}.xml`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
          return;
        }
      } catch (_) { }
    }

    // 2. Intentar recuperar desde Supabase (texto o URL de Storage) exclusivo del tenant
    try {
      const { data: row } = await supabase
        .from('ClientsSERVEX_General_Procces')
        .select('xml_actualizer_raw, xml_raw')
        .eq('company_name', tenantKey)
        .order('id', { ascending: false })
        .limit(1)
        .maybeSingle();

      const xmlContent = row?.xml_actualizer_raw || row?.xml_raw;
      if (xmlContent) {
        if (xmlContent.startsWith('http://') || xmlContent.startsWith('https://') || xmlContent.startsWith('[STORAGE_URL]:')) {
          const cleanUrl = xmlContent.replace('[STORAGE_URL]:', '').trim();
          window.open(cleanUrl, '_blank');
          return;
        }
        const blob = new Blob([xmlContent], { type: 'application/xml;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `General_Process_actualizer_${Date.now()}.xml`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        return;
      }
    } catch (_) { }

    // 3. Fallback al endpoint del backend
    const url = `${apiURL}/api/v1/${encodeURIComponent(tenantKey)}/agent/download-xml?company_name=${encodeURIComponent(tenantKey)}`;
    window.open(url, '_blank');
  }, [apiURL]);

  // Descarga del Reporte Ejecutivo de Auditoría en PDF generado por el MCP backend (`AuditPdfReportMCP`)
  const handleDownloadAuditPdf = useCallback(async (auditPdfMeta = null, msgId = null) => {
    if (downloadingAuditPdfId) return;
    setDownloadingAuditPdfId(msgId || 'active');

    try {
      const tenantKey = await getActiveTenantKey();
      recordClientAction({
        companyName: tenantKey,
        eventType: 'DOWNLOAD_AUDIT_PDF',
        title: 'Descarga de Reporte Ejecutivo de Auditoría PDF',
        description: `El usuario generó y descargó el dossier de auditoría PDF (${auditPdfMeta?.catalog_name || activeCatalogRef.current || 'Catalog'}).`
      });

      const payload = {
        company_name: tenantKey,
        catalog_name: auditPdfMeta?.catalog_name || activeCatalogRef.current || 'Catalog.xml',
        file_size_kb: auditPdfMeta?.file_size_kb ?? null,
        applied_xml_count: auditPdfMeta?.applied_xml_count ?? null,
        ingestion_summary: auditPdfMeta?.ingestion_summary || null,
        matrix_columns: Array.isArray(auditPdfMeta?.matrix_columns) ? auditPdfMeta.matrix_columns : null,
        base_families: Array.isArray(auditPdfMeta?.base_families) ? auditPdfMeta.base_families : null,
        sample_product: auditPdfMeta?.sample_product || null,
        comparison_report: auditPdfMeta?.comparison_report || lastComparisonReportRef.current || null,
        anomalies: auditPdfMeta?.anomalies || null,
        audit_explanation: auditPdfMeta?.audit_explanation || null,
        audit_summary_markdown1: auditPdfMeta?.audit_summary_markdown1 || null,
        cet_certification: auditPdfMeta?.cet_certification || null,
      };

      const res = await fetch(`${apiURL}/api/v1/${encodeURIComponent(tenantKey)}/audit-report/pdf`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const errTxt = await res.text().catch(() => '');
        throw new Error(errTxt || `HTTP ${res.status} generating audit PDF`);
      }

      const blob = await res.blob();
      const cdHeader = res.headers.get('Content-Disposition') || '';
      const fnMatch = cdHeader.match(/filename="?([^"]+)"?/i);
      const safeCatalog = String(payload.catalog_name || 'Catalog').replace(/\.xml$/i, '').replace(/[^A-Za-z0-9_-]+/g, '_');
      const downloadName = fnMatch?.[1] || `SERVEX_Audit_Report_${safeCatalog}.pdf`;

      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = downloadName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(blobUrl);
    } catch (pdfErr) {
      console.error('[-] Error descargando Audit Report PDF MCP:', pdfErr);
      setMessages(prev => [
        ...prev,
        {
          id: `audit-pdf-err-${Date.now()}`,
          from: 'bot',
          role: 'assistant',
          text: `Could not generate the Executive Audit PDF right now: ${pdfErr?.message || 'Backend connection error'}. Please try again in a moment.`,
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        }
      ]);
    } finally {
      setDownloadingAuditPdfId(null);
    }
  }, [apiURL, downloadingAuditPdfId]);

  // Descarga directa del XML actualizado (xml_actualizer_raw) convertido al Excel exacto de Export Data Client (.xlsx)
  const handleDownloadUpdatedExcel = useCallback(async (auditMeta = null, msgId = null) => {
    if (downloadingExcelId) return;
    setDownloadingExcelId(msgId || 'active');

    try {
      const tenantKey = await getActiveTenantKey();
      let updatedXmlStr = '';
      let detectedCatalogName = auditMeta?.catalog_name || activeCatalogRef.current || '';

      // 1. Prioridad máxima: XML actualizado certificado en memoria viva (__LATEST_CERTIFIED_XML__)
      if (typeof window !== 'undefined' && window.__LATEST_CERTIFIED_XML__?.xml) {
        const memXml = String(window.__LATEST_CERTIFIED_XML__.xml || '');
        if (memXml.includes('<')) {
          updatedXmlStr = memXml;
          if (!detectedCatalogName && window.__LATEST_CERTIFIED_XML__.catalogName) {
            detectedCatalogName = window.__LATEST_CERTIFIED_XML__.catalogName;
          }
        }
      }

      // 2. Verificar sessionStorage (xml_actualizer_raw, resolviendo si es [STORAGE_URL]:)
      if (!updatedXmlStr && typeof window !== 'undefined') {
        try {
          const sessXml = sessionStorage.getItem('xml_actualizer_raw');
          if (sessXml && sessXml.trim()) {
            const resolved = await resolveStorageContent(sessXml);
            if (resolved && resolved.includes('<')) {
              updatedXmlStr = resolved;
            }
          }
        } catch (_) { }
      }

      // 3. Consultar en Supabase (xml_actualizer_raw prioritario, fallback a xml_raw / XM_CET_import)
      let dbRowCache = null;
      if (!updatedXmlStr) {
        const { data: row } = await supabase
          .from('ClientsSERVEX_General_Procces')
          .select('xml_actualizer_raw, xml_raw, XM_CET_import, csv_new_raw, csv_edit_raw, csv_raw, xml_name, file_name')
          .eq('company_name', tenantKey)
          .order('id', { ascending: false })
          .limit(1)
          .maybeSingle();

        dbRowCache = row || null;
        if (!detectedCatalogName && (row?.xml_name || row?.file_name)) {
          detectedCatalogName = row.xml_name || row.file_name;
        }
        const xmlRef = row?.xml_actualizer_raw || row?.xml_raw || row?.XM_CET_import || null;
        if (xmlRef) {
          const resolved = await resolveStorageContent(xmlRef);
          if (resolved && resolved.includes('<')) {
            updatedXmlStr = resolved;
          }
        }
      }

      // 4. Fallback al endpoint del backend si el XML no estaba en memoria ni en BD
      if (!updatedXmlStr) {
        try {
          const backRes = await fetch(
            `${apiURL}/api/v1/${encodeURIComponent(tenantKey)}/agent/download-xml?company_name=${encodeURIComponent(tenantKey)}`,
            { headers: getAuthHeaders() }
          );
          if (backRes.ok) {
            const fetchedXml = await backRes.text();
            if (fetchedXml && fetchedXml.includes('<')) {
              updatedXmlStr = fetchedXml;
            }
          }
        } catch (_) { }
      }

      let headers = [];
      let rawRows = [];

      // 5. Convertir el XML actualizado directamente a la matriz canónica (idéntica a Export Data Client)
      if (updatedXmlStr && updatedXmlStr.includes('<')) {
        const matrix = parseXmlToCatalogMatrix(updatedXmlStr, { includeCsvString: false });
        if (matrix?.allHeaders?.length && matrix?.rows?.length) {
          headers = matrix.allHeaders;
          rawRows = matrix.rows;
        }
      }

      // Fallback secundario a CSV solo si el XML no se pudo parsear
      if (!headers.length || !rawRows.length) {
        let rawCsv =
          dbCsvNewRaw ||
          (typeof window !== 'undefined' ? (sessionStorage.getItem('csv_new_raw') || sessionStorage.getItem('csv_edit_raw')) : null) ||
          dbRowCache?.csv_new_raw ||
          dbRowCache?.csv_edit_raw ||
          dbRowCache?.csv_raw ||
          dbCsvRaw ||
          null;

        if (rawCsv) {
          rawCsv = await resolveStorageContent(rawCsv);
        }
        if (!rawCsv || !String(rawCsv).trim()) {
          throw new Error('No updated XML or matrix data available for Excel export.');
        }

        const cleanCsv = String(rawCsv).trim().replace(/^\uFEFF/, '');
        const firstLine = cleanCsv.split('\n')[0] || '';
        const delim = (firstLine.match(/;/g) || []).length >= (firstLine.match(/,/g) || []).length ? ';' : ',';
        const parsed = Papa.parse(cleanCsv, {
          header: true,
          delimiter: delim,
          skipEmptyLines: true,
        });

        headers = (parsed.meta?.fields || []).map(h => String(h || '').trim()).filter(Boolean);
        rawRows = Array.isArray(parsed.data) ? parsed.data : [];
      }

      if (!headers.length || !rawRows.length) {
        throw new Error('Updated XML catalog has no readable products for Excel export.');
      }

      const BASE_FIXED = ['Model #', 'List Price', 'Weight', 'Classic/ Premium', 'Model Name'];
      const rowsToExport = rawRows.map((row) => {
        const cleanRow = {};
        headers.forEach((h) => {
          const val = row[h];
          const isNumericCol = !BASE_FIXED.includes(h) || isBasePriceColumn(h);
          if (isNumericCol) {
            const num = typeof val === 'number' ? val : parseFloat(String(val ?? '').replace(/[$,\s]/g, ''));
            cleanRow[h] = !isNaN(num) && isFinite(num) && num > 0 ? num : '';
          } else {
            cleanRow[h] = val !== undefined && val !== null ? String(val) : '';
          }
        });
        return cleanRow;
      });

      recordClientAction({
        companyName: tenantKey,
        eventType: 'DOWNLOAD_EXCEL',
        title: 'Descarga de Matriz Excel desde XML Actualizado (.xlsx)',
        description: `El usuario descargó el XML actualizado convertido a Excel (${rowsToExport.length} productos).`
      });

      const worksheet = XLSX.utils.json_to_sheet(rowsToExport, { header: headers });
      worksheet['!cols'] = headers.map((h) => {
        if (h === 'Model #') return { wch: 16 };
        if (isBasePriceColumn(h)) return { wch: Math.max(String(h || '').length + 4, 14) };
        if (h === 'Weight') return { wch: 12 };
        if (h === 'Classic/ Premium') return { wch: 18 };
        if (h === 'Model Name') return { wch: 36 };
        return { wch: Math.max(String(h || '').length + 5, 15) };
      });
      worksheet['!rows'] = [{ hpt: 28 }, ...rowsToExport.map(() => ({ hpt: 20 }))];
      if (worksheet['!ref']) {
        worksheet['!autofilter'] = { ref: worksheet['!ref'] };
      }

      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, 'Catalog Data');
      const rawExcelBuffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
      let finalExcelBytes;
      try {
        finalExcelBytes = applyExcelVisualStyling(rawExcelBuffer, headers);
      } catch {
        finalExcelBytes = rawExcelBuffer;
      }

      const cleanPrefix = String(detectedCatalogName || 'Catalog').replace(/\.xml$/i, '').trim() || 'Catalog';
      const fileName = `${cleanPrefix}-Editable-ALYSAsistemai-${new Date().toISOString().slice(0, 10)}.xlsx`;

      const blob = new Blob([finalExcelBytes], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;charset=UTF-8'
      });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        document.body.removeChild(a);
        URL.revokeObjectURL(blobUrl);
      }, 150);
    } catch (excelErr) {
      console.error('[-] Error descargando matriz Excel (.xlsx):', excelErr);
    } finally {
      setDownloadingExcelId(null);
    }
  }, [apiURL, downloadingExcelId, dbCsvNewRaw, dbCsvRaw]);

  // Exportación directa de las discrepancias de auditoría (.csv) desde el chat principal
  const handleExportDiscrepanciesCsv = useCallback(async (auditMeta = null, msgId = null) => {
    if (exportingCsvId) return;
    setExportingCsvId(msgId || 'active');

    try {
      const tenantKey = await getActiveTenantKey();
      let changes =
        (Array.isArray(auditMeta?.comparison_report?.detected_changes) && auditMeta.comparison_report.detected_changes) ||
        (Array.isArray(lastComparisonReportRef.current?.detected_changes) && lastComparisonReportRef.current.detected_changes) ||
        null;

      if (!changes) {
        const { data: row } = await supabase
          .from('ClientsSERVEX_General_Procces')
          .select('audit_report_json')
          .eq('company_name', tenantKey)
          .order('id', { ascending: false })
          .limit(1)
          .maybeSingle();
        let parsedAudit = row?.audit_report_json;
        if (typeof parsedAudit === 'string') {
          try { parsedAudit = JSON.parse(parsedAudit); } catch { parsedAudit = null; }
        }
        if (Array.isArray(parsedAudit?.detected_changes)) {
          changes = parsedAudit.detected_changes;
        }
      }

      if (!changes || !changes.length) {
        throw new Error('No audit discrepancies available to export.');
      }

      const getImpact = (c) => {
        if (c.financial_impact) return c.financial_impact;
        try {
          const o = parseFloat(String(c.old_value).replace(/[$,\s]/g, ''));
          const n = parseFloat(String(c.new_value).replace(/[$,\s]/g, ''));
          if (!isNaN(o) && !isNaN(n) && o !== 0) {
            const pct = ((n - o) / Math.abs(o)) * 100;
            return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
          }
        } catch { }
        return '---';
      };

      const csvData = changes.map(c => ({
        'Model #': c.model_id || c.sku || '',
        'Field / Option': c.column_name || c.original_column_name || c.column || '',
        'Old Value': c.old_value ?? '',
        'New Value': c.new_value ?? '',
        'Impact %': getImpact(c)
      }));

      recordClientAction({
        companyName: tenantKey,
        eventType: 'EXPORT_DISCREPANCIES_CSV',
        title: 'Exportación de Discrepancias de Auditoría (.csv)',
        description: `El usuario exportó ${changes.length} discrepancias celda por celda en formato CSV.`
      });

      const csv = Papa.unparse(csvData, { delimiter: ';' });
      const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const rawName = auditMeta?.catalog_name || activeCatalogRef.current || 'Catalog';
      const cleanPrefix = String(rawName).replace(/\.xml$/i, '').replace(/[^A-Za-z0-9_-]+/g, '_').trim() || 'Catalog';
      a.href = blobUrl;
      a.download = `${cleanPrefix}_Audit_Discrepancies_${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(blobUrl);
    } catch (csvErr) {
      console.error('[-] Error exportando discrepancias (.csv):', csvErr);
    } finally {
      setExportingCsvId(null);
    }
  }, [exportingCsvId]);

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
      setShowSlashMenu(false);
    }
    if (e.key === 'Escape') {
      setShowSlashMenu(false);
    }
  };

  const renderInputCard = (isCentered = false) => {
    return (
      <div
        className={`w-full ${isCentered
          ? (isDarkMode ? 'max-w-[760px] mx-auto shadow-[0_12px_40px_-6px_rgba(0,0,0,0.65),inset_0_1px_0_0_rgba(255,255,255,0.14)]' : 'max-w-[760px] mx-auto shadow-[0_12px_40px_-6px_rgba(0,0,0,0.08),0_2px_10px_-2px_rgba(0,0,0,0.04)]')
          : (isDarkMode ? 'max-w-[1000px] mx-auto shadow-[0_8px_32px_0_rgba(0,0,0,0.5),inset_0_1px_0_0_rgba(255,255,255,0.12)]' : 'max-w-[1000px] mx-auto shadow-md')
          } ${isDarkMode
            ? 'bg-[#09090b]/55 border-white/[0.12] text-white focus-within:border-white/35 focus-within:bg-[#09090b]/70 focus-within:ring-4 focus-within:ring-white/[0.06]'
            : 'bg-white/80 border-slate-200/80 text-gray-800 focus-within:border-[#18181b]/50 focus-within:ring-4 focus-within:ring-[#18181b]/10'
          } backdrop-blur-2xl border rounded-2xl relative transition-all duration-300`}
      >
        {/* Menú de Comandos Slash flotante sobre el Input */}
        <AnimatePresence>
          {showSlashMenu && (
            <motion.div
              initial={{ opacity: 0, y: 15, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.98 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
              className={`absolute bottom-[calc(100%+8px)] left-0 right-0 mx-auto max-w-full ${isDarkMode ? 'bg-[#09090b]/80 border-white/[0.12] shadow-[0_16px_40px_rgba(0,0,0,0.8),inset_0_1px_0_0_rgba(255,255,255,0.1)]' : 'bg-white/95 border-slate-200/90 shadow-[0_12px_40px_rgba(0,0,0,0.06)]'} backdrop-blur-2xl border rounded-xl z-50 overflow-hidden`}
            >
              <div className={`max-h-[280px] overflow-y-auto ${isDarkMode ? 'scrollbar-thumb-zinc-700' : 'custom-scrollbar'} p-2`}>
                {Object.entries(
                  SLASH_COMMANDS.filter(cmd => cmd.phase <= unlockedPhase).reduce((acc, cmd) => {
                    const cat = cmd.category || 'Other Commands';
                    if (!acc[cat]) acc[cat] = [];
                    acc[cat].push(cmd);
                    return acc;
                  }, {})
                ).map(([category, commands]) => (
                  <div key={category} className="mb-1.5 last:mb-0">
                    <button
                      onClick={() => setExpandedCategory(expandedCategory === category ? null : category)}
                      className={`w-full flex items-center justify-between px-2.5 py-1.5 ${isDarkMode ? 'hover:bg-white/5' : 'hover:bg-slate-50'} transition-colors rounded-md text-left`}
                    >
                      <span className={`text-[10px] font-bold ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'} uppercase tracking-wider`}>
                        {category}
                      </span>
                      <ChevronDown size={14} className={`${isDarkMode ? 'text-zinc-400' : 'text-slate-400'} transition-transform duration-200 ${expandedCategory === category ? 'rotate-180' : ''}`} />
                    </button>

                    <AnimatePresence>
                      {expandedCategory === category && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.2 }}
                          className="overflow-hidden"
                        >
                          <div className="p-1 pl-2 space-y-0.5">
                            {commands.map((cmd) => (
                              <button
                                key={cmd.id}
                                onClick={() => handleCommandSelect(cmd.label)}
                                className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-md ${isDarkMode ? 'hover:bg-white/10 hover:text-white' : 'hover:bg-[#18181b]/5 hover:text-[#18181b]'} transition-colors text-left group`}
                              >
                                <div className={`${isDarkMode ? 'text-zinc-400 group-hover:text-white' : 'text-slate-400 group-hover:text-[#18181b]'} transition-colors flex-shrink-0`}>
                                  <cmd.icon size={13} strokeWidth={2} />
                                </div>
                                <div className="flex flex-col overflow-hidden">
                                  <span className={`text-[11.5px] font-semibold ${isDarkMode ? 'text-zinc-200 group-hover:text-white' : 'text-slate-700 group-hover:text-[#18181b]'} truncate transition-colors`}>{cmd.label}</span>
                                  <span className={`text-[9.5px] ${isDarkMode ? 'text-zinc-500 group-hover:text-zinc-400' : 'text-slate-400 group-hover:text-slate-500'} truncate transition-colors`}>{cmd.desc}</span>
                                </div>
                              </button>
                            ))}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Textarea & Icon - Ocupa directamente el espacio superior del input */}
        <div className="flex flex-col px-4 pt-3.5 pb-1 w-full">
          <div className="flex items-start gap-2.5 w-full">
            <Sparkles size={16} className={`mt-1 flex-shrink-0 transition-colors ${isRecording ? (isDarkMode ? 'text-white animate-pulse' : 'text-[#18181b] animate-pulse') : (isDarkMode ? 'text-zinc-300' : 'text-[#18181b]/60')}`} />
            <textarea
              ref={inputRef}
              rows={1}
              className={`flex-1 bg-transparent border-none outline-none resize-none text-[15px] max-[700px]:text-[14px] ${isDarkMode ? 'text-zinc-100 placeholder-zinc-500 caret-white' : 'text-gray-800 placeholder-gray-400 caret-[#18181b]'} leading-relaxed min-h-[38px] max-h-[140px] overflow-y-auto font-sans`}
              placeholder={isRecording ? "Listening to your voice... Speak now..." : "Enter price changes, query catalog products or features, or type '/' for commands…"}
              value={input}
              onChange={handleInputChange}
              onKeyDown={handleKeyDown}
            />
          </div>

          {/* Efecto Studio Audio Mixer a todo lo ancho del input */}
          {isRecording && (
            <div className={`w-full mt-2.5 mb-1 p-2.5 rounded-lg ${isDarkMode ? 'bg-white/5 border border-white/15' : 'bg-gradient-to-r from-[#18181b]/5 via-[#18181b]/10 to-[#18181b]/5 border border-[#18181b]/20'} shadow-sm animate-fadeIn`}>
              <div className="flex items-center justify-between mb-1.5 px-0.5">
                <div className="flex items-center gap-2">
                  <span className="relative flex h-2 w-2">
                    <span className={`animate-ping absolute inline-flex h-full w-full rounded-full ${isDarkMode ? 'bg-white' : 'bg-[#18181b]'} opacity-75`}></span>
                    <span className={`relative inline-flex rounded-full h-2 w-2 ${isDarkMode ? 'bg-white' : 'bg-[#18181b]'}`}></span>
                  </span>
                  <span className={`text-[11.5px] font-bold ${isDarkMode ? 'text-white' : 'text-[#18181b]'} tracking-tight`}>
                    Studio Audio Mixer
                  </span>
                  <span className={`text-[11px] ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'} hidden sm:inline font-medium`}>
                    · Capturing and transcribing speech frequencies live
                  </span>
                </div>

                <span className={`text-[10px] font-bold tracking-wider uppercase px-2 py-0.5 rounded-md ${isDarkMode ? 'bg-white/15 text-white border-white/20' : 'bg-[#18181b]/15 text-[#18181b] border border-[#18181b]/20'} border`}>
                  Live Input
                </span>
              </div>

              {/* Espectro completo de barras de audio */}
              <div className="w-full h-8 flex items-end justify-between gap-[2px] md:gap-[3px] px-1 overflow-hidden">
                {Array.from({ length: 48 }).map((_, idx) => (
                  <span
                    key={idx}
                    className={`flex-1 max-w-[5px] min-w-[2px] rounded-t-xs ${isDarkMode ? 'bg-white' : 'bg-[#18181b]'}`}
                    style={{
                      animation: `mixer-bar-bounce 0.85s ease-in-out infinite ${(idx * 0.038).toFixed(2)}s`,
                      opacity: 0.55 + (idx % 4) * 0.14
                    }}
                  />
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Actions toolbar */}
        <div className="flex items-center justify-between px-3.5 py-2">
          <div className="flex items-center gap-1">
            <input
              type="file"
              ref={xmlFileInputRef}
              accept=".xml,.csv,.xlsx,.xls"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleUniversalFileUpload(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              disabled={isUploadingXml}
              title="Attach master XML catalog (.xml) or price matrix (.csv/.xlsx)"
              onClick={() => xmlFileInputRef.current?.click()}
              className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors ${isUploadingXml
                ? isDarkMode ? 'bg-white/20 text-white animate-pulse' : 'bg-[#18181b]/10 text-[#18181b] animate-pulse'
                : isDarkMode ? 'text-zinc-400 hover:bg-white/10 hover:text-white' : 'text-gray-400 hover:bg-gray-100 hover:text-[#18181b]'
                }`}
            >
              {isUploadingXml ? <RefreshCw size={16} className={`animate-spin ${isDarkMode ? 'text-white' : 'text-[#18181b]'}`} /> : <Paperclip size={17} />}
            </button>

            <button
              type="button"
              title={isRecording ? "Stop Recording (Stop STT)" : "Voice Recording (Speech-to-Text)"}
              onClick={toggleRecording}
              className={`w-8 h-8 rounded-lg flex items-center justify-center transition-all ${isRecording
                ? isDarkMode
                  ? 'bg-white text-zinc-950 shadow-md ring-2 ring-white/50 animate-pulse'
                  : 'bg-[#18181b] text-white shadow-md shadow-[#18181b]/25 ring-2 ring-[#18181b]/50 animate-pulse'
                : isDarkMode ? 'text-zinc-400 hover:bg-white/10 hover:text-white' : 'text-gray-400 hover:bg-gray-100 hover:text-[#18181b]'
                }`}
            >
              {isRecording ? <MicOff size={17} /> : <Mic size={17} />}
            </button>

            <button
              type="button"
              title="AI Guide & FAQ"
              onClick={() => setShowAiGuideModal(true)}
              className={`w-8 h-8 rounded-lg flex items-center justify-center ${isDarkMode ? 'text-zinc-400 hover:bg-white/10 hover:text-white' : 'text-gray-400 hover:bg-gray-100 hover:text-[#18181b]'} transition-colors`}
            >
              <HelpCircle size={17} />
            </button>
          </div>

          <div className="flex items-center gap-2">
            {isRecording ? (
              <div className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md ${isDarkMode ? 'bg-white/15 border border-white/25 text-white' : 'bg-[#18181b]/10 border border-[#18181b]/25 text-[#18181b]'} text-[11px] font-bold tracking-wide`}>
                <span className={`w-2 h-2 rounded-full ${isDarkMode ? 'bg-white' : 'bg-[#18181b]'} animate-pulse`} />
                <span>Audio Mixer Active</span>
              </div>
            ) : input.length > 0 ? (
              <span className={`text-[10px] font-medium ${isDarkMode ? 'text-zinc-300 bg-white/5 border-white/10' : 'text-gray-500 bg-white/80 border-gray-200/60'} border px-2 py-0.5 rounded-md`}>
                {input.length} chars
              </span>
            ) : null}

            <button
              onClick={() => sendMessage()}
              disabled={!input.trim() || isLoading}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-[12px] font-semibold transition-all duration-200
                ${input.trim() && !isLoading
                  ? isDarkMode
                    ? 'bg-white text-zinc-950 shadow-md hover:bg-zinc-200 hover:-translate-y-px font-bold cursor-pointer'
                    : 'bg-[#18181b] text-white shadow-md shadow-[#18181b]/25 hover:bg-[#27272a] hover:-translate-y-px cursor-pointer'
                  : isDarkMode
                    ? 'bg-white/10 text-zinc-500 border border-white/10 cursor-not-allowed'
                    : 'bg-gray-100 text-gray-400 border border-gray-200 cursor-not-allowed'
                }`}
            >
              {isLoading ? (
                <div className={`w-3.5 h-3.5 border-2 ${isDarkMode ? 'border-zinc-950/30 border-t-zinc-950' : 'border-white/30 border-t-white'} rounded-full animate-spin`} />
              ) : (
                <>
                  <span>Send</span>
                  <SendHorizonal size={14} />
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    );
  };

  const renderedMessagesList = useMemo(() => {
    return messages.map((msg, idx) => {
      // Ocultar mensajes legacy duplicados de PDF si inmediatamente antes ya existe el bloque unificado de 4 cards
      const prevMsg = idx > 0 ? messages[idx - 1] : null;
      const isLegacyDuplicatePdf =
        Boolean(msg.auditPdfReport) &&
        !(msg.showDownloadCard || msg.xmlDownloadAvailable || msg.isXmlSuccess) &&
        Boolean(prevMsg && (prevMsg.showDownloadCard || prevMsg.xmlDownloadAvailable || prevMsg.isXmlSuccess));
      if (isLegacyDuplicatePdf) return null;

      const isUser = msg.from === 'user';
      const isStructuredUser = isUser && !msg.isXmlUpload && parseUserMessage(msg.text).type !== 'simple';
      const msgKey = msg.id || `msg-${idx}`;
      return (
        <motion.div
          key={msgKey}
          initial={{ opacity: 0, y: 10, x: isUser ? 8 : -6 }}
          animate={{ opacity: 1, y: 0, x: 0 }}
          transition={{
            duration: 0.34,
            ease: [0.22, 1, 0.36, 1]
          }}
          className={`flex gap-3 items-start min-w-0 ${isUser ? 'justify-end w-full' : 'w-full max-[700px]:flex-col max-[700px]:gap-1.5 max-[700px]:items-stretch'}`}
        >
          {msg.from === 'tool' ? (
            <motion.div
              initial={{ opacity: 0, y: 10, scale: 0.994 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
              className="w-full max-w-full min-w-0 my-2 bg-transparent overflow-hidden relative flex justify-center alysa-card-stagger"
            >
              <div className="w-full max-w-full min-w-0 h-full relative">
                {renderTool && renderTool(msg.toolId)}
              </div>
            </motion.div>
          ) : (
            <>
              {/* Avatar: en desktop a la izquierda; en <700px arriba junto a la hora para que los componentes queden centrados al 100% */}
              {!isUser && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.85, rotate: -4 }}
                  animate={{ opacity: 1, scale: 1, rotate: 0 }}
                  transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
                  whileHover={{ scale: 1.08 }}
                  className="flex-shrink-0 flex items-center justify-center pt-0.5 max-[700px]:justify-start max-[700px]:gap-2 max-[700px]:pt-0"
                >
                  <AlysaSvgIcon className="w-7 h-7 max-[700px]:w-6 max-[700px]:h-6 drop-shadow-sm" />
                  {msg.time && (
                    <span className={`hidden max-[700px]:inline text-[10px] ${isDarkMode ? 'text-zinc-500' : 'text-gray-400'}`}>
                      {msg.time}
                    </span>
                  )}
                </motion.div>
              )}

              {/* Bubble column */}
              <div className={`flex flex-col min-w-0 ${msg.uploadSummary || msg.isProcessingConsole || msg.toolId || msg.comparisonReport || msg.staged_result || msg.showDownloadCard || msg.xmlDownloadAvailable || msg.isXmlSuccess || msg.auditPdfReport || msg.needs_upload ? 'w-full' : isUser ? isStructuredUser ? 'w-full max-w-[96%] md:max-w-[85%]' : 'max-w-[85%] md:max-w-[75%]' : 'max-w-[90%] md:max-w-[88%] max-[700px]:w-full max-[700px]:max-w-full'} gap-1 ${isUser ? 'items-end' : 'items-start flex-1 max-[700px]:w-full'}`}>
                {/* Cabecera de mensaje en desktop (en <700px se muestra junto al logo arriba) */}
                {!isUser && msg.time && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ delay: 0.08, duration: 0.25 }}
                    className="flex items-baseline gap-2 mb-0.5 max-[700px]:hidden"
                  >
                    <span className={`text-[10px] ${isDarkMode ? 'text-zinc-500' : 'text-gray-400'}`}>{msg.time}</span>
                  </motion.div>
                )}

                <div
                  className={`text-[13.5px] leading-relaxed relative break-words min-w-0 transition-all duration-200 ${isUser
                    ? isStructuredUser
                      ? 'w-full p-0 bg-transparent border-none shadow-none'
                      : isDarkMode
                        ? 'px-4 py-2.5 rounded-2xl shadow-md bg-zinc-100 text-zinc-950 border border-zinc-200 font-medium hover:shadow-lg'
                        : 'px-4 py-2.5 rounded-2xl shadow-sm bg-[#18181b] text-white border border-[#18181b] hover:shadow-md'
                    : 'w-full space-y-2'
                    }`}
                >
                  {msg.from === "bot" ? (
                    <>
                      {/* Mensaje de la IA: contenedor transparente sobre el fondo, sin contenedor negro ni bordes */}
                      {msg.text && (
                        <div className={`w-full bg-transparent border-none shadow-none py-0.5 alysa-card-stagger ${isDarkMode ? 'text-zinc-100' : 'text-gray-800'}`}>
                          <BotMessage
                            text={msg.text}
                            inspectionReport={msg.inspection_report}
                            catalogData={msg.catalog_data}
                            onCommandSelect={handleCommandSelect}
                            isDarkMode={isDarkMode}
                          />
                        </div>
                      )}

                      {/* ── COMPONENTE / TABLA INLINE EN RESPUESTA DEL BOT ── */}
                      {msg.toolId && renderTool && (
                        <motion.div
                          initial={{ opacity: 0, y: 10, scale: 0.994 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          transition={{ delay: 0.08, duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
                          className="w-full max-w-full min-w-0 my-1.5 bg-transparent overflow-hidden alysa-card-stagger"
                        >
                          {renderTool(msg.toolId)}
                        </motion.div>
                      )}

                      {/* ── CONSOLA DE PROCESAMIENTO EN TIEMPO REAL ── */}
                      {msg.isProcessingConsole && (
                        <motion.div
                          initial={{ opacity: 0, y: 8 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                          className="w-full min-w-0 max-w-full"
                        >
                          <CatalogProcessConsole
                            fileName={msg.processFileName || 'catalogo.xml'}
                            isCompleted={msg.processCompleted}
                            summary={msg.processSummary}
                            isDarkMode={isDarkMode}
                          />
                        </motion.div>
                      )}

                      {/* ── REPORTE CONVERSACIONAL DE INGESTIÓN XML (PROCESOS GUIADOS POR IA) ── */}
                      {msg.uploadSummary && (
                        <motion.div
                          initial={{ opacity: 0, y: 10, scale: 0.995 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
                          className="w-full min-w-0 max-w-full alysa-card-stagger"
                        >
                          <AiCatalogIngestionReport
                            summary={msg.uploadSummary}
                            csvRaw={dbCsvRaw || msg.uploadSummary?.csv_raw}
                            xmlRaw={dbXmlRaw || msg.uploadSummary?.xml_raw}
                            getCatalogExcelColumns={getCatalogExcelColumns}
                            onCommandSelect={handleCommandSelect}
                            time={msg.time}
                            isDarkMode={isDarkMode}
                          />
                        </motion.div>
                      )}

                      {/* ── REPORTE CONVERSACIONAL DE COMPARACIÓN MATRICIAL (/executeProcess) ── */}
                      {msg.comparisonReport && (
                        <div className="w-full min-w-0 max-w-full space-y-4 alysa-card-stagger">
                          <motion.div
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: 0.04, duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
                            className="w-full min-w-0 max-w-full"
                          >
                            <AiComparisonReportCard
                              data={msg.comparisonReport}
                              onCommandSelect={handleCommandSelect}
                              isDarkMode={isDarkMode}
                              isXmlInjected={msg.isXmlInjected}
                              onInjectXml={() => handleExecuteXmlInjection(msg.comparisonReport)}
                            />
                          </motion.div>
                          <motion.div
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: 0.12, duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
                            className="w-full min-w-0 max-w-full"
                          >
                            <AiAnomalyReportCard
                              data={msg.comparisonReport}
                              onCommandSelect={handleCommandSelect}
                              isDarkMode={isDarkMode}
                            />
                          </motion.div>

                          {/* ── PASO 2: BOTÓN DE ACCIÓN PARA INYECTAR CAMBIOS AL XML MAESTRO ── */}
                          {!msg.isXmlInjected && msg.comparisonReport?.detected_changes?.length > 0 && (
                            <motion.div
                              initial={{ opacity: 0, y: 10 }}
                              animate={{ opacity: 1, y: 0 }}
                              transition={{ delay: 0.26, duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
                              className={`w-full min-w-0 max-w-full box-border p-4 border rounded-lg ${isDarkMode
                                ? 'bg-[#09090b]/90 border-white/20 text-zinc-100 shadow-md'
                                : 'bg-white border-zinc-300 text-zinc-900 shadow-sm'
                                }`}
                            >
                              <div className="flex flex-col gap-3.5">
                                <div className="space-y-2">
                                  <div className="flex items-center gap-2">
                                    <div className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
                                    <span className={`text-[11px] font-mono font-bold uppercase tracking-wider ${isDarkMode ? 'text-zinc-200' : 'text-zinc-800'}`}>
                                      Step 2 of 2: XML Catalog Injection · Critical Action
                                    </span>
                                  </div>
                                  <p className={`text-[12px] leading-relaxed ${isDarkMode ? 'text-zinc-300' : 'text-zinc-700'}`}>
                                    I have completed the comparative audit between your original base matrix and the updated matrix, validating{' '}
                                    <strong className={isDarkMode ? 'text-white' : 'text-zinc-950'}>{msg.comparisonReport.detected_changes.length} commercial modifications</strong>.{' '}
                                    Up to this point, the changes live only in the editable matrix; your master XML file still retains the previous prices.
                                  </p>
                                  <p className={`text-[11.5px] leading-relaxed ${isDarkMode ? 'text-zinc-400' : 'text-zinc-600'}`}>
                                    This is the <strong>critical step</strong> to close the process: to update the final XML and integrate it into <strong>CET Designer</strong> (generating <span className={`font-mono ${isDarkMode ? 'text-zinc-200' : 'text-zinc-900'}`}>xml_actualizer_raw</span> with its namespaces, <span className={`font-mono ${isDarkMode ? 'text-zinc-200' : 'text-zinc-900'}`}>FeatureRef</span>, and option isolation intact), click the button:
                                  </p>
                                </div>
                                <div className="flex justify-end">
                                  <button
                                    type="button"
                                    onClick={() => handleExecuteXmlInjection(msg.comparisonReport)}
                                    disabled={isInjectingXml}
                                    className={`px-4 py-2.5 rounded-md text-xs font-mono font-bold tracking-wider uppercase inline-flex items-center justify-center gap-2 transition-all cursor-pointer shrink-0 ${isDarkMode
                                      ? 'bg-white hover:bg-zinc-200 text-zinc-950 disabled:bg-zinc-700 disabled:text-zinc-400'
                                      : 'bg-zinc-950 hover:bg-zinc-800 text-white disabled:bg-zinc-300 disabled:text-zinc-500'
                                      }`}
                                  >
                                    {isInjectingXml ? (
                                      <>
                                        <RefreshCw size={13} className="animate-spin" />
                                        <span>Injecting into XML...</span>
                                      </>
                                    ) : (
                                      <>
                                        <Zap size={13} />
                                        <span>Inject {msg.comparisonReport.detected_changes.length} Changes into XML</span>
                                      </>
                                    )}
                                  </button>
                                </div>
                              </div>
                            </motion.div>
                          )}
                        </div>
                      )}

                      {/* ── UPLOADER INLINE CUANDO SE REQUIERE XML ── */}
                      {msg.needs_upload && (
                        <motion.div
                          initial={{ opacity: 0, y: 8 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ delay: 0.08, duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
                          onClick={() => xmlFileInputRef.current?.click()}
                          className={`mt-3 p-4 border-2 border-dashed rounded-xl backdrop-blur-xl transition-all text-center cursor-pointer group shadow-sm ${isDarkMode
                            ? 'border-white/15 hover:border-white/40 bg-[#09090b]/55 hover:bg-[#09090b]/75 text-zinc-200'
                            : 'border-slate-300 hover:border-slate-800 bg-white/75 hover:bg-white/90 text-slate-800'
                            }`}
                        >
                          <UploadCloud size={28} className={`mx-auto mb-1.5 group-hover:scale-110 transition-transform ${isDarkMode ? 'text-zinc-300' : 'text-slate-700'}`} />
                          <h4 className={`text-xs font-bold ${isDarkMode ? 'text-white' : 'text-slate-800'}`}>
                            Drag or click to upload your master XML catalog
                          </h4>
                          <p className={`text-[10.5px] mt-0.5 ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                            Supported formats: .xml from CET Designer or Catalog Creator. It will be mounted instantly in memory.
                          </p>
                        </motion.div>
                      )}

                      {/* ── STAGING BOARD & XML DIFF PREVIEW ── */}
                      {msg.staged_result && msg.staged_result.items && msg.staged_result.items.length > 0 && (
                        <motion.div
                          initial={{ opacity: 0, y: 10, scale: 0.995 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          transition={{ delay: 0.06, duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
                          className={`w-full min-w-0 max-w-full box-border mt-4 border rounded-xl overflow-hidden shadow-xs backdrop-blur-xl alysa-card-stagger ${isDarkMode ? 'border-white/10 bg-[#09090b]/80 text-zinc-100' : 'border-[#18181b]/25 bg-white/95 text-slate-700'}`}
                        >
                          <div className={`p-3.5 border-b flex flex-wrap items-center justify-between gap-2 ${isDarkMode ? 'bg-white/5 border-white/10' : 'bg-gradient-to-r from-[#18181b]/12 via-[#18181b]/6 to-transparent border-[#18181b]/15'}`}>
                            <div>
                              <div className="flex items-center gap-1.5">
                                <Table size={14} className={isDarkMode ? 'text-white' : 'text-[#18181b]'} />
                                <h4 className={`text-xs font-bold uppercase tracking-wider font-sans ${isDarkMode ? 'text-white' : 'text-[#18181b]'}`}>
                                  Surgical Staging & XML Diff Board
                                </h4>
                                <span className={`px-2 py-0.5 rounded-md text-[9.5px] font-mono font-bold shadow-xs ${isDarkMode ? 'bg-white text-zinc-950' : 'bg-[#18181b] text-white'}`}>
                                  {msg.staged_result.items.length} {msg.staged_result.items.length === 1 ? 'Change' : 'Changes'}
                                </span>
                              </div>
                              <p className={`text-[11px] mt-0.5 font-medium ${isDarkMode ? 'text-zinc-400' : 'text-[#18181b]/75'}`}>
                                Structured in-memory record of changes collected during the conversation.
                              </p>
                            </div>

                            {/* Estado de recopilación en memoria (Sin inyección al XML) */}
                            <div className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 border shadow-xs ${isDarkMode ? 'bg-white/10 border-white/15 text-zinc-200' : 'bg-[#18181b]/10 border-[#18181b]/15 text-[#18181b]'
                              }`}>
                              <Layers size={13} className={isDarkMode ? 'text-zinc-300' : 'text-[#18181b]'} />
                              <span>Collected Changes</span>
                            </div>
                          </div>

                          <div className={`alysa-x-scroll custom-scrollbar overflow-x-auto max-h-[380px] pb-1 cursor-grab active:cursor-grabbing ${!isDarkMode ? 'alysa-light-scroll' : ''}`}>
                            <table className={`w-max min-w-full text-left text-xs ${isDarkMode ? 'text-zinc-300' : 'text-slate-700'}`}>
                              <thead className={`${isDarkMode ? 'bg-white/5 border-white/10 text-zinc-200' : 'bg-[#18181b]/5 border-[#18181b]/15 text-[#18181b]'} sticky top-0 z-10 border-b font-bold text-[10px] uppercase tracking-wider`}>
                                <tr>
                                  <th className="px-3.5 py-2.5">SKU / Node</th>
                                  <th className="px-3.5 py-2.5">Node Type</th>
                                  <th className="px-3.5 py-2.5">Detail / Option</th>
                                  <th className="px-3.5 py-2.5 text-right">Current</th>
                                  <th className="px-3.5 py-2.5 text-right">New</th>
                                  <th className="px-3.5 py-2.5 text-right">Variation</th>
                                  <th className="px-3.5 py-2.5 text-center">Status</th>
                                </tr>
                              </thead>
                              <tbody className={`divide-y ${isDarkMode ? 'divide-white/10' : 'divide-[#18181b]/10'}`}>
                                {msg.staged_result.items.map((item, itemIdx) => {
                                  const isOption = String(item.target_type || item.type || '').toLowerCase().includes('option');
                                  const isMatched = item.status === 'MATCHED' || (!item.status && item.old_price != null);
                                  const pct = item.percent_delta != null ? item.percent_delta : (item.diff_pct != null ? item.diff_pct : (item.pct != null ? item.pct : null));
                                  const isPositive = pct != null && pct >= 0;
                                  return (
                                    <tr
                                      key={itemIdx}
                                      className={`transition-colors ${isDarkMode ? 'hover:bg-white/5' : 'hover:bg-[#18181b]/5'}`}
                                    >
                                      <td className={`px-3.5 py-2.5 font-mono font-bold ${isDarkMode ? 'text-white' : 'text-[#18181b]'} text-xs`}>
                                        {item.sku}
                                      </td>
                                      <td className="px-3.5 py-2.5">
                                        <span
                                          className={`inline-block px-1.5 py-0.5 rounded text-[9.5px] font-mono font-bold ${isOption
                                            ? isDarkMode ? 'bg-white/15 text-white border border-white/25' : 'bg-[#18181b]/15 text-[#18181b] border border-[#18181b]/25'
                                            : isDarkMode ? 'bg-white/10 text-zinc-300 border border-white/20' : 'bg-[#18181b]/10 text-[#18181b] border border-[#18181b]/20'
                                            }`}
                                        >
                                          {isOption ? '<OptionPrice>' : '<Price>'}
                                        </span>
                                      </td>
                                      <td
                                        className={`px-3.5 py-2.5 text-[11px] ${isDarkMode ? 'text-zinc-300' : 'text-[#18181b]/80'} max-w-[140px] truncate font-medium`}
                                        title={item.matched_option_name || item.option_name || item.option_code || item.option}
                                      >
                                        {item.matched_option_name || item.option_name || item.option_code || item.option || 'Base Price'}
                                      </td>
                                      <td className={`px-3.5 py-2.5 text-right font-mono ${isDarkMode ? 'text-zinc-400' : 'text-[#18181b]/60'} text-xs`}>
                                        {item.old_price != null ? `$${item.old_price}` : <span className={isDarkMode ? 'text-zinc-600' : 'text-[#18181b]/40'}>—</span>}
                                      </td>
                                      <td className={`px-3.5 py-2.5 text-right font-mono font-bold ${isDarkMode ? 'text-white' : 'text-[#18181b]'} text-xs`}>
                                        ${item.new_price != null ? item.new_price : item.new_value}
                                      </td>
                                      <td className={`px-3.5 py-2.5 text-right font-mono font-bold text-xs ${isDarkMode ? 'text-white' : 'text-[#18181b]'}`}>
                                        {pct != null ? (
                                          <span className={`${isDarkMode ? 'bg-white/15 text-white' : 'bg-[#18181b]/10 text-[#18181b]'} px-1.5 py-0.5 rounded`}>
                                            {isPositive ? `+${pct}%` : `${pct}%`}
                                          </span>
                                        ) : (
                                          <span className={`${isDarkMode ? 'text-zinc-600' : 'text-[#18181b]/40'} font-normal`}>—</span>
                                        )}
                                      </td>
                                      <td className="px-3.5 py-2.5 text-center">
                                        {isMatched ? (
                                          <span className={`inline-flex items-center gap-1 text-[10px] font-semibold ${isDarkMode ? 'text-white bg-white/10 border-white/20' : 'text-[#18181b] bg-[#18181b]/12 border-[#18181b]/25'} px-2 py-0.5 rounded-md border`}>
                                            <CheckCircle2 size={10} className={isDarkMode ? 'text-white' : 'text-[#18181b]'} />
                                            Verified
                                          </span>
                                        ) : (
                                          <span
                                            className={`inline-flex items-center gap-1 text-[10px] font-medium ${isDarkMode ? 'text-zinc-400 bg-white/10 border-white/20' : 'text-[#18181b] bg-[#18181b]/10 border-[#18181b]/20'} px-2 py-0.5 rounded-md border`}
                                            title={item.reason}
                                          >
                                            <AlertCircle size={10} className={isDarkMode ? 'text-zinc-400' : 'text-[#18181b]'} />
                                            Not in XML
                                          </span>
                                        )}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>

                          <div className={`p-2.5 border-t flex items-center justify-between ${isDarkMode ? 'bg-white/5 border-white/10' : 'bg-[#18181b]/5 border-[#18181b]/15'}`}>
                            <span className={`text-[10.5px] ${isDarkMode ? 'text-zinc-300' : 'text-[#18181b]/80'} font-medium`}>
                              Catalog: <strong className={isDarkMode ? 'text-white' : 'text-[#18181b]'}>{activeCatalogName || context || 'General Process'}</strong>
                            </span>
                            {msg.committed && (
                              <button
                                onClick={handleDownloadXml}
                                className={`flex items-center gap-1.5 px-3 py-1 rounded-md ${isDarkMode ? 'bg-white text-zinc-950 font-bold hover:bg-zinc-200' : 'bg-[#18181b] hover:bg-[#09090b] text-white'} text-[11px] font-bold shadow-xs transition-all cursor-pointer`}
                              >
                                <Download size={12} />
                                Download Updated XML
                              </button>
                            )}
                          </div>
                        </motion.div>
                      )}

                      {/* ── ENTREGABLES FINALES (4 CARDS EDITORIALES + BOTONES OUTLINE CON HOVER ANIMADO) ── */}
                      {(msg.showDownloadCard || msg.xmlDownloadAvailable || msg.isXmlSuccess) && (() => {
                        const nextMsg = messages[idx + 1] || null;
                        const meta =
                          msg.auditPdfReport ||
                          (nextMsg?.auditPdfReport && !(nextMsg.showDownloadCard || nextMsg.xmlDownloadAvailable || nextMsg.isXmlSuccess)
                            ? nextMsg.auditPdfReport
                            : null);
                        const cardSurface = isDarkMode
                          ? 'bg-[#09090b]/60 border-white/12 hover:border-white/25 text-zinc-100 backdrop-blur-md'
                          : 'bg-white/80 border-zinc-200 hover:border-zinc-400 text-zinc-900 backdrop-blur-md';
                        const outlineBtn = isDarkMode
                          ? 'relative overflow-hidden group px-3.5 py-1.5 text-[11.5px] font-medium tracking-wide bg-transparent border border-white/25 text-zinc-100 hover:border-white hover:text-zinc-950 transition-colors duration-300 cursor-pointer rounded-md active:scale-[0.98] disabled:opacity-45 disabled:cursor-wait'
                          : 'relative overflow-hidden group px-3.5 py-1.5 text-[11.5px] font-medium tracking-wide bg-transparent border border-zinc-900/25 text-zinc-900 hover:border-zinc-950 hover:text-white transition-colors duration-300 cursor-pointer rounded-md active:scale-[0.98] disabled:opacity-45 disabled:cursor-wait';
                        const btnSweep = isDarkMode
                          ? 'pointer-events-none absolute inset-0 bg-white -translate-x-full group-hover:translate-x-0 group-disabled:-translate-x-full transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]'
                          : 'pointer-events-none absolute inset-0 bg-zinc-950 -translate-x-full group-hover:translate-x-0 group-disabled:-translate-x-full transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]';

                        return (
                          <motion.div
                            initial={{ opacity: 0, y: 8 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: 0.08, duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                            className="w-full min-w-0 max-w-full box-border mt-2.5 bg-transparent"
                          >
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                              {/* CARD 1: XML */}
                              <div className={`border rounded-lg px-4 py-3.5 flex flex-col justify-between gap-3 transition-colors duration-300 ${cardSurface}`}>
                                <div>
                                  <h4 className={`text-[12.5px] font-semibold tracking-tight ${isDarkMode ? 'text-white' : 'text-zinc-950'}`}>
                                    XML Catalog
                                  </h4>
                                  <p className={`text-[11px] mt-0.5 ${isDarkMode ? 'text-zinc-400' : 'text-zinc-500'}`}>
                                    CET Designer XML
                                  </p>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (onOpenToolPanel) {
                                        onOpenToolPanel('xml_viewer');
                                      } else if (typeof window !== 'undefined') {
                                        window.dispatchEvent(new CustomEvent('navigateTo', { detail: 'xml_viewer' }));
                                      }
                                    }}
                                    className={outlineBtn}
                                    title="Open Certified XML & Matrix Viewer"
                                  >
                                    <span aria-hidden="true" className={btnSweep} />
                                    <span className="relative z-10">XML &amp; Matrix Review</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={handleDownloadXml}
                                    className={outlineBtn}
                                  >
                                    <span aria-hidden="true" className={btnSweep} />
                                    <span className="relative z-10">Download .XML</span>
                                  </button>
                                </div>
                              </div>

                              {/* CARD 2: EXCEL */}
                              <div className={`border rounded-lg px-4 py-3.5 flex flex-col justify-between gap-3 transition-colors duration-300 ${cardSurface}`}>
                                <div>
                                  <h4 className={`text-[12.5px] font-semibold tracking-tight ${isDarkMode ? 'text-white' : 'text-zinc-950'}`}>
                                    Price Matrix
                                  </h4>
                                  <p className={`text-[11px] mt-0.5 ${isDarkMode ? 'text-zinc-400' : 'text-zinc-500'}`}>
                                    Updated Excel workbook
                                  </p>
                                </div>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={Boolean(downloadingExcelId)}
                                    onClick={() => handleDownloadUpdatedExcel(meta, msg.id)}
                                    className={outlineBtn}
                                  >
                                    <span aria-hidden="true" className={btnSweep} />
                                    <span className="relative z-10">
                                      {downloadingExcelId === msg.id ? 'Exporting...' : 'Download .XLSX'}
                                    </span>
                                  </button>
                                </div>
                              </div>

                              {/* CARD 3: DISCREPANCIES CSV */}
                              <div className={`border rounded-lg px-4 py-3.5 flex flex-col justify-between gap-3 transition-colors duration-300 ${cardSurface}`}>
                                <div>
                                  <h4 className={`text-[12.5px] font-semibold tracking-tight ${isDarkMode ? 'text-white' : 'text-zinc-950'}`}>
                                    Audit Discrepancies
                                  </h4>
                                  <p className={`text-[11px] mt-0.5 ${isDarkMode ? 'text-zinc-400' : 'text-zinc-500'}`}>
                                    Cell-by-cell diff log
                                  </p>
                                </div>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={Boolean(exportingCsvId)}
                                    onClick={() => handleExportDiscrepanciesCsv(meta, msg.id)}
                                    className={outlineBtn}
                                  >
                                    <span aria-hidden="true" className={btnSweep} />
                                    <span className="relative z-10">
                                      {exportingCsvId === msg.id ? 'Exporting...' : 'Export Discrepancies (.csv)'}
                                    </span>
                                  </button>
                                </div>
                              </div>

                              {/* CARD 4: CLIENT PDF */}
                              <div className={`border rounded-lg px-4 py-3.5 flex flex-col justify-between gap-3 transition-colors duration-300 ${cardSurface}`}>
                                <div>
                                  <h4 className={`text-[12.5px] font-semibold tracking-tight ${isDarkMode ? 'text-white' : 'text-zinc-950'}`}>
                                    Client Audit Report
                                  </h4>
                                  <p className={`text-[11px] mt-0.5 ${isDarkMode ? 'text-zinc-400' : 'text-zinc-500'}`}>
                                    Executive audit PDF
                                  </p>
                                </div>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={Boolean(downloadingAuditPdfId)}
                                    onClick={() => handleDownloadAuditPdf(meta, msg.id)}
                                    className={outlineBtn}
                                  >
                                    <span aria-hidden="true" className={btnSweep} />
                                    <span className="relative z-10">
                                      {downloadingAuditPdfId === msg.id ? 'Generating...' : 'Download Audit .PDF'}
                                    </span>
                                  </button>
                                </div>
                              </div>
                            </div>
                            <CertifiedXmlMatrixPreview isDarkMode={isDarkMode} catalogName={activeCatalogName} />
                          </motion.div>
                        );
                      })()}

                      {/* ── FALLBACK MONOCROMÁTICO PARA MENSAJES HISTÓRICOS QUE SOLO TRAEN auditPdfReport ── */}
                      {msg.auditPdfReport && !(msg.showDownloadCard || msg.xmlDownloadAvailable || msg.isXmlSuccess) && (
                        <motion.div
                          initial={{ opacity: 0, y: 8 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ delay: 0.08, duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                          className={`w-full min-w-0 max-w-full box-border mt-2.5 px-4 py-3.5 border rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${isDarkMode
                            ? 'bg-[#09090b]/60 border-white/12 text-zinc-100 backdrop-blur-md'
                            : 'bg-white/80 border-zinc-200 text-zinc-900 backdrop-blur-md'
                            }`}
                        >
                          <div className="min-w-0">
                            <h4 className={`text-[12.5px] font-semibold tracking-tight truncate ${isDarkMode ? 'text-white' : 'text-zinc-950'}`}>
                              Client Audit Report
                            </h4>
                            <p className={`text-[11px] mt-0.5 truncate ${isDarkMode ? 'text-zinc-400' : 'text-zinc-500'}`}>
                              {msg.auditPdfReport.catalog_name || 'Catalog.xml'} · Executive audit PDF
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={Boolean(downloadingAuditPdfId)}
                            onClick={() => handleDownloadAuditPdf(msg.auditPdfReport, msg.id)}
                            className={isDarkMode
                              ? 'relative overflow-hidden group px-3.5 py-1.5 text-[11.5px] font-medium tracking-wide bg-transparent border border-white/25 text-zinc-100 hover:border-white hover:text-zinc-950 transition-colors duration-300 cursor-pointer rounded-md shrink-0 active:scale-[0.98] disabled:opacity-45 disabled:cursor-wait'
                              : 'relative overflow-hidden group px-3.5 py-1.5 text-[11.5px] font-medium tracking-wide bg-transparent border border-zinc-900/25 text-zinc-900 hover:border-zinc-950 hover:text-white transition-colors duration-300 cursor-pointer rounded-md shrink-0 active:scale-[0.98] disabled:opacity-45 disabled:cursor-wait'
                            }
                          >
                            <span
                              aria-hidden="true"
                              className={isDarkMode
                                ? 'pointer-events-none absolute inset-0 bg-white -translate-x-full group-hover:translate-x-0 group-disabled:-translate-x-full transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]'
                                : 'pointer-events-none absolute inset-0 bg-zinc-950 -translate-x-full group-hover:translate-x-0 group-disabled:-translate-x-full transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]'
                              }
                            />
                            <span className="relative z-10">
                              {downloadingAuditPdfId === msg.id ? 'Generating...' : 'Download Audit .PDF'}
                            </span>
                          </button>
                        </motion.div>
                      )}
                    </>
                  ) : msg.isXmlUpload || (msg.text && (msg.text.includes("Archivo XML adjunto para ingestión:") || msg.text.includes("XML file attached for ingestion:"))) ? (
                    (() => {
                      const fnMatch = msg.fileName || (msg.text.match(/`([^`]+)`/) ? msg.text.match(/`([^`]+)`/)[1] : "catalog.xml");
                      const sizeMatch = msg.fileSizeKb || (msg.text.match(/\(([0-9.]+)\s*KB\)/i) ? msg.text.match(/\(([0-9.]+)\s*KB\)/i)[1] : null);
                      const isUploading = msg.uploadStatus === "uploading";
                      const isError = msg.uploadStatus === "error";

                      return (
                        <div className={`space-y-2 ${isDarkMode ? 'text-zinc-950' : 'text-white'} min-w-[240px] sm:min-w-[280px]`}>
                          <div className="flex items-center gap-2.5">
                            <div className={`w-8 h-8 rounded-lg ${isDarkMode ? 'bg-zinc-900/10' : 'bg-white/15'} flex items-center justify-center shrink-0`}>
                              <FileCode2 size={16} className={isDarkMode ? 'text-zinc-950' : 'text-white'} />
                            </div>
                            <div className="min-w-0 flex-1">
                              <span className={`text-[11px] font-medium ${isDarkMode ? 'text-zinc-700' : 'text-white/80'} block leading-tight`}>
                                XML file attached for ingestion:
                              </span>
                              <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                                <span className={`font-mono font-bold text-xs ${isDarkMode ? 'bg-zinc-900/10 text-zinc-950' : 'bg-white/20 text-white'} px-2 py-0.5 rounded-md tracking-wide`}>
                                  {fnMatch}
                                </span>
                                {sizeMatch && (
                                  <span className={`text-[10.5px] font-mono ${isDarkMode ? 'text-zinc-600' : 'text-white/75'}`}>
                                    ({sizeMatch} KB)
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Barra de progreso interactiva */}
                          <div className="pt-1">
                            <div className={`w-full ${isDarkMode ? 'bg-zinc-900/10' : 'bg-white/20'} rounded-full h-1.5 overflow-hidden`}>
                              <motion.div
                                initial={{ width: "25%" }}
                                animate={{
                                  width: isUploading ? "80%" : isError ? "100%" : "100%"
                                }}
                                transition={{
                                  duration: isUploading ? 1.5 : 0.4,
                                  ease: "easeOut"
                                }}
                                className={`h-full rounded-full ${isError
                                  ? "bg-rose-500"
                                  : isUploading
                                    ? isDarkMode ? "bg-zinc-900/80 animate-pulse" : "bg-white/80 animate-pulse"
                                    : isDarkMode ? "bg-zinc-950" : "bg-white"
                                  }`}
                              />
                            </div>
                            <div className={`flex items-center justify-between text-[10px] font-mono ${isDarkMode ? 'text-zinc-800' : 'text-white/85'} mt-1.5`}>
                              {isUploading ? (
                                <>
                                  <span className="flex items-center gap-1.5 font-medium">
                                    <RefreshCw size={10} className={`animate-spin ${isDarkMode ? 'text-zinc-950' : 'text-white'}`} />
                                    Uploading and ingesting in memory...
                                  </span>
                                  <span>80%</span>
                                </>
                              ) : isError ? (
                                <>
                                  <span className="text-rose-600 font-medium">Upload error</span>
                                  <span>Failed</span>
                                </>
                              ) : (
                                <>
                                  <span className={`flex items-center gap-1 font-semibold ${isDarkMode ? 'text-zinc-950' : 'text-white'}`}>
                                    <Check size={12} className={isDarkMode ? 'text-zinc-950' : 'text-white'} />
                                    File uploaded and ingested
                                  </span>
                                  <span className={`font-bold ${isDarkMode ? 'text-zinc-950' : 'text-white'}`}>100%</span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })()
                  ) : (
                    <UserStructuredMessage
                      text={msg.text}
                      isDarkMode={isDarkMode}
                      isInsideBubble={!isStructuredUser}
                    />
                  )}
                </div>
              </div>
            </>
          )}
        </motion.div>
      );
    });
  }, [messages, isDarkMode, dbCsvRaw, dbXmlRaw, activeCatalogName, context, renderTool, handleCommandSelect, handleDownloadXml, handleDownloadUpdatedExcel, handleExportDiscrepanciesCsv, handleDownloadAuditPdf, downloadingAuditPdfId, downloadingExcelId, exportingCsvId, handleExecuteXmlInjection, isInjectingXml, onOpenToolPanel]);

  const hasMasterCatalogLoaded = Array.isArray(messages) && messages.some(
    (m) =>
      m?.toolId === 'chat_price_list_matcher' ||
      m?.toolId === 'xml_preview' ||
      m?.xmlIngested ||
      (typeof m?.text === 'string' && m.text.includes('Master XML Catalog Ingested'))
  );

  return (
    <div
      onDragOver={(e) => {
        if (hasMasterCatalogLoaded) return;
        e.preventDefault();
        setDragActiveXml(true);
      }}
      onDragLeave={(e) => {
        if (hasMasterCatalogLoaded) return;
        e.preventDefault();
        setDragActiveXml(false);
      }}
      onDrop={(e) => {
        if (hasMasterCatalogLoaded) return;
        e.preventDefault();
        setDragActiveXml(false);
        const file = e.dataTransfer.files?.[0];
        if (file) handleUniversalFileUpload(file);
      }}
      className="w-full h-full flex flex-col font-sans text-gray-900 overflow-hidden relative bg-transparent"
    >
      {/* Overlay al arrastrar archivo XML o Matriz CSV */}
      {!hasMasterCatalogLoaded && dragActiveXml && (
        <div className="absolute inset-0 z-50 bg-[#09090b]/80 backdrop-blur-md border-2 border-dashed border-white/40 rounded-xl flex flex-col items-center justify-center pointer-events-none p-6 animate-fadeIn">
          <UploadCloud size={56} className="text-white animate-bounce mb-3" />
          <h3 className="text-base sm:text-lg font-bold text-white tracking-wide">Drop your master XML file or CSV Matrix here</h3>
          <p className="text-xs sm:text-sm text-zinc-300 mt-1.5 max-w-md text-center">
            Supports CET Designer <strong className="text-white">.xml</strong> catalogs or new price <strong className="text-white">.csv / .xlsx</strong> matrices (<span className="font-mono text-zinc-200">csv_new_raw</span>)
          </p>
        </div>
      )}

      {/* Isla flotante discreta con el XML activo en este chat */}
      {activeCatalogName && activeCatalogName !== 'General Process.xml' && (
        <div className="absolute top-3 right-3 z-30 pointer-events-none select-none max-w-[220px]">
          <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#09090b]/85 border border-white/10 text-zinc-200 backdrop-blur-md shadow-md text-[10.5px] font-mono">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
            <span className="truncate">{activeCatalogName}</span>
          </div>
        </div>
      )}

      {/* ── MAIN SCROLLABLE CONTAINER ── */}
      <main
        ref={scrollContainerRef}
        style={{
          WebkitOverflowScrolling: 'touch',
          transform: 'translateZ(0)',
          willChange: 'scroll-position'
        }}
        className="relative z-10 flex-1 min-h-0 overflow-y-auto overscroll-contain scrollbar-thin scrollbar-thumb-gray-300/50 scrollbar-track-transparent"
      >
        {messages.length === 0 ? (
          /* ── HOME (HERO PRESENTATION & CENTERED CARD) ── */
          <div className="w-full max-w-[840px] mx-auto min-h-full flex flex-col justify-center items-center py-8 px-4">
            {/* Hero Presentation Header: Solo Logo SVG */}
            <motion.div
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
              className="text-center mb-8 w-full flex flex-col items-center select-none"
            >
              <div className="flex flex-col items-center justify-center transition-transform duration-300 hover:scale-[1.02]">
                <AlysaWordmark className={`h-16 sm:h-20 md:h-24 w-auto ${isDarkMode ? 'text-white drop-shadow-[0_0_15px_rgba(255,255,255,0.35)]' : 'text-[#18181b] drop-shadow-[0_0_15px_rgba(0,0,0,0.15)]'}`} />
                <span className={`mt-2.5 text-[10px] sm:text-[11px] font-medium uppercase tracking-[0.22em] ${isDarkMode ? 'text-zinc-400' : 'text-zinc-500'}`}>
                  AI Autonomous Logic &amp; Yield System Architect
                </span>
              </div>
            </motion.div>

            {/* Centered Professional Input Card */}
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.12, duration: 0.5 }}
              className="w-full"
            >
              {renderInputCard(true)}
            </motion.div>

            {/* Quick Prompts below input */}
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.24, duration: 0.5 }}
              className="w-full mt-4 flex items-center justify-center gap-2 flex-wrap"
            >
              {QUICK_PROMPTS.map(({ icon: Icon, label, q }) => (
                <button
                  key={label}
                  onClick={() => sendMessage(q)}
                  title={q}
                  className={`flex items-center gap-2 px-3.5 py-2 rounded-xl ${isDarkMode ? 'bg-[#09090b]/50 border-white/10 hover:border-white/30 hover:bg-white/[0.08] text-zinc-300 hover:text-white shadow-[0_4px_16px_rgba(0,0,0,0.4),inset_0_1px_0_0_rgba(255,255,255,0.08)]' : 'bg-white/70 border-white/80 hover:border-[#18181b]/40 hover:bg-white text-gray-700 shadow-[0_2px_8px_-2px_rgba(0,0,0,0.04)]'} backdrop-blur-xl border hover:-translate-y-0.5 hover:shadow-md transition-all duration-200 group text-[12px] cursor-pointer`}
                >
                  <div className={`w-5 h-5 rounded-lg ${isDarkMode ? 'bg-white/10 text-white group-hover:bg-white/20' : 'bg-[#18181b]/10 text-[#18181b] group-hover:bg-[#18181b]/20'} flex items-center justify-center transition-colors flex-shrink-0`}>
                    <Icon size={12} />
                  </div>
                  <span className={`font-semibold ${isDarkMode ? 'text-zinc-100' : 'text-gray-800'} whitespace-nowrap`}>{label}</span>
                </button>
              ))}
            </motion.div>

            <motion.p
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.35, duration: 0.5 }}
              className={`text-center mt-6 text-[10.5px] ${isDarkMode ? 'text-zinc-500' : 'text-gray-400'} tracking-wide`}
            >
              © 2026 GLYNNE S.A.S. All rights reserved. Creators and developers of Alysa and its underlying processes.
            </motion.p>
          </div>
        ) : (
          /* ── ACTIVE CHAT STREAM ── */
          <div className="w-full max-w-[1000px] mx-auto flex flex-col px-5 max-[700px]:px-3 min-h-full">
            <div className="flex flex-col gap-6 py-7">
              <AnimatePresence initial={false}>
                {renderedMessagesList}
              </AnimatePresence>

              {/* Typing indicator */}
              {isLoading && (
                <motion.div
                  initial={{ opacity: 0, y: 15, x: -10, scale: 0.95 }}
                  animate={{ opacity: 1, y: 0, x: 0, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.2 } }}
                  transition={{ duration: 0.4, ease: [0.23, 1, 0.32, 1] }}
                  className="flex gap-3 items-start max-[700px]:flex-col max-[700px]:gap-1.5"
                >
                  <div className="flex-shrink-0 flex items-center justify-center pt-0.5">
                    <AlysaSvgIcon className="w-7 h-7 drop-shadow-sm" />
                  </div>
                  <div className="flex flex-col items-start gap-1">
                    <div className="flex items-baseline gap-2">
                      <span className={`text-[10.5px] ${isDarkMode ? 'text-zinc-300' : 'text-gray-500'} font-medium animate-pulse`}>
                        Alysa is analyzing your query in memory...
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 py-2.5">
                      {[0, 1, 2].map((i) => (
                        <motion.span
                          key={i}
                          initial={{ opacity: 0.3, y: 0 }}
                          animate={{ opacity: 1, y: [-2, 2, -2] }}
                          transition={{
                            duration: 0.8,
                            repeat: Infinity,
                            ease: "easeInOut",
                            delay: i * 0.15
                          }}
                          className={`w-1.5 h-1.5 rounded-full ${isDarkMode ? 'bg-white' : 'bg-[#18181b]'}`}
                        />
                      ))}
                    </div>
                  </div>
                </motion.div>
              )}

              <div ref={messagesEndRef} className="h-4" />
            </div>
          </div>
        )}
      </main>

      {/* ── INPUT (DOCKED WHEN CHATTING) ── */}
      {messages.length > 0 && (
        <footer className="relative z-20 flex-shrink-0 px-5 max-[700px]:px-2.5 pt-1.5 pb-3.5 bg-transparent border-t-0 animate-fadeIn w-full">
          {renderInputCard(false)}
          <p className="text-center mt-2 text-[10px] text-gray-400 tracking-wide">
            © 2026 GLYNNE S.A.S. All rights reserved. Creators and developers of Alysa and its underlying processes.
          </p>
        </footer>
      )}

      {/* ── MODAL DE GUÍA IA (20 PREGUNTAS ORIENTATIVAS) ── */}
      <AnimatePresence>
        {showAiGuideModal && (
          <div
            onClick={() => setShowAiGuideModal(false)}
            className="fixed inset-0 z-[1000] flex items-center justify-center p-3 md:p-6 backdrop-blur-md bg-transparent"
          >
            <motion.div
              onClick={(e) => e.stopPropagation()}
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className={`w-full max-w-3xl max-h-[85vh] rounded-2xl flex flex-col overflow-hidden shadow-2xl transition-colors ${isDarkMode
                ? "bg-[#09090b]/85 border border-white/15 text-zinc-100 shadow-[0_25px_60px_-15px_rgba(0,0,0,0.85),inset_0_1px_0_0_rgba(255,255,255,0.1)] backdrop-blur-2xl"
                : "bg-white border border-slate-200/90 text-slate-800"
                }`}
            >
              {/* Header del Modal */}
              <div className={`px-5 py-4 border-b flex items-center justify-between flex-shrink-0 transition-colors ${isDarkMode
                ? "bg-gradient-to-r from-white/[0.04] via-transparent to-white/[0.04] border-white/10"
                : "bg-gradient-to-r from-slate-50 via-white to-slate-50 border-slate-100"
                }`}>
                <div className="flex items-center gap-3">
                  <div className={`w-9 h-9 rounded-lg flex items-center justify-center shadow-sm transition-colors ${isDarkMode
                    ? "bg-white/10 border border-white/20 text-white"
                    : "bg-[#18181b]/10 border border-[#18181b]/20 text-[#18181b]"
                    }`}>
                    <Sparkles size={18} />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className={`text-[15px] font-bold tracking-tight transition-colors ${isDarkMode ? "text-white" : "text-gray-900"
                        }`}>
                        AI Guidance & Documentation
                      </h3>
                      <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md transition-colors ${isDarkMode ? "bg-white text-zinc-950 shadow-sm" : "bg-[#18181b] text-white"
                        }`}>
                        20 Questions
                      </span>
                    </div>
                    <p className={`text-[11.5px] mt-0.5 transition-colors ${isDarkMode ? "text-zinc-400" : "text-gray-500"
                      }`}>
                      Select a key question to query Alysa Copilot and receive instant architectural guidance.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setShowAiGuideModal(false)}
                  className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors ${isDarkMode
                    ? "text-zinc-400 hover:text-white hover:bg-white/10"
                    : "text-gray-400 hover:text-gray-700 hover:bg-gray-100"
                    }`}
                >
                  <X size={18} />
                </button>
              </div>

              {/* Filtro y Búsqueda */}
              <div className={`px-5 py-3 border-b flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center justify-between flex-shrink-0 transition-colors ${isDarkMode
                ? "border-white/10 bg-white/[0.02]"
                : "border-slate-100 bg-slate-50/50"
                }`}>
                <div className="relative flex-1">
                  <Search size={14} className={`absolute left-3 top-1/2 -translate-y-1/2 ${isDarkMode ? "text-zinc-400" : "text-gray-400"}`} />
                  <input
                    type="text"
                    value={guideSearch}
                    onChange={(e) => setGuideSearch(e.target.value)}
                    placeholder="Filter questions by keyword (XML, audit, margins, CET, etc.)..."
                    className={`w-full rounded-lg pl-9 pr-3 py-1.5 text-[12.5px] transition-all focus:outline-none ${isDarkMode
                      ? "bg-white/[0.05] border border-white/15 text-white placeholder-zinc-500 focus:border-white/40 focus:ring-2 focus:ring-white/10"
                      : "bg-white border border-slate-200 text-gray-800 placeholder-gray-400 focus:border-[#18181b] focus:ring-2 focus:ring-[#18181b]/10"
                      }`}
                  />
                  {guideSearch && (
                    <button
                      onClick={() => setGuideSearch("")}
                      className={`absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] ${isDarkMode ? "text-zinc-400 hover:text-zinc-200" : "text-gray-400 hover:text-gray-600"
                        }`}
                    >
                      ×
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-1 overflow-x-auto pb-1 sm:pb-0 scrollbar-none">
                  {[
                    { id: "all", label: "All" },
                    { id: "Ingestion & Upload", label: "Ingestion" },
                    { id: "XML Conversion", label: "Conversion" },
                    { id: "AI Comparison", label: "Comparison" },
                    { id: "Autonomous Pipeline", label: "Automation" },
                  ].map((cat) => (
                    <button
                      key={cat.id}
                      onClick={() => setGuideCategory(cat.id)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all whitespace-nowrap ${guideCategory === cat.id
                        ? isDarkMode
                          ? "bg-white text-zinc-950 shadow-sm"
                          : "bg-[#18181b] text-white shadow-sm"
                        : isDarkMode
                          ? "bg-white/[0.04] border border-white/10 text-zinc-300 hover:border-white/30 hover:text-white"
                          : "bg-white border border-slate-200 text-gray-600 hover:border-[#18181b]/30 hover:text-[#18181b]"
                        }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Lista de Preguntas */}
              <div className="flex-1 overflow-y-auto p-4 overscroll-contain">
                {filteredGuideQuestions.length === 0 ? (
                  <div className={`text-center py-10 ${isDarkMode ? "text-zinc-400" : "text-gray-400"}`}>
                    <p className="text-[13px]">No questions found matching &ldquo;{guideSearch}&rdquo;.</p>
                    <button
                      onClick={() => { setGuideSearch(""); setGuideCategory("all"); }}
                      className={`mt-2 text-[12px] font-semibold underline ${isDarkMode ? "text-white" : "text-[#18181b]"
                        }`}
                    >
                      View all questions
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {filteredGuideQuestions.map((item, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          setShowAiGuideModal(false);
                          sendMessage(item.q);
                        }}
                        className={`group flex flex-col justify-between p-3.5 rounded-xl transition-all text-left ${isDarkMode
                          ? "bg-white/[0.03] border border-white/10 hover:border-white/30 hover:bg-white/[0.06] hover:shadow-lg"
                          : "bg-white border border-slate-200/90 hover:border-[#18181b]/50 hover:bg-[#18181b]/[0.03] hover:shadow-md"
                          }`}
                      >
                        <div>
                          <div className="flex items-center justify-between mb-1.5">
                            <span className={`text-[9.5px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md transition-colors ${isDarkMode
                              ? "bg-white/10 text-zinc-300 group-hover:bg-white/20 group-hover:text-white"
                              : "bg-slate-100 text-slate-600 group-hover:bg-[#18181b]/10 group-hover:text-[#18181b]"
                              }`}>
                              {item.category} · {item.tag}
                            </span>
                            <ChevronRight size={14} className={`transition-all ${isDarkMode
                              ? "text-zinc-500 group-hover:text-white group-hover:translate-x-0.5"
                              : "text-gray-300 group-hover:text-[#18181b] group-hover:translate-x-0.5"
                              }`} />
                          </div>
                          <h4 className={`text-[12.5px] font-semibold leading-snug transition-colors ${isDarkMode
                            ? "text-zinc-100 group-hover:text-white"
                            : "text-gray-800 group-hover:text-[#18181b]"
                            }`}>
                            {item.q}
                          </h4>
                        </div>
                        <p className={`text-[11px] mt-2 line-clamp-2 leading-relaxed transition-colors ${isDarkMode ? "text-zinc-400" : "text-gray-500"
                          }`}>
                          {item.desc}
                        </p>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Footer del Modal */}
              <div className={`px-5 py-3 border-t flex items-center justify-between flex-shrink-0 transition-colors ${isDarkMode
                ? "bg-white/[0.02] border-white/10"
                : "bg-slate-50 border-slate-100"
                }`}>
                <span className={`text-[11px] flex items-center gap-1.5 ${isDarkMode ? "text-zinc-400" : "text-gray-500"
                  }`}>
                  <Sparkles size={13} className={isDarkMode ? "text-white" : "text-[#18181b]"} />
                  <span>Click any question to send it directly to the chat.</span>
                </span>
                <button
                  type="button"
                  onClick={() => setShowAiGuideModal(false)}
                  className={`px-3.5 py-1.5 rounded-md border text-[12px] font-medium transition-colors ${isDarkMode
                    ? "border-white/15 text-zinc-300 hover:bg-white/10 hover:text-white"
                    : "border-gray-300 text-gray-700 hover:bg-gray-100"
                    }`}
                >
                  Close
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ── MODAL AUTOMÁTICO: CATÁLOGO LISTO PARA /executeProcess ── */}
      <AnimatePresence>
        {readyToExecuteModal && (
          <div
            onClick={() => setReadyToExecuteModal(null)}
            className="fixed inset-0 z-[1010] flex items-center justify-center p-4 backdrop-blur-md bg-black/40"
          >
            <motion.div
              onClick={(e) => e.stopPropagation()}
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className={`w-full max-w-md rounded-xl overflow-hidden shadow-2xl border transition-colors ${isDarkMode
                ? "bg-[#09090b]/90 border-white/15 text-zinc-100 backdrop-blur-2xl"
                : "bg-white/95 border-slate-200 text-slate-900 backdrop-blur-xl"
                }`}
            >
              {/* Header */}
              <div className={`px-5 pt-5 pb-4 border-b flex items-start justify-between gap-3 ${isDarkMode ? "border-white/10" : "border-slate-200/80"}`}>
                <div>
                  <div className="flex items-center gap-2 mb-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    <span className={`text-[10px] font-semibold uppercase tracking-[0.14em] ${isDarkMode ? "text-zinc-400" : "text-slate-500"}`}>
                      Catalog Synchronized
                    </span>
                  </div>
                  <h3 className={`text-[15px] font-semibold tracking-tight ${isDarkMode ? "text-white" : "text-slate-900"}`}>
                    Ready to Run Process
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setReadyToExecuteModal(null)}
                  className={`w-7 h-7 rounded-md flex items-center justify-center transition-colors cursor-pointer ${isDarkMode
                    ? "text-zinc-400 hover:text-white hover:bg-white/10"
                    : "text-slate-400 hover:text-slate-800 hover:bg-slate-100"
                    }`}
                >
                  <X size={16} />
                </button>
              </div>

              {/* Body */}
              <div className="px-5 py-4 space-y-3.5">
                <p className={`text-[12.5px] leading-relaxed ${isDarkMode ? "text-zinc-300" : "text-slate-600"}`}>
                  The price matrix has been validated and saved. Do you want to run <span className={`font-mono font-semibold ${isDarkMode ? "text-white" : "text-slate-900"}`}>/executeProcess</span> now to audit discrepancies and anomalies?
                </p>

                {(readyToExecuteModal.fileName || readyToExecuteModal.catalogName) && (
                  <div className={`px-3.5 py-2.5 rounded-lg border space-y-1.5 text-[11px] font-mono ${isDarkMode
                    ? "bg-white/[0.03] border-white/10 text-zinc-300"
                    : "bg-slate-50 border-slate-200 text-slate-700"
                    }`}>
                    {readyToExecuteModal.fileName && (
                      <div className="flex items-center justify-between gap-3">
                        <span className={isDarkMode ? "text-zinc-500" : "text-slate-400"}>Price Matrix</span>
                        <span className="truncate font-semibold">{readyToExecuteModal.fileName}</span>
                      </div>
                    )}
                    {readyToExecuteModal.catalogName && (
                      <div className="flex items-center justify-between gap-3">
                        <span className={isDarkMode ? "text-zinc-500" : "text-slate-400"}>Base Catalog</span>
                        <span className="truncate font-semibold">{readyToExecuteModal.catalogName}</span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Footer */}
              <div className={`px-5 py-3.5 border-t flex items-center justify-end gap-2.5 ${isDarkMode
                ? "border-white/10 bg-white/[0.02]"
                : "border-slate-200/80 bg-slate-50/60"
                }`}>
                <button
                  type="button"
                  onClick={() => setReadyToExecuteModal(null)}
                  className={`px-3.5 py-2 rounded-md border text-[11.5px] font-medium transition-colors cursor-pointer ${isDarkMode
                    ? "border-white/15 text-zinc-400 hover:text-white hover:border-white/30"
                    : "border-slate-200 text-slate-600 hover:text-slate-900 hover:border-slate-400"
                    }`}
                >
                  Later
                </button>
                <button
                  type="button"
                  onClick={handleConfirmExecuteProcess}
                  className={`group relative overflow-hidden px-4 py-2 rounded-md border text-[11.5px] font-semibold tracking-tight transition-colors duration-300 cursor-pointer ${isDarkMode
                    ? "border-white/30 text-white hover:border-white"
                    : "border-slate-900 text-slate-900 hover:border-slate-900"
                    }`}
                >
                  <span className={`absolute inset-0 -translate-x-full group-hover:translate-x-0 transition-transform duration-300 ease-out ${isDarkMode ? "bg-white" : "bg-slate-900"}`} />
                  <span className={`relative z-10 transition-colors duration-300 ${isDarkMode ? "group-hover:text-zinc-950" : "group-hover:text-white"}`}>
                    Run /executeProcess
                  </span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Estilos globales y animaciones de keyframes aislados en React.memo */}
      <AlysaChatGlobalStyles />
    </div>
  );
}

const AlysaChatGlobalStyles = React.memo(function AlysaChatGlobalStyles() {
  return (
    <style jsx global>{`
        .orb-ring-1 { animation: orb-pulse 3s ease-in-out infinite; }
        .orb-ring-2 { animation: orb-pulse 3s ease-in-out infinite 0.6s; }
        .avatar-pulse { animation: avatar-pulse 2.5s ease-in-out infinite; }
        .dot-bounce   { animation: dot-bounce 1.2s ease-in-out infinite; }

        @keyframes mixer-bar-bounce {
          0%, 100% { height: 4px; }
          25% { height: 26px; }
          50% { height: 7px; }
          75% { height: 20px; }
        }

        @keyframes orb-pulse {
          0%, 100% { opacity: 1; transform: scale(1); }
          50%       { opacity: 0.5; transform: scale(1.08); }
        }
        @keyframes avatar-pulse {
          0%, 100% { opacity: 0.4; transform: scale(1); }
          50%       { opacity: 0;   transform: scale(1.25); }
        }
        @keyframes dot-bounce {
          0%, 80%, 100% { transform: translateY(0);   opacity: 0.4; }
          40%            { transform: translateY(-6px); opacity: 1; }
        }

        /* ── MICRO-ANIMACIONES FLUIDAS DEL CHAT, BLOQUES MARKDOWN Y TABLAS ── */
        @keyframes alysa-block-enter {
          0% {
            opacity: 0;
            transform: translateY(7px);
          }
          100% {
            opacity: 1;
            transform: translateY(0);
          }
        }

        @keyframes alysa-table-enter {
          0% {
            opacity: 0;
            transform: translateY(9px) scale(0.996);
          }
          100% {
            opacity: 1;
            transform: translateY(0) scale(1);
          }
        }

        @keyframes alysa-row-enter {
          0% {
            opacity: 0;
            transform: translateY(5px);
          }
          100% {
            opacity: 1;
            transform: translateY(0);
          }
        }

        /* Cascada orgánica en respuestas Markdown */
        .alysa-markdown-flow > p,
        .alysa-markdown-flow > h1,
        .alysa-markdown-flow > h2,
        .alysa-markdown-flow > h3,
        .alysa-markdown-flow > h4,
        .alysa-markdown-flow > ul,
        .alysa-markdown-flow > ol,
        .alysa-markdown-flow > blockquote,
        .alysa-markdown-flow > .alysa-code-wrapper,
        .alysa-markdown-flow > hr {
          animation: alysa-block-enter 0.36s cubic-bezier(0.22, 1, 0.36, 1) both;
        }

        .alysa-markdown-flow > *:nth-child(1) { animation-delay: 0ms; }
        .alysa-markdown-flow > *:nth-child(2) { animation-delay: 40ms; }
        .alysa-markdown-flow > *:nth-child(3) { animation-delay: 80ms; }
        .alysa-markdown-flow > *:nth-child(4) { animation-delay: 120ms; }
        .alysa-markdown-flow > *:nth-child(5) { animation-delay: 160ms; }
        .alysa-markdown-flow > *:nth-child(6) { animation-delay: 200ms; }
        .alysa-markdown-flow > *:nth-child(7) { animation-delay: 240ms; }
        .alysa-markdown-flow > *:nth-child(8) { animation-delay: 280ms; }
        .alysa-markdown-flow > *:nth-child(n+9) { animation-delay: 310ms; }

        /* Elementos de lista con micro-transición */
        .alysa-markdown-flow li {
          animation: alysa-row-enter 0.3s cubic-bezier(0.22, 1, 0.36, 1) both;
          transition: transform 0.18s ease, color 0.18s ease;
        }
        .alysa-markdown-flow li:nth-child(1) { animation-delay: 30ms; }
        .alysa-markdown-flow li:nth-child(2) { animation-delay: 60ms; }
        .alysa-markdown-flow li:nth-child(3) { animation-delay: 90ms; }
        .alysa-markdown-flow li:nth-child(4) { animation-delay: 120ms; }
        .alysa-markdown-flow li:nth-child(5) { animation-delay: 150ms; }
        .alysa-markdown-flow li:nth-child(n+6) { animation-delay: 180ms; }

        /* Entrada fluida para contenedores de tablas y tarjetas estructuradas */
        .alysa-table-wrapper,
        .alysa-card-stagger table {
          animation: alysa-table-enter 0.42s cubic-bezier(0.22, 1, 0.36, 1) both;
        }

        /* Cascada sutil fila por fila en todas las tablas del chat */
        .alysa-table-wrapper tbody tr,
        .alysa-card-stagger tbody tr,
        .alysa-item-stagger > * {
          animation: alysa-row-enter 0.32s cubic-bezier(0.22, 1, 0.36, 1) both;
          transition: background-color 0.18s ease, transform 0.18s ease, border-color 0.18s ease;
        }
        .alysa-table-wrapper tbody tr:nth-child(1),
        .alysa-card-stagger tbody tr:nth-child(1),
        .alysa-item-stagger > *:nth-child(1) { animation-delay: 25ms; }
        .alysa-table-wrapper tbody tr:nth-child(2),
        .alysa-card-stagger tbody tr:nth-child(2),
        .alysa-item-stagger > *:nth-child(2) { animation-delay: 50ms; }
        .alysa-table-wrapper tbody tr:nth-child(3),
        .alysa-card-stagger tbody tr:nth-child(3),
        .alysa-item-stagger > *:nth-child(3) { animation-delay: 75ms; }
        .alysa-table-wrapper tbody tr:nth-child(4),
        .alysa-card-stagger tbody tr:nth-child(4),
        .alysa-item-stagger > *:nth-child(4) { animation-delay: 100ms; }
        .alysa-table-wrapper tbody tr:nth-child(5),
        .alysa-card-stagger tbody tr:nth-child(5),
        .alysa-item-stagger > *:nth-child(5) { animation-delay: 125ms; }
        .alysa-table-wrapper tbody tr:nth-child(6),
        .alysa-card-stagger tbody tr:nth-child(6),
        .alysa-item-stagger > *:nth-child(6) { animation-delay: 150ms; }
        .alysa-table-wrapper tbody tr:nth-child(7),
        .alysa-card-stagger tbody tr:nth-child(7),
        .alysa-item-stagger > *:nth-child(7) { animation-delay: 175ms; }
        .alysa-table-wrapper tbody tr:nth-child(8),
        .alysa-card-stagger tbody tr:nth-child(8),
        .alysa-item-stagger > *:nth-child(8) { animation-delay: 200ms; }
        .alysa-table-wrapper tbody tr:nth-child(9),
        .alysa-card-stagger tbody tr:nth-child(9),
        .alysa-item-stagger > *:nth-child(9) { animation-delay: 225ms; }
        .alysa-table-wrapper tbody tr:nth-child(10),
        .alysa-card-stagger tbody tr:nth-child(10),
        .alysa-item-stagger > *:nth-child(10) { animation-delay: 250ms; }
        .alysa-table-wrapper tbody tr:nth-child(n+11),
        .alysa-card-stagger tbody tr:nth-child(n+11),
        .alysa-item-stagger > *:nth-child(n+11) { animation-delay: 275ms; }

        /* Micro-interacción en botones de comando inline */
        .alysa-cmd-btn {
          transition: transform 0.16s ease, opacity 0.16s ease;
        }
        .alysa-cmd-btn:hover {
          transform: translateY(-1px);
        }

        /* Prose markdown */
        .prose-light { font-size: 13.5px; line-height: 1.7; color: #1f2937; word-wrap: break-word; overflow-wrap: break-word; word-break: break-word; }
        .prose-light p  { margin: 0 0 10px; }
        .prose-light p:last-child { margin-bottom: 0; }
        .prose-light strong { color: #27272a; font-weight: 600; }
        .prose-light a  { color: #18181b; text-decoration: underline; text-underline-offset: 2px; }
        .prose-light code:has(.alysa-cmd-btn) { background: transparent !important; border: none !important; padding: 0 !important; font-family: inherit !important; }
        .prose-light code {
          font-size: 12px; font-family: 'JetBrains Mono', monospace;
          background: rgba(24, 24, 27, 0.08); color: #18181b;
          padding: 2px 6px; border-radius: 0px;
          border: 1px solid rgba(24, 24, 27, 0.15);
        }
        .prose-light pre:has(.alysa-cmd-btn) { background: transparent !important; border: none !important; padding: 0 !important; margin: 0 !important; box-shadow: none !important; }
        .prose-light pre {
          background: #f4f4f5; border: 1px solid #e4e4e7;
          padding: 14px; border-radius: 0px; overflow-x: auto; margin: 10px 0;
        }
        .prose-light pre code { background: transparent; border: none; color: #374151; padding: 0; }
        .prose-light ul { list-style: none; padding: 0; margin: 8px 0; }
        .prose-light ul li { padding-left: 16px; position: relative; margin-bottom: 4px; }
        .prose-light ul li::before {
          content: ''; position: absolute; left: 0; top: 9px;
          width: 5px; height: 5px; border-radius: 0px; background: #18181b;
        }
        .prose-light ol { padding-left: 20px; margin: 8px 0; }
        .prose-light h1, .prose-light h2, .prose-light h3 {
          color: #111827; font-weight: 600; margin: 16px 0 8px; letter-spacing: -0.02em;
        }

        .prose-light table {
          width: 100%; max-width: 100%; border-collapse: collapse; margin: 16px 0;
          font-size: 12.5px; border-radius: 0px; overflow: hidden;
          box-shadow: 0 1px 3px rgba(0,0,0,0.05); border: 1px solid #e5e7eb;
          display: block; overflow-x: auto; white-space: nowrap;
        }
        .prose-light th, .prose-light td {
          border: 1px solid #e5e7eb; padding: 10px 14px; text-align: left;
        }
        .prose-light th {
          background-color: #f9fafb; font-weight: 600; color: #374151; 
          text-transform: uppercase; font-size: 11px; letter-spacing: 0.05em;
        }
        .prose-light td {
          background-color: #ffffff; color: #4b5563; white-space: normal; min-width: 120px;
        }
        .prose-light tr:nth-child(even) td {
          background-color: #f9fafb;
        }

        @media (prefers-reduced-motion: reduce) {
          .orb-ring-1, .orb-ring-2, .avatar-pulse, .dot-bounce { animation: none; }
        }
      `}</style>
  );
});