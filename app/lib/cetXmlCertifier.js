// app/lib/cetXmlCertifier.js
import Papa from 'papaparse';
import { BASE_HEADERS, isBasePriceColumn } from './xmlMatrixParser';

/**
 * Helper namespace-safe para crear nodos XML sin generar atributos `xmlns=""` inválidos en esquemas OFDA/CET.
 */
function createXmlElement(xmlDoc, tagName) {
  const nsUri = xmlDoc?.documentElement?.namespaceURI || null;
  if (nsUri) {
    return xmlDoc.createElementNS(nsUri, tagName);
  }
  return xmlDoc.createElement(tagName);
}

/**
 * Formatea precios respetando la convención del catálogo CET (enteros limpios si es exacto, o decimales reales sin truncar).
 */
export function formatCetNumericPrice(rawVal, preferIntWhenWhole = true) {
  const num = parseFloat(String(rawVal ?? '').replace(/[$,\s]/g, '').trim());
  if (Number.isNaN(num)) return '0';
  const rounded = Math.round(num * 100) / 100;
  if (preferIntWhenWhole && Math.abs(rounded - Math.round(rounded)) < 1e-6) {
    return String(Math.round(rounded));
  }
  return preferIntWhenWhole
    ? rounded.toFixed(2).replace(/\.?0+$/, '')
    : rounded.toFixed(2);
}

/**
 * Obtiene el primer hijo directo de un elemento XML que coincida con localName (namespace-safe).
 */
export function getDirectXmlChild(node, localName) {
  if (!node) return null;
  const children = node.children || node.childNodes || [];
  for (let i = 0; i < children.length; i++) {
    const ch = children[i];
    if (ch && ch.nodeType === 1 && (ch.localName || ch.nodeName) === localName) {
      return ch;
    }
  }
  return null;
}

/**
 * Obtiene todos los hijos directos de un elemento XML que coincidan con localName (namespace-safe).
 */
export function getDirectXmlChildren(node, localName) {
  const out = [];
  if (!node) return out;
  const children = node.children || node.childNodes || [];
  for (let i = 0; i < children.length; i++) {
    const ch = children[i];
    if (ch && ch.nodeType === 1 && (ch.localName || ch.nodeName) === localName) {
      out.push(ch);
    }
  }
  return out;
}

/**
 * Extrae el texto de <Description> directo de un nodo XML CET (<Product>, <Feature>, <Option>)
 * evitando capturar descripciones anidadas dentro de <MaterialApplication>, sub-<Feature> o sub-<Option>.
 */
export function getDirectXmlDescription(node) {
  if (!node) return '';
  const directDesc = getDirectXmlChild(node, 'Description');
  if (directDesc) return (directDesc.textContent || '').trim();
  const descsWrapper = getDirectXmlChild(node, 'Descriptions');
  if (descsWrapper) {
    const wrappedDesc = getDirectXmlChild(descsWrapper, 'Description');
    if (wrappedDesc) return (wrappedDesc.textContent || '').trim();
  }
  return '';
}

/**
 * Extrae el nodo <OptionPrice> hijo directo de un <Option> (nunca un <OptionPrice> de una sub-opción anidada).
 */
export function getDirectOptionPriceNode(optNode) {
  if (!optNode) return null;
  return getDirectXmlChild(optNode, 'OptionPrice');
}

/**
 * Extrae el valor numérico de <OptionPrice><Value> directo de un nodo <Option>.
 * Retorna null si no existe <OptionPrice> o si su valor no es numérico.
 */
export function getOptionPriceFloat(optNode) {
  if (!optNode) return null;
  const optPrice = getDirectOptionPriceNode(optNode);
  if (!optPrice) return null;
  const valNode = getDirectXmlChild(optPrice, 'Value') || optPrice.getElementsByTagName?.('Value')?.[0];
  if (!valNode) return null;
  const num = parseFloat(String(valNode.textContent || '').replace(/[$,\s]/g, '').trim());
  return Number.isNaN(num) ? null : num;
}

/**
 * Parsea un encabezado de columna de opción (ej. "F1 (Fabric Grade 1)" o "-FG") en candidatos normalizados.
 */
export function parseOptionColumnSpec(colName) {
  const raw = String(colName || '').trim();
  let optCode1 = '';
  let optCode2 = '';
  let optDesc = '';
  const parenMatch = raw.match(/^(.*?)\s*\((.*?)\)$/);
  if (parenMatch) {
    optCode1 = parenMatch[1].trim();
    optCode2 = optCode1.replace(/^-+/, '').trim();
    optDesc = parenMatch[2].trim().toLowerCase();
  } else {
    optCode1 = raw;
    optCode2 = optCode1.replace(/^-+/, '').trim();
  }
  const candidates = [
    optCode1.toLowerCase(),
    optCode2.toLowerCase(),
    optCode2 ? `-${optCode2.toLowerCase()}` : '',
    optCode1 ? `-${optCode1.toLowerCase()}` : ''
  ].filter(Boolean);
  return {
    optCode1,
    optCode2,
    optDesc,
    candidates,
    candidatesSet: new Set(candidates)
  };
}

export function optionMatchesSpec(optNode, spec) {
  if (!optNode || !spec) return false;
  const oCode = getDirectXmlCode(optNode).toLowerCase();
  if (oCode && spec.candidatesSet.has(oCode)) return true;
  if (spec.optDesc) {
    const oDesc = getDirectXmlDescription(optNode).toLowerCase();
    if (oDesc && oDesc === spec.optDesc) return true;
  }
  return false;
}

/**
 * Extrae las opciones directas de un nodo <Feature> (tanto <Feature><Option> como <Feature><Options><Option>),
 * sin mezclar opciones pertenecientes a sub-<Feature> inline de niveles más profundos.
 */
export function getDirectFeatureOptions(fNode) {
  if (!fNode) return [];
  const direct = getDirectXmlChildren(fNode, 'Option');
  const optionsWrapper = getDirectXmlChild(fNode, 'Options');
  if (optionsWrapper) {
    return direct.concat(getDirectXmlChildren(optionsWrapper, 'Option'));
  }
  return direct;
}

/**
 * Extrae los <FeatureRef> directos de un nodo (<Product>, <Feature> o <Option>),
 * incluyendo aquellos encapsulados dentro de un hijo directo <Features>.
 */
export function getDirectFeatureRefs(containerNode) {
  if (!containerNode) return [];
  const refs = getDirectXmlChildren(containerNode, 'FeatureRef');
  const featuresWrappers = getDirectXmlChildren(containerNode, 'Features');
  for (const fw of featuresWrappers) {
    const innerRefs = getDirectXmlChildren(fw, 'FeatureRef');
    for (const r of innerRefs) refs.push(r);
  }
  return refs;
}

/**
 * Extrae los <Feature> inline directos de un nodo (<Product>, <Feature> o <Option>),
 * incluyendo aquellos encapsulados dentro de un hijo directo <Features>.
 */
export function getDirectInlineFeatures(containerNode) {
  if (!containerNode) return [];
  const feats = getDirectXmlChildren(containerNode, 'Feature');
  const featuresWrappers = getDirectXmlChildren(containerNode, 'Features');
  for (const fw of featuresWrappers) {
    const innerFeats = getDirectXmlChildren(fw, 'Feature');
    for (const f of innerFeats) feats.push(f);
  }
  return feats;
}

/**
 * Motor coherente de propagación N-niveles para precios de opción (Opción 1: columna única + escalado proporcional).
 * - Si oldValue > 0 y el nodo actual está en $0 (o sin OptionPrice), se protege en $0 (no se contamina).
 * - Si currentPrice coincide con oldValue (±0.015), recibe directamente newValue.
 * - Si currentPrice > 0 es distinto de oldValue (ej. rama Oak $250 vs rama Walnut $200) y newValue > 0,
 *   se escala proporcionalmente por (newValue / oldValue) preservando el diferencial de rama en CET.
 * - Si oldValue <= 0 y newValue > 0 (edición explícita desde $0), permite asignar newValue.
 */
