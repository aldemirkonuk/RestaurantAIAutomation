import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const FILES = [
  join(here, 'menu-rows.css'),
  join(here, 'menu-settle.css'),
  join(here, 'menu-guest-bar.css'),
  join(here, 'menu-page.css'),
  join(here, '../../../components/onboarding/menu-review-source.css'),
];
const register = readFileSync(join(here, 'MOTIONS.md'), 'utf8');

/** The house tokens, read from the sheet that defines them: a token is held to what it stands for. */
const house = readFileSync(join(here, '../../../styles/motion.css'), 'utf8');
const spelled = (value: string): string =>
  value.replace(/var\((--(?:dur|ease)-[\w-]+)\)/g, (_, name: string) => {
    const m = new RegExp(`${name}:\\s*([^;]+);`).exec(house);
    if (!m) throw new Error(`${name} is not in motion.css`);
    return m[1];
  });

type Rule = { selectors: string[]; body: string; reduced: boolean; keyframe: boolean };

function parse(css: string): Rule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const reducedRanges: Array<[number, number]> = [];
  const mq = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{/g;
  for (let m = mq.exec(text); m; m = mq.exec(text)) {
    let depth = 1;
    let i = m.index + m[0].length;
    for (; i < text.length && depth > 0; i++) depth += text[i] === '{' ? 1 : text[i] === '}' ? -1 : 0;
    reducedRanges.push([m.index, i]);
  }
  const keyRanges: Array<[number, number]> = [];
  const kf = /@keyframes\s+[\w-]+\s*\{/g;
  for (let m = kf.exec(text); m; m = kf.exec(text)) {
    let depth = 1;
    let i = m.index + m[0].length;
    for (; i < text.length && depth > 0; i++) depth += text[i] === '{' ? 1 : text[i] === '}' ? -1 : 0;
    keyRanges.push([m.index, i]);
  }
  const inside = (r: Array<[number, number]>, at: number) => r.some(([a, b]) => at >= a && at < b);
  const rules: Rule[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const head = m[1].replace(/@media[^{]*$/, '').trim();
    if (!head || head.startsWith('@')) continue;
    rules.push({
      selectors: head.split(',').map((s) => s.trim()),
      body: m[2],
      reduced: inside(reducedRanges, m.index),
      keyframe: inside(keyRanges, m.index),
    });
  }
  return rules;
}

const decl = (body: string, prop: 'animation' | 'transition') => {
  const m = new RegExp(`(?:^|[;\\s])${prop}:\\s*([^;]+)`).exec(body);
  return m ? m[1].trim() : null;
};

const loaded = FILES.map((f) => ({ f, css: readFileSync(f, 'utf8'), rules: parse(readFileSync(f, 'utf8')) }));

// A row state that changes opacity moves through `.mdv-row`'s transition even though it declares none, so
// the declared-value checks below cannot see it: it must be named in the register by its own selector.
export function unregisteredRowOpacityStates(rules: Rule[], text: string): string[] {
  return rules
    .filter((r) => !r.reduced && !r.keyframe && /(?:^|[;\s])opacity:/.test(r.body))
    .flatMap((r) => r.selectors)
    .filter((s) => /^\.mdv-row\[/.test(s) && !text.includes(s));
}

describe('/menu motion register', () => {
  it('names every .mdv-row state that dims or fades, though it declares no transition of its own', () => {
    for (const { f, rules } of loaded) expect(unregisteredRowOpacityStates(rules, register), f).toEqual([]);
    const sold = parse(".mdv-row[data-sold-out='true'] { opacity: 0.55; }");
    expect(unregisteredRowOpacityStates(sold, 'no such row')).toEqual([".mdv-row[data-sold-out='true']"]);
  });

  it('says a sold-out line is struck through, not dimmed', () => {
    expect(register).not.toMatch(/dims by state, not by transition/);
    expect(register).toMatch(/sold out today is struck through, not dimmed/);
  });

  it('says reduced motion is none for the whole page', () => {
    expect(register).toMatch(/none under `prefers-reduced-motion: reduce`/);
    for (const line of register.split('\n').filter((l) => /^\| `mdv-/.test(l))) {
      expect(line.trim().endsWith('| none |'), line).toBe(true);
    }
  });

  it('records every animation and transition duration and curve it uses', () => {
    let seen = 0;
    for (const { f, rules } of loaded) {
      for (const r of rules.filter((x) => !x.reduced && !x.keyframe)) {
        for (const prop of ['animation', 'transition'] as const) {
          const raw = decl(r.body, prop);
          if (!raw || raw === 'none') continue;
          const v = spelled(raw);
          seen++;
          const ms = /(\d+)ms/.exec(v)?.[1];
          const curve = /cubic-bezier\([^)]*\)/.exec(v)?.[0];
          expect(ms, `${f} ${r.selectors} has a duration`).toBeTruthy();
          expect(curve, `${f} ${r.selectors} has a cubic-bezier`).toBeTruthy();
          const row = register
            .split('\n')
            .find((l) => l.includes(`${ms}ms`) && l.includes(curve!) && r.selectors.some((s) => l.includes(s.split(/[\s>[:]/).filter(Boolean)[0])));
          expect(row, `${f} ${r.selectors.join(',')} ${ms}ms ${curve} is not in MOTIONS.md`).toBeTruthy();
        }
      }
    }
    expect(seen).toBeGreaterThanOrEqual(6);
  });

  it('writes no curve or length of its own in the page styles it owns', () => {
    for (const { f, rules } of loaded.filter(({ f }) => f.startsWith(here)))
      for (const r of rules)
        for (const prop of ['animation', 'transition'] as const) expect(decl(r.body, prop) ?? '', `${f} ${r.selectors}`).not.toMatch(/\d+ms|cubic-bezier/);
  });

  it('uses no linear or ease-in-out on a menu entry', () => {
    for (const { f, rules } of loaded) {
      for (const r of rules.filter((x) => !x.reduced && !x.keyframe)) {
        for (const prop of ['animation', 'transition'] as const) {
          const v = decl(r.body, prop) ?? '';
          expect(v, `${f} ${r.selectors}`).not.toMatch(/\blinear\b|ease-in-out/);
        }
      }
    }
  });

  it('has a reduced-motion block setting animation and transition to none for every moving selector', () => {
    for (const { f, rules } of loaded) {
      const moving = rules.filter(
        (x) => !x.reduced && !x.keyframe && ['animation', 'transition'].some((p) => { const v = decl(x.body, p as 'animation'); return v && v !== 'none'; }),
      );
      if (moving.length === 0) continue;
      const reduced = rules.filter((x) => x.reduced);
      expect(reduced.length, `${f} has motion and no reduced-motion block`).toBeGreaterThan(0);
      for (const r of moving) {
        for (const sel of r.selectors) {
          for (const prop of ['animation', 'transition'] as const) {
            if (!decl(r.body, prop) || decl(r.body, prop) === 'none') continue;
            const off = reduced.find((q) => q.selectors.includes(sel) && decl(q.body, prop) === 'none');
            expect(off, `${f} ${sel} ${prop} has no reduced-motion none`).toBeTruthy();
          }
        }
      }
    }
  });
});

describe('row actions cell holds its height (r113 menu-r113-4b)', () => {
  const css = readFileSync(join(here, 'menu-rows.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  it('gives td.mdv-acts a fixed 62 px floor outside the stacked-card layout, no animation', () => {
    const base = css.slice(0, css.indexOf('@media (max-width: 599px)'));
    const rule = /(^|\})\s*\.mdv-acts\s*\{([^}]*)\}/.exec(base);
    expect(rule, 'a bare .mdv-acts rule before the card media query').not.toBeNull();
    expect(rule![2]).toMatch(/height:\s*62px/);
    expect(rule![2]).not.toMatch(/transition|animation/);
  });
  it('lets the stacked card size itself again', () => {
    const cards = /\.mdv-cards \.mdv-acts\s*\{([^}]*)\}/.exec(css);
    expect(cards![1]).toMatch(/height:\s*auto/);
  });
});

describe('guest section bar (r113 menu-r113-g4)', () => {
  const css = readFileSync(join(here, 'menu-guest-bar.css'), 'utf8');
  const rules = parse(css);
  const body = (sel: string, reduced = false) => rules.find((r) => r.selectors.includes(sel) && r.reduced === reduced)?.body ?? '';

  it('is sticky at the top, 44 px chips under a 1 px rule, and sections clear it by its height', () => {
    expect(body('.mdv-gbar')).toMatch(/position:\s*sticky/);
    expect(body('.mdv-gbar')).toMatch(/top:\s*0/);
    expect(body('.mdv-gbar')).toMatch(/height:\s*45px/);
    expect(body('.mdv-gbar')).toMatch(/border-bottom:\s*1px solid/);
    expect(body('.mdv-gbar__scroll')).toMatch(/overflow-x:\s*auto/);
    expect(body('.mdv-gbar')).not.toMatch(/overflow/);
    expect(body('.mdv-gbar__chip')).toMatch(/min-height:\s*44px/);
    expect(body('.mdv-menu-print__section[id]')).toMatch(/scroll-margin-top:\s*45px/);
  });

  it('has one 2 px underline moved by transform alone, and no transition when reduced', () => {
    expect(body('.mdv-gbar__line')).toMatch(/height:\s*2px/);
    expect(body('.mdv-gbar__line')).toMatch(/transition:\s*transform var\(--dur-pill\) var\(--ease-house\)/);
    expect(body('.mdv-gbar__line', true)).toMatch(/transition:\s*none/);
  });

  it('fades a cut-off edge with a still overlay, not a mask on the bar: no transition, no animation, none to turn off (r114 menu-7)', () => {
    expect(css).not.toMatch(/mask(-image)?\s*:/);
    expect(css).toMatch(/\.mdv-gbar::before\s*\{\s*left:\s*0;\s*background:\s*linear-gradient\(to right, #f8fafc, rgba\(248, 250, 252, 0\)\)/);
    expect(css).toMatch(/\.mdv-gbar::after\s*\{\s*right:\s*0;\s*background:\s*linear-gradient\(to left, #f8fafc, rgba\(248, 250, 252, 0\)\)/);
    expect(body(".mdv-gbar[data-fade-left='true']::before")).toMatch(/display:\s*block/);
    expect(body(".mdv-gbar[data-fade-right='true']::after")).toMatch(/display:\s*block/);
    expect(css).not.toMatch(/animation\s*:|@keyframes|transition:[^;]*(mask|opacity)/);
    expect([...css.matchAll(/transition:/g)]).toHaveLength(2);
  });

  it('is hidden when printed', () => {
    expect(css).toMatch(/@media print\s*\{\s*\.mdv-gbar\s*\{\s*display:\s*none/);
  });
});
