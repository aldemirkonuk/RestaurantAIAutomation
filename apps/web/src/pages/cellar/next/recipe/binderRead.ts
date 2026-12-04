/**
 * Import a spec binder (r111 drinks-g4): a whole binder of specs pasted at
 * once becomes proposed drinks. Pure: nothing is matched, made or saved here.
 *
 * - A blank line splits drinks. A block's first line is its name.
 * - "Method:", "Glass:" and "Garnish:" lines become those fields. A "Price:"
 *   line is never read: prices are set on each drink, so none is guessed here.
 * - Every other line goes through parseSpec, so its unit and no-guess rules
 *   hold (a flagged row has an amount and no unit, and is never saved as read).
 * - A name whose folded form (the gateway's name fold) is already on the list,
 *   or met earlier in the same binder, is left out and named. It is never
 *   overwritten.
 * - At most BINDER_MAX drinks are read; each keeps at most MAX_LINES lines.
 */
import { parseSpec, type ProposedLine } from './parseSpec';
import { foldDishText } from '../../../dishes/fold';

/** Case, accents, the dotless ı and runs of spaces folded, as /dishes and the gateway's name fold read a name. */
export const foldName = (s: string) => foldDishText(s.trim().replace(/\s+/g, ' '));

export const BINDER_MAX = 40;
/** The sheet's own cap (RecipeSheet MAX_LINES) and the gateway's ArrayMaxSize. */
export const BINDER_LINES_MAX = 40;
/** Labels in one shelf match: the gateway's ShelfMatchDto ArrayMaxSize(60). */
export const MATCH_MAX = 60;

export interface BinderDrink {
  name: string;
  method: string | null;
  glass: string | null;
  garnish: string | null;
  lines: ProposedLine[];
  /** Lines past BINDER_LINES_MAX, not kept. */
  cut: number;
}

export interface BinderRead {
  drinks: BinderDrink[];
  /** Names left out because the list (or the binder, earlier) already has them. */
  taken: string[];
  /** Drinks past BINDER_MAX, not read. */
  over: number;
}

const FIELD = /^(method|glass|garnish|price)\s*:\s*(.*)$/i;

/** Blocks of non-empty lines, split on blank lines. */
export function splitBinder(text: string): string[][] {
  const blocks: string[][] = [];
  let cur: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim();
    if (l) cur.push(l);
    else if (cur.length) (blocks.push(cur), (cur = []));
  }
  if (cur.length) blocks.push(cur);
  return blocks;
}

export function readBinder(text: string, onList: string[]): BinderRead {
  const seen = new Set(onList.map(foldName));
  const out: BinderRead = { drinks: [], taken: [], over: 0 };
  for (const block of splitBinder(text)) {
    const name = block[0].replace(/:\s*$/, '').trim();
    const fold = foldName(name);
    if (seen.has(fold)) {
      out.taken.push(name);
      continue;
    }
    if (out.drinks.length >= BINDER_MAX) {
      out.over += 1;
      continue;
    }
    seen.add(fold);
    const fields: Record<string, string> = {};
    const rest: string[] = [];
    for (const l of block.slice(1)) {
      const m = FIELD.exec(l);
      if (m) fields[m[1].toLowerCase()] = m[2].trim();
      else rest.push(l);
    }
    const lines = parseSpec(rest.join('\n'));
    out.drinks.push({
      name,
      method: fields.method || null,
      glass: fields.glass || null,
      garnish: fields.garnish || null,
      lines: lines.slice(0, BINDER_LINES_MAX),
      cut: Math.max(0, lines.length - BINDER_LINES_MAX),
    });
  }
  return out;
}

/** A row that cannot be saved as read: no amount, no unit, or a doubted word. */
export const unreadable = (l: ProposedLine) => l.qty == null || l.unit == null || l.flag != null;

/** The distinct counted labels to ask the shelf about, in groups of MATCH_MAX. */
export function matchGroups(drinks: BinderDrink[]): string[][] {
  const labels = [...new Set(drinks.flatMap((d) => d.lines.filter((l) => l.role === 'stocked' && l.label.trim() && l.label.trim().length <= 200).map((l) => l.label.trim())))];
  const groups: string[][] = [];
  for (let i = 0; i < labels.length; i += MATCH_MAX) groups.push(labels.slice(i, i + MATCH_MAX));
  return groups;
}
