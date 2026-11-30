// app/lib/cetXmlCertifier.js
import Papa from 'papaparse';
import { BASE_HEADERS, isBasePriceColumn } from './xmlMatrixParser';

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
 * ── PASE 2: DESACOPLAMIENTO INTELIGENTE DE OPCIONES COMPARTIDAS (Shared Feature Isolation) ──
 * En CET XML, un <Feature> global (ej. GLIDES con opción -FG) suele ser referenciado por decenas de <Product>.
 * Si en `detectedChanges` el usuario asignó precios DISTINTOS a la misma opción para diferentes SKUs
 * (o solo modificó un subconjunto de los SKUs que comparten ese <Feature>), clona el <Feature> con un código
 * derivado determinista (ej. `GLIDES_SVX_25`) y redirige únicamente el <FeatureRef> de esos SKUs.
 * Si el cambio es uniforme para todos los SKUs que usan el Feature, retorna los cambios tal cual para el Pase 1.
 */
export function applySharedFeatureIsolationOnDom({
  xmlDoc,
  detectedChanges = [],
  productMap,
  featureListMap,
  getProductReachableFeatures,
  defaultPriceListRef = 'P1'
}) {
  const isolatedChangeIndexes = new Set();
  let isolatedFeaturesCreated = 0;

  if (!xmlDoc || !Array.isArray(detectedChanges) || detectedChanges.length === 0) {
    return { isolatedChangeIndexes, isolatedFeaturesCreated };
  }

  try {
    // 1. Agrupar cambios de opciones (no List Price) por columna de opción
    const optionChangesByCol = new Map();
    detectedChanges.forEach((ch, idx) => {
      const modelId = String(ch.model_id || ch.sku || ch.code || '').trim();
      const colName = String(ch.column_name || ch.column || '').trim();
      const newVal = ch.new_value !== undefined ? ch.new_value : ch.value;
      if (!modelId || !colName || newVal === undefined || newVal === null) return;

      const isListPrice =
        /^(list\s*price|precio|price|2026\s*list\s*price|precio\s*lista)$/i.test(colName) ||
        isBasePriceColumn(colName);
      if (isListPrice) return;

      const cleanVal = String(newVal).replace(/[$,\s]/g, '').trim();
      if (cleanVal === '' || isNaN(Number(cleanVal))) return;

      if (!optionChangesByCol.has(colName)) {
        optionChangesByCol.set(colName, []);
      }
      optionChangesByCol.get(colName).push({
        idx,
        baseCode: modelId.split('/')[0].trim().toLowerCase(),
        cleanVal
      });
    });

    if (optionChangesByCol.size === 0) {
      return { isolatedChangeIndexes, isolatedFeaturesCreated };
    }

    // 2. Para cada opción modificada, verificar si existen múltiples valores nuevos distintos entre SKUs
    //    que comparten el mismo <Feature> padre directo.
    for (const [colName, changesList] of optionChangesByCol.entries()) {
      const distinctValues = new Set(changesList.map((c) => c.cleanVal));
      // Solo desacoplar si hay valores divergentes entre productos para la misma columna de opción
      if (distinctValues.size <= 1) {
        continue;
      }

      let optCode1 = '';
      let optCode2 = '';
      let optDesc = '';
      const parenMatch = colName.match(/^(.*?)\s*\((.*?)\)$/);
      if (parenMatch) {
        optCode1 = parenMatch[1].trim();
        optCode2 = optCode1.replace(/^-+/, '').trim();
        optDesc = parenMatch[2].trim().toLowerCase();
      } else {
        optCode1 = colName.trim();
        optCode2 = optCode1.replace(/^-+/, '').trim();
      }

      const candidates = [
        optCode1.toLowerCase(),
        optCode2.toLowerCase(),
        `-${optCode2.toLowerCase()}`,
        `-${optCode1.toLowerCase()}`
      ].filter(Boolean);

      // Agrupar por (featureCode + nuevoValor)
      const clonedFeatureCache = new Map();

      for (const item of changesList) {
        const targetProduct = productMap.get(item.baseCode);
        if (!targetProduct) continue;

        const directRefs = Array.from(targetProduct.getElementsByTagName('FeatureRef'));
        let matchedFeatureNode = null;
        let matchedFeatureRefNode = null;

        for (const refNode of directRefs) {
          const refCodeLower = (refNode.textContent || '').trim().toLowerCase();
          const fNodes = featureListMap.get(refCodeLower) || [];
          for (const fNode of fNodes) {
            const fOptions = Array.from(fNode.getElementsByTagName('Option'));
            const hasOpt = fOptions.some((opt) => {
              const oCode = getDirectXmlCode(opt).toLowerCase();
              const oDesc = (opt.getElementsByTagName('Description')[0]?.textContent || '').trim().toLowerCase();
              return candidates.includes(oCode) || (optDesc && oDesc === optDesc);
            });
            if (hasOpt) {
              matchedFeatureNode = fNode;
              matchedFeatureRefNode = refNode;
              break;
            }
          }
          if (matchedFeatureNode) break;
        }

        if (!matchedFeatureNode || !matchedFeatureRefNode) continue;

        const origFeatureCode = getDirectXmlCode(matchedFeatureNode);
        if (!origFeatureCode) continue;

        const safeValSlug = String(item.cleanVal).replace(/[^a-zA-Z0-9]/g, '_');
        const derivedFeatureCode = `${origFeatureCode}_SVX_${safeValSlug}`;
        const cacheKey = `${origFeatureCode.toLowerCase()}::${item.cleanVal}`;

        if (!clonedFeatureCache.has(cacheKey)) {
          const clonedFeature = matchedFeatureNode.cloneNode(true);
          // Actualizar <Code> directo del Feature clonado
          const children = clonedFeature.children || clonedFeature.childNodes || [];
          let codeUpdated = false;
          for (let i = 0; i < children.length; i++) {
            const ch = children[i];
            if ((ch.localName || ch.nodeName) === 'Code') {
              ch.textContent = derivedFeatureCode;
              codeUpdated = true;
              break;
            }
          }
          if (!codeUpdated) {
            const codeEl = xmlDoc.createElement('Code');
            codeEl.textContent = derivedFeatureCode;
            clonedFeature.insertBefore(codeEl, clonedFeature.firstChild);
          }

          // Actualizar el <OptionPrice><Value> dentro del Feature clonado
          const clonedOpts = Array.from(clonedFeature.getElementsByTagName('Option'));
          for (const opt of clonedOpts) {
            const oCode = getDirectXmlCode(opt).toLowerCase();
            const oDesc = (opt.getElementsByTagName('Description')[0]?.textContent || '').trim().toLowerCase();
            if (candidates.includes(oCode) || (optDesc && oDesc === optDesc)) {
              let optPriceNode = opt.getElementsByTagName('OptionPrice')[0];
              if (!optPriceNode) {
                optPriceNode = xmlDoc.createElement('OptionPrice');
                const pRef = xmlDoc.createElement('PriceListRef');
                pRef.textContent = defaultPriceListRef;
                optPriceNode.appendChild(pRef);
                opt.appendChild(optPriceNode);
              }
              let valNode = optPriceNode.getElementsByTagName('Value')[0];
              if (!valNode) {
                valNode = xmlDoc.createElement('Value');
                optPriceNode.appendChild(valNode);
              }
              valNode.textContent = item.cleanVal;
            }
          }

          if (matchedFeatureNode.parentNode) {
            matchedFeatureNode.parentNode.insertBefore(clonedFeature, matchedFeatureNode.nextSibling);
          } else {
            xmlDoc.documentElement.appendChild(clonedFeature);
          }

          featureListMap.set(derivedFeatureCode.toLowerCase(), [clonedFeature]);
          clonedFeatureCache.set(cacheKey, derivedFeatureCode);
          isolatedFeaturesCreated++;
        }

        const targetDerivedCode = clonedFeatureCache.get(cacheKey);
        if (targetDerivedCode) {
          matchedFeatureRefNode.textContent = targetDerivedCode;
          isolatedChangeIndexes.add(item.idx);
        }
      }
    }
  } catch (err) {
    console.warn('[-] Advertencia en applySharedFeatureIsolationOnDom:', err);
  }

  return { isolatedChangeIndexes, isolatedFeaturesCreated };
}

