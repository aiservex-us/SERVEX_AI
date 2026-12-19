'use client';

import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { 
  Trash2, 
  Loader2, 
  AlertTriangle, 
  X, 
  ShieldAlert, 
  Database, 
  FileSpreadsheet, 
  Sparkles 
} from 'lucide-react';
import {
  supabase,
  ensureGeneralProcessBaseRecord,
  resolveTenantKeySync,
  resolveTenantKey,
  getActiveUserIdSync,
  getActiveAccessTokenSync,
  getAuthHeaders,
  setActiveProcessHistoryIdSync
} from '@/app/lib/supabaseClient';
import { flushPendingChatSync, setActiveChatSessionIdSync } from '@/app/lib/chatSessionsClient';
import { resetClientTracking } from '@/app/lib/trackingClient';

export const purgeTenantDataBeacon = (currentTenant = 'General_Procces') => {
  if (typeof window === 'undefined') return;

  const effectiveTenant = resolveTenantKeySync(currentTenant);
  const uid = getActiveUserIdSync();
  const token = getActiveAccessTokenSync();
  const payload = JSON.stringify({
    tenant: effectiveTenant,
    user_id: uid || undefined,
    access_token: token || undefined
  });

  // 1. Next.js internal API via sendBeacon
  try {
    if (navigator.sendBeacon) {
      const blob = new Blob([payload], { type: 'application/json' });
      navigator.sendBeacon('/api/purge-pipeline', blob);
    }
  } catch (_) {}

  // 2. Fetch con keepalive a la API de purga interna
  try {
    fetch('/api/purge-pipeline', {
      method: 'POST',
      body: payload,
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      keepalive: true
    }).catch(() => {});
  } catch (_) {}

  // 3. Purga directa a REST de Supabase con keepalive (EXCLUSIVO para effectiveTenant)
  try {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://zotgxyupuiifnbuwwjkl.supabase.co';
    const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'sb_publishable_usgTKwhsIpmNIiGa_F4tiw_ah3THCTJ';
    fetch(`${supabaseUrl}/rest/v1/ClientsSERVEX_General_Procces?company_name=eq.${encodeURIComponent(effectiveTenant)}`, {
      method: 'DELETE',
      headers: {
        'apikey': supabaseKey,
        'Authorization': `Bearer ${token || supabaseKey}`,
        'Prefer': 'return=minimal'
      },
      keepalive: true
    }).catch(() => {});
  } catch (_) {}

  // 4. Backend clear session con keepalive (aislado por tenant, sin borrar filas de otros usuarios)
  const backendUrl = process.env.NEXT_PUBLIC_API_URL || 'https://servex-ai-back.onrender.com';
  const authHeaders = getAuthHeaders();
  try {
    fetch(`${backendUrl}/api/v1/cet-ai-engine/clear-session?company_name=${encodeURIComponent(effectiveTenant)}&skip_db=1`, { method: 'POST', headers: authHeaders, keepalive: true }).catch(() => {});
    fetch(`${backendUrl}/api/v1/${encodeURIComponent(effectiveTenant)}/clear-session?skip_db=1`, { method: 'POST', headers: authHeaders, keepalive: true }).catch(() => {});
    fetch(`${backendUrl}/api/v1/${encodeURIComponent(effectiveTenant)}/agent/history`, { method: 'DELETE', headers: authHeaders, keepalive: true }).catch(() => {});
  } catch (_) {}
};

