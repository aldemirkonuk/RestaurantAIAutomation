/**
 * On a phone, or under any thumb, every small control on Reports is 44 px tall itself (ADR 0443). It was a
 * pseudo-element reaching past a smaller box (r111 g6): two neighbours' areas overlapped, so a press between them
 * went to whichever was painted last. jsdom has no layout, so the stylesheet is read as text.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (f: string) => readFileSync(resolve(__dirname, f), 'utf8');
const css = read('reports-next.css').replace(/\/\*[\s\S]*?\*\//g, '');

/** Every body of the "phone, or a thumb" media block. */
const thumb = css
  .split('@media (max-width: 767px), (pointer: coarse) {')
  .slice(1)
  .map((b) => b.slice(0, b.indexOf('\n}\n')))
  .join('\n');

describe('44 px under a thumb', () => {
  it.each(['rp-btn', 'rp-mini', 'rp-chip', 'rp-step', 'rp-select', 'rp-input', 'rp-working-toggle'])('.%s is 44 px tall', (cls) => {
    const rule = thumb.split('}').find((r) => new RegExp(`\\.${cls}[,\\s]`).test(r)) ?? '';
    expect(rule).toMatch(/min-height:\s*44px/);
  });

  it('the full-screen opener is 44 px square', () => {
    const rule = thumb.split('}').find((r) => /\.rp-flat-open\s*\{/.test(r)) ?? '';
    expect(rule).toMatch(/width:\s*44px/);
    expect(rule).toMatch(/height:\s*44px/);
  });

  it('covers full screen as well as the page, which is drawn outside it', () => {
    expect(thumb).toMatch(/:is\(\.rp-page, \.rp-flat\) \.rp-btn/);
  });

  it('leaves no control on the old overlapping hit area', () => {
    for (const f of ['Cutting.tsx', 'CuttingFlat.tsx', 'rp-plot-chrome.tsx', 'rp-registers-goals.tsx']) expect(read(f)).not.toMatch(/rp-hit/);
  });
});