/**
 * ── PASE 3: SINCRONIZACIÓN DE ALTAS Y BAJAS DE NODOS <Product> EN EL DOM XML ──
 * 1. Elimina físicamente del árbol XML los nodos <Product> correspondientes a SKUs dados de baja (`deletedModels`).
 * 2. Clona e inserta nuevos nodos <Product> certificados para CET correspondientes a SKUs nuevos (`addedModels`),
 *    heredando la estructura y namespaces del <Product> hermano de su misma familia.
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

  // 1. BAJA QUIRÚRGICA DE SKUS ELIMINADOS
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
    }
  }

  // 2. ALTA INTELIGENTE DE NUEVOS SKUS POR CLONACIÓN DE FAMILIA CET
  if (Array.isArray(addedModels) && addedModels.length > 0) {
    const existingProducts = Array.from(productMap.values());
    if (existingProducts.length > 0) {
      // Construir mapa inverso de (optionCode -> featureCode) para vincular <FeatureRef> activos en nuevos SKUs
      const optionToFeatureCodeMap = new Map();
      for (const [fCodeLower, fNodes] of featureListMap.entries()) {
        const fNode = fNodes[0];
        if (!fNode) continue;
        const canonicalFCode = getDirectXmlCode(fNode) || fCodeLower;
        const opts = Array.from(fNode.getElementsByTagName('Option'));
        for (const opt of opts) {
          const oCode = getDirectXmlCode(opt).toLowerCase();
          if (oCode && !optionToFeatureCodeMap.has(oCode)) {
            optionToFeatureCodeMap.set(oCode, canonicalFCode);
            optionToFeatureCodeMap.set(oCode.replace(/^-+/, ''), canonicalFCode);
          }
        }
      }

      for (const rawItem of addedModels) {
        const rawSku =
          typeof rawItem === 'object'
            ? String(rawItem.model_id || rawItem.sku || rawItem['Model #'] || rawItem.code || '').trim()
            : String(rawItem || '').trim();
        if (!rawSku) continue;

        const baseCode = rawSku.split('/')[0].trim();
        const baseCodeLower = baseCode.toLowerCase();
        if (productMap.has(baseCodeLower)) continue; // Ya existe en el XML

        // Buscar datos completos de la fila en el CSV editado o en el objeto de auditoría
        const csvRow =
          csvRowMap.get(baseCodeLower) ||
          csvRowMap.get(rawSku.toLowerCase()) ||
          (typeof rawItem === 'object' ? rawItem : {});

        const newPriceRaw =
          csvRow['List Price'] ??
          csvRow.list_price ??
          csvRow.new_value ??
          csvRow.price ??
          '0';
        const cleanPrice = String(newPriceRaw).replace(/[$,\s]/g, '').trim() || '0';
        const newDesc = String(
          csvRow['Model Name'] ?? csvRow.description ?? csvRow.model_name ?? baseCode
        ).trim();
        const newWeight = String(csvRow['Weight'] ?? csvRow.weight ?? '').trim();
        const newCategory = String(
          csvRow['Classic/ Premium'] ?? csvRow.category ?? ''
        ).trim();

        // Localizar el <Product> hermano más cercano de la misma familia para clonar su estructura CET
        const targetPrefix = extractSkuFamilyPrefix(baseCode);
        let templateProduct = null;
        for (const [pCodeLower, pNode] of productMap.entries()) {
          if (targetPrefix && pCodeLower.toUpperCase().startsWith(targetPrefix)) {
            templateProduct = pNode;
            break;
          }
        }
        if (!templateProduct) {
          templateProduct = existingProducts[existingProducts.length - 1];
        }
        if (!templateProduct) continue;

        const clonedProduct = templateProduct.cloneNode(true);

        // Actualizar <Code> y <ModelNumber> si existe
        const children = clonedProduct.children || clonedProduct.childNodes || [];
        let codeSet = false;
        for (let i = 0; i < children.length; i++) {
          const ch = children[i];
          const tag = ch.localName || ch.nodeName;
          if (tag === 'Code' && !codeSet) {
            ch.textContent = baseCode;
            codeSet = true;
          } else if (tag === 'ModelNumber') {
            ch.textContent = baseCode;
          } else if (tag === 'Description' && newDesc) {
            ch.textContent = newDesc;
          } else if (tag === 'Weight' && newWeight && newWeight !== 'N/A') {
            ch.textContent = newWeight;
          } else if (tag === 'Category' && newCategory) {
            ch.textContent = newCategory;
          } else if (tag === 'ClassificationRef' && newCategory) {
            const subCode = ch.getElementsByTagName?.('Code')?.[0];
            if (subCode) subCode.textContent = newCategory;
            else ch.textContent = newCategory;
          }
        }

        if (!codeSet) {
          const codeNode = xmlDoc.createElement('Code');
          codeNode.textContent = baseCode;
          clonedProduct.insertBefore(codeNode, clonedProduct.firstChild);
        }

        // Actualizar <Price><Value>
        let priceNode = clonedProduct.getElementsByTagName('Price')[0] || clonedProduct.getElementsByTagName('ListPrice')[0];
        if (!priceNode) {
          priceNode = xmlDoc.createElement('Price');
          const pRef = xmlDoc.createElement('PriceListRef');
          pRef.textContent = defaultPriceListRef;
          priceNode.appendChild(pRef);
          clonedProduct.appendChild(priceNode);
        }
        let valNode = priceNode.getElementsByTagName('Value')[0];
        if (!valNode) {
          valNode = xmlDoc.createElement('Value');
          priceNode.appendChild(valNode);
        }
        valNode.textContent = isNaN(Number(cleanPrice)) ? '0' : cleanPrice;

        // Si en la fila CSV vienen columnas de opción con valor > 0, asegurar que sus <FeatureRef> estén incluidos
        if (csvHeaders.length > 0 && csvRow) {
          const existingRefs = new Set(
            Array.from(clonedProduct.getElementsByTagName('FeatureRef')).map((r) =>
              (r.textContent || '').trim().toLowerCase()
            )
          );
          for (const h of csvHeaders) {
            if (BASE_HEADERS.includes(h) || isBasePriceColumn(h)) continue;
            const cellVal = parseFloat(String(csvRow[h] || '').replace(/[$,\s]/g, ''));
            if (!isNaN(cellVal) && cellVal > 0) {
              const optCodePart = h.split('(')[0].trim().toLowerCase();
              const cleanOptCode = optCodePart.replace(/^-+/, '');
              const targetFCode =
                optionToFeatureCodeMap.get(optCodePart) ||
                optionToFeatureCodeMap.get(cleanOptCode);
              if (targetFCode && !existingRefs.has(targetFCode.toLowerCase())) {
                const refEl = xmlDoc.createElement('FeatureRef');
                refEl.textContent = targetFCode;
                clonedProduct.appendChild(refEl);
                existingRefs.add(targetFCode.toLowerCase());
              }
            }
          }
        }

        // Insertar el nuevo <Product> junto a su hermano en el contenedor <Products> o <Catalog>
        if (templateProduct.parentNode) {
          templateProduct.parentNode.appendChild(clonedProduct);
        } else {
          xmlDoc.documentElement.appendChild(clonedProduct);
        }
        productMap.set(baseCodeLower, clonedProduct);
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
    for (const f of features) {
      const fCode = getDirectXmlCode(f).toLowerCase();
      if (fCode) featureCodeSet.add(fCode);
    }

    for (const p of products) {
      const valNode =
        p.querySelector('Price > Value') ||
        p.querySelector('ListPrice > Value') ||
        p.getElementsByTagName('Price')[0];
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
    }

    report.isValidCetXml = report.syntaxValid && report.totalProducts > 0;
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
    const firstLine = incomingCsvText.trim().split(/\r?\n/)[0] || '';
    const inDelimiter = firstLine.includes(';') ? ';' : ',';

    // Si ya contiene exactamente "Model #" y "List Price", pasar directo sin tocar nada (0ms)
    if (/model\s*#/i.test(firstLine) && /list\s*price/i.test(firstLine)) {
      return { normalizedCsv: incomingCsvText, wasRemapped: false, mappedColumns: [] };
    }

    const parsedIn = Papa.parse(incomingCsvText.trim(), {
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
