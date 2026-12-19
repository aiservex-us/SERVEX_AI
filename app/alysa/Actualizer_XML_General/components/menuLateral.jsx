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
  Menu,
  Box
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';

// Demo fallback conversations (used only if MenuLateral is rendered standalone without Supabase props)
const INITIAL_DEMO_CONVERSATIONS = [
  {
    id: 'conv-1',
    title: 'Chair price update +8%',
    catalogName: 'LESRO_2026.xml',
    group: 'Today',
    updatedLabel: '12m ago',
    pinned: true
  },
  {
    id: 'conv-2',
    title: 'Felt Glide (-FG) surcharge audit',
    catalogName: 'WBS_Storage_P1.xml',
    group: 'Today',
    updatedLabel: '1h ago',
    pinned: false
  },
  {
    id: 'conv-3',
    title: 'Excel matrix vs XML comparison',
    catalogName: 'Teknion_Seating.xml',
    group: 'Last 7 Days',
    updatedLabel: 'Yesterday',
    pinned: false
  },
  {
    id: 'conv-4',
    title: 'CHR14 series new models review',
    catalogName: 'WBO_Lounge.xml',
    group: 'Last 7 Days',
    updatedLabel: '3d ago',
    pinned: false
  },
  {
    id: 'conv-5',
    title: 'List Price $0 anomaly validation',
    catalogName: 'WBT_Tables.xml',
    group: 'Older',
    updatedLabel: '2w ago',
    pinned: false
  }
];

