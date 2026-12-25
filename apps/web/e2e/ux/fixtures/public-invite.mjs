import { guest, signedOut } from './public-login.mjs'

export default {
  route: '/invite/KAYA2026', storage: signedOut,
  api: (q) => (q.path.startsWith('/auth/invite/')
    ? { valid: true, organization: 'Kaya Yeme İçme Grubu', restaurant: 'Meyhane Kaya Alsancak Şarap Evi', city: 'İzmir', inviter: 'Mehmet Karadağlıoğlu', role: 'manager' }
    : guest(q)),
}
