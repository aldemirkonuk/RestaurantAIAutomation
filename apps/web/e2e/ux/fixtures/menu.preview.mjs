/** /menu/preview/:menuId: a kept menu as guests will see it. */
import menu, { DRAFT } from './menu.mjs'
import { guestMenu } from './menu.guest.mjs'

export default { ...menu, route: `/menu/preview/${DRAFT}`, api: (ask) => (ask.path.endsWith('/guest-preview') ? guestMenu() : menu.api(ask)) }
