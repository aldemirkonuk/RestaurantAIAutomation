import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { PosMappingPanel } from "./PosMappingPanel";

const getMatchProposals = vi.hoisted(() => vi.fn());
const getUnresolvedLines = vi.hoisted(() => vi.fn());
const getItemMappings = vi.hoisted(() => vi.fn());
const approveProposals = vi.hoisted(() => vi.fn());
const rejectProposal = vi.hoisted(() => vi.fn());
const runCatalogMatch = vi.hoisted(() => vi.fn());
const setSaleUnits = vi.hoisted(() => vi.fn());
const updateInventoryItem = vi.hoisted(() => vi.fn());
const getTargetMargin = vi.hoisted(() => vi.fn());
const upsertMapping = vi.hoisted(() => vi.fn());
const listDishes = vi.hoisted(() => vi.fn());

vi.mock("../../services/api/posHub", () => ({
  getMatchProposals,
  getUnresolvedLines,
  getItemMappings,
  approveProposals,
  rejectProposal,
  runCatalogMatch,
  setSaleUnits,
  upsertMapping,
}));
vi.mock("../../services/api/inventory", () => ({ updateInventoryItem }));
vi.mock("../../services/api/pricing", () => ({ getTargetMargin }));
vi.mock("../../services/api/recipes", () => ({ dishesApi: { list: listDishes } }));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

const inventory = [
  {
    id: "inv-1",
    wineName: "Alvear Solera 1927",
    bottle_size_ml: 750,
    statedPourMl: 60,
  },
];

const proposal = (o: Record<string, unknown> = {}) => ({
  id: "prop-1",
  source: "simpos",
  external_item_id: "ext-1",
  item_name: "Alvear Solera 1927",
  candidate_inventory_id: "inv-1",
  candidate_master_wine_id: "mw-1",
  confidence: 0.88,
  match_method: "trigram",
  status: "pending",
  created_at: "2026-09-03T05:00:00.000Z",
  ...o,
});

const queue = (o: Record<string, unknown> = {}) => ({
  restaurant_id: "r1",
  summary: {
    open_lines: 39,
    distinct_items: 12,
    unmapped: 38,
    no_sale_volume: 1,
    qty_total: 44,
    revenue_total: 512,
    truncated: false,
  },
  items: [],
  ...o,
});

beforeEach(() => {
  vi.clearAllMocks();
  getMatchProposals.mockResolvedValue([proposal()]);
  getUnresolvedLines.mockResolvedValue(queue());
  getItemMappings.mockResolvedValue([]);
  setSaleUnits.mockResolvedValue({ results: [] });
  getTargetMargin.mockRejectedValue(new Error("403"));
  listDishes.mockResolvedValue([]);
  upsertMapping.mockResolvedValue({});
  approveProposals.mockResolvedValue({
    requested: 1,
    approved: 1,
    failed: 0,
    results: [{ proposal_id: "prop-1", ok: true }],
  });
});

/**
 * POS lens defects 1-2. The behaviours worth locking are exactly the two the
 * lens measured going wrong: the queue must be visible at all, and an approval
 * must carry the sale size or the button still cannot deplete.
 */
