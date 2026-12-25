export default {
  route: '/no-access',
  api: ({ path, user }) => (path === '/auth/me/role' ? { role: null } : path === '/auth/me' ? { user: { ...user, email: 'deniz.kayaoglu@meyhanekayaalsancak.com.tr', restaurantId: null, role: null } } : undefined),
}
