// r112 drinks-4 (walk W2): the owner sheets are portalled out of .cl-rcp, so their buttons, picker search and picks
// were 30 px tall at 375. The one rule is read from the touch @media block, as the page's own rule is.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (f: string) => readFileSync(join(__dirname, f), 'utf8');
// The .cl-sheet rule moved into recipe-bits.css with the swap sheet's other cl-* rules (r112 inventory g8), which
// cellar-next.css imports first, so the rule is read from both.
const css = read('cellar-next.css') + read('recipe/recipe-bits.css');

describe('owner sheets are a thumb target on a phone or a coarse pointer', () => {
  it('the touch @media block gives .cl-sheet buttons, boxes and picks a 44 px floor', () => {
    const block = css.match(/@media \(max-width: 719px\), \(pointer: coarse\) \{\s*\.cl-sheet \.cl-btn,[^}]*\}[^}]*\}\s*\}/)?.[0] ?? '';
    expect(block).toMatch(/\.cl-sheet \.cl-btn,/);
    expect(block).toMatch(/\.cl-sheet \.cl-field,/);
    expect(block).toMatch(/\.cl-sheet \.cl-rcp-pick \{ min-height: 44px; \}/);
    expect(block).toMatch(/\.cl-sheet \.cl-btn \{ padding-inline: 12px; \}/);
  });

  it('the import binder sheet carries the class too', () => {
    expect(read('recipe/ImportBinder.tsx')).toMatch(/title="Import a spec binder"\s+closeLabel="Close"\s+className="cl-sheet"/);
  });

  it('the swap and the link sheets carry the class the rule hangs on', () => {
    expect(read('recipe/SwapGood.tsx')).toMatch(/title="Swap a good"\s+className="cl-sheet"/);
    expect(read('recipe/LooseLines.tsx')).toMatch(/title="Lines not linked to your shelf"\s+className="cl-sheet"/);
  });
});