describe("PosMappingPanel", () => {
  it("renders the unresolved queue in stock terms, not row counts", async () => {
    render(<PosMappingPanel isOpen onClose={() => {}} inventory={inventory} />);
    expect(await screen.findByText(/39/)).toBeInTheDocument();
    expect(screen.getByText(/no stock/i)).toBeInTheDocument();
    expect(screen.getByText(/44/)).toBeInTheDocument();
  });

  it("says a button can be a wine, a drink or a dish, not only a wine", async () => {
    render(<PosMappingPanel isOpen onClose={() => {}} inventory={inventory} />);
    expect(await screen.findByText(/Confirm what each POS button sells \(a wine, a drink or a dish\)/)).toBeInTheDocument();
    expect(screen.queryByText(/which wine each POS button is/)).toBeNull();
  });

  it("sends the sale unit AND volume with the approval", async () => {
    const user = userEvent.setup();
    render(<PosMappingPanel isOpen onClose={() => {}} inventory={inventory} />);

    await screen.findByText("ext-1");
    await user.click(screen.getByLabelText("Confirm Alvear Solera 1927"));
    // The glass size comes from the inventory row's own pour size (60ml), not
    // a 150ml assumption.
    await user.click(screen.getByRole("button", { name: /Glass 60ml/ }));
    await user.click(screen.getByRole("button", { name: /Confirm 1/ }));

    await waitFor(() => expect(approveProposals).toHaveBeenCalled());
    expect(approveProposals).toHaveBeenCalledWith(
      [{ proposal_id: "prop-1", sale_unit: "glass", sale_volume_ml: 60 }],
      undefined,
    );
  });

  it("approves with an explicit null unit rather than defaulting to bottle", async () => {
    const user = userEvent.setup();
    render(<PosMappingPanel isOpen onClose={() => {}} inventory={inventory} />);

    await screen.findByText("ext-1");
    await user.click(screen.getByLabelText("Confirm Alvear Solera 1927"));
    await user.click(screen.getByRole("button", { name: /Confirm 1/ }));

    await waitFor(() => expect(approveProposals).toHaveBeenCalled());
    expect(approveProposals.mock.calls[0][0]).toEqual([
      { proposal_id: "prop-1", sale_unit: null, sale_volume_ml: null },
    ]);
  });

  it("warns before confirming a button whose sale size is unanswered", async () => {
    const user = userEvent.setup();
    render(<PosMappingPanel isOpen onClose={() => {}} inventory={inventory} />);

    await screen.findByText("ext-1");
    await user.click(screen.getByLabelText("Confirm Alvear Solera 1927"));

    expect(
      screen.getByText(
        /will be confirmed as the right wine, but their sales will keep queueing/i,
      ),
    ).toBeInTheDocument();
  });

  it("says the queue could not be read rather than showing it as empty (ADR 0067)", async () => {
    getUnresolvedLines.mockRejectedValue(new Error("connection reset"));
    render(<PosMappingPanel isOpen onClose={() => {}} inventory={inventory} />);

    expect(await screen.findByText(/could not be read/i)).toBeInTheDocument();
    expect(
      screen.getByText(/not a claim that the\s+queue is empty/i),
    ).toBeInTheDocument();
  });
});

describe("PosMappingPanel: only stated sizes", () => {
  // As the gateway sends it: the camelCase sizes are never empty.
  const open = (over: object = {}, restaurantId = "r1") =>
    render(
      <PosMappingPanel isOpen onClose={() => {}} restaurantId={restaurantId} inventory={[
        { id: "inv-1", wineName: "Solera", bottle_size_ml: null, uom: "bottle", kind: "wine", ...{ bottleSizeMl: 750, pourSizeMl: 150 }, ...over },
      ]} />,
    );
  const press = async (name: string) => userEvent.click(await screen.findByRole("button", { name }));
  const type = (label: RegExp, text: string) => userEvent.type(screen.getByLabelText(label), text);
  const confirmed = async () => {
    await userEvent.click(screen.getByLabelText("Confirm Alvear Solera 1927"));
    await press("Confirm 1");
    const { sale_unit, sale_volume_ml } = approveProposals.mock.calls.at(-1)![0][0];
    return [sale_unit, sale_volume_ml];
  };

  it.each([null, 750])("saves a bottle of %s ml as one unit with no volume", async (ml) => {
    open({ bottle_size_ml: ml });
    await press(ml ? "Bottle 750ml" : "One bottle");
    expect(await confirmed()).toEqual(["bottle", null]);
    expect(toast.success).toHaveBeenCalled();
  });

  it("asks for both missing sizes, prefills neither, keeps the bottle's on the good", async () => {
    open();
    await press("Glass: size not set");
    expect(screen.getByRole("dialog").textContent).not.toMatch(/750|150/);
    screen.getAllByRole("textbox").forEach((box) => expect(box).toHaveValue(""));
    await type(/One bottle holds/, "700");
    await type(/One glass is/, "1800");
    await press("Use this size");
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(updateInventoryItem).not.toHaveBeenCalled();
    await type(/One glass is/, "{Backspace}");
    updateInventoryItem.mockRejectedValueOnce(new Error("down"));
    await press("Use this size");
    expect(screen.queryByRole("button", { name: "Glass 180ml" })).toBeNull();
    await press("Use this size");
    expect(updateInventoryItem).toHaveBeenLastCalledWith("inv-1", { bottleSizeMl: 700 }, "r1");
    await screen.findByRole("button", { name: "Bottle 700ml" });
    expect(await confirmed()).toEqual(["glass", 180]);
  });

  it.each([
    ["a wine", {}, "r1", "Glass 125ml"],
    ["a spirit", { libraryKind: "spirit" }, "r1", "Glass: size not set"],
    ["another house", {}, "r2", "Glass: size not set"],
  ])("offers the house's confirmed pour only to its own wine: %s", async (_, over, house, name) => {
    getTargetMargin.mockResolvedValue({ restaurantId: "r1", pour: { confirmed: true, ml: 125 } });
    open({ bottle_size_ml: 700, ...over }, house);
    expect(await screen.findByRole("button", { name })).toBeInTheDocument();
  });

  it("offers no glass of a piece, and nothing in kg", async () => {
    const { unmount } = open({ uom: "each" });
    await press("One piece");
    expect(screen.queryByRole("button", { name: /glass/i })).toBeNull();
    unmount();
    open({ uom: "kg" });
    await screen.findByText(/Counted in kg/);
    expect(screen.queryByRole("button", { name: /piece|bottle|glass/i })).toBeNull();
  });

  it("answers a queued button with the volume too, so an old one cannot outrank it", async () => {
    const of = { external_item_id: "e9", item_name: "Solera" };
    getMatchProposals.mockResolvedValue([]);
    getUnresolvedLines.mockResolvedValue(queue({ items: [{ ...of, reason: "no_sale_volume" }] }));
    getItemMappings.mockResolvedValue([{ ...of, id: "m1", inventory_id: "inv-1", sale_volume_ml: 750 }]);
    open({ bottle_size_ml: 700 });
    await press("Bottle 700ml");
    await press("Glass: size not set");
    expect(setSaleUnits).toHaveBeenCalledTimes(1);
    await type(/One glass is/, "120");
    await press("Use this size");
    expect(setSaleUnits.mock.calls.map((c) => c[0][0])).toEqual([
      { mapping_id: "m1", sale_unit: "bottle", sale_volume_ml: null },
      { mapping_id: "m1", sale_unit: "glass", sale_volume_ml: 120 },
    ]);
    });
});

