/** /dishes: a meyhane's list, part costed, part not, with a current menu that disagrees in places. */
export const NOW = '2026-12-25T15:30:00Z'
const D = [
  // name, section, price, menu price (null: not on the menu, 2: two lines), cost, allergens, state
  ['Haydari', 'Soğuk mezeler', 240, 240, 52.4, { milk: 'contains' }],
  ['Atom', 'Soğuk mezeler', 260, 290, 58.1, { milk: 'contains' }],
  ['Közlenmiş patlıcan salatası', 'Soğuk mezeler', 250, 250, 61.7, {}],
  ['Deniz börülcesi, zeytinyağlı ve sarımsaklı', 'Soğuk mezeler', 280, 280, null, {}, 'waits'],
  ['Lakerda', 'Soğuk mezeler', 520, 560, 214.6, { fish: 'contains' }],
  ['Girit ezmesi', 'Soğuk mezeler', 270, 270, 83.2, { milk: 'contains', nuts: 'contains' }],
  ['Çiroz salatası', 'Soğuk mezeler', 340, null, null, {}, 'bare'],
  ['Topik', 'Soğuk mezeler', 290, 290, 66.9, { sesame: 'contains', nuts: 'may_contain' }],
  ['Kalamar tava, tarator soslu', 'Sıcak başlangıçlar', 620, 680, 231.5, { molluscs: 'contains', gluten: 'contains', nuts: 'contains' }],
  ['Karides güveç', 'Sıcak başlangıçlar', 740, 740, 312.8, { crustaceans: 'contains', milk: 'contains' }, 'part'],
  ['Arnavut ciğeri', 'Sıcak başlangıçlar', 480, 480, 139.9, { gluten: 'contains' }],
  ['Paçanga böreği', 'Sıcak başlangıçlar', 390, 390, 97.3, { gluten: 'contains', milk: 'contains', eggs: 'contains' }],
  ['Midye dolma (6 adet)', 'Sıcak başlangıçlar', 300, 2, 71.4, { molluscs: 'contains' }],
  ['Fırında ahtapot ızgara, fava yatağında', 'Sıcak başlangıçlar', 890, 890, null, { molluscs: 'contains' }, 'waits'],
  ['Levrek ızgara, mevsim yeşillikleriyle', 'Ana yemekler', 1150, 1150, 482.2, { fish: 'contains' }],
  ['Çipura buğulama (iki kişilik)', 'Ana yemekler', 1980, 2150, 804.5, { fish: 'contains', celery: 'contains' }],
  ['Kuzu tandır', 'Ana yemekler', 1290, 1290, 566.1, {}, 'part'],
  ['Köfte, közlenmiş biber ve pilavla', 'Ana yemekler', 760, 760, 241.3, { gluten: 'contains' }],
  ['Kuzu pirzola', 'Ana yemekler', 1420, 1420, null, {}, 'bare'],
  ['Mantarlı risotto', 'Ana yemekler', null, null, null, {}, 'bare'],
  ['Kabak tatlısı, tahin ve cevizle', 'Tatlılar', 260, 260, 48.8, { sesame: 'contains', nuts: 'contains' }],
  ['Fıstıklı künefe', 'Tatlılar', 420, 420, 131.2, { gluten: 'contains', milk: 'contains', nuts: 'contains' }],
  ['İrmik helvası', 'Tatlılar', 240, 240, null, {}, 'bare'],
  ['Ayva tatlısı, kaymaklı', 'Tatlılar', 270, 270, 63.5, { milk: 'contains' }],
]
const ALL = ['gluten', 'crustaceans', 'eggs', 'fish', 'peanuts', 'soybeans', 'milk', 'nuts', 'celery', 'mustard', 'sesame', 'sulphites', 'lupin', 'molluscs']
export const rows = D.map(([name, section, price], i) => ({ id: `10000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`, name, section, price, madeBatch: null }))
const figures = D.map(([, , price, , cost, al, state], i) => ({
  dishId: rows[i].id, price, hasRecipe: state !== 'bare', yieldServes: 1, lineCount: state === 'bare' ? 0 : 6,
  cost: state === 'bare' ? null : { perServe: cost, perServeExact: cost, priced: cost === null ? 4 : 6, of: 6, complete: cost !== null, partial: state === 'part' ? 2 : 0 },
  allergens: state === 'bare' ? null : { readable: true, status: Object.fromEntries(ALL.map((a) => [a, al[a] ?? (i % 5 === 2 ? 'not_stated' : 'free')])), unstatedBy: i % 5 === 2 ? ['Süzme yoğurt', 'Zeytinyağı'] : [] },
}))
const menu = D.map(([, , price, on], i) => ({ dishId: rows[i].id, menu: on === null ? { found: 'none' } : on === 2 ? { found: 'several', lines: 2 } : { found: 'one', prices: [on], agrees: price === null ? null : on === price } }))

export function api({ path, method, house }) {
  if (method !== 'GET') return undefined
  if (path === `/recipes/${house}/dishes`) return rows
  if (path === `/recipes/${house}/dishes/figures`) return { costsUnread: false, dishes: figures }
  if (path === `/recipes/${house}/menu-prices`) return { amountsWithheld: false, currentMenus: 1, dishes: menu, drinks: [] }
  if (path === `/recipes/${house}/dishes/from-menu`) {
    return { currentMenus: 1, dishes: [
      ['Fava, dereotlu', 'Soğuk mezeler', 230], ['Hamsi kuşu', 'Sıcak başlangıçlar', 410], ['Dil şiş', 'Ana yemekler', 1280], ['Sakızlı muhallebi', 'Tatlılar', null], ['Pancar turşusu', 'Soğuk mezeler', 160],
    ].map(([name, section, price]) => ({ name, section, price, pricesDiffer: price === null })) }
  }
  if (path === '/settings/tax-basis') return { restaurantId: house, basis: 'inclusive', reclaimsInputTax: true, since: '2026-01-01', statedAt: '2026-09-01T09:00:00Z', statedBy: null, readable: true, reason: null }
  return undefined
}
export default { route: '/dishes', now: NOW, api, ready: 'text=Haydari' }
