// @vitest-environment node
/**
 * Production builds drop console.log/info/debug (BC-11).
 *
 * lib/websocket.tsx and contexts/RealtimeContext.tsx log whole socket payloads
 * (orders, stock, report download URLs). The shipped bundle carried 65 such
 * calls. console.error and console.warn must survive: error paths use them.
 */

import { describe, expect, it } from 'vitest';
import { transformWithEsbuild } from 'vite';
// The app tsconfig references vite.config.ts as a separate project with no declaration output (TS6305); the real config is imported on purpose.
// @ts-expect-error TS6305
import viteConfig from '../../vite.config';

type DropPlugin = { name?: string; apply?: string; config?: () => { esbuild?: Record<string, unknown> } };
const dropPlugin = () => {
  const found = ((viteConfig as { plugins?: unknown[] }).plugins ?? []).find((p) => (p as DropPlugin)?.name === 'mudavym-drop-debug-console') as DropPlugin | undefined;
  expect(found, 'the console-drop plugin is registered in vite.config.ts').toBeDefined();
  return found!;
};

const SOURCE = `
export function handle(payload) {
  console.log('order', payload);
  console.info('info', payload);
  console.debug('debug', payload);
  console.error('kept-error', payload);
  console.warn('kept-warn', payload);
  return payload.id;
}`;

describe('production build drops debug logging (BC-11)', () => {
  it('removes log/info/debug and keeps error/warn when minifying with the build config', async () => {
    const plugin = dropPlugin();
    expect(plugin.apply).toBe('build');
    const { esbuild } = plugin.config!();
    const out = await transformWithEsbuild(SOURCE, 'handler.js', { ...esbuild, minify: true });
    expect(out.code).not.toMatch(/console\.(log|info|debug)/);
    expect(out.code).toContain('console.error');
    expect(out.code).toContain('console.warn');
  });

  it('leaves development untouched', async () => {
    // Vite runs `apply: 'build'` plugins only for `vite build`, so serve and vitest never see the option.
    expect(dropPlugin().apply).toBe('build');
    expect((viteConfig as { esbuild?: unknown }).esbuild).toBeUndefined();
    const out = await transformWithEsbuild(SOURCE, 'handler.js', { minify: true });
    expect(out.code).toContain('console.log');
  });
});
