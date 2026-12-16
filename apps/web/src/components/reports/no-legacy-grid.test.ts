import { describe, it, expect } from 'vitest';

/**
 * The old /reports grid (arrange modal, chart config, dashboard grid, edit
 * panel, widget selector) was replaced by the house sheet under
 * `pages/reports/next`, and nothing imports it. It is taken out in three
 * steps so each diff stays readable; this test keeps what has been taken out
 * from coming back, where it would be dead code a reader takes for the live
 * page. `./preview` (the letter template builder's overlay) left with the
 * builder itself (#1785), so nothing of the old grid is live here.
 */
const GONE = ['EditLayoutPanel', 'WidgetSelector', 'ChartArrangementModal', 'DashboardGrid', 'ChartConfigModal'];

describe('components/reports', () => {
  it('no longer holds the old grid components that were removed', () => {
    const files = Object.keys(import.meta.glob('./*.tsx')).map((f) => f.replace(/^\.\/|\.tsx$/g, ''));
    expect(files.filter((f) => GONE.includes(f))).toEqual([]);
  });

  it('holds no preview overlay once the template builder that used it is gone', () => {
    expect(Object.keys(import.meta.glob('./preview/*'))).toEqual([]);
  });
});
