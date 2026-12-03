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
  marks: string[];
  /** Each price as it prints ("Glass ₺18,00"); empty prints none, never 0. */
  prices: string[];
  description: string | null;
}

export interface SheetSection {
  heading: string | null;
  lines: SheetLine[];
}

export function MenuSheetLayout({ sections, foot, label }: { sections: SheetSection[]; foot: string; label: string }) {
  return (
    <article className="mdv-menu-print" aria-label={label}>
      {sections.map((section, si) => (
        <section key={si} className="mdv-menu-print__section">
          {section.heading ? <h2 className="mdv-menu-print__heading">{section.heading}</h2> : null}
          <ul className="mdv-menu-print__lines">
            {section.lines.map((line) => (
              <li key={line.key} className="mdv-menu-print__line" data-testid="menu-print-line">
                <div className="mdv-menu-print__row">
                  <span className="mdv-menu-print__name">
                    {line.name}
                    {line.marks.length > 0 ? <span className="mdv-menu-print__marks"> {line.marks.join(' ')}</span> : null}
                  </span>
                  {line.prices.length > 0 ? (
                    <span className="mdv-menu-print__price" data-testid="menu-print-price">
                      {line.prices.join(' · ')}
                    </span>
                  ) : null}
                </div>
                {line.description ? <p className="mdv-menu-print__desc">{line.description}</p> : null}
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
