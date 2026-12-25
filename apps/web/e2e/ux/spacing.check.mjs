#!/usr/bin/env node
/** Proves readSpacing() catches each fault and stays quiet on a well-spaced page. */
import { chromium } from '@playwright/test'
import { existsSync } from 'node:fs'
import { readSpacing } from './spacing.mjs'

const card = 'border:1px solid #999;border-radius:8px'
const CASES = {
  edge: `<div style="${card};width:300px"><p style="margin:12px 0">Text against the side</p></div>`,
  collide: `<p style="margin:0">Refused by the vendor</p><p style="margin:-16px 0 0">No credit is waiting</p>`,
  cut: `<div style="overflow:hidden;width:80px;white-space:nowrap">A sentence that is cut off</div>`,
  uneven: `<div style="display:flex">${[0, 8, 20].map((m) => `<div style="${card};padding:12px;margin-left:${m}px">Box</div>`).join('')}</div>`,
  cramped: `<div>${[0, 2].map((m) => `<div style="${card};padding:20px;margin-top:${m}px">Box</div>`).join('')}</div>`,
  heading: `<p style="margin:0">Before</p><h2 style="margin:4px 0 24px">Section</h2><p style="margin:0">After</p>`,
}
const GOOD = `<h2 style="margin:0 0 8px">Section</h2><div style="display:flex;gap:12px">${'<div style="' + card + ';padding:16px">Box</div>'.repeat(1)}<div style="${card};padding:16px">Box</div></div>
  <div style="${card};display:inline-flex;gap:2px;margin-top:24px;padding:2px"><button style="padding:8px 12px">Week</button><button style="padding:8px 12px">Month</button></div>`

const own = '/opt/pw-browsers/chromium'
const browser = await chromium.launch(existsSync(own) ? { executablePath: own } : {})
const page = await browser.newPage()
const read = async (html) => { await page.setContent(`<body style="margin:0;background:#fff;font:16px/20px sans-serif"><main style="padding:24px">${html}</main></body>`); return page.evaluate(readSpacing) }
let bad = 0
for (const [kind, html] of Object.entries(CASES)) {
  const got = (await read(html)).map((f) => f.kind)
  if (!got.includes(kind)) { bad++; console.error(`missed: ${kind} (saw ${got.join(', ') || 'nothing'})`) }
}
const noise = await read(GOOD)
if (noise.length) { bad++; console.error('false alarm:', JSON.stringify(noise)) }
await browser.close()
console.log(bad ? `${bad} wrong` : `spacing check: ${Object.keys(CASES).length} faults caught, no false alarm`)
process.exit(bad ? 1 : 0)
