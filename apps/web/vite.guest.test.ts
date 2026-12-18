// @vitest-environment node
/**
 * The diner's page stays light (r113 menu-r113-5): `/m/:token` is served guest.html, which
 * loads guest-main.tsx and what it imports, and nothing of the app shell. Measured on a build
 * (vite build, static closure from guest.html): 934,654 bytes raw, 265,194 gzip before; 166,908
 * raw, 54,067 gzip after. A build is not run here, so this pins the three things that produce
 * the saving: the second entry, the rewrite that serves it, and a source closure with no router,
 * auth, query client or app stylesheet in it.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import viteConfig from './vite.config';

const web = dirname(fileURLToPath(import.meta.url));
const here = join(web, 'src');

function resolveImport(from: string, spec: string): string | null {
  const base = spec.startsWith('@/') ? join(here, spec.slice(2)) : spec.startsWith('.') ? resolve(dirname(from), spec) : null;
  if (!base) return null;
  for (const c of [base, `${base}.ts`, `${base}.tsx`, `${base}.css`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (existsSync(c) && /\.(tsx?|css)$/.test(c)) return c;
  }
  return null;
}

function closure(entry: string): { files: Set<string>; bare: Set<string> } {
  const files = new Set<string>();
  const bare = new Set<string>();
  const walk = (file: string) => {
    if (files.has(file)) return;
    files.add(file);
    const text = readFileSync(file, 'utf8');
    // `import type` / `export type` are erased at build: they load nothing, so they are not walked.
    const from = /^\s*(?:import|export)\b(?!\s+type\s+(?!from\b))[^;'"]*?\bfrom\s*['"]([^'"]+)['"]|^\s*import\s+['"]([^'"]+)['"]/gm;
    for (const m of text.matchAll(from)) {
      const spec = m[1] ?? m[2];
      const next = resolveImport(file, spec);
      if (next) walk(next);
      else if (!spec.startsWith('.') && !spec.startsWith('@/')) bare.add(spec);
    }
    for (const m of text.matchAll(/@import\s+['"]([^'"]+)['"]/g)) {
      const next = resolveImport(file, m[1]);
      if (next) walk(next);
    }
  };
  walk(entry);
  return { files, bare };
}

describe('the diner page stays light', () => {
  it('is a second build entry with its own html, noindex, loading only guest-main', () => {
    const input = viteConfig.build?.rollupOptions?.input as Record<string, string>;
    expect(Object.keys(input).sort()).toEqual(['guest', 'index']);
    expect(input.guest).toBe(join(web, 'guest.html'));
    const html = readFileSync(join(web, 'guest.html'), 'utf8');
    expect(html).toContain('<meta name="robots" content="noindex, nofollow" />');
    expect(html.match(/<script[^>]*src="([^"]+)"/g)).toHaveLength(1);
    expect(html).toContain('src="/src/guest-main.tsx"');
  });

  it('is served for /m/:token ahead of the app shell rewrite', () => {
    const { rewrites } = JSON.parse(readFileSync(join(web, 'vercel.json'), 'utf8')) as { rewrites: Array<{ source: string; destination: string }> };
    const guest = rewrites.findIndex((r) => r.source === '/m/:token');
    const shell = rewrites.findIndex((r) => r.destination === '/crawl/app.html' && /\|m\|/.test(r.source));
    expect(guest).toBeGreaterThanOrEqual(0);
    expect(rewrites[guest].destination).toBe('/guest.html');
    expect(shell, 'the app shell rewrite is still there').toBeGreaterThan(guest);
  });

  it('imports no router, auth, query client or app stylesheet, and keeps the sold-out line and heading rules', () => {
    const { files, bare } = closure(join(here, 'guest-main.tsx'));
    const names = [...files].map((f) => f.slice(here.length + 1));
    expect(names).toContain('pages/menu/next/MenuGuestView.tsx');
    expect(names).toContain('pages/menu/next/menu-heading.ts');
    expect(names).toContain('pages/menu/next/printed-options-words.ts');
    expect(names, 'a type-only import loads nothing').not.toContain('services/api/menus.ts');
    // r115 menu-r115-g3: the find is inside the closure, so a diner pays for no more than its own file.
    expect(names).toContain('pages/menu/next/MenuGuestFind.tsx');
    expect([...bare].sort()).toEqual(['react', 'react-dom/client']);
    expect(names.filter((n) => /AuthContext|App\.tsx|globals\.css|mudavym\.css|MenuGuest\.tsx$/.test(n))).toEqual([]);
    const view = readFileSync(join(here, 'pages/menu/next/MenuGuestView.tsx'), 'utf8');
    expect(view).toContain("credentials: 'omit'");
    expect(view).toContain('soldOut');
  });
});
