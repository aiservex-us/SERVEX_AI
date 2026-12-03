'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { supabase, getActiveTenantKeySync, getActiveTenantKey } from '../../lib/supabaseClient.js';
import { X, AlertCircle } from 'lucide-react';
import CriticalExcelModal from '../../components/CriticalExcelModal.jsx';

import MenuLateral from './components/menuLateral.jsx';
import AIReporting from './components/presentation_excel.jsx';
import IncertData from './components/IncertDataExcel/Incert_data_excel.jsx';
import XMLResultsGeneral from './components/XML_Results_General.jsx';
import CETComparator from './components/CET_Comparator.jsx';
import CSVFinalResultsGeneral from './components/CSV_Final_Results_General.jsx';


import ExitPipelineModal from '../Actualizer_XML_General/components/ExitPipelineModal.jsx';
import { purgeTenantData, purgeTenantDataBeacon } from '../Actualizer_XML_General/components/comparePDF/IncertData/components/delete_data';

export default function ExcelActualizer() {
  const [active, setActive] = useState('reporting');
  const [collapsed, setCollapsed] = useState(true);
  const [showExitModal, setShowExitModal] = useState(false);
  const [exitActionType, setExitActionType] = useState('exit');
  const [isMobileScreen, setIsMobileScreen] = useState(false);
  const [activeTenant, setActiveTenant] = useState(() => getActiveTenantKeySync());

  const router = useRouter();

  useEffect(() => {
    getActiveTenantKey().then((tKey) => setActiveTenant(tKey)).catch(() => {});
  }, []);

  /* 🔒 PROTECCIÓN DE RUTA DEL MÓDULO (Temporalmente comentada para desarrollo local)
  useEffect(() => {
    const checkDelegation = async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) {
          window.location.href = '/xml-pipeline';
          return;
        }
        
        const apiURL = process.env.NEXT_PUBLIC_API_URL || 'https://servex-ai-back.onrender.com';
        const res = await fetch(`${apiURL}/api/v1/General_Procces`);
        const responseData = await res.json();
        
        if (responseData.status === 'error' || !res.ok) {
          console.warn('Delegation check returned an error, bypassing redirect:', responseData);
          return;
        }

        if (!responseData.locked || (responseData.data && responseData.data.user_id !== user.id)) {
          window.location.href = '/xml-pipeline';
        }
      } catch (err) {
        console.error('Delegation check failed', err);
      }
    };
    checkDelegation();
  }, []);
  */

  useEffect(() => {
    const checkMobile = () => {
      setIsMobileScreen(window.innerWidth < 700);
    };
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  // Nota: El refresco de página NO purga ni reinicia la sesión; solo el botón "Descartar y Salir" del modal ejecuta la purga.

  // Bloqueo del botón ATRÁS (←) del navegador SOLO después de estabilizar el login OAuth y la hidratación inicial
  useEffect(() => {
    const mountedAt = Date.now();
    let isGuardArmed = false;
    let armTimer = null;

    const hasOAuthParams = () => {
      try {
        const hash = window.location.hash || '';
        const search = window.location.search || '';
        return /(?:access_token|refresh_token|provider_token|token_type)=|[?&]code=/.test(`${hash}${search}`);
      } catch (_) {
        return false;
      }
    };

    const armSentinel = () => {
      if (hasOAuthParams()) {
        armTimer = setTimeout(armSentinel, 400);
        return;
      }
      try {
        const cleanUrl = `${window.location.pathname}${window.location.search}`;
        if (!window.history.state?.isPipelineGuard) {
          window.history.pushState(
            { ...(window.history.state || {}), isPipelineGuard: true },
            '',
            cleanUrl
          );
        }
        isGuardArmed = true;
      } catch (_) {}
    };

    armTimer = setTimeout(armSentinel, 1200);

    const handlePopState = () => {
      if (typeof window !== 'undefined' && window.__BYPASS_BEFOREUNLOAD__) {
        return;
      }
      if (!isGuardArmed || Date.now() - mountedAt < 1800 || hasOAuthParams()) {
        return;
      }

      try {
        const cleanUrl = `${window.location.pathname}${window.location.search}`;
        window.history.pushState(
          { ...(window.history.state || {}), isPipelineGuard: true },
          '',
          cleanUrl
        );
      } catch (_) {}

      setExitActionType('exit');
      setShowExitModal(true);
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      if (armTimer) clearTimeout(armTimer);
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);
    
  const renderContent = () => {
    switch (active) {
      case 'reporting': return <AIReporting />;
      case 'incert_delete': return <IncertData moduleName={activeTenant} />;
      case 'xml_results': return <XMLResultsGeneral />;
      case 'cet_comparator': return <CETComparator />;
      case 'csv_final': return <CSVFinalResultsGeneral />;

      default:
        return <div className="p-6 text-gray-500">View under construction</div>;
    }
  };

  return (
    <div className="w-full h-screen overflow-hidden bg-white font-sans flex flex-col m-0 p-0 min-h-0 relative">
      <CriticalExcelModal xmlRoute="/xml-pipeline/Actualizer_XML_General" />

      <ExitPipelineModal
        isOpen={showExitModal}
        onClose={() => setShowExitModal(false)}
        exitType={exitActionType}
        currentTenant={activeTenant}
      />

      <main className="w-full h-full p-0 m-0 flex relative overflow-hidden flex-1 min-h-0">
        <MenuLateral
          active={active}
          setActive={setActive}
          collapsed={collapsed}
          setCollapsed={setCollapsed}
        />
        {/* CONTENEDOR SPLIT */}
        <div className="flex flex-1 h-full w-full min-w-0 p-2 gap-2 bg-slate-50">
          
          {/* Lado Izquierdo: Contenido Principal */}
          <div className={`relative group transition-all duration-300 ease-in-out h-full w-full`}>
            <div className="absolute -inset-1 blur opacity-10 group-hover:opacity-20 transition duration-1000"></div>
            <div className="relative bg-white border border-slate-200 rounded-2xl shadow-xl shadow-slate-200/50 w-full h-full overflow-hidden flex flex-col">
              
              

              <div className="flex-1 w-full relative overflow-y-auto">
                <div className="p-1 w-full h-full">
                  {renderContent()}
                </div>
              </div>
            </div>
          </div>

          
          
        </div>
      </main>
    </div>
  );
}
