'use client';

import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import { useState, useRef, useTransition, useEffect, useCallback } from 'react';
import { supabase, uploadToCatalogsStorage, upsertGeneralProcessRecord, getActiveTenantKeySync, getActiveTenantKey, getAuthHeaders } from '@/app/lib/supabaseClient';
import { normalizeExternalManufacturerCsv } from '@/app/lib/cetXmlCertifier';
import {
  FileCode,
  Building2,
  CheckCircle2,
  AlertCircle,
  UploadCloud,
  FileSpreadsheet,
  RefreshCw,
  Info,
  DatabaseZap,
  Loader2
} from 'lucide-react';

export default function UploadClientXML({ step = 'all', isDarkMode = true }: { step?: string; isDarkMode?: boolean }) {
  const [companyName, setCompanyName] = useState(() => getActiveTenantKeySync());
  const [xmlFileName, setXmlFileName] = useState('');
  const [xmlContent, setXmlContent] = useState('');
  const [csvContent, setCsvContent] = useState('');
  const [csvNewContent, setCsvNewContent] = useState('');
  const [csvNewFileName, setCsvNewFileName] = useState('');
  const [loading, setLoading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadStage, setUploadStage] = useState('');

  const [readingXml, setReadingXml] = useState(false);
  const [readingCsv, setReadingCsv] = useState(false);
  const [readingNewCsv, setReadingNewCsv] = useState(false);

  // --- Estado de verificación de columnas existentes en BD ---
  const [checkingExisting, setCheckingExisting] = useState(true);
  const [existingXml, setExistingXml] = useState(false);
  const [existingCsv, setExistingCsv] = useState(false);
  const [existingNewCsv, setExistingNewCsv] = useState(false);

  const [message, setMessage] = useState<{ text: string, type: 'success' | 'error' | null }>({ text: '', type: null });
  const [dragActive, setDragActive] = useState(false);
  const [dragActiveCSV, setDragActiveCSV] = useState(false);
  const [dragActiveNewCSV, setDragActiveNewCSV] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const csvNewInputRef = useRef<HTMLInputElement | null>(null);

  // React Transition para prevenir bloqueos de renderizado en hilos de UI al cargar datasets grandes
  const [, startTransition] = useTransition();

  // --- Verificar si ya existe un registro con XML/CSV guardados para este usuario/tenant ---
  const checkExistingFiles = useCallback(async () => {
    setCheckingExisting(true);
    try {
      const tenantKey = await getActiveTenantKey();
      setCompanyName(tenantKey);
      const { data, error } = await supabase
        .from('ClientsSERVEX_General_Procces')
        .select('xml_raw, xml_name, file_name, csv_raw, csv_new_raw')
        .eq('company_name', tenantKey)
        .maybeSingle();

      const localCsvBase = typeof window !== 'undefined' ? sessionStorage.getItem('csv_raw') : null;
      const localCsvNew = typeof window !== 'undefined' ? sessionStorage.getItem('csv_new_raw') : null;

      if (error) {
        console.error('Error checking existing files:', error);
        setExistingXml(false);
        setExistingCsv(!!(localCsvBase && localCsvBase.trim()));
        setExistingNewCsv(!!(localCsvNew && localCsvNew.trim()));
      } else if (data) {
        const hasXml = !!(data as any)?.xml_raw && String((data as any)?.xml_raw).trim().length > 0;
        const hasCsv = (!!data.csv_raw &&
          (Array.isArray(data.csv_raw) ? data.csv_raw.length > 0 : String(data.csv_raw).trim().length > 0)) ||
          !!(localCsvBase && localCsvBase.trim());
        const hasNewCsv = (!!data.csv_new_raw &&
          (Array.isArray(data.csv_new_raw) ? data.csv_new_raw.length > 0 : String(data.csv_new_raw).trim().length > 0)) ||
          !!(localCsvNew && localCsvNew.trim());
        
        setExistingXml(hasXml);
        if (hasXml) {
          let fname = (data as any)?.xml_name || (data as any)?.file_name || '';
          if (!fname && (data as any)?.xml_raw) {
            const m = String((data as any)?.xml_raw).match(/<!--\s*filename:\s*(.*?)\s*-->/i);
            if (m && m[1]) fname = m[1].trim();
            else {
              const m2 = String((data as any)?.xml_raw).match(/<Catalog[^>]*\bName=["']([^"']+)["']/i);
              if (m2 && m2[1]) fname = m2[1].endsWith('.xml') ? m2[1] : `${m2[1]}.xml`;
            }
          }
          if (!fname) fname = `${companyName}.xml`;
          setXmlFileName(fname);
        }
        setExistingCsv(hasCsv);
        setExistingNewCsv(hasNewCsv);
      } else {
        setExistingXml(false);
        setExistingCsv(false);
        setExistingNewCsv(false);
      }
    } catch (err) {
      console.error('Unexpected error checking existing files:', err);
      setExistingXml(false);
      setExistingCsv(false);
      setExistingNewCsv(false);
    } finally {
      setCheckingExisting(false);
    }
  }, [companyName]);

  useEffect(() => {
    checkExistingFiles();
  }, [checkExistingFiles]);

  // --- ALGORITMO DE SANEAMIENTO ESTRUCTURAL EN MEMORIA ---
  interface CsvRow {
    [key: string]: string | null | string[] | undefined;
    _orphaned_fields?: string[];
  }

    const sanitizeCSV = (rawCsvText: string): CsvRow[] => {
    if (!rawCsvText || !rawCsvText.trim()) return [];

    // PapaParse detecta automáticamente si se usa ';' o ',' y respeta las comillas anidadas
    const parsed = Papa.parse(rawCsvText.trim(), {
      header: false,
      skipEmptyLines: true,
    });

    if (parsed.errors.length > 0) {
      console.warn("PapaParse warnings:", parsed.errors);
    }

    const data = parsed.data as string[][];
    if (data.length === 0) return [];

    // Headers en la primera fila
    const rawHeaders = data[0];
    const cleanedHeaders = rawHeaders.map(token => {
      let tClean = token.replace(/\n/g, ' ').replace(/\r/g, ' ').replace(/"/g, '').replace(/'/g, '');
      tClean = tClean.split(/\s+/).join(' ').trim();
      return tClean;
    });

    const headersLen = cleanedHeaders.length;
    const sanitizedJson: CsvRow[] = [];

    for (let i = 1; i < data.length; i++) {
      const row = data[i];
      const rowObject: CsvRow = {};

      for (let j = 0; j < headersLen; j++) {
        const header = cleanedHeaders[j];
        let cellValue = row[j] !== undefined ? row[j] : '';

        if (cellValue === '') {
          rowObject[header] = null;
        } else {
          cellValue = cellValue.replace(/^["']|["']$/g, '').trim();
          rowObject[header] = cellValue;
        }
      }

      if (row.length > headersLen) {
        const orphaned = row.slice(headersLen).map(c => c.replace(/^["']|["']$/g, '').trim());
        rowObject['_orphaned_fields'] = orphaned;
      }

      sanitizedJson.push(rowObject);
    }

    return sanitizedJson;
  };

  // --- Lógica de Lectura de Archivos ---
  const readXMLFile = (file: File) => {
    if (!file.name.toLowerCase().endsWith('.xml')) {
      setMessage({ text: 'Only XML files are allowed', type: 'error' });
      return;
    }
    setReadingXml(true);
    const reader = new FileReader();
    reader.onload = (e) => {
      startTransition(() => {
        const content = e.target?.result as string;
        setXmlContent(content);
        setMessage({ text: 'XML file loaded successfully', type: 'success' });
        setReadingXml(false);
        if (step === 'xml' || step === 'all') {
          setXmlFileName(file.name);
          saveSingleStep('xml', content, file.name);
        }
      });
    };
    reader.readAsText(file);
  };

  const readCSVFile = (file: File) => {
    const lowerName = file.name.toLowerCase();
    const isExcel = lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls');
    if (!lowerName.endsWith('.csv') && !isExcel) {
      setMessage({ text: 'Only CSV or Excel (.xlsx) files are allowed', type: 'error' });
      return;
    }
    setReadingCsv(true);
    const reader = new FileReader();
    reader.onload = (e) => {
      startTransition(() => {
        let content = '';
        if (isExcel && e.target?.result) {
          const workbook = XLSX.read(e.target.result, { type: 'array' });
          const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
          content = XLSX.utils.sheet_to_csv(firstSheet, { FS: ';' });
        } else {
          content = e.target?.result as string;
        }
        setCsvContent(content);
        setMessage({ text: 'CSV Base file loaded successfully', type: 'success' });
        setReadingCsv(false);
        if (step === 'csv_base' || step === 'all') {
          saveSingleStep('csv_base', content);
        }
      });
    };
    if (isExcel) {
      reader.readAsArrayBuffer(file);
    } else {
      reader.readAsText(file);
    }
  };

  const readNewCSVFile = (file: File) => {
    const lowerName = file.name.toLowerCase();
    const isExcel = lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls');
    if (!lowerName.endsWith('.csv') && !isExcel) {
      setMessage({ text: 'Only CSV or Excel (.xlsx) files are allowed', type: 'error' });
      return;
    }
    setMessage({ text: '', type: null });
    setCsvNewFileName(file.name);
    setReadingNewCsv(true);
    setUploadProgress(18);
    setUploadStage('Reading file...');
    const reader = new FileReader();
    reader.onload = (e) => {
      startTransition(() => {
        setUploadProgress(36);
        setUploadStage(isExcel ? 'Converting Excel sheet...' : 'Parsing CSV matrix...');
        let content = '';
        if (isExcel && e.target?.result) {
          const workbook = XLSX.read(e.target.result, { type: 'array' });
          const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
          content = XLSX.utils.sheet_to_csv(firstSheet, { FS: ';' });
        } else {
          content = e.target?.result as string;
        }
        setCsvNewContent(content);
        setReadingNewCsv(false);
        if (step === 'csv_new' || step === 'all') {
          saveSingleStep('csv_new', content, file.name);
        } else {
          setUploadProgress(100);
          setUploadStage('');
          setMessage({ text: 'New price matrix loaded successfully', type: 'success' });
        }
      });
    };
    reader.onerror = () => {
      setReadingNewCsv(false);
      setUploadProgress(0);
      setUploadStage('');
      setMessage({ text: 'Error reading selected file', type: 'error' });
    };
    if (isExcel) {
      reader.readAsArrayBuffer(file);
    } else {
      reader.readAsText(file);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault(); e.stopPropagation();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) readXMLFile(file);
  };

  const handleDropCSV = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault(); e.stopPropagation();
    setDragActiveCSV(false);
    const file = e.dataTransfer.files?.[0];
    if (file) readCSVFile(file);
  };

  const handleDropNewCSV = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault(); e.stopPropagation();
    setDragActiveNewCSV(false);
    const file = e.dataTransfer.files?.[0];
    if (file) readNewCSVFile(file);
  };

  const yieldToMainThread = () => new Promise(resolve => setTimeout(resolve, 0));

  async function generateCsvFromCetXml(xmlString: string): Promise<string> {
    if (!xmlString || !xmlString.trim() || typeof window === 'undefined') return '';
    try {
      await yieldToMainThread();
      const parser = new DOMParser();
      const xmlDoc = parser.parseFromString(xmlString, "text/xml");
      if (xmlDoc.querySelector("parsererror")) return '';

      const BASE_HEADERS = ["Model #", "List Price", "Weight", "Classic/ Premium", "Model Name"];
      const getDirectChild = (node: Element | null | undefined, localName: string): Element | null => {
        if (!node) return null;
        const children = node.children || node.childNodes || [];
        for (let i = 0; i < children.length; i++) {
          const ch = children[i] as Element;
          if (ch && ch.nodeType === 1 && (ch.localName || ch.nodeName) === localName) {
            return ch;
          }
        }
        return null;
      };
      const getDirectChildren = (node: Element | null | undefined, localName: string): Element[] => {
        const out: Element[] = [];
        if (!node) return out;
        const children = node.children || node.childNodes || [];
        for (let i = 0; i < children.length; i++) {
          const ch = children[i] as Element;
          if (ch && ch.nodeType === 1 && (ch.localName || ch.nodeName) === localName) {
            out.push(ch);
          }
        }
        return out;
      };
      const getDirectCode = (node: Element | null | undefined): string => {
        const ch = getDirectChild(node, "Code");
        if (ch) return ch.textContent?.trim() || "";
        return (node?.getElementsByTagName("Code")[0]?.textContent || "").trim();
      };
      const getDirectDesc = (node: Element | null | undefined): string => {
        const ch = getDirectChild(node, "Description");
        if (ch) return ch.textContent?.trim() || "";
        const wrap = getDirectChild(node, "Descriptions");
        if (wrap) return getDirectChild(wrap, "Description")?.textContent?.trim() || "";
        return "";
      };
      const getDirectOptPrice = (optNode: Element): number | null => {
        const op = getDirectChild(optNode, "OptionPrice");
        if (!op) return null;
        const valEl = getDirectChild(op, "Value") || op.getElementsByTagName("Value")[0];
        if (!valEl) return null;
        const n = parseFloat(String(valEl.textContent || "").replace(/[$,\s]/g, "").trim());
        return Number.isNaN(n) ? null : n;
      };
      const getDirectFeatureOpts = (fNode: Element): Element[] => {
        const direct = getDirectChildren(fNode, "Option");
        const wrap = getDirectChild(fNode, "Options");
        return wrap ? direct.concat(getDirectChildren(wrap, "Option")) : direct;
      };

      const globalFeatures = Array.from(xmlDoc.getElementsByTagName("Feature"));
      const featureListMap = new Map<string, Element[]>();

      for (const f of globalFeatures) {
        const fCode = getDirectCode(f);
        if (fCode) {
          const low = fCode.toLowerCase();
          if (!featureListMap.has(low)) featureListMap.set(low, []);
          featureListMap.get(low)!.push(f);
        }
      }

      // Función recursiva N-niveles con memorización para resolver todos los FeatureRefs y Features inline
      const featureCache = new Map<string, Element[]>();
      const getProductFeatureNodes = (pNode: Element): Element[] => {
        const directRefs = Array.from(pNode.getElementsByTagName("FeatureRef")).map(r => r.textContent?.trim()).filter((c): c is string => !!c);
        const inlineFeatures = Array.from(pNode.getElementsByTagName("Feature"));
        const cacheKey = directRefs.join('|');
        if (inlineFeatures.length === 0 && featureCache.has(cacheKey)) {
          return featureCache.get(cacheKey)!;
        }

        const resolved: Element[] = [];
        const visitedCodes = new Set<string>();
        const visitedNodes = new Set<Element>();

        const traverseNode = (fNode: Element) => {
          if (!fNode || visitedNodes.has(fNode)) return;
          visitedNodes.add(fNode);
          resolved.push(fNode);

          const subRefs = Array.from(fNode.getElementsByTagName("FeatureRef"));
          for (const sub of subRefs) {
            const subCode = sub.textContent?.trim();
            if (subCode) traverseCode(subCode);
          }
          const nestedInline = Array.from(fNode.getElementsByTagName("Feature"));
          for (const nf of nestedInline) {
            traverseNode(nf);
          }
        };

        const traverseCode = (fCode: string) => {
          const low = fCode.toLowerCase();
          if (!low || visitedCodes.has(low)) return;
          visitedCodes.add(low);
          const fNodes = featureListMap.get(low) || [];
          for (const fn of fNodes) traverseNode(fn);
        };

        for (const code of directRefs) traverseCode(code);
        for (const lf of inlineFeatures) traverseNode(lf);

        if (inlineFeatures.length === 0) {
          featureCache.set(cacheKey, resolved);
        }
        return resolved;
      };

      const productsXML = Array.from(xmlDoc.getElementsByTagName("Product"));
      const optionMap = new Map();

      for (let i = 0; i < productsXML.length; i++) {
        if (i > 0 && i % 150 === 0) {
          await yieldToMainThread();
        }
        const p = productsXML[i];
        const featureNodes = getProductFeatureNodes(p);
        for (const featureNode of featureNodes) {
          const options = getDirectFeatureOpts(featureNode);
          for (const opt of options) {
            const optCode = getDirectCode(opt);
            const optDesc = getDirectDesc(opt);
            const optPrice = getDirectOptPrice(opt);

            if (optPrice !== null && optCode) {
              const label = optDesc 
                ? (optDesc.toLowerCase().includes(optCode.toLowerCase()) ? optDesc : `${optCode} (${optDesc})`)
                : optCode;

              const existing = optionMap.get(optCode);
              if (!existing) {
                optionMap.set(optCode, { optCode, label, maxPrice: optPrice });
              } else {
                if (optPrice > existing.maxPrice) existing.maxPrice = optPrice;
                if (!existing.label || existing.label === optCode) existing.label = label;
              }
            }
          }
        }
      }

      const validColumns = Array.from(optionMap.values()).filter(c => c.maxPrice > 0);
      const dynamicOptionHeaders = validColumns.map(c => c.label);
      const computedHeaders = [...BASE_HEADERS, ...dynamicOptionHeaders];
      const extracted: any[] = [];
      await yieldToMainThread();

      for (let i = 0; i < productsXML.length; i++) {
        if (i > 0 && i % 150 === 0) {
          await yieldToMainThread();
        }
        const p = productsXML[i];
        const sku = getDirectCode(p);
        const description = getDirectDesc(p) || p.getElementsByTagName("Description")[0]?.textContent || "";
        const classRefEl = getDirectChild(p, "ClassificationRef") || p.getElementsByTagName("ClassificationRef")[0];
        const classification = classRefEl?.getElementsByTagName("Code")[0]?.textContent 
          || classRefEl?.textContent 
          || "Standard";

        const priceElement = getDirectChild(p, "Price") || p.getElementsByTagName("Price")[0];
        const basePrice = priceElement ? parseFloat((getDirectChild(priceElement, "Value") || priceElement.getElementsByTagName("Value")[0])?.textContent || "0") : 0;
        const weight = (getDirectChild(p, "Weight") || p.getElementsByTagName("Weight")[0])?.textContent || "N/A";

        const featureNodes = getProductFeatureNodes(p);
        const productOptionPrices: Record<string, number> = {};

        for (const featureNode of featureNodes) {
          const options = getDirectFeatureOpts(featureNode);
          for (const opt of options) {
            const optCode = getDirectCode(opt);
            const optPrice = getDirectOptPrice(opt);
            if (optPrice !== null && optCode) {
              if (productOptionPrices[optCode] === undefined || optPrice > productOptionPrices[optCode]) {
                productOptionPrices[optCode] = optPrice;
              }
            }
          }
        }

        const createRow = (baseSku: string) => {
          const row: Record<string, any> = {};
          computedHeaders.forEach(h => row[h] = "");

          row["Model #"] = baseSku;
          row["List Price"] = basePrice;
          row["Weight"] = weight;
          row["Classic/ Premium"] = classification;
          row["Model Name"] = description;

          validColumns.forEach(col => {
            const optVal = productOptionPrices[col.optCode];
            if (optVal !== undefined && Number(optVal) > 0) {
              row[col.label] = optVal;
            } else {
              row[col.label] = "";
            }
          });

          return row;
        };

        extracted.push(createRow(sku));
      }

      if (extracted.length === 0) return '';

      return Papa.unparse(extracted, {
        columns: computedHeaders,
        delimiter: ";"
      });
    } catch (err) {
      console.error('Error generating CSV from CET XML:', err);
      return '';
    }
  }

  const saveSingleStep = async (type: 'xml' | 'csv_base' | 'csv_new', rawContent: string, fileName?: string) => {
    setLoading(true);
    setMessage({ text: 'Saving to Supabase...', type: null });

    try {
      const { data: { user } } = await supabase.auth.getUser();
      const tenantKey = await getActiveTenantKey();
      
      const payload: any = {
        company_name: tenantKey,
      };
      if (user?.id) {
        payload.user_id = user.id;
      }

      if (type === 'xml') {
        const prefixedContent = fileName ? `<!-- filename: ${fileName} -->\n${rawContent}` : rawContent;
        if (fileName) {
          payload.xml_name = fileName.replace(/\.xml$/i, '').trim();
          payload.file_name = fileName;
        }

        // --- OPTIMIZACIÓN EN SUPABASE STORAGE (catalogs-storage) aislado por tenant ---
        let uploadedPublicUrl = '';
        try {
          const cleanName = (fileName || 'catalog.xml').replace(/[^a-zA-Z0-9._-]/g, '_');
          const storageFilePath = `${tenantKey}/${Date.now()}_${cleanName}`;
          const xmlBlob = new Blob([prefixedContent], { type: 'application/xml' });

          const { data: storageData, error: storageErr } = await supabase.storage
            .from('catalogs-storage')
            .upload(storageFilePath, xmlBlob, {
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
          } else if (storageErr) {
            console.warn('⚠️ Supabase Storage catalogs-storage warning:', storageErr.message);
          }
        } catch (stgErr) {
          console.warn('⚠️ Error secundario al subir a catalogs-storage:', stgErr);
        }

        // Manejo ligero en BD si el XML es pesado para evitar saturación de la tabla
        if (uploadedPublicUrl && prefixedContent.length > 300 * 1024) {
          payload.xml_raw = `[STORAGE_URL]: ${uploadedPublicUrl}`;
          payload.XM_CET_import = `[STORAGE_URL]: ${uploadedPublicUrl}`;
        } else {
          payload.xml_raw = prefixedContent;
          payload.XM_CET_import = prefixedContent;
        }
        payload.xml_actualizer_raw = null;
        payload._forceNewHistoryRow = true;

        const generatedCsv = await generateCsvFromCetXml(rawContent);
        if (generatedCsv) {
          let storageGenUrl: string | null = null;
          if (generatedCsv.length > 200 * 1024) {
            try {
              storageGenUrl = await uploadToCatalogsStorage(
                generatedCsv,
                `csv_matrices/${tenantKey}/csv_raw_${Date.now()}.csv`,
                'text/csv'
              );
            } catch (_) {}
          }
          payload.csv_raw = storageGenUrl ? `[STORAGE_URL]: ${storageGenUrl}` : generatedCsv;
          try {
            if (typeof window !== 'undefined') {
              sessionStorage.setItem('csv_raw', generatedCsv);
              window.dispatchEvent(new CustomEvent('catalogMatrixUpdated', { detail: { csvRaw: generatedCsv } }));
            }
          } catch (_) {}
          try {
            const backendUrl = process.env.NEXT_PUBLIC_API_URL || 'https://servex-ai-back.onrender.com';
            const fdBase = new FormData();
            fdBase.append('company_name', tenantKey);
            fdBase.append('csv_raw', generatedCsv);
            fetch(`${backendUrl}/api/v1/${encodeURIComponent(tenantKey)}/pipeline/cache-csv-base`, {
              method: 'POST',
              headers: getAuthHeaders(),
              body: fdBase
            }).catch(() => {});
          } catch (_) {}
        }
      } else if (type === 'csv_base') {
        let storageCsvBaseUrl: string | null = null;
        if (rawContent && rawContent.length > 200 * 1024) {
          try {
            storageCsvBaseUrl = await uploadToCatalogsStorage(
              rawContent,
              `csv_matrices/${tenantKey}/csv_raw_${Date.now()}.csv`,
              'text/csv'
            );
          } catch (_) {}
        }
        payload.csv_raw = storageCsvBaseUrl ? `[STORAGE_URL]: ${storageCsvBaseUrl}` : rawContent;
        try {
          if (typeof window !== 'undefined') {
            sessionStorage.setItem('csv_raw', rawContent);
            window.dispatchEvent(new CustomEvent('catalogMatrixUpdated', { detail: { csvRaw: rawContent } }));
          }
        } catch (_) {}
        try {
          const backendUrl = process.env.NEXT_PUBLIC_API_URL || 'https://servex-ai-back.onrender.com';
          const fdBase = new FormData();
          fdBase.append('company_name', tenantKey);
          fdBase.append('csv_raw', rawContent);
          fetch(`${backendUrl}/api/v1/${encodeURIComponent(tenantKey)}/pipeline/cache-csv-base`, {
            method: 'POST',
            headers: getAuthHeaders(),
            body: fdBase
          }).catch(() => {});
        } catch (_) {}
      } else if (type === 'csv_new') {
        setUploadProgress(50);
        setUploadStage('Normalizing price matrix...');
        const cleanRawContent = typeof rawContent === 'string' ? rawContent.replace(/^\uFEFF/, '') : rawContent;
        const baseCsvCached = typeof window !== 'undefined' ? (sessionStorage.getItem('csv_raw') || '') : '';
        const { normalizedCsv } = normalizeExternalManufacturerCsv(cleanRawContent, baseCsvCached);
        const effectiveNewCsv = (normalizedCsv && normalizedCsv.trim()) ? normalizedCsv : cleanRawContent;

        let storageCsvNewUrl: string | null = null;
        if (effectiveNewCsv && effectiveNewCsv.length > 200 * 1024) {
          setUploadProgress(64);
          setUploadStage('Uploading file to storage...');
          try {
            storageCsvNewUrl = await uploadToCatalogsStorage(
              effectiveNewCsv,
              `csv_matrices/${tenantKey}/csv_new_${Date.now()}.csv`,
              'text/csv'
            );
          } catch (_) {}
        }
        const valToStore = storageCsvNewUrl ? `[STORAGE_URL]: ${storageCsvNewUrl}` : effectiveNewCsv;
        payload.csv_new_raw = valToStore;
        payload.csv_edit_raw = valToStore;
        payload.CSV_final = valToStore;
        try {
          if (typeof window !== 'undefined') {
            sessionStorage.setItem('csv_new_raw', effectiveNewCsv);
            sessionStorage.setItem('csv_edit_raw', effectiveNewCsv);
            localStorage.setItem(`csv_edit_raw_${tenantKey}`, effectiveNewCsv);
            window.dispatchEvent(new CustomEvent('catalogCsvNewUpdated', { detail: { csvNewRaw: effectiveNewCsv } }));
          }
        } catch (_) {}
        setUploadProgress(78);
        setUploadStage('Validating catalog coherence...');
        try {
          const backendUrl = process.env.NEXT_PUBLIC_API_URL || 'https://servex-ai-back.onrender.com';
          const authHeaders = await getAuthHeaders();
          const fd = new FormData();
          fd.append('company_name', tenantKey);
          // Enviar effectiveNewCsv directamente para validación rápida en memoria sin round-trips
          fd.append('csv_new_raw', effectiveNewCsv);
          const cacheRes = await fetch(`${backendUrl}/api/v1/${encodeURIComponent(tenantKey)}/pipeline/cache-csv-new`, {
            method: 'POST',
            headers: authHeaders,
            body: fd
          });
          const cacheData = await cacheRes.json().catch(() => ({}));
          if (cacheData?.coherent === false) {
            setMessage({
              text: `Dataset does not match base catalog (${cacheData.common_count || 0} common models). Please upload the correct CSV file.`,
              type: 'error'
            });
            setUploadProgress(0);
            setUploadStage('');
            setLoading(false);
            return;
          }
        } catch (_) {}
        setUploadProgress(90);
        setUploadStage('Saving to database...');
      }

      const { error } = await upsertGeneralProcessRecord(payload, tenantKey);

      if (error) {
        console.warn('Supabase persistence warning:', error);
      }

      setUploadProgress(100);
      setUploadStage('Completed');
      setMessage({ text: 'Saved successfully', type: 'success' });
      checkExistingFiles();
      if (type === 'xml') {
        window.dispatchEvent(new CustomEvent('wbsImportStep', { detail: { step: 'csv_base' } }));
      } else if (type === 'csv_base') {
        window.dispatchEvent(new CustomEvent('wbsImportStep', { detail: { step: 'csv_new' } }));
      } else if (type === 'csv_new') {
        window.dispatchEvent(
          new CustomEvent('wbsImportStep', {
            detail: { step: 'done', fileName: fileName || csvNewFileName || '' }
          })
        );
      }
    } catch (err) {
      console.error(err);
      setUploadProgress(0);
      setUploadStage('');
      setMessage({ text: 'Unexpected error', type: 'error' });
    } finally {
      setLoading(false);
    }
  };

  // --- Lógica de Saneamiento y Guardado ---

  const showXmlExistingNotice = existingXml && !xmlContent && !readingXml;
  const showCsvExistingNotice = existingCsv && !csvContent && !readingCsv;
  const showNewCsvExistingNotice = existingNewCsv && !csvNewContent && !readingNewCsv;


  const isProcessingNewCsv = readingNewCsv || (loading && (step === 'csv_new' || step === 'all'));
  const isProcessingXml = readingXml || (loading && step === 'xml');

  return (
    <div className={`w-full max-w-sm mx-auto flex font-sans relative bg-transparent p-0 ${isDarkMode ? 'text-zinc-100' : 'text-slate-900'}`}>
      <div className="flex-1 flex flex-col gap-3">
        {/* Drop Zones Grid */}
        <div className={`grid grid-cols-1 ${step === 'all' ? 'md:grid-cols-2' : 'md:grid-cols-1'} gap-3`}>
          {/* Drop Zone 1: XML */}
          {(step === 'all' || step === 'xml') && (
          <div
            onDragEnter={(e) => { e.preventDefault(); e.stopPropagation(); }}
            onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); if (!isProcessingXml) setDragActive(true); }}
            onDragLeave={(e) => { e.preventDefault(); e.stopPropagation(); setDragActive(false); }}
            onDrop={(e) => { if (!isProcessingXml) handleDrop(e); }}
            onClick={() => { if (!isProcessingXml) fileInputRef.current?.click(); }}
            className={`border border-dashed rounded-none p-4 flex flex-col items-center justify-center text-center transition-all ${
              isProcessingXml ? 'cursor-wait opacity-95' : 'cursor-pointer'
            } ${
              isDarkMode
                ? dragActive ? 'border-white bg-white/10' : showXmlExistingNotice ? 'border-white/20 bg-white/5 hover:bg-white/10' : 'border-white/15 bg-white/[0.03] backdrop-blur-md hover:bg-white/[0.08]'
                : dragActive ? 'border-slate-900 bg-slate-100' : 'border-slate-300 bg-white hover:bg-slate-50'
            }`}
          >
            {isProcessingXml ? (
              <Loader2 className={`mx-auto mb-1.5 animate-spin ${isDarkMode ? 'text-white' : 'text-slate-900'}`} size={20} />
            ) : checkingExisting ? (
              <RefreshCw className="mx-auto mb-1.5 text-zinc-500 animate-spin" size={20} />
            ) : showXmlExistingNotice ? (
              <DatabaseZap className={`mx-auto mb-1.5 ${isDarkMode ? 'text-white' : 'text-slate-900'}`} size={20} />
            ) : (
              <UploadCloud className={`mx-auto mb-1.5 ${dragActive ? (isDarkMode ? 'text-white' : 'text-slate-900') : 'text-zinc-400'}`} size={20} />
            )}
            <p className={`text-xs sm:text-sm font-bold mt-1.5 ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
              {isProcessingXml
                ? 'Processing XML...'
                : checkingExisting
                  ? 'Checking...'
                  : showXmlExistingNotice
                    ? 'File already exists in DB'
                    : 'Upload XML'}
            </p>
            <p className={`text-[9px] sm:text-[10px] font-bold mt-1 font-mono leading-tight px-2 max-w-full truncate border py-0.5 rounded-none ${
              isDarkMode ? 'text-zinc-300 bg-white/10 border-white/10' : 'text-slate-700 bg-slate-100 border-slate-200'
            }`}>{xmlFileName || "Catalog Creator Catalog"}</p>

            {isProcessingXml && (
              <div className="w-full mt-3 space-y-1.5">
                <div className={`w-full h-1.5 overflow-hidden ${isDarkMode ? 'bg-white/10' : 'bg-slate-200'}`}>
                  <div className={`h-full w-2/3 animate-pulse ${isDarkMode ? 'bg-white' : 'bg-slate-900'}`} />
                </div>
                <p className={`text-[10px] font-mono ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                  Saving catalog to cloud...
                </p>
              </div>
            )}

            {!isProcessingXml && showXmlExistingNotice && (
              <p className={`text-[10px] mt-2 font-semibold border inline-block px-2 py-0.5 rounded-none ${
                isDarkMode ? 'text-zinc-300 bg-white/10 border-white/10' : 'text-slate-700 bg-slate-100 border-slate-200'
              }`}>Click or drop to replace</p>
            )}
            <input ref={fileInputRef} type="file" accept=".xml" className="hidden" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) readXMLFile(file); }} />
          </div>
          )}

          {/* Drop Zone 3: New CSV */}
          {(step === 'all' || step === 'csv_new') && (
          <div
            onDragEnter={(e) => { e.preventDefault(); e.stopPropagation(); }}
            onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); if (!isProcessingNewCsv) setDragActiveNewCSV(true); }}
            onDragLeave={(e) => { e.preventDefault(); e.stopPropagation(); setDragActiveNewCSV(false); }}
            onDrop={(e) => { if (!isProcessingNewCsv) handleDropNewCSV(e); }}
            onClick={() => { if (!isProcessingNewCsv) csvNewInputRef.current?.click(); }}
            className={`border border-dashed rounded-lg p-4 flex flex-col items-center justify-center text-center transition-all ${
              isProcessingNewCsv ? 'cursor-wait' : 'cursor-pointer'
            } ${
              isDarkMode
                ? dragActiveNewCSV || isProcessingNewCsv
                  ? 'border-white/40 bg-white/[0.06]'
                  : showNewCsvExistingNotice
                  ? 'border-white/20 bg-white/5 hover:bg-white/10'
                  : 'border-white/15 bg-white/[0.03] backdrop-blur-md hover:bg-white/[0.08]'
                : dragActiveNewCSV || isProcessingNewCsv
                ? 'border-slate-900 bg-slate-100'
                : 'border-slate-300 bg-white hover:bg-slate-50'
            }`}
          >
            {isProcessingNewCsv ? (
              <Loader2 className={`mx-auto mb-1.5 animate-spin ${isDarkMode ? 'text-white' : 'text-slate-900'}`} size={20} />
            ) : checkingExisting ? (
              <RefreshCw className="mx-auto mb-1.5 text-zinc-500 animate-spin" size={20} />
            ) : showNewCsvExistingNotice ? (
              <DatabaseZap className={`mx-auto mb-1.5 ${isDarkMode ? 'text-white' : 'text-slate-900'}`} size={20} />
            ) : (
              <FileSpreadsheet className={`mx-auto mb-1.5 ${dragActiveNewCSV ? (isDarkMode ? 'text-white' : 'text-slate-900') : 'text-zinc-400'}`} size={20} />
            )}

            <p className={`text-xs sm:text-sm font-bold mt-1.5 ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
              {isProcessingNewCsv
                ? 'Processing matrix...'
                : checkingExisting
                  ? 'Checking...'
                  : showNewCsvExistingNotice
                    ? 'File already exists in DB'
                    : 'Upload New CSV'}
            </p>

            {isProcessingNewCsv ? (
              <div className="w-full mt-3 space-y-1.5">
                {csvNewFileName && (
                  <p className={`text-[10px] font-mono truncate px-1 ${isDarkMode ? 'text-zinc-300' : 'text-slate-700'}`}>
                    {csvNewFileName}
                  </p>
                )}
                <div className={`w-full h-1.5 overflow-hidden ${isDarkMode ? 'bg-white/10' : 'bg-slate-200'}`}>
                  <div
                    className={`h-full transition-all duration-300 ease-out ${isDarkMode ? 'bg-white' : 'bg-slate-900'}`}
                    style={{ width: `${Math.max(12, Math.min(100, uploadProgress))}%` }}
                  />
                </div>
                <div className={`flex items-center justify-between text-[9.5px] font-mono ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                  <span className="truncate">{uploadStage || 'Processing...'}</span>
                  <span className="shrink-0 font-bold">{Math.max(12, Math.min(100, uploadProgress))}%</span>
                </div>
              </div>
            ) : (
              <>
                <p className={`text-[9px] sm:text-[10px] mt-1 font-medium leading-tight ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
                  {csvNewFileName && message.type === 'success' ? csvNewFileName : 'New catalog to compare'}
                </p>
                {showNewCsvExistingNotice && (
                  <p className={`text-[10px] mt-2 font-semibold border inline-block px-2 py-0.5 rounded ${
                    isDarkMode ? 'text-zinc-300 bg-white/10 border-white/10' : 'text-slate-700 bg-slate-100 border-slate-200'
                  }`}>Click or drop to replace</p>
                )}
              </>
            )}

            <input
              ref={csvNewInputRef}
              type="file"
              accept=".csv,.xlsx,.xls"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) readNewCSVFile(file);
              }}
            />
          </div>
          )}

        </div>

        {message.type && !isProcessingNewCsv && (
          <div className={`p-3 rounded-lg flex items-center gap-2.5 text-xs font-semibold border ${
            message.type === 'success'
              ? isDarkMode
                ? 'bg-white/[0.06] border-white/25 text-white'
                : 'bg-slate-100 border-slate-300 text-slate-900'
              : isDarkMode
              ? 'bg-white/[0.04] border-white/30 text-zinc-200'
              : 'bg-slate-100 border-slate-400 text-slate-900'
          }`}>
            {message.type === 'success' ? <CheckCircle2 size={15} className="shrink-0" /> : <AlertCircle size={15} className="shrink-0" />}
            <span>{message.text}</span>
          </div>
        )}
      </div>
    </div>
  );
}
