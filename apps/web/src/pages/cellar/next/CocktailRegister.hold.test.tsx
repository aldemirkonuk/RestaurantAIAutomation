/**
 * The cocktail list holds its columns from first paint (r109 drinks-3, walk N2): the Allergens column was
 * 125 px until its sentences landed and then 170, so the columns moved. CSS-text pins; the width itself
 * is measured by the walk on a production build.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(__dirname, 'cellar-next.css'), 'utf8');
const tsx = readFileSync(resolve(__dirname, 'CocktailRegister.tsx'), 'utf8');

describe('the Allergens column holds 170 px from the header', () => {
  it('the head cell carries the class that holds the column', () => {
    expect(tsx).toMatch(/<th scope="col" className="cl-col-allergens">Allergens<\/th>/);
  });

  it('the class sets the width and the floor to 170 px, with no motion', () => {
    const rule = css.match(/\.cl-table--drinks th\.cl-col-allergens \{[^}]*\}/)?.[0] ?? '';
    expect(rule).toMatch(/width: 170px;/);
    expect(rule).toMatch(/min-width: 170px;/);
    expect(rule).not.toMatch(/transition|animation|opacity/);
  });
});
