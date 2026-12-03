'use client';

import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ShieldAlert,
  Database,
  FileSpreadsheet,
  Sparkles,
  Trash2,
  RotateCcw,
  LogOut,
  Loader2,
  X
} from 'lucide-react';
import { supabase, resolveTenantKey } from '@/app/lib/supabaseClient';
import { purgeTenantData, purgeTenantDataBeacon } from './comparePDF/IncertData/components/delete_data';

export default function ExitPipelineModal({
  isOpen,
  onClose,
  exitType = 'exit', // 'exit' | 'reload' | 'signout'
  currentTenant = 'General_Procces',
  onCompleted,
  isDarkMode = true
}) {
  const [mounted, setMounted] = useState(false);
  const [isPurging, setIsPurging] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Cerrar modal con tecla Escape si no está en proceso de purga
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && isOpen && !isPurging) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isPurging, onClose]);

  if (!mounted || !isOpen) return null;

  const handleConfirmAction = async (targetAction) => {
    setIsPurging(true);
    try {
      if (typeof window !== 'undefined') {
        window.__BYPASS_BEFOREUNLOAD__ = true;
      }

      const effectiveTenant = await resolveTenantKey(currentTenant);

      // 1. Enviar beacon de descarga inmediata
      purgeTenantDataBeacon(effectiveTenant);

      // 2. Ejecutar la purga paralela de alta velocidad (aislada al tenant/usuario)
      await purgeTenantData(effectiveTenant);

      if (onCompleted) {
        onCompleted();
      }

      // 3. Ejecutar la acción solicitada inmediatamente sin esperas
      if (targetAction === 'reload') {
        window.location.reload();
      } else if (targetAction === 'signout') {
        try {
          await supabase.auth.signOut();
        } catch {
          // noop
        }
        window.location.href = '/';
      } else {
        window.location.href = '/panel';
      }
    } catch (err) {
      console.error('[SERVEX_AI] Error durante la purga en salida/recarga:', err);
      // Reaseguro: si falló la conexión completa, forzar la acción
      if (targetAction === 'reload') {
        window.location.reload();
      } else {
        window.location.href = '/panel';
      }
    } finally {
      setIsPurging(false);
      onClose();
    }
  };

  const isReload = exitType === 'reload';

  const purgeItems = [
    {
      icon: Database,
      label: 'Sesión activa de catálogo',
      detail: 'Matriz temporal de trabajo y cambios no descargados',
      tag: 'SESSION'
    },
    {
      icon: FileSpreadsheet,
      label: 'Buffers XML / CSV activos',
      detail: 'Estado de comparación y vista previa temporal en curso',
      tag: 'MATRIX'
    },
    {
      icon: Sparkles,
      label: 'Contexto del AI Harness',
      detail: 'Memoria conversacional e historial de deshacer de esta sesión',
      tag: 'HARNESS'
    }
  ];

  return createPortal(
    <div className="fixed inset-0 z-[99999] flex items-center justify-center p-4">
      {/* Backdrop arquitectónico limpio */}
      <div
        className={`absolute inset-0 transition-opacity duration-200 ${
          isDarkMode ? 'bg-black/75 backdrop-blur-sm' : 'bg-zinc-950/35 backdrop-blur-sm'
        }`}
        onClick={() => !isPurging && onClose()}
      />

      {/* Contenedor del Modal — Estilo monocromático rounded-none coherente con Reportes y Auditoría */}
      <div
        role="dialog"
        aria-modal="true"
        className={`relative w-full max-w-[460px] rounded-none border overflow-hidden font-sans z-10 transition-colors ${
          isDarkMode
            ? 'bg-[#09090b] border-white/15 text-zinc-100 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.85)]'
            : 'bg-white border-zinc-300 text-zinc-900 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.16)]'
        }`}
      >
        {/* Top Meta Bar */}
        <div
          className={`px-5 py-2 border-b flex items-center justify-between text-[9.5px] font-mono uppercase tracking-[0.14em] ${
            isDarkMode
              ? 'bg-white/[0.03] border-white/10 text-zinc-400'
              : 'bg-zinc-50 border-zinc-200 text-zinc-500'
          }`}
        >
          <span>SERVEX COPILOT · SESSION CONTROL</span>
          <span
            className={`px-1.5 py-0.5 text-[9px] font-bold tracking-widest border ${
              isDarkMode
                ? 'bg-white text-zinc-950 border-white'
                : 'bg-zinc-950 text-white border-zinc-950'
            }`}
          >
            IRREVERSIBLE
          </span>
        </div>

        {/* Header del modal */}
        <div
          className={`px-5 py-4 border-b flex items-start justify-between gap-3 ${
            isDarkMode ? 'border-white/10 bg-[#09090b]' : 'border-zinc-200 bg-white'
          }`}
        >
          <div className="flex items-start gap-3">
            <div
              className={`w-8 h-8 rounded-none border flex items-center justify-center shrink-0 mt-0.5 ${
                isDarkMode
                  ? 'bg-white/[0.04] border-white/15 text-white'
                  : 'bg-zinc-100 border-zinc-300 text-zinc-900'
              }`}
            >
              {isReload ? <RotateCcw size={15} /> : <AlertTriangle size={15} />}
            </div>
            <div>
              <h2
                className={`text-[13.5px] font-semibold tracking-tight leading-snug ${
                  isDarkMode ? 'text-white' : 'text-zinc-950'
                }`}
              >
                {isReload ? 'Reiniciar Proceso y Purgar Sesión' : 'Descartar Proceso y Salir'}
              </h2>
              <p
                className={`text-[11px] mt-0.5 leading-snug ${
                  isDarkMode ? 'text-zinc-400' : 'text-zinc-500'
                }`}
              >
                {isReload
                  ? 'Confirmación de reinicio y limpieza de sesión activa'
                  : 'Confirmación de salida y descarte de sesión activa'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isPurging}
            onClick={onClose}
            className={`p-1.5 rounded-none border border-transparent transition-colors disabled:opacity-40 cursor-pointer ${
              isDarkMode
                ? 'text-zinc-400 hover:text-white hover:border-white/15 hover:bg-white/[0.04]'
                : 'text-zinc-400 hover:text-zinc-900 hover:border-zinc-200 hover:bg-zinc-50'
            }`}
            title="Cerrar modal"
            aria-label="Cerrar modal"
          >
            <X size={15} />
          </button>
        </div>

        {/* Cuerpo del modal */}
        <div className="px-5 py-4 space-y-4">
          <p
            className={`text-[12.5px] leading-relaxed ${
              isDarkMode ? 'text-zinc-200' : 'text-zinc-800'
            }`}
          >
            {isReload
              ? '¿Confirmas que deseas recargar la página y descartar el proceso actual?'
              : '¿Confirmas que deseas salir del XML Pipeline y descartar el proceso actual?'}
          </p>

          {/* Nota ejecutiva con borde arquitectónico lateral */}
          <div
            className={`border border-l-2 p-3 flex items-start gap-2.5 text-left rounded-none ${
              isDarkMode
                ? 'bg-white/[0.025] border-white/10 border-l-white text-zinc-300'
                : 'bg-zinc-50 border-zinc-200 border-l-zinc-950 text-zinc-700'
            }`}
          >
            <ShieldAlert
              className={`shrink-0 mt-0.5 ${isDarkMode ? 'text-white' : 'text-zinc-900'}`}
              size={14}
            />
            <p className="text-[11.5px] leading-relaxed">
              Los cambios temporales de esta sesión se limpiarán automáticamente. Si deseas trabajar de nuevo sobre este catálogo más adelante,{' '}
              <strong className={isDarkMode ? 'text-white font-semibold' : 'text-zinc-950 font-semibold'}>
                deberás volver a cargar tu archivo XML maestro
              </strong>
              .
            </p>
          </div>

          {/* Tabla/Lista estructurada de elementos incluidos en la limpieza */}
          <div
            className={`rounded-none border ${
              isDarkMode ? 'border-white/10 bg-white/[0.015]' : 'border-zinc-200 bg-white'
            }`}
          >
            <div
              className={`px-3 py-1.5 border-b flex items-center justify-between text-[9.5px] font-mono uppercase tracking-[0.12em] ${
                isDarkMode
                  ? 'border-white/10 bg-white/[0.03] text-zinc-400'
                  : 'border-zinc-200 bg-zinc-50 text-zinc-500'
              }`}
            >
              <span>Alcance de limpieza</span>
              <span>3 módulos</span>
            </div>
            <div className={isDarkMode ? 'divide-y divide-white/10' : 'divide-y divide-zinc-200'}>
              {purgeItems.map((item) => {
                const Icon = item.icon;
                return (
                  <div key={item.tag} className="px-3 py-2.5 flex items-center justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <Icon
                        size={13}
                        className={`shrink-0 mt-0.5 ${isDarkMode ? 'text-zinc-400' : 'text-zinc-500'}`}
                      />
                      <div className="min-w-0">
                        <div
                          className={`text-[11.5px] font-medium leading-tight ${
                            isDarkMode ? 'text-zinc-100' : 'text-zinc-900'
                          }`}
                        >
                          {item.label}
                        </div>
                        <div
                          className={`text-[10.5px] mt-0.5 leading-snug ${
                            isDarkMode ? 'text-zinc-400' : 'text-zinc-500'
                          }`}
                        >
                          {item.detail}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`text-[9px] font-mono uppercase tracking-wider px-1.5 py-0.5 border shrink-0 ${
                        isDarkMode
                          ? 'border-white/10 text-zinc-400 bg-white/[0.02]'
                          : 'border-zinc-200 text-zinc-500 bg-zinc-50'
                      }`}
                    >
                      {item.tag}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer de acciones */}
        <div
          className={`px-5 py-3.5 border-t flex items-center justify-between gap-2 ${
            isDarkMode ? 'bg-white/[0.02] border-white/10' : 'bg-zinc-50 border-zinc-200'
          }`}
        >
          <button
            type="button"
            disabled={isPurging}
            onClick={onClose}
            className={`px-3.5 py-2 text-[11.5px] font-medium rounded-none border transition-colors cursor-pointer disabled:opacity-40 ${
              isDarkMode
                ? 'bg-transparent hover:bg-white/[0.06] text-zinc-300 hover:text-white border-white/15'
                : 'bg-white hover:bg-zinc-100 text-zinc-700 hover:text-zinc-950 border-zinc-300'
            }`}
          >
            Cancelar
          </button>

          <div className="flex items-center gap-2">
            {isReload ? (
              <>
                <button
                  type="button"
                  disabled={isPurging}
                  onClick={() => handleConfirmAction('exit')}
                  className={`px-3 py-2 text-[11.5px] font-medium rounded-none border transition-colors cursor-pointer disabled:opacity-40 flex items-center gap-1.5 ${
                    isDarkMode
                      ? 'bg-white/[0.04] hover:bg-white/[0.09] text-zinc-200 hover:text-white border-white/15'
                      : 'bg-white hover:bg-zinc-100 text-zinc-800 border-zinc-300'
                  }`}
                >
                  <LogOut size={12} />
                  <span>Salir al Panel</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleConfirmAction('reload')}
                  disabled={isPurging}
                  className={`px-4 py-2 text-[11.5px] font-semibold rounded-none border transition-colors disabled:opacity-50 flex items-center gap-2 cursor-pointer ${
                    isDarkMode
                      ? 'bg-white text-zinc-950 hover:bg-zinc-200 border-white'
                      : 'bg-zinc-950 text-white hover:bg-zinc-800 border-zinc-950'
                  }`}
                >
                  {isPurging ? (
                    <>
                      <Loader2 size={13} className="animate-spin" />
                      <span>Purgando sesión...</span>
                    </>
                  ) : (
                    <>
                      <RotateCcw size={13} />
                      <span>Descartar y Recargar</span>
                    </>
                  )}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  disabled={isPurging}
                  onClick={() => handleConfirmAction('signout')}
                  className={`px-3 py-2 text-[11.5px] font-medium rounded-none border transition-colors cursor-pointer disabled:opacity-40 ${
                    isDarkMode
                      ? 'bg-white/[0.04] hover:bg-white/[0.09] text-zinc-200 hover:text-white border-white/15'
                      : 'bg-white hover:bg-zinc-100 text-zinc-800 border-zinc-300'
                  }`}
                >
                  Cerrar Sesión
                </button>
                <button
                  type="button"
                  onClick={() => handleConfirmAction('exit')}
                  disabled={isPurging}
                  className={`px-4 py-2 text-[11.5px] font-semibold rounded-none border transition-colors disabled:opacity-50 flex items-center gap-2 cursor-pointer ${
                    isDarkMode
                      ? 'bg-white text-zinc-950 hover:bg-zinc-200 border-white'
                      : 'bg-zinc-950 text-white hover:bg-zinc-800 border-zinc-950'
                  }`}
                >
                  {isPurging ? (
                    <>
                      <Loader2 size={13} className="animate-spin" />
                      <span>Purgando sesión...</span>
                    </>
                  ) : (
                    <>
                      <Trash2 size={13} />
                      <span>Descartar y Salir</span>
                    </>
                  )}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
