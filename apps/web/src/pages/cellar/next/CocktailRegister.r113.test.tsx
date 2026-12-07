/**
 * r113 drinks: layout pins, as CSS and source text (the CLS itself is measured by the walk on a production build).
 *  - drinks-2: a manager's room for the gone-good chip is held from first paint, inert and invisible.
 *  - drinks-3: a "Not known: ..." allergen cell is clamped to two lines, a stated allergen is not.
 *  - drinks-5: the register's search box, allergen select, sort heads and "only" boxes reach a thumb on touch.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AllergenCell } from './recipe/ListAllergens';

const css = readFileSync(resolve(__dirname, 'cellar-next.css'), 'utf8');
const tsx = readFileSync(resolve(__dirname, 'CocktailRegister.tsx'), 'utf8');
const touch = css.match(/@media \(max-width: 719px\), \(pointer: coarse\) \{\s*\.cl-cocktails \.cl-btn,[\s\S]*?\n\}\n/)?.[0] ?? '';

describe('the gone-good chip holds its room (drinks-2)', () => {
  it('a manager with no chip yet gets an invisible, inert, aria-hidden box the chip\'s size', () => {
    expect(tsx).toMatch(/\) : manages \? \(\s*\/\/[\s\S]*?<span className="cl-btn cl-gone-room" aria-hidden="true" data-testid="cocktails-gone-room">\s*Pours a good off the shelf \(0\)/);
    expect(css).toMatch(/\.cl-gone-room \{ visibility: hidden; pointer-events: none; \}/);
  });
  it('the chip itself is still the manager-and-gone one', () => {
    expect(tsx).toMatch(/\{manages && goneIds\.length > 0 \? \(/);
  });
  it('moves nothing, animates nothing', () => {
    expect(css.match(/\.cl-gone-room \{[^}]*\}/)?.[0]).not.toMatch(/transition|animation|opacity/);
  });
});

describe('a not-known allergen cell never grows the row (drinks-3)', () => {
  const cell = (a: Parameters<typeof AllergenCell>[0]['a']) => {
    render(
      <table>
        <tbody>
          <tr>
            <AllergenCell id="x" a={a} />
          </tr>
        </tbody>
      </table>,
    );
    return screen.getByTestId('allergens-x');
  };
  it('"Not known: ..." is the clamped span and keeps the whole sentence as its title', () => {
    const el = cell({ readable: true, status: { milk: 'not_stated' }, unstatedBy: ['Lemons', 'Ice', 'Soda'] }).querySelector('.cl-allergen-unknown');
    expect(el?.textContent).toBe('Not known: Lemons, Ice, Soda say nothing');
    expect(el?.getAttribute('title')).toBe('Not known: Lemons, Ice, Soda say nothing');
  });
  it('a stated allergen is plain text, never clamped', () => {
    const td = cell({ readable: true, status: { gluten: 'contains', milk: 'not_stated' }, unstatedBy: ['Lemons'] });
    expect(td.querySelector('.cl-allergen-unknown')).toBeNull();
    expect(td.textContent).toBe('Contains gluten; not known for Lemons');
  });
  it('the clamp is two lines and no motion', () => {
    const rule = css.match(/\.cl-allergen-unknown \{[^}]*\}/)?.[0] ?? '';
    expect(rule).toMatch(/-webkit-line-clamp: 2;/);
    expect(rule).toMatch(/overflow: hidden;/);
    expect(rule).not.toMatch(/transition|animation|opacity/);
  });
});

describe('the register reaches a thumb on touch (drinks-5)', () => {
  it('search box, allergen select and sort heads are 44 px under the one query', () => {
    expect(touch).toMatch(/\.cl-cocktails #cl-ck-search,\s*\.cl-allergen-check \.cl-field,\s*\.cl-cocktails \.cl-table th \.cl-sort \{ min-height: 44px; \}/);
  });
  it('the "only" boxes are 24 px, inside the 44 px label', () => {
    expect(touch).toMatch(/\.cl-cocktails \.cl-norecipe-room input\[type='checkbox'\] \{ width: 24px; height: 24px; \}/);
  });
  it('the search box and the allergen check carry the hooks', () => {
    expect(tsx).toMatch(/id="cl-ck-search"/);
    expect(readFileSync(resolve(__dirname, 'recipe/ListAllergens.tsx'), 'utf8')).toMatch(/className="cl-allergen-check"/);
  });
  it('adds no motion', () => {
    expect(touch).not.toMatch(/transition|animation|opacity/);
  });
  // r114 drinks-7: iOS Safari zooms the page when a field under 16 px is focused, and the register's own scope class was missing.
  it('the register root carries the shared touch scope, so a thumb-size button and field follow the dish register', () => {
    expect(tsx).toMatch(/<div className="cl-cocktails cl-touch" data-testid="cocktail-register"/);
    expect(css).toMatch(/@media \(max-width: 640px\) \{\s*\.cl-touch \.cl-btn,\s*\.cl-touch \.cl-field \{\s*height: 44px;/);
  });
  it('the search box and the allergen select are 16 px on touch, so focusing one does not zoom the page', () => {
    expect(touch).toMatch(/\.cl-cocktails #cl-ck-search,\s*\.cl-allergen-check \.cl-field \{ font-size: 16px; \}/);
  });
});
