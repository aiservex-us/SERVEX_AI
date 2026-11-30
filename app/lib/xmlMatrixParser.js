// app/lib/xmlMatrixParser.js
import Papa from 'papaparse';

export const BASE_HEADERS = ["Model #", "List Price", "Weight", "Classic/ Premium", "Model Name"];

/**
 * Determina si una columna corresponde a 'List Price' o a un precio base adicional
 * detectado en catálogos XML con múltiples nodos <Price> por <Product> (ej. 'List Price (P2)', 'List Price 2').
 */
export function isBasePriceColumn(colName) {
  if (!colName || typeof colName !== 'string') return false;
  const trimmed = colName.trim();
  if (trimmed === 'List Price') return true;
  return /^List\s+Price\s+(\([^)]+\)|#?\d+)$/i.test(trimmed);
}

/**
 * Extrae todos los nodos <Price> (o <ListPrice>) hijos directos de un <Product>.
 * Retorna una lista ordenada [{ colName, priceVal, refCode, index }].
 * - El primer nodo siempre se mapea a "List Price" (100% compatible con catálogos estándar).
 * - Si el producto tiene un 2do, 3er... nodo <Price>, se nombra "List Price (<Ref>)" o "List Price <N>".
 */
export function extractProductBasePrices(pNode) {
  if (!pNode) return [{ colName: 'List Price', priceVal: 0, refCode: '', index: 0 }];

  const directPriceNodes = [];
  const children = pNode.children || pNode.childNodes || [];
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    const tag = child.localName || child.nodeName;
    if (tag === 'Price' || tag === 'ListPrice') {
      directPriceNodes.push(child);
    }
  }

  if (directPriceNodes.length === 0) {
    const fallback = pNode.getElementsByTagName('Price')[0] || pNode.getElementsByTagName('ListPrice')[0];
    if (fallback) directPriceNodes.push(fallback);
  }

  if (directPriceNodes.length === 0) {
    return [{ colName: 'List Price', priceVal: 0, refCode: '', index: 0 }];
  }

  const firstRef =
    directPriceNodes[0].getElementsByTagName('PriceListRef')[0]?.textContent?.trim() ||
    directPriceNodes[0].getElementsByTagName('Code')[0]?.textContent?.trim() ||
    directPriceNodes[0].getElementsByTagName('Grade')[0]?.textContent?.trim() ||
    directPriceNodes[0].getAttribute?.('PriceListRef')?.trim() ||
    directPriceNodes[0].getAttribute?.('Code')?.trim() ||
    '';

  const usedColNames = new Set(['List Price']);
  const results = [];

  for (let idx = 0; idx < directPriceNodes.length; idx++) {
    const pElem = directPriceNodes[idx];
    const valNode = pElem.getElementsByTagName('Value')[0];
    const rawText = valNode ? valNode.textContent : pElem.textContent;
    const numVal = parseFloat(String(rawText || '0').replace(/[^0-9.-]/g, ''));
    const priceVal = Number.isNaN(numVal) ? 0 : numVal;

    const refCode =
      pElem.getElementsByTagName('PriceListRef')[0]?.textContent?.trim() ||
      pElem.getElementsByTagName('Code')[0]?.textContent?.trim() ||
      pElem.getElementsByTagName('Grade')[0]?.textContent?.trim() ||
      pElem.getElementsByTagName('Level')[0]?.textContent?.trim() ||
      pElem.getAttribute?.('PriceListRef')?.trim() ||
      pElem.getAttribute?.('Code')?.trim() ||
      '';

    if (idx === 0) {
      results.push({ colName: 'List Price', priceVal, refCode: firstRef, index: 0 });
    } else {
      let candidateName =
        refCode && refCode.toLowerCase() !== firstRef.toLowerCase()
          ? `List Price (${refCode})`
          : `List Price ${idx + 1}`;
      if (usedColNames.has(candidateName)) {
        candidateName = `List Price ${idx + 1}`;
      }
      usedColNames.add(candidateName);
      results.push({ colName: candidateName, priceVal, refCode, index: idx });
    }
  }

  return results;
}

