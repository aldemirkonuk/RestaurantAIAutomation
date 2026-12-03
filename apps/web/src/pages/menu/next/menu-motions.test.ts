import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const FILES = [
  join(here, 'menu-rows.css'),
  join(here, 'menu-settle.css'),
  join(here, '../../../components/onboarding/menu-review-source.css'),
];
const register = readFileSync(join(here, 'MOTIONS.md'), 'utf8');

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

describe('/menu motion register', () => {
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
          const v = decl(r.body, prop);
          if (!v || v === 'none') continue;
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
