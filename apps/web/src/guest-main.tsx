/**
 * The diner's entry (r113 menu-r113-5): `/m/:token` is served guest.html, which loads this and
 * nothing else of the app: no router, no auth, no query client, no service worker, no error
 * tracking. The token is the last path segment. No motion.
 */
import React from 'react';
import ReactDOM from 'react-dom/client';
import { MenuGuestView } from './pages/menu/next/MenuGuestView';
import './guest.css';

const raw = window.location.pathname.replace(/\/+$/, '').split('/').pop();
// A malformed escape (say /m/%E0) would make decodeURIComponent throw before anything
// renders; the raw segment is sent instead, and a token no menu has gets the not-available page.
let token: string | undefined;
try {
  token = raw ? decodeURIComponent(raw) : undefined;
} catch {
  token = raw;
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MenuGuestView token={token} />
  </React.StrictMode>,
);
