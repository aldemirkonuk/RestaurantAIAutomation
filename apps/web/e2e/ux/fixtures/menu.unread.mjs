/** /menu when the menu, the kept menus and the locks cannot be read: three failures, none of them "nothing". */
import menu from './menu.mjs'

const refused = { __status: 503, body: { message: 'The menu could not be read just now. Try again in a minute.' } }
export default {
  ...menu,
  api: (ask) => (ask.path === `/menus/${ask.house}` || ask.path === '/menu-versions' || ask.path === '/pricing/locks' ? refused : menu.api(ask)),
}
