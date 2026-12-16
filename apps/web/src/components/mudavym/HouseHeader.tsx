/**
 * The house header — the chrome every rebuilt page was missing.
 *
 * WHAT WAS MEASURED (2026-09-04)
 * ------------------------------
 * `DashboardLayout.tsx:110` only re-exports `Header`; every legacy page renders
 * its own, and NO rebuilt page renders one — `grep '<Header' apps/web/src/pages/
 * (star)/next` returns nothing. So a Mudavym page had no bell, no account menu,
 * no theme switch and no way to change house: those four controls existed only
 * on the pages the wave had not reached yet. The founder's call, asked directly:
 * "Build a Mudavym header this wave."
 * [2026-10-01: the theme switch has left this header — founder, 2026-10-01,
 * page walk-through DASH-W23: "remove the system theme from top bar into
 * settings". The person's ground (Paper / Charcoal) is chosen on `/profile`,
 * Register I's Preferences card; ADR 0169's 2026-10-01 amendment.]
 *
 * WHERE IT MOUNTS
 * ---------------
 * `PageGate`, above every `next` tree — one place, no page edits, and it can
 * never appear over a legacy page because the gate only renders it on the
 * branch that is already showing the redesign. `receiving_door` is excluded
 * (`lib/mudavym/pageNames.ts` NO_CHROME): that route is deliberately outside
 * `DashboardLayout` because it is used one-handed at a loading dock
 * (App.tsx:227-240).
 *
 * THE MARK, NOT A THIRD PRINTING OF THE NAME
 * ------------------------------------------
 * The brief asked for "the wordmark (small)". Measured first: sixteen rebuilt
 * pages already print `<Wordmark size={13}/>` as the first line of their own
 * masthead (ProvidersNext.tsx:119, TeamNext.tsx:443, CellarNext.tsx:136, …),
 * and the sidebar prints the full lockup above the navigation
 * (Sidebar.tsx:547). A wordmark here would be the house's name three times in
 * one viewport, twice within 40px of each other. So the header wears the MARK —
 * the trued A+M interlock, `BrandMark variant="mark"` at the 24px floor ADR
 * 0047 sets — and the pages keep the typographic signature that
 * `Wordmark.tsx:9-12` reserves for them ("the in-page typographic signature …
 * where a page wants mark + name, compose BrandMark instead"). The substitution
 * is deliberate and the alternative — header keeps the wordmark, all sixteen
 * pages drop their masthead one — is written up for the founder in
 * DESIGN-FOUNDATION §3 item 2.
 *
 * THE BELL'S CADENCE — A STAIRCASE, NOT A NUMBER (founder's call, 2026-09-04)
 * --------------------------------------------------------------------------
 * The badge is polled, and the founder settled how fast in three steps rather
 * than one: **60 s now plus a refresh on window focus** — the bell is mounted on
 * every rebuilt page that renders chrome, seventeen of the eighteen slugs in
 * `MUDAVYM_PAGES`, so a fast poll here is seventeen pages' worth of traffic,
 * while nearly every "the bell was wrong" moment is a return-to-a-left-open-tab
 * moment that focus catches instantly. Then **10 s next**, matching the
 * `/notifications` page, once the unread-count query is measured under the real
 * tenant fan-out rather than assumed cheap. **Realtime over the socket last**,
 * with no poll at all, because that needs a per-user server channel that does
 * not exist yet — and a socket that silently stops delivering is the exact
 * absence-reported-as-health failure (ADR 0020) the bell is built to avoid.
 * The interval and the focus listener live in `lib/mudavym/useBellBook.ts`
 * (`BELL_POLL_MS`); the same reasoning is recorded, dated, in
 * DESIGN-FOUNDATION §3 item 2.
 *
 * THE GROUND
 * ----------
 * ADR 0042 scopes every token under `.mudavym`, so this element carries the
 * class itself. It sits ABOVE the page's own root, so it cannot inherit the
 * page's `data-ground`; PageGate hands it the ground it measured off the DOM
 * (see PageGate's header comment for why a second `.mudavym` node must carry
 * the ground on the SAME element). Under the app's own dark theme neither
 * needs to declare anything — `.dark .mudavym` turns both.
 */

