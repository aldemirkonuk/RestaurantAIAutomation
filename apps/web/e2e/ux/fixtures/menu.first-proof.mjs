/** /house/menu just after the first read: 90 lines, some in pencil, one page not read. */
import menu, { CURRENT, LINES } from './menu.mjs'

const items = LINES.map((l, i) => ({
  menuItemId: l.id, submissionId: null, name: l.name, producer: l.producer, vintage: l.vintage, region: l.region, grapeVariety: null, nameAlt: null,
  byGlassPrice: l.by_glass_price, bottlePrice: l.bottle_price, printedSizes: null, printedOptions: null,
  category: l.kitchen_line ? 'food' : i % 17 === 5 ? null : l.category,
  rawText: l.kitchen_line ? `food ${l.name}` : `${l.name} ${l.bottle_price ?? l.by_glass_price ?? ''}`,
  matched: i % 11 !== 3, needsReview: i % 13 === 7,
}))
const proof = {
  menuId: CURRENT, itemsExtracted: items.length, submissionsCreated: 0, items, source: { kept: true, failure: null },
  warnings: [{ kind: 'chunk_failed', pages: { first: 7, last: 8 } }],
  notes: [{ row: 14, reason: 'two_readings', field: 'bottle_price', raw: '1,250' }],
}

export default {
  route: '/house/menu',
  now: menu.now,
  ready: 'h1',
  api: ({ path, house, user }) =>
    path === '/onboarding/progress'
      ? { id: 'o1', user_id: user.userId, restaurant_id: house, menu_uploaded: true, menu_current: false, vendor_added: false, team_member_invited: false, checklist_dismissed: false, completed_at: null, threshold_configured: false, activated: false }
      : path === '/support/setup-question' ? { available: true } : undefined,
  // The read is kept in the tab's own storage, stamped with who read it.
  act: async (page) => {
    await page.evaluate((proof) => {
      const claims = JSON.parse(atob(localStorage.getItem('accessToken').split('.')[1]))
      sessionStorage.setItem('mudavym:first-proof', JSON.stringify({ ...proof, stamp: { account: claims.sub, house: claims.restaurantId } }))
    }, proof)
    await page.reload()
    await page.getByRole('button', { name: 'Open the house' }).waitFor()
    await page.waitForTimeout(500)
  },
}
