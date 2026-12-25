/** /inventory with one good open: every read the drawer makes answers. */
import { api as stock, goods, NOW, daysAgo } from './inventory.mjs'
const good = goods[9]
const src = 'the house’s own books'
const group = (lines) => ({ readable: true, lines, source: src })
export function api(ask) {
  const { path, method, house } = ask
  if (method !== 'GET') return undefined
  const item = path.match(new RegExp(`^/inventory/${house}/item/([^/]+)/(.+)$`))
  if (item) {
    const g = goods.find((x) => x.id === item[1])
    const name = g?.wineName ?? g?.display_name ?? null
    if (item[2] === 'figures') {
      return {
        carry: { readable: true, waiting: null, said: null },
        waste: { readable: true, qty30d: 2, given30d: 1, value30d: 1404, source: src, total: 2, byReason: [{ reason: 'corked', type: 'waste', qty: 2 }, { reason: null, type: 'comp', qty: 1 }], entries: [] },
        countGap: { readable: true, source: src, last: [{ countedAt: daysAgo(11), expected: 25, counted: 24, variance: -1, by: 'Selin Aydın', money: -702 }, { countedAt: daysAgo(40), expected: 30, counted: 30, variance: 0, by: 'Selin Aydın', money: 0 }] },
        costTrend: { readable: true, source: src, changePct: 8, points: [[96, 648], [61, 660], [33, 681], [12, 702]].map(([d, unitCost]) => ({ receivedAt: daysAgo(d), unitCost })) },
        onOrder: { readable: true, source: src, unsent: [], arrivingInBookUnit: 12, sent: [{ id: 'o-1', orderNumber: 'SP-2026-0418', status: 'confirmed', openQty: 12, unit: 'bottle', expected: daysAgo(-2), providerId: null, inBookUnit: 12 }] },
      }
    }
    if (item[2] === 'used-in') {
      return {
        item: { id: item[1], kind: g?.libraryKind ?? g?.item_kind ?? null, displayName: name },
        soldAs: group([{ menuItemId: 'm1', menuId: 'menu', name: name ?? '', byGlassPrice: 380, bottlePrice: 1900, linkedBy: 'inventory_item_id', menuName: 'Kış menüsü' }]),
        inCocktails: { ...group([]), withoutCurrentRecipe: true }, inDrinkRecipes: group([]), namedNotLinked: group([]), atTill: group([]),
      }
    }
    if (item[2] === 'menu-reach') return { currentMenus: 1, lines: [], readable: { itself: true, drink: true, dish: true, component: true, soldOut: true }, unread: [] }
    if (item[2] === 'nutrition') return { item: { id: item[1], name: name ?? '', kind: g?.libraryKind ?? null, uom: g?.uom ?? null }, suggestedBasis: 'per_100ml', figures: null, allergens: [] }
  }
  if (new RegExp(`^/recipes/${house}/items/[^/]+/dishes$`).test(path)) {
    return { through: [], dishes: [{ dishId: 'd1', name: 'Kuzu tandır', section: 'Ana yemekler', price: 640, hasRecipe: true, yieldServes: 6, lineCount: 7, cost: { perServe: 212, perServeExact: 212.4, priced: 7, of: 7, complete: true, partial: 0 }, uses: [{ label: 'Kırmızı şarap', qtyEntered: 300, unitCode: 'ml' }], servesFromStock: 360, servesWhy: null, goodShare: { costPerServe: 46.8, pct: 22, ofPricedPart: false, priced: 7, of: 7, unpriced: false } }] }
  }
  if (new RegExp(`^/recipes/${house}/items/[^/]+/drinks$`).test(path)) return { drinks: [] }
  if (path === '/inventory-ledger/transactions') return []
  if (path === '/inventory/auction-lots') return []
  if (path.startsWith('/beverages/') || path.startsWith('/taste/')) return { __status: 404, body: { message: 'Nothing is recorded for this good.' } }
  return stock(ask)
}
export default {
  route: `/inventory?open=${good.id}`, now: NOW, api, ready: '[role=dialog] .ivd-hero, [role=dialog] h2', root: '[role=dialog]',
  act: async (page) => {
    await page.getByRole('dialog').first().waitFor()
    await page.waitForTimeout(400)
  },
}
