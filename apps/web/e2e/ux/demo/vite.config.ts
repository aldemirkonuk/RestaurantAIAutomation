/** Builds the private preview: npx vite build -c e2e/ux/demo/vite.config.ts --outDir <dir> */
import react from '@vitejs/plugin-react'
import path from 'path'
import { defineConfig } from 'vite'

const web = path.resolve(__dirname, '../../..')
export default defineConfig({
  root: web,
  base: './',
  define: { 'import.meta.env.VITE_API_GATEWAY_URL': JSON.stringify('https://preview.invalid') },
  resolve: { alias: { '@': path.join(web, 'src'), '@wineops/ui': path.resolve(web, '../../packages/ui/src') } },
  plugins: [
    react(),
    {
      name: 'fixtures-in-a-browser',
      enforce: 'pre',
      transform: (code, id) => {
        if (!id.includes('/e2e/ux/fixtures/')) return
        return code
          .replace("import { readFileSync } from 'node:fs'", "import houseFile from './_house.json'")
          .replace(/JSON\.parse\(readFileSync\(new URL\('\.\/_house\.json', import\.meta\.url\), 'utf8'\)\)/, 'houseFile')
          .replace(/Buffer\.from\(JSON\.stringify\(o\)\)\.toString\('base64'\)/, 'btoa(unescape(encodeURIComponent(JSON.stringify(o))))')
      },
    },
    {
      name: 'preview-page',
      transformIndexHtml: {
        order: 'pre',
        handler: (html) => html
          .replace('/src/main.tsx', '/e2e/ux/demo/boot.js')
          .replace(/<!-- seo:head:start -->[\s\S]*?<!-- seo:head:end -->/, '<title>Mudavym preview, sample data</title>\n<meta name="claude:search" content="A clickable preview of the Mudavym restaurant back office, filled with invented sample data. Walk through the dashboard, orders, stock, calendar, team, receipts and reports. Nothing entered is saved.">')
          .replace(', viewport-fit=cover', '')
          .replace(/<link rel="manifest"[^>]*>/, ''),
      },
    },
  ],
  build: { target: 'esnext', sourcemap: false, chunkSizeWarningLimit: 9000, rollupOptions: { output: { inlineDynamicImports: true } } },
})
