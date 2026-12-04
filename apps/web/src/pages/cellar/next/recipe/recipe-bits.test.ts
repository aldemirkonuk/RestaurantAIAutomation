/**
 * The Swap a good sheet opens from /inventory, which loads only inventory-next.css, so every cl-* class
 * SwapGood and ShelfPicker use must be defined by a stylesheet the module itself imports (r112 inventory g8).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (f: string) => readFileSync(resolve(__dirname, f), 'utf8');
const modules = ['SwapGood.tsx', 'ShelfPicker.tsx'];
const importedCss = (src: string): string[] =>
  [...src.matchAll(/^import\s+'(\.[^']+\.css)';/gm)].map((m) => m[1]);
const classTokens = (src: string): string[] => [
  ...new Set(
    [...src.replace(/^import .*$/gm, '').matchAll(/\bcl-[a-z0-9-]+/g)].map((m) => m[0]),
  ),
];

describe.each(modules)('%s carries the cl-* rules it uses', (file) => {
  const src = read(file);
  const css = importedCss(src).map((p) => read(p)).join('\n');
  it('imports a stylesheet', () => {
    expect(importedCss(src)).toContain('./recipe-bits.css');
  });
  it('every cl-* class it names is defined by a stylesheet it imports', () => {
    const tokens = classTokens(src);
    expect(tokens.length).toBeGreaterThan(0);
    const missing = tokens.filter((t) => !new RegExp(`\\.${t}(?![a-z0-9-])`).test(css));
    expect(missing).toEqual([]);
  });
});

describe('the swap sheet picker rows stay 44 px to tap on /inventory (r112 inventory g8)', () => {
  it('recipe-bits.css carries the touch min-height under its own media query', () => {
    const bits = read('recipe-bits.css');
    expect(bits).toMatch(/@media \(max-width: 719px\), \(pointer: coarse\) \{\s*\.cl-rcp-pick \{ min-height: 44px; \}\s*\}/);
  });
});

describe('the moved rules live once', () => {
  const cellar = read('../cellar-next.css');
  it('cellar-next.css pulls them in first and no longer defines the cl-btn family', () => {
    expect(cellar.trimStart().startsWith("@import './recipe/recipe-bits.css';")).toBe(true);
    for (const sel of ['.cl-btn', '.cl-field', '.cl-note', '.cl-said', '.cl-sr', '.cl-dim', '.cl-rcp-pick']) {
      expect(cellar).not.toMatch(new RegExp(`^${sel.replace('.', '\\.')}(:[^ ]+)? \\{`, 'm'));
    }
  });
  it('the whole cl-btn family sits in one file, in order', () => {
    const bits = read('recipe-bits.css');
    const at = ['.cl-btn {', ".cl-btn:hover:not(:disabled) {", ".cl-btn[data-on='true'] {", '.cl-btn:disabled {'].map((s) =>
      bits.indexOf(s),
    );
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });
});
