/**
 * CommandPalette — the global ⌘K command palette (NEW-001…NEW-004).
 *
 * Bulletproofing:
 *  • a11y: role=dialog/aria-modal, listbox+option roles, aria-activedescendant,
 *    focus trap, focus restore on close, reduced-motion aware.
 *  • Keyboard: ↑/↓ move, Enter run, Esc close, Home/End, wrap-around.
 *  • Recents (NEW-004): last-used commands persisted to localStorage, pinned top.
 *  • Instant local fuzzy ranking. Mail people and the "Ask" row are asked for after a pause in typing.
 *  • Unique edge: surfaces the engine's top recommendation as a live "Act"
 *    suggestion (fetched once per open, fails quiet) — the palette is
 *    insight-aware, not just a nav switcher.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Search, CornerDownLeft, Lightbulb, ArrowRight, Home, Sparkles, Inbox, RotateCw, Mail as MailIcon } from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import { useToast } from "../../contexts/ToastContext";
import { managesHouse } from "../../pages/communications/next/cm-format";
import { waitingChipWords, waitingOn } from "../../pages/communications/next/mail-format";
import { LANDING_KEY } from "./CommandProvider";
import {
  Command,
  CommandSection,
  rankCommands,
  routeLabel,
  staticCommands,
} from "./commands";
import { apiClient } from "../../services/api/client";
import { ASK_AI_OPEN_EVENT, openAskAi } from "../askai/events";
import { askRouteApi, openPage, type AskDecision } from "../askai/ask-route";
import { Panel } from "../mudavym/Sheet";
import { useMudavymShell } from "../../lib/mudavym/shellGround";
import { useShellPalette } from "../mudavym/shellPalette";
import { usePaletteGoods } from "./paletteGoods";

const RECENTS_KEY = "wineops.command.recents";
const MAX_RECENTS = 5;

// "On the counter" and "Rooms" exist only under the app shell (sketch 119 D:
// the counter is the palette's first section, then the rooms); outside it the
// order is the original four, unchanged.
const SECTION_ORDER: CommandSection[] = [
  "Ask",
  "On the counter",
  "Recent",
  "Goods",
  "Rooms",
  "Mail",
  "Insights",
  "Create",
  "Navigation",
];

function loadRecents(): string[] {
  try {
    return JSON.parse(localStorage.getItem(RECENTS_KEY) || "[]");
  } catch {
    return [];
  }
}
function pushRecent(id: string) {
  try {
    const next = [id, ...loadRecents().filter((x) => x !== id)].slice(0, MAX_RECENTS);
    localStorage.setItem(RECENTS_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
}

export function CommandPalette({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const { user, activeRestaurantId, activeRole } = useAuth();
  const shell = useMudavymShell();
  const shellPalette = useShellPalette();
  const restaurantId = user?.restaurantId;
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [topRec, setTopRec] = useState<Command | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  // Fetch the top recommendation once per open (insight-aware suggestion).
  useEffect(() => {
    if (!open || !restaurantId) return;
    let cancelled = false;
    apiClient
      .get<any>(`/analytics/recommendations/${restaurantId}`)
      .then(({ data: body }) => {
        if (cancelled) return;
        const rec = body?.recommendations?.[0];
        if (rec)
          setTopRec({
            id: `rec-${rec.ruleKey}`,
            title: rec.recommendation,
            subtitle: `Top recommendation · ${rec.category}`,
            section: "Insights",
            icon: Lightbulb,
            href: `/recommendations?insight=${encodeURIComponent(rec.ruleKey)}`,
          });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, restaurantId]);

  // r108 mail g10: people in the house's Mail, asked for once the query is 2+ chars. Debounced 200 ms, the
  // previous request aborted, and quiet on failure (an unreadable search is no rows, never an error here).
  // Who may read which kinds is the gateway's job; with no house or no known role nothing is asked.
  const mailHouse = activeRestaurantId ?? restaurantId ?? "";
  const mailRole = activeRole ?? user?.role ?? null;
  // Mail's own rule for who a waiting person waits on: staff cannot answer, so it is the house.
  const mailWaiting = waitingChipWords(waitingOn(managesHouse(activeRole, user?.role)));
  const [mailRows, setMailRows] = useState<Command[]>([]);
  const mailTerm = query.trim();
  useEffect(() => {
    if (!open || mailTerm.length < 2 || !mailHouse || !mailRole) {
      setMailRows((r) => (r.length ? [] : r));
      return;
    }
    const ctl = new AbortController();
    const t = setTimeout(() => {
      apiClient
        .get<{ people?: Array<{ key: string; name: string | null; waiting: boolean }> }>("/mail/people", {
          params: { q: mailTerm, limit: 5 },
          signal: ctl.signal,
        })
        .then(({ data: body }) => {
          if (ctl.signal.aborted) return;
          setMailRows(
            (body?.people ?? []).slice(0, 5).map<Command>((p) => {
              const who = p.name?.trim() || p.key.slice(p.key.indexOf(":") + 1);
              return {
                id: `mail-${p.key}`,
                title: p.waiting ? `${who} · ${mailWaiting}` : who,
                section: "Mail",
                icon: MailIcon,
                href: `/communications?tab=mail&with=${encodeURIComponent(p.key)}`,
              };
            }),
          );
        })
        .catch(() => {});
    }, 200);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [open, mailTerm, mailHouse, mailRole, mailWaiting]);

  // What the typed words ask for, decided by code at the gateway (no model, nothing saved).
  const here = `${location.pathname}${location.search}`;
  const [routed, setRouted] = useState<{ words: string; decision: AskDecision } | null>(null);
  useEffect(() => {
    if (!open || mailTerm.length < 3 || !mailHouse || !mailRole) return;
    const ctl = new AbortController();
    const t = setTimeout(() => {
      askRouteApi
        .route(mailTerm, here, ctl.signal)
        .then((decision) => {
          if (!ctl.signal.aborted) setRouted({ words: mailTerm, decision });
        })
        .catch(() => {});
    }, 300);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [open, mailTerm, mailHouse, mailRole, here]);

  /** One row: the page these words open, or the panel with the words in it. */
  const askRow = useMemo<Command | null>(() => {
    if (mailTerm.length < 3 || !mailHouse || !mailRole) return null;
    const d = routed?.words === mailTerm ? routed.decision : null;
    if (d?.kind === "open") {
      return {
        id: "ask-routed", title: `Open ${d.title}`, subtitle: d.said.replace(/^Opened [^:.]*[:.]\s*/, "") || undefined,
        section: "Ask", icon: ArrowRight,
        action: () => openPage(navigate, here, d),
      };
    }
    const knows = d && (d.kind === "figures" || d.kind === "read" || d.kind === "propose");
    return {
      id: "ask-routed", title: knows ? d.title : `Ask Mudavym: “${mailTerm}”`, subtitle: knows ? mailTerm : undefined,
      section: "Ask", icon: Sparkles,
      action: () => openAskAi({ ask: mailTerm }),
    };
  }, [mailTerm, mailHouse, mailRole, routed, navigate, here]);

  // Reset + focus management on open/close.
  useEffect(() => {
    if (open) {
      restoreFocusRef.current = document.activeElement as HTMLElement;
      setQuery("");
      setActive(0);
      // Focus after paint so the dialog is mounted.
      requestAnimationFrame(() => inputRef.current?.focus());
    } else {
      restoreFocusRef.current?.focus?.();
    }
  }, [open]);

  const recentIds = useMemo(() => (open ? loadRecents() : []), [open]);
  // The house's goods, from the list /inventory reads (one cache), ranked locally.
  const goods = usePaletteGoods(open, activeRestaurantId, query);

  const allCommands = useMemo(() => {
    // Under the app shell the rooms come from the ONE rooms table the rail
    // reads (so the palette can never offer a room the rail hides, or an
    // internal tool), and the counter's acts come first. Outside the shell
    // `shellPalette` is null and this is the original list.
    const statics = staticCommands();
    const base: Command[] = shellPalette
      ? [
          ...shellPalette.counter.map<Command>((row) => ({
            id: row.id,
            title: row.title,
            subtitle: row.subtitle,
            section: "On the counter",
            icon: row.kind === "read" ? RotateCw : Inbox,
            keywords: row.keywords,
            action: row.run,
          })),
          ...shellPalette.rooms.map<Command>((room) => ({
            id: room.id,
            title: room.title,
            subtitle: room.subtitle,
            section: "Rooms",
            icon: statics.find((c) => c.section === "Navigation" && c.href === room.href)?.icon ?? ArrowRight,
            href: room.href,
          })),
          ...statics.filter((c) => c.section !== "Navigation"),
        ]
      : statics;

    // NEW-518 / NEW-681: default landing page, set from wherever you are.
    // Per-device (localStorage); CommandProvider honors it once per app boot.
    const here = location.pathname;
    const stored = (() => {
      try { return localStorage.getItem(LANDING_KEY); } catch { return null; }
    })();
    const landing: Command[] = [];
    if (here !== "/" && here !== stored) {
      landing.push({
        id: "landing-set",
        title: `Set "${routeLabel(here)}" as default landing page`,
        subtitle: "Opens this page after sign-in on this device",
        section: "Navigation",
        icon: Home,
        keywords: "default landing homepage start page after login",
        action: () => {
          try { localStorage.setItem(LANDING_KEY, here); } catch { /* ignore */ }
          toast.success(`${routeLabel(here)} is now your landing page`, {
            description: "Applies on this device, next time you open the app.",
          });
        },
      });
    }
    if (stored && stored !== "/") {
      landing.push({
        id: "landing-clear",
        title: `Clear default landing page (currently ${routeLabel(stored)})`,
        section: "Navigation",
        icon: Home,
        keywords: "default landing homepage reset dashboard",
        action: () => {
          try { localStorage.removeItem(LANDING_KEY); } catch { /* ignore */ }
          toast.success("Landing page reset to Dashboard");
        },
      });
    }

    // The Ask panel is reachable by ⌘⇧K, but a shortcut nobody is told about
    // is not a feature. It appears here too, and hands off to the same event.
    // One panel, two modes (ADR 0145, founder, 2026-09-26): ask the books, or
    // propose an action that only a seal applies.
    const askAi: Command = {
      id: "askai-open",
      title: "Ask Mudavym",
      subtitle: "Ask the books, or propose a reorder or a vendor reply — nothing runs without your seal",
      section: "Create",
      icon: Sparkles,
      keywords: "ask ai mudavym question books action propose reorder draft vendor natural language command",
      shortcut: "⌘ ⇧ K",
      action: () => window.dispatchEvent(new CustomEvent(ASK_AI_OPEN_EVENT)),
    };

    const merged = [...base, askAi, ...landing];
    return topRec ? [topRec, ...merged] : merged;
  }, [topRec, location.pathname, toast, shellPalette]);

  // Ranked + grouped result set.
  const groups = useMemo(() => {
    const ranked = rankCommands(allCommands, query);
    const byId = new Map(allCommands.map((c) => [c.id, c]));
    const g: Record<string, Command[]> = {};

    if (!query.trim()) {
      // Recents first (NEW-004), then the natural sections.
      const recents = recentIds
        .map((id) => byId.get(id))
        .filter((c): c is Command => !!c);
      if (recents.length) g.Recent = recents;
      for (const { cmd } of ranked) {
        if (recentIds.includes(cmd.id)) continue;
        (g[cmd.section] ||= []).push(cmd);
      }
    } else {
      for (const { cmd } of ranked) (g[cmd.section] ||= []).push(cmd);
      if (mailRows.length && mailTerm.length >= 2) g.Mail = mailRows;
    }
    if (goods.length) g.Goods = goods;
    if (askRow) g.Ask = [askRow];
    return g;
  }, [allCommands, query, recentIds, goods, mailRows, mailTerm, askRow]);

  // A sentence is a request; one word is a search, and its own matches come first.
  const sections = useMemo(() => {
    const known = routed?.words === mailTerm && !["unknown", "ask_back", "refused"].includes(routed.decision.kind);
    return /\s/.test(mailTerm) && known ? SECTION_ORDER : [...SECTION_ORDER.filter((x) => x !== "Ask"), "Ask" as const];
  }, [mailTerm, routed]);

  // Flatten in display order for keyboard navigation.
  const flat = useMemo(() => {
    const out: Command[] = [];
    for (const section of sections) {
      for (const cmd of groups[section] ?? []) out.push(cmd);
    }
    return out;
  }, [groups, sections]);

  useEffect(() => {
    setActive((a) => Math.min(a, Math.max(0, flat.length - 1)));
  }, [flat.length]);

  const run = useCallback(
    (cmd?: Command) => {
      if (!cmd) return;
      // An act on the counter is not a place to return to: its id names one
      // record that is gone once it is sealed, so it is never a "recent".
      // A good is found again by its name, so it is not kept among the recents either;
      // nor is a Mail row, which is found again by its search.
      if (cmd.section !== "On the counter" && cmd.section !== "Goods" && cmd.section !== "Mail" && cmd.section !== "Ask") pushRecent(cmd.id);
      onClose();
      if (cmd.action) cmd.action();
      else if (cmd.href) navigate(cmd.href);
    },
    [navigate, onClose],
  );

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => (flat.length ? (a + 1) % flat.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => (flat.length ? (a - 1 + flat.length) % flat.length : 0));
    } else if (e.key === "Home") {
      e.preventDefault();
      setActive(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActive(Math.max(0, flat.length - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      run(flat[active]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "Tab") {
      // Keep focus inside the input (single focusable) — trap.
      e.preventDefault();
    }
  };

  // Keep the active row scrolled into view.
  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector(`[data-idx="${active}"]`);
    (el as HTMLElement | null)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  if (!open) return null;

  if (shell.on) {
    let houseIdx = -1;
    return (
      <Panel
        open={open}
        onClose={onClose}
        label="Command palette"
        showClose={false}
        bodyClassName="mdv-ovl__body--flush"
        footer={
          <span style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
            <span>
              <kbd className="mdv-kbd">↑</kbd> <kbd className="mdv-kbd">↓</kbd> to move,{" "}
              <kbd className="mdv-kbd">↵</kbd> to run
            </span>
            <span>
              <kbd className="mdv-kbd">?</kbd> for all shortcuts
            </span>
          </span>
        }
      >
        <div className="mdv-field">
          <Search size={15} aria-hidden style={{ color: "var(--ink-4)", flex: "none" }} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            placeholder="Search pages, goods, actions, insights…"
            role="combobox"
            aria-expanded="true"
            aria-controls="command-list"
            aria-label="Search pages, goods, actions, insights"
            aria-activedescendant={flat[active] ? `cmd-${flat[active].id}` : undefined}
            autoComplete="off"
            spellCheck={false}
          />
          <kbd className="mdv-kbd">esc</kbd>
        </div>
        <div id="command-list" ref={listRef} role="listbox" style={{ padding: "4px 0 8px" }}>
          {flat.length === 0 ? (
            <p className="mdv-quiet">Nothing here matches “{query}”.</p>
          ) : (
            sections.filter((sec) => groups[sec]?.length).map((section) => (
              <div key={section}>
                <span className="mdv-sect">{section}</span>
                {groups[section].map((cmd) => {
                  houseIdx += 1;
                  const idx = houseIdx;
                  const Icon = cmd.icon;
                  const isActive = idx === active;
                  return (
                    <button
                      key={cmd.id}
                      type="button"
                      id={`cmd-${cmd.id}`}
                      data-idx={idx}
                      role="option"
                      aria-selected={isActive}
                      className="mdv-item"
                      onMouseMove={() => setActive(idx)}
                      onClick={() => run(cmd)}
                    >
                      <Icon
                        size={15}
                        aria-hidden
                        className="mdv-item__icon"
                        style={isActive ? { color: "var(--seal)" } : undefined}
                      />
                      <span className="mdv-item__text">
                        <span className="mdv-item__label">{cmd.title}</span>
                        {cmd.subtitle && <span className="mdv-item__sub">{cmd.subtitle}</span>}
                      </span>
                      {cmd.shortcut
                        ? cmd.shortcut
                            .split(" ")
                            .map((k, i) => (
                              <kbd key={i} className="mdv-kbd">
                                {k}
                              </kbd>
                            ))
                        : isActive && (
                            <span className="mdv-item__icon" aria-hidden>
                              {cmd.section === "Insights" && cmd.id.startsWith("rec-") ? (
                                <ArrowRight size={13} />
                              ) : (
                                <CornerDownLeft size={13} />
                              )}
                            </span>
                          )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>
      </Panel>
    );
  }

  let renderIdx = -1;
  return (
    <div
      className="fixed inset-0 z-[100] flex items-start justify-center pt-[12vh] px-4"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="absolute inset-0 bg-gray-900/40 motion-safe:animate-[fadeIn_120ms_ease-out]"
        aria-hidden
      />
      <div className="mdv-palette-card relative w-full max-w-xl bg-white rounded-2xl shadow-2xl border border-gray-200 overflow-hidden motion-safe:animate-[popIn_120ms_ease-out]">
        {/* Search input */}
        <div className="flex items-center gap-2.5 px-4 border-b border-gray-100">
          <Search className="w-4 h-4 text-gray-400 shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            placeholder="Search pages, goods, actions, insights…"
            className="flex-1 py-3.5 text-sm bg-transparent outline-none placeholder:text-gray-400"
            role="combobox"
            aria-expanded="true"
            aria-controls="command-list"
            aria-activedescendant={flat[active] ? `cmd-${flat[active].id}` : undefined}
            autoComplete="off"
            spellCheck={false}
          />
          <kbd className="hidden sm:inline text-[10px] font-medium text-gray-400 border border-gray-200 rounded px-1.5 py-0.5">
            esc
          </kbd>
        </div>

        {/* Results */}
        <div
          id="command-list"
          ref={listRef}
          role="listbox"
          className="max-h-[52vh] overflow-y-auto py-2"
        >
          {flat.length === 0 ? (
            <div className="px-4 py-8 text-center text-sm text-gray-400">
              No matches for “{query}”.
            </div>
          ) : (
            sections.filter((s) => groups[s]?.length).map((section) => (
              <div key={section} className="mb-1">
                <div className="px-4 py-1 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
                  {section}
                </div>
                {groups[section].map((cmd) => {
                  renderIdx += 1;
                  const idx = renderIdx;
                  const Icon = cmd.icon;
                  const isActive = idx === active;
                  return (
                    <button
                      key={cmd.id}
                      id={`cmd-${cmd.id}`}
                      data-idx={idx}
                      role="option"
                      aria-selected={isActive}
                      onMouseMove={() => setActive(idx)}
                      onClick={() => run(cmd)}
                      className={`w-full flex items-center gap-3 px-4 py-2 text-left ${
                        isActive ? "bg-wine-50" : ""
                      }`}
                    >
                      <span
                        className={`shrink-0 p-1.5 rounded-lg ${
                          isActive ? "bg-wine-100 text-wine-700" : "bg-gray-100 text-gray-500"
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-sm font-medium text-gray-900 truncate">
                          {cmd.title}
                        </span>
                        {cmd.subtitle && (
                          <span className="block text-xs text-gray-400 truncate">
                            {cmd.subtitle}
                          </span>
                        )}
                      </span>
                      {cmd.shortcut && (
                        <span className="shrink-0 flex items-center gap-0.5">
                          {cmd.shortcut.split(" ").map((k, i) => (
                            <kbd
                              key={i}
                              className="text-[10px] font-medium text-gray-400 border border-gray-200 rounded px-1.5 py-0.5"
                            >
                              {k}
                            </kbd>
                          ))}
                        </span>
                      )}
                      {isActive && !cmd.shortcut && (
                        <span className="shrink-0 flex items-center text-gray-300">
                          {cmd.section === "Insights" && cmd.id.startsWith("rec-") ? (
                            <ArrowRight className="w-3.5 h-3.5" />
                          ) : (
                            <CornerDownLeft className="w-3.5 h-3.5" />
                          )}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        {/* Footer hint */}
        <div className="flex items-center justify-between px-4 py-2 border-t border-gray-100 text-[11px] text-gray-400">
          <span className="flex items-center gap-1.5">
            <kbd className="border border-gray-200 rounded px-1">↑</kbd>
            <kbd className="border border-gray-200 rounded px-1">↓</kbd>
            to navigate
          </span>
          <span className="flex items-center gap-1.5">
            Press <kbd className="border border-gray-200 rounded px-1">?</kbd> for all shortcuts
          </span>
        </div>
      </div>

      {/* Local keyframes (respect reduced motion via motion-safe classes above). */}
      <style>{`
        @keyframes fadeIn { from { opacity: 0 } to { opacity: 1 } }
        @keyframes popIn { from { opacity: 0; transform: translateY(-6px) scale(.98) } to { opacity: 1; transform: none } }
      `}</style>
    </div>
  );
}
