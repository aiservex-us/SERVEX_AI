// app/lib/xmlWorkerClient.js
/**
 * Cliente asíncrono no-bloqueante para parsear catálogos XML CET Designer.
 * - Archivos ligeros (< 500 KB): usa la caché sincrónica ultra-rápida de `xmlMatrixParser.js` (<10ms).
 * - Archivos pesados (>= 500 KB): delega el parseo a un Web Worker dedicado (`xmlMatrix.worker.js`)
 *   manteniendo el navegador a 60 FPS, con fallback transparente a `parseXmlToCatalogMatrix`.
 */

import Papa from 'papaparse';
import { parseXmlToCatalogMatrix } from './xmlMatrixParser';

const WORKER_THRESHOLD_BYTES = 500 * 1024; // 500 KB
let _workerInstance = null;
let _seq = 1;
const _pending = new Map();

function getWorker() {
  if (typeof window === 'undefined' || typeof Worker === 'undefined') return null;
  if (_workerInstance) return _workerInstance;
  try {
    _workerInstance = new Worker(new URL('./xmlMatrix.worker.js', import.meta.url));
    _workerInstance.onmessage = (event) => {
      const { id, ok, result, error } = event.data || {};
      const entry = _pending.get(id);
      if (!entry) return;
      _pending.delete(id);
      if (ok) entry.resolve(result);
      else entry.reject(new Error(error || 'Worker parse failed'));
    };
    _workerInstance.onerror = () => {
      for (const [, entry] of _pending.entries()) {
        entry.reject(new Error('Worker runtime error'));
      }
      _pending.clear();
      _workerInstance = null;
    };
    return _workerInstance;
  } catch (_) {
    return null;
  }
}

export async function parseXmlToCatalogMatrixAsync(xmlText, options = { includeCsvString: false }) {
  if (!xmlText || typeof xmlText !== 'string' || !xmlText.includes('<')) {
    return parseXmlToCatalogMatrix(xmlText, options);
  }

  // Para catálogos pequeños/medianos, el parser DOM con caché FNV-1a tarda pocos milisegundos
  if (xmlText.length < WORKER_THRESHOLD_BYTES) {
    return parseXmlToCatalogMatrix(xmlText, options);
  }

  const worker = getWorker();
  if (!worker) {
    return parseXmlToCatalogMatrix(xmlText, options);
  }

  try {
    const result = await new Promise((resolve, reject) => {
      const id = _seq++;
      const timer = setTimeout(() => {
        _pending.delete(id);
        reject(new Error('XML worker timeout'));
      }, 15000);

      _pending.set(id, {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        }
      });

      worker.postMessage({ id, xmlText });
    });

    if (result && Array.isArray(result.rows) && result.rows.length > 0) {
      if (options?.includeCsvString && !result.csvString) {
        result.csvString = Papa.unparse(result.rows, {
          columns: result.allHeaders,
          delimiter: ';'
        });
      }
      return result;
    }
  } catch (_) {
    // Fallback determinista 100% seguro al parser principal
  }

  return parseXmlToCatalogMatrix(xmlText, options);
}
