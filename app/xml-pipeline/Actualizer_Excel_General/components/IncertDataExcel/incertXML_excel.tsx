'use client';

import { useState, useRef, useTransition, useEffect, useCallback } from 'react';
import { supabase, upsertGeneralProcessRecord, resolveTenantKey } from '@/app/lib/supabaseClient';
import {
  FileCode,
  Building2,
  CheckCircle2,
  AlertCircle,
  UploadCloud,
  RefreshCw,
  Info,
  DatabaseZap,
  Loader2
} from 'lucide-react';

export default function UploadClientXML({ moduleName }: { moduleName: string }) {
  const [xmlContent, setXmlContent] = useState('');
  const [loading, setLoading] = useState(false);
  const [readingXml, setReadingXml] = useState(false);
  const [xmlFileName, setXmlFileName] = useState('');

  // --- Estado de verificación de columnas existentes en BD ---
  const [checkingExisting, setCheckingExisting] = useState(true);
  const [existingXml, setExistingXml] = useState(false);

  const [message, setMessage] = useState<{ text: string, type: 'success' | 'error' | null }>({ text: '', type: null });
  const [dragActive, setDragActive] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [, startTransition] = useTransition();

  const checkExistingFiles = useCallback(async () => {
    setCheckingExisting(true);
    try {
      const isGeneralProcess = !moduleName || moduleName.startsWith('General_Procces') || moduleName === 'General Process';
      const targetKey = isGeneralProcess ? await resolveTenantKey(moduleName) : moduleName;
      const targetTable = isGeneralProcess ? 'ClientsSERVEX_General_Procces' : `ClientsSERVEX_${moduleName}`;

      const { data, error } = await supabase
        .from(targetTable)
        .select('XM_CET_import')
        .eq('company_name', targetKey)
        .maybeSingle();

      if (error) {
        console.error('Error checking existing files:', error);
        setExistingXml(false);
      } else if (data) {
        const hasXml = !!data.XM_CET_import && String(data.XM_CET_import).trim().length > 0;
        setExistingXml(hasXml);
        if (hasXml) {
          let fname = (data as any)?.xml_name || (data as any)?.file_name || '';
          const rawXml = (data as any)?.xml_raw || (data as any)?.XM_CET_import || '';
          if (!fname && rawXml) {
            const m = String(rawXml).match(/<!--\s*filename:\s*(.*?)\s*-->/i);
            if (m && m[1]) fname = m[1].trim();
            else {
              const m2 = String(rawXml).match(/<Catalog[^>]*\bName=["']([^"']+)["']/i);
              if (m2 && m2[1]) fname = m2[1].endsWith('.xml') ? m2[1] : `${m2[1]}.xml`;
            }
          }
          if (!fname) fname = `${moduleName}.xml`;
          setXmlFileName(fname);
        }
      } else {
        setExistingXml(false);
      }
    } catch (err) {
      console.error('Unexpected error checking existing files:', err);
      setExistingXml(false);
    } finally {
      setCheckingExisting(false);
    }
  }, [moduleName]);

  useEffect(() => {
    checkExistingFiles();
  }, [checkExistingFiles]);

  const readXMLFile = (file: File) => {
    if (!file.name.toLowerCase().endsWith('.xml')) {
      setMessage({ text: 'Only XML files are allowed', type: 'error' });
      return;
    }
    setReadingXml(true);
    setXmlFileName(file.name);
    const reader = new FileReader();
    reader.onload = (e) => {
      startTransition(() => {
        const content = e.target?.result as string;
        setXmlContent(content);
        setMessage({ text: 'XML file loaded successfully', type: 'success' });
        setReadingXml(false);
        handleSave(content, file.name);
      });
    };
    reader.readAsText(file);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault(); e.stopPropagation();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) readXMLFile(file);
  };

  const handleSave = async (rawContent: string, fileNameParam?: string) => {
    setMessage({ text: '', type: null });
    
    if (!rawContent.trim()) {
      setMessage({ text: 'Please upload an XML file to save', type: 'error' });
      return;
    }
    
    setLoading(true);

    try {
      const { data: { user } } = await supabase.auth.getUser();
      const effectiveFileName = fileNameParam || xmlFileName;
      const resolvedTenant = await resolveTenantKey(moduleName);
      const isGeneralProcess = !moduleName || moduleName.startsWith('General_Procces') || moduleName === 'General Process';

      const payload: any = {
        company_name: isGeneralProcess ? resolvedTenant : moduleName
      };
      if (user?.id) {
        payload.user_id = user.id;
      }
      if (effectiveFileName) {
        payload.xml_name = effectiveFileName.replace(/\.xml$/i, '').trim();
        payload.file_name = effectiveFileName;
      }

      // --- OPTIMIZACIÓN SUPABASE STORAGE (catalogs-storage) ---
      let uploadedPublicUrl = '';
      try {
        const cleanName = (effectiveFileName || `${payload.company_name}.xml`).replace(/[^a-zA-Z0-9._-]/g, '_');
        const storageFilePath = `${payload.company_name}/${Date.now()}_${cleanName}`;
        const xmlBlob = new Blob([rawContent], { type: 'application/xml' });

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
        }
      } catch (stgErr) {
        console.warn('⚠️ Error secundario al subir a catalogs-storage:', stgErr);
      }

      if (uploadedPublicUrl && rawContent.length > 300 * 1024) {
        payload.xml_raw = `[STORAGE_URL]: ${uploadedPublicUrl}`;
        payload.XM_CET_import = `[STORAGE_URL]: ${uploadedPublicUrl}`;
      } else {
        payload.xml_raw = rawContent;
        payload.XM_CET_import = rawContent;
      }
      payload.storage_url = uploadedPublicUrl || null;
      payload.xml_actualizer_raw = null;
      payload._forceNewHistoryRow = true;

      const { error } = isGeneralProcess
        ? await upsertGeneralProcessRecord(payload, resolvedTenant)
        : await supabase.from(`ClientsSERVEX_${moduleName}`).upsert(payload, { onConflict: 'company_name' });

      if (error) {
        console.error('Supabase Full Error:', error);
        const errMsg = (error as { message?: string })?.message || String(error);
        setMessage({ text: `DB Error: ${errMsg}`, type: 'error' });
      } else {
        setMessage({ text: 'CET XML successfully stored', type: 'success' });
        setXmlContent('');
        await checkExistingFiles();
      }
    } catch (err: unknown) {
      console.error(err);
      setMessage({ text: 'Unexpected client-side error', type: 'error' });
    } finally {
      setLoading(false);
    }
  };


  const showXmlExistingNotice = existingXml && !xmlContent && !readingXml;

  return (
    <div className="w-full max-w-sm mx-auto flex font-sans text-[#242424] relative bg-transparent p-0">
      <div className="flex-1 flex flex-col gap-3">

        {loading && (
          <div className="fixed inset-0 z-[1001] flex items-center justify-center bg-white/20 backdrop-blur-md animate-in fade-in duration-300 p-4 sm:p-6">
            <div className="bg-white border border-gray-200 shadow-2xl rounded-lg sm:rounded-2xl p-4 sm:p-6 max-w-sm w-full text-center space-y-3 sm:space-y-4 transform animate-in zoom-in-95 duration-200">
              <div className="flex justify-center">
                <div className="relative">
                  <div className="absolute inset-0 bg-[#18181b]/10 rounded-full animate-ping"></div>
                  <div className="relative bg-white border border-gray-100 p-2 sm:p-3 rounded-full shadow-sm">
                    <DatabaseZap className="text-[#18181b] animate-pulse" size={20} />
                  </div>
                </div>
              </div>
              <div className="space-y-1">
                <h3 className="text-xs sm:text-sm font-bold text-gray-800 uppercase tracking-tight">System Base Storage</h3>
                <p className="text-[10px] sm:text-[11px] text-gray-500 font-medium">Module ({moduleName})</p>
              </div>
              <div className="bg-slate-50 border border-slate-200 p-2 sm:p-3 rounded-lg sm:rounded-xl flex items-start gap-2 sm:gap-3 text-left">
                <AlertCircle className="text-slate-600 shrink-0 mt-0.5" size={14} />
                <p className="text-[9px] sm:text-[10px] text-slate-700 leading-tight">
                  <strong>IMPORTANT:</strong> Uploading CET XML to Cloud Database. <strong>Do not close</strong> this window.
                </p>
              </div>
              <div className="flex items-center justify-center gap-2 text-[10px] font-bold text-[#18181b]">
                <Loader2 size={12} className="animate-spin" />
                <span className="uppercase tracking-widest">Saving to Cloud Database...</span>
              </div>
            </div>
          </div>
        )}

        
                <div className="flex flex-col gap-2">
                  <label className="text-xs font-bold text-[#242424]">Target Entity</label>
                  <div className="relative group w-full max-w-xs">
                    <Building2 className="absolute left-3 top-1/2 -translate-y-1/2 text-[#18181b]" size={14} />
                    <input
                      className="w-full text-sm rounded border border-gray-100 bg-gray-50 pl-9 pr-4 py-2 outline-none font-bold text-[#18181b] cursor-default"
                      value={moduleName}
                      readOnly
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3">
                  <div
                    onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
                    onDragLeave={() => setDragActive(false)}
                    onDrop={handleDrop}
                    onClick={() => fileInputRef.current?.click()}
                    className={`border border-dashed rounded-lg p-3 flex flex-col items-center justify-center text-center transition-all cursor-pointer h-32 flex flex-col items-center justify-center
                      ${dragActive ? 'border-[#18181b] bg-[#18181b]/5' : showXmlExistingNotice ? 'border-[#18181b]/40 bg-[#18181b]/5 hover:bg-[#18181b]/10' : 'border-slate-200 bg-slate-50/50 hover:bg-slate-100/60'}`}
                  >
                    {readingXml ? (
                      <RefreshCw className="mx-auto mb-1.5 text-[#18181b] animate-spin" size={20} />
                    ) : checkingExisting ? (
                      <RefreshCw className="mx-auto mb-1.5 text-gray-400 animate-spin" size={20} />
                    ) : showXmlExistingNotice ? (
                      <DatabaseZap className="mx-auto mb-1.5 text-[#18181b]" size={20} />
                    ) : (
                      <UploadCloud className={`mx-auto mb-1.5 ${dragActive ? 'text-[#18181b]' : 'text-gray-400'}`} size={20} />
                    )}
                    <p className={`text-[10px] font-bold ${showXmlExistingNotice ? 'text-[#18181b]' : 'text-[#242424]'}`}>
                      {readingXml
                        ? 'Reading...'
                        : checkingExisting
                          ? 'Checking...'
                          : showXmlExistingNotice
                            ? 'File already exists in DB'
                            : 'Upload XML'}
                    </p>
                    <p className="text-[8px] text-[#9CA3AF] mt-0.5">CET XML File</p>
                    {showXmlExistingNotice && (
                      <p className="text-[9px] text-[#18181b]/80 mt-1 font-medium">Click or drop to replace</p>
                    )}
                    <input ref={fileInputRef} type="file" accept=".xml" className="hidden" onChange={(e) => { const file = e.target.files?.[0]; if (file) readXMLFile(file); }} />
                  </div>
                </div>

                {message.type && (
                  <div className={`p-3 rounded-lg flex items-center gap-3 text-xs font-semibold border-l-4
                    ${message.type === 'success' ? 'bg-[#18181b]/10 border-l-[#18181b] text-[#18181b]' : 'bg-zinc-100 border-l-zinc-950 text-zinc-900'}`}>
                    {message.type === 'success' ? <CheckCircle2 size={16} className="text-[#18181b]" /> : <AlertCircle size={16} />}
                    {message.text}
                  </div>
                )}
                </div>
    </div>
  );
}
