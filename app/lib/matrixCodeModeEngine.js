// app/lib/matrixCodeModeEngine.js
import { BASE_HEADERS, isBasePriceColumn } from './xmlMatrixParser';

const TYPOLOGY_RULES = [
  {
    key: 'Sillas',
    label: 'Sillas',
    matchRegex: /(chair|chairs|seating|seat|seats|task chair|guest chair|stacker|stacking|side chair|armchair|silla|sillas|asiento|asientos|sillón|sillon|sillones)/i,
    clauseRegex: /\b(sillas?|chairs?|seating|asientos?|sill[oó]n(?:es)?)\b/i
  },
  {
    key: 'Mesas',
    label: 'Mesas',
    matchRegex: /(table|tables|mesa|mesas|conference table|meeting table|coffee table|side table|dining table|occasional table)/i,
    clauseRegex: /\b(mesas?|tables?)\b/i
  },
  {
    key: 'Escritorios',
    label: 'Escritorios',
    matchRegex: /(desk|desks|workstation|workstations|credenza|credenzas|escritorio|escritorios|puesto de trabajo)/i,
    clauseRegex: /\b(escritorios?|desks?|workstations?|credenzas?)\b/i
  },
  {
    key: 'Almacenamiento',
    label: 'Almacenamiento',
    matchRegex: /(storage|cabinet|cabinets|pedestal|pedestals|bookcase|bookcases|file|filing|lateral|locker|lockers|wardrobe|almacenamiento|archivero|archiveros|gabinete|gabinetes|armario|armarios|cajonera|cajoneras)/i,
    clauseRegex: /\b(almacenamiento|archiveros?|gabinetes?|armarios?|cajoneras?|storage|cabinets?|pedestals?|bookcases?|lockers?)\b/i
  },
  {
    key: 'Lounge / Sofás',
    label: 'Lounge / Sofás',
    matchRegex: /(lounge|lounges|sofa|sofas|sofá|sofás|settee|settees|ottoman|ottomans|couch|couchs|puff|puffs|modular seating)/i,
    clauseRegex: /\b(lounge|sof[aá]s?|settees?|ottomans?|puffs?|couch)\b/i
  },
  {
    key: 'Taburetes',
    label: 'Taburetes',
    matchRegex: /(stool|stools|taburete|taburetes|barstool|barstools|counter stool)/i,
    clauseRegex: /\b(taburetes?|stools?|barstools?)\b/i
  },
  {
    key: 'Bancas',
    label: 'Bancas',
    matchRegex: /(bench|benches|benching|banca|bancas|banqueta|banquetas)/i,
    clauseRegex: /\b(bancas?|banquetas?|benches|bench)\b/i
  },
  {
    key: 'Accesorios & Paneles',
    label: 'Accesorios & Paneles',
    matchRegex: /(panel|panels|screen|screens|divider|dividers|pantalla|pantallas|divisor|divisores|accessory|accessories|accesorio|accesorios)/i,
    clauseRegex: /\b(paneles|panel|pantallas?|screens?|divisores|accesorios?|accessories)\b/i
  }
];

function inferRowTypology(modelName = '', sku = '') {
  const text = `${modelName} ${sku}`.toLowerCase();
  if (/(stool|stools|taburete|taburetes|barstool|barstools)/i.test(text)) return 'Taburetes';
  if (/(banca|bancas|banqueta|banquetas)/i.test(text) || (/\bbench\b/i.test(text) && !/\bdesk\b/i.test(text))) {
    return 'Bancas';
  }
  for (const r of TYPOLOGY_RULES) {
    if (r.matchRegex.test(text)) return r.key;
  }
  return 'Otros';
}