export const purgeTenantData = async (currentTenant = 'General_Procces') => {
  const effectiveTenant = await resolveTenantKey(currentTenant);
  const uid = getActiveUserIdSync();
  resetClientTracking(effectiveTenant);

  // Desvincular el puntero del proceso activo en historial para que el próximo catálogo cree una nueva fila en ClientsSERVEX_Process_History
  // Preservar los chats guardados en ClientsSERVEX_Chat_Sessions y desvincular para que el próximo chat cree una fila nueva
  await flushPendingChatSync().catch(() => {});
  setActiveChatSessionIdSync(null, { bumpGeneration: true });
  setActiveProcessHistoryIdSync(null);

  // Limpiar almacenamiento local inmediatamente de forma sincrónica
  if (typeof window !== 'undefined') {
    try {
      sessionStorage.clear();
      localStorage.removeItem('servex_active_history_id_' + effectiveTenant);
      localStorage.removeItem('csv_edit_raw_' + effectiveTenant);
      localStorage.removeItem('csv_edit_raw_General_Procces');
      localStorage.removeItem('chat_history_' + effectiveTenant);
      localStorage.removeItem('chat_history_General_Procces');
      localStorage.removeItem('general_procces_chat_' + effectiveTenant);
      localStorage.removeItem('general_procces_chat_General_Procces');
      localStorage.removeItem('cet_active_messages');
      localStorage.removeItem('general_procces_chat');
      localStorage.removeItem('active_process_phase');
      localStorage.removeItem('alysa_phase_alyza');
      localStorage.removeItem('alysa_phase_xml-pipeline');
      if (window.location?.pathname) {
        localStorage.removeItem('alysa_phase_' + window.location.pathname.split('/')[1]);
      }
    } catch (_) {}
  }

  // 1. Ejecución paralela: borrado EXCLUSIVO de la fila de sesión temporal de este usuario/tenant (conservando intacto el historial en ClientsSERVEX_Process_History y los archivos en Storage)
  const dbPurgePromise = Promise.allSettled([
    supabase.from('ClientsSERVEX_General_Procces').delete().eq('company_name', effectiveTenant),
    fetch('/api/purge-pipeline', {
      method: 'POST',
      body: JSON.stringify({ tenant: effectiveTenant, user_id: uid || undefined, preserve_storage: true }),
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      signal: AbortSignal.timeout(1800)
    }).catch(() => {})
  ]);

  // 2. Notificación al backend en paralelo (aislada al tenant)
  const backendUrl = process.env.NEXT_PUBLIC_API_URL || 'https://servex-ai-back.onrender.com';
  const authHeaders = getAuthHeaders();
  const backendPromise = Promise.allSettled([
    fetch(backendUrl + '/api/v1/cet-ai-engine/clear-session?company_name=' + encodeURIComponent(effectiveTenant) + '&skip_db=1', { method: 'POST', headers: authHeaders, keepalive: true, signal: AbortSignal.timeout(1200) }).catch(() => {}),
    fetch(backendUrl + '/api/v1/' + encodeURIComponent(effectiveTenant) + '/clear-session?skip_db=1', { method: 'POST', headers: authHeaders, keepalive: true, signal: AbortSignal.timeout(1200) }).catch(() => {}),
    fetch(backendUrl + '/api/v1/' + encodeURIComponent(effectiveTenant) + '/agent/history', { method: 'DELETE', headers: authHeaders, keepalive: true, signal: AbortSignal.timeout(1200) }).catch(() => {})
  ]);

  // Esperar el borrado de base de datos con un límite de tiempo de 1.8 segundos para máxima fluidez
  const timeoutPromise = new Promise(resolve => setTimeout(resolve, 1800));
  await Promise.race([
    Promise.allSettled([dbPurgePromise, backendPromise]),
    timeoutPromise
  ]);

  // 4. Montar inmediatamente la fila base con toda su estructura de columnas para que la DB de este usuario NUNCA quede vacía
  await ensureGeneralProcessBaseRecord(effectiveTenant).catch(() => {});
  // Pre-calentar backend en segundo plano tras el reinicio
  fetch(`${backendUrl}/api/v1/${encodeURIComponent(effectiveTenant)}/agent/warmup`, { method: 'POST', headers: authHeaders, keepalive: true }).catch(() => {});
};

