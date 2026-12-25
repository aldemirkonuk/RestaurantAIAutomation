import { guest, signedOut } from './public-login.mjs'

/** A long house name on the invite card. */
export default {
  route: '/register?invite=KAYA2026', ready: '.mdv-ep-leaf-title', root: '.mdv-endpaper', storage: signedOut,
  api: (q) => (q.path.startsWith('/auth/invite/')
    ? { valid: true, organization: 'Kaya Yeme İçme Grubu', restaurant: 'Meyhane Kaya Alsancak Şarap Evi', city: 'İzmir', inviter: 'Mehmet Karadağlıoğlu', role: 'manager' }
    : guest(q)),
  act: async (page) => { await page.getByText('Mehmet Karadağlıoğlu').first().waitFor(); await page.waitForTimeout(400) },
}
