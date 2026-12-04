'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  LogOut,
  Sparkles,
  LayoutGrid,
  Sun,
  Moon,
  PanelLeftOpen,
  PanelLeftClose,
  SquarePen,
  MessageSquare,
  Search,
  Pin,
  Pencil,
  Trash2,
  MoreHorizontal,
  X,
  Check,
  FileCode2,
  Menu
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';

// Conversaciones de demostración (solo capa Frontend; listas para conectar al backend multi-usuario/multi-catálogo)
const INITIAL_DEMO_CONVERSATIONS = [
  {
    id: 'conv-1',
    title: 'Actualización de precios +8% sillas',
    catalogName: 'LESRO_2026.xml',
    group: 'Hoy',
    updatedLabel: 'Hace 12 min',
    pinned: true
  },
  {
    id: 'conv-2',
    title: 'Auditoría recargos Felt Glide (-FG)',
    catalogName: 'WBS_Storage_P1.xml',
    group: 'Hoy',
    updatedLabel: 'Hace 1 h',
    pinned: false
  },
  {
    id: 'conv-3',
    title: 'Comparación matriz Excel vs XML',
    catalogName: 'Teknion_Seating.xml',
    group: 'Últimos 7 días',
    updatedLabel: 'Ayer',
    pinned: false
  },
  {
    id: 'conv-4',
    title: 'Revisión modelos nuevos serie CHR14',
    catalogName: 'WBO_Lounge.xml',
    group: 'Últimos 7 días',
    updatedLabel: 'Hace 3 días',
    pinned: false
  },
  {
    id: 'conv-5',
    title: 'Validación anomalías List Price $0',
    catalogName: 'WBT_Tables.xml',
    group: 'Anteriores',
    updatedLabel: 'Hace 2 sem',
    pinned: false
  }
];