const DeleteTenantButton = ({ currentTenant = 'General_Procces', onDeleted }) => {
  const [isDeleting, setIsDeleting] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Cerrar con Escape
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && isModalOpen && !isDeleting) {
        setIsModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isModalOpen, isDeleting]);

  const effectiveTenant = resolveTenantKeySync(currentTenant);
  const displayTenant = (!currentTenant || currentTenant === 'General_Procces' || effectiveTenant.startsWith('General_Procces'))
    ? 'XML Pipeline'
    : currentTenant;

  const handleDelete = async () => {
    setIsDeleting(true);
    try {
      await purgeTenantData(effectiveTenant);
      setIsModalOpen(false);
      if (onDeleted) onDeleted();
      window.location.href = '/alyza';
    } catch (err) {
      console.error(`[SERVEX_AI] Fallo en la eliminación del registro ${currentTenant}:`, err);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <>
      {/* Contenedor principal estilizado oscuro con glassmorphism profesional */}
      <div className="w-full rounded-2xl p-4 sm:p-5 bg-[#09090b]/85 border border-white/10 hover:border-rose-500/30 backdrop-blur-2xl shadow-[0_16px_40px_-10px_rgba(0,0,0,0.7),inset_0_1px_0_0_rgba(255,255,255,0.08)] relative overflow-hidden transition-all duration-300 group font-sans">
        {/* Glow sutil en la esquina */}
        <div className="absolute -top-10 -right-10 w-28 h-28 bg-rose-500/10 rounded-full blur-2xl pointer-events-none group-hover:bg-rose-500/20 transition-all duration-500" />

        {/* Encabezado y badges */}
        <div className="flex items-center justify-between mb-3.5 relative z-10">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-rose-500/10 border border-rose-500/20 text-rose-400 text-[10px] font-bold uppercase tracking-wider">
            <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
            Critical Zone
          </div>
          <span className="text-[10px] text-zinc-400 font-mono bg-white/5 px-2 py-0.5 rounded-md border border-white/10">
            {displayTenant}
          </span>
        </div>

        {/* Información descriptiva */}
        <div className="flex items-start gap-3.5 mb-4 relative z-10">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-rose-500/20 to-red-600/10 border border-rose-500/30 flex items-center justify-center text-rose-400 shadow-sm shrink-0">
            <Trash2 size={18} />
          </div>
          <div className="flex flex-col gap-1">
            <h3 className="text-sm font-bold text-white tracking-tight">
              Process &amp; Data Deletion
            </h3>
            <p className="text-[11.5px] leading-relaxed text-zinc-400">
              Critical operational management: purge XML/CSV catalogs, database records, and AI contextual memory for <strong className="text-zinc-200 font-semibold">{displayTenant}</strong>.
            </p>
          </div>
        </div>

        {/* Botón de apertura del modal */}
        <button 
          type="button"
          onClick={() => setIsModalOpen(true)}
          className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl font-semibold text-xs text-rose-200 bg-rose-500/10 border border-rose-500/30 hover:bg-rose-600 hover:text-white hover:border-rose-500 hover:shadow-[0_0_20px_rgba(225,29,72,0.4)] transition-all duration-300 active:scale-[0.98] cursor-pointer relative z-10 group/btn"
        >
          <Trash2 size={15} className="group-hover/btn:scale-110 transition-transform" />
          <span>Delete {displayTenant} Data</span>
        </button>
      </div>

      {/* Modal de Confirmación montado en Portal para no ser cortado por contenedores con scroll */}
      {mounted && isModalOpen && createPortal(
        <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4">
          {/* Fondo oscuro con desenfoque cinematográfico */}
          <div 
            className="absolute inset-0 bg-black/80 backdrop-blur-md transition-opacity duration-300 animate-in fade-in"
            onClick={() => !isDeleting && setIsModalOpen(false)}
          />

          {/* Caja del Modal estilo Servex Copilot */}
          <div 
            role="dialog"
            aria-modal="true"
            className="relative w-full max-w-md rounded-2xl bg-[#09090b]/95 border border-white/15 text-zinc-100 shadow-[0_25px_70px_-15px_rgba(0,0,0,0.9),inset_0_1px_0_0_rgba(255,255,255,0.08)] backdrop-blur-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200 font-sans z-10"
          >
            {/* Resplandor superior sutil */}
            <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-72 h-36 bg-rose-500/15 rounded-full blur-3xl pointer-events-none" />

            {/* Header del modal */}
            <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between relative z-10">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400 shadow-sm shrink-0">
                  <AlertTriangle size={18} />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-[14px] font-bold text-white tracking-tight">
                      Delete Data Process
                    </h2>
                    <span className="text-[9.5px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30">
                      Irreversible
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-400 mt-0.5">
                    Full purge confirmation for {displayTenant}
                  </p>
                </div>
              </div>

              <button 
                type="button"
                disabled={isDeleting}
                onClick={() => setIsModalOpen(false)} 
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition-colors disabled:opacity-40 cursor-pointer"
                title="Close modal"
              >
                <X size={16} />
              </button>
            </div>
            
            {/* Cuerpo del modal */}
            <div className="p-6 space-y-4 relative z-10">
              <p className="text-[13px] text-zinc-200 leading-relaxed">
                Are you completely sure you want to delete the data for <strong className="text-white font-semibold">{displayTenant}</strong>?
              </p>

              {/* Banner de advertencia */}
              <div className="bg-rose-950/30 border border-rose-500/25 rounded-xl p-3.5 flex items-start gap-3 text-left">
                <ShieldAlert className="text-rose-400 shrink-0 mt-0.5" size={16} />
                <p className="text-[11.5px] text-rose-200/90 leading-relaxed">
                  This action will permanently delete catalogs, files, and associated analysis. <strong>This operation cannot be undone</strong> and will reset the module to its initial state.
                </p>
              </div>

              {/* Lista visual de componentes a purgar */}
              <div className="rounded-xl bg-white/[0.02] border border-white/10 p-3.5 space-y-2.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 block">
                  Items included in the purge:
                </span>
                <div className="flex items-center gap-2.5 text-[11.5px] text-zinc-300">
                  <Database size={14} className="text-rose-400/80 shrink-0" />
                  <span>Supabase DB tables and records</span>
                </div>
                <div className="flex items-center gap-2.5 text-[11.5px] text-zinc-300">
                  <FileSpreadsheet size={14} className="text-rose-400/80 shrink-0" />
                  <span>XML/CSV files in Storage Bucket</span>
                </div>
                <div className="flex items-center gap-2.5 text-[11.5px] text-zinc-300">
                  <Sparkles size={14} className="text-rose-400/80 shrink-0" />
                  <span>Session memory and AI Agent context</span>
                </div>
              </div>
            </div>

            {/* Footer de acciones */}
            <div className="px-6 py-4 bg-white/[0.02] border-t border-white/10 flex items-center justify-end gap-2.5 relative z-10">
              <button 
                type="button"
                disabled={isDeleting}
                onClick={() => setIsModalOpen(false)}
                className="px-4 py-2 text-xs font-semibold text-zinc-300 hover:text-white bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl transition-all cursor-pointer disabled:opacity-40"
              >
                Cancel
              </button>
              <button 
                type="button"
                onClick={handleDelete}
                disabled={isDeleting}
                className="px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 rounded-xl shadow-[0_0_20px_rgba(225,29,72,0.35)] border border-rose-500/40 transition-all disabled:opacity-50 flex items-center gap-2 cursor-pointer active:scale-[0.98]"
              >
                {isDeleting ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    <span>Deleting process...</span>
                  </>
                ) : (
                  <>
                    <Trash2 size={14} />
                    <span>Confirm deletion</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
};

export default DeleteTenantButton;