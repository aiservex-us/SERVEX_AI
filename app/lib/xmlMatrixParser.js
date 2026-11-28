// app/lib/xmlMatrixParser.js
import Papa from 'papaparse';

export const BASE_HEADERS = ["Model #", "List Price", "Weight", "Classic/ Premium", "Model Name"];

// Caché LRU en memoria para evitar re-parsear el mismo XML con DOMParser al cambiar entre vistas
const MAX_CACHE_ENTRIES = 6;
const xmlParseCache = new Map();

function getXmlCacheKey(xmlText) {
  if (!xmlText || typeof xmlText !== 'string') return '';
  const len = xmlText.length;
  const head = xmlText.slice(0, 120);
  const mid = xmlText.slice(Math.floor(len / 2), Math.floor(len / 2) + 120);
  const tail = xmlText.slice(Math.max(0, len - 120));
  return `${len}_${head}_${mid}_${tail}`;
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
    for (const f of globalFeatures) {
      const fCode = f.getElementsByTagName('Code')[0]?.textContent?.trim();
      if (fCode) featureMap.set(fCode, f);
    }

    const featureCache = new Map();
    const getProductFeatureCodes = (pNode) => {
      const directRefs = Array.from(pNode.getElementsByTagName('FeatureRef'))
        .map((r) => r.textContent?.trim())
        .filter(Boolean);
      const localFeatures = Array.from(pNode.getElementsByTagName('Feature'))
        .map((lf) => lf.getElementsByTagName('Code')[0]?.textContent?.trim())
        .filter(Boolean);

      const allDirect = [...directRefs, ...localFeatures];
      const fKey = allDirect.join('|');
      if (featureCache.has(fKey)) return featureCache.get(fKey);

      const resolved = [];
      const visited = new Set();
      const traverse = (fCode) => {
        if (!fCode || visited.has(fCode)) return;
        visited.add(fCode);
        resolved.push(fCode);
        const fNode = featureMap.get(fCode);
        if (fNode) {
          const subRefs = Array.from(fNode.getElementsByTagName('FeatureRef'));
          for (const sub of subRefs) {
            const subCode = sub.textContent?.trim();
            if (subCode) traverse(subCode);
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

    // 1. Extraer opciones comerciales con recargo activo (> $0 USD)
    const optionMap = new Map();
    for (let i = 0; i < productsXML.length; i++) {
      const p = productsXML[i];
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

    const validColumns = Array.from(optionMap.values()).filter((c) => c.maxPrice > 0);
    const dynamicHeaders = validColumns.map((c) => c.label);
    const allHeaders = [...BASE_HEADERS, ...dynamicHeaders];

    // 2. Construir filas de productos
    const rows = new Array(productsXML.length);
    for (let i = 0; i < productsXML.length; i++) {
      const p = productsXML[i];
      const model =
        p.getElementsByTagName('ModelNumber')[0]?.textContent?.trim() ||
        p.getElementsByTagName('Code')[0]?.textContent?.trim() ||
        '';
      const priceElem = p.querySelector('Price > Value');
      const listPrice = priceElem ? parseFloat(priceElem.textContent || '0') : 0;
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
        'List Price': listPrice > 0 ? listPrice : '',
        'Weight': weight,
        'Classic/ Premium': category,
        'Model Name': modelName
      };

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
      baseHeaders: BASE_HEADERS,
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
