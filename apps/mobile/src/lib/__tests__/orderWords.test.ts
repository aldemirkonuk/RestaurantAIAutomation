import {
  canCountIn,
  isOpenOrder,
  orderQuantityWords,
  threadLines,
} from "../orderWords";

const order = (over: Record<string, unknown>) =>
  ({ id: "o1", status: "PENDING", ...over }) as any;

it("a part-received order is still open and can be counted in", () => {
  expect(isOpenOrder("PARTIALLY_RECEIVED")).toBe(true);
  expect(canCountIn("PARTIALLY_RECEIVED")).toBe(true);
  expect(isOpenOrder("COMPLETED")).toBe(false);
});
it("states the order's own unit, never a guessed bottle", () => {
  expect(
    orderQuantityWords(order({ quantity: 5, unitType: "case", bottlesTotal: 60 })),
  ).toBe("5 cases (60 bottles)");
  expect(orderQuantityWords(order({ quantity: 1, unitType: "bottle" }))).toBe("1 bottle");
  expect(orderQuantityWords(order({ quantity: 1, unitType: "keg" }))).toBe("1 keg");
  expect(orderQuantityWords(order({}))).toBeNull();
});
it("reads the vendor thread as the gateway sends it, newest first", () => {
  const lines = threadLines([
    {
      id: "a",
      direction: "OUTBOUND",
      status: "SENT",
      draftContent: "Can you do 12?",
      createdAt: "2026-12-01T09:00:00Z",
      sentAt: "2026-12-01T10:00:00Z",
      sentByName: "Ece",
    },
    {
      id: "b",
      direction: "INBOUND",
      status: "RECEIVED",
      draftContent: "Yes.",
      createdAt: "2026-12-02T09:00:00Z",
      providerName: "Vendor Ltd",
    },
    { id: "c", direction: "OUTBOUND", status: "PENDING_APPROVAL", draftContent: "Thanks" },
  ]);
  expect(lines.map((l) => [l.id, l.who, l.text, l.notSent])).toEqual([
    ["c", "This house", "Thanks", "Draft, not sent"],
    ["b", "Vendor Ltd", "Yes.", null],
    ["a", "Ece", "Can you do 12?", null],
  ]);
  expect(lines[2].at).toBe("2026-12-01T10:00:00Z");
});
