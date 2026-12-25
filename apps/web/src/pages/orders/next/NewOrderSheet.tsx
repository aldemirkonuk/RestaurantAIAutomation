/**
 * "A new order" — the owed act on `/orders`, and the manual entry the founder
 * chose at fork F5 (2026-09-05).
 *
 * WHAT WAS OWED, EXACTLY. The rebuilt page has two composers already and
 * neither is this one. `AgreementSheet` writes ONE line — one wine, one vendor,
 * one price statement — and `DraftRail` shows what the engine drafted. The
 * legacy desk could do the thing neither can: build a CART. Search the register,
 * add several wines, name a vendor per wine, and place the lot in one act
 * (`pages/orders/CreateOrderModal.tsx:123`, placed by `Orders.tsx:902-1046`,
 * which loops items × selected vendors and posts one order per pair). So the
 * gap is not "a composer" — it is *several lines placed together, and an honest
 * account of which of them landed*.
 *
 * ONE POST PER LINE, BECAUSE THAT IS WHAT THE SCHEMA IS
 * -----------------------------------------------------
 * `CreateOrderDto` carries exactly one `inventoryId` and the writer stamps
 * `line_no: 1` (`procurement.service.ts:1263`). A four-line cart is therefore
 * four orders, exactly as the legacy desk placed them. That makes PARTIAL
 * SUCCESS the ordinary case, and this sheet's central obligation: after the
 * button, every line says what happened to IT — placed with its order number,
 * or refused with the gateway's own sentence — and a refused line stays in the
 * composer with its words. A cart that reported "3 of 4 placed" as a green
 * toast and cleared itself is the thing this house calls a lie by omission.
 *
 * THE AGREEMENT, OFFERED AND NEVER APPLIED (sketch 103, 2c)
 * ---------------------------------------------------------
 * The census draws this sheet with "price and unit come from the agreement on
 * the vendor's row; a line without one asks first". Nothing could answer that,
 * so `GET /procurement/last-agreement` is NEW
 * (`procurement.controller.ts` — `lastAgreement`, service `lastAgreementFor`,
 * pure part `last-agreement.ts`). What it answers arrives GREY: the figure sits
 * beside the field as a proposal with a "Take it" control, and it is ink only
 * once a person has taken it. Nothing is prefilled. Its three states are three
 * states here too — a price on file, none on file, and a read that FAILED —
 * because "we could not look" drawn as "there is no agreed price" would send a
 * vendor a request to quote a wine they have already quoted.
 *
 * THE GUARD TRAVELS WITH IT. An order needs somebody to send it to. The empty
 * vendor list is caught before the sheet opens, and the gateway's 403
 * `no_vendors` is caught after — see `VendorFirstPanel`.
 *
 * NOTHING HERE SENDS. Placing an order writes a PENDING row; the letter to the
 * vendor is a separate, sealed act (ADR 0118), and the footer says so.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ActButton, Sheet, useAct } from '@/components/mudavym';
import { useAuth } from '@/contexts/AuthContext';
import { apiClient, getErrorMessage } from '@/services/api/client';
import { useInventory } from '@/hooks/queries/useInventoryQueries';
import { useProviders } from '@/hooks/queries/useProviderQueries';
import { CURRENCY_CODES, currencyLabel } from '@/lib/currency';
import { queryKeys } from '@/lib/query-keys';
import { useReflow } from '@/lib/mudavym/pageMotion';
import { EM } from './format';
import { PRICE_UOMS, PRICE_UOM_LABEL, isMultiplying, uomCountWord, type PriceUom } from './price-unit';
import './orders.css';

/** What the new route answers. Four states, never collapsed into fewer. */
export interface LastAgreementVM {
  state: 'found' | 'none' | 'unreadable' | 'ambiguous';
  price?: number | null;
  priceUom?: string | null;
  pricePackSize?: number | null;
  currency?: string | null;
  sentence: string;
}

