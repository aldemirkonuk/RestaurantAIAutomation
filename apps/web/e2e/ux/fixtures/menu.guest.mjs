/** /m/:token: the public menu a table's QR opens. Also the shape of a kept menu's preview. */
import menu, { LINES } from './menu.mjs'

export function guestMenu() {
  const sections = new Map()
  for (const l of LINES) {
    if (!sections.has(l.category)) sections.set(l.category, { heading: l.category, lines: [] })
    const prices = l.printed_sizes?.length
      ? l.printed_sizes.map((s) => ({ label: s.label, amount: s.price }))
      : [l.by_glass_price !== null && { label: 'Glass', amount: l.by_glass_price }, l.bottle_price !== null && { label: l.by_glass_price !== null ? 'Bottle' : null, amount: l.bottle_price }].filter(Boolean)
    sections.get(l.category).lines.push({ name: l.name, nameAlt: l.printed_name_alt, description: l.description, marks: l.printed_marks ?? [], prices, soldOut: !!l.sold_out_until, options: l.printed_options ?? [] })
  }
  return { state: 'ready', house: { name: 'Meyhane Kaya' }, currency: 'TRY', sections: [...sections.values()] }
}

export default {
  route: '/m/qr-7f3k2m',
  now: menu.now,
  ready: '.mdv-menu-print',
  api: (ask) => (ask.path.startsWith('/public/menus/') ? guestMenu() : undefined),
}
