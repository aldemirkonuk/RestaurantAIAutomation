/**
 * The diner's entry (r113 menu-r113-5): `/m/:token` is served guest.html, which loads this and
 * nothing else of the app: no router, no auth, no query client, no service worker, no error
 * tracking. The token is the last path segment. No motion.
 */
import React from 'react';
import ReactDOM from 'react-dom/client';
import { MenuGuestView } from './pages/menu/next/MenuGuestView';
import './guest.css';

const token = window.location.pathname.replace(/\/+$/, '').split('/').pop();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MenuGuestView token={token ? decodeURIComponent(token) : undefined} />
  </React.StrictMode>,
);
