const values = new Map<string, string>();
let full = false;
jest.mock("@/design/motion", () => ({ GRACE_MS: 8000 }));
jest.mock("@/api/client", () => ({
  api: jest.fn(),
  ApiError: class ApiError extends Error {
    constructor(
      public status: number,
      message: string,
      public body?: unknown,
    ) {
      super(message);
    }
  },
}));
jest.mock("@/api/queries", () => ({
  feedKey: ["feed"],
  papersKey: ["papers"],
  pulseKey: ["pulse"],
}));
jest.mock("@/lib/queryClient", () => ({
  queryClient: { invalidateQueries: jest.fn() },
}));
jest.mock("@/lib/mmkv", () => ({
  outboxStorage: {
    getString: (k: string) => values.get(k),
    set: (k: string, v: string) => {
      if (full) throw new Error("no space");
      values.set(k, v);
    },
    delete: (k: string) => void values.delete(k),
    getAllKeys: () => [...values.keys()],
  },
}));
jest.mock("@/state/session", () => {
  // jest.mock factories are hoisted above imports, so the module is required here.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { create } = require("zustand");
  return { useSession: create(() => ({ status: "signedOut", user: null })) };
});
import { api, ApiError } from "@/api/client";
import { useOutbox } from "@/state/outbox";
import { useSession } from "@/state/session";
import { draftKey, emptyDraft, loadDraft, saveDraft, savePage } from "../receivingDraft";
import { receivingFigures } from "../receivingRequest";
import { sendReceipt } from "../sendReceipt";

const send = api as jest.Mock;
const outbox = () => useOutbox.getState();
const paths = () => send.mock.calls.map((c) => c[0]);
const failure = (status: number, body?: unknown) =>
  new (ApiError as any)(status, `HTTP ${status}`, body);
const tick = (ms = 1) => jest.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  jest.useFakeTimers();
  values.clear();
  full = false;
  send.mockReset().mockResolvedValue({});
  useOutbox.setState({ entries: [] });
  useSession.setState({
    status: "signedIn",
    user: { id: "ece", email: "e@example.com", restaurantId: "r1" },
  } as any);
});
afterEach(async () => {
  useOutbox.setState({ entries: [] });
  await tick(400_000);
  jest.useRealTimers();
});

const deliver = (id: string) =>
  outbox().enqueue({ path: `/procurement/orders/${id}/deliver`, label: "Delivered" });
const receipt = (id: string, n = 1) =>
  outbox().enqueue({
    path: `/procurement/orders/${id}/verify-receipt`,
    label: "Count",
    body: { n },
  });

it("an order the server keeps failing on does not hold back the others", async () => {
  send.mockImplementation(async (path: string) => {
    if (path.includes("/bad/")) throw failure(500, {});
  });
  deliver("bad");
  receipt("bad");
  deliver("good");
  await tick(10);
  expect(paths()).toContain("/procurement/orders/good/deliver");
  expect(paths()).not.toContain("/procurement/orders/bad/verify-receipt");
  expect(outbox().entries).toHaveLength(2);
  expect(outbox().entries[0]).toMatchObject({ status: "pending", lastError: "HTTP 500" });
});

it("a session that lapsed or moved is not a refusal: the same entry goes later", async () => {
  send.mockRejectedValueOnce(failure(401)).mockRejectedValueOnce(failure(409));
  const id = deliver("one");
  await tick(10);
  expect(outbox().entries[0].status).toBe("pending");
  await tick(10_000);
  expect(outbox().entries).toHaveLength(0);
  expect(new Set(send.mock.calls.map((c) => c[1].idempotencyKey))).toEqual(new Set([id]));
});

it("a refusal by the server is final, with its words", async () => {
  send.mockRejectedValueOnce(failure(409, { message: "x" }));
  deliver("one");
  await tick(10);
  expect(outbox().entries[0].status).toBe("failed");
});

it("a second tap on the same action is one entry", () => {
  expect(deliver("one")).toBe(deliver("one"));
  expect(receipt("one", 1)).not.toBe(receipt("one", 2));
  expect(outbox().entries).toHaveLength(3);
});