import { useContext, useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Search } from 'lucide-react';
import { QueryClientContext } from '@tanstack/react-query';
import { BrandMark } from '../brand/BrandMark';
import { RestaurantBranchSwitcher } from '../layout/RestaurantBranchSwitcher';
import { AuthContext } from '../../contexts/AuthContext';
import type { MudavymGround } from '../../lib/mudavym/shellGround';
import type { MudavymPage } from '../../lib/mudavym/useMudavymDesign';
import { NO_CHROME, pageNameFor } from '../../lib/mudavym/pageNames';
import { useDocumentTitle } from '../../lib/seo/RouteHead';
import { useMailWaiting } from '../../pages/communications/next/useMailWaiting';
import { HouseBell } from './HouseBell';
import { HouseUserMenu } from './HouseUserMenu';
import { HouseStandingChip } from './HouseStandingChip';
// `.mdv-kbd`, `.mdv-item`, `.mdv-link`, `.mdv-quiet` and `.mdv-note` are the
// primitive's vocabulary; the header borrows them rather than re-deriving a
// second one. DashboardLayout already loads this file — the import makes the
// component self-sufficient in a sandbox and is deduped by the bundler.
import './sheet.css';
import './house-header.css';

const EM = '—';

/* Fraunces is self-hosted — `@font-face` in `styles/mudavym.css` (decision
   0149 row 9). No runtime Google Fonts link. */

/**
 * The palette is opened by the same window event the legacy header dispatches
 * (`Header.tsx:114`), which `CommandProvider.tsx:178` listens for. The keyboard
 * route is untouched: `CommandProvider.tsx:110-129` accepts meta OR ctrl, in
 * the capture phase, so ⌘K still works whether or not this header exists.
 */
function openPalette(): void {
  window.dispatchEvent(new CustomEvent('wineops:command-open'));
}

/** ⌘ on a Mac, Ctrl everywhere else. Read once — the platform does not change. */
function chord(): string {
  if (typeof navigator === 'undefined') return 'Ctrl K';
  const p = `${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`;
  return /mac|iphone|ipad|ipod/i.test(p) ? '⌘K' : 'Ctrl K';
}

/**
 * Which house you are in.
 *
 * One house ⇒ its name, printed, with no control: a switcher that switches
 * between one thing is a button that does nothing.
 * More than one ⇒ the existing `RestaurantBranchSwitcher`, which already opens
 * the house `Popover` while the shell is on (RestaurantBranchSwitcher.tsx:79)
 * and returns null on its own below two branches (:37). It is reused whole
 * rather than forked; only its trigger is re-dressed, by CSS scoped to this
 * header, so the legacy header keeps the button it has always had.
 */
function HouseOfRecord() {
  const auth = useContext(AuthContext);
  const branches = auth?.availableRestaurants ?? [];
  const activeId = auth?.activeRestaurantId ?? null;

  if (branches.length > 1) {
    return <RestaurantBranchSwitcher compact className="relative mdv-hdr__branch" />;
  }
  const here = branches.find((b) => b.id === activeId) ?? branches[0] ?? null;
  if (here) {
    return (
      <span className="mdv-hdr__house" title={here.city ?? undefined}>
        {here.name}
      </span>
    );
  }
  // An id with no name attached: the house is real, its name was not read.
  if (activeId) {
    return (
      <span className="mdv-hdr__house mdv-hdr__house--unknown" title="The house's name could not be read">
        {EM}
      </span>
    );
  }
  return null; // identity still resolving — no claim to make yet
}

export interface HouseHeaderProps {
  /**
   * The rebuilt page this header sits above (PageGate's mount). Absent when
   * the APP SHELL mounts the header (sketch 119 D): the shell stands above
   * every route, legacy or rebuilt, and names the page by its room instead.
   */
  page?: MudavymPage;
  /** The ground PageGate measured. `undefined` = nobody has declared one. */
  ground?: MudavymGround;
  /**
   * The shell's name for the page — the room's own name from `rooms.ts`.
   * `null` prints nothing: a route the rooms table does not name is not given
   * a title-cased slug.
   */
  name?: string | null;
  /** The shell's one extra control (the counter's toggle), left of the bell. */
  trailing?: ReactNode;
  /**
   * Mounted by the app shell. Keeps the bar sticky on a phone — the legacy
   * mobile bar it used to yield to is deleted under the shell.
   */
  shell?: boolean;
}

