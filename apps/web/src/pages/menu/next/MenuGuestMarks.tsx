/**
 * The guest's filter by the marks the menu prints (r114 menu-g4). The chips are the menu's own
 * printed tokens (GF, V, a chilli), folded case-insensitively: a token is a chip only when it is
 * on 2 or more lines, at most 8 chips, and none unless 6 or more lines carry a mark. Choosing
 * several means a line must carry every one (AND). A line without the mark is NOT said to be free
 * of anything (printed-marks.ts: absence is never "free of"); the sentence under the chips says
 * so and sends the guest to the server. No motion in either mode: the guest page has none of its
 * own. Guest closure only: no router, no axios (vite.guest.test.ts).
 */
import type { SheetSection } from './MenuSheetLayout';
import './menu-guest-marks.css';

export const MARK_MIN_LINES = 2;
export const MARK_MIN_MARKED_LINES = 6;
export const MARK_MAX_CHIPS = 8;

export interface MarkChoice {
  /** The folded token a line is matched on. */
  key: string;
  /** The token as the menu first prints it. */
  label: string;
  /** How many lines carry it. */
  lines: number;
}

const fold = (mark: string) => mark.trim().toLowerCase();

/** The chips this menu earns, most-carried first, then in the menu's order. */
export function markChoices(sections: SheetSection[]): MarkChoice[] {
  const seen = new Map<string, MarkChoice>();
  let marked = 0;
  for (const section of sections) {
    for (const line of section.lines) {
      const keys = new Set<string>();
      for (const mark of line.marks) {
        const key = fold(mark);
        if (!key || keys.has(key)) continue;
        keys.add(key);
        const choice = seen.get(key) ?? { key, label: mark.trim(), lines: 0 };
        choice.lines += 1;
        seen.set(key, choice);
      }
      if (keys.size > 0) marked += 1;
    }
  }
  if (marked < MARK_MIN_MARKED_LINES) return [];
  const order = [...seen.values()];
  return order
    .filter((c) => c.lines >= MARK_MIN_LINES)
    .sort((a, b) => b.lines - a.lines || order.indexOf(a) - order.indexOf(b))
    .slice(0, MARK_MAX_CHIPS);
}

/** The lines that carry every chosen mark; a section left with none is not shown. */
export function linesMarked(sections: SheetSection[], chosen: string[]): SheetSection[] {
  if (chosen.length === 0) return sections;
  return sections
    .map((section) => ({
      ...section,
      lines: section.lines.filter((line) => {
        const keys = new Set(line.marks.map(fold));
        return chosen.every((k) => keys.has(k));
      }),
    }))
    .filter((section) => section.lines.length > 0);
}

const listed = (labels: string[]) =>
  labels.length <= 1 ? labels.join('') : `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;

/** What the filter shows, in words that never say a line is free of anything. */
export function shownSentence(count: number, labels: string[]): string {
  const these = labels.length === 1 ? 'the mark' : 'these marks';
  return `Showing the ${count} ${count === 1 ? 'line' : 'lines'} the menu marks ${listed(labels)}. A line without ${these} may or may not suit; ask your server.`;
}

export function MenuGuestMarks({
  choices,
  chosen,
  shown,
  onChange,
}: {
  choices: MarkChoice[];
  chosen: string[];
  /** How many lines the chosen marks leave on the page. */
  shown: number;
  onChange: (chosen: string[]) => void;
}) {
  if (choices.length === 0) return null;
  const labels = choices.filter((c) => chosen.includes(c.key)).map((c) => c.label);
  const toggle = (key: string) => onChange(chosen.includes(key) ? chosen.filter((k) => k !== key) : [...chosen, key]);
  return (
    <div className="mdv-gmarks" data-testid="menu-guest-marks">
      <div className="mdv-gmarks__chips" role="group" aria-label="Show the lines the menu marks">
        {choices.map((c) => (
          <button
            key={c.key}
            type="button"
            className="mdv-gmarks__chip"
            aria-pressed={chosen.includes(c.key)}
            onClick={() => toggle(c.key)}
            data-testid="menu-guest-mark"
          >
            {c.label}
          </button>
        ))}
        {chosen.length > 0 ? (
          <button type="button" className="mdv-gmarks__reset" onClick={() => onChange([])} data-testid="menu-guest-marks-reset">
            Show every line
          </button>
        ) : null}
      </div>
      <p role="status" className="mdv-gmarks__said" data-testid="menu-guest-marks-said">
        {chosen.length > 0 ? shownSentence(shown, labels) : ''}
      </p>
    </div>
  );
}
