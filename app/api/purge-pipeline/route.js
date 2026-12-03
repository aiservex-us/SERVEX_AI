import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://zotgxyupuiifnbuwwjkl.supabase.co';
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'sb_publishable_usgTKwhsIpmNIiGa_F4tiw_ah3THCTJ';

const supabase = createClient(supabaseUrl, supabaseKey);

function isCrossTenantViolation(authenticatedUid, targetTenant) {
  if (!authenticatedUid || !targetTenant) return false;
  const clean = String(targetTenant).trim();
  if (clean.startsWith('General_Procces_')) {
    const suffix = clean.slice('General_Procces_'.length);
    const ownerPart = suffix.split('__cat_')[0];
    if (ownerPart && !ownerPart.startsWith('guest_') && ownerPart !== authenticatedUid) {
      return true;
    }
  }
  return false;
}

async function handlePurge(req) {
  let tenant = 'General_Procces';
  let userId = null;
  let bodyToken = null;

  try {
    if (req.method === 'POST' || req.method === 'DELETE') {
      const text = await req.text();
      if (text) {
        try {
          const body = JSON.parse(text);
          if (body?.tenant) tenant = String(body.tenant).trim();
          if (body?.user_id) userId = String(body.user_id).trim();
          if (body?.access_token) bodyToken = String(body.access_token).trim();
        } catch (_) {
          tenant = text.trim() || 'General_Procces';
        }
      }
    }
  } catch (_) {}

  // Validación JWT + Anti-IDOR (acepta header Authorization o access_token en body para sendBeacon)
  const authHeader = (req.headers.get('authorization') || '').trim();
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : bodyToken;

  const requireStrictAuth = String(process.env.REQUIRE_AUTH_JWT || 'false').toLowerCase() === 'true';

  if (bearerToken && !bearerToken.startsWith('sb_publishable_')) {
    try {
      const { data: authData, error: authErr } = await supabase.auth.getUser(bearerToken);
      const verifiedUid = authData?.user?.id || null;
      if (authErr || !verifiedUid) {
        return NextResponse.json(
          { status: 'error', message: 'Invalid or expired authentication token.' },
          { status: 401 }
        );
      }
      if (isCrossTenantViolation(verifiedUid, tenant)) {
        return NextResponse.json(
          { status: 'error', message: 'Access denied: tenant mismatch.' },
          { status: 403 }
        );
      }
      userId = verifiedUid;
    } catch (_) {
      return NextResponse.json(
        { status: 'error', message: 'Authentication verification failed.' },
        { status: 401 }
      );
    }
  } else if (requireStrictAuth) {
    return NextResponse.json(
      { status: 'error', message: 'Authentication required.' },
      { status: 401 }
    );
  }

  try {
    // 1. Eliminar EXCLUSIVAMENTE el registro de sesión temporal del tenant/usuario solicitante
    const dbDeletePromises = [
      supabase.from('ClientsSERVEX_General_Procces').delete().eq('company_name', tenant)
    ];

    // 2. En paralelo con timeout rápido: Notificar al backend de Python (reenviando Authorization si existe)
    const backendUrl = process.env.NEXT_PUBLIC_API_URL || 'https://servex-ai-back.onrender.com';
    const backendHeaders = bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {};
    const backendNotifyPromise = (async () => {
      try {
        await Promise.allSettled([
          fetch(`${backendUrl}/api/v1/cet-ai-engine/clear-session?company_name=${encodeURIComponent(tenant)}&skip_db=1`, { method: 'POST', headers: backendHeaders, signal: AbortSignal.timeout(1200) }),
          fetch(`${backendUrl}/api/v1/${encodeURIComponent(tenant)}/clear-session?skip_db=1`, { method: 'POST', headers: backendHeaders, signal: AbortSignal.timeout(1200) }),
          fetch(`${backendUrl}/api/v1/${encodeURIComponent(tenant)}/agent/history`, { method: 'DELETE', headers: backendHeaders, signal: AbortSignal.timeout(1200) }),
          fetch(`${backendUrl}/api/v1/${encodeURIComponent(tenant)}/agent/warmup`, { method: 'POST', headers: backendHeaders, signal: AbortSignal.timeout(1200) }),
        ]);
      } catch (_) {}
    })();

    await Promise.allSettled([...dbDeletePromises, backendNotifyPromise]);

    // 3. Re-montar la fila base limpia del tenant/usuario
    try {
      const cleanRow = {
        company_name: tenant,
        general_procces_chat: [],
        file_name: null,
        xml_name: null,
        xml_raw: null,
        XM_CET_import: null,
        csv_raw: null,
        csv_new_raw: null,
        csv_edit_raw: null,
        xml_actualizer_raw: null,
        xml_structure_context: null,
        audit_summary_markdown1: null,
        seguimiento_client: {
          company_name: tenant,
          total_actions: 0,
          session_summary: 'Sesión reiniciada. Estructura de base de datos lista.',
          events: [],
          pending_updates: []
        }
      };
      if (userId) {
        cleanRow.user_id = userId;
      } else if (tenant.startsWith('General_Procces_') && !tenant.startsWith('General_Procces_guest_')) {
        cleanRow.user_id = tenant.replace('General_Procces_', '').split('__cat_')[0];
      }
      await supabase.from('ClientsSERVEX_General_Procces').upsert(cleanRow, { onConflict: 'company_name' });
    } catch (recreateErr) {
      console.warn('Advertencia re-montando registro base en purge:', recreateErr);
    }

    return NextResponse.json({
      status: 'success',
      message: `Sesión de ${tenant} reiniciada exitosamente`,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error('Purge error:', err);
    return NextResponse.json(
      { status: 'error', message: 'Error durante la purga de sesión' },
      { status: 500 }
    );
  }
}

export async function POST(req) {
  return handlePurge(req);
}

export async function DELETE(req) {
  return handlePurge(req);
}
