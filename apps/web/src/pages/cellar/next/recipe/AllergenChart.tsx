/**
 * The house allergen chart (r112 inventory-g5): every dish and every drink on
 * the house's lists against the 14 EU allergens (1169/2011 Annex II), one
 * sheet, printable for the pass or the wall. Opened from /dishes and
 * /cocktails ("Allergen chart"); every role may open it, it carries no money.
 *
 * Each row is read from the lists' own RowAllergens (the figures reads behind
 * the Allergens column), so the chart and the column cannot disagree: an
 * allergen is Free only when the gateway stated it free for the recipe, which
 * it does only when every line states it free (DD-r110-41). Nothing is ever
 * printed blank: a recipe not written yet reads "No recipe" across its row, a
 * row whose allergens were not read reads "Could not be read", and a status the
 * chart does not know reads "Not stated", never Free.
 *
 * On paper the chart prints alone (html[data-print-chart], cellar-next.css):
 * one table per section, the header row repeated on every page, a glyph beside
 * every word so a black-and-white printer keeps the meaning. No animation of
 * its own: the Sheet carries the house's one overlay motion (ADR 0112).
 */
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { Sheet } from '../../../../components/mudavym/Sheet';
import { useAuth } from '../../../../contexts/AuthContext';
import { apiClient } from '../../../../services/api/client';
import type { AllergenStatus, RowAllergens } from '../../../../services/api/recipes';
import { useCocktailRegister } from '../useCellarNextData';
import { ALLERGEN_KEYS, allergenWord } from './ListAllergens';
import { dishFiguresKey, dishesKey, drinkFiguresKey, useDishes, useDishFigures, useDrinkFigures } from './useRecipe';

const FLAG = 'data-print-chart';

/** What one cell, or one whole row, says. */
export type ChartWord = 'contains' | 'may_contain' | 'free' | 'not_stated' | 'unread' | 'no_recipe';

export const CHART_WORDS: Record<ChartWord, string> = {
  contains: 'Contains',
  may_contain: 'May contain',
  free: 'Free',
  not_stated: 'Not stated',
  unread: 'Could not be read',
  no_recipe: 'No recipe',
};

/** A glyph beside each word, so a black-and-white print keeps the meaning at a glance. */
export const CHART_GLYPHS: Record<ChartWord, string> = {
  contains: '●',
  may_contain: '◐',
  free: '○',
  not_stated: '?',
  unread: '!',
  no_recipe: '–',
};

/** One row: read (a status per allergen), or one word across the row. */
export type ChartRead = { kind: 'read'; status: Record<string, AllergenStatus> } | { kind: 'unread' } | { kind: 'no_recipe' };

export interface ChartRow {
  id: string;
  name: string;
  section: string | null;
  read: ChartRead;
}

/**
 * A row's read from what its list's figures said. `figuresRead` false (the
 * figures read failed, or is still out) is unread for every row; a row the
 * figures do not hold, or an older gateway's row without allergens, is unread
 * too: not known is never free.
 */
export function chartRead(
  f: { hasRecipe: boolean; allergens?: RowAllergens | null } | undefined,
  figuresRead: boolean,
): ChartRead {
  if (!figuresRead || !f) return { kind: 'unread' };
  if (!f.hasRecipe) return { kind: 'no_recipe' };
  if (!f.allergens || !f.allergens.readable) return { kind: 'unread' };
  return { kind: 'read', status: f.allergens.status };
}

/** One allergen's word for a read row. Only a stated status is said as such; anything else is Not stated. */
export function cellWord(status: Record<string, AllergenStatus>, key: string): ChartWord {
  const s = status[key];
  return s === 'contains' || s === 'may_contain' || s === 'free' ? s : 'not_stated';
}

/** Rows grouped by section, sections A to Z with "No section" last, rows A to Z inside each. */
export function bySection(rows: ChartRow[]): Array<{ section: string | null; rows: ChartRow[] }> {
  const groups = new Map<string | null, ChartRow[]>();
  for (const r of rows) {
    const key = r.section?.trim() ? r.section.trim() : null;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : a.localeCompare(b)))
    .map(([section, rs]) => ({ section, rows: [...rs].sort((x, y) => x.name.localeCompare(y.name)) }));
}

function Word({ w }: { w: ChartWord }) {
  return (
    <>
      <span aria-hidden="true" className="cl-chart-glyph">{CHART_GLYPHS[w]}</span> {CHART_WORDS[w]}
    </>
  );
}

