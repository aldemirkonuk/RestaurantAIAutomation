# Mudavym

**Mudavym is an AI-native restaurant backend platform with intelligent, deep analytics.** From counting your stock to communicating with your vendors, from getting your tables to getting your waiter reports, it runs the back of house as one system, with AI agents doing the reading, counting, drafting and watching, and a person approving anything that spends money or speaks for the house.

- **Stock.** A live count of every bottle and every good, where it sits, how fast it goes and when to reorder. Counts by hand work with no signal, and every sale on the till draws stock down by itself, drinks and dishes alike.
- **Buying.** Orders drafted, sent and tracked; standing orders staged on schedule; deliveries checked at the door; every invoice read from a photo or an email and matched to what was ordered and what arrived, with gaps turned into credit claims.
- **Vendors.** Every supplier email and text in one place, sorted and summarised, replies drafted, deals pulled out, terms and tone tracked, prices compared across suppliers and against public price indexes, and new distributors found on a map.
- **Floor.** Tables learned from the till and drawn on a floor plan, table freshness and visit gaps watched during service, food-up alerts, waiter scores, response times and shift reports for managers.
- **Team.** Schedules built and published, shifts acknowledged, time off and cover swaps, certifications, and clock-ins shown beside the plan.
- **Menu and kitchen.** The menu read from a photo, versioned recipes for drinks and dishes costed in base units, allergens on every item, and a QR menu for guests.
- **Wine and the bar.** A cited wine library, beer, spirits and cocktails, and a sommelier you can ask what to pour or reorder.
- **Analytics.** A morning dashboard, reports you arrange yourself, plain-language findings and one-tap recommendations, every figure traced back to the house's own data, and Ask Mudavym for questions in plain words.
- **Connected.** It bridges the POS a restaurant already has, keeps the house calendar with the weather on it, pushes alerts to phones, and exposes an MCP server so other AI tools can work with the house's data under its permissions.
- **Food prediction (last).** From a dish's recipe, predict how it will taste and which drink belongs beside it, before anyone has cooked it; demand forecasting follows.

This statement is canonical and lives in [ADR 0431](.planning/decisions/0431-what-is-mudavym.md), together with a one-line explanation of every small software in the platform. Public copy uses the same statement without the food prediction line. The longer catalogue is [`.planning/08-softwares/SOFTWARE-MAP.md`](.planning/08-softwares/SOFTWARE-MAP.md).

## Where to start

- [`CLAUDE.md`](CLAUDE.md): how work is done in this repo.
- [`.planning/PROJECT.md`](.planning/PROJECT.md): identity and the current milestone.
- [`.planning/decisions/README.md`](.planning/decisions/README.md): what is decided and what is open.
- Code: `apps/web` (Vite SPA), `apps/api-gateway` (NestJS), `apps/mobile` (Expo), `services/agent-orchestrator` (Python agents), `packages/` (shared, including `floor-core`), `supabase/` (schema and migrations).
