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

function allBlocks(xmlText, tagName) {
  const re = new RegExp(`<(?:[\\w-]+:)?${tagName}(?:\\s[^>]*)?>[\\s\\S]*?<\\/(?:[\\w-]+:)?${tagName}>`, 'gi');
  return xmlText.match(re) || [];
}

function parseCetXmlInWorker(xmlText) {
  const featureBlocks = allBlocks(xmlText, 'Feature');
  const featureMap = new Map();

  for (const fb of featureBlocks) {
    const fCode = firstTagText(fb, 'Code');
    if (!fCode) continue;
    const subRefs = allTagTexts(fb, 'FeatureRef');
    const optBlocks = allBlocks(fb, 'Option');
    const options = [];
    for (const ob of optBlocks) {
      const oCode = firstTagText(ob, 'Code');
      if (!oCode) continue;
      const oDesc = firstTagText(ob, 'Description') || oCode;
      const opBlock = ob.match(/<(?:[\w-]+:)?OptionPrice(?:\s[^>]*)?>[\s\S]*?<\/(?:[\w-]+:)?OptionPrice>/i);
      let priceNum = 0;
      if (opBlock) {
        const valTxt = firstTagText(opBlock[0], 'Value');
        const parsed = parseFloat(String(valTxt || '0').replace(/[^0-9.-]/g, ''));
        if (!Number.isNaN(parsed)) priceNum = parsed;
      }
      options.push({ code: oCode, desc: oDesc, price: priceNum });
    }
    featureMap.set(fCode.toLowerCase(), { code: fCode, subRefs, options });
  }

  const productBlocks = allBlocks(xmlText, 'Product');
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
      const meta = featureMap.get(low);
      if (meta) {
        resolved.push(meta);
        for (const sr of meta.subRefs) walk(sr);
      }
    };
    for (const r of directRefs) walk(r);
    featureResolveCache.set(key, resolved);
    return resolved;
  };

  const commercialColsMap = new Map();
  const parsedProducts = [];

  for (const pb of productBlocks) {
    const sku = firstTagText(pb, 'Code');
    if (!sku) continue;
    const desc = firstTagText(pb, 'Description') || sku;
    const weight = firstTagText(pb, 'Weight') || firstTagText(pb, 'ShippingWeight') || '';
    const classBlock = pb.match(/<(?:[\w-]+:)?ClassificationRef(?:\s[^>]*)?>[\s\S]*?<\/(?:[\w-]+:)?ClassificationRef>/i);
    const category = classBlock ? firstTagText(classBlock[0], 'Code') : (firstTagText(pb, 'Category') || '');

    const priceBlocks = allBlocks(pb, 'Price');
    let listPrice = 0;
    if (priceBlocks.length > 0) {
      const pVal = firstTagText(priceBlocks[0], 'Value');
      const num = parseFloat(String(pVal || '0').replace(/[^0-9.-]/g, ''));
      if (!Number.isNaN(num)) listPrice = num;
    }

    const directRefs = allTagTexts(pb, 'FeatureRef');
    const reachable = resolveReachable(directRefs);
    const prodOpts = {};
    for (const fm of reachable) {
      for (const opt of fm.options) {
        if (opt.price > 0) {
          const label = opt.desc && opt.desc.toLowerCase() !== opt.code.toLowerCase()
            ? `${opt.code} (${opt.desc})`
            : opt.code;
          if (!commercialColsMap.has(label)) {
            commercialColsMap.set(label, { optCode: opt.code, label, maxPrice: opt.price, featureCode: fm.code });
          } else if (opt.price > commercialColsMap.get(label).maxPrice) {
            commercialColsMap.get(label).maxPrice = opt.price;
          }
          prodOpts[label] = opt.price;
        }
      }
    }

    parsedProducts.push({ sku, listPrice, weight, category, desc, prodOpts });
  }

  const commercialColumns = Array.from(commercialColsMap.values());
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
      row[c.label] = p.prodOpts[c.label] || '';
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
