# E — Product decisions a flavor / pairing / tastiness prediction could change

Phase-0 map, read-only. Lane E of the flavor-prediction lab. Written 2026-10-02.

- **Source of truth read:** `origin/main` @ `a823ef32d` (2026-10-02 17:20 -0400). The
  live site serves the same commit: `<meta name="mudavym:commit"
  content="a823ef32dbdcfd83f2266d7b004d8c96a67fe37a">` (from `curl -sL https://mudavym.com`).
- **Not done:** no production DB query, no sign-in, no repo file edited, nothing committed.
  Every production number below is quoted from a dated in-repo document. None of them
  was re-measured. They are marked with their date, and anything that could not be
  checked is marked **UNVERIFIED**.
- **Method:** I worked from the product toward the model. First I listed the routes, the
  LIVE_PAGES set, the software catalogue, the page notes and the recommendation rules.
  Then I asked, for each one, "is a person choosing between drinks or dishes here?" and
  only after that "which prediction would change that choice?"

---

## 1. What the product is, and where taste sits in it

| Fact | Evidence |
|---|---|
| Mudavym describes itself as an "autonomous backend system for restaurants — inventory, procurement, communications, POS integration, intelligent agents". Wine is the first vertical and the quality bar. Expansion order is locked: wine → full beverages → bakery → rest of kitchen | `.planning/PROJECT.md:8`, `:91` |
| The founder confirmed the scope again on 2026-10-01: "all beverages and then foods". Only wine items are extracted for ML today | memory `scope-all-beverages-then-foods.md` (quoted, not re-verified in code beyond the routes below) |
| **The commercial wedge is the invoice, not taste.** "There is a sommelier AI … a wine library. A YC partner reads that as *no wedge* … **one thing has to be the headline** … Pick the invoice." The plan names "cost drift caught" as the lead metric | `.planning/YC_WEDGE_PLAN.md:323-326`, `:370-376` |
| The Sommelier division is one of the eight ADR 0049 divisions. Its product ("Wine Library & Sommelier") is `hollow` and `unowned — gap`: four teams each hold a slice and every one disclaims the product | `.planning/08-softwares/SOFTWARE-MAP.md:45`, `:86` |
| Roles inside a house are `owner`, `manager` and `staff`. There is **no "sommelier" or "server" role in a house**. "Sommelier" exists only as the Studio role `certified_contributor` (invite-only, outside any house) | `.planning/06-pages/ask.md:7` (audience: owner, manager, staff); `apps/web/src/App.tsx:243-247` (`requiredStudioRole={['developer','certified_contributor','review_admin']}`); ADR 0163 §13 |
| **There is no guest-facing surface.** Guests, reservations and waitlist are "reserved in the tree, not built" (Locked) | `.planning/decisions/0181-guests-are-reserved-in-the-tree-not-built.md` Status + Decision |
| **There is no floor or service surface either.** Servers sell through the external POS. Mudavym's only path to "tonight" is advice text (a "server script" or "specials script") on `/recommendations`, plus `/ask` | `apps/api-gateway/src/analytics/recommendations.service.ts:299`, `:602` |

**What this means for the lab.** Inside today's product, taste is an input to back-office
decisions: what to list, what to substitute, what to push, and what to describe. It is
not yet a guest-facing feature. Any decision that needs a guest, a dish identity or a
floor surface sits behind a locked "not yet" (ADR 0181, register A15, OD-05/OD-07).

---

## 2. What the public site promises (mudavym.com, public pages only)

Commands: `curl -sL https://mudavym.com`, plus `/robots.txt`, `/sitemap.xml`,
`/sitemap-pages.xml`, `/llms.txt`, `/manifest.json`, and the `<title>`/description of
`/login`, `/register`, `/privacy` and `/terms`. WebFetch of the home page returned only
"Mudavym", because the site is a client-rendered SPA with an empty `<div id="root">`. So
the served HTML plus the page sources were read instead.