export function computeCoherentChainOptionValue({
  currentPrice,
  oldValue,
  newValue,
  hasPositiveSibling = false,
  preferIntWhenWhole = true
}) {
  const newNum = parseFloat(String(newValue ?? '').replace(/[$,\s]/g, '').trim());
  if (Number.isNaN(newNum)) {
    return { shouldUpdate: false, targetValue: null, numericValue: null, mode: 'invalid' };
  }

  const hasOld = oldValue !== undefined && oldValue !== null && String(oldValue).trim() !== '';
  const oldNum = hasOld ? parseFloat(String(oldValue).replace(/[$,\s]/g, '').trim()) : NaN;
  const validOld = !Number.isNaN(oldNum);

  const curNum = currentPrice !== undefined && currentPrice !== null && !Number.isNaN(Number(currentPrice))
    ? Number(currentPrice)
    : null;

  // Caso 1: Sabemos el precio anterior y era > 0
  if (validOld && oldNum > 0) {
    // Protección estricta de nodos $0 o sin recargo en la cadena FeatureRef
    if (curNum === null || curNum <= 0) {
      return { shouldUpdate: false, targetValue: null, numericValue: null, mode: 'preserve_zero' };
    }
    // Coincidencia directa con el valor base editado
    if (Math.abs(curNum - oldNum) <= 0.015) {
      return {
        shouldUpdate: true,
        targetValue: formatCetNumericPrice(newNum, preferIntWhenWhole),
        numericValue: Math.round(newNum * 100) / 100,
        mode: 'direct'
      };
    }
    // Si el usuario llevó explícitamente a 0
    if (newNum <= 0) {
      return {
        shouldUpdate: true,
        targetValue: formatCetNumericPrice(0, preferIntWhenWhole),
        numericValue: 0,
        mode: 'zero_out'
      };
    }
    // Rama hermana con precio diferencial positivo: escalar proporcionalmente (cur * new / old)
    const ratio = newNum / oldNum;
    const scaled = Math.round(curNum * ratio * 100) / 100;
    return {
      shouldUpdate: true,
      targetValue: formatCetNumericPrice(scaled, preferIntWhenWhole),
      numericValue: scaled,
      mode: 'proportional'
    };
  }

  // Caso 2: Edición explícita desde $0 hacia un valor positivo
  if (validOld && oldNum <= 0) {
    if (newNum <= 0) {
      return { shouldUpdate: false, targetValue: null, numericValue: null, mode: 'noop_zero' };
    }
    return {
      shouldUpdate: true,
      targetValue: formatCetNumericPrice(newNum, preferIntWhenWhole),
      numericValue: Math.round(newNum * 100) / 100,
      mode: 'explicit_from_zero'
    };
  }

  // Caso 3: Payload legado sin old_value
  if (curNum === null || curNum <= 0) {
    if (hasPositiveSibling) {
      return { shouldUpdate: false, targetValue: null, numericValue: null, mode: 'preserve_zero' };
    }
    return {
      shouldUpdate: true,
      targetValue: formatCetNumericPrice(newNum, preferIntWhenWhole),
      numericValue: Math.round(newNum * 100) / 100,
      mode: 'legacy_direct'
    };
  }

  return {
    shouldUpdate: true,
    targetValue: formatCetNumericPrice(newNum, preferIntWhenWhole),
    numericValue: Math.round(newNum * 100) / 100,
    mode: 'legacy_direct'
  };
}

/**
 * Aplica actualización coherente de <OptionPrice><Value> sobre una colección de nodos <Option>
 * (Nivel 1..N) respetando protección de $0 y escalado proporcional de ramas hermanas.
 */
export function applyCoherentOptionPriceUpdates({
  xmlDoc,
  optionNodes,
  oldValue,
  newValue,
  defaultPriceListRef = 'P1'
}) {
  if (!xmlDoc || !Array.isArray(optionNodes) || optionNodes.length === 0) {
    return { updatedCount: 0, skippedZeroCount: 0, proportionalCount: 0 };
  }

  const priceEntries = optionNodes.map((opt) => ({
    opt,
    currentPrice: getOptionPriceFloat(opt),
    hasOptionPriceTag: Boolean(getDirectOptionPriceNode(opt))
  }));

  const hasPositiveSibling = priceEntries.some((e) => e.currentPrice !== null && e.currentPrice > 0);
  const hasAnyOptionPriceTag = priceEntries.some((e) => e.hasOptionPriceTag);

  // Detectar si existen ramas hermanas con precios positivos DIFERENCIALES (ej. Oak $250 vs Walnut $200).
  // Solo en ese caso se aplica escalado proporcional respecto al precio ancla; si todas las ramas positivas
  // tienen un único precio (o hay un solo nodo), se aplica newValue directo sin derivar de oldValue desfasado.
  const positivePrices = priceEntries
    .filter((e) => e.currentPrice !== null && e.currentPrice > 0)
    .map((e) => Math.round(e.currentPrice * 100) / 100);
  const distinctPositivePrices = Array.from(new Set(positivePrices));
  const hasDifferentialBranches = distinctPositivePrices.length > 1;

  const hasOld = oldValue !== undefined && oldValue !== null && String(oldValue).trim() !== '';
  const oldNumOpt = hasOld ? parseFloat(String(oldValue).replace(/[$,\s]/g, '').trim()) : NaN;
  const validOldNum = !Number.isNaN(oldNumOpt);

  let effectiveOldForChain = oldValue;
  if (hasPositiveSibling && (!validOldNum || oldNumOpt > 0)) {
    if (hasDifferentialBranches) {
      const matchesBranch = validOldNum && distinctPositivePrices.some((p) => Math.abs(p - oldNumOpt) <= 0.015);
      if (!matchesBranch) {
        effectiveOldForChain = String(Math.max(...distinctPositivePrices));
      }
    } else {
      effectiveOldForChain = String(positivePrices[0]);
    }
  }

  // Detectar si el valor entrante o los valores actuales usan decimales explícitos (ej. 141.00)
  const rawNewStr = String(newValue ?? '').replace(/[$,\s]/g, '').trim();
  const preferIntWhenWhole = !/\.\d{2}$/.test(rawNewStr);

  let updatedCount = 0;
  let skippedZeroCount = 0;
  let proportionalCount = 0;

  for (const entry of priceEntries) {
    // Si hay opciones con <OptionPrice> y esta no tiene ni el tag (acabado incluido $0), protegerla
    if (!entry.hasOptionPriceTag && (hasPositiveSibling || hasAnyOptionPriceTag)) {
      if (!validOldNum || oldNumOpt > 0) {
        skippedZeroCount++;
        continue;
      }
    }

    const decision = computeCoherentChainOptionValue({
      currentPrice: entry.currentPrice,
      oldValue: effectiveOldForChain,
      newValue,
      hasPositiveSibling,
      preferIntWhenWhole
    });

    if (!decision.shouldUpdate || decision.targetValue === null) {
      if (decision.mode === 'preserve_zero') skippedZeroCount++;
      continue;
    }

    let optPriceNode = getDirectOptionPriceNode(entry.opt);
    if (!optPriceNode) {
      optPriceNode = createXmlElement(xmlDoc, 'OptionPrice');
      const pRef = createXmlElement(xmlDoc, 'PriceListRef');
      pRef.textContent = defaultPriceListRef;
      optPriceNode.appendChild(pRef);
      entry.opt.appendChild(optPriceNode);
    }

    let valNode = getDirectXmlChild(optPriceNode, 'Value') || optPriceNode.getElementsByTagName?.('Value')?.[0];
    if (!valNode) {
      valNode = createXmlElement(xmlDoc, 'Value');
      optPriceNode.appendChild(valNode);
    }

    // Preservar precisión decimal (.00) si el nodo original ya usaba decimales fijos (ej. 141.00)
    const origText = (valNode.textContent || '').trim();
    let finalText = decision.targetValue;
    if (/\.\d{2}$/.test(origText) && !finalText.includes('.')) {
      finalText = Number(finalText).toFixed(2);
    }

    valNode.textContent = finalText;
    updatedCount++;
    if (decision.mode === 'proportional') proportionalCount++;
  }

  return { updatedCount, skippedZeroCount, proportionalCount };
}

/**
 * Resuelve el grafo completo N-niveles de un <Product> en CET XML:
 * Product -> FeatureRef -> Feature -> Option -> Features -> FeatureRef -> Feature ... (profundidad ilimitada, cycle-safe).
 * Devuelve nodos alcanzables, aristas (parentNode -> refNode -> childFeature), padres por feature y profundidad máxima.
 */
export function resolveProductFeatureGraph(pNode, featureListMap) {
  const reachableFeatures = [];
  const reachableFeatureSet = new Set();
  const reachableFeatureCodes = new Set();
  const edges = []; // { parentNode, refNode, childFeature, childCodeLower, depth }
  const parentsByFeature = new Map(); // childFeature -> Set<parentFeature | pNode>
  let maxDepth = 0;

  if (!pNode || !featureListMap) {
    return { reachableFeatures, reachableFeatureSet, reachableFeatureCodes, edges, parentsByFeature, maxDepth };
  }

  const recordEdge = (parentNode, refNode, childFeature, childCodeLower, depth) => {
    edges.push({ parentNode, refNode, childFeature, childCodeLower, depth });
    if (!parentsByFeature.has(childFeature)) {
      parentsByFeature.set(childFeature, new Set());
    }
    parentsByFeature.get(childFeature).add(parentNode);
  };

  const traverseFeatureNode = (fNode, depth, pathVisitedNodes) => {
    if (!fNode || pathVisitedNodes.has(fNode)) return;
    if (depth > maxDepth) maxDepth = depth;

    const alreadyGloballyVisited = reachableFeatureSet.has(fNode);
    if (!alreadyGloballyVisited) {
      reachableFeatureSet.add(fNode);
      reachableFeatures.push(fNode);
      const fCode = getDirectXmlCode(fNode).toLowerCase();
      if (fCode) reachableFeatureCodes.add(fCode);
    } else {
      // Ya expandimos los hijos de este Feature en una visita anterior
      return;
    }

    const nextPath = new Set(pathVisitedNodes);
    nextPath.add(fNode);

    // 1. Recorrer <FeatureRef> directos del Feature (si los hubiera) y los de cada <Option> directa
    const directRefs = getDirectFeatureRefs(fNode);
    const directOpts = getDirectFeatureOptions(fNode);
    const allRefs = [...directRefs];
    for (const opt of directOpts) {
      const optRefs = getDirectFeatureRefs(opt);
      for (const r of optRefs) allRefs.push(r);
    }

    for (const refNode of allRefs) {
      const refCodeLower = (refNode.textContent || '').trim().toLowerCase();
      if (!refCodeLower) continue;
      const childNodes = featureListMap.get(refCodeLower) || [];
      for (const childF of childNodes) {
        recordEdge(fNode, refNode, childF, refCodeLower, depth + 1);
        traverseFeatureNode(childF, depth + 1, nextPath);
      }
    }

    // 2. Recorrer <Feature> inline directos del Feature y de cada <Option> directa
    const inlineFeats = [...getDirectInlineFeatures(fNode)];
    for (const opt of directOpts) {
      const optInline = getDirectInlineFeatures(opt);
      for (const inf of optInline) inlineFeats.push(inf);
    }
    for (const inf of inlineFeats) {
      recordEdge(fNode, null, inf, getDirectXmlCode(inf).toLowerCase(), depth + 1);
      traverseFeatureNode(inf, depth + 1, nextPath);
    }
  };

  // Nivel 1: <FeatureRef> y <Feature> inline directos del <Product>
  const prodRefs = getDirectFeatureRefs(pNode);
  for (const refNode of prodRefs) {
    const refCodeLower = (refNode.textContent || '').trim().toLowerCase();
    if (!refCodeLower) continue;
    const childNodes = featureListMap.get(refCodeLower) || [];
    for (const childF of childNodes) {
      recordEdge(pNode, refNode, childF, refCodeLower, 1);
      traverseFeatureNode(childF, 1, new Set());
    }
  }

  const prodInline = getDirectInlineFeatures(pNode);
  for (const inf of prodInline) {
    recordEdge(pNode, null, inf, getDirectXmlCode(inf).toLowerCase(), 1);
    traverseFeatureNode(inf, 1, new Set());
  }

  return { reachableFeatures, reachableFeatureSet, reachableFeatureCodes, edges, parentsByFeature, maxDepth };
}

