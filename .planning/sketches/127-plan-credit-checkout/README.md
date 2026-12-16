---
sketch: 127
name: plan-credit-checkout
question: "What does a house see when it chooses a plan, buys credit and pays — and how is a free starting credit given so that it can be switched off later without touching code?"
winner: null
tags: [billing, plans, tiers, credit, checkout, stripe, starting-credit, od-23, adr-0110, adr-0121, sketch-only]
---

# Sketch 127 · Plan, credit and checkout

**Why this exists.** Founder request, 2026-12-11: *"create a payment screen for mudavym
checkout and tiers"*, then in answer to three questions the same day: sketch first; third
parties (Stripe) are the session's call; *"for every user give 10$ of credit free. Then
… direct them to the paid tiers, or credit buying. Make sure to create the architecture
in the way that this free credit thing is temporary and in future will be disabled"*;
billing unit *"per org, yet dividable per house. Or tbh i'm not sure you find the right
choice"*.

Open `index.html` — one self-contained file (inline CSS/JS, no network), paper ground,
tokens copied from `apps/web/src/styles/mudavym.css`. People-facing style (simple, one
primary act per frame). Example data only.

| Frame | Shows |
|---|---|
| 1 | Plan and credit, starting credit on: balance band, three plans, buy credit |
| 2 | Checkout: houses on the plan, card on file or Stripe Payment Element, itemised monthly total |
| 3 | Buy credit without a plan |
| 4 | Credit used up: paused state, two ways forward |
| 5 | The same page after the starting credit is switched off |

## What was measured in the repo before drawing (2026-12-11, main checkout)

- **No tiers exist.** The only values on record are `restaurants.subscription_tier
  DEFAULT 'pilot'` (`supabase/migrations/20260805000000_baseline_from_production.sql:3582`)
  and *"$20–50/mo tiered … Owner's call"* (`.planning/YC_WEDGE_PLAN.md:65`). Pricing is the
  open half of **OD-23**. Every name, price and inclusion in the sketch is marked
  *proposal*.
- **Stripe stops at a card on file.** ADR 0110: SetupIntent only, no SDK; the client
  refuses money resources except the one door ADR 0121's addendum opened for credit
  purchases. Subscriptions need a superseding ADR.
- **A credit ledger already exists, per house:** `house_message_credits`, entry kinds
  `purchase | debit | refund | adjustment`
  (`supabase/migrations/20260905225000_a_message_is_metered_before_it_is_billed.sql:216-237`).
- **The Stripe customer is per house today:** `billing_customers UNIQUE (restaurant_id,
  provider, livemode)` (`apps/api-gateway/src/billing/billing-customer.service.ts:20`).

## Recommendations the sketch draws (none decided)

1. **Starting credit is a policy row, not code.** `credit_grant_policies` holds amount,
   currency, scope and a `starts_at`/`ends_at` window; a grant is a ledger entry of a new
   kind `grant` naming the policy, unique per (policy, organisation). Switching it off is
   setting `ends_at` — no deploy, no flag, no branch to delete; credit already given
   remains. Frames 1 and 5 are one component reading the ledger.
2. **Organisation is the customer, house is the unit.** One Stripe customer, card and
   invoice per organisation; one subscription with an item per house, so the invoice is
   divided by house and houses may sit on different plans. Credit stays per house in the
   ledger; the page shows the sum.
3. **Stripe Billing + embedded Payment Element + Stripe Tax.** Rejected for now: hosted
   Checkout (leaves the page; cannot offer the card on file inline).

## Forks left with the founder

1. $10 per **user** (as said) or per **organisation** (as drawn; per-user is farmable by
   adding staff)?
2. Tier names, prices, contents — drawn Essential $20 · Standard $35 · Complete $50 per
   house monthly.
3. What credit pays for — drawn: messages **and** AI work; ADR 0121 covers messages only
   and no AI price list exists.
4. Behaviour at $0 with no plan — drawn: read-only, sends queue.
5. Included monthly credit per plan — drawn without a number (ADR 0121: from a quarter of
   measured use).
6. Charging at all — supersedes ADR 0110's "no charge" line.

## Not done (stated per CLAUDE.md §0.5)

- No ADR written and no new OPEN-DECISIONS row: the forks above sit under OD-23 until the
  founder answers them. No `Workflow` research fan-out was run on the billing-unit
  recommendation; it is one session's reading and should get an adversarial pass before
  it becomes an ADR.
- Checked in the Browser pane at desktop and 375px (plan click, house stepper, amount
  click, card toggle; no console errors). Dark ground not drawn.
- Not committed.
