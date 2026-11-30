import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://zotgxyupuiifnbuwwjkl.supabase.co';
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'sb_publishable_usgTKwhsIpmNIiGa_F4tiw_ah3THCTJ';

const supabase = createClient(supabaseUrl, supabaseKey);

async function handlePurge(req) {
  let tenant = 'General_Procces';
  let userId = null;

  try {
    if (req.method === 'POST') {
      const text = await req.text();
      if (text) {
        try {
          const body = JSON.parse(text);
          if (body?.tenant) tenant = body.tenant;
          if (body?.user_id) userId = body.user_id;
        } catch (_) {
          // Si el body es un string plano
          tenant = text.trim() || 'General_Procces';
        }
      }
    } else {
      const { searchParams } = new URL(req.url);
      tenant = searchParams.get('tenant') || 'General_Procces';
      userId = searchParams.get('user_id') || null;
    }
  } catch (_) {}

  try {
    // 1. Prioridad #1: Eliminar EXCLUSIVAMENTE el registro de sesión temporal del tenant/usuario solicitante
    //    (Los registros históricos en ClientsSERVEX_Process_History y sus archivos en Storage se preservan)
    const dbDeletePromises = [
      supabase.from('ClientsSERVEX_General_Procces').delete().eq('company_name', tenant)
    ];

    // 2. En paralelo con timeout rápido: Notificar al backend de Python (solo cachés RAM de este tenant) y activar warmup
    const backendUrl = process.env.NEXT_PUBLIC_API_URL || 'https://servex-ai-back.onrender.com';
    const backendNotifyPromise = (async () => {
      try {
        await Promise.allSettled([
          fetch(`${backendUrl}/api/v1/cet-ai-engine/clear-session?company_name=${encodeURIComponent(tenant)}&skip_db=1`, { method: 'POST', signal: AbortSignal.timeout(1200) }),
          fetch(`${backendUrl}/api/v1/${encodeURIComponent(tenant)}/clear-session?skip_db=1`, { method: 'POST', signal: AbortSignal.timeout(1200) }),
          fetch(`${backendUrl}/api/v1/${encodeURIComponent(tenant)}/agent/history`, { method: 'DELETE', signal: AbortSignal.timeout(1200) }),
          fetch(`${backendUrl}/api/v1/${encodeURIComponent(tenant)}/agent/warmup`, { method: 'POST', signal: AbortSignal.timeout(1200) }),
        ]);
      } catch (_) {}
    })();

    // Ejecutar borrado de sesión activa y notificación en paralelo asegurando completitud
    await Promise.allSettled([...dbDeletePromises, backendNotifyPromise]);

    // 4. Montar inmediatamente la fila base del tenant/usuario para que su DB NUNCA quede vacía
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
        cleanRow.user_id = tenant.replace('General_Procces_', '');
      }
      await supabase.from('ClientsSERVEX_General_Procces').upsert(cleanRow, { onConflict: 'company_name' });
    } catch (recreateErr) {
      console.warn('Advertencia re-montando registro base en purge:', recreateErr);
    }

    return NextResponse.json({
      status: 'success',
      message: `ClientsSERVEX_General_Procces y datos de ${tenant} purgados exitosamente`,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error('Purge error:', err);
    return NextResponse.json(
      { status: 'error', message: err?.message || 'Error durante la purga' },
      { status: 500 }
    );
  }
}

export async function POST(req) {
  return handlePurge(req);
}

export async function GET(req) {
  return handlePurge(req);
}

export async function DELETE(req) {
  return handlePurge(req);
}