it("an action with a grace period does not delay the one before it", async () => {
  deliver("one");
  outbox().enqueue({ path: "/letters/1/send", label: "Send", graceMs: 8000 });
  await tick(10);
  expect(paths()).toEqual(["/procurement/orders/one/deliver"]);
  await tick(8000);
  expect(paths()).toHaveLength(2);
});

it("a phone with no room refuses the action instead of appearing to save it", () => {
  full = true;
  expect(() => deliver("one")).toThrow("no space");
  expect(outbox().entries).toHaveLength(0);
});

it("a phone that fills up later still sends, and keeps sending", async () => {
  deliver("one");
  deliver("two");
  full = true;
  await tick(50);
  expect(paths()).toHaveLength(2);
  expect(outbox().entries).toHaveLength(0);
});

it("an undo the phone cannot save is refused, not half done", () => {
  const id = outbox().enqueue({ path: "/letters/1/send", label: "Send", graceMs: 8000 });
  full = true;
  expect(outbox().undo(id)).toBe(false);
  expect(outbox().entries).toHaveLength(1);
  full = false;
  expect(outbox().undo(id)).toBe(true);
});

describe("sendReceipt", () => {
  const order = {
    id: "o1",
    status: "DELIVERED",
    quantity: 12,
    unitType: "bottle",
    received: { readable: true, quantityInStockUom: 0, stockUom: "bottle", words: "0 bottles" },
  } as any;
  const key = draftKey("ece", "r1", "o1");
  const counted = (pages: string[], over = {}) => {
    const d = {
      ...emptyDraft(),
      accepted: 12,
      pages: pages.map((p) => ({ key: savePage(p), hints: [], size: p.length })),
      ...over,
    };
    saveDraft(key, d);
    return d;
  };
  const hold = (d: ReturnType<typeof counted>) =>
    sendReceipt(order, d, receivingFigures(order, d), (next) => saveDraft(key, next));

  it("sends the count without waiting for the photos, then cleans the phone", async () => {
    let finish = () => {};
    send.mockImplementation((path: string) =>
      path === "/procurement/documents"
        ? new Promise<void>((ok) => (finish = ok))
        : Promise.resolve({}),
    );
    hold(counted(["PAGE1", "PAGE2"]));
    expect(outbox().entries.map((e) => JSON.stringify(e)).join()).not.toContain("PAGE1");
    await tick(10);
    expect(paths()).toEqual([
      "/procurement/orders/o1/verify-receipt",
      "/procurement/documents",
    ]);
    expect(send.mock.calls[1][1].body).toMatchObject({ orderId: "o1", pages: ["PAGE1", "PAGE2"] });
    expect(values.has(key)).toBe(false);
    finish();
    await tick(10);
    expect([...values.keys()]).toEqual(["outbox:v1"]);
  });

  it("sends one photo in the single-photo shape", async () => {
    hold(counted(["PAGE1"]));
    await tick(10);
    const body = send.mock.calls.find((c) => c[0] === "/procurement/documents")![1].body;
    expect(body).toMatchObject({ contentBase64: "PAGE1", mimeType: "image/jpeg" });
    expect(body).not.toHaveProperty("pages");
  });

  it("keeps the count after a refusal, and the corrected one replaces it", async () => {
    send.mockRejectedValueOnce(failure(422, { message: "no" }));
    hold(counted([]));
    await tick(10);
    expect(outbox().entries[0].status).toBe("failed");
    const kept = loadDraft(key);
    expect(kept.accepted).toBe(12);
    hold({ ...kept, accepted: 11 } as any);
    expect(outbox().entries).toHaveLength(1);
    await tick(10);
    expect(outbox().entries).toHaveLength(0);
    expect(send.mock.calls[1][1].body.acceptedQuantityInCountedUom).toBe(11);
  });

  it("photos survive the app being closed before they were sent", async () => {
    send.mockRejectedValue(new Error("offline"));
    hold(counted(["PAGE1"]));
    await tick(10);
    useOutbox.setState({ entries: [] });
    send.mockReset().mockResolvedValue({});
    outbox().hydrate();
    await tick(10);
    expect(paths()).toHaveLength(2);
    expect(send.mock.calls.some((c) => c[1].body.contentBase64 === "PAGE1")).toBe(true);
  });
});