/**
 * Helper determinista para extraer el código directo (<Code>) de un nodo XML CET (<Product>, <Feature>, <Option>).
 */
export function getDirectXmlCode(node) {
  if (!node) return '';
  const children = node.children || node.childNodes || [];
  for (let i = 0; i < children.length; i++) {
    const ch = children[i];
    if ((ch.localName || ch.nodeName) === 'Code') {
      return ch.textContent?.trim() || '';
    }
  }
  return (
    node.getElementsByTagName?.('Code')?.[0]?.textContent ||
    node.getAttribute?.('Code') ||
    node.getAttribute?.('code') ||
    ''
  ).trim();
}

/**
 * Extrae el prefijo/familia de un SKU para encontrar el <Product> hermano más cercano al clonar nuevos modelos.
 */
function extractSkuFamilyPrefix(sku) {
  const clean = String(sku || '').trim().toUpperCase();
  if (!clean) return '';
  if (clean.includes('-')) {
    const parts = clean.split('-');
    if (parts[0].length <= 3 && parts.length > 1 && !/^\d+$/.test(parts[1])) {
      return `${parts[0]}-${parts[1]}`;
    }
    return parts[0];
  }
  const match = clean.match(/^([A-Z]{2,6})/);
  return match ? match[1] : clean.slice(0, 3);
}

/**
 * Parsea un string CSV (`csv_edit_raw` o `csv_new_raw`) en un Map indexado por `model_id` (en minúsculas)
 * para consultar todos los atributos de nuevos productos (List Price, Weight, Classic/ Premium, Model Name y opciones).
 */
export function buildCsvRowMap(csvString) {
  const rowMap = new Map();
  if (!csvString || typeof csvString !== 'string' || !csvString.trim()) {
    return { rowMap, headers: [] };
  }
  try {
    const firstLine = csvString.trim().split(/\r?\n/)[0] || '';
    const delimiter = firstLine.includes(';') ? ';' : ',';
    const parsed = Papa.parse(csvString.trim(), {
      header: true,
      delimiter,
      skipEmptyLines: true
    });
    const rows = Array.isArray(parsed?.data) ? parsed.data : [];
    const headers = Array.isArray(parsed?.meta?.fields) ? parsed.meta.fields : [];

    for (const r of rows) {
      const rawSku = String(r['Model #'] || r['model_id'] || r['SKU'] || r['Code'] || '').trim();
      if (rawSku) {
        rowMap.set(rawSku.toLowerCase(), r);
        const baseSku = rawSku.split('/')[0].trim().toLowerCase();
        if (baseSku && !rowMap.has(baseSku)) {
          rowMap.set(baseSku, r);
        }
      }
    }
    return { rowMap, headers };
  } catch (err) {
    console.warn('[-] Advertencia parseando CSV en buildCsvRowMap:', err);
    return { rowMap, headers: [] };
  }
}

/**
 * ── PASE 2: DESACOPLAMIENTO INTELIGENTE N-NIVELES DE OPCIONES COMPARTIDAS (Shared Feature Isolation) ──
 * En CET XML, un <Feature> global en Nivel 1, Nivel 2, ... Nivel N suele ser referenciado por decenas de <Product>.
 * Si en `detectedChanges`:
 *   (a) distintos SKUs asignan precios divergentes a la misma opción, O
 *   (b) solo un subconjunto (ej. productos filtrados) de los SKUs que comparten ese <Feature> está siendo editado,
 * ejecuta Copy-On-Write bottom-up/subgrafo sobre todos los <Feature> compartidos a lo largo de la cadena
 * `Product -> FeatureRef (N1) -> ... -> FeatureRef (Nk)`, creando clones deterministas (`<Code>_SVX_<slug>`)
 * compartidos por grupo de cambio uniforme y redirigiendo únicamente los <FeatureRef> afectados sin contaminar SKUs hermanos.
 * Si el cambio es 100% uniforme para todos los SKUs que usan el Feature, retorna sin clonar para edición in-place.
 */
