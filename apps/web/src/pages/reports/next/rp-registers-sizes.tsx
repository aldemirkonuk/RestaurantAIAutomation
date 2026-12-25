/**
 * "How big the checks run" (r115 reports-g3): the window's checks by size, in
 * the gateway's bands (`sizes` on the till window, #3260).
 *
 * ONE READ: the till's own URL for the window it shows (`?days=N`), the same
 * one "When the till rings" reads. `readRaw` keys a payload by URL, so the
 * till, the hours and this cutting on one sheet cost one GET. Against last
 * year the till reads its own `&compare=year` URL, and this one and the hours
 * share the plain one.
 *
 * Session's calls (r115): a cutting of its own, so it can be read beside the
 * till; OFF on new and stored sheets (not in IDS_ADDED_IN_V3), so no card
 * moves; bars count CHECKS, and each band's takings ride its tip and the
 * table; $0 checks and refunds are said and tabled, never drawn as a band,
 * because neither is a size a guest's check ran to.
 */
import { ZONE_FIRST, zoneUnsetSay } from './rp-registers-trade';
import { EM, countOf, figure, moneyIn, num, shortDay } from './rp-format';
import { analysis, obj, str } from './rp-spec';
import type { CatSeries, Fig, TableSpec } from './rp-view';
import { bandLabel, bandWords, decodeSizes, shareWords, type CheckSizes } from './rp-sizes';

export interface SizesRead {
  posConnected: boolean;
  salesWithheld: boolean;
  zoneUnset: boolean;
  from: string;
  to: string;
  days: number;
  timezone: string | null;
  checkCount: number | null;
  pricedCheckCount: number | null;
  /** Null from a gateway that does not band the till. */
  sizes: CheckSizes | null;
}

const only = (say: ReturnType<typeof zoneUnsetSay> | string, glance?: Fig) => ({ say, glance, figures: [], notes: [], basis: [] });