| Where | What it says | Evidence |
|---|---|---|
| Home `<meta description>`, OG, JSON-LD `SoftwareApplication`, `/llms.txt` | **"Restaurant back-office software for beverage inventory, purchasing, and checking vendor invoices against what was delivered."** | served HTML; `apps/web/src/lib/seo/site.ts:22-23` |
| Why that sentence | The founder picked it on 2026-09-17 over "AI-powered wine inventory and procurement automation". "Every clause is built today … no strength claim" | `apps/web/src/lib/seo/site.ts:9-12` |
| `/manifest.json` (served live) | `"description": "AI-powered wine inventory & procurement automation"`. This is the **old** sentence the founder replaced, still served in the PWA manifest | `curl https://mudavym.com/manifest.json` |
| `/llms.txt` | "This site does not publish a price … customer counts, ratings or reviews." It promises no taste, pairing, sommelier or recommendation feature | `curl https://mudavym.com/llms.txt` |
| `/privacy` | Questions asked of Mudavym are sent to "an AI model provider outside Turkey". There is a training opt-out, and "No training has started." Nothing about taste or pairing | `apps/web/src/pages/Privacy.tsx:122,244` |
| `/terms`, `/login`, `/register` | No taste, pairing or wine-intelligence claim (grep of the sources for wine/taste/pair/sommelier/recommend found only colour-token names) | `git grep` on `Terms.tsx`, `Login.tsx`, `Register.tsx` |
| Vendor catalogues `/v/:slug` | Allowed by robots, but `sitemap-pages.xml` lists only `/login`, `/register` and `/privacy`. No catalogue is published | `curl https://mudavym.com/sitemap-pages.xml` |

**Verdict.** The public site promises **no** flavor, pairing, tastiness, sommelier or
recommendation intelligence. The only "AI" wording that is still served is the stale
manifest string. A lab result would therefore be a new promise, not the fulfilment of an
existing one. Under the site's own rule ("every clause is built today") it could be
published only after the feature exists.

---

## 3. Where taste or pairing appears in the product today (as built)