// Caché LRU en memoria para evitar re-parsear el mismo XML con DOMParser al cambiar entre vistas
const MAX_CACHE_ENTRIES = 6;
const xmlParseCache = new Map();

function getXmlCacheKey(xmlText) {
  if (!xmlText || typeof xmlText !== 'string') return '';
  const len = xmlText.length;
  // Hash FNV-1a ultra-rápido sobre todo el contenido para detectar cualquier cambio de 1 solo dígito en <Value>
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  const step = len > 2_000_000 ? 3 : 1;
  for (let i = 0; i < len; i += step) {
    h1 ^= xmlText.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  // Asegurar barrido completo 1:1 del tramo final donde residen los <Product> y <Feature> en catálogos OFDA/CET
  const tailStart = Math.max(0, len - 500_000);
  for (let i = tailStart; i < len; i++) {
    h2 ^= xmlText.charCodeAt(i);
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${len}_${h1 >>> 0}_${h2 >>> 0}`;
}

/**
 * Motor determinista único que desestructura un catálogo XML de CET Designer en:
 * - baseHeaders: Las 5 columnas base fijas
 * - commercialColumns: Lista de opciones con recargo activo (> $0 USD) [{ optCode, label, maxPrice, featureCode }]
 * - allHeaders: [...baseHeaders, ...dynamicOptionHeaders]
 * - rows: Filas completas de productos listas para tabla y exportación
 * - csvString: Matriz serializada con delimitador ';' lista para csv_raw y csv_edit_raw
 */
export function parseXmlToCatalogMatrix(xmlText, options = { includeCsvString: true }) {
  if (!xmlText || typeof xmlText !== 'string' || !xmlText.includes('<')) {
    return {
      baseHeaders: BASE_HEADERS,
      commercialColumns: [],
      allHeaders: BASE_HEADERS,
      rows: [],
      csvString: ''
    };
  }

  const cacheKey = getXmlCacheKey(xmlText);
  if (cacheKey && xmlParseCache.has(cacheKey)) {
    const cached = xmlParseCache.get(cacheKey);
    if (options?.includeCsvString && !cached.csvString && cached.rows.length > 0) {
      cached.csvString = Papa.unparse(cached.rows, {
        columns: cached.allHeaders,
        delimiter: ';'
      });
    }
    return cached;
  }

  try {
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(xmlText, 'text/xml');
    if (xmlDoc.querySelector('parsererror')) {
      return {
        baseHeaders: BASE_HEADERS,
        commercialColumns: [],
        allHeaders: BASE_HEADERS,
        rows: [],
        csvString: ''
      };
    }

    const globalFeatures = Array.from(xmlDoc.getElementsByTagName('Feature'));
    const featureMap = new Map();
    const featureMapLower = new Map();
    const getDirectCode = (node) => {
      const children = node?.children || node?.childNodes || [];
      for (let i = 0; i < children.length; i++) {
        const ch = children[i];
        if ((ch.localName || ch.nodeName) === 'Code') {
          return ch.textContent?.trim() || '';
        }
      }
      return node?.getElementsByTagName?.('Code')?.[0]?.textContent?.trim() || '';
    };

    for (const f of globalFeatures) {
      const fCode = getDirectCode(f);
      if (fCode) {
        featureMap.set(fCode, f);
        featureMapLower.set(fCode.toLowerCase(), f);
      }
    }

    const resolveFeatureNode = (code) => {
      if (!code) return null;
      return featureMap.get(code) || featureMapLower.get(code.toLowerCase()) || null;
    };

    const featureCache = new Map();
    const getProductFeatureCodes = (pNode) => {
      const directRefs = Array.from(pNode.getElementsByTagName('FeatureRef'))
        .map((r) => r.textContent?.trim())
        .filter(Boolean);
      const localFeatures = Array.from(pNode.getElementsByTagName('Feature'))
        .map((lf) => getDirectCode(lf))
        .filter(Boolean);

      const allDirect = [...directRefs, ...localFeatures];
      const fKey = allDirect.join('|');
      if (featureCache.has(fKey)) return featureCache.get(fKey);

      const resolved = [];
      const visited = new Set();
      const traverse = (fCode) => {
        if (!fCode) return;
        const normKey = fCode.toLowerCase();
        if (visited.has(normKey)) return;
        visited.add(normKey);
        const fNode = resolveFeatureNode(fCode);
        const canonicalCode = fNode ? getDirectCode(fNode) || fCode : fCode;
        resolved.push(canonicalCode);
        if (fNode) {
          // Recorrer recursivamente todos los FeatureRef anidados (incluyendo Option -> Features -> FeatureRef a N niveles)
          const subRefs = Array.from(fNode.getElementsByTagName('FeatureRef'));
          for (const sub of subRefs) {
            const subCode = sub.textContent?.trim();
            if (subCode) traverse(subCode);
          }
          // Recorrer también posibles nodos <Feature> anidados inline dentro de este Feature u Option
          const nestedInlineFeatures = Array.from(fNode.getElementsByTagName('Feature'));
          for (const nf of nestedInlineFeatures) {
            const nfCode = getDirectCode(nf);
            if (nfCode) traverse(nfCode);
          }
        }
      };

      for (const code of allDirect) traverse(code);
      featureCache.set(fKey, resolved);
      return resolved;
    };

    const productsXML = Array.from(xmlDoc.getElementsByTagName('Product'));
    if (productsXML.length === 0) {
      return {
        baseHeaders: BASE_HEADERS,
        commercialColumns: [],
        allHeaders: BASE_HEADERS,
        rows: [],
        csvString: ''
      };
    }

    // 1. Extraer opciones comerciales con recargo activo (> $0 USD) y detectar si hay múltiples List Price base
    const optionMap = new Map();
    const extraBasePriceColsSet = new Set();
    const productPricesCache = new Array(productsXML.length);

    for (let i = 0; i < productsXML.length; i++) {
      const p = productsXML[i];
      const basePrices = extractProductBasePrices(p);
      productPricesCache[i] = basePrices;
      if (basePrices.length > 1) {
        for (let bIdx = 1; bIdx < basePrices.length; bIdx++) {
          extraBasePriceColsSet.add(basePrices[bIdx].colName);
        }
      }

      const featureCodes = getProductFeatureCodes(p);
      for (const fCode of featureCodes) {
        const featureNode = featureMap.get(fCode);
        if (featureNode) {
          const optNodes = Array.from(featureNode.getElementsByTagName('Option'));
          for (const opt of optNodes) {
            const optCode = opt.getElementsByTagName('Code')[0]?.textContent?.trim();
            const optDesc = opt.getElementsByTagName('Description')[0]?.textContent?.trim();
            const optPriceElem = opt.querySelector('OptionPrice > Value');
            if (optPriceElem && optCode) {
              const optPrice = parseFloat(optPriceElem.textContent || '0');
              const label = optDesc
                ? optDesc.toLowerCase().includes(optCode.toLowerCase())
                  ? optDesc
                  : `${optCode} (${optDesc})`
                : optCode;
              const existing = optionMap.get(optCode);
              if (!existing) {
                optionMap.set(optCode, { optCode, label, maxPrice: optPrice, featureCode: fCode });
              } else {
                if (optPrice > existing.maxPrice) existing.maxPrice = optPrice;
                if (!existing.label || existing.label === optCode) existing.label = label;
              }
            }
          }
        }
      }
    }

    const extraBasePriceHeaders = Array.from(extraBasePriceColsSet);
    const computedBaseHeaders =
      extraBasePriceHeaders.length > 0
        ? ['Model #', 'List Price', ...extraBasePriceHeaders, 'Weight', 'Classic/ Premium', 'Model Name']
        : BASE_HEADERS;

    const validColumns = Array.from(optionMap.values()).filter((c) => c.maxPrice > 0);
    const dynamicHeaders = validColumns.map((c) => c.label);
    const allHeaders = [...computedBaseHeaders, ...dynamicHeaders];

    // 2. Construir filas de productos
    const rows = new Array(productsXML.length);
    for (let i = 0; i < productsXML.length; i++) {
      const p = productsXML[i];
      const model =
        p.getElementsByTagName('ModelNumber')[0]?.textContent?.trim() ||
        p.getElementsByTagName('Code')[0]?.textContent?.trim() ||
        '';
      const basePrices = productPricesCache[i] || [{ colName: 'List Price', priceVal: 0 }];
      const listPrice = basePrices[0]?.priceVal || 0;
      const weightElem = p.getElementsByTagName('Weight')[0];
      const weight = weightElem ? weightElem.textContent?.trim() || 'N/A' : 'N/A';

      const classRef = p.getElementsByTagName('ClassificationRef')[0];
      const catElem = p.getElementsByTagName('Category')[0];
      const category =
        classRef?.getElementsByTagName('Code')[0]?.textContent?.trim() ||
        classRef?.textContent?.trim() ||
        catElem?.textContent?.trim() ||
        'Standard';

      const descElem = p.getElementsByTagName('Description')[0];
      const modelName = descElem ? descElem.textContent?.trim() || '' : '';

      const row = {
        'Model #': model,
        'List Price': listPrice > 0 ? listPrice : ''
      };

      if (extraBasePriceHeaders.length > 0) {
        for (const extraCol of extraBasePriceHeaders) {
          row[extraCol] = '';
        }
        for (let bIdx = 1; bIdx < basePrices.length; bIdx++) {
          const bp = basePrices[bIdx];
          if (bp && bp.colName) {
            row[bp.colName] = bp.priceVal > 0 ? bp.priceVal : '';
          }
        }
      }

      row['Weight'] = weight;
      row['Classic/ Premium'] = category;
      row['Model Name'] = modelName;

      const pOptionPrices = new Map();
      const pFeatureCodes = getProductFeatureCodes(p);
      for (const fCode of pFeatureCodes) {
        const featureNode = featureMap.get(fCode);
        if (featureNode) {
          const optNodes = Array.from(featureNode.getElementsByTagName('Option'));
          for (const opt of optNodes) {
            const optCode = opt.getElementsByTagName('Code')[0]?.textContent?.trim();
            const optPriceElem = opt.querySelector('OptionPrice > Value');
            if (optCode && optPriceElem) {
              const val = parseFloat(optPriceElem.textContent || '0');
              const prev = pOptionPrices.get(optCode);
              if (prev === undefined || val > prev) {
                pOptionPrices.set(optCode, val);
              }
            }
          }
        }
      }

      for (const col of validColumns) {
        const val = pOptionPrices.get(col.optCode);
        row[col.label] = val !== undefined && val > 0 ? val : '';
      }

      rows[i] = row;
    }

    const csvString = options?.includeCsvString
      ? Papa.unparse(rows, { columns: allHeaders, delimiter: ';' })
      : '';

    const result = {
      baseHeaders: computedBaseHeaders,
      extraBasePriceHeaders,
      commercialColumns: validColumns,
      allHeaders,
      rows,
      csvString
    };

    if (cacheKey) {
      if (xmlParseCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = xmlParseCache.keys().next().value;
        xmlParseCache.delete(oldestKey);
      }
      xmlParseCache.set(cacheKey, result);
    }

    return result;
  } catch (err) {
    console.warn('Error in parseXmlToCatalogMatrix:', err);
    return {
      baseHeaders: BASE_HEADERS,
      commercialColumns: [],
      allHeaders: BASE_HEADERS,
      rows: [],
      csvString: ''
    };
  }
}

/**
 * Extrae únicamente la definición de columnas para los reportes de ingesta.
 */
export function extractCatalogMatrixColumnsShared(xmlText) {
  const res = parseXmlToCatalogMatrix(xmlText, { includeCsvString: false });
  return {
    baseHeaders: res.baseHeaders,
    commercialColumns: res.commercialColumns,
    allHeaders: res.allHeaders
  };
}
