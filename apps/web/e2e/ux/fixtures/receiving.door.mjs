import { NOW, RID, TRANSIT } from './receiving.mjs'
const order = TRANSIT[0]
export const door = {
  route: `/receiving/${order.id}/door`, role: 'staff', now: NOW, ready: '[data-ux-key="door:photo"]', root: '.mudavym[data-ground="charcoal"]',
  api: ({ path }) => {
    if (path === `/procurement/orders/${order.id}`) return order
    if (path === `/procurement/receiving/orders/${order.id}/received`) return { receivedQtyBottles: 24, onShelfBottles: 24, countedNotBookedBottles: 0, doorEventCount: 1, packSize: 12, receivedBoxes: 2, receivedLooseBottles: 0 }
    return undefined
  },
}
/** The dock with a parked receipt from an earlier truck. */
export default { ...door, storage: { [`mudavym.receiving.outboxDrops.${RID}`]: JSON.stringify([{ id: 'd1', orderLabel: 'PO-2026-1138', droppedAt: '2026-12-21T18:05:00Z', reason: 'auth' }]) } }