describe("a food button names the dish it sells (ADR 0412)", () => {
  const tart = { source: "simpos", external_item_id: "btn-tart", item_name: "Lemon tart", reason: "unmapped",
    mapped_inventory_id: null, occurrences: 3, qty_total: 4, revenue_total: 36, first_seen: null, last_seen: null, line_ids: [] };
  const dishes = [
    { id: "d-tart", name: "Lemon tart", section: "Desserts", price: 9 },
    { id: "d-soup", name: "Soup of the day", section: "Starters", price: 7 },
  ];
  const open = () => render(<PosMappingPanel isOpen onClose={vi.fn()} restaurantId="r1" inventory={inventory} />);

  it("names the picked dish with is_wine false and no shelf item", async () => {
    getUnresolvedLines.mockResolvedValue(queue({ items: [tart] }));
    listDishes.mockResolvedValue(dishes);
    open();
    const pick = await screen.findByRole("combobox", { name: "Dish sold by Lemon tart" });
    const go = screen.getByRole("button", { name: "Name the dish" });
    expect((go as HTMLButtonElement).disabled).toBe(true);
    await userEvent.selectOptions(pick, "d-tart");
    await userEvent.click(go);
    await waitFor(() => expect(upsertMapping).toHaveBeenCalledTimes(1));
    expect(upsertMapping).toHaveBeenCalledWith(
      { source: "simpos", external_item_id: "btn-tart", item_name: "Lemon tart", is_wine: false, inventory_id: null, dish_id: "d-tart" },
      "r1",
    );
    expect(listDishes).toHaveBeenCalledWith("r1");
  });

  it("a staff session is offered no dish to name: the server refuses the write", async () => {
    getUnresolvedLines.mockResolvedValue(queue({ items: [tart] }));
    listDishes.mockResolvedValue(dishes);
    render(<PosMappingPanel isOpen onClose={vi.fn()} restaurantId="r1" inventory={inventory} canNameDish={false} />);
    expect(await screen.findByText("Lemon tart")).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Dish sold by Lemon tart" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Name the dish" })).toBeNull();
  });

  it("a dishes read that fails says so and offers no dish", async () => {
    getUnresolvedLines.mockResolvedValue(queue({ items: [tart] }));
    listDishes.mockRejectedValue(new Error("connection reset"));
    open();
    expect((await screen.findByTestId("pos-dishes-unread")).textContent).toContain("connection reset");
    expect(screen.queryByRole("combobox", { name: "Dish sold by Lemon tart" })).toBeNull();
  });

  it("a button that already names a dish says its sales still queue, and offers no second dish", async () => {
    getUnresolvedLines.mockResolvedValue(queue({ items: [tart] }));
    listDishes.mockResolvedValue(dishes);
    getItemMappings.mockResolvedValue([
      { id: "m1", source: "simpos", external_item_id: "btn-tart", item_name: "Lemon tart", is_wine: false,
        inventory_id: null, dish_id: "d-tart", master_wine_id: null, sale_unit: null, sale_volume_ml: null, updated_at: null },
    ]);
    open();
    expect(await screen.findByText(/Sells Lemon tart, but its sales still queue/)).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: "Dish sold by Lemon tart" })).toBeNull();
  });
});
