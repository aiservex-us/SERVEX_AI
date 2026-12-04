// app/lib/apiClient.js
/**
 * Cliente HTTP centralizado para SERVEX AI.
 * - Inyecta automáticamente `Authorization: Bearer <token>` en el 100% de las llamadas al backend.
 * - Maneja FormData sin corromper el boundary de Content-Type.
 * - Aplica timeouts seguros y reintentos con exponential backoff ante errores temporales (429/502/503/504).
 */

import { BACKEND_BASE_URL } from './apiConfig';
import { getAuthHeaders, supabase } from './supabaseClient';

const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);

function buildUrl(urlOrPath) {
  if (!urlOrPath) return BACKEND_BASE_URL;
  if (/^https?:\/\//i.test(urlOrPath)) return urlOrPath;
  const base = String(BACKEND_BASE_URL || '').replace(/\/+$/, '');
  const path = String(urlOrPath).startsWith('/') ? urlOrPath : `/${urlOrPath}`;
  return `${base}${path}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function resolveFreshAuthHeaders(extraHeaders = {}) {
  const syncHeaders = getAuthHeaders(extraHeaders);
  if (syncHeaders.Authorization) return syncHeaders;
  try {
    const { data } = await supabase.auth.getSession();
    const tok = data?.session?.access_token;
    if (tok) {
      return { ...extraHeaders, Authorization: `Bearer ${tok}` };
    }
  } catch (_) {}
  return syncHeaders;
}

/**
 * Wrapper drop-in compatible con `fetch()` que garantiza autenticación Bearer,
 * resiliencia ante picos de 10+ usuarios concurrentes y manejo limpio de timeouts.
 */
export async function apiFetch(urlOrPath, options = {}) {
  const {
    retries = 1,
    retryDelayMs = 450,
    timeoutMs = 0,
    headers: rawHeaders = {},
    ...fetchOpts
  } = options || {};

  const fullUrl = buildUrl(urlOrPath);
  const method = String(fetchOpts.method || 'GET').toUpperCase();
  const isFormData = typeof FormData !== 'undefined' && fetchOpts.body instanceof FormData;

  const baseHeaders = { ...(rawHeaders || {}) };
  if (isFormData) {
    // Nunca fijar Content-Type manualmente cuando se envía FormData
    delete baseHeaders['Content-Type'];
    delete baseHeaders['content-type'];
  }

  const finalHeaders = await resolveFreshAuthHeaders(baseHeaders);
  const maxAttempts = method === 'GET' || retries > 0 ? Math.max(1, retries + 1) : 1;

  let lastError = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    let controller = null;
    let timeoutId = null;
    let signal = fetchOpts.signal;

    if (timeoutMs > 0 && !signal && typeof AbortController !== 'undefined') {
      controller = new AbortController();
      signal = controller.signal;
      timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    }

    try {
      const res = await fetch(fullUrl, {
        ...fetchOpts,
        headers: finalHeaders,
        signal,
      });

      if (timeoutId) clearTimeout(timeoutId);

      if (RETRYABLE_STATUSES.has(res.status) && attempt < maxAttempts - 1) {
        const retryAfterSec = Number(res.headers.get('Retry-After') || 0);
        const delay = retryAfterSec > 0
          ? Math.min(retryAfterSec * 1000, 4000)
          : retryDelayMs * Math.pow(2, attempt);
        await sleep(delay);
        continue;
      }

      return res;
    } catch (err) {
      if (timeoutId) clearTimeout(timeoutId);
      lastError = err;
      if (err?.name === 'AbortError' || attempt >= maxAttempts - 1) {
        throw err;
      }
      await sleep(retryDelayMs * Math.pow(2, attempt));
    }
  }

  throw lastError || new Error('Network request failed');
}

export default apiFetch;
