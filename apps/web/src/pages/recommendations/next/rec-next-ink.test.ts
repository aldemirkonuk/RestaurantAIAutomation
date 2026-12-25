/**
 * Charcoal-ground headings must carry their OWN ink token.
 *
 * globals.css sets `h1`/`h2`/`p` directly on the element (globals.css:129-136
 * for the headings, :157 for `p`) — a declaration on the element itself beats
 * anything a `.mudavym` ancestor only resolves as a custom property, so any
 * heading or paragraph in this stylesheet with no `color` of its own renders
 * dark-on-dark against the decided Warm Charcoal ground (ADR 0042): the title
 * and the two bare `h2` rules measured 1.07:1 and 1.02:1 in a real browser
 * render (see the lane scratchpad's before/after capture); CatalogView's
 * expanded detail (`.rc-said` wrapping bare `<p>` tags, CatalogView.tsx:255-273)
 * measured 2.47:1 for the same reason one level down — `.rc-said` sets color
 * on itself, but that does not reach a child `<p>` once globals.css's `p`
 * rule matches it directly.
 *
 * This test reads the SHIPPED stylesheet off disk (never a copy pasted here,
 * mirroring styles/mudavym-ground.test.ts) and asserts each selector's
 * DECLARED `color`, not a resolved computed value — jsdom paints nothing, so
 * this proves the rule text carries the token, never the pixels. The real
 * pixels are the harness capture (must_fix #3), not this file.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

const CSS_PATH = join(__dirname, 'rec-next.css');
/** The page's title is the shared head's. */
const KIT_PATH = join(__dirname, '../../../components/mudavym/page-kit.css');

let sheet: CSSStyleSheet;

function install(): void {
  const style = document.createElement('style');
  style.id = 'rec-next-under-test';
  style.textContent = readFileSync(CSS_PATH, 'utf8');
  document.head.appendChild(style);
  const installed = style.sheet;
  // Absence is not health (see mudavym-ground.test.ts): if jsdom silently
  // dropped the sheet, every assertion below would find no rule and this
  // test would fail loud rather than pass vacuously.
  if (!installed || installed.cssRules.length === 0) {
    throw new Error(
      'rec-next.css did not parse in jsdom — the assertions below would ' +
        'have been vacuous. Fix the harness, do not delete the test.',
    );
  }
  sheet = installed;
}

/** The LAST rule with this exact selector text (later wins the cascade on a tie). */
function ruleFor(selectorText: string): CSSStyleRule {
  const rules = Array.from(sheet.cssRules) as CSSStyleRule[];
  const matches = rules.filter((r) => 'selectorText' in r && r.selectorText === selectorText);
  if (matches.length === 0) {
    throw new Error(`no rule found for selector ${JSON.stringify(selectorText)} in rec-next.css`);
  }
  return matches[matches.length - 1];
}

beforeAll(install);

describe('headings on the charcoal ground declare their own --ink-* token', () => {
  it('the shared head gives the title an --ink-* token', () => {
    expect(readFileSync(KIT_PATH, 'utf8')).toMatch(/\.mdv-head h1 \{[^}]*[ ;]color: var\(--ink-\d/);
  });

  for (const selector of ['.rc-section-head h2', '.rc-dayhead h2', '.rc-sheet-title']) {
    it(`${selector} sets color to a var(--ink-*) token, not the inherited default`, () => {
      const rule = ruleFor(selector);
      expect(rule.style.color).toMatch(/^var\(--ink-\d/);
    });
  }
});

describe('CatalogView\'s expanded detail survives globals.css\'s bare `p` rule', () => {
  it('.rc-said p inherits the wrapper\'s ink instead of taking its own color', () => {
    const rule = ruleFor('.rc-said p');
    expect(rule.style.color.trim()).toBe('inherit');
  });

  it('a paragraph under a closed explanation inherits too', () => {
    expect(ruleFor('.rc-page .mdv-why__body p').style.color.trim()).toBe('inherit');
  });

  it('.rc-said itself still declares an --ink-* token — inherit has to inherit something', () => {
    const rule = ruleFor('.rc-said');
    expect(rule.style.color).toMatch(/^var\(--ink-\d/);
  });
});

/**
 * A control that cannot run is dimmed wherever it sits. `.rc-follow` restyles
 * its live siblings at a higher specificity, the way `.rc-section-head h2` once
 * re-brightened a dimmed heading, so this builds the real nesting and lets the
 * cascade decide. jsdom returns the winning declaration's literal text.
 */
describe('a control that cannot run stays dim among live ones', () => {
  it.each(['rc-controls', 'rc-controls rc-follow'])('in .%s', (group) => {
    const wrap = document.createElement('div');
    wrap.className = group;
    const live = wrap.appendChild(document.createElement('button'));
    live.className = 'rc-quiet';
    const dark = wrap.appendChild(document.createElement('button'));
    dark.className = 'rc-dark';
    dark.disabled = true;
    document.body.appendChild(wrap);
    try {
      expect(getComputedStyle(dark).color).toMatch(/^var\(--ink-4/);
      expect(getComputedStyle(live).color).not.toMatch(/^var\(--ink-4/);
    } finally {
      wrap.remove();
    }
  });
});
