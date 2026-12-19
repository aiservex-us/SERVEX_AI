'use client';
import { supabase, resolveStorageContent, getActiveTenantKey } from '@/app/lib/supabaseClient';
import React, { useState, useEffect } from 'react';
import { X, RefreshCw, Zap, Database, Activity, PlusCircle, MinusCircle, Search, AlertCircle, Play } from 'lucide-react';


export default function CETComparator() {
  const [loading, setLoading] = useState(true);
  const [isComputing, setIsComputing] = useState(false);
  const [hasAttempted, setHasAttempted] = useState(false);
  const [activeRecord, setActiveRecord] = useState(null);
  const [reportData, setReportData] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  
  const [modalConfig, setModalConfig] = useState({ isOpen: false, type: 'alert', title: '', message: '', onConfirm: null, isError: false });

  const showAlert = (message, title="Notification", isError=false) => {
    setModalConfig({ isOpen: true, type: 'alert', title, message, onConfirm: null, isError });
  };

  const showConfirm = (message, onConfirm, title="Confirmation") => {
    setModalConfig({ isOpen: true, type: 'confirm', title, message, onConfirm, isError: false });
  };

  const closeModal = () => setModalConfig({ ...modalConfig, isOpen: false });

  const calculatePercentage = (oldVal, newVal) => {
    const oldNum = parseFloat(oldVal);
    const newNum = parseFloat(newVal);
    if (isNaN(oldNum) || isNaN(newNum) || oldNum === 0) return null;
    const diff = ((newNum - oldNum) / Math.abs(oldNum)) * 100;
    return diff.toFixed(1) + '%';
  };

  const fetchRecord = async () => {
    setLoading(true);
    const tenantKey = await getActiveTenantKey();
    const { data, error } = await supabase
      .from('ClientsSERVEX_General_Procces')
      .select('id, company_name, xml_actualizer_raw, XM_CET_import, Anormals_raw, created_at')
      .eq('company_name', tenantKey)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      console.error("Error fetching record:", error);
    } else if (data) {
      setActiveRecord(data);
      if (data.Anormals_raw) {
        try {
          const parsed = JSON.parse(data.Anormals_raw);
          setReportData(parsed);
        } catch (e) {
          console.error("Failed to parse Anormals_raw:", e);
        }
      }
    }
    setLoading(false);
  };

  useEffect(() => {
    fetchRecord();
  }, []);

  useEffect(() => {
    if (activeRecord && !reportData && !isComputing && !hasAttempted) {
      if (activeRecord.xml_actualizer_raw && activeRecord.XM_CET_import) {
         setHasAttempted(true);
         computeComparison();
      }
    }
  }, [activeRecord, reportData, isComputing, hasAttempted]);


  const parseXMLToMap = (xmlString) => {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlString, 'text/xml');
    const parserError = doc.querySelector('parsererror');
    if (parserError) throw new Error('Invalid XML');

    const getDirectChild = (node, localName) => {
      const children = node?.children || node?.childNodes || [];
      for (let i = 0; i < children.length; i++) {
        const ch = children[i];
        if (ch && ch.nodeType === 1 && (ch.localName || ch.nodeName) === localName) {
          return ch;
        }
      }
      return null;
    };

    const getDirectChildren = (node, localName) => {
      const out = [];
      const children = node?.children || node?.childNodes || [];
      for (let i = 0; i < children.length; i++) {
        const ch = children[i];
        if (ch && ch.nodeType === 1 && (ch.localName || ch.nodeName) === localName) {
          out.push(ch);
        }
      }
      return out;
    };

    const getDirectCode = (node) => {
      const ch = getDirectChild(node, 'Code');
      if (ch) return ch.textContent?.trim() || '';
      return (node?.getElementsByTagName('Code')[0]?.textContent || '').trim();
    };

    const getDirectDesc = (node) => {
      const ch = getDirectChild(node, 'Description');
      if (ch) return ch.textContent?.trim() || '';
      const wrap = getDirectChild(node, 'Descriptions');
      if (wrap) return getDirectChild(wrap, 'Description')?.textContent?.trim() || '';
      return '';
    };

    const getDirectFeatureOptions = (fNode) => {
      const direct = getDirectChildren(fNode, 'Option');
      const wrap = getDirectChild(fNode, 'Options');
      return wrap ? direct.concat(getDirectChildren(wrap, 'Option')) : direct;
    };

    const globalFeatures = Array.from(doc.getElementsByTagName("Feature"));
    const featureListMap = new Map();
    for (const f of globalFeatures) {
      const fCode = getDirectCode(f);
      if (fCode) {
        const low = fCode.toLowerCase();
        if (!featureListMap.has(low)) featureListMap.set(low, []);
        featureListMap.get(low).push(f);
      }
    }

    const resolveProductFeatures = (pNode) => {
      const visitedCodes = new Set();
      const visitedNodes = new Set();
      const resolved = [];

      const walkNode = (fNode) => {
        if (!fNode || visitedNodes.has(fNode)) return;
        visitedNodes.add(fNode);
        resolved.push(fNode);

        const subRefs = Array.from(fNode.getElementsByTagName("FeatureRef"));
        for (const sr of subRefs) {
          const sc = (sr.textContent || "").trim().toLowerCase();
          if (sc) walkCode(sc);
        }
        const inlineFeats = Array.from(fNode.getElementsByTagName("Feature"));
        for (const inf of inlineFeats) walkNode(inf);
      };

      const walkCode = (lowCode) => {
        if (!lowCode || visitedCodes.has(lowCode)) return;
        visitedCodes.add(lowCode);
        const fNodes = featureListMap.get(lowCode) || [];
        for (const fn of fNodes) walkNode(fn);
      };

      const directRefs = Array.from(pNode.getElementsByTagName("FeatureRef"));
      for (const r of directRefs) {
        const rc = (r.textContent || "").trim().toLowerCase();
        if (rc) walkCode(rc);
      }
      const directInline = Array.from(pNode.getElementsByTagName("Feature"));
      for (const inf of directInline) walkNode(inf);

      return resolved;
    };

    const products = Array.from(doc.getElementsByTagName('Product'));
    const productMap = new Map();

    for (const p of products) {
      const code = getDirectCode(p);
      if (!code) continue;

      const priceNode = getDirectChild(p, 'Price') || p.getElementsByTagName('Price')[0];
      const priceValEl = priceNode ? (getDirectChild(priceNode, 'Value') || priceNode.getElementsByTagName('Value')[0]) : null;
      const basePrice = priceValEl ? parseFloat(priceValEl.textContent || "0") : 0;

      const optionPrices = {};
      const reachableFeatures = resolveProductFeatures(p);

      for (const featureNode of reachableFeatures) {
        const options = getDirectFeatureOptions(featureNode);
        for (const opt of options) {
          const optCode = getDirectCode(opt);
          if (optCode !== "C" && optCode !== "P") {
            const optDesc = getDirectDesc(opt) || optCode;
            const optPriceNode = getDirectChild(opt, "OptionPrice");
            const optPriceVal = optPriceNode
              ? (getDirectChild(optPriceNode, "Value") || optPriceNode.getElementsByTagName("Value")[0])
              : null;
            const optPrice = optPriceVal ? parseFloat(optPriceVal.textContent || "0") : 0;
            if (optDesc && optPrice > 0) {
              if (optionPrices[optDesc] === undefined || optPrice > optionPrices[optDesc]) {
                optionPrices[optDesc] = optPrice;
              }
            }
          }
        }
      }

      productMap.set(code, {
        basePrice,
        optionPrices
      });
    }

    return productMap;
  };

  const computeComparison = async () => {
    if (!activeRecord) return;
    if (!activeRecord.xml_actualizer_raw) {
      showAlert("Baseline XML (xml_actualizer_raw) not found.", "Missing Data", true);
      return;
    }
    if (!activeRecord.XM_CET_import) {
      showAlert("Modified XML (XM_CET_import) not found.", "Missing Data", true);
      return;
    }

    setIsComputing(true);
    

    try {
      // Simulate slight delay for massive XMLs so UI doesn't completely freeze without feedback
      await new Promise(resolve => setTimeout(resolve, 100)); 

      const rawBase = await resolveStorageContent(activeRecord.xml_actualizer_raw);
      const rawMod = await resolveStorageContent(activeRecord.XM_CET_import);
      const baseMap = parseXMLToMap(rawBase);
      const modMap = parseXMLToMap(rawMod);

      const listPriceChanges = [];
      const optionPriceChanges = [];
      const newModels = [];
      const deletedModels = [];

      // Check additions and price changes
      for (const [sku, modData] of modMap.entries()) {
        const baseData = baseMap.get(sku);
        if (!baseData) {
          newModels.push(sku);
        } else {
          // Compare Base Price
          if (modData.basePrice !== baseData.basePrice) {
            listPriceChanges.push({
              model_id: sku,
              column_name: "List Price",
              old_value: `$${baseData.basePrice}`,
              new_value: `$${modData.basePrice}`,
              financial_impact: calculatePercentage(baseData.basePrice, modData.basePrice)
            });
          }

          // Compare Option Prices
          for (const [optCode, modPrice] of Object.entries(modData.optionPrices)) {
            const basePrice = baseData.optionPrices[optCode] || 0;
            if (modPrice !== basePrice) {
              optionPriceChanges.push({
                model_id: sku,
                column_name: optCode,
                old_value: `$${basePrice}`,
                new_value: `$${modPrice}`,
                financial_impact: calculatePercentage(basePrice, modPrice)
              });
            }
          }

          // Check if option was deleted (present in base, not in mod)
          for (const [optCode, basePrice] of Object.entries(baseData.optionPrices)) {
            if (modData.optionPrices[optCode] === undefined && basePrice > 0) {
              optionPriceChanges.push({
                model_id: sku,
                column_name: optCode,
                old_value: `$${basePrice}`,
                new_value: `$0`,
                financial_impact: "-100.0%"
              });
            }
          }
        }
      }

      // Check deletions
      for (const sku of baseMap.keys()) {
        if (!modMap.has(sku)) {
          deletedModels.push(sku);
        }
      }

      const reportPayload = {
        summary: {
          new_models_list: newModels,
          deleted_models_list: deletedModels,
          new_models_detected_count: newModels.length,
          deleted_models_detected_count: deletedModels.length
        },
        detected_changes: [...listPriceChanges, ...optionPriceChanges]
      };

      // Guardar en Supabase (Anormals_raw)
      
      
      const { error: updateError } = await supabase
        .from('ClientsSERVEX_General_Procces')
        .update({ Anormals_raw: JSON.stringify(reportPayload) })
        .eq('id', activeRecord.id);

      if (updateError) throw updateError;

      setReportData(reportPayload);
      

    } catch (err) {
      console.error(err);
      alert(`Error during comparison: ${err.message}`);
    } finally {
      setIsComputing(false);
    }
  };

  const listPriceChanges = reportData?.detected_changes?.filter(c => c.column_name === 'List Price') || [];
  const optionPriceChanges = reportData?.detected_changes?.filter(c => c.column_name !== 'List Price') || [];
  const summaryRaw = reportData?.summary;

  const filteredListPriceChanges = listPriceChanges.filter(c => 
    (c.model_id || '').toLowerCase().includes(searchTerm.toLowerCase()) || 
    (c.old_value || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
    (c.new_value || '').toLowerCase().includes(searchTerm.toLowerCase())
  );

  const filteredOptionPriceChanges = optionPriceChanges.filter(c => 
    (c.model_id || '').toLowerCase().includes(searchTerm.toLowerCase()) || 
    (c.column_name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
    (c.old_value || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
    (c.new_value || '').toLowerCase().includes(searchTerm.toLowerCase())
  );

  if (loading) return (
    <div className="flex items-center justify-center h-[80vh] min-h-[80vh] bg-transparent text-xs font-semibold text-zinc-400 font-sans">
      <div className="flex items-center gap-2">
        <div className="w-4 h-4 border-2 border-white/60 border-t-transparent rounded-full animate-spin"></div>
        Initializing CET Configurator context...
      </div>
    </div>
  );

  return (
    <div className="min-h-[85vh] bg-transparent p-2 sm:p-4 text-zinc-100 font-sans antialiased relative">
      
      <div className="w-full max-w-[90vw] mx-auto">
        
        {/* Header Principal */}
        <div className="mb-6 rounded-2xl p-6 sm:p-8 border border-white/10 bg-[#09090b]/85 backdrop-blur-2xl flex flex-col items-center justify-center text-center shadow-[0_20px_50px_rgba(0,0,0,0.8),inset_0_1px_0_0_rgba(255,255,255,0.08)] relative overflow-hidden">
           <div className="absolute top-[-50%] right-[-10%] w-[40%] h-[200%] rotate-[15deg] bg-gradient-to-b from-white/5 to-transparent pointer-events-none" />

           <h1 className="text-xl sm:text-2xl font-bold text-white tracking-wide relative z-10">
            CET Matrix Comparator: <span className="font-semibold text-zinc-300">General Process</span>
           </h1>
           <p className="text-xs text-zinc-400 mt-2 font-normal tracking-wider uppercase relative z-10">
             1-to-1 analysis between Software Baseline (xml_actualizer_raw) & CET Modified Output (XM_CET_import)
           </p>
        </div>

        {!reportData ? (
          <div className="flex flex-col items-center justify-center min-h-[40vh] bg-white/[0.02] border border-white/10 rounded-2xl p-8 text-center">
            {isComputing ? (
              <>
                <RefreshCw size={32} className="text-white mb-3 animate-spin" />
                <p className="text-sm font-semibold text-white">Computing Deltas...</p>
                <p className="text-xs text-zinc-400 mt-1">Analyzing the XML DOMs, please wait...</p>
              </>
            ) : (
              <>
                <AlertCircle size={32} className="text-zinc-500 mb-3" />
                <p className="text-sm font-semibold text-white">No data found for comparison.</p>
                <p className="text-xs text-zinc-400 mt-1">Make sure both XML baseline and CET export are uploaded.</p>
              </>
            )}
          </div>
        ) : (
          <>
            {/* Data Map / Information Section */}
            <div className="mb-6 grid grid-cols-1 md:grid-cols-3 gap-4 w-full">
              <div className="bg-[#09090b]/80 backdrop-blur-xl p-4 rounded-xl border border-white/10 shadow-[0_4px_20px_rgba(0,0,0,0.5)] flex flex-col gap-2 hover:border-white/20 transition-all relative overflow-hidden group">
                 <div className="absolute top-0 right-0 w-16 h-16 bg-gradient-to-bl from-white/10 to-transparent rounded-bl-full pointer-events-none group-hover:scale-110 transition-transform duration-500" />
                 <div className="flex items-center gap-2 text-white">
                    <Zap size={16} className="text-zinc-300" />
                    <h3 className="font-semibold text-[13px] tracking-tight">List Price Variations</h3>
                 </div>
                 <p className="text-[11.5px] text-zinc-400 leading-relaxed font-normal">
                   Monitors manual overrides to the base list price of each SKU injected directly in CET Designer.
                 </p>
              </div>
              <div className="bg-[#09090b]/80 backdrop-blur-xl p-4 rounded-xl border border-white/10 shadow-[0_4px_20px_rgba(0,0,0,0.5)] flex flex-col gap-2 hover:border-white/20 transition-all relative overflow-hidden group">
                 <div className="absolute top-0 right-0 w-16 h-16 bg-gradient-to-bl from-white/10 to-transparent rounded-bl-full pointer-events-none group-hover:scale-110 transition-transform duration-500" />
                 <div className="flex items-center gap-2 text-white">
                    <Database size={16} className="text-zinc-300" />
                    <h3 className="font-semibold text-[13px] tracking-tight">Option Price Variations</h3>
                 </div>
                 <p className="text-[11.5px] text-zinc-400 leading-relaxed font-normal">
                   Tracks modifications to feature options, prices, or newly cloned attributes configured in CET Designer.
                 </p>
              </div>
              <div className="bg-[#09090b]/80 backdrop-blur-xl p-4 rounded-xl border border-white/10 shadow-[0_4px_20px_rgba(0,0,0,0.5)] flex flex-col gap-2 hover:border-white/20 transition-all relative overflow-hidden group">
                 <div className="absolute top-0 right-0 w-16 h-16 bg-gradient-to-bl from-white/10 to-transparent rounded-bl-full pointer-events-none group-hover:scale-110 transition-transform duration-500" />
                 <div className="flex items-center gap-2 text-white">
                    <Activity size={16} className="text-zinc-300" />
                    <h3 className="font-semibold text-[13px] tracking-tight">Additions & Deletions</h3>
                 </div>
                 <p className="text-[11.5px] text-zinc-400 leading-relaxed font-normal">
                   Identifies newly inserted models and deleted nodes from the source catalog within the CET environment.
                 </p>
              </div>
            </div>

            <div className="flex flex-col gap-6 w-full">

              {/* Module 1 - List Price Variations */}
              <div className="bg-[#09090b]/85 backdrop-blur-2xl rounded-2xl border border-white/10 shadow-[0_20px_50px_rgba(0,0,0,0.8),inset_0_1px_0_0_rgba(255,255,255,0.08)] overflow-hidden flex flex-col w-full">
                <div className="px-4 py-3 bg-white/[0.03] border-b border-white/10 flex items-center gap-2">
                  <Zap size={16} className="text-zinc-300" />
                  <h2 className="text-sm font-bold text-white">List Price Variations ({filteredListPriceChanges.length})</h2>
                </div>
                <div className="w-full flex flex-col p-4 gap-4">
                  <div className="px-3 py-2 bg-white/[0.03] border border-white/10 rounded-xl flex items-center gap-2">
                     <Search size={14} className="text-zinc-400" />
                     <input 
                       type="text" 
                       placeholder="Filter List Prices..." 
                       value={searchTerm}
                       onChange={(e) => setSearchTerm(e.target.value)}
                       className="w-full md:w-1/3 text-xs bg-white/5 border border-white/10 rounded-lg px-3 py-1.5 text-white placeholder:text-zinc-500 focus:outline-none focus:ring-1 focus:ring-white/20 focus:border-white/30 transition-all"
                     />
                  </div>
                  <div className="w-full overflow-x-auto max-h-[420px] overflow-y-auto custom-scrollbar">
                    <table className="table-fixed border-collapse text-left text-xs w-full">
                      <thead className="bg-[#121215]/95 sticky top-0 z-[1] backdrop-blur-sm shadow-sm border-b border-white/10">
                        <tr>
                          {['#', 'Model ID', 'Column', 'Original Value', 'New Value', '% Diff'].map(h => (
                            <th key={h} className="px-4 py-2.5 text-[10px] font-bold text-zinc-400 border-b border-white/10 uppercase tracking-wider">
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5 bg-transparent">
                        {filteredListPriceChanges.map((c, i) => {
                          const diffNum = parseFloat(c.financial_impact || '0');
                          return (
                            <tr key={i} className="hover:bg-white/[0.04] transition-colors">
                              <td className="px-4 py-2.5 text-[10px] text-zinc-500 font-mono">{i + 1}</td>
                              <td className="px-4 py-2.5 font-mono font-bold text-white">{c.model_id}</td>
                              <td className="px-4 py-2.5 text-zinc-300 text-[11px]">{c.column_name}</td>
                              <td className="px-4 py-2.5 text-zinc-500 line-through decoration-zinc-600 font-mono">{c.old_value}</td>
                              <td className="px-4 py-2.5 font-semibold text-white font-mono">{c.new_value}</td>
                              <td className="px-4 py-2.5">
                                 <span className="text-[10px] font-semibold px-2 py-0.5 rounded border font-mono bg-white/10 text-white border-white/20">
                                   {c.financial_impact || 'N/A'}
                                 </span>
                              </td>
                            </tr>
                          );
                        })}
                        {filteredListPriceChanges.length === 0 && (
                          <tr>
                            <td colSpan={6} className="text-center py-12">
                              <div className="flex flex-col items-center justify-center">
                                <div className="w-10 h-10 rounded-full bg-white/5 flex items-center justify-center mb-3 border border-white/10">
                                  <Zap size={16} className="text-zinc-500" />
                                </div>
                                <p className="text-xs text-zinc-500">No List Price variations detected between XMLs.</p>
                              </div>
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              {/* Module 2 - Option Price Variations */}
              <div className="bg-[#09090b]/85 backdrop-blur-2xl rounded-2xl border border-white/10 shadow-[0_20px_50px_rgba(0,0,0,0.8),inset_0_1px_0_0_rgba(255,255,255,0.08)] overflow-hidden flex flex-col w-full">
                <div className="px-4 py-3 bg-white/[0.03] border-b border-white/10 flex items-center gap-2">
                  <Database size={16} className="text-zinc-300" />
                  <h2 className="text-sm font-bold text-white">Option Price Variations ({filteredOptionPriceChanges.length})</h2>
                </div>
                <div className="w-full flex flex-col p-4 gap-4">
                  <div className="px-3 py-2 bg-white/[0.03] border border-white/10 rounded-xl flex items-center gap-2">
                     <Search size={14} className="text-zinc-400" />
                     <input 
                       type="text" 
                       placeholder="Filter Option Prices..." 
                       value={searchTerm}
                       onChange={(e) => setSearchTerm(e.target.value)}
                       className="w-full md:w-1/3 text-xs bg-white/5 border border-white/10 rounded-lg px-3 py-1.5 text-white placeholder:text-zinc-500 focus:outline-none focus:ring-1 focus:ring-white/20 focus:border-white/30 transition-all"
                     />
                  </div>
                  <div className="w-full overflow-x-auto max-h-[420px] overflow-y-auto custom-scrollbar">
                    <table className="table-fixed border-collapse text-left text-xs w-full">
                      <thead className="bg-[#121215]/95 sticky top-0 z-[1] backdrop-blur-sm shadow-sm border-b border-white/10">
                        <tr>
                          {['#', 'Model ID', 'Option Element', 'Baseline Value', 'CET Value', '% Diff'].map(h => (
                            <th key={h} className="px-4 py-2.5 text-[10px] font-bold text-zinc-400 border-b border-white/10 uppercase tracking-wider">
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5 bg-transparent">
                        {filteredOptionPriceChanges.map((c, i) => {
                          const diffNum = parseFloat(c.financial_impact || '0');
                          return (
                            <tr key={i} className="hover:bg-white/[0.04] transition-colors">
                              <td className="px-4 py-2.5 text-[10px] text-zinc-500 font-mono">{i + 1}</td>
                              <td className="px-4 py-2.5 font-mono font-bold text-white">{c.model_id}</td>
                              <td className="px-4 py-2.5 text-zinc-300 font-semibold text-[11px]">{c.column_name}</td>
                              <td className="px-4 py-2.5 text-zinc-500 line-through decoration-zinc-600 font-mono">{c.old_value}</td>
                              <td className="px-4 py-2.5 font-semibold text-white font-mono">{c.new_value}</td>
                              <td className="px-4 py-2.5">
                                 <span className="text-[10px] font-semibold px-2 py-0.5 rounded border font-mono bg-white/10 text-white border-white/20">
                                   {c.financial_impact || 'N/A'}
                                 </span>
                              </td>
                            </tr>
                          );
                        })}
                        {filteredOptionPriceChanges.length === 0 && (
                          <tr>
                            <td colSpan={6} className="text-center py-12">
                              <div className="flex flex-col items-center justify-center">
                                <div className="w-10 h-10 rounded-full bg-white/5 flex items-center justify-center mb-3 border border-white/10">
                                  <Database size={16} className="text-zinc-500" />
                                </div>
                                <p className="text-xs text-zinc-500">No Option Price variations detected between XMLs.</p>
                              </div>
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              {/* Module 3 - Inventory Flux (News vs Deleteds) */}
              <div className="bg-[#09090b]/85 backdrop-blur-2xl rounded-2xl border border-white/10 shadow-[0_20px_50px_rgba(0,0,0,0.8),inset_0_1px_0_0_rgba(255,255,255,0.08)] overflow-hidden flex flex-col w-full">
                <div className="px-4 py-3 bg-white/[0.03] border-b border-white/10 flex items-center gap-2">
                  <Activity size={16} className="text-zinc-300" />
                  <h2 className="text-sm font-bold text-white">Additions and Deletions ({ (summaryRaw?.new_models_detected_count || 0) + (summaryRaw?.deleted_models_detected_count || 0) })</h2>
                </div>
                <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-6 bg-transparent">
                  
                  {/* Columna New Models */}
                  <div className="bg-white/[0.02] border border-white/10 rounded-xl overflow-hidden">
                    <div className="bg-white/[0.03] px-4 py-2.5 border-b border-white/10 flex items-center gap-2">
                      <PlusCircle size={16} className="text-zinc-300" />
                      <span className="text-[11px] font-bold text-zinc-200 uppercase tracking-wider">New Models in CET</span>
                    </div>
                    <div className="p-3 max-h-[400px] overflow-y-auto space-y-1 custom-scrollbar">
                      {summaryRaw?.new_models_list && summaryRaw.new_models_list.length > 0 ? (
                        summaryRaw.new_models_list.map((model, idx) => (
                          <div key={idx} className="py-2 px-3 flex items-center justify-between font-mono text-xs rounded-lg hover:bg-white/5 border border-transparent hover:border-white/10 transition-colors">
                            <span className="text-zinc-200 font-semibold">{model}</span>
                            <span className="text-[10px] text-zinc-200 bg-white/10 border border-white/20 px-2 py-0.5 rounded-full font-sans font-semibold">New SKU</span>
                          </div>
                        ))
                      ) : (
                        <div className="flex flex-col items-center justify-center py-8 text-center">
                          <div className="w-10 h-10 rounded-full bg-white/5 flex items-center justify-center mb-2 border border-white/10">
                            <PlusCircle size={16} className="text-zinc-500" />
                          </div>
                          <p className="text-xs text-zinc-500">No new models detected.</p>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Columna Deleted Models */}
                  <div className="bg-white/[0.02] border border-white/10 rounded-xl overflow-hidden">
                    <div className="bg-white/[0.03] px-4 py-2.5 border-b border-white/10 flex items-center gap-2">
                      <MinusCircle size={16} className="text-zinc-300" />
                      <span className="text-[11px] font-bold text-zinc-200 uppercase tracking-wider">Models Removed in CET</span>
                    </div>
                    <div className="p-3 max-h-[400px] overflow-y-auto space-y-1 custom-scrollbar">
                      {summaryRaw?.deleted_models_list && summaryRaw.deleted_models_list.length > 0 ? (
                        summaryRaw.deleted_models_list.map((model, idx) => (
                          <div key={idx} className="py-2 px-3 flex items-center justify-between font-mono text-xs rounded-lg hover:bg-white/5 border border-transparent hover:border-white/10 transition-colors">
                            <span className="text-zinc-400 font-medium line-through decoration-zinc-600">{model}</span>
                            <span className="text-[10px] text-zinc-400 bg-white/5 border border-white/10 px-2 py-0.5 rounded-full font-sans font-medium">Discontinued</span>
                          </div>
                        ))
                      ) : (
                        <div className="flex flex-col items-center justify-center py-8 text-center">
                          <div className="w-10 h-10 rounded-full bg-white/5 flex items-center justify-center mb-2 border border-white/10">
                            <MinusCircle size={16} className="text-zinc-500" />
                          </div>
                          <p className="text-xs text-zinc-500">No removed models detected.</p>
                        </div>
                      )}
                    </div>
                  </div>

                </div>
              </div>

            </div>
          </>
        )}
      </div>

      {modalConfig.isOpen && (
        <div className="fixed inset-0 z-[999] flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            onClick={closeModal}
          />
          <div className="relative bg-[#09090b]/90 backdrop-blur-2xl w-[440px] rounded-2xl shadow-2xl border border-white/15 animate-in fade-in zoom-in duration-200 text-zinc-100 overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
              <span className="text-[14px] font-bold text-white">{modalConfig.title}</span>
              <button onClick={closeModal} className="text-zinc-400 hover:text-white transition-colors">
                <X size={18} />
              </button>
            </div>
            <div className="px-8 py-6 flex gap-4">
              <div className="p-2 h-fit rounded-full shrink-0 bg-white/10 text-white">
                <AlertCircle size={22} className="currentColor" />
              </div>
              <div className="flex-1 mt-1">
                <p className="text-[13px] text-zinc-300 leading-relaxed font-normal">
                  {modalConfig.message}
                </p>
              </div>
            </div>
            <div className="px-6 py-4 bg-white/[0.02] flex justify-end gap-2 rounded-b-2xl border-t border-white/10">
              {modalConfig.type === 'confirm' ? (
                <>
                  <button onClick={closeModal} className="px-4 py-1.5 text-[12px] font-semibold text-zinc-300 bg-white/5 border border-white/10 rounded-lg hover:bg-white/10 transition-all">
                    Cancel
                  </button>
                  <button onClick={() => { closeModal(); if (modalConfig.onConfirm) modalConfig.onConfirm(); }} className="px-4 py-1.5 text-[12px] font-semibold text-zinc-950 bg-white rounded-lg hover:bg-zinc-200 transition-all shadow-md">
                    Confirm and apply
                  </button>
                </>
              ) : (
                <button onClick={closeModal} className="px-4 py-1.5 text-[12px] font-semibold text-zinc-300 bg-white/5 border border-white/10 rounded-lg hover:bg-white/10 transition-all">
                  Close
                </button>
              )}
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
