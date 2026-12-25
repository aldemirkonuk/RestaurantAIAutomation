/** The public catalogue a vendor's own customers open: 24 bottles, some with no price, size, vintage or stock said. */
const NAMES = ['Vourla', 'Nexus', 'Urla Karası', 'Symposium', 'Tempus', 'Boğazkere Rezerv', 'Kalecik Karası', 'Narince Fıçı', 'Bornova Misketi', 'Sultaniye', 'Öküzgözü', 'Roze Sek']
const listings = Array.from({ length: 24 }, (_, i) => ({
  id: `l-${i}`, productName: `${NAMES[i % 12]}${i > 11 ? ' (koli)' : ''}`, producer: 'Urla Şarapçılık', vintage: i % 7 === 3 ? null : 2018 + (i % 6),
  region: i % 5 === 4 ? null : 'Urla', country: i % 5 === 4 ? null : 'Türkiye', grapeVarieties: i % 3 === 0 ? 'Boğazkere, Merlot, Cabernet Sauvignon' : null,
  price: i % 8 === 6 ? null : (i > 11 ? 6 : 1) * (640 + ((i * 137) % 900)), currency: 'TRY', packSize: i > 11 ? 6 : 1, volumeMl: i % 9 === 5 ? null : 750, unitLabel: null,
  inStock: i % 4 === 3 ? null : i % 6 !== 2, minOrderQuantity: i % 5 === 0 ? 12 : null, leadTimeDays: i % 6 === 1 ? 4 : null, notes: i === 4 ? 'Yılbaşı öncesi son sevkiyat 28 Aralık.' : null,
}))
const page = {
  slug: 'urla-sarapcilik', displayName: 'Urla Şarapçılık', tagline: 'Urla’dan, bağdan masaya', logoUrl: null, contactEmail: 'siparis@urla.example', contactPhone: '+90 232 759 01 23', websiteUrl: 'https://urla.example',
  about: 'Yarımadanın eski bağ yollarında, yerel üzümleri uluslararası çeşitlerle harmanlayan bir aile bağevi. Ege Bölgesi’nde restoranlara doğrudan sevkiyat yapıyoruz; siparişler salı ve cuma günleri yola çıkar.',
  updatedAt: '2026-12-22T08:00:00Z', listings,
}
const api = ({ path }) => (path === '/vendor-portal/urla-sarapcilik' ? { page } : undefined)

export default { route: '/v/urla-sarapcilik', now: '2026-12-25T09:30:00Z', api, ready: 'text=Symposium' }
