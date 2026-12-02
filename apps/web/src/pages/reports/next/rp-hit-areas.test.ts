/**
 * Full screen at 375: "Back to the sheet", the compare chip and "Hide the working" were 32, 20 and 18 px
 * high (r110 walk, r111-6). The stylesheet is read as text, since jsdom has no layout: each of the three
 * selectors must sit in the phone-width block with a 44 px minimum height and vertical padding.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(__dirname, 'reports-flat.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** The body of the first `@media (max-width: 639px)` block. */
function phoneBlock(): string {
  const at = css.indexOf('@media (max-width: 639px)');
  let depth = 0;
  for (let i = css.indexOf('{', at); i < css.length; i++) {
    if (css[i] === '{') depth++;
    if (css[i] === '}' && --depth === 0) return css.slice(css.indexOf('{', at) + 1, i);
  }
  return '';
}

function rule(selector: string): string {
  const block = phoneBlock();
  const parts = block.split('}').map((r) => r.split('{'));
  return parts
    .filter(([sel]) => sel && sel.split(',').map((x) => x.trim()).includes(selector))
    .map(([, body]) => body)
    .join(';');
}

describe('full-screen hit areas at phone width', () => {
  for (const sel of ['.rp-flat .rp-flat__back', '.rp-flat .rp-mini', '.rp-flat .rp-working-toggle']) {
    it(`${sel} is at least 44px high, by padding`, () => {
      const body = rule(sel);
      expect(body).toMatch(/min-height:\s*44px/);
      expect(body).toMatch(/padding-top:\s*\d+px/);
      expect(body).toMatch(/padding-bottom:\s*\d+px/);
    });
  }
});
