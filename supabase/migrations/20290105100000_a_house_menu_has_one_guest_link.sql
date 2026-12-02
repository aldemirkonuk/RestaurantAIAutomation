-- A guest link for the house's current menu (r111 menu-g1, ADR in this PR).
-- One row per house: the house's link, its token, who made it and when, and
-- when it was turned off. The token is 32 random bytes in base64url (43
-- characters, no padding). It is stored as is, not hashed: it is printed on
-- every table as a QR, so a hash protects nothing a guest does not already
-- hold, and the owner must be able to show and re-print it. A new link is a
-- new token on the same row; turning it off stamps revoked_at.
--
-- RLS is on with NO policy, and anon and authenticated hold no grant: only the
-- gateway reads it, with the service role, and the house comes from the row
-- the token names, never from the request.

create table if not exists public.menu_guest_links (
  restaurant_id uuid primary key references public.restaurants(id) on delete cascade,
  token text not null unique check (token ~ '^[A-Za-z0-9_-]{43}$'),
  created_by uuid null references public.users(user_id) on delete set null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz null
);

alter table public.menu_guest_links enable row level security;
revoke all on table public.menu_guest_links from anon, authenticated;

comment on table public.menu_guest_links is
  'One guest link per house for its current menu (r111 menu-g1). Read by the gateway with the service role only; no RLS policy, no anon or authenticated grant.';
