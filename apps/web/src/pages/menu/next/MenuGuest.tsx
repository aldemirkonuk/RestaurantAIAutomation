/**
 * The guest's menu as a route (r111 menu-g1, ADR 0403): `/m/:token` inside the app. A diner's
 * link is served by the light entry (guest.html, r113 menu-r113-5) and never loads this file;
 * the route stays for the dev server and any host that serves the shell. The view itself, its
 * words and the sheet it builds live in MenuGuestView.tsx, which has no router.
 */
import { useParams } from 'react-router-dom';
import { MenuGuestView } from './MenuGuestView';

export { NOT_AVAILABLE, guestHeading, sheetOf } from './MenuGuestView';

export default function MenuGuest() {
  const { token } = useParams<{ token: string }>();
  return <MenuGuestView token={token} />;
}
