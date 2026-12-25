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

import { useSearchParams } from 'react-router-dom';
import { PageHead } from '@/components/mudavym/PageHead';
import { Why } from '@/components/mudavym/Why';
import CatalogueRegister from './CatalogueRegister';
import Registers from './Registers';
import RegisterTabs from './RegisterTabs';
import WineRegister from './WineRegister';
import { useCellarNextData } from './useCellarNextData';
import {
  REGISTER_ORDER,
  SANS,
  houseNamingFor,
  parentView,
  type RegisterId,
} from './cellar-format';
import './cellar-next.css';
import './cellar-page.css';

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

  const waiting = data.authLoading || data.registersLoading;
  return (
    <div
      className="mudavym min-h-full"
      data-ground={ground}
      style={{ background: 'var(--paper-0)', color: 'var(--ink-1)', fontFamily: SANS }}
    >
      <div className="cl-page">
        {data.authLoading ? (
          <div role="status" data-testid="cellar-opening">
            <PageHead title={naming.name} status="Finding out which building this is…" />
          </div>
        ) : data.activeRestaurantId === null ? (
          <div role="status" data-testid="cellar-no-tenant">
            <PageHead title={naming.name} status="No restaurant is active on this account." />
            <p className="cl-said">
              The book is unread, not empty. Choose a branch, or ask an owner for access.
            </p>
          </div>
        ) : (
          <>
            {/* The front page's own cards are the way in, so only a register draws the way between. */}
            {open === null ? null : <RegisterTabs book={naming.name} ids={spine} open={open} waiting={waiting} />}
            {open === null ? (
              <Registers data={data} name={naming.name} />
            ) : open === 'wines' ? (
              <WineRegister data={data} />
            ) : (
              <CatalogueRegister id={open} data={data} />
            )}
            {/* How the page was put together, for whoever wonders. Drawn once the
                registers are read, so nothing under it is pushed down. */}
            {open === null && !data.registersLoading ? (
              <div style={{ marginTop: 16 }}>
                <Why label="Why this page looks the way it does">
                  <p data-testid="cellar-naming-rule">
                    {naming.because} The address stays /cellar whatever this page is called.
                  </p>
                  <p data-testid="cellar-view-rule">{view.because}</p>
                  <p>
                    Every figure here was read from the book or from the cellar. Nothing on this page
                    is a default.
                  </p>
                </Why>
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
