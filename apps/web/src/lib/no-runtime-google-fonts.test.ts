/**
 * No page may fetch a Google Fonts stylesheet at runtime (BC-03).
 *
 * Decision 0149 row 9 is "self-host every face; no Google Fonts request", and
 * mudavym.css carries every Fraunces face under /fonts. Three pages still
 * injected a fonts.googleapis.com <link> on mount, sending each signed-in
 * visitor's IP and Referer to Google and forcing any future font-src/style-src
 * to allow a third-party stylesheet with no integrity check.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) && !/\.(test|stories)\./.test(name) ? [path] : [];
  });
}

describe('self-hosted faces (BC-03)', () => {
  it('scans real source files', () => {
    expect(sources(SRC).length).toBeGreaterThan(100);
  });

  it('no source builds a fonts.googleapis.com / fonts.gstatic.com URL', () => {
    const offenders = sources(SRC).filter((file) => {
      const text = readFileSync(file, 'utf8');
      return ['fonts.googleapis.com', 'fonts.gstatic.com'].some((host) => text.includes(`://${host}`));
    });
    expect(offenders.map((f) => f.slice(SRC.length))).toEqual([]);
  });
});
