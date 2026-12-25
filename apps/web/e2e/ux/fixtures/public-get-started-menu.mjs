/** The second step: an owner whose house has no menu. */
export default {
  route: '/get-started', ready: '.mdv-spread-drop', root: '.mudavym',
  api: ({ path }) => (path === '/menu-versions' ? { current: null, versions: [] } : undefined),
}
