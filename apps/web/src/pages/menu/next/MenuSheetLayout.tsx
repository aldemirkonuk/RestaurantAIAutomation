/**
 * The menu as a guest reads it: sections in printed order, each line's name, printed marks,
 * prices and description. Shared by the printed menu (`/menu/print`, #2636) and the guest
 * link page (`/m/:token`, r111 menu-g1), so the two never drift. It formats nothing: each
 * caller hands it the words, prices already said in the house's money. No motion.
 */
import './menu-print.css';

export interface SheetLine {
  key: string;
  name: string;
  /** The same line's name in a second printed language (r111 menu-g3): printed "Name · Alt". */
  nameAlt?: string | null;
  marks: string[];
  /** Each price as it prints ("Glass ₺18,00"); empty prints none, never 0. */
  prices: string[];
  /** r112 menu-g1 (guest link only; the printed menu never sets it): "Sold out today" where the prices go. */
  soldOut?: boolean;
  description: string | null;
  /** r113 menu-g2b: the line's printed options as words ("Options: add chicken +₺4.00"), or null. */
  options?: string | null;
}

export interface SheetSection {
  heading: string | null;
  lines: SheetLine[];
}

export function MenuSheetLayout({
  sections,
  foot,
  label,
  anchorPrefix,
}: {
  sections: SheetSection[];
  foot: string;
  label: string;
  /** r113 menu-r113-g4 (guest link only): each section gets id `${anchorPrefix}-${index}` for the section bar. */
  anchorPrefix?: string;
}) {
  return (
    <article className="mdv-menu-print" aria-label={label}>
      {sections.map((section, si) => (
        <section key={si} id={anchorPrefix ? `${anchorPrefix}-${si}` : undefined} className="mdv-menu-print__section">
          {section.heading ? <h2 className="mdv-menu-print__heading">{section.heading}</h2> : null}
          <ul className="mdv-menu-print__lines">
            {section.lines.map((line) => (
              <li key={line.key} className="mdv-menu-print__line" data-testid="menu-print-line">
                <div className="mdv-menu-print__row">
                  <span className="mdv-menu-print__name">
                    {line.name}
                    {line.nameAlt ? <span className="mdv-menu-print__alt" data-testid="menu-print-alt"> · {line.nameAlt}</span> : null}
                    {line.marks.length > 0 ? <span className="mdv-menu-print__marks"> {line.marks.join(' ')}</span> : null}
                  </span>
                  {line.soldOut ? (
                    <span className="mdv-menu-print__price" data-testid="menu-print-sold-out">
                      Sold out today
                    </span>
                  ) : line.prices.length > 0 ? (
                    <span className="mdv-menu-print__price" data-testid="menu-print-price">
                      {line.prices.map((p, i) => (
                        <span key={p}>
                          {i > 0 ? ' ' : null}
                          <span className="mdv-menu-print__figure">{i > 0 ? `· ${p}` : p}</span>
                        </span>
                      ))}
                    </span>
                  ) : null}
                </div>
                {line.description ? <p className="mdv-menu-print__desc">{line.description}</p> : null}
                {line.options ? (
                  <p className="mdv-menu-print__desc" data-testid="menu-print-options">
                    {line.options}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
      <footer className="mdv-menu-print__foot" data-testid="menu-print-foot">
        {foot}
      </footer>
    </article>
  );
}