// Componente SidebarNavItem: soporta modo colapsado (icono + tooltip tutorial) y modo expandido (botón completo estilo Gemini)
const SidebarNavItem = ({
  icon,
  active,
  onClick,
  hideOnMobile,
  title,
  shortLabel,
  stepNumber,
  tagline,
  description,
  tip,
  isDarkMode = true,
  isDanger = false,
  isExpanded = false,
  isPrimaryAction = false
}) => {
  const [isHovered, setIsHovered] = useState(false);

  return (
    <div
      className={`relative flex items-center ${isExpanded ? 'w-full' : 'justify-center w-full'}`}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      <button
        type="button"
        onClick={onClick}
        aria-label={title}
        className={`
          ${hideOnMobile ? 'hidden md:flex' : 'flex'}
          ${isExpanded ? 'w-full h-10 px-3 justify-start gap-3' : 'w-10 h-10 justify-center'}
          shrink-0 items-center rounded-lg cursor-pointer transition-all duration-200 relative group border
          ${isPrimaryAction
            ? isDarkMode
              ? 'bg-white/10 text-white border-white/15 hover:bg-white/18 hover:border-white/25 font-medium'
              : 'bg-[#18181b]/8 text-[#18181b] border-[#18181b]/15 hover:bg-[#18181b]/14 hover:border-[#18181b]/25 font-medium'
            : active
              ? isDarkMode
                ? 'bg-white text-zinc-950 font-semibold border-white shadow-[0_0_20px_rgba(255,255,255,0.18)]'
                : 'bg-[#18181b] text-white font-semibold border-[#18181b] shadow-[0_4px_16px_rgba(24,24,27,0.18)]'
              : isDanger
                ? isDarkMode
                  ? 'text-zinc-400 border-transparent hover:text-rose-400 hover:border-rose-500/25 hover:bg-rose-500/10'
                  : 'text-slate-500 border-transparent hover:text-rose-600 hover:border-rose-500/25 hover:bg-rose-500/10'
                : isDarkMode
                  ? 'text-zinc-400 border-transparent hover:text-white hover:bg-white/10 hover:border-white/15'
                  : 'text-slate-600 border-transparent hover:text-[#18181b] hover:bg-[#18181b]/5 hover:border-[#18181b]/15'}
        `}
      >
        {active && !isPrimaryAction && (
          <>
            {/* Indicador Desktop lineal de precisión en el borde izquierdo */}
            <div
              className={`hidden md:block absolute ${isExpanded ? 'left-0 top-2 bottom-2' : '-left-2 top-0 bottom-0'} w-[3px] rounded-full ${
                isDarkMode
                  ? 'bg-white shadow-[0_0_8px_rgba(255,255,255,0.8)]'
                  : 'bg-[#18181b] shadow-[0_0_8px_rgba(0,0,0,0.3)]'
              }`}
            />
            {/* Indicador Mobile lineal arriba */}
            <div className={`md:hidden absolute top-0 left-1/2 -translate-x-1/2 w-7 h-[2px] rounded-full ${isDarkMode ? 'bg-white' : 'bg-[#18181b]'}`} />
          </>
        )}

        <span className="shrink-0 flex items-center justify-center">{icon}</span>

        {isExpanded && (
          <div className="flex items-center justify-between flex-1 min-w-0 gap-2">
            <span className="text-[12.5px] tracking-tight truncate">
              {shortLabel || title}
            </span>
            {tagline && !isPrimaryAction && (
              <span
                className={`text-[9px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded shrink-0 ${
                  active
                    ? isDarkMode
                      ? 'bg-zinc-950/15 text-zinc-900'
                      : 'bg-white/20 text-white'
                    : isDarkMode
                      ? 'bg-white/5 text-zinc-500'
                      : 'bg-black/5 text-slate-500'
                }`}
              >
                {tagline}
              </span>
            )}
          </div>
        )}
      </button>

      {/* Ventana flotante Tutorial en Hover (Solo cuando el menú está colapsado en Desktop) */}
      <AnimatePresence>
        {!isExpanded && isHovered && description && (
          <motion.div
            initial={{ opacity: 0, x: -8, scale: 0.98 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: -6, scale: 0.98 }}
            transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
            className={`
              hidden md:flex flex-col absolute left-full ml-3.5 top-1/2 -translate-y-1/2
              w-[275px] ${
                isDarkMode
                  ? 'bg-[#09090b]/95 border-white/15 text-zinc-100 shadow-[0_20px_50px_rgba(0,0,0,0.85),inset_0_1px_0_0_rgba(255,255,255,0.12)]'
                  : 'bg-white/95 border-[#18181b]/15 text-[#18181b] shadow-[0_20px_50px_rgba(0,0,0,0.1)]'
              } backdrop-blur-2xl rounded-xl p-4
              border z-[300] pointer-events-none text-left
            `}
          >
            <div
              className={`absolute -left-[5px] top-1/2 -translate-y-1/2 w-2.5 h-2.5 ${
                isDarkMode ? 'bg-[#09090b] border-white/15' : 'bg-white border-[#18181b]/15'
              } border-l border-b rotate-45`}
            />

            <div className="flex items-center justify-between gap-2 mb-2 relative z-10">
              <span
                className={`text-[9px] font-bold tracking-widest uppercase px-2 py-0.5 rounded-md ${
                  isDarkMode
                    ? 'bg-white/10 text-zinc-200 border-white/20'
                    : 'bg-[#18181b]/10 text-[#18181b] border-[#18181b]/20'
                } border flex items-center gap-1.5`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${isDarkMode ? 'bg-white' : 'bg-[#18181b]'} animate-pulse`} />
                {stepNumber || 'GUIDE'}
              </span>
              {tagline && (
                <span className={`text-[9px] font-semibold tracking-widest ${isDarkMode ? 'text-zinc-400' : 'text-slate-400'} uppercase`}>
                  {tagline}
                </span>
              )}
            </div>

            <h4 className={`text-[13px] font-bold ${isDarkMode ? 'text-white' : 'text-[#18181b]'} tracking-tight leading-snug relative z-10`}>
              {title}
            </h4>

            <p className={`text-[11.5px] ${isDarkMode ? 'text-zinc-300' : 'text-slate-600'} leading-relaxed mt-1.5 font-normal relative z-10`}>
              {description}
            </p>

            {tip && (
              <div
                className={`mt-3 pt-2 border-t ${
                  isDarkMode ? 'border-white/10 text-zinc-200' : 'border-[#18181b]/10 text-[#18181b]'
                } flex items-center justify-between text-[10.5px] font-semibold relative z-10`}
              >
                <span>{tip}</span>
                <span className={`${isDarkMode ? 'text-zinc-400' : 'text-slate-400'} font-bold font-mono`}>→</span>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

// Componente vectorial del logotipo GLYNNE (Ecosistema)
const GlynneLogo = ({ className = 'w-full h-full text-white', ...props }) => (
  <svg
    viewBox="0 0 2048 2048"
    fill="currentColor"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    {...props}
  >
    <g transform="translate(0,2048) scale(0.1,-0.1)">
      {/* Marco exterior con ventana interior recortada */}
      <path d="M2050 10292 l0 -8529 2458 -6 c1351 -4 3231 -11 4177 -17 946 -5 2748 -14 4005 -20 1257 -5 2537 -12 2845 -15 308 -3 1085 -8 1728 -11 l1167 -7 0 8532 0 8531 -727 0 c-648 0 -1775 5 -5358 25 -577 3 -1959 10 -3070 15 -1111 6 -2893 15 -3960 20 -1067 6 -2238 10 -2602 10 l-663 0 0 -8528z m4645 7888 c1644 -9 6108 -31 9610 -48 l1430 -7 3 -7898 2 -7897 -152 0 c-669 1 -5444 23 -7523 35 -1413 8 -3564 17 -4780 20 -1215 3 -2283 8 -2372 11 l-163 6 0 7900 0 7900 1078 -6 c592 -4 1883 -11 2867 -16z" />
      {/* Letra G */}
      <path d="M5695 17109 c-328 -31 -621 -112 -900 -249 -260 -126 -477 -282 -685 -490 -424 -425 -707 -987 -805 -1595 -26 -165 -36 -308 -36 -500 0 -359 41 -632 142 -941 211 -649 660 -1212 1241 -1556 731 -432 1717 -466 2501 -85 700 340 1150 891 1324 1623 l28 119 0 583 0 583 -1275 0 -1275 1 0 -479 1 -478 637 -3 637 -2 0 -39 c0 -80 -22 -198 -54 -294 -123 -362 -476 -634 -925 -712 -108 -19 -313 -19 -421 0 -167 29 -348 105 -500 208 -112 77 -302 272 -387 397 -164 244 -260 498 -299 795 -22 165 -14 483 16 645 65 352 206 647 434 902 248 279 544 424 901 441 287 14 559 -61 800 -220 115 -77 304 -261 400 -391 33 -45 63 -81 67 -82 6 0 715 767 800 866 17 20 15 23 -71 120 -427 478 -1032 771 -1721 833 -133 13 -444 12 -575 0z" />
      {/* Letra L */}
      <path d="M9065 17008 c-3 -7 -4 -1246 -3 -2753 l3 -2740 1573 -3 1572 -2 0 550 0 550 -945 0 -945 0 -2 2203 -3 2202 -623 3 c-493 2 -624 0 -627 -10z" />
      {/* Letra Y */}
      <path d="M12254 17004 c5 -14 766 -1154 1653 -2476 l373 -556 0 -1231 0 -1231 625 0 625 0 0 1233 0 1234 298 444 c794 1184 1732 2589 1732 2594 0 3 -337 5 -748 5 l-749 0 -68 -102 c-73 -109 -891 -1356 -1014 -1545 -40 -62 -74 -113 -76 -113 -2 0 -154 231 -338 513 -185 281 -443 676 -575 877 l-239 365 -753 3 c-679 2 -752 1 -746 -14z" />
      {/* Letra N superior */}
      <path d="M3510 8493 c0 -984 -1 -2161 -1 -2618 l-2 -830 599 0 599 0 5 1625 5 1625 49 -75 c27 -41 230 -356 451 -700 423 -657 665 -1034 1244 -1933 l353 -547 601 2 602 3 0 2615 0 2615 -600 0 -600 0 0 -1618 c0 -1073 -3 -1616 -10 -1614 -13 4 -329 492 -1545 2387 -288 448 -530 823 -538 833 -14 16 -56 17 -614 17 l-598 0 0 -1787z" />
      {/* Letra N inferior */}
      <path d="M8770 7660 l0 -2620 600 0 600 0 0 1625 c0 914 4 1625 9 1625 4 0 95 -136 202 -302 169 -265 1282 -1997 1735 -2701 l159 -247 600 2 600 3 0 2615 0 2615 -592 2 -593 2 0 -1620 c0 -1486 -1 -1620 -16 -1617 -14 3 -608 920 -1599 2467 -148 232 -321 500 -383 596 l-114 175 -604 0 -604 0 0 -2620z" />
      {/* Letra E */}
      <path d="M14055 10272 c-3 -3 -5 -1181 -5 -2619 l0 -2613 1500 0 1500 0 0 525 0 525 -905 0 -905 0 0 525 0 525 870 0 870 0 -2 523 -3 522 -867 3 -868 2 0 520 0 520 904 0 c498 0 906 3 908 8 2 4 2 240 0 524 l-2 517 -1495 -1 c-822 0 -1497 -3 -1500 -6z" />
    </g>
  </svg>
);

export default function MenuLateral({
  active,
  setActive,
  onExit,
  isDarkMode = true,
  onToggleTheme,
  // Props opcionales futuras para conectar persistencia multi-usuario/multi-catálogo sin tocar la UI
  conversations: externalConversations = null,
  activeConversationId: externalActiveConvId = null,
  isLoadingConversations = false,
  isAuthenticated = null,
  onSelectConversation = null,
  onNewChat = null,
  onDeleteConversation = null,
  onRenameConversation = null,
  onPinConversation = null
}) {
  const router = useRouter();

  // Estado desplegable del menú lateral (estilo Gemini) con persistencia ligera en localStorage
  const [isExpanded, setIsExpanded] = useState(false);
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);

  // Estado local Frontend de conversaciones guardadas (fallback si aún no se pasan props de backend)
  const [localConversations, setLocalConversations] = useState(INITIAL_DEMO_CONVERSATIONS);
  const [localActiveConvId, setLocalActiveConvId] = useState('conv-1');

  // Búsqueda rápida y edición inline de conversaciones
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [openMenuConvId, setOpenMenuConvId] = useState(null);
  const [editingConvId, setEditingConvId] = useState(null);
  const [editingTitle, setEditingTitle] = useState('');
  const editInputRef = useRef(null);

  const conversations = externalConversations || localConversations;
  const activeConvId = externalActiveConvId !== null ? externalActiveConvId : localActiveConvId;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const saved = localStorage.getItem('servex_sidebar_expanded');
      if (saved === 'true') setIsExpanded(true);
    } catch (_) {}
  }, []);

  useEffect(() => {
    if (editingConvId && editInputRef.current) {
      editInputRef.current.focus();
      editInputRef.current.select();
    }
  }, [editingConvId]);

  useEffect(() => {
    if (!openMenuConvId) return undefined;
    const closeMenu = () => setOpenMenuConvId(null);
    window.addEventListener('click', closeMenu);
    return () => window.removeEventListener('click', closeMenu);
  }, [openMenuConvId]);

  const toggleExpanded = () => {
    setIsExpanded((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('servex_sidebar_expanded', String(next));
      } catch (_) {}
      if (!next) {
        setShowSearch(false);
        setSearchQuery('');
        setOpenMenuConvId(null);
        setEditingConvId(null);
      }
      return next;
    });
  };

  const isCatalogsActive =
    active === 'process_grid' ||
    active === 'xml_results' ||
    active === 'catalog_editor' ||
    active === 'xml_viewer' ||
    active === 'xml_actualizer_viewer';

  const handleNewChatClick = () => {
    if (onNewChat) {
      onNewChat();
    } else {
      const newId = `conv-${Date.now()}`;
      const newConv = {
        id: newId,
        title: 'Nueva conversación con Alysa',
        catalogName: null,
        group: 'Hoy',
        updatedLabel: 'Ahora',
        pinned: false
      };
      setLocalConversations((prev) => [newConv, ...prev]);
      setLocalActiveConvId(newId);
    }
    setActive('reporting');
    setIsMobileDrawerOpen(false);
  };

  const handleSelectConv = (conv) => {
    if (editingConvId === conv.id) return;
    if (onSelectConversation) {
      onSelectConversation(conv);
    } else {
      setLocalActiveConvId(conv.id);
    }
    setActive('reporting');
    setIsMobileDrawerOpen(false);
  };

  const handleTogglePin = (conv, e) => {
    e.stopPropagation();
    setOpenMenuConvId(null);
    if (onPinConversation) {
      onPinConversation(conv.id, !conv.pinned);
    } else {
      setLocalConversations((prev) =>
        prev.map((c) => (c.id === conv.id ? { ...c, pinned: !c.pinned } : c))
      );
    }
  };

  const handleStartRename = (conv, e) => {
    e.stopPropagation();
    setOpenMenuConvId(null);
    setEditingConvId(conv.id);
    setEditingTitle(conv.title || '');
  };

  const handleCommitRename = (convId) => {
    const clean = editingTitle.trim();
    if (clean) {
      if (onRenameConversation) {
        onRenameConversation(convId, clean);
      } else {
        setLocalConversations((prev) =>
          prev.map((c) => (c.id === convId ? { ...c, title: clean } : c))
        );
      }
    }
    setEditingConvId(null);
    setEditingTitle('');
  };

  const handleDeleteConv = (convId, e) => {
    e.stopPropagation();
    setOpenMenuConvId(null);
    if (onDeleteConversation) {
      onDeleteConversation(convId);
    } else {
      setLocalConversations((prev) => prev.filter((c) => c.id !== convId));
      if (localActiveConvId === convId) {
        setLocalActiveConvId(null);
      }
    }
  };

  // Agrupación estilo Gemini: Fijados -> Hoy -> Últimos 7 días -> Anteriores
  const groupedConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = conversations.filter((c) => {
      if (!q) return true;
      return (
        String(c.title || '').toLowerCase().includes(q) ||
        String(c.catalogName || '').toLowerCase().includes(q)
      );
    });

    const pinned = filtered.filter((c) => c.pinned);
    const rest = filtered.filter((c) => !c.pinned);

    const groups = [];
    if (pinned.length > 0) {
      groups.push({ label: 'Fijados', items: pinned });
    }
    const order = ['Hoy', 'Últimos 7 días', 'Anteriores'];
    order.forEach((grp) => {
      const items = rest.filter((c) => (c.group || 'Anteriores') === grp);
      if (items.length > 0) {
        groups.push({ label: grp, items });
      }
    });
    const other = rest.filter((c) => !order.includes(c.group || 'Anteriores'));
    if (other.length > 0) {
      groups.push({ label: 'Recientes', items: other });
    }
    return groups;
  }, [conversations, searchQuery]);

  // Bloque reutilizable de lista de conversaciones (usado en Desktop expandido y en Mobile Drawer)
  const renderConversationsSection = () => (
    <div className="flex-1 min-h-0 flex flex-col w-full mt-3 overflow-hidden">
      {/* Encabezado de sección + buscador rápido */}
      <div className="flex items-center justify-between px-3 mb-1.5 shrink-0">
        <span
          className={`text-[10px] font-mono font-semibold uppercase tracking-[0.14em] ${
            isDarkMode ? 'text-zinc-500' : 'text-slate-400'
          }`}
        >
          Recientes
        </span>
        <button
          type="button"
          onClick={() => {
            setShowSearch((prev) => !prev);
            if (showSearch) setSearchQuery('');
          }}
          title="Buscar conversaciones"
          className={`p-1 rounded-md transition-colors cursor-pointer ${
            showSearch
              ? isDarkMode
                ? 'bg-white/15 text-white'
                : 'bg-[#18181b]/10 text-[#18181b]'
              : isDarkMode
                ? 'text-zinc-500 hover:text-white hover:bg-white/10'
                : 'text-slate-400 hover:text-[#18181b] hover:bg-black/5'
          }`}
        >
          {showSearch ? <X size={13} /> : <Search size={13} />}
        </button>
      </div>

      {/* Campo de búsqueda colapsable */}
      <AnimatePresence initial={false}>
        {showSearch && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="px-2.5 mb-2 overflow-hidden shrink-0"
          >
            <div
              className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border ${
                isDarkMode
                  ? 'bg-white/[0.04] border-white/10 text-zinc-200 focus-within:border-white/25'
                  : 'bg-black/[0.03] border-[#18181b]/10 text-[#18181b] focus-within:border-[#18181b]/30'
              }`}
            >
              <Search size={12} className={isDarkMode ? 'text-zinc-500 shrink-0' : 'text-slate-400 shrink-0'} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filtrar chat o catálogo..."
                className="w-full bg-transparent text-[11.5px] outline-none placeholder:text-zinc-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="text-zinc-500 hover:text-white cursor-pointer"
                >
                  <X size={11} />
                </button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Lista scrollable de chats agrupados */}
      <div className="flex-1 overflow-y-auto hide-scrollbar px-2 space-y-3 pb-2">
        {isAuthenticated === false ? (
          <div className="px-2.5 py-4 text-center space-y-2.5">
            <p className={`text-[11.5px] leading-relaxed ${isDarkMode ? 'text-zinc-400' : 'text-slate-500'}`}>
              Inicia sesión con tu cuenta para guardar y consultar tus conversaciones en Supabase.
            </p>
            <button
              type="button"
              onClick={() => router.push('/login')}
              className={`w-full py-1.5 px-3 rounded-lg text-[11.5px] font-medium transition-colors cursor-pointer border ${
                isDarkMode
                  ? 'bg-white/[0.08] hover:bg-white/[0.14] text-white border-white/15'
                  : 'bg-[#18181b] hover:bg-[#18181b]/90 text-white border-[#18181b]'
              }`}
            >
              Iniciar sesión
            </button>
          </div>
        ) : isLoadingConversations ? (
          <div className="px-2 py-3 space-y-2">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className={`h-9 rounded-lg animate-pulse ${
                  isDarkMode ? 'bg-white/[0.06]' : 'bg-black/[0.05]'
                }`}
              />
            ))}
          </div>
        ) : groupedConversations.length === 0 ? (
          <div className="px-2 py-6 text-center">
            <p className={`text-[11.5px] ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`}>
              {searchQuery ? 'Sin coincidencias para tu búsqueda.' : 'Aún no hay conversaciones guardadas.'}
            </p>
          </div>
        ) : (
          groupedConversations.map((grp) => (
            <div key={grp.label} className="space-y-0.5">
              <div className="px-2 pt-1 pb-1 flex items-center gap-1.5">
                {grp.label === 'Fijados' && (
                  <Pin size={10} className={isDarkMode ? 'text-zinc-500' : 'text-slate-400'} />
                )}
                <span
                  className={`text-[9.5px] font-mono uppercase tracking-widest ${
                    isDarkMode ? 'text-zinc-500' : 'text-slate-400'
                  }`}
                >
                  {grp.label}
                </span>
              </div>

              {grp.items.map((conv) => {
                const isSelected = active === 'reporting' && activeConvId === conv.id;
                const isEditing = editingConvId === conv.id;
                const isMenuOpen = openMenuConvId === conv.id;

                return (
                  <div
                    key={conv.id}
                    onClick={() => handleSelectConv(conv)}
                    className={`group/item relative flex items-center gap-2.5 px-2.5 py-2 rounded-lg cursor-pointer transition-all duration-150 border ${
                      isSelected
                        ? isDarkMode
                          ? 'bg-white/[0.11] text-white border-white/15'
                          : 'bg-[#18181b]/[0.08] text-[#18181b] border-[#18181b]/15'
                        : isDarkMode
                          ? 'text-zinc-400 border-transparent hover:bg-white/[0.06] hover:text-zinc-100'
                          : 'text-slate-600 border-transparent hover:bg-[#18181b]/[0.04] hover:text-[#18181b]'
                    }`}
                  >
                    <MessageSquare
                      size={13}
                      className={`shrink-0 ${
                        isSelected
                          ? isDarkMode
                            ? 'text-white'
                            : 'text-[#18181b]'
                          : isDarkMode
                            ? 'text-zinc-500 group-hover/item:text-zinc-300'
                            : 'text-slate-400 group-hover/item:text-slate-700'
                      }`}
                    />

                    <div className="flex-1 min-w-0">
                      {isEditing ? (
                        <div
                          className="flex items-center gap-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            ref={editInputRef}
                            type="text"
                            value={editingTitle}
                            onChange={(e) => setEditingTitle(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleCommitRename(conv.id);
                              if (e.key === 'Escape') {
                                setEditingConvId(null);
                                setEditingTitle('');
                              }
                            }}
                            onBlur={() => handleCommitRename(conv.id)}
                            className={`w-full text-[12px] px-1.5 py-0.5 rounded border outline-none ${
                              isDarkMode
                                ? 'bg-zinc-900 border-white/25 text-white'
                                : 'bg-white border-slate-300 text-slate-900'
                            }`}
                          />
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => handleCommitRename(conv.id)}
                            className="p-0.5 text-emerald-400 hover:text-emerald-300 cursor-pointer"
                          >
                            <Check size={12} />
                          </button>
                        </div>
                      ) : (
                        <>
                          <p className="text-[12px] leading-snug truncate font-medium">
                            {conv.title}
                          </p>
                          {conv.catalogName && (
                            <div className="flex items-center gap-1 mt-0.5">
                              <FileCode2
                                size={9.5}
                                className={isDarkMode ? 'text-zinc-500 shrink-0' : 'text-slate-400 shrink-0'}
                              />
                              <span
                                className={`text-[10px] font-mono truncate ${
                                  isDarkMode ? 'text-zinc-500' : 'text-slate-400'
                                }`}
                              >
                                {conv.catalogName}
                              </span>
                            </div>
                          )}
                        </>
                      )}
                    </div>

                    {/* Botón de opciones contextuales estilo Gemini (visible en hover o si el menú está abierto) */}
                    {!isEditing && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenMenuConvId((prev) => (prev === conv.id ? null : conv.id));
                        }}
                        aria-label="Opciones de conversación"
                        className={`p-1 rounded-md transition-opacity shrink-0 cursor-pointer ${
                          isMenuOpen
                            ? 'opacity-100'
                            : 'opacity-0 group-hover/item:opacity-100 focus:opacity-100'
                        } ${
                          isDarkMode
                            ? 'hover:bg-white/15 text-zinc-400 hover:text-white'
                            : 'hover:bg-black/10 text-slate-500 hover:text-[#18181b]'
                        }`}
                      >
                        <MoreHorizontal size={13} />
                      </button>
                    )}

                    {/* Menú contextual flotante (Fijar / Renombrar / Eliminar) */}
                    <AnimatePresence>
                      {isMenuOpen && (
                        <motion.div
                          initial={{ opacity: 0, scale: 0.96, y: -4 }}
                          animate={{ opacity: 1, scale: 1, y: 0 }}
                          exit={{ opacity: 0, scale: 0.96, y: -4 }}
                          transition={{ duration: 0.12 }}
                          onClick={(e) => e.stopPropagation()}
                          className={`absolute right-2 top-full mt-1 w-36 rounded-lg border p-1 z-[250] shadow-xl backdrop-blur-xl ${
                            isDarkMode
                              ? 'bg-[#121215]/95 border-white/15 text-zinc-200'
                              : 'bg-white/95 border-[#18181b]/15 text-slate-700'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={(e) => handleTogglePin(conv, e)}
                            className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-[11.5px] cursor-pointer transition-colors ${
                              isDarkMode ? 'hover:bg-white/10' : 'hover:bg-slate-100'
                            }`}
                          >
                            <Pin size={12} />
                            <span>{conv.pinned ? 'Desfijar' : 'Fijar'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => handleStartRename(conv, e)}
                            className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-[11.5px] cursor-pointer transition-colors ${
                              isDarkMode ? 'hover:bg-white/10' : 'hover:bg-slate-100'
                            }`}
                          >
                            <Pencil size={12} />
                            <span>Renombrar</span>
                          </button>
                          <div className={`my-1 h-[1px] ${isDarkMode ? 'bg-white/10' : 'bg-slate-200'}`} />
                          <button
                            type="button"
                            onClick={(e) => handleDeleteConv(conv.id, e)}
                            className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-[11.5px] cursor-pointer transition-colors ${
                              isDarkMode
                                ? 'text-rose-400 hover:bg-rose-500/15'
                                : 'text-rose-600 hover:bg-rose-50'
                            }`}
                          >
                            <Trash2 size={12} />
                            <span>Eliminar</span>
                          </button>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}
            </div>
          ))
        )}
      </div>
    </div>
  );

  return (
    <>
      <style>{`
        .hide-scrollbar::-webkit-scrollbar {
          display: none;
        }
        .hide-scrollbar {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }
      `}</style>

      {/* MOBILE DRAWER (Estilo Gemini para ver conversaciones y menú expandido en pantallas < md) */}
      <AnimatePresence>
        {isMobileDrawerOpen && (
          <div className="md:hidden fixed inset-0 z-[220] flex">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsMobileDrawerOpen(false)}
              className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            />
            <motion.div
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
              className={`relative z-10 w-[280px] max-w-[85vw] h-full flex flex-col py-4 border-r backdrop-blur-2xl ${
                isDarkMode
                  ? 'bg-[#09090b]/95 border-white/10 text-zinc-100'
                  : 'bg-white/95 border-[#18181b]/10 text-[#18181b]'
              }`}
            >
              <div className="flex items-center justify-between px-3 mb-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 p-1.5 rounded-lg border border-white/10 flex items-center justify-center">
                    <GlynneLogo className={`w-full h-full ${isDarkMode ? 'text-white' : 'text-[#18181b]'}`} />
                  </div>
                  <div className="flex flex-col leading-none">
                    <span className="text-[12px] font-bold tracking-[0.14em] uppercase">GLYNNE</span>
                    <span className={`text-[9.5px] font-mono ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'}`}>
                      SERVEX AI
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsMobileDrawerOpen(false)}
                  className={`p-1.5 rounded-lg cursor-pointer ${
                    isDarkMode ? 'text-zinc-400 hover:bg-white/10 hover:text-white' : 'text-slate-500 hover:bg-black/5'
                  }`}
                >
                  <X size={16} />
                </button>
              </div>

              <div className="px-2.5 space-y-1.5">
                <SidebarNavItem
                  icon={<SquarePen size={16} />}
                  title="Nuevo chat"
                  shortLabel="Nuevo chat"
                  onClick={handleNewChatClick}
                  isDarkMode={isDarkMode}
                  isExpanded={true}
                  isPrimaryAction={true}
                />
                <SidebarNavItem
                  icon={<Sparkles size={16} />}
                  active={active === 'reporting'}
                  title="General Process Home"
                  shortLabel="Inicio del Proceso"
                  tagline="Home"
                  onClick={() => {
                    setActive('reporting');
                    setIsMobileDrawerOpen(false);
                  }}
                  isDarkMode={isDarkMode}
                  isExpanded={true}
                />
                <SidebarNavItem
                  icon={<LayoutGrid size={16} />}
                  active={isCatalogsActive}
                  title="Historial de Procesos & Catálogos"
                  shortLabel="Catálogos"
                  tagline="Grid"
                  onClick={() => {
                    setActive('process_grid');
                    setIsMobileDrawerOpen(false);
                  }}
                  isDarkMode={isDarkMode}
                  isExpanded={true}
                />
              </div>

              {renderConversationsSection()}

              <div className={`mt-auto pt-2 px-2.5 space-y-1.5 border-t ${isDarkMode ? 'border-white/10' : 'border-[#18181b]/10'}`}>
                <SidebarNavItem
                  icon={isDarkMode ? <Sun size={16} /> : <Moon size={16} />}
                  title={isDarkMode ? 'Modo Claro' : 'Modo Oscuro'}
                  shortLabel={isDarkMode ? 'Modo Claro' : 'Modo Oscuro'}
                  onClick={onToggleTheme}
                  isDarkMode={isDarkMode}
                  isExpanded={true}
                />
                <SidebarNavItem
                  icon={<LogOut size={16} />}
                  title="Salir / Cerrar Sesión"
                  shortLabel="Salir / Cerrar Sesión"
                  onClick={() => {
                    setIsMobileDrawerOpen(false);
                    if (onExit) onExit();
                    else router.push('/panel');
                  }}
                  isDarkMode={isDarkMode}
                  isExpanded={true}
                  isDanger={true}
                />
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* SIDEBAR PRINCIPAL DESKTOP (Colapsable 64px <-> 272px estilo Gemini) + BARRA INFERIOR MOBILE */}
      <aside
        className={`
          z-[100] flex-shrink-0 transition-[width,background-color,border-color] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]
          ${isDarkMode
            ? 'bg-[#09090b]/70 border-white/10 shadow-[1px_0_30px_rgba(0,0,0,0.5),inset_0_1px_0_0_rgba(255,255,255,0.04)]'
            : 'bg-white/80 border-[#18181b]/10 shadow-[1px_0_30px_rgba(0,0,0,0.04)]'}
          backdrop-blur-xl
          fixed bottom-0 left-0 w-full h-[60px] border-t flex flex-row items-center px-3
          md:relative ${isExpanded ? 'md:w-[272px]' : 'md:w-[64px]'} md:h-full md:border-r md:border-t-0 md:flex-col md:py-4 md:px-0 md:justify-between
        `}
      >
        {/* TOP SECTION DESKTOP: Logo GLYNNE + Toggle Desplegable + Navegación Principal */}
        <div className="hidden md:flex flex-col w-full flex-1 min-h-0">
          {/* Brand Header + Botón Expandir/Colapsar */}
          <div
            className={`flex items-center w-full shrink-0 ${
              isExpanded ? 'justify-between px-3' : 'flex-col gap-2 px-2'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => window.open('https://axglynne.com', '_blank', 'noopener,noreferrer')}
                title="AXGLYNNE Ecosystem"
                className={`w-10 h-10 shrink-0 rounded-lg flex items-center justify-center p-2.5 transition-all duration-200 group focus:outline-none border border-transparent cursor-pointer ${
                  isDarkMode
                    ? 'hover:bg-white/10 text-white hover:border-white/15'
                    : 'hover:bg-[#18181b]/5 text-[#18181b] hover:border-[#18181b]/15'
                }`}
              >
                <GlynneLogo
                  className={`w-full h-full ${isDarkMode ? 'text-white' : 'text-[#18181b]'} group-hover:scale-105 transition-transform`}
                />
              </button>

              {isExpanded && (
                <div className="flex flex-col min-w-0 leading-tight select-none">
                  <span
                    className={`text-[12px] font-bold tracking-[0.16em] uppercase truncate ${
                      isDarkMode ? 'text-white' : 'text-[#18181b]'
                    }`}
                  >
                    GLYNNE
                  </span>
                  <span
                    className={`text-[9.5px] font-mono tracking-wider truncate ${
                      isDarkMode ? 'text-zinc-500' : 'text-slate-400'
                    }`}
                  >
                    SERVEX COPILOT
                  </span>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={toggleExpanded}
              aria-label={isExpanded ? 'Contraer menú lateral' : 'Expandir menú lateral'}
              title={isExpanded ? 'Contraer menú' : 'Expandir menú y chats'}
              className={`w-8 h-8 shrink-0 rounded-lg flex items-center justify-center transition-all duration-200 cursor-pointer border border-transparent ${
                isDarkMode
                  ? 'text-zinc-400 hover:text-white hover:bg-white/10 hover:border-white/15'
                  : 'text-slate-500 hover:text-[#18181b] hover:bg-[#18181b]/5 hover:border-[#18181b]/15'
              }`}
            >
              {isExpanded ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
            </button>
          </div>

          {/* Separador arquitectónico */}
          <div
            className={`${isExpanded ? 'mx-3 w-auto' : 'mx-auto w-7'} h-[1px] ${
              isDarkMode ? 'bg-white/10' : 'bg-[#18181b]/10'
            } my-3 transition-all shrink-0`}
          />

          {/* Botones de navegación principales (Completos cuando está abierto, iconos con tutorial cuando está cerrado) */}
          <nav className={`flex flex-col gap-1.5 w-full shrink-0 ${isExpanded ? 'px-2.5' : 'items-center px-2'}`}>
            {/* Acción Rápida Estilo Gemini: Nuevo Chat */}
            <SidebarNavItem
              icon={<SquarePen size={16} />}
              active={false}
              title="Nuevo Chat"
              shortLabel="Nuevo chat"
              stepNumber="CHAT"
              tagline="Alysa IA"
              description="Inicia una nueva conversación limpia con Alysa Copilot para consultar o actualizar tus catálogos."
              tip="Iniciar nueva conversación"
              onClick={handleNewChatClick}
              isDarkMode={isDarkMode}
              isExpanded={isExpanded}
              isPrimaryAction={true}
            />

            {/* STEP 1: Process Overview */}
            <SidebarNavItem
              icon={<Sparkles size={17} />}
              active={active === 'reporting'}
              title="General Process Home"
              shortLabel="General Process Home"
              stepNumber="STEP 1"
              tagline="Overview"
              description="Vista general del proceso autónomo, arquitectura del sistema y métricas en vivo del pipeline IA."
              tip="Abrir Home del Proceso"
              onClick={() => setActive('reporting')}
              isDarkMode={isDarkMode}
              isExpanded={isExpanded}
            />

            {/* STEP 2: Process & Catalog Grid */}
            <SidebarNavItem
              icon={<LayoutGrid size={17} />}
              active={isCatalogsActive}
              title="Historial de Procesos & Catálogos"
              shortLabel="Catálogos & Procesos"
              stepNumber="STEP 2"
              tagline="Catálogos"
              description="Grilla central de catálogos y procesos. Selecciona cualquier tarjeta para inspeccionar su expediente, abrir Export Data Client o acceder a Certified XML una vez certificado."
              tip="Abrir Grilla de Procesos"
              onClick={() => setActive('process_grid')}
              isDarkMode={isDarkMode}
              isExpanded={isExpanded}
            />
          </nav>

          {/* SECCIÓN DE CHATS GUARDADOS ESTILO GEMINI (Visible cuando el menú está desplegado) */}
          {isExpanded && (
            <>
              <div
                className={`mx-3 h-[1px] ${
                  isDarkMode ? 'bg-white/10' : 'bg-[#18181b]/10'
                } mt-3 shrink-0`}
              />
              {renderConversationsSection()}
            </>
          )}
        </div>

        {/* MOBILE NAVIGATION BAR (When viewport < md) */}
        <nav className="md:hidden flex flex-row items-center justify-around w-full h-full">
          <SidebarNavItem
            icon={<Menu size={18} />}
            active={isMobileDrawerOpen}
            title="Conversaciones y Menú"
            onClick={() => setIsMobileDrawerOpen(true)}
            isDarkMode={isDarkMode}
          />
          <SidebarNavItem
            icon={<Sparkles size={18} />}
            active={active === 'reporting'}
            title="Home"
            onClick={() => setActive('reporting')}
            isDarkMode={isDarkMode}
          />
          <SidebarNavItem
            icon={<LayoutGrid size={18} />}
            active={isCatalogsActive}
            title="Procesos"
            onClick={() => setActive('process_grid')}
            isDarkMode={isDarkMode}
          />
          <SidebarNavItem
            icon={isDarkMode ? <Sun size={18} className="text-white" /> : <Moon size={18} className="text-[#18181b]" />}
            active={false}
            title={isDarkMode ? 'Cambiar a Modo Claro' : 'Cambiar a Modo Oscuro'}
            onClick={onToggleTheme}
            isDarkMode={isDarkMode}
          />
          <SidebarNavItem
            icon={<LogOut size={18} />}
            active={false}
            title="Salir / Cerrar Sesión"
            onClick={() => (onExit ? onExit() : router.push('/panel'))}
            isDarkMode={isDarkMode}
            isDanger={true}
          />
        </nav>

        {/* BOTTOM SECTION DESKTOP: Theme Toggle & Exit */}
        <div
          className={`hidden md:flex flex-col w-full pb-1 gap-1.5 shrink-0 ${
            isExpanded ? 'px-2.5' : 'items-center px-2'
          }`}
        >
          <div
            className={`${isExpanded ? 'mx-0.5 w-auto' : 'w-7'} h-[1px] ${
              isDarkMode ? 'bg-white/10' : 'bg-[#18181b]/10'
            } my-1.5 transition-all`}
          />

          <SidebarNavItem
            icon={isDarkMode ? <Sun size={17} className="text-white" /> : <Moon size={17} className="text-[#18181b]" />}
            active={false}
            title={isDarkMode ? 'Cambiar a Modo Claro' : 'Cambiar a Modo Oscuro'}
            shortLabel={isDarkMode ? 'Modo Claro' : 'Modo Oscuro'}
            stepNumber="THEME"
            tagline="Tema"
            description={
              isDarkMode
                ? 'Alternar al tema claro con fondos limpios, cristalería translúcida y contrastes nítidos.'
                : 'Alternar al tema oscuro con fondos inmersivos y alto contraste.'
            }
            tip={isDarkMode ? 'Activar Modo Claro' : 'Activar Modo Oscuro'}
            onClick={onToggleTheme}
            isDarkMode={isDarkMode}
            isExpanded={isExpanded}
          />

          <SidebarNavItem
            icon={<LogOut size={17} />}
            active={false}
            title="Salir / Cerrar Sesión"
            shortLabel="Salir / Cerrar Sesión"
            stepNumber="EXIT"
            tagline="Sesión"
            description="Cerrar sesión de forma segura y salir al Home, o volver al panel de control general."
            tip="Cerrar Sesión / Panel"
            onClick={() => (onExit ? onExit() : router.push('/panel'))}
            isDarkMode={isDarkMode}
            isDanger={true}
            isExpanded={isExpanded}
          />
        </div>
      </aside>
    </>
  );
}
