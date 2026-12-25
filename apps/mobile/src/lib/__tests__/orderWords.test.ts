import {
  arrivalWords,
  isOpenOrder,
  orderQuantityWords,
  threadLines,
} from "../orderWords";

const order = (over: Record<string, unknown>) =>
  ({ id: "o1", status: "PENDING", ...over }) as any;

it("a part-received order is still open", () => {
  expect(isOpenOrder("PARTIALLY_RECEIVED")).toBe(true);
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
it.each([
  ["SENT", null],
  ["AUTO_SENT", null],
  ["HOUSE_SENT", null],
  ["RELAY_REFUSED", "Refused, not sent"],
  ["HOUSE_FAILED", "Failed, not sent"],
  ["HOUSE_CANCELLED", "Cancelled, not sent"],
  ["HOUSE_QUEUED", "Waiting to be sent"],
  ["HOUSE_DRAFT", "Draft, not sent"],
  ["DRAFT", "Draft, not sent"],
  ["APPROVED", "Approved, not sent yet"],
  ["SOMETHING_NEW", "Not known if sent"],
  [null, "Not known if sent"],
])("a letter with status %s says %s", (status, words) => {
  expect(threadLines([{ id: "a", direction: "OUTBOUND", status }])[0].notSent).toBe(words);
});

describe("the day an order is expected", () => {
  const confirmed = (state: string, sentence: string) =>
    order({
      status: "CONFIRMED",
      expectedDeliveryDate: "2026-11-20",
      expectedArrival: { state, date: "2026-11-20", sentence },
    });

  it("says a confirmed order in the gateway's own sentence, with the day in words", () => {
    const said = arrivalWords(
      confirmed(
        "expected",
        "The vendor confirmed it and it is expected on 2026-11-20. Nobody has said it has left the vendor.",
      ),
    )!;
    expect(said.long).toMatch(/expected on \S.*20.*\. Nobody has said it has left the vendor\.$/);
    expect(said.long).not.toContain("2026-11-20");
    expect(said.short).toMatch(/^Expected .*20/);
    expect(`${said.short} ${said.long}`).not.toMatch(/on its way/i);
    expect(said.passed).toBe(false);
  });

  it("marks a day that passed with nothing recorded", () => {
    const said = arrivalWords(
      confirmed("date_passed", "It was expected on 2026-11-20 and nobody has recorded it arriving."),
    )!;
    expect(said.short).toMatch(/^Was expected .*20/);
    expect(said.passed).toBe(true);
  });

  it("states the day on other open orders, and nothing once it is here or closed", () => {
    const on = (status: string, expectedDeliveryDate: string | null = "2026-11-20") =>
      arrivalWords(order({ status, expectedDeliveryDate }));
    expect(on("PENDING")?.short).toMatch(/^Expected .*20/);
    expect([on("PENDING", null), on("DELIVERED"), on("COMPLETED"), on("CANCELLED")]).toEqual([
      null, null, null, null,
    ]);
  });
});