export function normalizeModelPhrase(text = '') {
  if (!text) return '';
  return String(text)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractModelNameFamily(modelName = '', fallbackSkuFamily = '') {
  const raw = String(modelName || '').trim();
  if (raw) {
    const patterns = [/,\s*/, /\s+[-–—]\s+/, /:\s+/, /\s*\|\s*/];
    let best = null;
    for (const pat of patterns) {
      const m = pat.exec(raw);
      if (m) {
        const left = raw.slice(0, m.index).trim();
        const right = raw.slice(m.index + m[0].length).trim();
        const leftWords = left.split(/\s+/).filter(Boolean);
        if (left && right && leftWords.length >= 1 && leftWords.length <= 4 && !/^[\d\W]+$/.test(left)) {
          if (!best || m.index < best.index) {
            best = { index: m.index, left };
          }
        }
      }
    }
    if (best) return best.left;
  }
  return fallbackSkuFamily || '';
}

function extractRowFamily(sku = '') {
  const cleanSku = String(sku || '').trim().toUpperCase();
  if (!cleanSku) return 'GENERAL';
  if (cleanSku.includes('-')) {
    const parts = cleanSku.split('-');
    if (parts[0].length <= 3 && parts.length > 1 && parts[1].length <= 3 && !/^\d+$/.test(parts[1])) {
      return `${parts[0]}-${parts[1]}`;
    }
    return parts[0];
  }
  const match = cleanSku.match(/^([A-Z0-9]{2,8})/);
  return match ? match[1] : 'GENERAL';
}

function parseNumericPrice(val) {
  if (val === undefined || val === null || val === '') return 0;
  const num = parseFloat(String(val).replace(/[^0-9.-]/g, ''));
  return Number.isNaN(num) ? 0 : num;
}

function detectExplicitZeroIntent(clauseText = '') {
  if (!clauseText || typeof clauseText !== 'string') return false;
  return /\b(incluy\w*\s+(?:los?\s+|las?\s+)?(?:de\s+|en\s+)?\$?\s*0|tambi[eé]n\s+(?:a\s+)?(?:los?\s+|las?\s+)?(?:de\s+|en\s+)?\$?\s*0|(?:productos?|modelos?|skus?|casillas?|celdas?|precios?|opciones?)\s+(?:que\s+est[aá]n\s+)?(?:en|de|con)\s+\$?\s*0(?:\.00)?|(?:los|las)\s+que\s+(?:est[aá]n|tienen|tengan)\s+(?:en\s+|precio\s+)?\$?\s*0(?:\.00)?|(?:productos?|modelos?|skus?)\s+sin\s+precio|en\s+cero|de\s+cero|valor\s+cero|includ\w*\s+zero\w*|even\s+zero\w*|zero[\s-]priced?)\b/i.test(
    clauseText
  );
}

/**
 * Resuelve las columnas de opción comercial mencionadas en un fragmento de texto.
 * Prioriza coincidencia exacta del nombre completo de la columna (ej. "-GR (Per grommet hole...)").
 * Si ya hubo coincidencia exacta del nombre completo, NO mezcla otras columnas con código parecido (ej. "GR (Garment Rod)").
 */
function resolveMentionedOptionColumns(clauseText, headers = []) {
  if (!clauseText || !Array.isArray(headers)) return [];
  const optionHeaders = headers.filter((h) => !BASE_HEADERS.includes(h) && !h.startsWith('_'));
  if (optionHeaders.length === 0) return [];

  const textLower = clauseText.toLowerCase();
  const exactFullMatches = [];
  const codeMatches = [];

  for (const col of optionHeaders) {
    const colLower = col.toLowerCase();
    const codePart = col.split('(')[0].trim();
    const codeLower = codePart.toLowerCase();
    const hasLeadingDash = codeLower.startsWith('-');
    const bareCode = codeLower.replace(/^-+/, '');

    // 1. Coincidencia exacta con el nombre completo de la columna (ej. "-GR (Per grommet hole...)")
    if (colLower.length >= 3 && textLower.includes(colLower)) {
      exactFullMatches.push(col);
      continue;
    }

    // 2. Coincidencia por código respetando si lleva guion (ej. "-GR" no debe matchear "GR" si existe "-GR")
    if (bareCode.length >= 1) {
      const escapedCode = codeLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const escapedBare = bareCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const strictCodeRegex = hasLeadingDash
        ? new RegExp(`(?:^|[\\s"'(/])(?:${escapedCode}|/${escapedCode}|/${escapedBare})(?=$|[\\s"').,;!?])`, 'i')
        : new RegExp(`(?:^|[\\s"'(/])(?:${escapedCode}|/${escapedCode})(?=$|[\\s"').,;!?])`, 'i');
      const explicitOptionRegex = hasLeadingDash
        ? new RegExp(`\\b(?:opci[oó]n|option|recargo|surcharge|columna|column)\\s+['"]?/?${escapedCode}['"]?(?=$|[\\s"').,;!?])`, 'i')
        : new RegExp(`\\b(?:opci[oó]n|option|recargo|surcharge|columna|column)\\s+['"]?/?${escapedBare}['"]?(?=$|[\\s"').,;!?])`, 'i');

      if (strictCodeRegex.test(clauseText) || explicitOptionRegex.test(clauseText)) {
        codeMatches.push(col);
      }
    }
  }

  if (exactFullMatches.length > 0) {
    return Array.from(new Set(exactFullMatches));
  }
  return Array.from(new Set(codeMatches));
}

/**
 * Extrae una operación aritmética de precio (`mode`: 'percent' | 'add' | 'set', `value`: Number) de una cláusula.
 */
function parsePriceMutationFromClause(clauseText) {
  if (!clauseText || typeof clauseText !== 'string') return null;

  const isDecrease =
    /\b(baja(?:r|le|les)?|reduce|reducir|descuenta|descontar|resta(?:r|le|les)?|decrease|lower|subtract|discount|menos)\b/i.test(
      clauseText
    ) && !/\b(menos\s+de|menos\s+que|al\s+menos)\b/i.test(clauseText);

  const isIncrease =
    /\b(sube(?:le|les)?|subir|incrementa(?:r|le|les)?|aumenta(?:r|le|les)?|agrega(?:r|le|les)?|suma(?:r|le|les)?|increase|raise|add|upcharge)\b/i.test(
      clauseText
    );

  const isSet =
    /\b(fija(?:r|le|les)?|establece(?:r)?|pon(?:le|les|er)?|deja(?:r|le|les)?\s+en|set\s+(?:price\s+)?to|change\s+to|a\s+un\s+precio\s+de)\b/i.test(
      clauseText
    );

  // 1. Buscar porcentaje explícito: "+6%", "-5%", "un 6%", "solo 3%"
  const pctMatch = clauseText.match(/([+-]?\s*\d+(?:[.,]\d+)?)\s*%/);
  if (pctMatch) {
    let val = parseFloat(pctMatch[1].replace(/\s+/g, '').replace(',', '.'));
    if (Number.isNaN(val)) return null;
    if (isDecrease && val > 0) val = -val;
    return { mode: 'percent', value: val };
  }

  // 2. Buscar monto en dólares o numérico asociado a un verbo de acción
  // Primero eliminar posibles números que pertenezcan a condiciones de filtro ("más de $1,200", "menos de $500", "arriba de 1000")
  const textWithoutThresholds = clauseText
    .replace(
      /(?:m[aá]s\s+de|menos\s+de|mayor(?:es)?\s+(?:a|de|que)|menor(?:es)?\s+(?:a|de|que)|arriba\s+de|abajo\s+de|superen(?:\s+los)?|cuesten\s+m[aá]s\s+de|cuesten\s+menos\s+de|above|below|over|under|more\s+than|less\s+than|greater\s+than)\s*\$?\s*\d[\d,.]*/gi,
      ' [THRESHOLD] '
    )
    .replace(/entre\s*\$?\s*\d[\d,.]*\s*(?:y|and|-)\s*\$?\s*\d[\d,.]*/gi, ' [RANGE] ');

  // Buscar "$5", "+$5", "-$10", "5 usd", "en 5"
  const explicitSignDollar = textWithoutThresholds.match(/([+-])\s*\$\s*(\d+(?:[.,]\d+)?)/);
  if (explicitSignDollar) {
    const sign = explicitSignDollar[1] === '-' ? -1 : 1;
    const num = parseFloat(explicitSignDollar[2].replace(/,/g, ''));
    if (!Number.isNaN(num)) {
      return { mode: 'add', value: sign * num };
    }
  }

  const dollarMatch = textWithoutThresholds.match(/\$\s*(\d+(?:[.,]\d+)?)|(\d+(?:[.,]\d+)?)\s*(?:usd|d[oó]lares|dollars)/i);
  if (dollarMatch) {
    const rawNum = (dollarMatch[1] || dollarMatch[2] || '').replace(/,/g, '');
    const num = parseFloat(rawNum);
    if (!Number.isNaN(num)) {
      if (isSet && !isIncrease && !isDecrease) {
        return { mode: 'set', value: num };
      }
      if (isDecrease) {
        return { mode: 'add', value: -Math.abs(num) };
      }
      if (isIncrease) {
        return { mode: 'add', value: Math.abs(num) };
      }
    }
  }

  // Fallback si dice "súbeles 5 en esa opción" sin signo $
  if (isIncrease || isDecrease || isSet) {
    const verbNumMatch = textWithoutThresholds.match(
      /(?:sube(?:le|les)?|subir|incrementa(?:r|le|les)?|aumenta(?:r|le|les)?|baja(?:r|le|les)?|resta(?:r|le|les)?|pon(?:le|les)?|fija(?:r|le|les)?|set\s+to|increase\s+by|decrease\s+by)[^0-9$%]{0,25}?([+-]?\d+(?:[.,]\d+)?)/i
    );
    if (verbNumMatch) {
      const num = parseFloat(verbNumMatch[1].replace(/,/g, ''));
      if (!Number.isNaN(num)) {
        if (isSet && !isIncrease && !isDecrease) return { mode: 'set', value: num };
        if (isDecrease && num > 0) return { mode: 'add', value: -num };
        return { mode: 'add', value: num };
      }
    }
  }

  return null;
}

/**
 * Extrae las condiciones de filtrado (familia, tipología, categoría Classic/Premium, opción requerida, rango de precio)
 * desde una cláusula en lenguaje natural.
 */
function parseFilterCriteriaFromClause(clauseText, headers = [], knownFamilies = []) {
  const criteria = {
    families: [],
    typologies: [],
    categoryTier: null, // 'Classic' | 'Premium'
    requiredOptionCols: [],
    minPrice: null,
    maxPrice: null,
    explicitSkus: []
  };

  if (!clauseText || typeof clauseText !== 'string') return criteria;

  // 1. Detectar Familia ("familia ALS", "family CHR", "línea WBO")
  const famRegex = /\b(?:familia|family|l[ií]nea|line|serie|series|prefijo|prefix)\s+([A-Za-z0-9_-]{2,12})\b/gi;
  let fMatch;
  while ((fMatch = famRegex.exec(clauseText)) !== null) {
    const candidate = fMatch[1].toUpperCase();
    if (!['DE', 'DEL', 'LA', 'LAS', 'LOS', 'EL', 'QUE', 'CON', 'THE', 'WITH'].includes(candidate)) {
      criteria.families.push(candidate);
    }
  }

  // También verificar si se menciona explícitamente alguna familia/colección conocida del catálogo (SKU o Model Name)
  if (criteria.families.length === 0 && Array.isArray(knownFamilies) && knownFamilies.length > 0) {
    const normClause = ` ${normalizeModelPhrase(clauseText)} `;
    const sortedKnown = [...knownFamilies]
      .map((kf) => String(kf || '').replace(/^Family\s+/i, '').trim())
      .filter((k) => k.length >= 2 && k.toUpperCase() !== 'GENERAL' && k.toUpperCase() !== 'OTROS')
      .sort((a, b) => b.length - a.length);

    for (const cleanKf of sortedKnown) {
      const kfNorm = normalizeModelPhrase(cleanKf);
      if (kfNorm.length >= 2 && normClause.includes(` ${kfNorm} `)) {
        criteria.families.push(cleanKf);
      }
    }
  }

  // 2. Detectar Tipología (Sillas, Mesas, Escritorios, etc.)
  for (const rule of TYPOLOGY_RULES) {
    if (rule.clauseRegex.test(clauseText)) {
      criteria.typologies.push(rule.key);
    }
  }

  // 3. Detectar Categoría / Tier (Classic / Premium)
  if (/\bclassic\b/i.test(clauseText) && !/\bclassic\s*\/\s*premium\b/i.test(clauseText)) {
    criteria.categoryTier = 'Classic';
  } else if (/\bpremium\b/i.test(clauseText) && !/\bclassic\s*\/\s*premium\b/i.test(clauseText)) {
    criteria.categoryTier = 'Premium';
  }

  // 4. Detectar Opciones Comerciales mencionadas (ej. "-FG", "-SG")
  const mentionedOptions = resolveMentionedOptionColumns(clauseText, headers);
  if (mentionedOptions.length > 0) {
    criteria.requiredOptionCols = mentionedOptions;
  }

  // 5. Detectar Umbrales de Precio ("más de $1,200", "menos de $500", "entre $300 y $800")
  const betweenMatch = clauseText.match(
    /\b(?:entre|between)\s*\$?\s*(\d[\d,]*(?:\.\d+)?)\s*(?:y|and|-|a|to)\s*\$?\s*(\d[\d,]*(?:\.\d+)?)/i
  );
  if (betweenMatch) {
    const v1 = parseFloat(betweenMatch[1].replace(/,/g, ''));
    const v2 = parseFloat(betweenMatch[2].replace(/,/g, ''));
    if (!Number.isNaN(v1) && !Number.isNaN(v2)) {
      criteria.minPrice = Math.min(v1, v2);
      criteria.maxPrice = Math.max(v1, v2);
    }
  } else {
    const gtMatch = clauseText.match(
      /(?:m[aá]s\s+de|mayor(?:es)?\s+(?:a|de|que)|arriba\s+de|superen(?:\s+los)?|cuesten\s+m[aá]s\s+de|above|over|more\s+than|greater\s+than|>)\s*\$?\s*(\d[\d,]*(?:\.\d+)?)/i
    );
    if (gtMatch) {
      const v = parseFloat(gtMatch[1].replace(/,/g, ''));
      if (!Number.isNaN(v)) criteria.minPrice = v + 0.0001;
    }

    const ltMatch = clauseText.match(
      /(?:menos\s+de|menor(?:es)?\s+(?:a|de|que)|abajo\s+de|debajo\s+de|cuesten\s+menos\s+de|no\s+superen(?:\s+los)?|below|under|less\s+than|<)\s*\$?\s*(\d[\d,]*(?:\.\d+)?)/i
    );
    if (ltMatch) {
      const v = parseFloat(ltMatch[1].replace(/,/g, ''));
      if (!Number.isNaN(v)) criteria.maxPrice = v - 0.0001;
    }
  }

  return criteria;
}

/**
 * Evalúa si una fila de la matriz cumple un objeto `criteria`.
 */
function rowMatchesCriteria(row, criteria, deletedSkusSet) {
  const sku = String(row['Model #'] || '').trim();
  if (!sku || (deletedSkusSet && deletedSkusSet.has(sku))) return false;

  const modelName = String(row['Model Name'] || '').trim();
  const cat = String(row['Classic/ Premium'] || '').trim();
  const listPrice = parseNumericPrice(row['List Price']);
  const rowFamily = extractRowFamily(sku);
  const rowTypology = inferRowTypology(modelName, sku);

  if (criteria.families && criteria.families.length > 0) {
    const skuUpper = sku.toUpperCase();
    const rowModelFamily = normalizeModelPhrase(extractModelNameFamily(modelName, rowFamily));
    const normModelName = ` ${normalizeModelPhrase(modelName)} `;
    const matchesFam = criteria.families.some((fam) => {
      const famUpper = String(fam || '').toUpperCase();
      const famNorm = normalizeModelPhrase(fam);
      return (
        rowFamily.toUpperCase() === famUpper ||
        skuUpper.startsWith(`${famUpper}-`) ||
        skuUpper.startsWith(famUpper) ||
        (famNorm && rowModelFamily === famNorm) ||
        (famNorm.length >= 3 && normModelName.includes(` ${famNorm} `))
      );
    });
    if (!matchesFam) return false;
  }

  if (criteria.typologies && criteria.typologies.length > 0) {
    if (!criteria.typologies.includes(rowTypology)) return false;
  }

  if (criteria.categoryTier) {
    if (!cat.toLowerCase().includes(criteria.categoryTier.toLowerCase())) return false;
  }

  if (criteria.requiredOptionCols && criteria.requiredOptionCols.length > 0) {
    const hasActiveOption = criteria.requiredOptionCols.some((col) => parseNumericPrice(row[col]) > 0);
    if (!hasActiveOption) return false;
  }

  if (criteria.minPrice !== null && criteria.minPrice !== undefined) {
    if (listPrice < criteria.minPrice) return false;
  }

  if (criteria.maxPrice !== null && criteria.maxPrice !== undefined) {
    if (listPrice > criteria.maxPrice) return false;
  }

  return true;
}

/**
 * Determina qué columna(s) debe modificar una cláusula:
 * - Si dice explícitamente "List Price" o "precio base", o no menciona ninguna opción comercial, modifica 'List Price'.
 * - Si dice "en esa opción" o menciona una opción comercial (ej. `-FG`) como objetivo del cambio, modifica esa columna de opción.
 */
function resolveTargetColumnsForMutation(clauseText, criteria, previousOptionCols = [], headers = []) {
  const basePriceCols = (headers || []).filter((h) => isBasePriceColumn(h));
  const optionCols = (headers || []).filter((h) => !BASE_HEADERS.includes(h) && !isBasePriceColumn(h) && !h.startsWith('_'));

  const mentionsBaseAndOptionsBoth =
    /\b(list\s*prices?|price\s*lists?|precios?\s*base|precio\s*de\s*lista)\b/i.test(clauseText) &&
    /\b(options?\s*prices?|opciones(?:\s+de\s+precio)?|recargos?)\b/i.test(clauseText);

  const mentionsAllOptions =
    /\b(todas?\s+las?\s+opciones(?:\s+de\s+precio)?|opciones\s+de\s+precio|precios?\s+de\s+opci[oó]n\w*|options?\s+prices?|all\s+options|todos?\s+los?\s+recargos)\b/i.test(
      clauseText
    );
  const mentionsAllBasePrices = /\b(todos?\s+los?\s+precios?\s+base|precios?\s+base|all\s+base\s+prices?|base\s+prices?)\b/i.test(
    clauseText
  );
  const mentionsAllCols =
    mentionsBaseAndOptionsBoth ||
    (!mentionsAllBasePrices &&
      !mentionsAllOptions &&
      /\b(toda\s+la\s+(?:tabla|matriz)|todas?\s+las?\s+columnas(?:\s+de\s+precio)?|todos?\s+los?\s+precios\s+y\s+opciones|(?:precio\s+)?base\s+y\s+opciones|list\s*price\s+y\s+(?:las\s+|todas\s+las\s+)?opciones|(?:todas?\s+las?\s+)?options?\s*prices?\s+y\s+(?:el\s+)?list\s*price|(?:actualiz\w*|sub[aei]\w*|aument\w*|increment\w*|baj[ae]\w*|reduc\w*|cambi\w*|ajust\w*|aplic\w*)\s+(?:el\s+valor\s+de\s+|los\s+precios?\s+de\s+|a\s+)?todo\b|(?:el\s+valor\s+de\s+todo|precios?\s+de\s+todo|a\s+todo\s+(?:un\s+)?[+-]?\d|todo\s+(?:a\s+)?(?:un\s+)?[+-]?\d)|todos?\s+los?\s+precios|all\s+columns|all\s+prices|(?:update|increase|raise|lower|adjust)\s+(?:everything|all\s+prices))\b/i.test(
        clauseText
      ));
  if (mentionsAllCols) {
    return Array.from(new Set([...(basePriceCols.length > 0 ? basePriceCols : ['List Price']), ...optionCols]));
  }
  const mentionsListPrice = /\b(list\s*price|precio\s*base|precios\s*base|precio\s*de\s*lista)\b/i.test(clauseText);
  const mentionsThatOption = /\b(en\s+esa\s+opci[oó]n|a\s+esa\s+opci[oó]n|in\s+that\s+option|to\s+that\s+option|en\s+ese\s+recargo)\b/i.test(
    clauseText
  );

  if (mentionsThatOption) {
    if (criteria.requiredOptionCols && criteria.requiredOptionCols.length > 0) {
      return criteria.requiredOptionCols;
    }
    if (previousOptionCols.length > 0) {
      return previousOptionCols;
    }
  }

  if (criteria.requiredOptionCols && criteria.requiredOptionCols.length > 0 && !mentionsListPrice) {
    return criteria.requiredOptionCols;
  }

  if (mentionsAllOptions && !mentionsListPrice && optionCols.length > 0) {
    return optionCols;
  }

  if (mentionsAllBasePrices && basePriceCols.length > 0) {
    return basePriceCols;
  }

  // Verificar si menciona alguna otra columna de precio base adicional
  for (const h of headers) {
    if (isBasePriceColumn(h) && h !== 'List Price' && clauseText.toLowerCase().includes(h.toLowerCase())) {
      return [h];
    }
  }

  return ['List Price'];
}

/**
 * Compila un prompt complejo o multi-regla en un plan de pasos ejecutables (`CodeModeExecutionPlan`).
 * Soporta:
 * - Múltiples oraciones / cláusulas separadas por `.`, `;`, `Además`, `También`, `Y a todas las...`
 * - Cláusulas condicionales con excepción: `"A toda la familia ALS súbele el List Price un 6%, excepto a los modelos que ya cuesten más de $1,200 (a esos súbeles solo 3%)"`
 */
export function compileMatrixCodeModePlan(promptText, headers = [], catalogFacets = {}) {
  if (!promptText || typeof promptText !== 'string') return null;

  const cleanPrompt = promptText.replace(/^alysa\s*:\s*/i, '').trim();
  if (!cleanPrompt) return null;

  const knownFamilies = Array.isArray(catalogFacets?.familias)
    ? catalogFacets.familias.map((f) => f.label)
    : [];

  // Dividir el prompt en bloques principales de instrucción (respetando decimales como $1,200.50)
  const rawBlocks = cleanPrompt
    .split(/(?:\.\s+|\s*;\s*|\b(?:adem[aá]s|adicionalmente|por\s+otro\s+lado|asimismo|also|additionally|furthermore)\b\s*,?\s*)/i)
    .map((s) => s.trim())
    .filter(Boolean);

  // Sub-dividir bloques compuestos unidos por " y a todas/todos los..." o " y a los que..."
  const blocks = [];
  for (const b of rawBlocks) {
    const subParts = b
      .split(/\s+\by\s+(?=(?:a\s+)?(?:todas?\s+las|todos?\s+los|la\s+familia|los\s+modelos|los\s+que|las\s+que|los\s+productos|las\s+sillas|las\s+mesas|los\s+escritorios))/i)
      .map((s) => s.trim())
      .filter(Boolean);
    blocks.push(...subParts);
  }

  const compiledSteps = [];
  let lastOptionCols = [];

  for (const block of blocks) {
    // Verificar si el bloque contiene una cláusula de excepción: "..., excepto / salvo / menos ... (a esos ...)"
    const exceptionMatch = block.match(
      /^(.*?)\b(?:excepto|salvo|menos\s+a|except(?:\s+for)?|excluding)\b\s*(.*)$/i
    );

    if (exceptionMatch) {
      const mainClause = exceptionMatch[1].trim();
      const exceptionFull = exceptionMatch[2].trim();

      // Separar si dentro de la excepción hay una acción alternativa entre paréntesis o tras coma: "(a esos súbeles solo 3%)"
      let exceptionFilterText = exceptionFull;
      let exceptionActionText = '';

      const parenActionMatch = exceptionFull.match(/^(.*?)\(([^)]+)\)\s*$/);
      if (parenActionMatch) {
        exceptionFilterText = parenActionMatch[1].trim();
        exceptionActionText = parenActionMatch[2].trim();
      } else {
        const subActionSplit = exceptionFull.match(
          /^(.*?)(?:,\s*|\s+)(a\s+esos\b.*|a\s+los\s+cuales\b.*|where\b.*|for\s+those\b.*)$/i
        );
        if (subActionSplit) {
          exceptionFilterText = subActionSplit[1].trim();
          exceptionActionText = subActionSplit[2].trim();
        }
      }

      const mainMutation = parsePriceMutationFromClause(mainClause);
      if (!mainMutation) continue;

      const baseCriteria = parseFilterCriteriaFromClause(mainClause, headers, knownFamilies);
      if (baseCriteria.requiredOptionCols.length > 0) {
        lastOptionCols = baseCriteria.requiredOptionCols;
      }
      const targetCols = resolveTargetColumnsForMutation(mainClause, baseCriteria, lastOptionCols, headers);

      const excCriteriaRaw = parseFilterCriteriaFromClause(exceptionFilterText, headers, knownFamilies);
      // Heredar familia/tipología/tier de la regla base en la excepción si la excepción solo especifica precio u opción
      const mergedExceptionCriteria = {
        families: excCriteriaRaw.families.length > 0 ? excCriteriaRaw.families : [...baseCriteria.families],
        typologies: excCriteriaRaw.typologies.length > 0 ? excCriteriaRaw.typologies : [...baseCriteria.typologies],
        categoryTier: excCriteriaRaw.categoryTier || baseCriteria.categoryTier,
        requiredOptionCols:
          excCriteriaRaw.requiredOptionCols.length > 0
            ? excCriteriaRaw.requiredOptionCols
            : [...baseCriteria.requiredOptionCols],
        minPrice: excCriteriaRaw.minPrice !== null ? excCriteriaRaw.minPrice : baseCriteria.minPrice,
        maxPrice: excCriteriaRaw.maxPrice !== null ? excCriteriaRaw.maxPrice : baseCriteria.maxPrice
      };

      // Paso 1A: Regla principal excluyendo los SKUs que cumplan `mergedExceptionCriteria`
      compiledSteps.push({
        type: 'mutation',
        label: mainClause,
        criteria: baseCriteria,
        excludeCriteria: mergedExceptionCriteria,
        targetCols,
        mutation: mainMutation,
        includeZeros: detectExplicitZeroIntent(mainClause)
      });

      // Paso 1B: Si la excepción incluye su propia acción (ej. "(a esos súbeles solo 3%)"), agregarla como paso independiente
      const excMutation = parsePriceMutationFromClause(exceptionActionText || exceptionFull);
      if (excMutation && (exceptionActionText || excMutation.value !== mainMutation.value)) {
        const excTargetCols = resolveTargetColumnsForMutation(
          exceptionActionText || mainClause,
          mergedExceptionCriteria,
          targetCols,
          headers
        );
        compiledSteps.push({
          type: 'mutation',
          label: exceptionActionText ? `${exceptionFilterText} (${exceptionActionText})` : exceptionFull,
          criteria: mergedExceptionCriteria,
          excludeCriteria: null,
          targetCols: excTargetCols,
          mutation: excMutation,
          includeZeros: detectExplicitZeroIntent(exceptionFull)
        });
      }
    } else {
      // Bloque directo sin excepción
      const mutation = parsePriceMutationFromClause(block);
      if (!mutation) continue;

      const criteria = parseFilterCriteriaFromClause(block, headers, knownFamilies);
      if (criteria.requiredOptionCols.length > 0) {
        lastOptionCols = criteria.requiredOptionCols;
      }
      const targetCols = resolveTargetColumnsForMutation(block, criteria, lastOptionCols, headers);

      compiledSteps.push({
        type: 'mutation',
        label: block,
        criteria,
        excludeCriteria: null,
        targetCols,
        mutation,
        includeZeros: detectExplicitZeroIntent(block)
      });
    }
  }

  if (compiledSteps.length === 0) return null;

  // Determinar si es una instrucción compuesta / condicional que debe ejecutarse con prioridad en Code Mode
  const hasException = compiledSteps.some((s) => Boolean(s.excludeCriteria));
  const isMultiRule = compiledSteps.length > 1;
  const hasCombinedFilters = compiledSteps.some(
    (s) =>
      (s.criteria.families.length > 0 ? 1 : 0) +
        (s.criteria.typologies.length > 0 ? 1 : 0) +
        (s.criteria.requiredOptionCols.length > 0 ? 1 : 0) +
        (s.criteria.minPrice !== null || s.criteria.maxPrice !== null ? 1 : 0) +
        (s.criteria.categoryTier ? 1 : 0) >=
      2
  );

  return {
    steps: compiledSteps,
    isComplexCodeMode: hasException || isMultiRule || hasCombinedFilters
  };
}

