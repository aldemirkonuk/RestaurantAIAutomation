import { ApiError } from "@/api/client";
import type { ListedPaper } from "@/api/types";
import {
  isUnreadPaper,
  paperLines,
  paperStanding,
  paperTitle,
  readAgainRefusal,
} from "@/lib/papers";

jest.mock("@/api/client", () => ({
  ApiError: class extends Error {
    constructor(
      public status: number,
      message: string,
    ) {
      super(message);
    }
  },
}));

const paper = (over: Partial<ListedPaper>): ListedPaper => ({
  id: "p1",
  doc_type: "invoice",
  doc_number: "4471",
  status: "needs_review",
  extraction_confidence: 0.9,
  line_count: 3,
  ...over,
});
const unread = paper({ doc_type: "unknown", doc_number: null, extraction_confidence: "0", line_count: 0 });

describe("an unread paper", () => {
  it("is told apart by the gateway's own rule", () => {
    expect(isUnreadPaper(unread)).toBe(true);
    expect(isUnreadPaper({ ...unread, status: "received" })).toBe(true);
    expect(isUnreadPaper({ ...unread, status: "verified" })).toBe(false);
    expect(isUnreadPaper({ ...unread, extraction_confidence: null })).toBe(false);
    expect(isUnreadPaper(paper({}))).toBe(false);
  });

  it("never says it has no lines", () => {
    expect(paperStanding(unread)).toBe("Kept, not read yet");
    expect(paperTitle(unread)).toBe("Paper");
  });
});

describe("a read paper", () => {
  it("counts its lines and the quantities nobody read", () => {
    expect(paperTitle(paper({}))).toBe("Invoice 4471");
    expect(paperStanding(paper({}))).toBe("3 lines");
    const extracted = { lines: [{ lineNo: 1 }, { lineNo: 2, unreadQty: true }] };
    expect(paperStanding(paper({ extracted }))).toBe("3 lines  ·  1 quantity not read");
    expect(paperStanding(paper({ line_count: null }))).toBe("");
  });

  it("prints not read for a quantity nobody read, and never 0", () => {
    const lines = paperLines({
      document: paper({
        extracted: { lines: [{ lineNo: 1, unreadQty: true }, { lineNo: 2, unreadQty: true }, { lineNo: 3 }] },
      }),
      lines: [
        { line_no: 1, description: "Yakut", qty: 0, uom: "case" },
        // Somebody typed this one in after the read.
        { line_no: 2, description: "Narince", qty: "6", uom: "bottle" },
        { line_no: 3, description: "Deposit", qty: "0", uom: "each" },
        { line_no: 4, description: null, qty: null, uom: "case" },
        { line_no: 5, description: "Lemons", qty: 1, uom: "each" },
      ],
    });
    expect(lines.map((l) => [l.name, l.quantity])).toEqual([
      ["Yakut", "not read"],
      ["Narince", "6 bottles"],
      ["Deposit", "0 pieces"],
      ["Line 4, no name read", "not read"],
      ["Lemons", "1 piece"],
    ]);
  });
});

describe("a refused read", () => {
  it("shows the gateway's sentence, and looks again only when the list is old", () => {
    expect(readAgainRefusal(new ApiError(503, "Reading is off just now."))).toEqual({
      words: "Reading is off just now.",
      reload: false,
    });
    expect(readAgainRefusal(new ApiError(409, "Already read.")).reload).toBe(true);
    expect(readAgainRefusal(new Error("offline")).words).toMatch(/still kept/);
  });
});
