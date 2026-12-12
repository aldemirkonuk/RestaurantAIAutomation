# 0403 — A guest menu link is the first unauthenticated read of house data

- **Status:** Accepted by the session under the founder's 2026-11-07 /goal (forks delegated). r111 menu-gap builder.
- **Date:** 2026-12-02
- **Decider:** the session (founder delegated all forks, 2026-11-07).
- **Keywords:** guest link, QR, public menu, /public/menus/:token, /m/:token, menu_guest_links, allow-list, rate limit
- **Links:** GAP r111 menu-g1 (`p4-scratch/sw-walk/r111/GAP-menu-gap-r111.md` D2); #2636 (print the current menu, the carry rule reused here).

## Context

Until now the only pages that read anything without a sign-in were the landing pages and the invite pages. A guest scanning a QR on a table needs the house's current menu without an account. Toast and Square both offer a QR menu that stays in step with the POS menu. Mudavym had no public menu route (`git grep -i "qr\|guest"` in the menus controller and pages: 0 hits).

## Decision

1. **One link per house, in its own table** (`menu_guest_links`, `restaurant_id` primary key). It has RLS on with no policy, and anon and authenticated hold no grant. Only the gateway reads it, with the service role.
2. **The token is 32 random bytes in base64url (43 chars), stored as is.** It is printed on every table, so a hash protects nothing a guest does not already hold, and the owner must be able to show and re-print the QR. "New link" overwrites the token, so the old QR stops working at once. "Turn off" stamps `revoked_at`.
3. **The house comes only from the link row.** `GET /public/menus/:token` takes no house id from the request. An unknown, malformed or turned-off token, or a house with no current menu, gets the same 404 sentence: "This menu is not available right now." A guess therefore learns nothing about which houses exist.
4. **The answer is an allow-list built field by field.** It holds the house display name and money, then sections in printed order, each with heading and lines. A line carries name, its second printed name (`nameAlt`, through `keepNameAlt`), description, printed marks and prices. Nothing on the row reaches a guest unless the code names it. Producer cost, house prices, inventory and library ids, review notes, raw lines, discarded lines, people and `restaurant_id` are never sent.
5. **#2636's carry rule.** While the current menu has prices still to carry to the house (plan `change` + `new_wine` > 0), the answer is 200 with `state: "updating"` and no `prices` key on any line. When that check cannot be made, the answer is the same. A guest never sees a price the till may not hold.
6. **Abuse bounds.** The global `RateLimitGuard` allows 60 requests a minute per IP (`@RateLimit`). The reply is `Cache-Control: no-store` (amended 2026-12-04, below). Only owners and managers can see, make or turn off a link (`assertCanManageRestaurant`). Staff see nothing.
7. **Route order.** `MenuGuestLinkController` is registered before `MenusController`. Without that, `GET /menus/:restaurantId` would take `/menus/guest-link` as a house id. A spec pins the order.

## Rejected alternatives

- **Hashed token.** The QR could never be shown or re-printed. This is not a password: the token travels on paper.
- **A link by house slug (`/m/<slug>`).** Slugs are guessable and enumerable, every house would be public by default, and a slug cannot be revoked.
- **A token column on `restaurants` or `restaurant_menus`.** Columns there would be readable through the existing authenticated policies on those tables. A table with no policy keeps the token readable by the service role only.
- **Showing the menu's own prices while they carry.** They may differ from the till for minutes or hours. "Updating" is true, and a wrong price is not.
- **A 500 on a failed carry check.** A public page would leak an internal failure. "Updating" with no prices is safe, and the failure is logged.

## Consequences

- The first read of house data with no sign-in. Any later public read should follow this pattern: allow-list, house from a server-side row, one 404 sentence.
- `planFor` reads every inventory row, open lock and open price version of the house, keyset-paged. Its result is kept 60 s per current menu in the gateway (`carryMemo`, menu-guest-link.service.ts), so a flood of scans costs one plan a minute; 60/min per IP bounds the rest. The link row itself is read on every request.
- The token never expires on its own. The owner turns it off or replaces it.
- `nameAlt` (r111 menu-g3) joined the allow-list in the g3 print/guest PR: `printed_name_alt` through `keepNameAlt`, so a second name equal to the name or over 200 chars is never sent.
- `options` (r113 menu-g2b, 2026-12-07) joined the allow-list: `printed_options` through `guestOptions`, three keys per option (`label`, `delta_minor`, `price_kind`), absent when the line prints none. `delta_minor` is the house money's minor units and is sent only while the line's own prices are (never while the menu is updating, never on a sold-out line); the label alone otherwise. A stored delta is in the house's money by construction (a line printed in another money keeps labels only). Options never reach a house price, the carry, the plan fingerprint or menuDiff.

## Amendment 2026-12-04 (merge train B2 gate): the guest reply is `no-store`

Item 6 first set `Cache-Control: public, max-age=60`. That contradicts item 2: a link the owner turns off or replaces must stop opening the menu at once, and a browser or shared cache was allowed to keep serving it for up to a minute. The session's call: `no-store`. Revocation being true beats a 60 s cache at this scale, and the expensive part (the carry plan) is already kept 60 s server-side, where revocation does not reach it. Rejected: `private, max-age=60` (the guest's own browser still shows a revoked menu for a minute) and `no-cache` with an ETag (a revalidation round trip costs the same request as `no-store` here, for more code). Pinned by `menu-guest-link.spec.ts`.
