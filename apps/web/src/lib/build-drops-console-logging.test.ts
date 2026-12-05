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

type ConfigFn = (env: { command: 'build' | 'serve'; mode: string }) => { esbuild?: Record<string, unknown> };
const resolve = (command: 'build' | 'serve') => {
  const config = viteConfig as unknown as ConfigFn | { esbuild?: Record<string, unknown> };
  return typeof config === 'function' ? config({ command, mode: command === 'build' ? 'production' : 'development' }) : config;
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
    const { esbuild } = resolve('build');
    const out = await transformWithEsbuild(SOURCE, 'handler.js', { ...esbuild, minify: true });
    expect(out.code).not.toMatch(/console\.(log|info|debug)/);
    expect(out.code).toContain('console.error');
    expect(out.code).toContain('console.warn');
  });

  it('leaves development untouched', async () => {
    const { esbuild } = resolve('serve');
    const out = await transformWithEsbuild(SOURCE, 'handler.js', { ...esbuild, minify: true });
    expect(out.code).toContain('console.log');
  });
});