/**
 * SidebarNavItem:
 * - SIN contenedor ni caja en iconos seleccionados ni inactivos (solo el icono puro).
 * - Seleccionado: blanco puro en modo oscuro (#ffffff) / negro obsidiana en modo claro (#18181b).
 * - No seleccionado: gris más oscuro (text-zinc-600 en oscuro / text-slate-400 en claro) con transición suave al pasar el mouse.
 * - Coherente con la estética arquitectónica monocromática de SERVEX AI / GLYNNE.
 */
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

  const colorClasses = active
    ? isDarkMode
      ? 'text-white'
      : 'text-[#18181b]'
    : isDanger
      ? isDarkMode
        ? 'text-zinc-600 hover:text-rose-400'
        : 'text-slate-400 hover:text-rose-600'
      : isPrimaryAction
        ? isDarkMode
          ? 'text-zinc-500 hover:text-white'
          : 'text-slate-500 hover:text-[#18181b]'
        : isDarkMode
          ? 'text-zinc-600 hover:text-zinc-300'
          : 'text-slate-400 hover:text-[#18181b]';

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
        aria-current={active ? 'page' : undefined}
        className={`
          ${hideOnMobile ? 'hidden md:flex' : 'flex'}
          ${isExpanded ? 'w-full h-9 px-3 justify-start gap-3' : 'w-10 h-10 justify-center'}
          shrink-0 items-center bg-transparent border-0 shadow-none outline-none
          cursor-pointer transition-colors duration-200 relative group
          ${colorClasses}
        `}
      >
        <span
          className={`shrink-0 flex items-center justify-center transition-transform duration-200 ${active ? 'scale-[1.04]' : 'group-hover:scale-[1.04]'
            }`}
        >
          {icon}
        </span>

        {isExpanded && (
          <div className="flex items-center justify-between flex-1 min-w-0 gap-2">
            <span
              className={`text-[12.5px] tracking-tight truncate transition-colors duration-200 ${active ? 'font-semibold' : 'font-normal'
                }`}
            >
              {shortLabel || title}
            </span>
            {tagline && !isPrimaryAction && (
              <span
                className={`text-[9px] font-mono uppercase tracking-[0.14em] shrink-0 transition-colors duration-200 ${active
                    ? isDarkMode
                      ? 'text-zinc-400'
                      : 'text-slate-600'
                    : isDarkMode
                      ? 'text-zinc-700 group-hover:text-zinc-500'
                      : 'text-slate-400 group-hover:text-slate-500'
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
            initial={{ opacity: 0, x: -6, scale: 0.98 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: -4, scale: 0.98 }}
            transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
            className={`
              hidden md:flex flex-col absolute left-full ml-3.5 top-1/2 -translate-y-1/2
              w-[268px] ${isDarkMode
                ? 'bg-[#0a0a0d]/95 border-white/[0.1] text-zinc-100 shadow-[0_24px_60px_rgba(0,0,0,0.85)]'
                : 'bg-white/95 border-[#18181b]/[0.12] text-[#18181b] shadow-[0_20px_50px_rgba(0,0,0,0.1)]'
              } backdrop-blur-2xl rounded-lg p-3.5
              border z-[300] pointer-events-none text-left
            `}
          >
            <div
              className={`absolute -left-[5px] top-1/2 -translate-y-1/2 w-2.5 h-2.5 ${isDarkMode ? 'bg-[#0a0a0d] border-white/[0.1]' : 'bg-white border-[#18181b]/[0.12]'
                } border-l border-b rotate-45`}
            />

            <div className="flex items-center justify-between gap-2 mb-2 relative z-10">
              <span
                className={`text-[9px] font-mono font-semibold tracking-[0.14em] uppercase px-1.5 py-0.5 rounded-sm ${isDarkMode
                    ? 'bg-white/[0.06] text-zinc-300 border-white/[0.1]'
                    : 'bg-[#18181b]/[0.06] text-[#18181b] border-[#18181b]/[0.12]'
                  } border flex items-center gap-1.5`}
              >
                <span className={`w-1 h-1 rounded-full ${isDarkMode ? 'bg-white' : 'bg-[#18181b]'}`} />
                {stepNumber || 'GUIDE'}
              </span>
              {tagline && (
                <span
                  className={`text-[9px] font-mono tracking-[0.14em] uppercase ${isDarkMode ? 'text-zinc-500' : 'text-slate-400'
                    }`}
                >
                  {tagline}
                </span>
              )}
            </div>

            <h4
              className={`text-[12.5px] font-semibold tracking-tight leading-snug relative z-10 ${isDarkMode ? 'text-white' : 'text-[#18181b]'
                }`}
            >
              {title}
            </h4>

            <p
              className={`text-[11px] leading-relaxed mt-1 font-normal relative z-10 ${isDarkMode ? 'text-zinc-400' : 'text-slate-600'
                }`}
            >
              {description}
            </p>

            {tip && (
              <div
                className={`mt-2.5 pt-2 border-t ${isDarkMode ? 'border-white/[0.08] text-zinc-300' : 'border-[#18181b]/[0.08] text-[#18181b]'
                  } flex items-center justify-between text-[10px] font-mono relative z-10`}
              >
                <span>{tip}</span>
                <span className={isDarkMode ? 'text-zinc-500' : 'text-slate-400'}>→</span>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

// Componente vectorial del logotipo Alysa — geometría arquitectónica adaptable a tema claro/oscuro
const AlysaLogo = ({ className = 'w-full h-full text-white', ...props }) => (
  <svg
    viewBox="60 180 870 640"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    {...props}
  >
    <rect x="593" y="197" width="153" height="149" rx="32" fill="currentColor" fillOpacity="0.72" />
    <rect x="766" y="232" width="106" height="101" rx="22" fill="currentColor" fillOpacity="0.48" />
    <rect x="740" y="350" width="176" height="174" rx="36" fill="currentColor" />
    <path
      d="M 353 202 L 340 221 L 223 471 L 72 773 L 69 784 L 72 795 L 88 805 L 258 805 L 269 801 L 278 791 L 440 452 L 445 449 L 527 606 L 389 608 L 383 611 L 375 626 L 371 697 L 377 706 L 567 707 L 581 718 L 621 793 L 629 801 L 640 805 L 840 804 L 847 799 L 852 789 L 849 776 L 702 542 L 590 356 L 506 205 L 491 197 L 365 197 Z"
      fill="currentColor"
    />
  </svg>
);

// Componente vectorial del logotipo GLYNNE (Ecosistema) — geometría arquitectónica balanceada
const GlynneLogo = ({ className = 'w-full h-full text-white', ...props }) => (
  <svg
    viewBox="0 0 1800 1800"
    fill="currentColor"
    shapeRendering="geometricPrecision"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    {...props}
  >
    {/* Marco arquitectónico geométrico limpio con sutil relleno translúcido */}
    <rect
      x="41"
      y="41"
      width="1718"
      height="1718"
      rx="40"
      fill="currentColor"
      fillOpacity="0.045"
      stroke="currentColor"
      strokeWidth="82"
    />
    {/* Monograma tipográfico GLY / NNE centrado ópticamente dentro del marco */}
    <g transform="translate(-78.96, 1941.61) scale(0.094, -0.094)">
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

  // Estado local Frontend de conversaciones guardadas (fallback si no se pasan props de Supabase)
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
    if (typeof window === 'undefined') return undefined;
    let rafId = null;
    try {
      const saved = localStorage.getItem('servex_sidebar_expanded');
      if (saved === 'true') {
        rafId = window.requestAnimationFrame(() => setIsExpanded(true));
      }
    } catch { }
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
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
      } catch { }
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
        title: 'New Conversation with Alysa',
        catalogName: null,
        group: 'Today',
        updatedLabel: 'Just now',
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

  // Grouping: Pinned -> Today -> Last 7 Days -> Older
  const groupedConversations = useMemo(() => {
    const normalizeGroupLabel = (rawGroup) => {
      if (rawGroup === 'Hoy' || rawGroup === 'Today') return 'Today';
      if (rawGroup === 'Últimos 7 días' || rawGroup === 'Last 7 Days') return 'Last 7 Days';
      if (rawGroup === 'Anteriores' || rawGroup === 'Older') return 'Older';
      return rawGroup || 'Older';
    };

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
      groups.push({ label: 'Pinned', items: pinned });
    }
    const order = ['Today', 'Last 7 Days', 'Older'];
    order.forEach((grp) => {
      const items = rest.filter((c) => normalizeGroupLabel(c.group) === grp);
      if (items.length > 0) {
        groups.push({ label: grp, items });
      }
    });
    const other = rest.filter((c) => !order.includes(normalizeGroupLabel(c.group)));
    if (other.length > 0) {
      groups.push({ label: 'Recent', items: other });
    }
    return groups;
  }, [conversations, searchQuery]);

  // Reusable conversations list (Expanded Desktop + Mobile Drawer)
  const renderConversationsSection = () => (
    <div className="flex-1 min-h-0 flex flex-col w-full mt-3 overflow-hidden">
      {/* Header + quick search */}
      <div className="flex items-center justify-between px-3.5 mb-2 shrink-0">
        <span
          className={`text-[9.5px] font-mono font-semibold uppercase tracking-[0.16em] ${isDarkMode ? 'text-zinc-600' : 'text-slate-400'
            }`}
        >
          Recent
        </span>
        <button
          type="button"
          onClick={() => {
            setShowSearch((prev) => !prev);
            if (showSearch) setSearchQuery('');
          }}
          title="Search conversations"
          className={`p-1 bg-transparent border-0 transition-colors cursor-pointer ${showSearch
              ? isDarkMode
                ? 'text-white'
                : 'text-[#18181b]'
              : isDarkMode
                ? 'text-zinc-600 hover:text-zinc-300'
                : 'text-slate-400 hover:text-[#18181b]'
            }`}
        >
          {showSearch ? <X size={13} /> : <Search size={13} />}
        </button>
      </div>

      {/* Collapsible search input */}
      <AnimatePresence initial={false}>
        {showSearch && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="px-3 mb-2.5 overflow-hidden shrink-0"
          >
            <div
              className={`flex items-center gap-2 px-2.5 py-1.5 rounded-md border transition-colors ${isDarkMode
                  ? 'bg-white/[0.03] border-white/[0.08] text-zinc-200 focus-within:border-white/25'
                  : 'bg-black/[0.02] border-[#18181b]/10 text-[#18181b] focus-within:border-[#18181b]/30'
                }`}
            >
              <Search size={12} className={isDarkMode ? 'text-zinc-600 shrink-0' : 'text-slate-400 shrink-0'} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter chat or catalog..."
                className="w-full bg-transparent text-[11.5px] outline-none placeholder:text-zinc-600"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className={`bg-transparent border-0 cursor-pointer ${isDarkMode ? 'text-zinc-500 hover:text-white' : 'text-slate-400 hover:text-[#18181b]'
                    }`}
                >
                  <X size={11} />
                </button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Scrollable grouped chat list */}
      <div className="flex-1 overflow-y-auto hide-scrollbar px-2 space-y-3.5 pb-2">
        {isAuthenticated === false ? (
          <div className="px-2.5 py-4 text-center space-y-2.5">
            <p className={`text-[11px] leading-relaxed ${isDarkMode ? 'text-zinc-500' : 'text-slate-500'}`}>
              Sign in to your account to save and access your conversations in Supabase.
            </p>
            <button
              type="button"
              onClick={() => router.push('/login')}
              className={`w-full py-1.5 px-3 rounded-md text-[11px] font-mono uppercase tracking-wider font-semibold transition-colors cursor-pointer border ${isDarkMode
                  ? 'bg-white/[0.06] hover:bg-white/[0.12] text-white border-white/[0.12]'
                  : 'bg-[#18181b] hover:bg-[#18181b]/90 text-white border-[#18181b]'
                }`}
            >
              Sign In
            </button>
          </div>
        ) : isLoadingConversations ? (
          <div className="px-2 py-2 space-y-2">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className={`h-8 rounded-md animate-pulse ${isDarkMode ? 'bg-white/[0.04]' : 'bg-black/[0.04]'
                  }`}
              />
            ))}
          </div>
        ) : groupedConversations.length === 0 ? (
          <div className="px-2.5 py-6 text-center">
            <p className={`text-[11px] ${isDarkMode ? 'text-zinc-600' : 'text-slate-400'}`}>
              {searchQuery ? 'No matches found for your search.' : 'No saved conversations yet.'}
            </p>
          </div>
        ) : (
          groupedConversations.map((grp) => (
            <div key={grp.label} className="space-y-0.5">
              <div className="px-2 pt-0.5 pb-1 flex items-center gap-1.5">
                {grp.label === 'Pinned' && (
                  <Pin size={9.5} className={isDarkMode ? 'text-zinc-600' : 'text-slate-400'} />
                )}
                <span
                  className={`text-[9px] font-mono uppercase tracking-[0.14em] ${isDarkMode ? 'text-zinc-600' : 'text-slate-400'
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
                    className={`group/item relative flex items-center gap-2.5 px-2.5 py-1.5 rounded-md cursor-pointer transition-colors duration-150 ${isSelected
                        ? isDarkMode
                          ? 'text-white bg-white/[0.05]'
                          : 'text-[#18181b] bg-[#18181b]/[0.05]'
                        : isDarkMode
                          ? 'text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.03]'
                          : 'text-slate-500 hover:text-[#18181b] hover:bg-[#18181b]/[0.03]'
                      }`}
                  >
                    <MessageSquare
                      size={13}
                      strokeWidth={isSelected ? 2 : 1.75}
                      className={`shrink-0 transition-colors duration-150 ${isSelected
                          ? isDarkMode
                            ? 'text-white'
                            : 'text-[#18181b]'
                          : isDarkMode
                            ? 'text-zinc-600 group-hover/item:text-zinc-300'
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
                            className={`w-full text-[11.5px] px-1.5 py-0.5 rounded-sm border outline-none ${isDarkMode
                                ? 'bg-[#09090b] border-white/25 text-white'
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
                          <p
                            className={`text-[12px] leading-snug truncate ${isSelected ? 'font-medium' : 'font-normal'
                              }`}
                          >
                            {conv.title}
                          </p>
                          {conv.catalogName && (
                            <div className="flex items-center gap-1 mt-0.5">
                              <FileCode2
                                size={9.5}
                                className={isDarkMode ? 'text-zinc-600 shrink-0' : 'text-slate-400 shrink-0'}
                              />
                              <span
                                className={`text-[9.5px] font-mono truncate ${isDarkMode ? 'text-zinc-600' : 'text-slate-400'
                                  }`}
                              >
                                {conv.catalogName}
                              </span>
                            </div>
                          )}
                        </>
                      )}
                    </div>

                    {/* Conversation options button */}
                    {!isEditing && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenMenuConvId((prev) => (prev === conv.id ? null : conv.id));
                        }}
                        aria-label="Conversation options"
                        className={`p-1 bg-transparent border-0 transition-all shrink-0 cursor-pointer ${isMenuOpen
                            ? 'opacity-100'
                            : 'opacity-0 group-hover/item:opacity-100 focus:opacity-100'
                          } ${isDarkMode
                            ? 'text-zinc-600 hover:text-white'
                            : 'text-slate-400 hover:text-[#18181b]'
                          }`}
                      >
                        <MoreHorizontal size={13} />
                      </button>
                    )}

                    {/* Floating context menu (Pin / Rename / Delete) */}
                    <AnimatePresence>
                      {isMenuOpen && (
                        <motion.div
                          initial={{ opacity: 0, scale: 0.96, y: -4 }}
                          animate={{ opacity: 1, scale: 1, y: 0 }}
                          exit={{ opacity: 0, scale: 0.96, y: -4 }}
                          transition={{ duration: 0.12 }}
                          onClick={(e) => e.stopPropagation()}
                          className={`absolute right-2 top-full mt-1 w-36 rounded-md border p-1 z-[250] shadow-2xl backdrop-blur-2xl ${isDarkMode
                              ? 'bg-[#0c0c0f]/95 border-white/[0.1] text-zinc-300'
                              : 'bg-white/95 border-[#18181b]/[0.12] text-slate-700'
                            }`}
                        >
                          <button
                            type="button"
                            onClick={(e) => handleTogglePin(conv, e)}
                            className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-sm text-[11.5px] cursor-pointer transition-colors ${isDarkMode ? 'hover:bg-white/[0.07] hover:text-white' : 'hover:bg-slate-100'
                              }`}
                          >
                            <Pin size={12} />
                            <span>{conv.pinned ? 'Unpin' : 'Pin'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => handleStartRename(conv, e)}
                            className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-sm text-[11.5px] cursor-pointer transition-colors ${isDarkMode ? 'hover:bg-white/[0.07] hover:text-white' : 'hover:bg-slate-100'
                              }`}
                          >
                            <Pencil size={12} />
                            <span>Rename</span>
                          </button>
                          <div className={`my-1 h-px ${isDarkMode ? 'bg-white/[0.08]' : 'bg-slate-200'}`} />
                          <button
                            type="button"
                            onClick={(e) => handleDeleteConv(conv.id, e)}
                            className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-sm text-[11.5px] cursor-pointer transition-colors ${isDarkMode
                                ? 'text-rose-400/90 hover:bg-rose-500/10 hover:text-rose-300'
                                : 'text-rose-600 hover:bg-rose-50'
                              }`}
                          >
                            <Trash2 size={12} />
                            <span>Delete</span>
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

      {/* MOBILE DRAWER (Estilo Gemini coherente con SERVEX AI en pantallas < md) */}
      <AnimatePresence>
        {isMobileDrawerOpen && (
          <div className="md:hidden fixed inset-0 z-[220] flex">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsMobileDrawerOpen(false)}
              className="fixed inset-0 bg-black/65 backdrop-blur-xs"
            />
            <motion.div
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
              className={`relative z-10 w-[272px] max-w-[85vw] h-full flex flex-col py-4 border-r backdrop-blur-2xl ${isDarkMode
                  ? 'bg-[#09090b]/95 border-white/[0.08] text-zinc-100'
                  : 'bg-white/95 border-[#18181b]/[0.08] text-[#18181b]'
                }`}
            >
              <div className="flex items-center justify-between px-3.5 mb-3.5">
                <button
                  type="button"
                  onClick={() => window.open('https://axglynne.com/Servex_solution', '_blank', 'noopener,noreferrer')}
                  title="ALYSA · SERVEXCOPILOT"
                  className="flex items-center gap-2.5 bg-transparent border-0 p-0 text-left group focus:outline-none cursor-pointer"
                >
                  <div className="relative w-9 h-9 shrink-0 flex items-center justify-center">
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none absolute -inset-1.5 rounded-xl opacity-0 group-hover:opacity-100 transition-opacity duration-300 blur-md ${isDarkMode
                          ? 'bg-white/[0.09]'
                          : 'bg-[#18181b]/[0.07]'
                        }`}
                    />
                    <AlysaLogo
                      className={`relative z-10 w-full h-full transition-all duration-300 ease-out group-hover:scale-[1.04] ${isDarkMode
                          ? 'text-white drop-shadow-[0_2px_10px_rgba(255,255,255,0.16)] group-hover:drop-shadow-[0_0_14px_rgba(255,255,255,0.32)]'
                          : 'text-[#18181b] drop-shadow-[0_2px_6px_rgba(24,24,27,0.08)] group-hover:drop-shadow-[0_4px_12px_rgba(24,24,27,0.18)]'
                        }`}
                    />
                  </div>
                  <div className="flex flex-col leading-none">
                    <span className="text-[13px] font-bold tracking-[0.22em] uppercase">ALYSA</span>
                    <span className={`text-[9px] font-mono tracking-[0.14em] uppercase mt-0.5 ${isDarkMode ? 'text-zinc-400/90' : 'text-slate-500'}`}>
                      SERVEXCOPILOT
                    </span>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setIsMobileDrawerOpen(false)}
                  className={`p-1.5 rounded-md bg-transparent border-0 cursor-pointer transition-colors ${isDarkMode ? 'text-zinc-500 hover:text-white hover:bg-white/[0.06]' : 'text-slate-400 hover:text-[#18181b] hover:bg-black/[0.05]'
                    }`}
                >
                  <X size={16} />
                </button>
              </div>

              <div className={`mx-3.5 h-px ${isDarkMode ? 'bg-white/[0.07]' : 'bg-[#18181b]/[0.08]'} mb-2.5`} />

              <div className="px-1.5 space-y-0.5">
                <SidebarNavItem
                  icon={<SquarePen size={16} strokeWidth={1.75} />}
                  title="New Chat"
                  shortLabel="New Chat"
                  onClick={handleNewChatClick}
                  isDarkMode={isDarkMode}
                  isExpanded={true}
                  isPrimaryAction={true}
                />
                <SidebarNavItem
                  icon={<Sparkles size={16} strokeWidth={active === 'reporting' ? 2 : 1.75} />}
                  active={active === 'reporting'}
                  title="Chat"
                  shortLabel="Chat"
                  onClick={() => {
                    setActive('reporting');
                    setIsMobileDrawerOpen(false);
                  }}
                  isDarkMode={isDarkMode}
                  isExpanded={true}
                />
                <SidebarNavItem
                  icon={<LayoutGrid size={16} strokeWidth={isCatalogsActive ? 2 : 1.75} />}
                  active={isCatalogsActive}
                  title="Profile"
                  shortLabel="Profile"
                  onClick={() => {
                    setActive('process_grid');
                    setIsMobileDrawerOpen(false);
                  }}
                  isDarkMode={isDarkMode}
                  isExpanded={true}
                />
                <SidebarNavItem
                  icon={<Box size={16} strokeWidth={1.75} />}
                  title="Panel 3D"
                  shortLabel="Panel 3D"
                  tagline="3D"
                  onClick={() => {
                    setIsMobileDrawerOpen(false);
                    router.push('/alysa/panel-3d');
                  }}
                  isDarkMode={isDarkMode}
                  isExpanded={true}
                />
              </div>

              <div className={`mx-3.5 h-px ${isDarkMode ? 'bg-white/[0.07]' : 'bg-[#18181b]/[0.08]'} mt-2.5`} />

              {renderConversationsSection()}

              <div className={`mt-auto pt-2 px-1.5 space-y-0.5 border-t ${isDarkMode ? 'border-white/[0.07]' : 'border-[#18181b]/[0.08]'}`}>
                <SidebarNavItem
                  icon={isDarkMode ? <Sun size={16} strokeWidth={1.75} /> : <Moon size={16} strokeWidth={1.75} />}
                  title={isDarkMode ? 'Light Mode' : 'Dark Mode'}
                  shortLabel={isDarkMode ? 'Light Mode' : 'Dark Mode'}
                  onClick={onToggleTheme}
                  isDarkMode={isDarkMode}
                  isExpanded={true}
                />
                <SidebarNavItem
                  icon={<LogOut size={16} strokeWidth={1.75} />}
                  title="Exit / Sign Out"
                  shortLabel="Exit / Sign Out"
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

      {/* SIDEBAR PRINCIPAL DESKTOP (Colapsable 68px <-> 268px, ultra-limpio sin contenedores en iconos) + BARRA INFERIOR MOBILE */}
      <aside
        className={`
          z-[100] flex-shrink-0 transition-[width,background-color,border-color] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]
          ${isDarkMode
            ? 'bg-[#09090b]/80 border-white/[0.08] shadow-[1px_0_30px_rgba(0,0,0,0.45)]'
            : 'bg-white/85 border-[#18181b]/[0.08] shadow-[1px_0_24px_rgba(0,0,0,0.03)]'}
          backdrop-blur-2xl
          fixed bottom-0 left-0 w-full h-[58px] border-t flex flex-row items-center px-3
          md:relative ${isExpanded ? 'md:w-[268px]' : 'md:w-[68px]'} md:h-full md:border-r md:border-t-0 md:flex-col md:py-4 md:px-0 md:justify-between
        `}
      >
        {/* TOP SECTION DESKTOP: Logo GLYNNE + Toggle Desplegable + Navegación Principal */}
        <div className="hidden md:flex flex-col w-full flex-1 min-h-0">
          {/* Brand Header + Botón Expandir/Colapsar */}
          <div
            className={`flex items-center w-full shrink-0 ${isExpanded ? 'justify-between px-3.5' : 'flex-col gap-3.5 px-2'
              }`}
          >
            <button
              type="button"
              onClick={() => window.open('https://axglynne.com/Servex_solution', '_blank', 'noopener,noreferrer')}
              title="ALYSA · SERVEXCOPILOT"
              className={`flex items-center ${isExpanded ? 'gap-2.5 min-w-0' : 'justify-center'} bg-transparent border-0 p-0 text-left group focus:outline-none cursor-pointer`}
            >
              <span
                className={`relative w-9 h-9 shrink-0 flex items-center justify-center transition-all duration-300 ease-out ${isDarkMode
                    ? 'text-white/95 group-hover:text-white'
                    : 'text-[#18181b]/95 group-hover:text-[#18181b]'
                  }`}
              >
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute -inset-1.5 rounded-xl opacity-0 group-hover:opacity-100 transition-opacity duration-300 blur-md ${isDarkMode
                      ? 'bg-white/[0.09]'
                      : 'bg-[#18181b]/[0.07]'
                    }`}
                />
                <AlysaLogo
                  className={`relative z-10 w-full h-full transition-all duration-300 ease-out group-hover:scale-[1.04] ${isDarkMode
                      ? 'text-white drop-shadow-[0_2px_10px_rgba(255,255,255,0.16)] group-hover:drop-shadow-[0_0_14px_rgba(255,255,255,0.32)]'
                      : 'text-[#18181b] drop-shadow-[0_2px_6px_rgba(24,24,27,0.08)] group-hover:drop-shadow-[0_4px_12px_rgba(24,24,27,0.18)]'
                    }`}
                />
              </span>

              {isExpanded && (
                <div className="flex flex-col min-w-0 leading-none select-none">
                  <span
                    className={`text-[13px] font-bold tracking-[0.22em] uppercase truncate transition-colors duration-200 ${isDarkMode ? 'text-white' : 'text-[#18181b]'
                      }`}
                  >
                    ALYSA
                  </span>
                  <span
                    className={`text-[9px] font-mono tracking-[0.14em] uppercase truncate mt-0.5 transition-colors duration-200 ${isDarkMode ? 'text-zinc-400/90 group-hover:text-zinc-300' : 'text-slate-500 group-hover:text-slate-700'
                      }`}
                  >
                    SERVEXCOPILOT
                  </span>
                </div>
              )}
            </button>

            <button
              type="button"
              onClick={toggleExpanded}
              aria-label={isExpanded ? 'Collapse sidebar' : 'Expand sidebar'}
              title={isExpanded ? 'Collapse menu' : 'Expand menu & chats'}
              className={`w-8 h-8 shrink-0 rounded-md bg-transparent border-0 flex items-center justify-center transition-colors duration-200 cursor-pointer ${isDarkMode
                  ? 'text-zinc-500 hover:text-white hover:bg-white/[0.06]'
                  : 'text-slate-400 hover:text-[#18181b] hover:bg-black/[0.05]'
                }`}
            >
              {isExpanded ? <PanelLeftClose size={16} strokeWidth={1.75} /> : <PanelLeftOpen size={16} strokeWidth={1.75} />}
            </button>
          </div>

          {/* Architectural divider */}
          <div
            className={`${isExpanded ? 'mx-3.5 w-auto' : 'mx-auto w-6'} h-px ${isDarkMode ? 'bg-white/[0.07]' : 'bg-[#18181b]/[0.08]'
              } my-3.5 transition-all shrink-0`}
          />

          {/* Main navigation */}
          <nav className={`flex flex-col gap-1 w-full shrink-0 ${isExpanded ? 'px-1.5' : 'items-center px-1'}`}>
            {/* Quick Action: New Chat */}
            <SidebarNavItem
              icon={<SquarePen size={17} strokeWidth={1.75} />}
              active={false}
              title="New Chat"
              shortLabel="New Chat"
              stepNumber="CHAT"
              tagline="Alysa AI"
              description="Start a clean conversation with Alysa Copilot to query or update your catalogs."
              tip="Start new conversation"
              onClick={handleNewChatClick}
              isDarkMode={isDarkMode}
              isExpanded={isExpanded}
              isPrimaryAction={true}
            />

            {/* Chat */}
            <SidebarNavItem
              icon={<Sparkles size={17} strokeWidth={active === 'reporting' ? 2 : 1.75} />}
              active={active === 'reporting'}
              title="Chat"
              shortLabel="Chat"
              stepNumber="STEP 1"
              description="Overview of the autonomous process, system architecture, and live AI pipeline metrics."
              tip="Open Chat"
              onClick={() => setActive('reporting')}
              isDarkMode={isDarkMode}
              isExpanded={isExpanded}
            />

            {/* Profile */}
            <SidebarNavItem
              icon={<LayoutGrid size={17} strokeWidth={isCatalogsActive ? 2 : 1.75} />}
              active={isCatalogsActive}
              title="Profile"
              shortLabel="Profile"
              stepNumber="STEP 2"
              description="Your operational profile and catalog library. Select any card to inspect its dossier, open Export Data Client, or access Certified XML once validated."
              tip="Open Profile"
              onClick={() => setActive('process_grid')}
              isDarkMode={isDarkMode}
              isExpanded={isExpanded}
            />

            {/* Panel 3D */}
            <SidebarNavItem
              icon={<Box size={17} strokeWidth={1.75} />}
              active={false}
              title="Panel 3D"
              shortLabel="Panel 3D"
              stepNumber="3D"
              tagline="3D View"
              description="Open the 3D Panel workspace."
              tip="Open Panel 3D"
              onClick={() => router.push('/alysa/panel-3d')}
              isDarkMode={isDarkMode}
              isExpanded={isExpanded}
            />
          </nav>

          {/* Saved chats section (visible when expanded) */}
          {isExpanded && (
            <>
              <div
                className={`mx-3.5 h-px ${isDarkMode ? 'bg-white/[0.07]' : 'bg-[#18181b]/[0.08]'
                  } mt-3 shrink-0`}
              />
              {renderConversationsSection()}
            </>
          )}
        </div>

        {/* MOBILE NAVIGATION BAR (When viewport < md) */}
        <nav className="md:hidden flex flex-row items-center justify-around w-full h-full">
          <SidebarNavItem
            icon={<Menu size={18} strokeWidth={isMobileDrawerOpen ? 2 : 1.75} />}
            active={isMobileDrawerOpen}
            title="Conversations & Menu"
            onClick={() => setIsMobileDrawerOpen(true)}
            isDarkMode={isDarkMode}
          />
          <SidebarNavItem
            icon={<Sparkles size={18} strokeWidth={active === 'reporting' ? 2 : 1.75} />}
            active={active === 'reporting'}
            title="Home"
            onClick={() => setActive('reporting')}
            isDarkMode={isDarkMode}
          />
          <SidebarNavItem
            icon={<LayoutGrid size={18} strokeWidth={isCatalogsActive ? 2 : 1.75} />}
            active={isCatalogsActive}
            title="Processes"
            onClick={() => setActive('process_grid')}
            isDarkMode={isDarkMode}
          />
          <SidebarNavItem
            icon={<Box size={18} strokeWidth={1.75} />}
            active={false}
            title="Panel 3D"
            onClick={() => router.push('/alysa/panel-3d')}
            isDarkMode={isDarkMode}
          />
          <SidebarNavItem
            icon={isDarkMode ? <Sun size={18} strokeWidth={1.75} /> : <Moon size={18} strokeWidth={1.75} />}
            active={false}
            title={isDarkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            onClick={onToggleTheme}
            isDarkMode={isDarkMode}
          />
          <SidebarNavItem
            icon={<LogOut size={18} strokeWidth={1.75} />}
            active={false}
            title="Exit / Sign Out"
            onClick={() => (onExit ? onExit() : router.push('/panel'))}
            isDarkMode={isDarkMode}
            isDanger={true}
          />
        </nav>

        {/* BOTTOM SECTION DESKTOP: Theme Toggle & Exit */}
        <div
          className={`hidden md:flex flex-col w-full pb-1 gap-1 shrink-0 ${isExpanded ? 'px-1.5' : 'items-center px-1'
            }`}
        >
          <div
            className={`${isExpanded ? 'mx-2 w-auto' : 'mx-auto w-6'} h-px ${isDarkMode ? 'bg-white/[0.07]' : 'bg-[#18181b]/[0.08]'
              } my-2 transition-all`}
          />

          <SidebarNavItem
            icon={isDarkMode ? <Sun size={17} strokeWidth={1.75} /> : <Moon size={17} strokeWidth={1.75} />}
            active={false}
            title={isDarkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            shortLabel={isDarkMode ? 'Light Mode' : 'Dark Mode'}
            stepNumber="THEME"
            tagline="Theme"
            description={
              isDarkMode
                ? 'Switch to light theme with clean surfaces, frosted glass layers, and crisp contrast.'
                : 'Switch to dark theme with immersive surfaces and high contrast.'
            }
            tip={isDarkMode ? 'Enable Light Mode' : 'Enable Dark Mode'}
            onClick={onToggleTheme}
            isDarkMode={isDarkMode}
            isExpanded={isExpanded}
          />

          <SidebarNavItem
            icon={<LogOut size={17} strokeWidth={1.75} />}
            active={false}
            title="Exit / Sign Out"
            shortLabel="Exit / Sign Out"
            stepNumber="EXIT"
            tagline="Exit"
            description="Safely leave the workspace and clear temporary tenant session records on the server."
            tip="Leave or sign out"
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
