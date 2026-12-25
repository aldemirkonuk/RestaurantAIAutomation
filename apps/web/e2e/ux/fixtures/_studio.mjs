/** What the two studio fixtures share: a session that holds a studio role. */
const b = (o) => Buffer.from(JSON.stringify(o)).toString('base64')
export const storage = {
  accessToken: `${b({ alg: 'HS256', typ: 'JWT' })}.${b({ sub: 'e2e-test-user-001', email: 'dev@wineops.test', role: 'owner', restaurantId: '6f1c2b1e-3a5d-4c7e-9b21-0d4e5f6a7b8c', app_metadata: { roles: ['review_admin'] }, exp: 9999999999 })}.sig`,
}
export const now = '2026-12-21T09:30:00+03:00'
