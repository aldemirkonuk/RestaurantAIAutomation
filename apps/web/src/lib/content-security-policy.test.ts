/**
 * Content-Security-Policy on mudavym.com (BC-01 / P-02 / F-09).
 *
 * WHAT SHIPS, AND WHY IT IS SPLIT
 * - ENFORCED on every path: `object-src`, `base-uri`, `frame-ancestors`. These
 *   three can be proven safe from this repo alone (no <base> anywhere, the
 *   only plugin content is the receipts PDF <object> on an https signed URL,
 *   and XFO SAMEORIGIN already forbids foreign framing).
 * - REPORT-ONLY for the full policy. The SPA also loads Google Maps/Places,
 *   Google Identity Services and Stripe, whose real network behaviour cannot be
 *   exercised from CI; enforcing a guess would break sign-up or card entry.
 *   The report-only policy is the red team's corrected origin list.
 *
 * /l/* is a static page with its own two inline scripts, so it gets its own
 * report-only policy, and the app-wide one excludes it (two matching rules that
 * set one header have no documented winner; security-headers.test.ts guards it).
 *
 * The inline-script hashes live in vercel.json, which is static. These specs
 * recompute them from the files the host serves, so a changed script fails here
 * instead of silently breaking every page once enforcement turns on.
 */

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { crawlFiles } from './seo/vite-plugin';

interface HeaderRule {
  source: string;
  has?: { type: string; value: unknown }[];
  missing?: { type: string; value: { eq?: string } }[];
  headers: { key: string; value: string }[];
}
interface VercelConfig {
  headers: HeaderRule[];
  rewrites: { source: string; destination: string }[];
}

const WEB = join(__dirname, '..', '..');
const CONFIGS: Record<string, VercelConfig> = {
  'apps/web/vercel.json': JSON.parse(readFileSync(join(WEB, 'vercel.json'), 'utf8')),
  'vercel.json (second project)': JSON.parse(readFileSync(join(WEB, '..', '..', 'vercel.json'), 'utf8')),
};

function valuesFor(config: VercelConfig, path: string, key: string): string[] {
  return config.headers
    .filter((rule) => !rule.has?.length && !(rule.missing ?? []).some((m) => m.type === 'host' && m.value?.eq === 'mudavym.com'))
    .filter((rule) => new RegExp(`^${rule.source}$`).test(path))
    .flatMap((rule) => rule.headers.filter((h) => h.key.toLowerCase() === key.toLowerCase()).map((h) => h.value));
}

function directives(policy: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const part of policy.split(';').map((p) => p.trim()).filter(Boolean)) {
    const [name, ...sources] = part.split(/\s+/);
    map.set(name, sources);
  }
  return map;
}

const sha = (body: string) => `'sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}'`;

