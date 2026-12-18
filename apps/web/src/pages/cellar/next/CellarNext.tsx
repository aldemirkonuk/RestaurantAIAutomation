/**
 * CellarNext — the Mudavym rebuild of the cellar, behind `mudavym_design_cellar`
 * (ADR 0044, p4 wave).
 *
 * THE VERDICT, verbatim (06-pages/MAKEOVER-VERDICTS.md §`/wines`):
 *
 *   "I don't like the new version. It's so much crowded and I don't like the
 *    way it looks." … used to like today's page "where we could see
 *    everything." Verdict: **put more character into it.**
 *
 * and the IA decided after it: **"Cellar" is the parent surface — what is in
 * the building — with `/wines`, `/beer`, `/whiskey` and `/cocktails` as its
 * children.** This component is all five: `category` undefined is the parent.
 *
 * THE STRUCTURE THAT ENFORCES IT. A cellar book, not a data grid. The parent is
 * the book's front matter: four registers and what the building holds tonight.
 * A register is the book opened at that section — the full breadth the founder
 * liked, every title and every column — and the crowding is gone because
 * *depth* left the row: a row states only facts of record, and everything the
 * library has learned about one bottle opens on a reading stand above the
 * register, one bottle at a time. Character is the book's own voice (Fraunces
 * speaks the titles and the notes), the double rule ruling the account off, and
 * the seal appearing exactly once — on the hold that sends a real order.
 *
 * SECOND PASS, 2026-09-03 — the founder's review: *"each restaurant will be
 * different … maybe it's a non-alcoholic restaurant with only soft drinks — so
 * we adapt to that."* The four registers were a global constant, which told a
 * non-alcoholic house it had an empty whiskey programme: presence asserted
 * where there was none, then reported as emptiness.
 *
 * **The registers are now the house's own.** The founder's chosen shape is
 * *infer, then confirm at onboarding*, with a manual switch afterwards for a
 * category the books cannot yet see. One authoritative row per (restaurant,
 * register) in `restaurant_cellar_registers`, served by
 * `apps/api-gateway/src/cellar/` — no second copy anywhere.
 *
 * HONESTY. Market price is the em dash because `retail_price_avg` is null on
 * every row; `body`/`sweetness`/`acidity`/`alcohol`/`aromas`/`flavors` are gone
 * entirely (they were constants sold as measurements); a bottle with no
 * inventory row says "not in the building" rather than showing an invented
 * stock of 0 against an invented par of 6; "Reorder" and "save as recurring" —
 * which reported success and wrote nothing — are replaced by one real order
 * path and by nothing at all, respectively. Beer, whiskey, spirits, cocktails
 * and non-alcoholic are now SERVED (`/beverages`, `/cocktails`) but are
 * catalogue-only, and every one of them says so: `restaurant_inventory` is
 * keyed on the wine library, so none of them can be stock yet. Soft drinks have
 * no source at all and say that instead of showing an empty table.
 */

import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Wordmark } from '@/components/mudavym';
import CatalogueRegister from './CatalogueRegister';
import Registers from './Registers';
import WineRegister from './WineRegister';
import { useCellarNextData } from './useCellarNextData';
import {
  REGISTER_ORDER,
  REGISTER_TITLE,
  SANS,
  houseNamingFor,
  parentView,
  registerHref,
  type RegisterId,
} from './cellar-format';
import './cellar-next.css';

export interface CellarNextProps {
  /** Force the Warm Charcoal ground regardless of app theme (ADR 0042). */
  ground?: 'charcoal';
  /**
   * Which register of the cellar to open; undefined = the parent overview.
   *
   * All seven are accepted here as of the third pass. Four have a route in
   * `App.tsx` today (`/wines`, `/beer`, `/whiskey`, `/cocktails`); the exact
   * three lines that give `spirits`, `non_alcoholic` and `soft_drinks` their
   * own are filed in the page note §9.2 for the parent to add — `App.tsx` is
   * outside this page's paths. Until they land, those three open on the parent
   * as `?register=<id>`, which is deep-linkable and needs no route, and the
   * prop is ready for the routes the moment they exist.
   */
  category?: RegisterId;
}

