/**
 * Full-screen controls get a 44 px hit area with no change to their box (r111 g6). jsdom has no layout, so the
 * stylesheet is read as text and the three controls are checked for the class that carries it. Rejected here:
 * min-height on the elements, which brings back the head and till-card shift r109/r110 removed.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (f: string) => readFileSync(resolve(__dirname, f), 'utf8');
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '');
const next = strip(read('reports-next.css'));
const flat = strip(read('reports-flat.css'));

/**
 * The body of the `@media (pointer: coarse)` block that holds the `.rp-hit` rule. Not simply the first: another
 * coarse block earlier in the sheet (a merge can add one) would hide the rule from a first-block read (r113).
 */
function coarse(): string {
  let at = next.indexOf('@media (pointer: coarse)');
  while (at >= 0) {
    const open = next.indexOf('{', at);
    let depth = 0;
    for (let i = open; i < next.length; i++) {
      if (next[i] === '{') depth++;
      if (next[i] === '}' && --depth === 0) {
        const body = next.slice(open + 1, i);
        if (/\.rp-hit\s*\{/.test(body)) return body;
        break;
      }
    }
    at = next.indexOf('@media (pointer: coarse)', at + 1);
  }
  return '';
}

describe('.rp-hit', () => {
  it('sits under pointer: coarse, relative, with a centred 44px pseudo-element', () => {
    const c = coarse();
    expect(c).toMatch(/\.rp-hit\s*\{[^}]*position:\s*relative/);
    const before = c.match(/\.rp-hit::before\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(before).toMatch(/width:\s*max\(100%,\s*44px\)/);
    expect(before).toMatch(/height:\s*max\(100%,\s*44px\)/);
    expect(before).toMatch(/translate\(-50%,\s*-50%\)/);
  });

  it('does not size the controls themselves (no layout change)', () => {
    for (const sel of ['rp-flat__back', 'rp-mini', 'rp-working-toggle']) {
      expect(flat).not.toMatch(new RegExp(`\\.${sel}[^{}]*\\{[^}]*min-(height|width)`));
    }
    expect(next).not.toMatch(/\.rp-hit\s*\{[^}]*min-(height|width)/);
  });

  it('is on Back, the compare chip and the working toggle', () => {
    expect(read('CuttingFlat.tsx')).toMatch(/rp-flat__back rp-hit"/);
    // Both compare chips (r114 g4: the window before, and the same weeks last year).
    expect(read('Cutting.tsx')).toMatch(/rp-no-drag rp-hit"\s+aria-pressed=\{mode === 'prior'\}/);
    expect(read('Cutting.tsx')).toMatch(/rp-no-drag rp-hit"\s+aria-pressed=\{mode === 'year'\}/);
    // The working toggle lives in the chart-free chrome on the integ tree (#2041).
    expect(read('rp-plot-chrome.tsx')).toMatch(/rp-working-toggle rp-hit"/);
  });

  it('keeps the working toggle padding in a class, not inline', () => {
    expect(next).toMatch(/\.rp-working-toggle\s*\{\s*padding:\s*2px 0/);
    expect(read('rp-plot-chrome.tsx')).not.toMatch(/padding: '2px 0'/);
  });
});
