jest.mock("../client", () => ({ api: jest.fn().mockResolvedValue({}) }));
import { api } from "../client";
import {
  askAboutChoice,
  askView,
  newRequestId,
  recordCount,
  submitAsk,
  type AskCell,
  type AskFolio,
} from "../ask";

const folio = (over: Partial<AskFolio>): AskFolio => ({
  id: "f1",
  utterance: "How much Barolo?",
  status: "complete",
  reading_id: "stock",
  reading_version: 2,
  reading_args: { subjectText: "Barolo", from: "2026-01-01" },
  answer: null,
  ...over,
});
const cell = (
  id: string,
  value: AskCell["value"],
  unit: string | null = null,
  provenance: AskCell["provenance"] = "stated",
): AskCell => ({ id, key: id, label: id, value, unit, provenance });

it("shows the records that hold the answer, an unrecorded figure as a dash and zero as 0", () => {
  const view = askView(
    folio({
      answer: {
        kind: "reading",
        focus: [{ cellId: "on hand" }],
        finding: {
          asOf: "2026-01-02T00:00:00Z",
          rows: [
            { key: "a", cells: [cell("on hand", 0, "bottles"), cell("cost", null)] },
            { key: "b", cells: [cell("unrelated", 5)] },
          ],
        },
      },
    }),
  );
  expect(view.records).toEqual([
    [
      { id: "on hand", label: "on hand", value: "0 bottles", mark: null, assumed: false },
      { id: "cost", label: "cost", value: "—", mark: "Not recorded", assumed: false },
    ],
  ]);
  expect(view.title).toBe("From your books");
  expect(view.asOf).toBe("2026-01-02T00:00:00Z");
});

const lowStock = (matching: number, sent: number, focus: string[]) =>
  askView(
    folio({
      reading_id: "inventory.low_stock",
      answer: {
        kind: "reading",
        focus: focus.map((cellId) => ({ cellId })),
        finding: {
          asOf: "2026-01-02T00:00:00Z",
          rows: [
            {
              key: "coverage",
              cells: [
                cell("below", matching, "items", "derived"),
                cell("unknown", 12, "items", "derived"),
                cell("orders:shown", sent, "records", "derived"),
              ],
            },
            ...Array.from({ length: sent }, (_, i) => ({
              key: `wine-${i}`,
              cells: [
                cell(`name-${i}`, `Wine ${i}`),
                cell(`threshold-${i}`, 6, "bottles", "defaulted"),
              ],
            })),
          ],
        },
      },
    }),
  );

it("marks a figure the house never set, and one worked out from records", () => {
  const view = lowStock(1, 1, ["name-0"]);
  expect(view.records[0]).toMatchObject([
    { mark: null, assumed: false },
    { value: "6 bottles", mark: expect.stringMatching(/^Assumed/), assumed: true },
  ]);
  expect(view.summary[0]?.mark).toMatch(/Worked out/);
});

it("never passes part of a list off as all of it", () => {
  const view = lowStock(30, 30, ["name-0"]);
  expect(view.records).toHaveLength(1);
  expect(view.all).toHaveLength(30);
  expect(recordCount(view.records.length, view.total)).toBe("Showing 1 of 30 records.");
  expect(recordCount(view.all.length, view.total)).toBeNull();
  // The items whose stock or threshold is unknown are always counted aloud.
  expect(view.summary.map((f) => f.value)).toEqual(["30 items", "12 items"]);
  expect(view.line).toBeNull();
});

it("counts the records the gateway itself left out", () => {
  const view = lowStock(240, 100, ["below"]);
  expect(view.records).toHaveLength(0);
  expect(recordCount(view.all.length, view.total)).toBe("Showing 100 of 240 records.");
});

it("does not read a count of lots as a count of places", () => {
  const view = askView(
    folio({
      reading_id: "inventory.locations",
      answer: {
        kind: "reading",
        focus: [{ cellId: "cellar" }],
        finding: {
          asOf: "2026-01-02T00:00:00Z",
          rows: [
            { key: "coverage", cells: [cell("lots", 9, "lots", "derived")] },
            { key: "cellar", cells: [cell("cellar", 4)] },
          ],
        },
      },
    }),
  );
  expect(recordCount(view.records.length, view.total)).toBeNull();
});

it("says a full list of matches may not be every match", () => {
  const choices = Array.from({ length: 30 }, (_, i) => ({ id: `${i}`, label: `${i}` }));
  const clarify = (n: number) =>
    askView(
      folio({
        answer: {
          kind: "clarify",
          reason: "ambiguous_subject",
          finding: { asOf: "", rows: [], choices: choices.slice(0, n) },
        },
      }),
    ).line;
  expect(clarify(30)).toMatch(/first 30/);
  expect(clarify(2)).toBe("More than one matches.");
});

it("never passes off model knowledge as the house's books", () => {
  const view = askView(
    folio({ answer: { kind: "model_knowledge", text: "Barolo is Nebbiolo." } }),
  );
  expect(view).toMatchObject({
    title: "Not from your books",
    line: "Barolo is Nebbiolo.",
    records: [],
  });
});

it("says a read failed instead of showing nothing", () => {
  const view = askView(
    folio({ answer: { kind: "could_not_answer", reason: "query_failed" } }),
  );
  expect(view.line).toMatch(/did not answer/);
  expect(askView(folio({ answer: { kind: "something_new" } })).line).toBeTruthy();
});

it("keeps waiting apart from failed", () => {
  expect(askView(folio({ status: "pending" })).title).toBe("Still working");
  expect(askView(folio({ status: "failed" })).title).toBe("No answer");
});

it("re-asks about the picked record by id, not by the ambiguous words", () => {
  expect(askAboutChoice(folio({}), "item-7")).toMatchObject({
    utterance: "How much Barolo?",
    readingId: "stock",
    readingVersion: 2,
    args: { subjectId: "item-7", from: "2026-01-01" },
    previousFolioId: "f1",
  });
  expect(askAboutChoice(folio({}), "item-7")?.args).not.toHaveProperty("subjectText");
  expect(askAboutChoice(folio({ reading_id: null }), "x")).toBeNull();
});

it("sends the caller's request id, so a second send is not a second ask", async () => {
  const requestId = newRequestId();
  expect(requestId).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  await submitAsk({ requestId, utterance: "q" });
  expect((api as jest.Mock).mock.calls[0]).toEqual([
    "/ask/folios",
    expect.objectContaining({ body: { requestId, utterance: "q", origin: "page" } }),
  ]);
});