/**
 * The tab title, with the count of people waiting on the house in front while
 * anyone waits: '(6) Receipts · Mudavym' (DD-r108-9 / DD-r108-44). In front
 * because a narrow tab cuts the end. Same cache entry as the rail's count, so it
 * costs no request; zero, a failed read or an unread summary leave the plain
 * title. Draws nothing.
 */
function WaitingTitle({ name }: { name: string | null }) {
  // Like the missing identity above, a mount with no query client (an isolated
  // test or sandbox) gets the plain title rather than a crash.
  return useContext(QueryClientContext) ? <CountedTitle name={name} /> : <PlainTitle name={name} />;
}

function CountedTitle({ name }: { name: string | null }): null {
  const n = useMailWaiting();
  useDocumentTitle(name && n > 0 ? `(${n}) ${name}` : name);
  return null;
}

function PlainTitle({ name }: { name: string | null }): null {
  useDocumentTitle(name);
  return null;
}

export function HouseHeader({ page, ground, name, trailing, shell = false }: HouseHeaderProps) {
  const { pathname } = useLocation();
  const auth = useContext(AuthContext);
  const [keys] = useState(chord);
  const [stuck, setStuck] = useState(false);

  // The one place a signed-in page's tab title is set (ADR 0158 "Integration
  // at cutover" item 1) — pages themselves never call document.title.
  // `page` is optional when the APP SHELL mounts this header (sketch 119 D);
  // then the room `name` is the title, same rule as the visible eyebrow below.
  // With a signed-in person the title is WaitingTitle's, so it can carry the
  // waiting count; without one (an isolated mount) it is set plainly here.
  const titleName = page ? pageNameFor(page, pathname) : (name ?? null);
  useDocumentTitle(auth ? null : titleName);

  /* The hairline hardens once the page has scrolled under the header — the
     only state this bar has, and it is a fact about the page, not a flourish. */
  useEffect(() => {
    const onScroll = () => setStuck(window.scrollY > 4);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // No identity ⇒ no chrome. Every control here speaks for a person and a
  // house; outside an AuthProvider (an isolated mount, a sandbox) there is
  // nobody to speak for, and a header full of dead controls is worse than none.
  if (!auth) return null;
  if (page && NO_CHROME.has(page)) return <WaitingTitle name={titleName} />;

  const pageName = shell || !page ? (name ?? null) : pageNameFor(page, pathname);

  return (
    <header
      className="mudavym mdv-hdr"
      data-ground={ground === 'charcoal' ? 'charcoal' : undefined}
      data-stuck={stuck ? 'true' : undefined}
      data-shell={shell ? 'true' : undefined}
      /* `<header>` only maps to the banner landmark when it is scoped to
         <body>; nested inside <main> it is generic, and an aria-label on a
         generic element is dropped. Declaring the role makes the chrome a
         landmark a screen reader can jump to — and there can only ever be one,
         because the legacy header never renders on a page this one is on. */
      role="banner"
      aria-label="House header"
    >
      <WaitingTitle name={titleName} />
      <div className="mdv-hdr__in">
        <div className="mdv-hdr__left">
          <Link to="/" className="mdv-hdr__mark" aria-label="Mudavym — dashboard">
            <BrandMark variant="mark" size={24} mark="mono" alt="" />
          </Link>
          {pageName && (
            <>
              <span className="mdv-hdr__rule" aria-hidden />
              <span className="mdv-hdr__page">{pageName}</span>
            </>
          )}
        </div>

        {/* Below 900px the words are hidden and below 640px the chord is too,
            which would leave a button whose only content is an aria-hidden
            icon — nameless. The label carries the name at every width. */}
        <button
          type="button"
          className="mdv-hdr__search"
          data-preload="palette"
          onClick={openPalette}
          aria-label="Search or act — open the command palette"
        >
          <Search size={15} strokeWidth={1.75} aria-hidden />
          <span className="mdv-hdr__searchtext">Search or act</span>
          <kbd className="mdv-kbd mdv-hdr__chord">{keys}</kbd>
        </button>

        <div className="mdv-hdr__right">
          <HouseStandingChip />
          <HouseOfRecord />
          {trailing}
          <HouseBell />
          <HouseUserMenu />
        </div>
      </div>
    </header>
  );
}

export default HouseHeader;