export const sizes = analysis<SizesRead>({
  title: 'How big the checks run',
  register: 'till register by check size',
  answers: 'What size a usual check is, and how far the big ones run',
  window: (ctx) => `the last ${ctx.days} days of POS checks by size`,
  path: (rid, ctx) => `/analytics/pos-revenue/${rid}?days=${ctx.days}`,
  followsWindow: true,
  readers: ['owner', 'manager'],
  graphs: ['bars', 'table'],
  graphNote:
    'Bars, one for each size of check, smallest first, or the table. No line: one size is not a later moment than another, so nothing runs between them.',
  select: (raw) => {
    const d = obj(raw);
    return {
      posConnected: d.posConnected === true,
      salesWithheld: d.salesWithheld === true,
      zoneUnset: d.zoneUnset === true,
      from: str(d.from),
      to: str(d.to),
      days: num(d.days) ?? 0,
      timezone: str(d.timezone) || null,
      checkCount: num(d.checkCount),
      pricedCheckCount: num(d.pricedCheckCount),
      sizes: decodeSizes(d.sizes),
    };
  },
  view: (w, ctx) => {
    const money = moneyIn(ctx.currency);
    if (w.salesWithheld)
      return { ...only('The till register is written for owners and managers. Nothing below is claimed.'), withheld: true };
    if (!w.posConnected)
      return only('No POS check has ever landed for this restaurant, so none has a size to read. That is an absent feed, not a house of small checks.');
    if (w.zoneUnset) return only(zoneUnsetSay('no check can be filed on the house’s day yet'), ZONE_FIRST);
    const s = w.sizes;
    if (!s) return only('The till answered without its check sizes, so there is nothing to draw yet.');
    const priced = s.paidChecks + s.zeroChecks + s.refundChecks;
    if (w.checkCount === 0) return only('The till answered, and no check fell inside this window.', { label: 'Checks', value: figure(0) });
    if (priced === 0)
      return only(
        w.checkCount != null
          ? `${countOf(w.checkCount, 'check rang', 'checks rang')} and none carried a total, so no size is known.`
          : 'No check in this window carried a total, so no size is known.',
        w.checkCount ? { label: 'Checks with no total', value: figure(w.checkCount) } : undefined,
      );

    const apart = [
      ...(s.zeroChecks > 0 ? [`${countOf(s.zeroChecks, 'check', 'checks')} came to ${money(0)}`] : []),
      ...(s.refundChecks > 0
        ? [`${countOf(s.refundChecks, 'check was a refund', 'checks were refunds')} (${money(s.refundCents / 100, 'table')})`]
        : []),
    ].join(' and ');
    if (s.paidChecks === 0) return only(`No check in this window came to more than ${money(0)}: ${apart}.`, { label: `Checks above ${money(0)}`, value: figure(0) });

    const unpriced = w.checkCount != null && w.checkCount > priced ? w.checkCount - priced : 0;
    const notes: string[] = [];
    if (apart)
      notes.push(`${apart}. ${s.zeroChecks + s.refundChecks === 1 ? 'It is' : 'They are'} in the table, not in the bars or the figures above.`);
    if (unpriced > 0)
      notes.push(
        `${countOf(unpriced, 'check', 'checks')} carried no total, so ${unpriced === 1 ? 'its size is' : 'their sizes are'} not known and ${unpriced === 1 ? 'it is' : 'they are'} in no band.`,
      );
    const figures = [
      { label: 'Median check', value: money(s.medianCents == null ? null : s.medianCents / 100, 'table'), note: 'Needs a check above nothing' },
      { label: '9 in 10 at or under', value: money(s.p90Cents == null ? null : s.p90Cents / 100, 'table'), note: 'Needs a check above nothing' },
      { label: 'Checks in the bars', value: figure(s.paidChecks) },
    ];
    const basis = [
      `Checks that were not voided, from ${w.from ? shortDay(w.from) : EM} to ${w.to ? shortDay(w.to) : EM}, today so far included, each filed on the house's day${w.timezone ? ` in ${w.timezone}` : ''}.`,
      'Every band is the same width except the last, which is open and holds the few largest. A check on an edge is in the band that starts there.',
      'The median is the middle check by size: half came to that or less. It is not the average check on the till, which a few large checks pull up.',
    ];
    const getCats = (): CatSeries => ({
      data: s.bands.map((b) => ({
        label: bandLabel(b, money),
        value: b.checks,
        full: bandWords(b, money),
        note: `${shareWords(b.checks, priced)} of checks, ${money(b.revenueCents / 100, 'table')} taken on them`,
      })),
      xLabel: 'check size',
      yLabel: 'checks',
      unit: 'checks',
      format: (v) => figure(v),
      measureLabel: 'Checks',
    });
    const getTable = (): TableSpec => {
      const row = (key: string, name: string, at: number, checks: number, cents: number) => ({
        key,
        cells: [name, figure(checks), shareWords(checks, priced), money(cents / 100, 'table')],
        raw: [at, checks, checks / priced, cents],
      });
      return {
        cols: [
          { key: 'size', label: 'Check size' },
          { key: 'checks', label: 'Checks', numeric: true },
          { key: 'share', label: 'Share of checks', numeric: true },
          { key: 'taken', label: 'Taken', numeric: true },
        ],
        rows: [
          ...(s.refundChecks > 0 ? [row('refunds', 'Refunds', -2, s.refundChecks, s.refundCents)] : []),
          ...(s.zeroChecks > 0 ? [row('zero', `Came to ${money(0)}`, -1, s.zeroChecks, 0)] : []),
          ...s.bands.map((b) => row(`${b.fromCents}`, bandWords(b, money), b.fromCents, b.checks, b.revenueCents)),
        ],
        whole: true,
      };
    };
    return {
      get cats() {
        return getCats();
      },
      get table() {
        return getTable();
      },
      figures,
      notes,
      basis,
    };
  },
});