export interface OrderLine {
  /** Local only. The gateway never sees it. */
  key: string;
  inventoryId: string;
  wineName: string;
  providerId: string;
  quantity: string;
  unitType: PriceUom;
  bottlesPerUnit: string;
  price: string;
  priceUom: PriceUom | '';
  pricePackSize: string;
  currency: string;
  notes: string;
  /** The agreement offered for this pair, once it has been asked for. */
  offer: LastAgreementVM | null;
  /** In flight. Distinct from "answered with nothing". */
  asking: boolean;
  /** What happened to THIS line at the last save. */
  outcome: { ok: true; orderNumber: string } | { ok: false; message: string; uncertain?: boolean } | null;
}

let seq = 0;
function newLine(inventoryId: string, wineName: string): OrderLine {
  seq += 1;
  return {
    key: `line-${seq}`,
    inventoryId,
    wineName,
    providerId: '',
    quantity: '',
    // The order's own unit. `bottle` is the schema's own omitted-means default
    // (`CreateOrderDto.unitType`), and it multiplies nothing, so stating it here
    // assumes no pack size. A `case` default WOULD be an assumption.
    unitType: 'bottle',
    bottlesPerUnit: '',
    price: '', priceUom: '', pricePackSize: '', currency: '',
    notes: '',
    offer: null,
    asking: false,
    outcome: null,
  };
}