export default function CellarNext({ ground, category }: CellarNextProps) {
  const { pathname } = useLocation();
  const [params] = useSearchParams();

  // A register asked for by query on the parent. Validated against the
  // vocabulary rather than trusted: an unknown value opens the overview.
  const queried = params.get('register');
  const fromQuery: RegisterId | null =
    queried !== null && (REGISTER_ORDER as string[]).includes(queried)
      ? (queried as RegisterId)
      : null;
  const open: RegisterId | null = category ?? fromQuery;
  // The register shown decides what is read: the wine book, the inventory and
  // the vendors only where they are drawn (r41 recipes audit, gap 1).
  // Only the wine register reads the book's rows. The overview takes its one
  // library figure from a count (p16-s3), and the other registers read their own.
  const data = useCellarNextData(open);

  // Only the registers this house carries appear in the spine. While the
  // readout is unread the spine holds the wine register alone — the one this
  // page can serve without an answer — rather than the full seven, which would
  // assert a set nobody has established.
  const spine: RegisterId[] = data.registers
    ? data.registers.decidedBy === 'unknown'
      ? REGISTER_ORDER
      : REGISTER_ORDER.filter((id) => data.registers?.carried.includes(id))
    : ['wines'];

  // What this house's book is CALLED. The founder's ruling, fourth pass: the
  // parent is named by what the house pours — the Cellar when wine or spirits
  // are on, the Bar when only beer/cocktails/non-alcoholic, Drinks when only
  // non-alcoholic and soft drinks. One surface; the route stays /cellar.
  //
  // Computed from the SAME `carried` set the spine is drawn from, so the name
  // and the registers can never disagree. Unread → 'The Cellar', the route's
  // own name, with the sentence saying nothing has been established.
  // `houseNamingFor` holds the `decidedBy === 'unknown'` guard, and the child
  // registers call the same function — the name cannot say one thing here and
  // another in a breadcrumb one click deep.
  const naming = houseNamingFor(data.registers);

  // Which view this page opens on, off the SAME readout as the name — so the
  // two can never disagree, and neither is recomputed per session.
  const view = parentView(data.registers);

  return (
    <div
      className="mudavym min-h-full"
      data-ground={ground}
      style={{ background: 'var(--paper-0)', color: 'var(--ink-1)', fontFamily: SANS }}
    >
      {/* A column as tall as the room under the shell's header, with the
          signature at its foot: while a register reads, the page is shorter
          than it will be, and a signature that sits right under the content
          rides down the screen each time a read lands. At the foot it is
          where it will be, and only a page taller than the screen moves it
          (below the fold, where nobody sees it go). */}
      <div
        style={{
          margin: '0 auto',
          maxWidth: 1200,
          padding: '22px 16px 40px',
          minHeight: 'calc(100vh - 52px)',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {/* ── the book's spine: wordmark + the four registers ───────────── */}
        <header style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
          <Link to="/cellar" className="cl-focus" style={{ textDecoration: 'none' }}>
            <Wordmark size={13} />
          </Link>
          <nav aria-label="Cellar registers" className="cl-spine-nav" style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginLeft: 'auto', visibility: data.authLoading || data.registersLoading ? 'hidden' : undefined }}>
            {spine.map((id) => {
              const href = registerHref(id);
              return (
                <Link
                  key={id}
                  to={href}
                  className="cl-btn cl-ink cl-focus"
                  data-on={open === id || pathname === href}
                  style={{ textDecoration: 'none' }}
                >
                  {REGISTER_TITLE[id]}
                </Link>
              );
            })}
            {/* ADR 0160 sec110 item 7 — /menu had no way in from the cellar
                (or anywhere else). This is that link; the route itself is
                on for every house (LIVE_PAGES). */}
            <Link
              to="/menu"
              className="cl-btn cl-ink cl-focus"
              data-on={pathname === '/menu'}
              style={{ textDecoration: 'none', borderLeft: '1px solid var(--paper-2)', paddingLeft: 10, marginLeft: 4 }}
            >
              Menu
            </Link>
          </nav>
        </header>

        <div style={{ marginTop: 20, flex: '1 0 auto' }}>
          {data.authLoading ? (
            <div role="status" data-testid="cellar-opening">
              <h1 className="cl-h1">{naming.name}.</h1>
              <p className="cl-said" style={{ marginTop: 8 }}>
                Finding out which building this is…
              </p>
            </div>
          ) : data.activeRestaurantId === null ? (
            <div role="status" data-testid="cellar-no-tenant">
              <h1 className="cl-h1">{naming.name}.</h1>
              <p className="cl-said" style={{ marginTop: 8 }}>
                No restaurant is active on this account, so there is no building to open a cellar
                for. The book is unread — not empty. Choose a branch, or ask an owner for access.
              </p>
            </div>
          ) : open === null ? (
            <>
              <p className="cl-crumb">What the house keeps</p>
              <h1 className="cl-h1" data-size="parent" data-testid="cellar-headline">
                {naming.name}
                <span style={{ color: 'var(--seal)' }}>.</span>
              </h1>
              <p className="cl-standing cl-standing-hold" style={{ fontSize: 15.5 }}>
                {data.registersLoading
                  ? 'Working out what this house keeps…'
                  : data.registers && data.registers.decidedBy !== 'unknown'
                    ? `${data.registers.carried.length} ${data.registers.carried.length === 1 ? 'register' : 'registers'}, because that is what this house pours. The others are not drawn.`
                    : 'The registers this house carries have not been established, so all seven are shown and none is claimed.'}
              </p>
              {/* The rule, on the page. A name that changes with the house has
                  to say why it changed, or it reads as a bug. */}
              <div className="cl-notes-hold">
              {/* Drawn once the registers read settles, never before: the provisional
                  wording was 148px at 375 and the settled one 114px, so the notes
                  shrank under the reader (walk p12). The hold keeps the settled room. */}
              {data.registersLoading ? null : (
              <>
              <p className="cl-note" data-testid="cellar-naming-rule">
                {naming.because}
                {' The address stays /cellar whatever this page is called.'}
              </p>
              {/* The second rule, beside the first: which view opens. Same
                  readout, same paragraph block, so a reader who wonders why the
                  page looks different from another branch's finds both answers
                  in one place. */}
              <p className="cl-note" data-testid="cellar-view-rule">
                {view.because}
              </p>
              </>
              )}
              </div>
              <hr className="cl-rule" style={{ margin: '16px 0 0' }} />
              <Registers data={data} />
            </>
          ) : open === 'wines' ? (
            <WineRegister data={data} />
          ) : (
            <CatalogueRegister id={open} data={data} />
          )}
        </div>

        {/* ── the signature ───────────────────────────────────────────────
            Mounted from the first paint but hidden while the registers are
            read (r90): a hidden element holds its room and is never a shift,
            so it needs no hold-back like the sections above it (perf-p4-4). */}
        <footer
          className="cl-signature"
          style={{
            // Kept in its place but not drawn until the page has been read: the
            // signature says what was read, so before the read it has nothing
            // to say, and a drawn line that the content then pushes down is a
            // shift. (A hidden element holds its room and is not a shift.) A
            // register still settling (data-settling, see cellar-next.css) hides
            // it the same way; its rule can only win while this stays unset.
            visibility: data.authLoading || data.registersLoading ? 'hidden' : undefined,
            marginTop: 40,
            paddingTop: 12,
            borderTop: '1px solid var(--paper-2)',
            display: 'flex',
            flexWrap: 'wrap',
            gap: 10,
            justifyContent: 'space-between',
            alignItems: 'baseline',
          }}
        >
          <Wordmark size={13} />
          <p className="cl-note" style={{ margin: 0, fontSize: 11 }}>
            Every figure here was read from the book or from the cellar. Nothing on this page is a
            default.
          </p>
        </footer>
      </div>
    </div>
  );
}
