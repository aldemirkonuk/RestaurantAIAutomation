/**
 * The small controls the r114 walk measured under 44 px at 375 carry a class the thumb rule sizes
 * (`rp-hit-area.test.tsx` holds the rule itself). jsdom has no layout, so the sources are read as text.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (f: string) => readFileSync(resolve(__dirname, f), 'utf8');

/** The className of the one <button> whose opening tag holds `marker`. */
function classOf(src: string, marker: string): string {
  const at = src.indexOf(marker);
  expect(at, `${marker} is in the source`).toBeGreaterThan(-1);
  const open = src.lastIndexOf('<button', at);
  const end = src.indexOf('>', at);
  const tag = src.slice(open, end);
  return /className="([^"]*)"/.exec(tag)?.[1] ?? '';
}

describe('small controls carry a class that is 44 px under a thumb', () => {
  it('[REVERT-FAILS] the full-screen opener on a card (28 px at 375) carries .rp-flat-open', () => {
    const cls = classOf(read('Cutting.tsx'), 'className="rp-flat-open');
    expect(cls.split(' ')).toContain('rp-flat-open');
  });

  it.each([
    ['Ask the book', 'aria-label={`Ask the book which analysis shows ${g.name}`}'],
    ['Edit', 'aria-label={`Edit ${g.name}`}'],
    ['Archive', 'aria-label={`Archive ${g.name}`}'],
  ])('[REVERT-FAILS] a goal\'s %s carries .rp-mini', (_n, marker) => {
    expect(classOf(read('rp-registers-goals.tsx'), marker).split(' ')).toContain('rp-mini');
  });
});
