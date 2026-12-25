/**
 * The phone list's cards and the drawer's held reads, as stylesheet facts (r106 g3; ADR 0112, MOTIONS.md).
 * jsdom runs no animations, so the CSS and the stagger constant are what is read.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (f: string) => readFileSync(`src/pages/inventory/next/${f}`, 'utf8');
const list = read('inventory-next.css');
const drawer = read('item-drawer.css');
const rule = (css: string, sel: string): string => {
  const i = css.indexOf(`${sel} {`);
  if (i < 0) throw new Error(`no rule ${sel}`);
  return css.slice(i, css.indexOf('}', i));
};

describe('phone cards land inside 400 ms', () => {
  const card = rule(list, '.ivc-card');
  const token = /animation: ivc-in var\((--dur-[a-z]+)\) var\(--ease-house\) backwards/.exec(card)?.[1];
  const dur = Number(new RegExp(`${token}: (\\d+)ms`).exec(readFileSync('src/styles/motion.css', 'utf8'))?.[1]);
  const step = Number(/animation-delay: calc\(var\(--i, 0\) \* (\d+)ms\)/.exec(card)?.[1]);
  const cap = Number(/const STAGGER_CARDS = (\d+);/.exec(read('PhoneRows.tsx'))?.[1]);

  it('is a shared token with an 18 ms step, capped at 6 cards', () => {
    expect(token).toBe('--dur-pill');
    expect(step).toBe(18);
    expect(cap).toBe(6);
  });
  it('the last card ends by 400 ms (duration + cap x step)', () => {
    expect(dur + cap * step).toBeLessThanOrEqual(400);
  });
  it('moves transform and opacity only, and reduced motion is animation none', () => {
    const frames = list.slice(list.indexOf('@keyframes ivc-in'), list.indexOf('}', list.indexOf('@keyframes ivc-in') + 60));
    expect(frames).toMatch(/opacity: 0;\s*transform: translateY\(6px\)/);
    expect(frames).not.toMatch(/height|margin|top|left/);
    const reduced = list.slice(list.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toMatch(/\.iv-page \*,[\s\S]*animation: none !important/);
  });
});

describe('a read that has not answered holds its height and moves nothing', () => {
  it('each held read has a min-height equal to what it becomes', () => {
    expect(rule(drawer, ".ivd-hold[data-hold='used'],\n.ivd-hold[data-hold='dishes']")).toMatch(/min-height: 52px/);
    expect(rule(drawer, ".ivd-hold[data-hold='nutrition']")).toMatch(/min-height: 156px/);
  });
  it('stands still while it waits: nothing on the page loops (ADR 0443)', () => {
    expect(drawer).not.toContain('infinite');
    expect(list).not.toContain('infinite');
    expect(drawer.slice(drawer.indexOf('.ivd-hold {'))).not.toMatch(/transition/);
  });
  it('the three plain-text reading lines are gone from the drawer', () => {
    expect(read('ItemUsedIn.tsx')).not.toMatch(/<p className="iv-note">Reading/);
    expect(read('NutritionCard.tsx')).not.toMatch(/<p className="iv-note" data-testid="ivn">/);
    expect(read('ItemUsedIn.tsx').match(/<HeldReading/g)).toHaveLength(2);
    expect(read('NutritionCard.tsx')).toContain('<HeldReading');
  });
});

describe('hover rules do not stick on touch', () => {
  // A tap leaves :hover behind on a phone, so a tapped KPI card kept its ink-4 border beside the data-on card.
  const outsideHover = (css: string): string[] => {
    const out: string[] = [];
    const gate = '@media (hover: hover) and (pointer: fine) {';
    let depth = 0;
    let gateDepth = -1;
    css.split('\n').forEach((line, n) => {
      if (line.includes(gate)) gateDepth = depth;
      if (line.includes(':hover') && gateDepth < 0) out.push(`${n + 1}: ${line.trim()}`);
      depth += (line.match(/\{/g) ?? []).length - (line.match(/\}/g) ?? []).length;
      if (gateDepth >= 0 && depth <= gateDepth) gateDepth = -1;
    });
    return out;
  };
  it('every :hover in the drawer and list stylesheets sits inside the hover-capable media block', () => {
    expect(outsideHover(drawer)).toEqual([]);
    expect(outsideHover(list)).toEqual([]);
  });
  it('the pin sees an ungated :hover (it is not vacuous)', () => {
    expect(outsideHover('.a:hover {\n  color: red;\n}\n')).toHaveLength(1);
  });
  it('keeps the card press and its reduced-motion rule', () => {
    expect(rule(drawer, 'button.ivd-card:active')).toContain('transform: scale(0.985)');
    expect(rule(drawer, 'button.ivd-card')).toContain('transform var(--dur-fade) var(--ease-house)');
    expect(drawer.slice(drawer.indexOf('@media (prefers-reduced-motion: reduce)'))).toMatch(/button\.ivd-card:active \{\s*transform: none;/);
  });
});

describe('a finished entrance is released, not held (r112 g7)', () => {
  const files = ['item-drawer.css', 'nutrition-card.css', 'inventory-next.css'];
  it('no finite animation in the drawer, the nutrition card or the list holds its end frame', () => {
    const held: string[] = [];
    for (const f of files) {
      for (const m of read(f).matchAll(/animation:\s*([^;]+);/g)) {
        const v = m[1];
        if (/\binfinite\b/.test(v) || v.trim().startsWith('none')) continue;
        if (/\b(both|forwards)\b/.test(v)) held.push(`${f}: ${v}`);
      }
    }
    expect(held).toEqual([]);
  });
  it('the three drawer entrances use backwards, so a delay stays invisible and the end is released', () => {
    expect(rule(drawer, ".ivd-evwrap[data-open='true'] .ivd-evidence")).toMatch(/animation: ivd-ev-in var\(--dur-hover\) var\(--ease-house\) 40ms backwards/);
    expect(rule(drawer, '.ivd-arrive')).toMatch(/animation: ivd-ev-in var\(--dur-hover\) var\(--ease-house\) backwards/);
    expect(read('nutrition-card.css')).toMatch(/animation: ivn-lane-in var\(--dur-hover\) var\(--ease-house\) backwards/);
    expect(list).toMatch(/animation: iv-ldays-in var\(--dur-pill\) var\(--ease-house\) backwards/);
  });
  it('iv-ldays-in moves scale only: the evidence card already fades it', () => {
    const i = list.indexOf('@keyframes iv-ldays-in');
    const frames = list.slice(i, list.indexOf('.iv-barscale', i));
    expect(frames).toMatch(/scaleY\(0\.96\)/);
    expect(frames).not.toMatch(/opacity/);
  });
});

describe('the full table scrolled right', () => {
  it('the name cell stands over the par bars, and its head over the other heads', () => {
    expect(rule(list, '.iv-row > .iv-title')).toBeTruthy();
    const pinned = list.slice(list.indexOf('.iv-table th.iv-namehead,'), list.indexOf('.iv-group__head'));
    expect(pinned).toMatch(/\.iv-row > \.iv-title \{\s*position: sticky;\s*left: 0;/);
    expect(pinned).toMatch(/\.iv-row > \.iv-title \{\s*z-index: 1;\s*background: var\(--paper-0\);/);
    expect(pinned).toMatch(/th\.iv-namehead \{\s*z-index: 3;/);
    expect(rule(list, '.iv-table th')).toMatch(/z-index: 2;/);
  });
  it('the group heads stay in sight', () => {
    expect(rule(list, '.iv-group__head')).toMatch(/position: sticky;\s*left: 16px;/);
  });
});

describe('what lands late moves nothing', () => {
  it('the short list sets its columns, so a zone that lands widens none', () => {
    expect(list).toMatch(/\.iv-table\[data-full='false'\] \{\s*table-layout: fixed;/);
  });
  it("a card's line keeps its height when its read fails, and a held group stands where the answer will", () => {
    expect(rule(drawer, ".ivd-card-v[data-unread='true']")).toMatch(/line-height: 23\.4px;/);
    const top = (sel: string) => /margin-top: (\d+px)/.exec(rule(drawer, sel))?.[1];
    expect(top('.ivd-hold')).toBe(top('.ivd-used-g'));
  });
});
