/**
 * The small controls the r114 walk measured under 44 px at 375 take the `.rp-hit` pseudo-element, never a bigger box
 * (r115 reports-6). jsdom has no layout, so, as rp-hit-area.test.tsx does, the sources are read as text: each control
 * must carry the class, and the class must stay a pseudo-element that sizes nothing. Rejected: min-height on the
 * controls, which moves the card head and the goal row (r109/r110).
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

describe('small controls take the 44 px hit area (r115 reports-6)', () => {
  it('[REVERT-FAILS] the full-screen opener on a card (28 px at 375) carries .rp-hit', () => {
    const cls = classOf(read('Cutting.tsx'), 'className="rp-flat-open');
    expect(cls.split(' ')).toContain('rp-hit');
  });

  it.each([
    ['Ask the book', 'aria-label={`Ask the book which analysis shows ${g.name}`}'],
    ['Edit', 'aria-label={`Edit ${g.name}`}'],
    ['Archive', 'aria-label={`Archive ${g.name}`}'],
  ])('[REVERT-FAILS] a goal\'s %s carries .rp-hit', (_n, marker) => {
    expect(classOf(read('rp-registers-goals.tsx'), marker).split(' ')).toContain('rp-hit');
  });

  it('neither control is sized by its own box: the class is the only change', () => {
    const flat = read('reports-flat.css');
    const open = /\.rp-flat-open\s*\{[^}]*\}/.exec(flat)?.[0] ?? '';
    expect(open).not.toMatch(/min-(height|width)/);
    expect(read('Cutting.tsx')).not.toMatch(/rp-flat-open[^"]*min-/);
  });
});
