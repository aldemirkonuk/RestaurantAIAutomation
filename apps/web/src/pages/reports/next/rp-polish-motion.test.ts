/**
 * r115 reports-8: motion that is not transform/opacity is off the sheet. Entering Arrange used to tween ten
 * box-shadows at once (every `.rp-cut` carried a 300 ms shadow transition and took a hairline shadow); the lift
 * now animates only on the dragged or held cutting. [REVERT-FAILS] marks the cases a named mutant fails.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, 'reports-next.css'), 'utf8');
const rule = (selector: string): string => {
  const at = css.indexOf(`${selector} {`);
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
};

describe('the cutting shadow is not tweened by entering Arrange', () => {
  it('[REVERT-FAILS] the resting cutting transitions border and ground only', () => {
    const base = rule('.rp-cut');
    expect(base).toMatch(/transition:\s*border-color var\(--dur-hover\)[^;]*background-color var\(--dur-hover\)[^;]*;/);
    expect(base).not.toMatch(/transition:[^;]*box-shadow/);
  });

  it('[REVERT-FAILS] the arranging hairline sets a shadow and no transition of its own', () => {
    const r = rule(".rp-sheet[data-arranging='true'] .rp-cut");
    expect(r).toMatch(/box-shadow:\s*0 2px 0 0 var\(--paper-2\)/);
    expect(r).not.toMatch(/transition/);
  });

  it('[REVERT-FAILS] the lift still rises on the tuck token, on a dragged cutting and a held one', () => {
    for (const sel of [".rp-sheet[data-arranging='true'] .react-draggable-dragging.rp-grid-item .rp-cut", ".rp-cut[data-held='true']"]) {
      expect(rule(sel), sel).toMatch(/transition:[^;]*box-shadow var\(--rp-tuck/);
    }
  });

  it('no rule on the sheet transitions a layout property', () => {
    for (const m of css.matchAll(/transition:\s*([^;]+);/g)) {
      expect(m[1], m[0]).not.toMatch(/\b(height|width|top|left|margin|padding)\b/);
    }
  });
});