function num(v: string): number | null {
  const t = v.trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** What stops ONE line being placed, in words, or null when nothing does. */
export function lineRefusal(line: OrderLine): string | null {
  if (line.outcome && !line.outcome.ok && line.outcome.uncertain) return 'Check the order book before replacing this line; its earlier placement was not confirmed.';
  if (!line.providerId) return 'Name the vendor this line goes to.';
  const q = num(line.quantity);
  if (q == null || q < 1 || !Number.isInteger(q)) {
    return 'State how many, as a whole number of ' + PRICE_UOM_LABEL[line.unitType] + '.';
  }
  if (isMultiplying(line.unitType)) {
    const pack = num(line.bottlesPerUnit);
    if (pack == null || pack < 1 || !Number.isInteger(pack)) {
      // The gateway's own refusal, said before the round trip rather than after
      // it (`CreateOrderDto.bottlesPerUnit`): guessing 12 books twelve times the
      // delivery and guessing 1 books a twelfth of it.
      return `An order in ${PRICE_UOM_LABEL[line.unitType]} needs a pack size — how many bottles are in one.`;
    }
  }
  const p = num(line.price);
  if (line.price.trim() !== '' && (p == null || p <= 0)) {
    return 'A price has to be a number above zero, or be left for the vendor to answer.';
  }
  if (p !== null && p > 0) {
    if (!line.priceUom) return 'State the unit this price is for.';
    const pack = num(line.pricePackSize);
    if (pack == null || pack < 1 || !Number.isInteger(pack) || (!isMultiplying(line.priceUom) && pack !== 1)) return 'State a whole bottle count for the price unit.';
    if (!(CURRENCY_CODES as readonly string[]).includes(line.currency)) return 'State the currency this price is in.';
  }
  return null;
}

export interface NewOrderSheetProps {
  open: boolean;
  onClose: () => void;
  /** Called when the gateway refuses with 403 no_vendors. */
  onNoVendors: () => void;
  /** Called after at least one line was placed, so the ledger refetches. */
  onPlaced?: () => void;
}

export function NewOrderSheet({ open, onClose, onNoVendors, onPlaced }: NewOrderSheetProps) {
  const { activeRestaurantId, user } = useAuth();
  const restaurantId = activeRestaurantId || user?.restaurantId || '';
  const actorId = user?.userId ?? '';
  const scope = `${actorId}:${restaurantId}`;
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const placementGeneration = useRef(0);
  const agreementRequests = useRef(new Map<string, number>());
  const queryClient = useQueryClient();

  const inventory = useInventory();
  const providers = useProviders(restaurantId);

  const [search, setSearch] = useState('');
  const [lines, setLines] = useState<OrderLine[]>([]);
  const [placing, setPlacing] = useState(false);
  /** The last thing that did not happen for the WHOLE act, in words. */
  const [failure, setFailure] = useState<string | null>(null);
  /** What the last save did, counted from the outcomes and never asserted. */
  const [tally, setTally] = useState<string | null>(null);

  // A house switch must never leave the previous house's shelf in the cart.
  useEffect(() => {
    setLines([]);
    setSearch('');
    setFailure(null);
    setTally(null);
    setPlacing(false);
    placementGeneration.current += 1;
    agreementRequests.current.clear();
  }, [scope]);

  const shelf = useMemo(() => (inventory.data ?? []) as Array<Record<string, any>>, [inventory.data]);
  const vendors = useMemo(() => (providers.data ?? []) as Array<Record<string, any>>, [providers.data]);

  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (q === '') return [];
    const taken = new Set(lines.map((l) => l.inventoryId));
    return shelf
      .filter((item) => {
        if (taken.has(item.id)) return false;
        const name = String(item.wineName ?? '').toLowerCase();
        const producer = String(item.producer ?? '').toLowerCase();
        return name.includes(q) || producer.includes(q);
      })
      .slice(0, 6);
  }, [search, shelf, lines]);

  const patch = useCallback((key: string, next: Partial<OrderLine>) => {
    setLines((prev) => prev.map((l) => (l.key === key && !l.outcome?.ok ? { ...l, ...next } : l)));
  }, []);

  /**
   * Ask the new route what was last agreed with this vendor for this item.
   *
   * Asked when the PAIR is complete and re-asked when either half changes,
   * because an agreement is a fact about the pair. A failed request answers
   * `unreadable` from the gateway; a request that throws (no route, no network)
   * is turned into the same state HERE rather than into silence, so the line
   * never renders as "no agreed price" for a reason that is not that.
   */
  const askAgreement = useCallback(
    async (key: string, providerId: string, inventoryId: string) => {
      const request = (agreementRequests.current.get(key) ?? 0) + 1;
      agreementRequests.current.set(key, request);
      const apply = (next: Partial<OrderLine>) => {
        if (!mounted.current || currentScope.current !== scope || agreementRequests.current.get(key) !== request) return;
        setLines((prev) => prev.map((line) => line.key === key && line.providerId === providerId && line.inventoryId === inventoryId && !line.outcome?.ok ? { ...line, ...next } : line));
      };
      patch(key, { asking: true, offer: null });
      try {
        const { data } = await apiClient.get<LastAgreementVM>('/procurement/last-agreement', {
          params: { providerId, inventoryId },
        });
        apply({ asking: false, offer: data ?? null });
      } catch (e) {
        apply({
          asking: false,
          offer: {
            state: 'unreadable',
            sentence: `The last agreement could not be read (${getErrorMessage(e)}). That is a failed read, not an empty book — state the price yourself.`,
          },
        });
      }
    },
    [patch, scope],
  );

  const addLine = (item: Record<string, any>) => {
    setLines((prev) => [...prev, newLine(String(item.id), String(item.wineName ?? EM))]);
    setSearch('');
  };

  const removeLine = (key: string) => setLines((prev) => prev.filter((l) => l.key !== key));

  const shelfError = inventory.isError
    ? `The shelf could not be read (${getErrorMessage(inventory.error)}). Nothing is listed because nothing could be read — this is not an empty shelf.`
    : null;
  const vendorError = providers.isError
    ? `The vendor list could not be read (${getErrorMessage(providers.error)}). Nothing is listed because nothing could be read — this is not a house with no vendors.`
    : null;

  const refusals = useMemo(
    () => new Map(lines.map((l) => [l.key, lineRefusal(l)])),
    [lines],
  );
  const list = useReflow<HTMLUListElement>(lines.map((l) => l.key).join());
  const canPlace =
    !placing && lines.some((l) => !l.outcome?.ok) && lines.every((l) => l.outcome?.ok || refusals.get(l.key) === null);

  /**
   * Place them. One POST per line, and the account is built from what came
   * back — never from what was asked for.
   */
  const place = useAct(async () => {
    if (!canPlace) return false;
    const generation = ++placementGeneration.current;
    // Staleness is the PERSON and the HOUSE (the scope, whose change bumps the
    // generation) — never the access token. The API client refreshes an
    // expired token on a 401 and retries the same request, so a token that
    // changed mid-flight is the ordinary first placement after expiry: the
    // order WAS written, and bailing out here left the sheet on "Placing…"
    // with no receipt, inviting a duplicate order (lane E audit D2).
    const stillCurrent = () => mounted.current && currentScope.current === scope && placementGeneration.current === generation && (!localStorage.getItem('activeRestaurantId') || localStorage.getItem('activeRestaurantId') === restaurantId);
    setPlacing(true);
    setFailure(null);
    setTally(null);

    const attempted = lines.filter((l) => !l.outcome?.ok).length;
    let placed = 0;
    const survivors: OrderLine[] = [];

    for (const line of lines) {
      if (!stillCurrent()) return false;
      if (line.outcome?.ok) { survivors.push(line); continue; }
      try {
        const { data } = await apiClient.post<{ id?: string; orderNumber?: string }>(
          '/procurement/orders',
          {
            inventoryId: line.inventoryId,
            providerId: line.providerId,
            quantity: num(line.quantity),
            unitType: line.unitType,
            bottlesPerUnit: isMultiplying(line.unitType)
              ? (num(line.bottlesPerUnit) ?? undefined)
              : undefined,
            // Left off entirely when the desk stated none. Sending 0 would
            // record that this vendor charges nothing, which nobody said.
            quotedPrice: num(line.price) ?? undefined,
            priceUom: num(line.price) !== null ? line.priceUom : undefined,
            pricePackSize: num(line.price) !== null ? num(line.pricePackSize) : undefined,
            currency: num(line.price) !== null ? line.currency : undefined,
            managerNotes: line.notes.trim() || undefined,
          },
        );
        if (!stillCurrent()) return false;
        if (!data?.id && !data?.orderNumber) throw new Error('Mudavym sent back no receipt for this order. Check the order book before trying again.');
        placed += 1;
        // The placed line leaves the composer, but it leaves a RECEIPT: the
        // account below is what the gateway answered, order number and all.
        survivors.push({
          ...line,
          outcome: { ok: true, orderNumber: data?.orderNumber ?? data?.id ?? EM },
        });
      } catch (e) {
        if (!stillCurrent()) return false;
        const status = (e as { response?: { status?: number; data?: { reason?: string } } })
          ?.response;
        if (status?.status === 403 && status?.data?.reason === 'no_vendors') {
          // The case a pre-flight read can never cover. Stop the loop — every
          // remaining line would be refused for the same reason — say what was
          // placed before it, and hand the page the guard.
          setLines(survivors.concat(lines.slice(survivors.length)));
          setTally(
            placed === 0
              ? 'Nothing was placed.'
              : `${placed} of ${lines.length} were placed before the refusal; the rest are untouched.`,
          );
          setPlacing(false);
          onNoVendors();
          return false;
        }
        const uncertain = !status?.status || status.status >= 500;
        survivors.push({ ...line, outcome: { ok: false, uncertain, message: uncertain
          ? `Placement was not confirmed (${getErrorMessage(e)}). Check the order book before replacing this line.` : getErrorMessage(e) } });
      }
    }

    if (!stillCurrent()) return false;
    setLines(survivors);
    setTally(
      placed === attempted
        ? `All ${placed} ${placed === 1 ? 'line was' : 'lines were'} placed. Each is a pending order waiting for approval; nothing has been sent to a vendor.`
        : `${placed} of ${attempted} were placed. Each remaining line states its refusal or an unconfirmed outcome; check the order book before retrying an unconfirmed placement.`,
    );
    if (placed > 0) {
      await queryClient.invalidateQueries({ queryKey: queryKeys.orders.all });
      onPlaced?.();
    }
    setPlacing(false);
    // Each line says its own outcome; the button only owes the shake.
    if (placed < attempted) throw new Error('not every line was placed');
    return true;
  });

  return (
    <Sheet
      open={open}
      onClose={onClose}
      /* The contract, as the accessible name (sketch 103, 1e). */
      label="Write a new order. Placing it writes one pending order per line, for a person to approve later. Nothing is sent to a vendor and leaving writes nothing."
      title="New order"
      closeLabel="Put it down"
      footer={
        <div className="od-foot">
          <span>It waits for approval. Nothing goes to a vendor yet.</span>
          <ActButton
            tone="none"
            state={place.state}
            doneLabel="Placed"
            failedLabel="Not every line was placed"
            onClick={() => void place.go()}
            disabled={!canPlace}
            data-testid="new-order-place"
            className="od-btn"
            data-main
          >
            {lines.length > 1 ? `Place ${lines.length} orders` : 'Place the order'}
          </ActButton>
        </div>
      }
    >
      <div className="od-sheet">
        <div className="od-field">
          <label htmlFor="no-search">Add an item</label>
          <input
            id="no-search"
            className="od-input"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={inventory.isLoading ? 'Reading the shelf…' : 'Öküzgözü, Banfi, gin…'}
            data-testid="new-order-search"
          />
          {shelfError && (
            <p data-testid="new-order-shelf-error" role="alert" className="od-said-line">
              {shelfError}
            </p>
          )}
          {search.trim() !== '' && (
            <ul className="od-results">
              {matches.length === 0 && !inventory.isLoading && !shelfError && (
                <li className="od-quiet">Nothing on the shelf matches “{search.trim()}”.</li>
              )}
              {matches.map((item) => (
                <li key={String(item.id)}>
                  <button type="button" onClick={() => addLine(item)} data-testid="new-order-add" className="od-btn">
                    {String(item.wineName ?? EM)}
                    {item.wineVintage ? ` ${item.wineVintage}` : ''}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {lines.length === 0 && <p className="od-quiet">No lines yet. Search for what you need and add it.</p>}

        <ul ref={list} className="od-lines">
          {lines.map((line) => {
            const refusal = refusals.get(line.key) ?? null;
            return (
              <li key={line.key} data-key={line.key} data-testid="new-order-line" className="od-line">
                <div className="od-line__top">
                  <b>{line.wineName}</b>
                  <button
                    type="button"
                    onClick={() => removeLine(line.key)}
                    data-testid="new-order-remove"
                    className="od-btn"
                    data-bare
                  >
                    Remove
                  </button>
                </div>

                <div className="od-fields">
                  <div className="od-field od-wide">
                    <label htmlFor={`${line.key}-vendor`}>
                      Vendor
                    </label>
                    <select
                      id={`${line.key}-vendor`}
                      className="od-input"
                      value={line.providerId}
                      data-testid="new-order-vendor"
                      onChange={(e) => {
                        const providerId = e.target.value;
                        patch(line.key, { providerId, offer: null });
                        if (providerId) void askAgreement(line.key, providerId, line.inventoryId);
                      }}
                    >
                      <option value="">
                        {providers.isLoading ? 'Reading the vendors…' : 'Choose a vendor'}
                      </option>
                      {vendors.map((p) => (
                        <option key={String(p.id)} value={String(p.id)}>
                          {String(p.name ?? EM)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="od-field">
                    <label htmlFor={`${line.key}-qty`}>
                      How many
                    </label>
                    <input
                      id={`${line.key}-qty`}
                      className="od-input"
                      inputMode="numeric"
                      value={line.quantity}
                      data-testid="new-order-qty"
                      onChange={(e) => patch(line.key, { quantity: e.target.value })}
                    />
                  </div>

                  <div className="od-field">
                    <label htmlFor={`${line.key}-unit`}>
                      Order unit
                    </label>
                    <select
                      id={`${line.key}-unit`}
                      className="od-input"
                      value={line.unitType}
                      data-testid="new-order-unit"
                      onChange={(e) =>
                        patch(line.key, { unitType: e.target.value as PriceUom })
                      }
                    >
                      {PRICE_UOMS.map((u) => (
                        <option key={u} value={u}>
                          {uomCountWord(2, u)}
                        </option>
                      ))}
                    </select>
                  </div>

                  {isMultiplying(line.unitType) && (
                    <div className="od-field od-wide">
                      <label htmlFor={`${line.key}-pack`}>
                        Bottles in one {line.unitType.replace('_', ' ')}
                      </label>
                      <input
                        id={`${line.key}-pack`}
                        className="od-input"
                        inputMode="numeric"
                        value={line.bottlesPerUnit}
                        data-testid="new-order-pack"
                        onChange={(e) => patch(line.key, { bottlesPerUnit: e.target.value })}
                      />
                    </div>
                  )}

                  <div className="od-field od-wide">
                    <label htmlFor={`${line.key}-price`}>
                      Price (optional)
                    </label>
                    <input
                      id={`${line.key}-price`}
                      className="od-input"
                      inputMode="decimal"
                      value={line.price}
                      placeholder="leave empty to ask the vendor"
                      data-testid="new-order-price"
                      onChange={(e) => patch(line.key, { price: e.target.value })}
                    />
                  </div>
                </div>

                {line.price.trim() && (
                  <div className="od-fields od-next">
                    <label className="od-field">
                      <span>Price unit</span>
                      <select className="od-input" data-testid="new-order-price-unit" value={line.priceUom} disabled={placing || line.outcome?.ok}
                        onChange={(e) => patch(line.key, { priceUom: e.target.value as PriceUom, pricePackSize: isMultiplying(e.target.value as PriceUom) ? '' : '1' })}>
                        <option value="">State the price unit</option>
                        {PRICE_UOMS.map((u) => <option key={u} value={u}>{PRICE_UOM_LABEL[u]}</option>)}
                      </select>
                    </label>
                    <label className="od-field">
                      <span>Currency</span>
                      <select className="od-input" data-testid="new-order-currency" value={line.currency} disabled={placing || line.outcome?.ok} onChange={(e) => patch(line.key, { currency: e.target.value })}>
                        <option value="">State the currency</option>
                        {CURRENCY_CODES.map((code) => <option key={code} value={code}>{currencyLabel(code)}</option>)}
                      </select>
                    </label>
                    {line.priceUom && isMultiplying(line.priceUom) && (
                      <label className="od-field od-wide">
                        <span>Bottles in the price unit</span>
                        <input className="od-input" inputMode="numeric" data-testid="new-order-price-pack" value={line.pricePackSize} disabled={placing || line.outcome?.ok} onChange={(e) => patch(line.key, { pricePackSize: e.target.value })} />
                      </label>
                    )}
                  </div>
                )}

                {line.asking && <p className="od-hint">Reading what was last agreed with this vendor…</p>}
                {/* GREY until it is taken: a figure the person has not taken must
                    never look like a value the line already holds. */}
                {line.offer && (
                  <div className="od-offer" data-testid="new-order-offer" data-state={line.offer.state}>
                    <p>{line.offer.sentence}</p>
                    {line.offer.state === 'found' && line.offer.price != null && (
                      <button
                        type="button"
                        className="od-btn"
                        data-testid="new-order-take-offer"
                        onClick={() =>
                          patch(line.key, { price: String(line.offer?.price ?? ''), priceUom: (line.offer?.priceUom as PriceUom) || '', pricePackSize: line.offer?.pricePackSize != null ? String(line.offer.pricePackSize) : '', currency: line.offer?.currency ?? '' })
                        }
                      >
                        Use this price
                      </button>
                    )}
                  </div>
                )}

                {refusal && (
                  <p className="od-hint" data-testid="new-order-line-refusal">
                    {refusal}
                  </p>
                )}

                {line.outcome && (
                  <p
                    role="status"
                    className={line.outcome.ok ? 'od-hint' : 'od-said-line'}
                    data-testid="new-order-line-outcome"
                    data-ok={line.outcome.ok ? 'true' : 'false'}
                  >
                    {line.outcome.ok
                      ? `Placed as ${line.outcome.orderNumber}. It is pending until somebody approves it.`
                      : line.outcome.uncertain
                        // An unanswered POST may have written the order, so
                        // this line never claims that nothing was written.
                        ? line.outcome.message
                        : `Not placed: ${line.outcome.message}. Nothing was written for this line.`}
                  </p>
                )}
              </li>
            );
          })}
        </ul>

        {vendorError && (
          <p data-testid="new-order-vendor-error" role="alert" className="od-said-line">
            {vendorError}
          </p>
        )}
        {tally && (
          <p role="status" data-testid="new-order-tally" className="od-said">
            {tally}
          </p>
        )}
        {failure && <p role="status" className="od-said-line">{failure}</p>}
      </div>
    </Sheet>
  );
}

export default NewOrderSheet;
