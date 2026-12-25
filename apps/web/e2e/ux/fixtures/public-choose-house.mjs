/** Nine houses and one invite waiting: long names, a missing city. */
const house = (n, name, city, role) => ({ id: `6f1c2b1e-3a5d-4c7e-9b21-0d4e5f6a7b${String(n).padStart(2, '0')}`, name, city, role })
const houses = [
  house(1, 'Meyhane Kaya Alsancak Şarap Evi', 'İzmir', 'owner'),
  house(2, 'Meyhane Kaya Karaköy', 'İstanbul', 'owner'),
  house(3, 'Çeşme Balıkçısı Rıhtım Restoran ve Meze Bar', 'Çeşme', 'manager'),
  house(4, 'Kordon Ocakbaşı', 'İzmir', 'manager'),
  house(5, 'Asma Altı Bağevi', 'Urla', 'owner'),
  house(6, 'Pera Kadehi', 'İstanbul', 'staff'),
  house(7, 'Bodrum Mavi Teras', 'Bodrum', 'manager'),
  house(8, 'Şirince Taş Konak Şaraphanesi', 'Selçuk', 'owner'),
  house(9, 'Deneme Mutfağı', null, 'owner'),
]
export default {
  route: '/choose-house', ready: '[aria-label="Your houses"]', root: '.mudavym',
  api: ({ path, user }) => {
    if (path === '/auth/me') return { user: { ...user, email: 'deniz.kayaoglu@meyhanekayaalsancak.com.tr' } }
    if (path === '/auth/houses') return { houses, accessEnded: false, held: [{ membershipId: 'm-1', id: 'h-held', name: 'Foça Yelken Kulübü Restoranı', city: 'Foça', role: 'manager' }] }
    return undefined
  },
}
