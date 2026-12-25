/** /house/sheet with a pasted list read: columns guessed, some rows that cannot go in whole. */
import { api as stock, goods, NOW } from './inventory.mjs'
const vendors = ['Mey Diageo Dağıtım', 'Anadolu Efes Bayii Karşıyaka', 'Kavaklıdere Şarapları'].map((name, i) => ({ id: `v${i}`, name }))
export function api(ask) {
  if (ask.method === 'GET' && ask.path === '/providers') return vendors
  return stock(ask)
}
const rows = ['Ürün\tBoy\tPar\tTedarikçi\tMaliyet', ...goods.slice(0, 26).map((g, i) => [
  g.wineName ?? g.display_name, i % 9 === 4 ? 'büyük' : '75 cl', i % 8 === 5 ? 'çok' : g.thresholdMin ?? '', i % 6 === 2 ? 'Ege Gıda Toptan' : vendors[i % 3].name, i % 10 === 7 ? '?' : (g.wac ?? ''),
].join('\t'))]
export default {
  route: '/house/sheet', now: NOW, api, ready: 'textarea',
  act: async (page) => {
    await page.locator('textarea').first().fill(rows.join('\n'))
    const name = page.locator('select').first()
    await name.waitFor()
    await name.selectOption('0')
    await page.locator('select').nth(1).selectOption('1')
    await page.locator('select').nth(2).selectOption('2')
    await page.locator('select').nth(3).selectOption('3')
    await page.evaluate(() => scrollTo(0, 0))
  },
}