/**
 * Ejecuta de forma atómica un `CodeModeExecutionPlan` sobre un clon en memoria de `editRows`.
 * Devuelve las filas actualizadas (`nextRows`), todos los `affectedSkus`, los `mcpTraces` para el chat
 * y un reporte Markdown detallado paso por paso.
 */
export function executeMatrixCodeModePlan({
  plan,
  editRows = [],
  deletedSkusSet = new Set(),
  activeSkuFilterSet = null
}) {
  if (!plan || !Array.isArray(plan.steps) || plan.steps.length === 0 || !Array.isArray(editRows)) {
    return null;
  }

  const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
  // Snapshot original para evaluar condiciones de precio ("<= $1500" vs "> $1500") sin que una regla previa contamine el umbral de la siguiente
  const originalRowsSnapshot = editRows.map((r) => ({ ...r }));
  const workingRows = editRows.map((r) => ({ ...r }));
  const globalAffectedSkus = new Set();
  const modifiedColumnsSet = new Set();
  const mcpTraces = [];
  const stepSummaries = [];
  let totalProtectedZeroCells = 0;
  const globalProtectedZeroSkus = new Set();

  plan.steps.forEach((step, sIdx) => {
    const stepStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const { criteria, excludeCriteria, targetCols, mutation, includeZeros = false } = step;

    const hasExplicitSelector =
      criteria.families.length > 0 ||
      criteria.typologies.length > 0 ||
      Boolean(criteria.categoryTier) ||
      criteria.requiredOptionCols.length > 0 ||
      criteria.minPrice !== null ||
      criteria.maxPrice !== null;

    const stepAffectedSkus = [];
    const stepSampleDiffs = [];
    let stepProtectedZeros = 0;

    for (let i = 0; i < workingRows.length; i++) {
      const evalRow = originalRowsSnapshot[i];
      const row = workingRows[i];
      const sku = String(row['Model #'] || '').trim();
      if (!sku || (deletedSkusSet && deletedSkusSet.has(sku))) continue;

      // Si el paso no especifica selector propio pero hay un filtro activo en la tabla, aplicar sobre el filtro activo
      if (!hasExplicitSelector && activeSkuFilterSet && activeSkuFilterSet.size > 0) {
        if (!activeSkuFilterSet.has(sku)) continue;
      } else if (!rowMatchesCriteria(evalRow, criteria, deletedSkusSet)) {
        continue;
      }

      // Verificar cláusula de exclusión ("excepto a los modelos que ya cuesten más de $1,200") sobre el precio original
      if (excludeCriteria && rowMatchesCriteria(evalRow, excludeCriteria, deletedSkusSet)) {
        continue;
      }

      let rowChanged = false;
      for (const colName of targetCols) {
        const currentNum = parseNumericPrice(row[colName]);
        // Protección estricta de celdas en $0 (Option Price y List Price):
        // Permanecen en $0 a menos que el usuario indique explícitamente productos/casillas en 0 (`includeZeros`).
        if (currentNum <= 0) {
          if (mutation.mode === 'percent' || !includeZeros) {
            stepProtectedZeros += 1;
            totalProtectedZeroCells += 1;
            globalProtectedZeroSkus.add(sku);
            continue;
          }
          if (mutation.mode === 'add' && mutation.value <= 0) {
            stepProtectedZeros += 1;
            totalProtectedZeroCells += 1;
            globalProtectedZeroSkus.add(sku);
            continue;
          }
        }
        let updatedNum = currentNum;

        if (mutation.mode === 'percent') {
          updatedNum = Math.round(currentNum * (1 + mutation.value / 100) * 100) / 100;
        } else if (mutation.mode === 'add') {
          updatedNum = Math.round((currentNum + mutation.value) * 100) / 100;
        } else if (mutation.mode === 'set') {
          updatedNum = Math.round(mutation.value * 100) / 100;
        }

        if (updatedNum < 0) updatedNum = 0;

        if (updatedNum !== currentNum) {
          row[colName] = updatedNum > 0 ? updatedNum : '';
          rowChanged = true;
          modifiedColumnsSet.add(colName);
          if (stepSampleDiffs.length < 3) {
            stepSampleDiffs.push({
              sku,
              col: colName.split('(')[0].trim(),
              before: currentNum,
              after: updatedNum
            });
          }
        }
      }

      if (rowChanged) {
        stepAffectedSkus.push(sku);
        globalAffectedSkus.add(sku);
      }
    }

    const stepLatency = Math.max(
      1,
      Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - stepStart)
    );

    const actionFormatted =
      mutation.mode === 'percent'
        ? `${mutation.value > 0 ? `+${mutation.value}` : mutation.value}%`
        : mutation.mode === 'add'
        ? `${mutation.value > 0 ? `+$${mutation.value}` : `-$${Math.abs(mutation.value)}`}`
        : `=$${mutation.value}`;

    const filterParts = [];
    if (criteria.families.length > 0) filterParts.push(`Family ${criteria.families.join('/')}`);
    if (criteria.typologies.length > 0) filterParts.push(criteria.typologies.join('/'));
    if (criteria.categoryTier) filterParts.push(criteria.categoryTier);
    if (criteria.requiredOptionCols.length > 0) {
      filterParts.push(`Option ${criteria.requiredOptionCols.map((c) => c.split('(')[0].trim()).join('/')}`);
    }
    if (criteria.minPrice !== null) filterParts.push(`> $${Math.floor(criteria.minPrice).toLocaleString()}`);
    if (criteria.maxPrice !== null) filterParts.push(`<= $${Math.ceil(criteria.maxPrice).toLocaleString()}`);
    if (excludeCriteria) {
      const excParts = [];
      if (excludeCriteria.minPrice !== null) {
        excParts.push(`<= $${Math.floor(excludeCriteria.minPrice).toLocaleString()}`);
      } else if (excludeCriteria.maxPrice !== null) {
        excParts.push(`> $${Math.ceil(excludeCriteria.maxPrice).toLocaleString()}`);
      }
      if (excParts.length > 0) filterParts.push(excParts.join(' '));
    }

    const scopeLabel = filterParts.length > 0 ? filterParts.join(' · ') : 'Active Selection';
    const colShort = targetCols.join(', ');

    mcpTraces.push({
      tool: `mcp::csv_edit_matrix.code_mode_step_${sIdx + 1}`,
      total_matches: stepAffectedSkus.length,
      latency_ms: stepLatency,
      applied_column: colShort,
      mode: mutation.mode,
      value: mutation.value
    });

    stepSummaries.push({
      stepNumber: sIdx + 1,
      scopeLabel,
      targetCols: colShort,
      actionFormatted,
      matchedCount: stepAffectedSkus.length,
      sampleDiffs: stepSampleDiffs
    });
  });

  const totalLatency = Math.max(
    1,
    Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startTime)
  );

  const allAffectedList = Array.from(globalAffectedSkus);
  const allModifiedCols = Array.from(modifiedColumnsSet);

  const markdownLines = [
    `**Code Mode Multi-Rule Execution Completed** (${totalLatency}ms in-memory over \`csv_edit_raw\`)`,
    '',
    `I have compiled and executed **${plan.steps.length} ${plan.steps.length === 1 ? 'rule' : 'chained rules'}** across **${allAffectedList.length} unique SKUs** (changes are now live in the matrix and highlighted in the table):`
  ];

  stepSummaries.forEach((s) => {
    const sampleTxt =
      s.sampleDiffs && s.sampleDiffs.length > 0
        ? '\n  ' +
          s.sampleDiffs
            .map((d) => `\`${d.sku}\`: $${d.before.toLocaleString()} -> **$${d.after.toLocaleString()}**`)
            .join(' · ')
        : '';
    markdownLines.push(
      `- **Rule #${s.stepNumber} (${s.scopeLabel})**: Applied **${s.actionFormatted}** on \`${s.targetCols}\` -> **${s.matchedCount} SKUs updated**.${sampleTxt}`
    );
  });

  if (totalProtectedZeroCells > 0) {
    markdownLines.push('');
    markdownLines.push(
      `**\`$0\` Cell Protection:** Preserved **${totalProtectedZeroCells} \`$0\` cells** intact across **${globalProtectedZeroSkus.size} SKUs** without activating zero-priced surcharges. Specify exact SKUs (or *"including zero"*) to edit \`$0\` items.`
    );
  }

  return {
    nextRows: workingRows,
    affectedSkus: allAffectedList,
    modifiedColumns: allModifiedCols,
    primaryTargetCol: allModifiedCols.length === 1 ? allModifiedCols[0] : null,
    protectedZeroCells: totalProtectedZeroCells,
    protectedZeroSkusCount: globalProtectedZeroSkus.size,
    mcpTraces,
    replyMarkdown: markdownLines.join('\n'),
    totalLatency
  };
}