function ChartTable({ caption, head, rows }: { caption: string; head: string; rows: ChartRow[] }) {
  return (
    <table className="cl-table cl-chart-table">
      <caption className="cl-sec" style={{ textAlign: 'left', padding: '10px 0 6px' }}>{caption}</caption>
      <thead>
        <tr>
          <th scope="col">{head}</th>
          {ALLERGEN_KEYS.map((k) => (
            <th key={k} scope="col">{allergenWord(k)}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const read = r.read;
          return (
            <tr key={r.id} data-testid={`chart-row-${r.id}`}>
              <th scope="row" style={{ fontWeight: 600 }}>{r.name}</th>
              {read.kind === 'read' ? (
                ALLERGEN_KEYS.map((k) => {
                  const w = cellWord(read.status, k);
                  return (
                    <td key={k} data-testid={`chart-${r.id}-${k}`} data-word={w}>
                      <Word w={w} />
                    </td>
                  );
                })
              ) : (
                <td colSpan={ALLERGEN_KEYS.length} data-testid={`chart-${r.id}-all`} data-word={read.kind}>
                  <Word w={read.kind} />
                </td>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

interface Side {
  noun: 'Dishes' | 'Drinks';
  head: 'Dish' | 'Drink';
  /** Null while the names are read, or when they could not be. */
  rows: ChartRow[] | null;
  loading: boolean;
  /** Why the names could not be read; null when they were. */
  namesUnread: string | null;
  /** True when the figures (the allergens) could not be read: every row says so. */
  allergensUnread: boolean;
  /** A note under the side's heading (a list read short), or null. */
  note: string | null;
}

function SideTables({ side }: { side: Side }) {
  const lower = side.noun.toLowerCase();
  if (side.loading) return <p className="cl-said" role="status">Reading the {lower}…</p>;
  if (!side.rows) {
    return (
      <p className="cl-said" role="alert" data-testid={`chart-${lower}-unread`}>
        <Word w="unread" />: the {lower} ({side.namesUnread ?? 'no reason given'}). They are unread, not absent, so none is on this chart.
      </p>
    );
  }
  if (side.rows.length === 0) return <p className="cl-said" data-testid={`chart-${lower}-none`}>No {lower} on this house’s list.</p>;
  return (
    <>
      {side.allergensUnread ? (
        <p className="cl-said" role="status" data-testid={`chart-${lower}-allergens-unread`}>
          The {lower}’ allergens could not be read just now, so every row says so.
        </p>
      ) : null}
      {side.note ? <p className="cl-note" data-testid={`chart-${lower}-note`}>{side.note}</p> : null}
      {bySection(side.rows).map((g) => (
        <div key={g.section ?? ''} className="cl-chart-section" style={{ overflowX: 'auto' }}>
          <ChartTable caption={`${side.noun} · ${g.section ?? 'No section'}`} head={side.head} rows={g.rows} />
        </div>
      ))}
    </>
  );
}

/** The house's clock (GET /settings/time-zone, every role). Null when unstated or unread. */
function useHouseZone(): string | null {
  const { activeRestaurantId } = useAuth();
  const q = useQuery({
    queryKey: ['settings', 'time-zone', activeRestaurantId ?? null],
    enabled: Boolean(activeRestaurantId),
    queryFn: async () => (await apiClient.get<{ zone: string | null; readable: boolean }>('/settings/time-zone')).data,
    staleTime: 5 * 60_000,
  });
  return q.data?.readable && q.data.zone ? q.data.zone : null;
}

/** "3 Dec 2026, 14:05" on the house's clock; on the reader's when the house has not stated one, and says so. */
export function sayReadAt(ms: number, zone: string | null): string {
  const opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' };
  if (zone) {
    try {
      return new Date(ms).toLocaleString(undefined, { ...opts, timeZone: zone });
    } catch {
      /* a zone this browser cannot resolve: the device's clock, said as such */
    }
  }
  return `${new Date(ms).toLocaleString(undefined, opts)} (this device’s clock: the house’s time zone is not known)`;
}

function useSides(): { dishes: Side; drinks: Side; readAt: number | null } {
  const { activeRestaurantId: rid } = useAuth();
  const qc = useQueryClient();
  const dishes = useDishes();
  const dishFigures = useDishFigures();
  const drinks = useCocktailRegister(true);
  const drinkFigures = useDrinkFigures(true);

  const dishRows: ChartRow[] | null = dishes.data
    ? dishes.data.map((d) => ({ id: d.id, name: d.name, section: d.section, read: chartRead(dishFigures.byId?.get(d.id), Boolean(dishFigures.byId)) }))
    : null;
  const drinkRows: ChartRow[] | null = drinks.data
    ? drinks.data.rows.map((c) => ({
        id: c.id,
        name: c.display_name?.trim() || c.name,
        section: c.menu_section,
        read: chartRead(drinkFigures.byId?.get(c.id), Boolean(drinkFigures.byId)),
      }))
    : null;

  // The chart is as old as its oldest read.
  const stamps = [dishesKey(rid), dishFiguresKey(rid), ['cellar', 'cocktails', rid], drinkFiguresKey(rid)]
    .map((key) => qc.getQueryState(key)?.dataUpdatedAt ?? 0)
    .filter((t) => t > 0);

  return {
    dishes: {
      noun: 'Dishes',
      head: 'Dish',
      rows: dishRows,
      loading: dishes.loading || (Boolean(dishRows) && dishFigures.loading),
      namesUnread: dishes.error,
      allergensUnread: Boolean(dishFigures.error),
      note: null,
    },
    drinks: {
      noun: 'Drinks',
      head: 'Drink',
      rows: drinkRows,
      loading: drinks.loading || (Boolean(drinkRows) && drinkFigures.loading),
      namesUnread: drinks.error,
      allergensUnread: Boolean(drinkFigures.error),
      note: drinks.data?.truncated
        ? `Only the first ${drinks.data.rows.length} of ${drinks.data.count} drinks were read; the rest are not on this chart.`
        : null,
    },
    readAt: stamps.length ? Math.min(...stamps) : null,
  };
}

function ChartBody({ dishes, drinks, readAt, zone }: { dishes: Side; drinks: Side; readAt: number | null; zone: string | null }) {
  return (
    <div className="cl-chart" data-testid="allergen-chart">
      <p className="cl-note" data-testid="chart-read-at">
        {readAt === null ? 'Not read yet.' : `Read at ${sayReadAt(readAt, zone)}.`} From recipes as recorded.
      </p>
      <p className="cl-note" data-testid="chart-legend">
        {(['contains', 'may_contain', 'free', 'not_stated', 'unread', 'no_recipe'] as ChartWord[]).map((w, i) => (
          <span key={w}>
            {i ? ' · ' : ''}
            <Word w={w} />
          </span>
        ))}
      </p>
      <SideTables side={dishes} />
      <SideTables side={drinks} />
    </div>
  );
}

function AllergenChartSheet({ onClose }: { onClose: () => void }) {
  const { dishes, drinks, readAt } = useSides();
  const zone = useHouseZone();
  const [printing, setPrinting] = useState(false);
  const reading = dishes.loading || drinks.loading;

  // The flag is on only while this chart is the thing being printed: afterprint
  // ends the printing, and the cleanup below (or closing the sheet) takes it off.
  useEffect(() => {
    if (!printing) return;
    const root = document.documentElement;
    const done = () => setPrinting(false);
    root.setAttribute(FLAG, '');
    window.addEventListener('afterprint', done, { once: true });
    window.print();
    return () => {
      window.removeEventListener('afterprint', done);
      root.removeAttribute(FLAG);
    };
  }, [printing]);

  return (
    <Sheet
      open
      onClose={onClose}
      wide
      label="The house allergen chart: every dish and drink against the 14 allergens, from the recipes as recorded. Printing writes nothing; closing writes nothing."
      eyebrow="Allergens"
      title="Allergen chart"
      closeLabel="Close"
      action={
        <button type="button" className="cl-btn cl-focus" onClick={() => setPrinting(true)} disabled={reading} data-testid="chart-print">
          <Printer size={13} aria-hidden />
          {reading ? 'Reading…' : 'Print'}
        </button>
      }
    >
      <ChartBody dishes={dishes} drinks={drinks} readAt={readAt} zone={zone} />
      {printing
        ? createPortal(
            <div className="cl-print-chart">
              <h1>Allergen chart</h1>
              <ChartBody dishes={dishes} drinks={drinks} readAt={readAt} zone={zone} />
            </div>,
            document.body,
          )
        : null}
    </Sheet>
  );
}

/** The "Allergen chart" button on /dishes and /cocktails; the sheet (and its reads) mount only when opened. */
export default function AllergenChartButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="cl-btn cl-focus" onClick={() => setOpen(true)} data-testid="allergen-chart-open">
        Allergen chart
      </button>
      {open ? <AllergenChartSheet onClose={() => setOpen(false)} /> : null}
    </>
  );
}
