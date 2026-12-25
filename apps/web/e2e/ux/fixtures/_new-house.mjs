/** Every room of a restaurant opened a minute ago, on the recorded answers alone. */
const ROOMS = ['/', '/ask', '/cellar', '/wines', '/inventory', '/orders', '/receiving', '/receipts', '/communications', '/vendors', '/vendor-prices', '/recommendations', '/reports', '/documents-reports', '/menu', '/team', '/house', '/connections', '/notifications', '/logs', '/settings', '/profile', '/help', '/promotions', '/dishes']
export const newHouse = ROOMS.map((route) => ({ name: `new${route === '/' ? '.home' : route.replaceAll('/', '.')}`, route }))