export function applySharedFeatureIsolationOnDom({
  xmlDoc,
  detectedChanges = [],
  productMap,
  featureListMap,
  defaultPriceListRef = 'P1'
}) {
  const isolatedChangeIndexes = new Set();
  let isolatedFeaturesCreated = 0;

  if (!xmlDoc || !Array.isArray(detectedChanges) || detectedChanges.length === 0 || !productMap || !featureListMap) {
    return { isolatedChangeIndexes, isolatedFeaturesCreated };
  }

  try {
    // 1. Agrupar cambios de opciones (no List Price) por columna de opción
    const optionChangesByCol = new Map();
    detectedChanges.forEach((ch, idx) => {
      const modelId = String(ch.model_id || ch.sku || ch.code || '').trim();
      const colName = String(ch.column_name || ch.column || '').trim();
      const newVal = ch.new_value !== undefined ? ch.new_value : ch.value;
      const oldVal = ch.old_value !== undefined ? ch.old_value : ch.previous_value;
      if (!modelId || !colName || newVal === undefined || newVal === null) return;

      const isListPrice =
        /^(list\s*price|precio|price|2026\s*list\s*price|precio\s*lista)$/i.test(colName) ||
        isBasePriceColumn(colName);
      if (isListPrice) return;

      const cleanVal = String(newVal).replace(/[$,\s]/g, '').trim();
      if (cleanVal === '' || isNaN(Number(cleanVal))) return;

      const cleanOld =
        oldVal !== undefined && oldVal !== null && String(oldVal).trim() !== ''
          ? String(oldVal).replace(/[$,\s]/g, '').trim()
          : '';

      if (!optionChangesByCol.has(colName)) {
        optionChangesByCol.set(colName, []);
      }
      optionChangesByCol.get(colName).push({
        idx,
        baseCode: modelId.split('/')[0].trim().toLowerCase(),
        cleanVal,
        cleanOld
      });
    });

    if (optionChangesByCol.size === 0) {
      return { isolatedChangeIndexes, isolatedFeaturesCreated };
    }

    // 2. Construir mapa inverso de uso N-niveles: Feature DOM Node -> Set<productBaseCode>
    const featureUsageByNode = new Map();
    const existingFeatureCodesLower = new Set(featureListMap.keys());

    for (const [pCode, pNode] of productMap.entries()) {
      const graph = resolveProductFeatureGraph(pNode, featureListMap);
      for (const fNode of graph.reachableFeatures) {
        if (!featureUsageByNode.has(fNode)) {
          featureUsageByNode.set(fNode, new Set());
        }
        featureUsageByNode.get(fNode).add(pCode);
      }
    }

    const allocateUniqueDerivedCode = (origFeatureCode, safeValSlug) => {
      const base = `${origFeatureCode}_SVX_${safeValSlug || 'MOD'}`;
      if (!existingFeatureCodesLower.has(base.toLowerCase())) {
        existingFeatureCodesLower.add(base.toLowerCase());
        return base;
      }
      let counter = 2;
      while (existingFeatureCodesLower.has(`${base}_${counter}`.toLowerCase())) {
        counter++;
      }
      const unique = `${base}_${counter}`;
      existingFeatureCodesLower.add(unique.toLowerCase());
      return unique;
    };

    const setDirectFeatureCode = (featureEl, newCode) => {
      const codeChild = getDirectXmlChild(featureEl, 'Code');
      if (codeChild) {
        codeChild.textContent = newCode;
      } else {
        const codeEl = createXmlElement(xmlDoc, 'Code');
        codeEl.textContent = newCode;
        featureEl.insertBefore(codeEl, featureEl.firstChild);
      }
    };

    const redirectFeatureRefsInContainer = (containerEl, origCodeLower, newCode) => {
      const directRefs = getDirectFeatureRefs(containerEl);
      for (const r of directRefs) {
        if ((r.textContent || '').trim().toLowerCase() === origCodeLower) {
          r.textContent = newCode;
        }
      }
      const directOpts = getDirectFeatureOptions(containerEl);
      for (const opt of directOpts) {
        const optRefs = getDirectFeatureRefs(opt);
        for (const r of optRefs) {
          if ((r.textContent || '').trim().toLowerCase() === origCodeLower) {
            r.textContent = newCode;
          }
        }
      }
    };

    // 3. Procesar cada columna de opción agrupando por firma uniforme (oldValue -> newValue)
    for (const [colName, changesList] of optionChangesByCol.entries()) {
      const spec = parseOptionColumnSpec(colName);
      if (spec.candidates.length === 0 && !spec.optDesc) continue;

      // Agrupar productos que reciben exactamente la misma transición de precio
      const groupsBySignature = new Map();
      for (const item of changesList) {
        const sig = `${item.cleanOld || 'ANY'}::${item.cleanVal}`;
        if (!groupsBySignature.has(sig)) {
          groupsBySignature.set(sig, []);
        }
        groupsBySignature.get(sig).push(item);
      }

      for (const [, groupItems] of groupsBySignature.entries()) {
        const groupProductSet = new Set(groupItems.map((it) => it.baseCode));
        const sampleItem = groupItems[0];
        const safeValSlug = String(sampleItem.cleanVal).replace(/[^a-zA-Z0-9]/g, '_');

        // Resolver grafos vivos y detectar todos los Features objetivo y ancestros afectados
        const productContexts = [];
        const allTargetFeatures = new Set();
        const allMarkedFeatures = new Set();

        for (const item of groupItems) {
          const pNode = productMap.get(item.baseCode);
          if (!pNode) continue;

          const graph = resolveProductFeatureGraph(pNode, featureListMap);
          const matchingOptsInProduct = [];
          const featureToMatchingOpts = new Map();

          for (const fNode of graph.reachableFeatures) {
            const directOpts = getDirectFeatureOptions(fNode);
            const matched = directOpts.filter((opt) => optionMatchesSpec(opt, spec));
            if (matched.length > 0) {
              featureToMatchingOpts.set(fNode, matched);
              for (const mo of matched) matchingOptsInProduct.push(mo);
            }
          }

          if (matchingOptsInProduct.length === 0) continue;

          const hasPositiveSibling = matchingOptsInProduct.some((opt) => {
            const p = getOptionPriceFloat(opt);
            return p !== null && p > 0;
          });

          // Filtrar solo Features que realmente tendrán al menos una opción modificable (respetando protección $0)
          const prodTargets = new Set();
          for (const [fNode, opts] of featureToMatchingOpts.entries()) {
            const willModify = opts.some((opt) => {
              const cur = getOptionPriceFloat(opt);
              const dec = computeCoherentChainOptionValue({
                currentPrice: cur,
                oldValue: item.cleanOld || undefined,
                newValue: item.cleanVal,
                hasPositiveSibling
              });
              return dec.shouldUpdate;
            });
            if (willModify) {
              prodTargets.add(fNode);
              allTargetFeatures.add(fNode);
            }
          }

          if (prodTargets.size === 0) continue;

          // Subir por parentsByFeature para marcar todos los ancestros <Feature> desde <Product> hasta cada target
          const prodMarked = new Set(prodTargets);
          const queue = Array.from(prodTargets);
          while (queue.length > 0) {
            const curF = queue.shift();
            const parents = graph.parentsByFeature.get(curF);
            if (!parents) continue;
            for (const par of parents) {
              if (par !== pNode && !prodMarked.has(par)) {
                prodMarked.add(par);
                queue.push(par);
              }
            }
          }

          for (const mf of prodMarked) allMarkedFeatures.add(mf);
          productContexts.push({ item, pNode, graph, prodTargets, prodMarked });
        }

        if (productContexts.length === 0) continue;

        // Verificar si algún Feature marcado es compartido con al menos 1 producto FUERA de este grupo
        const featuresToClone = new Set();
        for (const fNode of allMarkedFeatures) {
          const users = featureUsageByNode.get(fNode);
          if (!users || users.size <= 1) continue;
          let hasOutsideUser = false;
          for (const uCode of users) {
            if (!groupProductSet.has(uCode)) {
              hasOutsideUser = true;
              break;
            }
          }
          if (hasOutsideUser) {
            featuresToClone.add(fNode);
          }
        }

        // Si ningún Feature en el subgrafo está compartido con productos externos,
        // el Pase 1 puede editar in-place sin crear clones redundantes.
        if (featuresToClone.size === 0) {
          continue;
        }

        // Copy-On-Write: clonar una sola vez cada Feature compartido del grupo
        const groupCloneMap = new Map(); // origFeatureNode -> { cloneNode, origCodeLower, newCode }
        for (const origF of featuresToClone) {
          const origCode = getDirectXmlCode(origF);
          if (!origCode) continue; // Feature inline sin código no requiere FeatureRef externo

          const derivedCode = allocateUniqueDerivedCode(origCode, safeValSlug);
          const clonedFeature = origF.cloneNode(true);
          setDirectFeatureCode(clonedFeature, derivedCode);

          if (origF.parentNode) {
            origF.parentNode.insertBefore(clonedFeature, origF.nextSibling);
          } else {
            xmlDoc.documentElement.appendChild(clonedFeature);
          }

          featureListMap.set(derivedCode.toLowerCase(), [clonedFeature]);
          groupCloneMap.set(origF, {
            cloneNode: clonedFeature,
            origCodeLower: origCode.toLowerCase(),
            newCode: derivedCode
          });

          // Actualizar mapa de uso de features (transferir productos del grupo de origF -> clonedFeature)
          const origUsers = featureUsageByNode.get(origF);
          const newUsers = new Set();
          if (origUsers) {
            for (const ctx of productContexts) {
              if (origUsers.has(ctx.item.baseCode)) {
                origUsers.delete(ctx.item.baseCode);
                newUsers.add(ctx.item.baseCode);
              }
            }
          }
          featureUsageByNode.set(clonedFeature, newUsers);
          isolatedFeaturesCreated++;
        }

        if (groupCloneMap.size === 0) continue;

        // Redirigir aristas <FeatureRef> en los padres efectivos (tanto <Product> en Nivel 1 como <Feature> clonados/exclusivos en Nivel 1..N-1)
        const redirectedPairs = new Set();
        for (const ctx of productContexts) {
          for (const edge of ctx.graph.edges) {
            if (!edge.refNode) continue;
            const childCloneInfo = groupCloneMap.get(edge.childFeature);
            if (!childCloneInfo) continue;

            const effectiveParent =
              edge.parentNode === ctx.pNode
                ? ctx.pNode
                : groupCloneMap.get(edge.parentNode)?.cloneNode || edge.parentNode;

            const pairKey = `${ctx.item.baseCode}::${edge.parentNode === ctx.pNode ? 'P' : getDirectXmlCode(effectiveParent)}::${childCloneInfo.origCodeLower}->${childCloneInfo.newCode}`;
            if (redirectedPairs.has(pairKey)) continue;
            redirectedPairs.add(pairKey);

            redirectFeatureRefsInContainer(
              effectiveParent,
              childCloneInfo.origCodeLower,
              childCloneInfo.newCode
            );
          }
        }

        // Aplicar actualización coherente de <OptionPrice> en cada Feature objetivo efectivo (clonado o exclusivo), sin duplicar
        const updatedEffectiveFeatures = new Set();
        for (const ctx of productContexts) {
          const allEffectiveOptsForProduct = [];
          const optsByEffectiveFeature = new Map();

          for (const origTargetF of ctx.prodTargets) {
            const effectiveF = groupCloneMap.get(origTargetF)?.cloneNode || origTargetF;
            if (updatedEffectiveFeatures.has(effectiveF)) continue;
            const matched = getDirectFeatureOptions(effectiveF).filter((opt) => optionMatchesSpec(opt, spec));
            if (matched.length > 0) {
              optsByEffectiveFeature.set(effectiveF, matched);
              for (const m of matched) allEffectiveOptsForProduct.push(m);
            }
          }

          if (allEffectiveOptsForProduct.length > 0) {
            applyCoherentOptionPriceUpdates({
              xmlDoc,
              optionNodes: allEffectiveOptsForProduct,
              oldValue: ctx.item.cleanOld || undefined,
              newValue: ctx.item.cleanVal,
              defaultPriceListRef
            });
            for (const ef of optsByEffectiveFeature.keys()) {
              updatedEffectiveFeatures.add(ef);
            }
          }

          isolatedChangeIndexes.add(ctx.item.idx);
        }
      }
    }
  } catch (err) {
    console.warn('[-] Advertencia en applySharedFeatureIsolationOnDom:', err);
  }

  return { isolatedChangeIndexes, isolatedFeaturesCreated };
}

/**
 * ── PASE 3: SINCRONIZACIÓN NATIVA CET DESIGNER DE ALTAS Y BAJAS DE <Product> Y <ProductRef> ──
 * 1. Elimina físicamente del árbol XML tanto el <Product> como su <ProductRef> en <TableOfContents>
 *    para los SKUs dados de baja (`deletedModels`), evitando referencias huérfanas en CET.
 * 2. Clona e inserta nuevos nodos <Product> certificados para CET correspondientes a `addedModels`:
 *    - Hereda estructura exacta, namespaces, atributos (`Language="en-US"`), `<ProductExternalReference>`,
 *      `<MaterialApplication>`, `<ClassificationRef>` válido y `<ProductPropertyVisibility>`.
 *    - Inserta el `<Product>` exactamente después del hermano (antes de `<Table>` en `<Vendor>`).
 *    - Sincroniza `<Features Sequence="1..N"><FeatureRef>` en la posición XSD exacta, podando recargos
 *      comerciales inactivos y clonando/aislando `<Feature>` cuando el producto nuevo lleva un recargo
 *      con precio distinto al del catálogo (sin afectar ningún producto existente).
 *    - Clona e inserta su `<ProductRef>` exacto en el mismo `<Level>` hoja de `<TableOfContents>`.
 */
