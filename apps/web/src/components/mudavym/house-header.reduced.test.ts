// r112 drinks-6c (walk W5): under prefers-reduced-motion the header's reused Tailwind buttons faded their background
// over 150 ms. ADR 0112: reduced motion is no animation. Read from the @media block, as the page pins do.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, 'house-header.css'), 'utf8');

describe('the shell header under reduced motion', () => {
  it('every header button, and what is inside it, has no transition', () => {
    const block = css.match(/@media \(prefers-reduced-motion: reduce\) \{(?:[^{}]|\{[^}]*\})*\}/g)?.find((b) => b.includes('.mdv-hdr__btn')) ?? '';
    expect(block).toMatch(/\.mdv-hdr button,\s*\.mdv-hdr button \* \{\s*transition: none;\s*\}/);
  });
});