| Surface | What it does with taste / pairing | State | Evidence |
|---|---|---|---|
| `/cellar`, `/wines` (+ `/beer`, `/whiskey`, `/spirits`, `/cocktails`, `/non-alcoholic`, `/soft-drinks`) → `CellarNext` → `BottleLeaf` "What the library knows" | Shows `tastingNotes`, `pairingNotes`, a composed sentence from body/acidity/sweetness, 5-tick bars for body/acidity/tannin, and a handling sentence. Every block carries a provenance label: "reasoned … a typical profile, not a tasting of this bottle" | Live (`cellar` ∈ LIVE_PAGES) | `apps/web/src/App.tsx:406-417`; `apps/web/src/lib/mudavym/useMudavymDesign.ts:196-225`; `apps/web/src/pages/cellar/next/BottleLeaf.tsx:64-74,104`; `cellar-format.ts:88-107,117-119,202-209` |
| Same page: the legacy fabricated profile | The old mapper hard-coded `body:'medium'`, `sweetness:'dry'`, `acidity:'medium'`, `alcohol:0` on every row. The new hook "never writes" those | Defect removed from the live page | `useCellarNextData.ts:9-14`; `.planning/08-softwares/wine-library-sommelier.md:171-175` |
| `/ask` "Not from the house's books — **Pairing, service, the wine itself**" | Pairing questions are answered **only from the model's general knowledge**: "No house books have been supplied". They are marked as not from the books, carry no figure, and are graded `factual_quality: "requires_human_review"` | Live (`ask` ∈ LIVE_PAGES) | `apps/web/src/pages/ask/next/AskNext.tsx:497-504`; `apps/api-gateway/src/ask-ai/bound-ask.service.ts:471-517`; `.planning/06-pages/ask.md:55` |
| `/sommelier` | Redirects to `/ask` | Live redirect | `App.tsx:557` |
| `/recommendations` rule `pairing_promotion` | "Print that pairing on the menu insert and add it to the server script". The rule fires on a **POS co-purchase lift** insight (lift > 1.3, p < 0.1, ≥10 multi-item checks), not on flavor | Live | `recommendations.service.ts:596-608`; `insights/insight-generator.service.ts:1325-1348` |
| `/reports` category "Pairings" | Label for the `basket` insight category (co-purchase) | Live | `apps/web/src/pages/reports/next/rp-format.ts:83` |
| `GET /analytics/basket/:rid` | Support/confidence/lift/χ² for item pairs on one check. All lines, wine and food, by raw name: "wine-wine now, food-wine when POS items land" | Endpoint exists. No web caller found (`git grep "basket/"` in `apps/web/src`, `apps/mobile` → none) | `analytics.controller.ts:649-657`; `table-analytics.service.ts:420`; `insight-generator.service.ts:1111-1117` |
| `GET /wines/:wineId/similar` | Same type and region, price ±30%. Not taste-based | Endpoint exists. `getSimilarWines` is exported and **called by no page** | `apps/api-gateway/src/wines/wines.controller.ts:85`; `apps/web/src/services/api/wines.ts:108-116`; `.planning/07-reference/wine-intelligence-foundations.md:400` |
| One-tap `VINTAGE_SUB` | "Substituting a vintage from here is not built. Nothing was changed." | Declared, unbuilt | `apps/api-gateway/src/one-tap-actions/one-tap-workflow.ts:91-95` |
| Mobile `wine-agent` | "Placeholder — no agent product." The mobile cellar detail shows no taste fields (grep for tast/pair/aroma/body/acid/sweet → none) | Placeholder | `apps/mobile/app/wine-agent.tsx:11-13`; `apps/mobile/app/(tabs)/cellar/[id].tsx` |
| `sommelier_agent.py` (799 lines, subscribed to `sommelier.pairing_request`) | Nothing publishes to it | Unreached | `.planning/08-softwares/wine-library-sommelier.md:94-99`; re-checked at `a823ef32d`: `git grep -n "sommelier.pairing_request" origin/main` returns only `sommelier_agent.py:119,131` and that doc |

---

## 4. Decision points, ranked by value to the business

Key to the "data at that moment" column. Every origin is labelled:
**REAL** (observed in the world), **DERIVED** (computed from real or other data),
**LLM** (model-generated, *not* a measurement) or **SIM** (simulated or fixture). Numbers
come from `.planning/07-reference/wine-intelligence-foundations.md` (production SELECTs
dated 2026-09-18), cited as `WIF:line`.