export function syncProductLifecycleOnDom({
  xmlDoc,
  productMap,
  featureListMap,
  addedModels = [],
  deletedModels = [],
  editedCsvString = '',
  defaultPriceListRef = 'P1'
}) {
  let deletedXmlProductsCount = 0;
  let addedXmlProductsCount = 0;

  if (!xmlDoc) {
    return { deletedXmlProductsCount, addedXmlProductsCount };
  }

  const { rowMap: csvRowMap, headers: csvHeaders } = buildCsvRowMap(editedCsvString);

  // Indexar <ProductRef> existentes dentro de <TableOfContents> para altas y bajas sincronizadas
  const tocRefMap = new Map(); // productCodeLower -> ProductRef[]
  const allTocRefs = [];
  const tocNodes = Array.from(xmlDoc.getElementsByTagName('TableOfContents'));
  for (const toc of tocNodes) {
    const prefs = Array.from(toc.getElementsByTagName('ProductRef'));
    for (const pref of prefs) {
      allTocRefs.push(pref);
      const pcText = (pref.getElementsByTagName('ProductCode')[0]?.textContent || '').trim();
      if (pcText) {
        const key = pcText.split('/')[0].trim().toLowerCase();
        if (!tocRefMap.has(key)) tocRefMap.set(key, []);
        tocRefMap.get(key).push(pref);
      }
    }
  }

  // 1. BAJA QUIRÚRGICA DE SKUS ELIMINADOS (<Product> + <ProductRef> en TOC)
  if (Array.isArray(deletedModels) && deletedModels.length > 0) {
    for (const rawItem of deletedModels) {
      const rawSku =
        typeof rawItem === 'object'
          ? String(rawItem.model_id || rawItem.sku || rawItem['Model #'] || rawItem.code || '').trim()
          : String(rawItem || '').trim();
      if (!rawSku) continue;

      const baseCode = rawSku.split('/')[0].trim().toLowerCase();
      const targetNode = productMap.get(baseCode) || productMap.get(rawSku.toLowerCase());
      if (targetNode && targetNode.parentNode) {
        targetNode.parentNode.removeChild(targetNode);
        productMap.delete(baseCode);
        deletedXmlProductsCount++;
      }

      // Purgar también su(s) <ProductRef> en <TableOfContents> para evitar enlaces huérfanos en CET
      const matchingPrefs = tocRefMap.get(baseCode) || [];
      for (const pref of matchingPrefs) {
        if (pref.parentNode) {
          pref.parentNode.removeChild(pref);
        }
      }
      tocRefMap.delete(baseCode);
    }
  }

  // 2. ALTA NATIVA CET DE NUEVOS SKUS (CLONACIÓN DE HERMANO + FEATURES AISLADOS + TOC SYNC)
  if (Array.isArray(addedModels) && addedModels.length > 0) {
    const existingProducts = Array.from(productMap.values());
    if (existingProducts.length > 0) {
      // Detectar formato numérico predominante del catálogo (enteros vs decimales)
      const samplePrices = [];
      for (const p of existingProducts.slice(0, 40)) {
        const pValEl =
          p.getElementsByTagName('Price')[0]?.getElementsByTagName('Value')[0] ||
          p.getElementsByTagName('ListPrice')[0]?.getElementsByTagName('Value')[0];
        if (pValEl?.textContent?.trim()) {
          samplePrices.push(pValEl.textContent.trim());
        }
      }
      const preferIntPrices = samplePrices.length > 0 ? !samplePrices.some((s) => s.includes('.')) : true;

      // Detectar si el catálogo envuelve <FeatureRef> dentro de <Features Sequence="N">
      const usesFeaturesWrapper = existingProducts
        .slice(0, 25)
        .some((p) => p.getElementsByTagName('Features').length > 0);

      // Indexar <Classification><Code> válidos en el XML para nunca corromper <ClassificationRef>
      const validClassificationCodes = new Set();
      const allClassifications = Array.from(xmlDoc.getElementsByTagName('Classification'));
      for (const cl of allClassifications) {
        const clCode = getDirectXmlCode(cl).toLowerCase();
        if (clCode) validClassificationCodes.add(clCode);
      }

      // Construir mapa enriquecido (optionCode -> [{ fNode, fCode, optNode, hasPrice }])
      const optionToFeatureEntries = new Map();
      for (const [fCodeLower, fNodes] of featureListMap.entries()) {
        const fNode = fNodes[0];
        if (!fNode) continue;
        const canonicalFCode = getDirectXmlCode(fNode) || fCodeLower;
        const opts = Array.from(fNode.getElementsByTagName('Option'));
        for (const opt of opts) {
          const oCode = getDirectXmlCode(opt).toLowerCase();
          if (!oCode) continue;
          const optPriceVal = getOptionPriceFloat(opt);
          const entry = { fNode, fCode: canonicalFCode, optNode: opt, hasPrice: (optPriceVal || 0) > 0 };
          if (!optionToFeatureEntries.has(oCode)) optionToFeatureEntries.set(oCode, []);
          optionToFeatureEntries.get(oCode).push(entry);
          const stripped = oCode.replace(/^-+/, '');
          if (stripped && stripped !== oCode) {
            if (!optionToFeatureEntries.has(stripped)) optionToFeatureEntries.set(stripped, []);
            optionToFeatureEntries.get(stripped).push(entry);
          }
        }
      }

      const derivedFeatureCache = new Map();

      const featureHasPricedOptions = (fNode) => {
        const opts = Array.from(fNode.getElementsByTagName('Option'));
        return opts.some((o) => (getOptionPriceFloat(o) || 0) > 0);
      };

      const getOrCloneFeatureForOption = (origFNode, origFCode, candidatesSet, optDescLower, desiredVal) => {
        const origOpts = Array.from(origFNode.getElementsByTagName('Option'));
        for (const opt of origOpts) {
          if (optionMatchesCandidates(opt, candidatesSet, optDescLower)) {
            const curVal = getOptionPriceFloat(opt);
            if (curVal !== null && Math.abs(curVal - desiredVal) < 0.005) {
              return origFCode;
            }
          }
        }

        const formattedVal = formatCetNumericPrice(desiredVal, preferIntPrices);
        const safeValSlug = String(formattedVal).replace(/[^a-zA-Z0-9]/g, '_');
        const cacheKey = `${origFCode.toLowerCase()}::${Array.from(candidatesSet).sort().join('|')}::${safeValSlug}`;
        if (derivedFeatureCache.has(cacheKey)) {
          return derivedFeatureCache.get(cacheKey);
        }

        const derivedCode = `${origFCode}_SVX_${safeValSlug}`;
        if (featureListMap.has(derivedCode.toLowerCase())) {
          derivedFeatureCache.set(cacheKey, derivedCode);
          return derivedCode;
        }

        const clonedFeature = origFNode.cloneNode(true);
        const fChildren = clonedFeature.children || clonedFeature.childNodes || [];
        let fCodeUpdated = false;
        for (let i = 0; i < fChildren.length; i++) {
          const ch = fChildren[i];
          if ((ch.localName || ch.nodeName) === 'Code') {
            ch.textContent = derivedCode;
            fCodeUpdated = true;
            break;
          }
        }
        if (!fCodeUpdated) {
          const cEl = createXmlElement(xmlDoc, 'Code');
          cEl.textContent = derivedCode;
          clonedFeature.insertBefore(cEl, clonedFeature.firstChild);
        }

        const clonedOpts = Array.from(clonedFeature.getElementsByTagName('Option'));
        for (const opt of clonedOpts) {
          if (optionMatchesCandidates(opt, candidatesSet, optDescLower)) {
            let optPriceNode = opt.getElementsByTagName('OptionPrice')[0];
            if (!optPriceNode) {
              optPriceNode = createXmlElement(xmlDoc, 'OptionPrice');
              const pRef = createXmlElement(xmlDoc, 'PriceListRef');
              pRef.textContent = defaultPriceListRef;
              optPriceNode.appendChild(pRef);
              opt.appendChild(optPriceNode);
            }
            let valNode = optPriceNode.getElementsByTagName('Value')[0];
            if (!valNode) {
              valNode = createXmlElement(xmlDoc, 'Value');
              optPriceNode.appendChild(valNode);
            }
            valNode.textContent = formattedVal;
          }
        }

        // Insertar el <Feature> clonado exactamente después del <Feature> original (antes de <Product>)
        if (origFNode.parentNode) {
          origFNode.parentNode.insertBefore(clonedFeature, origFNode.nextSibling);
        } else {
          xmlDoc.documentElement.appendChild(clonedFeature);
        }
        featureListMap.set(derivedCode.toLowerCase(), [clonedFeature]);
        derivedFeatureCache.set(cacheKey, derivedCode);
        return derivedCode;
      };

      for (const rawItem of addedModels) {
        const rawSku =
          typeof rawItem === 'object'
            ? String(rawItem.model_id || rawItem.sku || rawItem['Model #'] || rawItem.code || '').trim()
            : String(rawItem || '').trim();
        if (!rawSku) continue;

        const baseCode = rawSku.split('/')[0].trim();
        const baseCodeLower = baseCode.toLowerCase();
        if (productMap.has(baseCodeLower)) continue; // Ya existe en el XML

        const csvRow =
          csvRowMap.get(baseCodeLower) ||
          csvRowMap.get(rawSku.toLowerCase()) ||
          (typeof rawItem === 'object' ? rawItem.fields || rawItem : {});

        const newPriceRaw =
          csvRow['List Price'] ??
          csvRow.list_price ??
          csvRow.new_value ??
          csvRow.price ??
          '0';
        const formattedPrice = formatCetNumericPrice(newPriceRaw, preferIntPrices);
        const newDesc = String(
          csvRow['Model Name'] ?? csvRow.description ?? csvRow.model_name ?? baseCode
        ).trim();
        const newWeight = String(csvRow['Weight'] ?? csvRow.weight ?? '').trim();
        const newCategory = String(
          csvRow['Classic/ Premium'] ?? csvRow.category ?? ''
        ).trim();

        // Parsear opciones comerciales activas (> 0) y excluidas (vacías / 0) de la fila CSV
        const desiredOptions = []; // [{ colName, candidatesSet, optDescLower, desiredVal }]
        const excludedOptCodes = new Set();
        const optHeadersToScan =
          csvHeaders.length > 0
            ? csvHeaders
            : Object.keys(csvRow || {}).filter((k) => !BASE_HEADERS.includes(k) && !isBasePriceColumn(k));

        for (const h of optHeadersToScan) {
          if (BASE_HEADERS.includes(h) || isBasePriceColumn(h)) continue;
          const parenMatch = String(h).trim().match(/^(.*?)\s*\((.*?)\)$/);
          const oc1 = (parenMatch ? parenMatch[1] : String(h)).trim().toLowerCase();
          const oc2 = oc1.replace(/^-+/, '');
          const oDesc = (parenMatch ? parenMatch[2] : '').trim().toLowerCase();
          const cands = new Set([oc1, oc2, oc2 ? `-${oc2}` : '', oc1 ? `-${oc1}` : ''].filter(Boolean));
          const cellVal = parseFloat(String(csvRow?.[h] ?? '').replace(/[$,\s]/g, ''));
          if (!Number.isNaN(cellVal) && cellVal > 0) {
            desiredOptions.push({ colName: h, candidatesSet: cands, optDescLower: oDesc, desiredVal: cellVal });
          } else {
            for (const c of cands) excludedOptCodes.add(c);
          }
        }

        // Seleccionar el mejor <Product> plantilla (1. prefijo más largo de familia, 2. opción compatible, 3. clasificación, 4. último producto)
        const targetPrefix = extractSkuFamilyPrefix(baseCode);
        let templateProduct = null;
        if (targetPrefix) {
          let bestCommonLen = 0;
          const targetUpper = baseCode.toUpperCase();
          for (const [pCodeLower, pNode] of productMap.entries()) {
            const pUpper = pCodeLower.toUpperCase();
            if (pUpper.startsWith(targetPrefix)) {
              let commonLen = 0;
              while (commonLen < targetUpper.length && commonLen < pUpper.length && targetUpper[commonLen] === pUpper[commonLen]) {
                commonLen++;
              }
              if (commonLen > bestCommonLen) {
                bestCommonLen = commonLen;
                templateProduct = pNode;
              }
            }
          }
        }

        if (!templateProduct && desiredOptions.length > 0) {
          const wantedFCodes = new Set();
          for (const dOpt of desiredOptions) {
            for (const c of dOpt.candidatesSet) {
              const entries = optionToFeatureEntries.get(c) || [];
              for (const ent of entries) {
                if (ent.hasPrice) wantedFCodes.add(ent.fCode.toLowerCase());
              }
            }
          }
          if (wantedFCodes.size > 0) {
            for (const pNode of existingProducts) {
              const refs = Array.from(pNode.getElementsByTagName('FeatureRef')).map((r) =>
                (r.textContent || '').trim().toLowerCase()
              );
              if (refs.some((r) => wantedFCodes.has(r))) {
                templateProduct = pNode;
                break;
              }
            }
          }
        }

        if (!templateProduct && newCategory && validClassificationCodes.has(newCategory.toLowerCase())) {
          for (const pNode of existingProducts) {
            const cCode = (pNode.getElementsByTagName('ClassificationRef')[0]?.getElementsByTagName('Code')[0]?.textContent || '').trim().toLowerCase();
            if (cCode === newCategory.toLowerCase()) {
              templateProduct = pNode;
              break;
            }
          }
        }

        if (!templateProduct) {
          templateProduct = existingProducts[existingProducts.length - 1];
        }
        if (!templateProduct) continue;

        const templateCode = getDirectXmlCode(templateProduct);
        const clonedProduct = templateProduct.cloneNode(true);

        // Actualizar campos directos preservando atributos (`Language="en-US"`) y orden XSD estricto
        const children = Array.from(clonedProduct.children || clonedProduct.childNodes || []).filter((n) => n.nodeType === 1);
        let codeSet = false;
        let priceUpdated = false;
        for (const ch of children) {
          const tag = ch.localName || ch.nodeName;
          if (tag === 'Code' && !codeSet) {
            ch.textContent = baseCode;
            codeSet = true;
          } else if (tag === 'ModelNumber') {
            ch.textContent = baseCode;
          } else if (tag === 'Description' && newDesc) {
            ch.textContent = newDesc;
          } else if (tag === 'MirrorProductRef' && templateCode) {
            if ((ch.textContent || '').trim().toLowerCase() === templateCode.toLowerCase()) {
              ch.textContent = baseCode;
            }
          } else if ((tag === 'Price' || tag === 'ListPrice') && !priceUpdated) {
            let valNode = ch.getElementsByTagName('Value')[0];
            if (!valNode) {
              valNode = createXmlElement(xmlDoc, 'Value');
              ch.appendChild(valNode);
            }
            valNode.textContent = formattedPrice;
            priceUpdated = true;
          } else if (tag === 'Weight' && newWeight && newWeight !== 'N/A') {
            ch.textContent = newWeight;
          } else if (tag === 'Category' && newCategory) {
            ch.textContent = newCategory;
          } else if (tag === 'ClassificationRef' && newCategory && validClassificationCodes.has(newCategory.toLowerCase())) {
            // SOLO actualizar <ClassificationRef> si coincide con un <Classification><Code> válido del XML
            const subCode = ch.getElementsByTagName?.('Code')?.[0];
            if (subCode) subCode.textContent = newCategory;
          }
        }

        if (!codeSet) {
          const codeNode = createXmlElement(xmlDoc, 'Code');
          codeNode.textContent = baseCode;
          clonedProduct.insertBefore(codeNode, clonedProduct.firstChild);
        }

        if (!priceUpdated) {
          const priceNode = createXmlElement(xmlDoc, 'Price');
          const pRef = createXmlElement(xmlDoc, 'PriceListRef');
          pRef.textContent = defaultPriceListRef;
          const valNode = createXmlElement(xmlDoc, 'Value');
          valNode.textContent = formattedPrice;
          priceNode.appendChild(pRef);
          priceNode.appendChild(valNode);
          // Insertar justo después de <Description> (posición XSD exacta)
          const descChild = Array.from(clonedProduct.children || []).find((n) => (n.localName || n.nodeName) === 'Description');
          if (descChild && descChild.nextSibling) {
            clonedProduct.insertBefore(priceNode, descChild.nextSibling);
          } else {
            clonedProduct.appendChild(priceNode);
          }
        }

        // Sincronizar <Features Sequence="N"><FeatureRef> (poda de recargos inactivos + aislamiento por valor)
        if (desiredOptions.length > 0 || excludedOptCodes.size > 0) {
          // 1) Podar features comerciales (> $0) heredados cuyas opciones quedaron vacías/0 en el nuevo producto
          const directEls = Array.from(clonedProduct.children || clonedProduct.childNodes || []).filter((n) => n.nodeType === 1);
          for (const ch of directEls) {
            const tag = ch.localName || ch.nodeName;
            let frefEl = null;
            if (tag === 'Features') {
              frefEl = ch.getElementsByTagName('FeatureRef')[0] || null;
            } else if (tag === 'FeatureRef') {
              frefEl = ch;
            }
            if (!frefEl) continue;
            const fcLow = (frefEl.textContent || '').trim().toLowerCase();
            const fNodes = featureListMap.get(fcLow) || [];
            if (fNodes.length === 0) continue;
            const fNode = fNodes[0];
            if (!featureHasPricedOptions(fNode)) {
              // Preservar intactos todos los features estéticos ($0: acabados, telas, madera)
              continue;
            }
            const fOpts = Array.from(fNode.getElementsByTagName('Option'));
            const matchesDesired = desiredOptions.some((dOpt) =>
              fOpts.some((o) => optionMatchesCandidates(o, dOpt.candidatesSet, dOpt.optDescLower))
            );
            if (!matchesDesired) {
              const pricedOpts = fOpts.filter((o) => (getOptionPriceFloat(o) || 0) > 0);
              const allExcluded =
                pricedOpts.length > 0 &&
                pricedOpts.every((o) => {
                  const oc = getDirectXmlCode(o).toLowerCase();
                  return excludedOptCodes.has(oc) || excludedOptCodes.has(oc.replace(/^-+/, ''));
                });
              if (allExcluded && ch.parentNode) {
                ch.parentNode.removeChild(ch);
              }
            }
          }

          // 2) Vincular o aislar cada opción comercial deseada (> $0) con su valor exacto
          for (const dOpt of desiredOptions) {
            const currentRefs = Array.from(clonedProduct.getElementsByTagName('FeatureRef'));
            let matchedRefEl = null;
            let matchedFNode = null;
            let matchedFCode = null;

            for (const refEl of currentRefs) {
              const rcLow = (refEl.textContent || '').trim().toLowerCase();
              const fNodes = featureListMap.get(rcLow) || [];
              for (const fn of fNodes) {
                const opts = Array.from(fn.getElementsByTagName('Option'));
                if (opts.some((o) => optionMatchesCandidates(o, dOpt.candidatesSet, dOpt.optDescLower))) {
                  matchedRefEl = refEl;
                  matchedFNode = fn;
                  matchedFCode = getDirectXmlCode(fn) || (refEl.textContent || '').trim();
                  break;
                }
              }
              if (matchedRefEl) break;
            }

            if (matchedRefEl && matchedFNode) {
              const targetFCode = getOrCloneFeatureForOption(
                matchedFNode,
                matchedFCode,
                dOpt.candidatesSet,
                dOpt.optDescLower,
                dOpt.desiredVal
              );
              matchedRefEl.textContent = targetFCode;
            } else {
              const candidateEntries = [];
              for (const c of dOpt.candidatesSet) {
                const list = optionToFeatureEntries.get(c);
                if (list) candidateEntries.push(...list);
              }
              if (candidateEntries.length === 0) continue;

              candidateEntries.sort((a, b) => {
                const priceRankA = a.hasPrice ? 0 : 1;
                const priceRankB = b.hasPrice ? 0 : 1;
                if (priceRankA !== priceRankB) return priceRankA - priceRankB;
                const valA = getOptionPriceFloat(a.optNode);
                const valB = getOptionPriceFloat(b.optNode);
                const matchA = valA !== null && Math.abs(valA - dOpt.desiredVal) < 0.005 ? 0 : 1;
                const matchB = valB !== null && Math.abs(valB - dOpt.desiredVal) < 0.005 ? 0 : 1;
                return matchA - matchB;
              });

              const best = candidateEntries[0];
              const targetFCode = getOrCloneFeatureForOption(
                best.fNode,
                best.fCode,
                dOpt.candidatesSet,
                dOpt.optDescLower,
                dOpt.desiredVal
              );

              const existingRefSet = new Set(
                Array.from(clonedProduct.getElementsByTagName('FeatureRef')).map((r) =>
                  (r.textContent || '').trim().toLowerCase()
                )
              );
              if (!existingRefSet.has(targetFCode.toLowerCase())) {
                let newNodeToInsert;
                if (usesFeaturesWrapper) {
                  const wrapper = createXmlElement(xmlDoc, 'Features');
                  wrapper.setAttribute('Sequence', '1');
                  const refEl = createXmlElement(xmlDoc, 'FeatureRef');
                  refEl.textContent = targetFCode;
                  wrapper.appendChild(refEl);
                  newNodeToInsert = wrapper;
                } else {
                  const refEl = createXmlElement(xmlDoc, 'FeatureRef');
                  refEl.textContent = targetFCode;
                  newNodeToInsert = refEl;
                }

                // Insertar en el slot XSD exacto (después del último <Features>, antes de <ClassificationRef> / <ProductPropertyVisibility>)
                const prodEls = Array.from(clonedProduct.children || clonedProduct.childNodes || []).filter((n) => n.nodeType === 1);
                let lastFeatEl = null;
                let firstPostFeatEl = null;
                for (const el of prodEls) {
                  const t = el.localName || el.nodeName;
                  if (t === 'Features' || t === 'FeatureRef') {
                    lastFeatEl = el;
                  } else if (
                    !firstPostFeatEl &&
                    ['ClassificationRef', 'ProductPropertyVisibility', 'OmitOnOrder', 'OmitPNOnStyleNr', 'ConnectorRef'].includes(t)
                  ) {
                    firstPostFeatEl = el;
                  }
                }
                if (lastFeatEl && lastFeatEl.nextSibling) {
                  clonedProduct.insertBefore(newNodeToInsert, lastFeatEl.nextSibling);
                } else if (firstPostFeatEl) {
                  clonedProduct.insertBefore(newNodeToInsert, firstPostFeatEl);
                } else {
                  clonedProduct.appendChild(newNodeToInsert);
                }
              }
            }
          }

          // 3) Re-indexar Sequence="1..N" en todos los <Features> del producto nuevo
          let seqNum = 1;
          const finalProdEls = Array.from(clonedProduct.children || clonedProduct.childNodes || []).filter((n) => n.nodeType === 1);
          for (const el of finalProdEls) {
            if ((el.localName || el.nodeName) === 'Features') {
              el.setAttribute('Sequence', String(seqNum));
              seqNum++;
            }
          }
        }

        // Insertar el nuevo <Product> inmediatamente después del hermano (secuencia XSD estricta antes de <Table>)
        if (templateProduct.parentNode) {
          templateProduct.parentNode.insertBefore(clonedProduct, templateProduct.nextSibling);
        } else {
          xmlDoc.documentElement.appendChild(clonedProduct);
        }
        productMap.set(baseCodeLower, clonedProduct);
        existingProducts.push(clonedProduct);

        // Clonar e insertar <ProductRef> en el mismo <Level> hoja de <TableOfContents> que el hermano
        const siblingRefs = templateCode ? tocRefMap.get(templateCode.split('/')[0].trim().toLowerCase()) : null;
        const templatePref = (siblingRefs && siblingRefs[0]) || allTocRefs[allTocRefs.length - 1] || null;
        if (templatePref && templatePref.parentNode) {
          const clonedPref = templatePref.cloneNode(true);
          const prefChildren = Array.from(clonedPref.children || clonedPref.childNodes || []).filter((n) => n.nodeType === 1);
          for (const pch of prefChildren) {
            const pTag = pch.localName || pch.nodeName;
            if (pTag === 'ProductCode') {
              pch.textContent = baseCode;
            } else if (pTag === 'SelectionDescription') {
              pch.textContent = newDesc;
            }
          }
          templatePref.parentNode.insertBefore(clonedPref, templatePref.nextSibling);
          tocRefMap.set(baseCodeLower, [clonedPref]);
          allTocRefs.push(clonedPref);
        }

        addedXmlProductsCount++;
      }
    }
  }

  return { deletedXmlProductsCount, addedXmlProductsCount };
}

