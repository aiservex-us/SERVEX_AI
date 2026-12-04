// app/lib/xmlMatrix.worker.js
/**
 * Dedicated Web Worker para parseo rápido de catálogos CET/OFDA XML grandes (>= 500 KB)
 * fuera del hilo principal de Chrome, evitando cualquier congelamiento de UI.
 * Usa un parser ligero en JS puro (sin DOMParser, ya que DOMParser no existe en Workers).
 */

const BASE_HEADERS = ['Model #', 'List Price', 'Weight', 'Classic/ Premium', 'Model Name'];

function decodeXmlEntities(str) {
  if (!str || str.indexOf('&') === -1) return str || '';
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function stripTags(str) {
  return decodeXmlEntities(String(str || '').replace(/<[^>]+>/g, '').trim());
}

function firstTagText(block, tagName) {
  const re = new RegExp(`<(?:[\\w-]+:)?${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[\\w-]+:)?${tagName}>`, 'i');
  const m = block.match(re);
  return m ? stripTags(m[1]) : '';
}

function allTagTexts(block, tagName) {
  const re = new RegExp(`<(?:[\\w-]+:)?${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[\\w-]+:)?${tagName}>`, 'gi');
  const out = [];
  let m;
  while ((m = re.exec(block)) !== null) {
    const t = stripTags(m[1]);
    if (t) out.push(t);
  }
  return out;
}

/**
 * Escáner ligero de etiquetas balanceadas (soporta <Feature> y <Option> anidados inline sin truncamiento).
 */
function extractBalancedBlocks(xmlText, tagName, includeNested = false) {
  const blocks = [];
  if (!xmlText) return blocks;
  const tokenRe = new RegExp(`<(\\/)?(?:[\\w-]+:)?${tagName}(?=[\\s/>])([^>]*)>`, 'gi');
  const stack = [];
  let m;
  while ((m = tokenRe.exec(xmlText)) !== null) {
    const isClosing = Boolean(m[1]);
    const attrs = m[2] || '';
    const isSelfClosing = !isClosing && /\/\s*$/.test(attrs);
    if (isSelfClosing) continue;

    if (!isClosing) {
      stack.push(m.index);
    } else if (stack.length > 0) {
      const startIdx = stack.pop();
      if (includeNested || stack.length === 0) {
        blocks.push(xmlText.slice(startIdx, tokenRe.lastIndex));
      }
    }
  }
  return blocks;
}

/**
 * Elimina bloques anidados de etiquetas hijas (ej. <Feature>, <Option>, <MaterialApplication>)
 * para leer <Code> o <Description> directos sin contaminarse con sub-nodos.
 */
function stripNestedBlocks(block, tagNames) {
  if (!block) return '';
  // Extraer contenido interno del nodo raíz del bloque
  const openEnd = block.indexOf('>');
  const closeStart = block.lastIndexOf('</');
  if (openEnd === -1 || closeStart <= openEnd) return block;
  let inner = block.slice(openEnd + 1, closeStart);
  for (const tag of tagNames) {
    const nested = extractBalancedBlocks(inner, tag, false);
    for (const nb of nested) {
      inner = inner.replace(nb, '');
    }
  }
  return inner;
}

function parseCetXmlInWorker(xmlText) {
  // includeNested=true captura tanto <Feature> globales como <Feature> inline anidados a N niveles
  const featureBlocks = extractBalancedBlocks(xmlText, 'Feature', true);
  const featureMap = new Map();

  for (const fb of featureBlocks) {
    const directFeatureContent = stripNestedBlocks(fb, ['Feature', 'Option', 'MaterialApplication']);
    const fCode = firstTagText(directFeatureContent, 'Code');
    if (!fCode) continue;

    // Capturar todos los <FeatureRef> alcanzables desde este Feature y sus <Option> directas
    const withoutSubFeatures = stripNestedBlocks(fb, ['Feature']);
    const subRefs = allTagTexts(withoutSubFeatures, 'FeatureRef');
    const inlineSubFeatureBlocks = extractBalancedBlocks(
      fb.slice(fb.indexOf('>') + 1, fb.lastIndexOf('</')),
      'Feature',
      false
    );
    for (const inf of inlineSubFeatureBlocks) {
      const infCode = firstTagText(stripNestedBlocks(inf, ['Feature', 'Option', 'MaterialApplication']), 'Code');
      if (infCode) subRefs.push(infCode);
    }

    const optBlocks = extractBalancedBlocks(withoutSubFeatures, 'Option', false);
    const options = [];
    for (const ob of optBlocks) {
      const directOptContent = stripNestedBlocks(ob, ['Feature', 'Option', 'MaterialApplication', 'Features']);
      const oCode = firstTagText(directOptContent, 'Code');
      if (!oCode) continue;
      const oDesc = firstTagText(directOptContent, 'Description') || '';
      const opBlock = directOptContent.match(/<(?:[\w-]+:)?OptionPrice(?:\s[^>]*)?>[\s\S]*?<\/(?:[\w-]+:)?OptionPrice>/i);
      let priceNum = 0;
      if (opBlock) {
        const valTxt = firstTagText(opBlock[0], 'Value');
        const parsed = parseFloat(String(valTxt || '0').replace(/[^0-9.-]/g, ''));
        if (!Number.isNaN(parsed)) priceNum = parsed;
      }
      options.push({ code: oCode, desc: oDesc, price: priceNum });
    }
    const low = fCode.toLowerCase();
    if (!featureMap.has(low)) featureMap.set(low, []);
    featureMap.get(low).push({ code: fCode, subRefs, options });
  }

  const productBlocks = extractBalancedBlocks(xmlText, 'Product', false);
  if (productBlocks.length === 0) {
    return { baseHeaders: BASE_HEADERS, commercialColumns: [], allHeaders: BASE_HEADERS, rows: [], csvString: '' };
  }

  const featureResolveCache = new Map();
  const resolveReachable = (directRefs) => {
    const key = directRefs.join('|');
    if (featureResolveCache.has(key)) return featureResolveCache.get(key);
    const visited = new Set();
    const resolved = [];
    const walk = (fc) => {
      const low = String(fc || '').toLowerCase();
      if (!low || visited.has(low)) return;
      visited.add(low);
      const metas = featureMap.get(low) || [];
      for (const meta of metas) {
        resolved.push(meta);
        for (const sr of meta.subRefs) walk(sr);
      }
    };
    for (const r of directRefs) walk(r);
    featureResolveCache.set(key, resolved);
    return resolved;
  };

  const commercialColsByCode = new Map();
  const parsedProducts = [];

  for (const pb of productBlocks) {
    const directProdContent = stripNestedBlocks(pb, ['Feature', 'Option', 'MaterialApplication']);
    const sku = firstTagText(directProdContent, 'ModelNumber') || firstTagText(directProdContent, 'Code');
    if (!sku) continue;
    const desc = firstTagText(directProdContent, 'Description') || sku;
    const weight = firstTagText(directProdContent, 'Weight') || firstTagText(directProdContent, 'ShippingWeight') || 'N/A';
    const classBlock = directProdContent.match(/<(?:[\w-]+:)?ClassificationRef(?:\s[^>]*)?>[\s\S]*?<\/(?:[\w-]+:)?ClassificationRef>/i);
    const category = classBlock
      ? (firstTagText(classBlock[0], 'Code') || stripTags(classBlock[0]))
      : (firstTagText(directProdContent, 'Category') || 'Standard');

    const priceBlocks = extractBalancedBlocks(directProdContent, 'Price', false);
    let listPrice = 0;
    if (priceBlocks.length > 0) {
      const pVal = firstTagText(priceBlocks[0], 'Value');
      const num = parseFloat(String(pVal || '0').replace(/[^0-9.-]/g, ''));
      if (!Number.isNaN(num)) listPrice = num;
    }

    const directRefs = allTagTexts(pb, 'FeatureRef');
    const inlineProdFeatures = extractBalancedBlocks(
      pb.slice(pb.indexOf('>') + 1, pb.lastIndexOf('</')),
      'Feature',
      false
    );
    for (const inf of inlineProdFeatures) {
      const infCode = firstTagText(stripNestedBlocks(inf, ['Feature', 'Option', 'MaterialApplication']), 'Code');
      if (infCode) directRefs.push(infCode);
    }

    const reachable = resolveReachable(directRefs);
    const prodOpts = {};
    for (const fm of reachable) {
      for (const opt of fm.options) {
        if (opt.price > 0) {
          const label = opt.desc
            ? (opt.desc.toLowerCase().includes(opt.code.toLowerCase()) ? opt.desc : `${opt.code} (${opt.desc})`)
            : opt.code;
          const existing = commercialColsByCode.get(opt.code);
          if (!existing) {
            commercialColsByCode.set(opt.code, { optCode: opt.code, label, maxPrice: opt.price, featureCode: fm.code });
          } else {
            if (opt.price > existing.maxPrice) existing.maxPrice = opt.price;
            if (!existing.label || existing.label === opt.code) existing.label = label;
          }
          if (prodOpts[opt.code] === undefined || opt.price > prodOpts[opt.code]) {
            prodOpts[opt.code] = opt.price;
          }
        }
      }
    }

    parsedProducts.push({ sku, listPrice, weight, category, desc, prodOpts });
  }

  const commercialColumns = Array.from(commercialColsByCode.values());
  const allHeaders = [...BASE_HEADERS, ...commercialColumns.map((c) => c.label)];
  const rows = parsedProducts.map((p) => {
    const row = {
      'Model #': p.sku,
      'List Price': p.listPrice > 0 ? p.listPrice : '',
      Weight: p.weight,
      'Classic/ Premium': p.category,
      'Model Name': p.desc,
    };
    for (const c of commercialColumns) {
      row[c.label] = p.prodOpts[c.optCode] || '';
    }
    return row;
  });

  return {
    baseHeaders: BASE_HEADERS,
    commercialColumns,
    allHeaders,
    rows,
    csvString: '',
  };
}

self.onmessage = (event) => {
  const { id, xmlText } = event.data || {};
  try {
    const result = parseCetXmlInWorker(String(xmlText || ''));
    self.postMessage({ id, ok: true, result });
  } catch (err) {
    self.postMessage({ id, ok: false, error: err?.message || 'Worker parse error' });
  }
};