| # | Who | Decision | Where it happens (route) | Prediction that would change it | Data at that moment, with origin | How success is observed in the world | Gate / blocker today |
|---|---|---|---|---|---|---|---|
| **1** | Owner / manager (buyer) | **Substitute a wine** that is out of stock, short-shipped, offered at a different vintage, or priced above its usual range: what goes in its slot? | `/recommendations` `stockout_imminent` (`recommendations.service.ts:311-323`); vendor reply "special_conditions … substitutions" on `/orders` (`common/orchestrator/inbound-responder.service.ts:158-160`); `/receiving` line matcher (`pos-hub/catalog-matcher.service.ts:313-333` treats a vintage/size mismatch as a substitution); one-tap `VINTAGE_SUB` (unbuilt) | **Similarity / substitutability** in sensory space, ranked inside a price band and weighted by the candidate's own sell-through. Also a **vintage-delta** estimate (same wine, another year) | Library structure and sensory: **LLM** (Haiku backfill, 3,146 rows; 85% of flagged rows `inferred`; WIF:102-103,121-123,129). Embeddings: **DERIVED** from that text, read by nothing (WIF:114). Vendor catalogue and offers: REAL when the vendor is real. Sell-through: houses are **SIM** (WIF:61; §6 below) | The substitute is accepted (VINTAGE_SUB or offer approved; `recommendation_action_history`). Its 30/90-day velocity is at or above the original's. It is reordered. No return or credit tied to it | **OD-164** (Open). The founder named this himself: *"…suggests similar wine Z that sells better / cheaper at equal quality"*, then *"we don't have the data"* (`OPEN-DECISIONS.md:87`; `FUTURES.md:292-309`). "Equal quality" is a quality judgement. Under ADR 0163 (Proposed), critic scores are attributive and never inferred (§1), so a predicted quality score could not be shown |
| **2** | Manager / owner | **What to push to move idle or under-selling stock**, and how: a weekend flight or staff pick from the top three idle wines; one "puzzle" wine by the glass with a one-line story; a staff tasting on two high-margin slow movers plus a pairing prompt; "pairing prompts to spread demand to adjacent wines" | `/recommendations` rules `dead_stock_capital` (`:325-343`), `puzzle_activation` (`:363-372`), `weekly_demand_slide` (`:296-306`), `revenue_concentration` (`:536-545`); the calendar `tasting` event (`apps/web/src/pages/recommendations/next/rec-daybook.ts:79-82`) | **Pairing score against the house's own dishes**, **similarity to its best sellers** ("adjacent wines" is undefined today, so the advice names no wine), and **flight coherence** (a progression across 3 wines) | Idle list, margin and menu-engineering quadrant: DERIVED from the house's own consumption and prices. Real only if the house is real (§6). Dish side: only raw POS strings, with no dish identity (A15 deferred). Wine profile: **LLM** | Lift in that wine's sell-through in the 2-4 weeks after "Act". Dead-stock capital falls. Act / dismiss-with-reason / done are logged (`recommendation_action_history`, migration `20260925120100`; `recommendation_impressions` since `20260817000000`) | Live rules already print advice that **presumes a taste judgement with nothing behind it**. That is the cheapest place for a prediction to land, but ADR 0020 forbids a filled slot with nothing real behind it |
| **3** | Owner / buyer (sommelier where one exists) | **Whether to add a wine to the list**: take a vendor offer, bring a catalogue bottle into the cellar, or pick from a new vendor | `/promotions` Offers (`.planning/06-pages/promotions.md` §1); `/cellar` BottleLeaf "Bring into the cellar" (`BottleLeaf.tsx:14-16`); `/vendors` "Find new vendors"; `/vendor-prices` | **List-fit / gap** (does it fill an empty cell of the house's style × price grid?), **cannibalisation** (closest existing bottle), and a **cold-start sell-through prior** from sales of similar wines | Offer text and price: REAL (vendor mail). Wine profile: **LLM**. House sales of similar wines: DERIVED from SIM today | 30/60/90-day sell-through of the new listing. It is reordered. It does not show up in `dead_stock_capital` within 90 days | No rule or surface asks this question today. It is a new decision surface |
| **4** | Manager / staff (server) / sommelier | **Which dish to pair with which wine** for a menu insert, the server script, or a question at the pass ("what goes with the lamb?") | `/recommendations` `pairing_promotion`; `/reports` "Pairings"; `/ask` "Pairing, service, the wine itself" | **Pairing score** for (dish name, wine). The value is mainly cold start: pairs with no co-purchase history yet. Also a **ranking of the list for one dish** | Co-purchase lift: **REAL when the POS data is real**. This is the one *behavioural* pairing observable the product already computes. Dish identity: none (A15: "DEFER — keep raw strings"; no food menu in schema). Wine profile: **LLM**. `/ask` answer: **LLM, explicitly "not from the books"** | Lift on that pair after promotion (attach rate); the `/ask` folio is reviewed by a human (`bound-ask.service.ts:512-516`); staff accept or reject | **A15 is deferred until** a food menu exists in the schema, `pos_checks` reaches about 10⁴ rows across more than one house and month, or a restaurant asks (`.planning/07-reference/DISH_IDENTITY_DESIGN.md` §7). The food half of the taste-fingerprint team is "unbuildable by explicit product-owner decision (A15)" (`taste-fingerprint-charter.md`, opening note) |
| **5** | Studio reviewers: sommelier (`certified_contributor`), `review_admin`, developer | **Approve, correct or reject an inferred descriptive cell** (body, sweetness band, acidity, tannin, aromas, serving, ageing) before it reaches a page | `/studio`, `/studio/queue` (ADR 0163 §13) | **Per-dimension profile plus a calibrated confidence**, used to decide which cells go to review first (active learning) and which may publish as "estimated" | Model estimates: **LLM**. Reviewer verdicts: **REAL human sensory judgement** (not a lab measurement). Approved rows: 3 (WIF:126) | Reviewer agreement rate; G6 calibration against the gold set; 1-in-10 double review (ADR 0163 §13). This is **the lab's best source of real labels** | ADR 0163 is **Proposed, not locked** (its Status line). `/studio/queue` admits only `developer` and `review_admin` today (`App.tsx:253-256`), so sommeliers cannot reach the queue ADR 0163 assigns them |
| **6** | Staff, manager | **How to describe a bottle** to a guest or in training (what it tastes like, how to serve it) | `/cellar` → BottleLeaf "What the library knows"; formerly the "Floor training" persona of the retired SommelierAI (`wine-library-sommelier.md:39`) | **Per-dimension profile** (descriptive traits only). ADR 0163 §1 allows these inferred, labelled "estimated" | Library structure: **LLM**. Only **13 of 173 stocked wines carry structure, 7 of them a copied template** (WIF:102) | Weak and indirect: how often the leaf is opened, how often reviewers correct a cell. No revenue observable | Low business value. Useful mainly as the display layer for #5 |
| **7** | Owner / manager | **What price to set** on a bottle or glass | `/menu` (Locked Prices, Menu Plan), `/inventory` margin advice (ADR 0193), `/recommendations` `margin_to_target` (`:418`) | **Mostly not a flavor decision.** ADR 0193 prices from the house's own cost and target margin (`price = cost / (1 - target)`). ADR 0163 §9's "estimated value price" defines "similar wines" by **identity hierarchy** (same producer → appellation+tier → grape+region), not by taste | House cost and target: REAL if the house is real. Restaurant list prices: 0 wines at k=5, 9 at k=3 (ADR 0163 §9) | Margin reaches target; sell-through holds after the change | Flavor prediction is not needed. It would be an alternative neighbour definition for §9, which the Proposed ADR has already designed without taste |
| **8** | Guest (future) | **What this guest will like** | None: `/guests` and `/reservations` are reserved names (ADR 0181) | Person-level tastiness / preference | Guest tables exist (`supabase/migrations/20260819000000_guest_identity_minimal_slice.sql`) with **zero application callers** (`.planning/04-specs/ECOSYSTEM-PLAN.md:43,73`). Corpus at the time: 47 checks, all simulator (`…guest_identity_minimal_slice.sql:12-15`) | Ratings, points, repeat visits (`FUTURES.md` §7, lines 146-199) | Locked "do not build" (ADR 0181). NF-B is held behind OD-05/OD-07 (`ROADMAP.md:50,64`). FUTURES §7.5 defers the "Rich taste graph / ML preference modeling" |

### Decisions where a taste prediction would *not* help (checked, excluded)

- **Invoice match, receiving and credits** (the YC wedge). The variables are quantity,
  price, vintage and format identity, not taste. `YC_WEDGE_PLAN.md:130` (ordered vs invoiced vs received), `:207` ("Track B — Invoice capture → three-way match (the wedge)").
- **Reorder quantity and par.** This is demand forecasting and already exists
  (`stockoutProbability`, `recommendations.service.ts:311-318`; S10). Taste matters only
  as a cold-start prior for a *new* listing, which is decision #3.
- **Menu-upload classification** (`beverage_kind`, ADR 0186). This classifies what a
  drink *is*, not how it tastes. `cellar-columns.ts:319` says so directly: "decides which
  register a row belongs to, not how it tastes".

### Why this order

1. **#1 Substitution.** It is the only taste decision the founder has named in their own
   words. It protects revenue directly: an empty list slot means lost sales tonight. It
   happens on surfaces that already exist (`stockout_imminent`, vendor substitution
   offers, receiving). Its real-world observable (acceptance, then the substitute's
   velocity) is already logged or computable.
2. **#2 Moving idle stock.** It turns locked capital into cash, and four **live** rules
   already prescribe a taste act ("adjacent wines", "flight", "pairing prompt") that
   nothing computes. The outcome log (`recommendation_action_history`, impressions)
   already exists to measure the lift.
3. **#3 List additions.** These are the highest-stakes buying choices, but the product
   has no surface that asks the question yet.
4. **#4 Dish pairing.** It has the most product appeal, but on the dish side it is gated
   by A15 and by data volume. The product already has the *behavioural* observable
   (co-purchase lift), which is what any pairing model would be validated against.
5. **#5 Studio review.** Its direct business value is low, but it is the **enabler**: the
   only path by which any taste value reaches a page honestly, and the only source of
   real human labels.
6. **#6 Bottle description, #7 pricing, #8 guests.** Respectively: thin value; not
   really a taste decision; locked out.

---

## 5. Constraints any lab output must respect (product rules, not lab choices)

| Rule | What it means for predictions | Evidence |
|---|---|---|
| **ADR 0020** — no fabricated answers: an empty surface says so, and a mislabelled number is a fabrication | A prediction cannot fill a slot unless it is labelled and passes a gate. OD-164 explicitly cites this rule against shipping substitution before the data exists | `.planning/decisions/README.md:39`; `OPEN-DECISIONS.md:87` |
| **ADR 0163 §1 (Proposed)** — descriptive versus attributive | Body, sweetness, acidity, tannin, aromas, serving and ageing **may** be inferred and shown as "estimated". Critic scores, awards, **tasting notes**, prices, ABV and blend % may **never** be inferred. A per-cell agreement score is never shown as a confidence until it is calibrated against gold (G6). A "tastiness" or "quality" score therefore has no lawful display slot as written | ADR 0163 §1 (lines 871-937 of the file at `origin/main`) |
| **ADR 0145** — answers come from a reading; model knowledge is kept separate and never mixed into a figure | A pairing answer in `/ask` built from a lab model would need to become a *reading* (house books). Otherwise it stays "model knowledge" | `bound-ask.service.ts:476-479`; ADR 0163 §1 "ADR 0145 mapping" |
| **ADR 0181** (Locked) — guests reserved, not built | No guest-level taste product | ADR 0181 Decision |
| **Register A15** — dish identity deferred (product-owner decision 2026-08-20) | Dish-side pairing must use raw dish *names* or wait for the §7 triggers | `.planning/07-reference/BEVERAGE_CATALOGUE_PLAN.md:496`; `DISH_IDENTITY_DESIGN.md` §7 |
| **Capture N2 — log impressions before the first recommendation** | Satisfied for rule cards (`recommendation_impressions`). Any new taste recommendation surface needs the same, or the first learned model trains on its own output | `BEVERAGE_CATALOGUE_PLAN.md:549`; migration `20260817000000_recommendation_impressions.sql` |

---

## 6. Data actually available at decision time — the real / derived / synthetic picture

This lane did not audit datasets (other lanes do). The labels below are the minimum
needed to read the table in §4. All counts come from documents and are not re-measured.

| Signal | Origin label | Basis |
|---|---|---|
| `master_wine_library.wine_structure` / `sensory_profile` (3,346 rows) | **LLM-generated**: 3,146 from "the hand-run Haiku backfill of the menu corpus"; 200 from the 2026-02-01 seed `library/wineops_basic_v1.jsonl` (seed origin **UNVERIFIED** in this lane), 44 of which are one copied template | WIF:102-103 |
| `data_enrichment.knowledge` | `known` 432 (the model *recalled* the bottling, still LLM), `inferred` 2,773, `sourced` 3, `approved` 3. One flag per row, not per field | WIF:119-127 |
| `palate_description` | 133 of 136 `template_based`. "It is not a tasting note." | WIF:104 |
| Tasting notes | **Absent**: no `tasting_notes` column in production | WIF:105 |
| Critic scores, awards, market price | **0 rows** | WIF:110-111 |
| `embedding vector(384)` | **DERIVED** (MiniLM over library text, so it inherits the LLM origin). Nothing reads it | WIF:114 |
| Stocked wines with a profile | 13 of 173, 7 of them template. "No real house stocks a wine today" | WIF:61, :102, :129-140 |
| POS checks (the success observable for #1–#4) | **SIM** as last measured: 47 checks, all simulator (`source='generic_webhook'`) at 2026-08-20; Sim houses created 2026-09-03..05; an owner-quarter simulation (house "Tuzlu Rüzgar", Q3 2026 backfilled as dated history) ran on the production DB from 2026-10-01. Real-house POS volume today: **UNVERIFIED** (no production query allowed) | `…guest_identity_minimal_slice.sql:12-15`; WIF:137-140; memory `owner-quarter-sim-2026-10-01.md` |
| Real tenant | One real tenant (Meyhouse Palo Alto, 50 inventory rows) as of 2026-08-26, versus "no real house stocks a wine" on 2026-09-18. The two sources **conflict**: **UNVERIFIED**, needs a fresh measurement | memory `production-tenant-shape.md`; WIF:61 |
| Reviewer verdicts (Studio) | **REAL human judgement**, tiny (3 approved) | WIF:126 |
| `/ask` folios | REAL utterances where users are real. They record *which taste questions staff actually ask*, a demand signal for the lab's priorities | `bound-ask.service.ts:471-517`; `Privacy.tsx:244` |

**Net.** At every taste decision point the flavor input available today is LLM-generated
and the outcome data is simulated. The lab has **no real sensory measurement and no real
outcome series** to train or validate on inside the product yet. The real-world
observables exist as *instruments* (impressions, action history, basket lift, reorders,
Studio verdicts), not yet as *data*.

---

## 7. Gaps and shortcuts in this pass (CLAUDE.md §0.5)

- No production query was run (forbidden by the task). Every production count is quoted
  from WIF (2026-09-18), the guest migration comment (2026-08-20) or memory files, and
  may be stale.
- `/promotions`, `/vendors` and `/vendor-prices` were read only at their page-note
  Purpose sections. I did not trace whether an offer carries a `master_wine_id` that a
  similarity model could join on.
- The `.planning/07-reference/UX_PATHS_CATALOG.md` guest and pairing paths (§W, §AB) and
  `INVOICE_DOC_UX_RESEARCH.md` were not read. ROADMAP.md was grepped only (no pairing
  hits).
- The rendered public pages were not visually checked. The home and privacy text comes
  from the served HTML and the source, because WebFetch could not execute the SPA.

---

## 8. Open questions for the founder (forks, not assumed)

1. **Which decision is the lab's first customer?** This analysis ranks substitution
   (OD-164) first. OD-164's own "what would settle it" is a research pass naming the
   data and the confidence needed. Should the lab *be* that pass?
2. **Is there a lawful display slot for a "tastiness" or "quality" prediction?** ADR 0163
   (Proposed) forbids inferring critic-score-like attributive facts. OD-164's "equal
   quality" needs exactly that. Is it lock-time material for ADR 0163, or internal
   ranking only and never shown?
3. **Does the lab wait for A15's triggers before any dish-side pairing,** or work at the
   dish-*name* level that `BEVERAGE_CATALOGUE_PLAN.md` §9 already allows ("Use the dish
   *name* as the unit first")?
4. **Should `/recommendations`' existing taste-presuming advice** ("adjacent wines",
   "flight", "pairing prompt") stay as generic prose until a model exists, or be removed
   under ADR 0020?
5. **Should the stale PWA manifest string** "AI-powered wine inventory & procurement
   automation" (served live) be aligned with the founder's 2026-09-17 sentence? This is
   outside the lab's scope and is noted only because it is the one public "AI wine"
   promise still served.