/** Bodies of the executable inline scripts (JSON-LD and other data blocks are not executed). */
function inlineScripts(html: string): string[] {
  return [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script[^>]*>/gi)]
    .filter(([, attrs]) => !/\bsrc\s*=/.test(attrs) && !/type\s*=\s*["'](?!module|text\/javascript)/.test(attrs))
    .map(([, , body]) => body);
}

const APP_PATHS = ['/', '/login', '/orders', '/orders/9f1c', '/v/acme', '/reset-password', '/verify-email/abc', '/invite/abc', '/assets/index-abc.js', '/sw.js'];
const L_PATHS = ['/l/day/', '/l/day/index.html'];

const gatewayHost = new URL(CONFIGS['apps/web/vercel.json'].rewrites.find((r) => r.source === '/api/:path*')!.destination).host;

describe.each(Object.keys(CONFIGS))('Content-Security-Policy in %s', (name) => {
  const config = CONFIGS[name];

  it.each([...APP_PATHS, ...L_PATHS])('%s: one enforced policy that pins framing, <base> and plugins', (path) => {
    const values = valuesFor(config, path, 'Content-Security-Policy');
    expect(values).toHaveLength(1);
    const d = directives(values[0]);
    expect(d.get('frame-ancestors')).toEqual(["'self'"]);
    expect(d.get('base-uri')).toEqual(["'self'"]);
    expect(d.get('object-src')).toBeDefined();
    // The enforced half names no script source: it must never be able to break script loading.
    expect(d.has('script-src')).toBe(false);
    expect(d.has('default-src')).toBe(false);
  });

  it.each(APP_PATHS)('%s: exactly one app-wide report-only policy', (path) => {
    const values = valuesFor(config, path, 'Content-Security-Policy-Report-Only');
    expect(values).toHaveLength(1);
    expect(values[0]).toContain(sha(inlineScripts(readFileSync(join(WEB, 'index.html'), 'utf8'))[0]));
  });

  it.each(L_PATHS)('%s: exactly one report-only policy, its own, with no external script source', (path) => {
    const values = valuesFor(config, path, 'Content-Security-Policy-Report-Only');
    expect(values).toHaveLength(1);
    const script = directives(values[0]).get('script-src')!;
    expect(script.filter((s) => /^https?:|^\*/.test(s))).toEqual([]);
    expect(valuesFor(config, '/login', 'Content-Security-Policy-Report-Only')[0]).not.toBe(values[0]);
  });

  it('the app-wide policy covers every inline script the served HTML shells carry', () => {
    const shell = readFileSync(join(WEB, 'index.html'), 'utf8');
    const script = directives(valuesFor(config, '/login', 'Content-Security-Policy-Report-Only')[0]).get('script-src')!;
    const pages = [shell, ...Object.values(crawlFiles(shell))].filter((body) => body.includes('<html') || body.includes('<!doctype'));
    expect(pages.length).toBeGreaterThan(5);
    for (const page of pages) for (const body of inlineScripts(page)) expect(script, 'inline script not hashed').toContain(sha(body));
  });

  it('/l/day: the policy covers both of its inline scripts', () => {
    const html = readFileSync(join(WEB, 'public', 'l', 'day', 'index.html'), 'utf8');
    const bodies = inlineScripts(html);
    expect(bodies.length).toBeGreaterThanOrEqual(2);
    const script = directives(valuesFor(config, '/l/day/', 'Content-Security-Policy-Report-Only')[0]).get('script-src')!;
    for (const body of bodies) expect(script).toContain(sha(body));
  });

  it('app-wide origin list: the gateway, realtime, Supabase, Sentry, Google (Maps + sign-in) and Stripe', () => {
    const d = directives(valuesFor(config, '/login', 'Content-Security-Policy-Report-Only')[0]);
    expect(d.get('default-src')).toEqual(["'self'"]);
    expect(d.get('connect-src')).toEqual(expect.arrayContaining([`https://${gatewayHost}`, `wss://${gatewayHost}`, 'https://exzueerziesmczwlhomd.supabase.co', 'wss://exzueerziesmczwlhomd.supabase.co', 'https://*.ingest.us.sentry.io', 'https://api.stripe.com']));
    expect(d.get('script-src')).toEqual(expect.arrayContaining(['https://accounts.google.com', 'https://js.stripe.com', 'https://*.js.stripe.com', 'https://*.googleapis.com', 'https://*.gstatic.com', 'blob:']));
    expect(d.get('frame-src')).toEqual(expect.arrayContaining(['https://exzueerziesmczwlhomd.supabase.co', 'https://accounts.google.com', 'https://js.stripe.com', 'https://*.js.stripe.com', 'https://hooks.stripe.com']));
    expect(d.get('worker-src')).toEqual(expect.arrayContaining(["'self'", 'blob:']));
    expect(d.get('style-src')).toContain("'unsafe-inline'");
  });

  it('no script-src may carry unsafe-eval, unsafe-inline or a bare wildcard', () => {
    for (const path of ['/login', '/l/day/']) {
      const script = directives(valuesFor(config, path, 'Content-Security-Policy-Report-Only')[0]).get('script-src')!;
      expect(script).not.toContain("'unsafe-eval'");
      expect(script).not.toContain("'unsafe-inline'");
      expect(script).not.toContain('*');
      expect(script).not.toContain('https:');
    }
  });
});

describe('the enforced object-src matches what the app really embeds', () => {
  it('is not "none" while the receipts viewer renders a stored PDF in an <object>', () => {
    const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : /\.tsx$/.test(n) && !/\.(test|stories)\./.test(n) ? [join(dir, n)] : []));
    const embeds = walk(join(WEB, 'src')).filter((f) => /<(object|embed)[\s>]/.test(readFileSync(f, 'utf8')));
    expect(embeds.length).toBeGreaterThan(0); // fails loudly if the viewer moves: then object-src 'none' may be possible
    for (const config of Object.values(CONFIGS)) {
      const objectSrc = directives(valuesFor(config, '/receipts', 'Content-Security-Policy')[0]).get('object-src')!;
      expect(objectSrc).not.toContain("'none'");
      expect(objectSrc).not.toContain("'unsafe-inline'");
      expect(objectSrc).not.toContain('http:');
      expect(objectSrc).not.toContain('*');
    }
  });
});