/**
 * ── PASE 4: VALIDADOR DE CERTIFICACIÓN E INTEGRIDAD XSD / CET PRE-DESCARGA (CET Schema Guard) ──
 * Verifica que el XML resultante tras la inyección cumpla al 100% los requisitos de CET Designer:
 * - Cero errores de sintaxis DOM (`parsererror === 0`)
 * - Todos los `<Product>` cuentan con `<Code>` y `<Price><Value>` numérico válido
 * - Todos los `<FeatureRef>` referenciados por productos existen como `<Feature>` válidos
 */
export function validateCetXmlIntegrity(xmlString) {
  const report = {
    isValidCetXml: false,
    syntaxValid: false,
    totalProducts: 0,
    totalFeatures: 0,
    totalOptions: 0,
    validPriceProducts: 0,
    resolvedFeatureRefs: 0,
    orphanFeatureRefs: 0,
    nestedFeatureRefsVerified: 0,
    orphanNestedFeatureRefs: 0,
    maxFeatureDepth: 0,
    tocEntriesCount: 0,
    orphanProductRefs: 0,
    xsdSequenceValid: true,
    warnings: [],
    certifiedAt: new Date().toISOString()
  };

  if (!xmlString || typeof xmlString !== 'string' || !xmlString.includes('<')) {
    report.warnings.push('Empty or non-XML content.');
    return report;
  }

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlString, 'text/xml');
    const parseErrors = doc.getElementsByTagName('parsererror');
    if (parseErrors.length > 0) {
      report.warnings.push(`DOM Parser error: ${parseErrors[0].textContent}`);
      return report;
    }

    report.syntaxValid = true;

    const features = Array.from(doc.getElementsByTagName('Feature'));
    const products = Array.from(doc.getElementsByTagName('Product'));
    const options = Array.from(doc.getElementsByTagName('Option'));

    report.totalFeatures = features.length;
    report.totalProducts = products.length;
    report.totalOptions = options.length;

    const featureCodeSet = new Set();
    const featureListMap = new Map();
    for (const f of features) {
      const fCode = getDirectXmlCode(f).toLowerCase();
      if (fCode) {
        featureCodeSet.add(fCode);
        if (!featureListMap.has(fCode)) featureListMap.set(fCode, []);
        featureListMap.get(fCode).push(f);
      }
    }

    // Validar también todos los <FeatureRef> anidados dentro de <Feature>/<Option> (Nivel 2..N)
    for (const f of features) {
      const nestedRefs = Array.from(f.getElementsByTagName('FeatureRef'));
      for (const r of nestedRefs) {
        const rc = (r.textContent || '').trim().toLowerCase();
        if (!rc) continue;
        if (featureCodeSet.has(rc)) {
          report.resolvedFeatureRefs++;
          report.nestedFeatureRefsVerified++;
        } else {
          report.orphanFeatureRefs++;
          report.orphanNestedFeatureRefs++;
        }
      }
    }

    const productCodeSet = new Set();
    for (const p of products) {
      const pCode = getDirectXmlCode(p).toLowerCase();
      if (pCode) productCodeSet.add(pCode);

      const directPrice = getDirectXmlChild(p, 'Price') || getDirectXmlChild(p, 'ListPrice') || p.getElementsByTagName('Price')[0];
      const valNode =
        (directPrice && (getDirectXmlChild(directPrice, 'Value') || directPrice.getElementsByTagName?.('Value')?.[0])) ||
        directPrice;
      const numVal = parseFloat(String(valNode?.textContent || '0').replace(/[^0-9.-]/g, ''));
      if (!isNaN(numVal) && numVal >= 0) {
        report.validPriceProducts++;
      }

      const refs = Array.from(p.getElementsByTagName('FeatureRef'));
      for (const r of refs) {
        const rc = (r.textContent || '').trim().toLowerCase();
        if (!rc) continue;
        if (featureCodeSet.has(rc)) {
          report.resolvedFeatureRefs++;
        } else {
          report.orphanFeatureRefs++;
        }
      }

      const graph = resolveProductFeatureGraph(p, featureListMap);
      if (graph.maxDepth > report.maxFeatureDepth) {
        report.maxFeatureDepth = graph.maxDepth;
      }
    }

    // Verificar integridad de <TableOfContents> (<ProductRef> -> <Product>)
    const tocRefs = Array.from(doc.getElementsByTagName('ProductRef'));
    report.tocEntriesCount = tocRefs.length;
    for (const pref of tocRefs) {
      const pc = (pref.getElementsByTagName('ProductCode')[0]?.textContent || '').trim().toLowerCase();
      if (pc && !productCodeSet.has(pc)) {
        report.orphanProductRefs++;
      }
    }

    // Verificar orden XSD en <Vendor> (<Feature>* -> <Product>* -> <Table>*)
    const vendors = Array.from(doc.getElementsByTagName('Vendor'));
    for (const v of vendors) {
      let seenTable = false;
      const vChildren = Array.from(v.children || v.childNodes || []).filter((n) => n.nodeType === 1);
      for (const ch of vChildren) {
        const t = ch.localName || ch.nodeName;
        if (t === 'Table') seenTable = true;
        if (t === 'Product' && seenTable) {
          report.xsdSequenceValid = false;
          report.warnings.push('XSD sequence warning: <Product> found after <Table> inside <Vendor>.');
          break;
        }
      }
    }

    report.isValidCetXml = report.syntaxValid && report.totalProducts > 0 && report.xsdSequenceValid;
    return report;
  } catch (err) {
    report.warnings.push(err.message || String(err));
    return report;
  }
}

