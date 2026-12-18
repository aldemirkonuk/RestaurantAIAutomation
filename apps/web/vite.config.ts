import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import { crawlSurface } from './src/lib/seo/vite-plugin'
import { buildProvenancePlugin } from './src/lib/build-provenance'
import { landingPreloadPlugin } from './src/lib/landing-preload'

// https://vitejs.dev/config/
// Using @vitejs/plugin-react (Babel) instead of react-swc due to SWC binary issues
export default defineConfig({
  // buildProvenancePlugin writes the <meta name="mudavym:commit"> tag every
  // served page carries (ADR 0219); crawlSurface writes robots.txt, sitemaps,
  // llms.txt and each public route's served head from the built shell (ADR
  // 0158), reading dist/index.html AFTER Vite has already written it with the
  // commit tag in place (see build-provenance.ts's own note on hook order).
  // BC-11: lib/websocket.tsx and contexts/RealtimeContext.tsx console.log whole
  // socket payloads (orders, stock, report download_url). `pure` lets the
  // production minifier drop log/info/debug calls and keeps console.error and
  // console.warn, which error paths rely on (`drop: ['console']` would not).
  // A build-only plugin carries it so this file stays a plain object (the
  // vite.*.test.ts specs read it as one); dev and test keep every call.
  plugins: [
    react(),
    buildProvenancePlugin(),
    landingPreloadPlugin(),
    crawlSurface(),
    {
      name: 'mudavym-drop-debug-console',
      apply: 'build',
      config: () => ({ esbuild: { pure: ['console.log', 'console.info', 'console.debug'] } }),
    },
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@wineops/ui': path.resolve(__dirname, '../../packages/ui/src'),
    },
  },
  // lucide-react is pre-bundled like every other dependency. It was excluded
  // (a scaffold default since the first commit), so the dev server served each
  // icon as its own module: 3,110 of the 3,466 files one page load asked for,
  // about 3,500 requests a reload (r17 request-flood walk, 2026-11-13).
  // Production was never affected: Rollup bundles it either way.
  // vite.config.test.ts keeps it out of `exclude`.
  server: {
    port: 3000,
    host: '127.0.0.1',
    watch: {
      ignored: ['**/node_modules/**', '**/dist/**', '**/.git/**'],
    },
    proxy: {
      '/api': {
        target: 'http://localhost:4000',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    // Was `true`: production served a 6.86 MB source map with sourcesContent,
    // from which the whole deployed src/ (including security reasoning in
    // comments) could be rebuilt (2026-09-17 finding). No @sentry/vite-plugin
    // is installed, so nothing consumes a map to upload it — 'hidden' would
    // still write and ship the file. `false` stops generating it.
    sourcemap: false,
    rollupOptions: {
      // r113 menu-r113-5: two pages. The app shell, and the diner's `/m/:token` page
      // (guest.html), which loads no router, auth or app shell.
      input: {
        index: path.resolve(__dirname, 'index.html'),
        guest: path.resolve(__dirname, 'guest.html'),
      },
      output: {
        // Only the React core is grouped by hand. A `ui` group (Tremor,
        // framer-motion, lucide-react) used to sit here: the shell imports
        // lucide icons, so that whole 1 MB group loaded on every page.
        // Rollup now puts chart code in the chunks of the pages that draw
        // charts (r18 bundle walk, 2026-11-13; vite.chunks.test.ts).
        // No chart library is named here. A manualChunks entry pulls the
        // package AND everything it imports into one chunk, and the entry
        // imports `ui` statically, so the `@tremor/react` that used to sit in
        // this list carried recharts (~615 KB), lodash and date-fns into the
        // JS every visitor downloads, landing page included, although only
        // the Reports page draws a chart (2026-11-07 bundle QA, H1). Left out,
        // Rollup keeps them with the lazy page that imports them.
        // `bundle-first-paint.test.ts` pins this.
        manualChunks: {
          vendor: ['react', 'react-dom', 'react/jsx-runtime'],
        },
      },
    },
  },
})
