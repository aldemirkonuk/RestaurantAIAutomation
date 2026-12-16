# 0431 — What Mudavym is: one statement, used everywhere

- **Status:** Proposed (the statement below is written from the founder's own framing; it locks when he says yes on the PR)
- **Date:** 2026-12-12
- **Decider:** Aldemir (founder)
- **Keywords:** what is mudavym, positioning, product statement, pitch, identity, food prediction, wedge, site sentence
- **Links:** [[0001-mudavym-single-entity]], [[0052-software-catalog-layer]], [[0158-machines-read-mudavym-from-what-the-host-serves]], [[0345-floor-checker-is-ported-into-mudavym]]; [SOFTWARE-MAP](../08-softwares/SOFTWARE-MAP.md); [PROJECT.md](../PROJECT.md)

## Context

The founder, 2026-12-12, verbatim:

> *"mudavym is so much more than wine distributor invoices from a photo and checks them against what was ordered and what actually arrived. here is what it is-> an AI native restaurant backend platform with intelligent and deep analytics. From counting your stocks to communicating with vendors to getting your tables, getting your waiter reports to …(add more here) I want you to understand what each small sw does, and briefly explaing them each, create a new what is mudavym not just like voice and invoice thing, and apply that to all repo making sure this is the projection with food prediction as last(disclosed to public, repo only) that everything from now on when i ask what is Mudavym I don't get wine predictor but this statement"*

Before this record the repo described Mudavym five different ways, all narrower than the product:

- `README.md:2` — "Full Business Backend for Restaurant Inventory Systems".
- `apps/web/src/lib/seo/site.ts:22` and `apps/web/index.html:65` — "Restaurant back-office software for beverage inventory, purchasing, and checking vendor invoices against what was delivered" (the founder's pick of 2026-09-17, which this record supersedes).
- `.planning/PROJECT.md:8` — "a full autonomous backend system for restaurants — inventory, procurement, communications, POS integration, and intelligent agents".
- `.github/copilot-instructions.md:11` — "an AI-powered wine inventory management and procurement automation platform".
- `.planning/YC_WEDGE_PLAN.md` — the beverage invoice check as the wedge.

The wedge (the invoice check) stays the first thing a new house uses. This record changes what Mudavym *is said to be*, not the order things are sold or built in.

## Options considered

1. **One canonical statement in an ADR, quoted by every surface.** Every doc and the site sentence say the same thing and point here. Cost: a statement change is a one-ADR edit plus the surfaces listed below.
2. **Leave each surface its own wording.** Rejected: that is how five narrower descriptions grew, and why "what is Mudavym" kept coming back as the invoice or wine story.
3. **Put the full statement, food prediction included, on the public site.** Rejected on the founder's words "food prediction as last (… repo only)": food prediction is in the repo statement and kept out of public copy.

## Decision

**Mudavym is described by the statement below, in this order, everywhere.** The repo statement ends with food prediction. Public copy (the site sentence, the landing page, anything a stranger reads) uses the public form, which is the same statement without the food prediction line.

### The statement (repo form)

> **Mudavym is an AI-native restaurant backend platform with intelligent, deep analytics.** From counting your stock to communicating with your vendors, from getting your tables to getting your waiter reports, it runs the back of house as one system, with AI agents doing the reading, counting, drafting and watching, and a person approving anything that spends money or speaks for the house.
>
> - **Stock.** A live count of every bottle and every good, where it sits, how fast it goes and when to reorder. Counts by hand work with no signal, and every sale on the till draws stock down by itself, drinks and dishes alike.
> - **Buying.** Orders drafted, sent and tracked; standing orders staged on schedule; deliveries checked at the door; every invoice read from a photo or an email and matched to what was ordered and what arrived, with gaps turned into credit claims.
> - **Vendors.** Every supplier email and text in one place, sorted and summarised, replies drafted, deals pulled out, terms and tone tracked, prices compared across suppliers and against public price indexes, and new distributors found on a map.
> - **Floor.** Tables learned from the till and drawn on a floor plan, table freshness and visit gaps watched during service, food-up alerts, waiter scores, response times and shift reports for managers.
> - **Team.** Schedules built and published, shifts acknowledged, time off and cover swaps, certifications, and clock-ins shown beside the plan.
> - **Menu and kitchen.** The menu read from a photo, versioned recipes for drinks and dishes costed in base units, allergens on every item, and a QR menu for guests.
> - **Wine and the bar.** A cited wine library, beer, spirits and cocktails, and a sommelier you can ask what to pour or reorder.
> - **Analytics.** A morning dashboard, reports you arrange yourself, plain-language findings and one-tap recommendations, every figure traced back to the house's own data, and Ask Mudavym for questions in plain words.
> - **Connected.** It bridges the POS a restaurant already has, keeps the house calendar with the weather on it, pushes alerts to phones, and exposes an MCP server so other AI tools can work with the house's data under its permissions.
> - **Food prediction (last).** From a dish's recipe, predict how it will taste and which drink belongs beside it, before anyone has cooked it; demand forecasting follows.

### Public form

The same statement with the **Food prediction** line removed. The one-line form used for the site sentence and meta description (≤160 characters, no em dash, per `apps/web/src/lib/seo/seo.test.ts:125-126`; it names only what a house can use today, so waiter reports join it when `/floor` ships):

> AI-native restaurant backend with deep analytics: stock, vendors, invoices, orders, tables, team, menu and POS, run as one system.

### What each small software does

The product-layer catalogue is [SOFTWARE-MAP](../08-softwares/SOFTWARE-MAP.md); its notes are the long form. Status is the catalogue's word as of its last regeneration, or the repo state on 2026-12-12 for the rows it does not yet carry (marked †).

| Software | What it does, briefly | Code | Status |
|---|---|---|---|
| Dashboard Home | The screen you land on: today's numbers, alerts that need a person, what is coming, one-tap approvals. | `dashboard` | partial |
| Inventory Command | Every bottle and good: counted vs expected, reorder point, speed of sale by hour, hand counts offline, moves between storage areas and cellar zones. | `inventory`, `inventory-ledger`, `storage-locations`, `cellar` | partial |
| Orders | The order pad: build, send, track draft → approved → delivered; vendor replies arrive with a drafted answer and any deal pulled out. | `procurement` | partial |
| Recurring Orders | Standing orders staged on schedule; it proposes, a person approves. | `procurement` | backend-only |
| Receiving | The door flow: photo of the driver's paper, box count, damage; works offline. | `arrival`, `procurement` | partial |
| Receipts & Invoice Match | Invoices read line by line from email or photo, shown beside the page, matched to order and delivery; mismatches become credit claims. | `procurement/documents` | partial |
| Calendar | Deliveries, tastings, meetings; month/week/day/list; subscribable from a phone; hourly weather overlay. | `calendar`, `events`, `weather` | partial |
| Notifications | A durable inbox and phone push for low stock, approvals, shifts, vendor replies. | `notifications`, `push` | partial |
| Menu & Dishes † | Menu set from a photo with every drink classified; versioned recipes for cocktails and dishes; a dish sale draws its foods off the shelf; 14 allergens per item; QR guest menu. | `menus`, `recipes`, `item-nutrition` | partial † |
| Floor † | Tables learned from the till, a floor builder with sections, table freshness, visit gaps, food-up brief, reassignment, response time and waiter score, for managers. | `packages/floor-core`, `areas`, ADRs 0345–0353 | logic built, no page yet † |
| Team Command | Weekly schedule, publishing and acknowledgement, time off, swaps, certifications, punches beside the plan. | `team`, `organizations` | live |
| Communications Hub | All supplier mail and texts in one place, sorted and summarised; templates; scheduled reports; the house mail terminal. | `communications`, `conversations` | hollow |
| Vendor Directory & Intel | The suppliers you use: people, delivery points, orders, terms, and how each one writes and responds. | `providers`, `vendor-catalogue`, `vendor-terms`, `vendor-tone` | partial |
| Global Vendor Search | A map of distributors who deliver to you; their catalogues admitted from a file. | `distributor-discovery`, `distributor-feed` | partial |
| Promotions | Deals buried in vendor mail surfaced; trusted senders; cold suppliers parked for a yes or no. | `promotions`, `providers` | partial |
| Vendor Price Compare | What every supplier charges for a wine, with source and drift; public price indexes and commodity series for context. | `vendor-intel`, `price-register`, `price-index`, `commodity`, `pricing` | hollow |
| Vendor Portal | A public page a supplier shows customers, which our price compare can also read. | `vendor-portal`, `seo` | hollow |
| POS Bridge | Hears a closed check on the house's till, works out what was poured or plated, takes it off stock, learns the tables. | `pos-hub`, `toast` | backend-only |
| SimPOS | A fake till for development and tests. | `simpos` | partial |
| Wine Library & Sommelier | About five hundred cited wines, plus beer, spirits and cocktails, and a sommelier chat. | `wines`, `beverages`, `ask-ai` | hollow |
| Wine Studio | The back room where wine lists are read into the library and approved. | `common-orchestrator` | partial |
| Reports & Analytics | Arrangeable blocks of figures, plain-language findings, one trail of what happened, exports. | `analytics`, `reports`, `logs` | partial |
| Recommendations | Cards with one finding, one action and why, each traced to a rule and a figure. | `analytics`, `one-tap-actions`, `ux-optimizer` | partial |
| Ask Mudavym † | Questions in plain words answered from the house's own data, with role limits; it proposes allowlisted actions a person confirms. | `ask-ai`, `ask-readings` | partial † |
| Agent fleet † | 24 Python agents behind the softwares: procurement, RFQ, negotiation, email parsing and intel, vendor conversation, ghost inventory, shrinkage, drift, compliance, menu analysis, sommelier, reporting, notifications, calendar, recurring orders, POS, visual verification, invariants. | `services/agent-orchestrator/agents` | partial † |
| Auth & Onboarding | Account, house, invites, email proof, password recovery, first menu import. | `auth`, `restaurants`, `passkeys` | partial |
| Settings & Integrations | House settings, connections (till, payment, MCP servers), preferences, templates, billing. | `settings`, `integrations`, `mcp-connections`, `billing` | partial |
| Mudavym MCP Server | Lets outside AI tools read the house's data and act under its permissions. | `mcp-server`, `mcp-runtime` | partly built |
| Admin & Health | The operator's view: is the agent fleet running, are providers answering. | `health`, `database`, `logs` | partial |
| App Shell & Support | Help, privacy, credits. | — | partial |
| Mobile app † | The same house on a phone (Expo). | `apps/mobile` | partial † |
| Taste † (food prediction) | Taste profiles fused from several sources with a confidence on each axis, so dishes and wines sit on one taste map and a new dish can be placed before it is cooked. | `taste`, `notebooks/01_demand_forecasting.ipynb` | partial † |

## Consequences

- Every answer to "what is Mudavym", in any session, starts from this record. `CLAUDE.md`, `README.md`, `PROJECT.md`, `SOFTWARE-MAP.md`, `MEMORY.md` and `.github/copilot-instructions.md` quote or point here.
- The site sentence (`apps/web/src/lib/seo/site.ts`), the meta description (`apps/web/index.html`) and the landing hero line (`apps/web/src/pages/landing/Landing.tsx`) use the public form. This supersedes the 2026-09-17 site-sentence pick recorded in `site.ts`.
- The statement is a projection: several softwares are `partial`, `hollow` or have no page yet (the table says which). Public copy names only what a house can use today; the floor and waiter reports join the public hero once `/floor` ships.
- Open: the landing page's taste-map section (`Landing.tsx`, "a dish nobody has cooked yet") already shows food prediction publicly. Whether it stays is the founder's call; it is left as is until he answers.
- Revisit when a new software ships a page, or when the founder rewords the statement.

## Review trail

| Date | Reviewer | Outcome |
|---|---|---|
| 2026-12-12 | Claude (thread session) | Drafted from the founder's message and a read of the repo at `b13c9091d`; Proposed pending his yes |
| 2026-12-12 | Aldemir (founder) | Told the repo is public on GitHub, he picked *"Keep it in the repo"*: food prediction stays last in the repo statement, and public copy keeps leaving it out. Not yet a yes to merge. |
