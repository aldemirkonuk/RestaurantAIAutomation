/** One vocabulary: the CSS tokens and the JS tokens are the same numbers, and shared sheets write none of their own. */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as motion from './motion';

const src = join(__dirname, '../..');
const read = (p: string) => readFileSync(join(src, p), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const css = read('styles/motion.css');
const value = (name: string) => css.match(new RegExp(`${name}:\\s*([^;]+);`))![1].replace(/\s+/g, '');
const flat = (s: string) => s.replace(/\s+/g, '');

describe('one set of tokens', () => {
  it('CSS and JS agree', () => {
    for (const [name, token] of [
      ['--dur-hover', motion.ink],
      ['--dur-settle', motion.settle],
      ['--dur-pill', motion.enter],
      ['--dur-draw', motion.draw],
      ['--dur-hover', motion.depart],
    ] as const) {
      expect(value(name), name).toBe(`${token.ms}ms`);
    }
    expect(value('--ease-house')).toBe(flat(motion.HOUSE));
    expect(value('--ease-sheet')).toBe(flat(motion.turn.easing));
    expect(value('--ease-exit')).toBe(flat(motion.depart.easing));
  });

  it('nothing is longer than 320 ms but a drawing, a page turn and the operator\'s own hold', () => {
    const long = Object.entries(motion).filter(
      ([, t]) => typeof t === 'object' && t !== null && 'easing' in t && 'ms' in t && !('samples' in t) && (t as motion.MotionToken).ms > 320,
    );
    expect(long.map(([n]) => n).sort()).toEqual(['draw', 'leaf', 'pour', 'press', 'turn']);
    for (const [, t] of long.filter(([n]) => n !== 'pour' && n !== 'press')) expect((t as motion.MotionToken).ms).toBeLessThanOrEqual(520);
  });

  it('no shared stylesheet writes a curve, or a duration over 120 ms, of its own', () => {
    for (const dir of ['components/mudavym', 'components/ui', 'components/layout']) {
      for (const f of readdirSync(join(src, dir)).filter((n) => n.endsWith('.css'))) {
        const sheet = read(`${dir}/${f}`);
        expect(sheet, f).not.toMatch(/cubic-bezier|linear\(/);
        for (const [, decl] of sheet.matchAll(/(?:transition|animation)[a-z-]*:\s*([^;]+);/g)) {
          if (/infinite/.test(decl)) continue; // true progress, listed in MOTIONS.md
          for (const [, n] of decl.matchAll(/(\d+)ms/g)) expect(Number(n), `${f}: ${decl}`).toBeLessThanOrEqual(120);
        }
      }
    }
  });
});
