import { describe, it, expect } from 'vitest';

/**
 * The old /reports grid (arrange modal, chart config, dashboard grid, edit
 * panel, widget selector) was replaced by the house sheet under
 * `pages/reports/next`, and nothing imported it any longer. Only the preview
 * overlay under `./preview` is still used (by the letter template builder).
 * A component dropped back in here would be dead code that a reader takes for
 * the live page, so the folder keeps to its one live part.
 */
describe('components/reports', () => {
  it('holds no component outside preview/', () => {
    const files = Object.keys(import.meta.glob('./*.tsx')).sort();
    expect(files).toEqual([]);
  });

  it('keeps the preview overlay the template builder uses', () => {
    const files = Object.keys(import.meta.glob('./preview/index.ts'));
    expect(files).toEqual(['./preview/index.ts']);
  });
});
