/**
 * The guest's find on a long menu (r115 menu-r115-g3). A search box that shows only on a menu
 * of 30 or more lines (a wine list). It matches a line's name, second-language name and
 * description, folded so "RAKI" finds "Rakı" and "cafe" finds "Café" (NFD with the marks
 * stripped, dotted and dotless i to i, lower case). A section's heading that matches shows the
 * whole section. It is ANDed with the marks chips (MenuGuestMarks). Prices and fuzzy matching are
 * not matched. A role=status sentence says what is left; it prints, the box does not. No motion in
 * either mode: the guest page has none of its own. Guest closure only: no router, no axios.
 */
import type { SheetSection } from './MenuSheetLayout';
import './menu-guest-find.css';

export const FIND_MIN_LINES = 30;

/** NFD with combining marks stripped, dotted/dotless i to i, lower case. */
export function foldFind(text: string): string {
  return text.replace(/[ıİ]/g, 'i').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export const linesOnMenu = (sections: SheetSection[]) => sections.reduce((n, s) => n + s.lines.length, 0);

/** The sections the query leaves. A matching heading keeps its whole section; empty sections go. */
export function findLines(sections: SheetSection[], query: string): SheetSection[] {
  const q = foldFind(query);
  if (!q) return sections;
  return sections
    .map((section) => {
      if (section.heading && foldFind(section.heading).includes(q)) return section;
      return {
        ...section,
        lines: section.lines.filter((line) =>
          [line.name, line.nameAlt, line.description].some((t) => !!t && foldFind(t).includes(q)),
        ),
      };
    })
    .filter((section) => section.lines.length > 0);
}

/** What the find says: the count it leaves, or that nothing matches. */
export function findSentence(query: string, count: number, matched: number): string {
  const q = query.trim().replace(/\s+/g, ' ');
  if (!q) return '';
  if (matched === 0) return `Nothing on the menu matches ‘${q}’.`;
  if (count === 0) return `No line matches ‘${q}’ with the marks chosen.`;
  return `${count} ${count === 1 ? 'line matches' : 'lines match'} ‘${q}’.`;
}

export function MenuGuestFind({
  query,
  onChange,
  said,
}: {
  query: string;
  onChange: (query: string) => void;
  said: string;
}) {
  return (
    <div className="mdv-gfind" data-testid="menu-guest-find">
      <div className="mdv-gfind__row">
        <label className="mdv-gfind__label" htmlFor="mdv-gfind-input">
          Find on the menu
        </label>
        <input
          id="mdv-gfind-input"
          type="search"
          className="mdv-gfind__input"
          value={query}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              onChange('');
            }
          }}
          data-testid="menu-guest-find-input"
        />
        {query.trim() ? (
          <button type="button" className="mdv-gfind__reset" onClick={() => onChange('')} data-testid="menu-guest-find-reset">
            Show every line
          </button>
        ) : null}
      </div>
      <p role="status" className="mdv-gfind__said" data-testid="menu-guest-find-said">
        {said}
      </p>
    </div>
  );
}
