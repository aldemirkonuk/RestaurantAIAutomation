jest.mock("../client", () => ({ api: jest.fn().mockResolvedValue({}) }));
import { api } from "../client";
import {
  askAboutChoice,
  askView,
  newRequestId,
  submitAsk,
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
const cell = (id: string, value: number | null, unit: string | null = null) => ({
  id,
  label: id,
  value,
  unit,
});

it("shows the records that hold the answer, an unrecorded figure as a dash and zero as 0", () => {
  const view = askView(
    folio({
      answer: {
        kind: "reading",
        focus: [{ cellId: "on hand" }],
        finding: {
          asOf: "2026-01-02T00:00:00Z",
          rows: [
            { cells: [cell("on hand", 0, "bottles"), cell("cost", null)] },
            { cells: [cell("unrelated", 5)] },
          ],
        },
      },
    }),
  );
  expect(view.records).toEqual([
    [
      { id: "on hand", label: "on hand", value: "0 bottles" },
      { id: "cost", label: "cost", value: "—" },
    ],
  ]);
  expect(view.title).toBe("From your books");
  expect(view.asOf).toBe("2026-01-02T00:00:00Z");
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
