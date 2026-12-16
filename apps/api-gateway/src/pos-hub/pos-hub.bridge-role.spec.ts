/**
 * The simulator's bridge still feeds the till after the mapping writes became
 * an owner's or a manager's (r114 onboarding-r114-8, on top of r113-7).
 *
 * WHY THIS EXISTS
 * ---------------
 * r113-7 put `RolesGuard` + `@Roles("owner", "manager")` on the seven routes
 * that write `pos_item_mappings`. The scenario bridge (scripts/simulate) posts
 * mappings with a bearer, and nobody had checked which role that bearer holds,
 * so the worry was that a bridge run could now 403 and starve the till feed.
 *
 * What the code says, pinned here so a change to either side fails:
 *   1. The till feed itself is the provider webhook: `@Public()`, signed by
 *      HMAC, carrying no roles. The bridge never sends a bearer on it. A role
 *      on the mapping writes cannot reach a sale.
 *   2. The bridge signs in as `SIM_OWNER_EMAIL` (cli.py), and before it posts a
 *      single mapping it upserts the floor's tables through
 *      `POST /analytics/tables/:id`, which already admitted exactly owner and
 *      manager. The mapping write admits exactly the same two roles, so any
 *      login that could seed the tables can still seed the mappings: the
 *      guard adds no refusal the run did not already meet one step earlier.
 *   3. The bridge posts one mapping route only, `POST /pos-hub/mappings/:id`.
 *
 * [REVERT-FAILS]: fails if the mapping write's roles drift from the tables
 * upsert's, if the webhook gains a role or loses `@Public()`, if the bridge
 * starts posting mappings before tables, or posts another mapping route.
 */
import "reflect-metadata";
import { readFileSync } from "fs";
import { join } from "path";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import { ROLES_KEY } from "../auth/decorators/roles.decorator";
import { IS_PUBLIC_KEY } from "../auth/decorators/public.decorator";
import { RolesGuard } from "../auth/guards/roles.guard";
import { PosHubController } from "./pos-hub.controller";
import { AnalyticsController } from "../analytics/analytics.controller";

const REPO = join(__dirname, "..", "..", "..", "..");
const read = (rel: string) => readFileSync(join(REPO, rel), "utf8");

const method = (cls: { prototype: object }, name: string) =>
  (cls.prototype as Record<string, unknown>)[name] as object;
const rolesOf = (cls: { prototype: object }, name: string) =>
  Reflect.getMetadata(ROLES_KEY, method(cls, name)) as string[] | undefined;
const guardsOf = (cls: { prototype: object }, name: string) =>
  (Reflect.getMetadata(GUARDS_METADATA, method(cls, name)) ?? []) as unknown[];

describe("the sim bridge and the mapping writes' roles (r114-8)", () => {
  it("the till feed is the public, signed webhook and carries no role", () => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, method(PosHubController, "webhook"))).toBe(true);
    expect(rolesOf(PosHubController, "webhook")).toBeUndefined();
    expect(guardsOf(PosHubController, "webhook")).not.toContain(RolesGuard);

    const bridge = read("scripts/simulate/bridge.py");
    expect(bridge).toMatch(
      /ANALYTICS_PATH = API_PREFIX \+ "\/pos-hub\/webhook\/generic_webhook\/\{restaurant_id\}"/,
    );
  });

  it("the bridge's mapping write admits exactly the roles its tables upsert already needed", () => {
    const mapping = rolesOf(PosHubController, "upsertMapping");
    const tables = rolesOf(AnalyticsController, "upsertTable");
    expect(guardsOf(PosHubController, "upsertMapping")).toContain(RolesGuard);
    expect(guardsOf(AnalyticsController, "upsertTable")).toContain(RolesGuard);
    expect([...(mapping ?? [])].sort()).toEqual(["manager", "owner"]);
    expect([...(mapping ?? [])].sort()).toEqual([...(tables ?? [])].sort());
  });

  it("the bridge signs in as the house owner and posts tables before any mapping", () => {
    const cli = read("scripts/simulate/cli.py");
    expect(cli).toMatch(/os\.environ\.get\("SIM_OWNER_EMAIL", ""\)/);
    // The scenario apply is the only path that sends a bearer.
    const scenario = cli.slice(cli.indexOf("def _apply_scenario("));
    const tablesAt = scenario.indexOf("seeded = upsert_tables(");
    const mappingsAt = scenario.indexOf("result = bridge.seed_mappings(");
    expect(tablesAt).toBeGreaterThan(-1);
    expect(mappingsAt).toBeGreaterThan(tablesAt);

    // `run --seed-mappings` builds its BridgeConfig with no bearer at all, so
    // its mapping posts were already 401 before any role existed: unchanged.
    const run = cli.slice(cli.indexOf("def cmd_run("), cli.indexOf("def cmd_wines("));
    expect(run).toContain("bridge.seed_mappings(");
    expect(run).not.toMatch(/bearer\s*=/);

    const apply = read("scripts/simulate/scenario_apply.py");
    expect(apply).toMatch(/TABLES_PATH = API_PREFIX \+ "\/analytics\/tables\/\{restaurant_id\}"/);
  });

  it("the only mapping route the bridge posts is POST /pos-hub/mappings/:id", () => {
    const sources = ["bridge.py", "cli.py", "scenario_apply.py", "mappings.py"]
      .map((f) => read(join("scripts/simulate", f)))
      .join("\n");
    const posHubPaths = [...sources.matchAll(/"(\/pos-hub\/[^"]+)"/g)].map((m) => m[1]);
    expect(new Set(posHubPaths)).toEqual(
      new Set(["/pos-hub/webhook/generic_webhook/{restaurant_id}", "/pos-hub/mappings/{restaurant_id}"]),
    );
  });
});