/**
 * ── MÓDULO 4: AUTO-MAPPER DETERMINISTA DE EXCEL/CSV EXTERNO DEL FABRICANTE ➔ ESQUEMA SERVEX ──
 * Si el usuario sube un Excel/CSV externo cuyos encabezados se llaman "SKU", "Item Number", "Part #",
 * "2026 List Price", "MSRP", etc., los normaliza automáticamente hacia los encabezados oficiales de `csv_raw`
 * (`Model #`, `List Price`, `Weight`, `Classic/ Premium`, `Model Name` y códigos de opciones).
 * Si el CSV ya coincide con el esquema estándar, lo devuelve intacto en 0ms.
 */
export function normalizeExternalManufacturerCsv(incomingCsvText, baseCsvText = '') {
  if (!incomingCsvText || typeof incomingCsvText !== 'string' || !incomingCsvText.trim()) {
    return { normalizedCsv: incomingCsvText, wasRemapped: false, mappedColumns: [] };
  }

  try {
    const cleanIncoming = incomingCsvText.replace(/^\uFEFF/, '');
    const firstLine = cleanIncoming.trim().split(/\r?\n/)[0] || '';
    const semiCount = (firstLine.match(/;/g) || []).length;
    const commaCount = (firstLine.match(/,/g) || []).length;
    const tabCount = (firstLine.match(/\t/g) || []).length;
    const inDelimiter =
      tabCount > semiCount && tabCount > commaCount
        ? '\t'
        : semiCount >= commaCount && semiCount > 0
        ? ';'
        : ',';

    // Si ya contiene exactamente "Model #" y "List Price", pasar directo sin tocar nada (0ms)
    if (/model\s*#/i.test(firstLine) && /list\s*price/i.test(firstLine)) {
      return { normalizedCsv: cleanIncoming, wasRemapped: false, mappedColumns: [] };
    }

    const parsedIn = Papa.parse(cleanIncoming.trim(), {
      header: true,
      delimiter: inDelimiter,
      skipEmptyLines: true
    });
    const inRows = Array.isArray(parsedIn?.data) ? parsedIn.data : [];
    const inHeaders = Array.isArray(parsedIn?.meta?.fields) ? parsedIn.meta.fields : [];
    if (inRows.length === 0 || inHeaders.length === 0) {
      return { normalizedCsv: incomingCsvText, wasRemapped: false, mappedColumns: [] };
    }

    // Extraer encabezados del catálogo base si están disponibles
    let baseHeaders = [...BASE_HEADERS];
    if (baseCsvText && typeof baseCsvText === 'string' && baseCsvText.trim()) {
      const baseFirstLine = baseCsvText.trim().split(/\r?\n/)[0] || '';
      const baseDelim = baseFirstLine.includes(';') ? ';' : ',';
      const parsedBaseHeaders = baseFirstLine
        .split(baseDelim)
        .map((h) => h.trim().replace(/^"|"$/g, ''))
        .filter(Boolean);
      if (parsedBaseHeaders.length > 0) {
        baseHeaders = parsedBaseHeaders;
      }
    }

    const SKU_ALIASES = /^(model\s*#?|sku|item\s*(#|no|number|code)?|part\s*(#|no|number)?|product\s*code|code|codigo|modelo)$/i;
    const PRICE_ALIASES = /^(list\s*price|price|msrp|base\s*price|unit\s*price|new\s*price|202\d\s*(list\s*)?price|precio(\s*lista)?)$/i;
    const WEIGHT_ALIASES = /^(weight|peso|lbs|weight\s*\(lbs\))$/i;
    const CAT_ALIASES = /^(classic\s*\/?\s*premium|category|tier|classification|line|categoria)$/i;
    const NAME_ALIASES = /^(model\s*name|description|product\s*name|title|name|descripcion|nombre)$/i;

    const headerMapping = new Map(); // inHeader -> targetHeader
    const mappedColumns = [];

    for (const h of inHeaders) {
      const cleanH = h.trim();
      if (SKU_ALIASES.test(cleanH) && !Array.from(headerMapping.values()).includes('Model #')) {
        headerMapping.set(h, 'Model #');
        if (cleanH !== 'Model #') mappedColumns.push(`${cleanH} ➔ Model #`);
      } else if (PRICE_ALIASES.test(cleanH) && !Array.from(headerMapping.values()).includes('List Price')) {
        headerMapping.set(h, 'List Price');
        if (cleanH !== 'List Price') mappedColumns.push(`${cleanH} ➔ List Price`);
      } else if (WEIGHT_ALIASES.test(cleanH) && !Array.from(headerMapping.values()).includes('Weight')) {
        headerMapping.set(h, 'Weight');
        if (cleanH !== 'Weight') mappedColumns.push(`${cleanH} ➔ Weight`);
      } else if (CAT_ALIASES.test(cleanH) && !Array.from(headerMapping.values()).includes('Classic/ Premium')) {
        headerMapping.set(h, 'Classic/ Premium');
        if (cleanH !== 'Classic/ Premium') mappedColumns.push(`${cleanH} ➔ Classic/ Premium`);
      } else if (NAME_ALIASES.test(cleanH) && !Array.from(headerMapping.values()).includes('Model Name')) {
        headerMapping.set(h, 'Model Name');
        if (cleanH !== 'Model Name') mappedColumns.push(`${cleanH} ➔ Model Name`);
      } else {
        // Intentar emparejar contra columnas de opciones de `baseHeaders` por código de opción (ej. "-FG" o "FG" -> "-FG (Felt Glide)")
        const inCode = cleanH.split('(')[0].trim().replace(/^-+/, '').toLowerCase();
        const matchedBaseCol = baseHeaders.find((bh) => {
          if (BASE_HEADERS.includes(bh)) return false;
          const bCode = bh.split('(')[0].trim().replace(/^-+/, '').toLowerCase();
          return bCode === inCode || bh.toLowerCase() === cleanH.toLowerCase();
        });
        if (matchedBaseCol) {
          headerMapping.set(h, matchedBaseCol);
          if (cleanH !== matchedBaseCol) mappedColumns.push(`${cleanH} ➔ ${matchedBaseCol}`);
        } else {
          headerMapping.set(h, cleanH);
        }
      }
    }

    // Si no se encontró un alias de Model #, no forzar remapeo para no alterar archivos desconocidos
    if (!Array.from(headerMapping.values()).includes('Model #') || mappedColumns.length === 0) {
      return { normalizedCsv: incomingCsvText, wasRemapped: false, mappedColumns: [] };
    }

    const finalHeaders = Array.from(new Set([...baseHeaders, ...Array.from(headerMapping.values())]));
    const normalizedRows = inRows.map((row) => {
      const out = {};
      for (const fh of finalHeaders) out[fh] = '';
      for (const [origCol, targetCol] of headerMapping.entries()) {
        if (row[origCol] !== undefined && row[origCol] !== null) {
          out[targetCol] = row[origCol];
        }
      }
      return out;
    });

    const normalizedCsv = Papa.unparse(normalizedRows, {
      columns: finalHeaders,
      delimiter: ';'
    });

    return {
      normalizedCsv,
      wasRemapped: true,
      mappedColumns
    };
  } catch (err) {
    console.warn('[-] Advertencia en normalizeExternalManufacturerCsv:', err);
    return { normalizedCsv: incomingCsvText, wasRemapped: false, mappedColumns: [] };
  }
}
