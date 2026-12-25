import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { OPENED_EVENT, type OpenedDetail } from "../askai/events";

const STAYS_MS = 12_000;

/** One line after a typed request opened a page: what was opened, and the way back. */
export function OpenedNote() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [opened, setOpened] = useState<OpenedDetail | null>(null);
  const [held, setHeld] = useState(false);

  useEffect(() => {
    const on = (e: Event) => setOpened((e as CustomEvent<OpenedDetail>).detail);
    window.addEventListener(OPENED_EVENT, on);
    return () => window.removeEventListener(OPENED_EVENT, on);
  }, []);

  useEffect(() => {
    if (!opened || held) return;
    const t = window.setTimeout(() => setOpened(null), STAYS_MS);
    return () => window.clearTimeout(t);
  }, [opened, held]);

  // Gone once the person has moved on by themselves: "Back" would then mean something else.
  const there = opened !== null && opened.to.split(/[?#]/)[0] === pathname;
  return (
    <div role="status" className="mudavym" style={{ background: "transparent" }}>
      {opened && there && (
        <p
          data-testid="opened-note"
          onMouseEnter={() => setHeld(true)}
          onMouseLeave={() => setHeld(false)}
          onFocus={() => setHeld(true)}
          onBlur={() => setHeld(false)}
          style={{
            position: "fixed", left: "50%", transform: "translateX(-50%)", zIndex: 60,
            bottom: "calc(76px + env(safe-area-inset-bottom, 0px))",
            maxWidth: "calc(100vw - 32px)", width: "max-content", margin: 0, padding: "6px 6px 6px 16px",
            display: "flex", alignItems: "center", gap: 8,
            font: "400 14px/1.4 'Plus Jakarta Sans', system-ui, sans-serif",
            color: "var(--ink-1)", background: "var(--paper-0)", border: "1px solid var(--paper-2)", borderRadius: 10,
            boxShadow: "0 6px 24px rgb(0 0 0 / .12)",
          }}
        >
          <span>{opened.said}</span>
          <button
            type="button"
            style={{ font: "inherit", fontWeight: 600, color: "inherit", background: "none", border: 0, cursor: "pointer", minWidth: 44, minHeight: 36, padding: "0 10px" }}
            onClick={() => {
              setOpened(null);
              navigate(opened.from);
            }}
          >
            Back
          </button>
        </p>
      )}
    </div>
  );
}
