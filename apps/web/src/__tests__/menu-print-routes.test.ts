/**
 * Guard (r115 menu-3): the printed menu and the printed changes sheet are each one route, behind
 * the menu page gate, and each mounts its own page. /menu/changes/print (r114 menu-g3) had no
 * line pinning it, so a merge that dropped or re-pointed it would have shown a blank print link.
 *
 * Read from App.tsx's source like ask-route.test.ts: rendering App to prove three route lines
 * would test the providers, not the routes.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const APP = readFileSync(join(__dirname, '..', 'App.tsx'), 'utf8');

function routeLine(path: string): string {
  const lines = APP.split('\n').filter((l) => l.includes(`path="${path}"`));
  expect(lines, `exactly one <Route path="${path}">`).toHaveLength(1);
  return lines[0];
}

describe('/menu print routes', () => {
  it.each([
    ['/menu/print', 'MenuPrint'],
    ['/menu/changes/print', 'MenuChangesPrint'],
  ])('%s mounts %s through the menu page gate', (path, page) => {
    const line = routeLine(path);
    expect(line).toMatch(/<PageGate page="menu"/);
    expect(line).toContain(`next={<${page} />}`);
  });

  it('the changes sheet is loaded from its own file, not the menu print', () => {
    expect(APP).toMatch(/const MenuChangesPrint = lazyWithRefresh\(\(\) => import\('\.\/pages\/menu\/next\/MenuChangesPrint'\)\)/);
  });
});
