import { DocumentIntakeService } from "./document-intake.service";

/**
 * editLine's reads that do not depend on each other are issued together
 * (perf-p13-5): the document read with the line-before read, and the status
 * re-read with the all-lines read. The ORDER OF ERRORS must not move: a
 * document error / NOT_EDITABLE first, then BAD_FIELD, then a missing line.
 * The fake client logs when each query starts and ends, so a serial await
 * chain shows up as a start that waits for an earlier end.
 */
type Key =
  | "doc.read"
  | "line.before"
  | "line.update"
  | "doc.status"
  | "lines.all"
  | "doc.tie"
  | "line.restore";

function harness(opts: {
  doc?: Record<string, unknown> | null;
  before?: Record<string, unknown> | null;
  statusNow?: string;
  statusErr?: string;
  restoreErr?: string;
}) {
  const log: string[] = [];
  const writes: Array<{ key: Key; value: unknown }> = [];
  const doc =
    opts.doc === undefined
      ? { id: "d1", status: "needs_review", total: 100, extracted: null }
      : opts.doc;
  const before =
    opts.before === undefined
      ? { id: "l1", qty: 2, qty_bottles: 2, pack_size: 1, unit_price: 50, line_total: 100 }
      : opts.before;
  const statusNow = opts.statusNow ?? "needs_review";
  let updates = 0;

  const run = (key: Key, data: unknown, error: string | null = null) => {
    log.push(`start:${key}`);
    return new Promise<{ data: unknown; error: { message: string } | null }>(
      (resolve) =>
        setTimeout(() => {
          log.push(`end:${key}`);
          resolve(
            error ? { data: null, error: { message: error } } : { data, error: null },
          );
        }, 5),
    );
  };

  const client = {
    from(table: string) {
      let op: "select" | "update" = "select";
      let cols = "";
      let value: unknown;
      let wantsRow = false;
      const b: any = {
        select(c: string) {
          cols = c;
          wantsRow = true;
          return b;
        },
        update(v: unknown) {
          op = "update";
          value = v;
          return b;
        },
        eq: () => b,
        maybeSingle() {
          return execute();
        },
        then(res: any, rej: any) {
          return execute().then(res, rej);
        },
      };
      const execute = () => {
        if (table === "procurement_documents") {
          if (op === "update") {
            writes.push({ key: "doc.tie", value });
            return run("doc.tie", null);
          }
          return cols.startsWith("id, status")
            ? run("doc.read", doc)
            : run("doc.status", { status: statusNow }, opts.statusErr ?? null);
        }
        if (op === "update") {
          updates += 1;
          if (updates === 1) {
            return run("line.update", { ...(before as object), ...(value as object) });
          }
          writes.push({ key: "line.restore", value });
          return run("line.restore", null, opts.restoreErr ?? null);
        }
        return cols.startsWith("qty, unit_price")
          ? run("lines.all", [{ qty: 2, unit_price: 50, line_total: 100, allowance: null }])
          : run("line.before", before);
      };
      void wantsRow;
      return b;
    },
  };

  const service = new DocumentIntakeService(
    { getClient: () => client } as any,
    {} as any,
    {} as any,
    {} as any,
  );
  return { service, log, writes };
}

const edit = (h: ReturnType<typeof harness>, patch: object = { qty: 3 }) =>
  h.service.editLine("d1", "l1", "r1", patch as any);

describe("editLine overlaps its independent reads", () => {
  it("starts the line-before read before the document read lands", async () => {
    const h = harness({});
    await edit(h);
    expect(h.log.indexOf("start:line.before")).toBeLessThan(
      h.log.indexOf("end:doc.read"),
    );
  });

  it("starts the all-lines read before the status re-read lands", async () => {
    const h = harness({});
    await edit(h);
    expect(h.log.indexOf("start:lines.all")).toBeLessThan(
      h.log.indexOf("end:doc.status"),
    );
  });

  it("still writes the line, then reads, then the tie-out, in that order", async () => {
    const h = harness({});
    const out = await edit(h);
    expect(out.tieOut.tiesOut).toBe(true);
    expect(h.log.indexOf("end:line.update")).toBeLessThan(
      h.log.indexOf("start:doc.status"),
    );
    expect(h.log.indexOf("end:doc.status")).toBeLessThan(
      h.log.indexOf("start:doc.tie"),
    );
    expect(h.log.indexOf("end:lines.all")).toBeLessThan(
      h.log.indexOf("start:doc.tie"),
    );
  });
});

describe("editLine keeps its error precedence", () => {
  it("a verified document wins over a bad field and a missing line", async () => {
    const h = harness({
      doc: { id: "d1", status: "verified" },
      before: null,
    });
    await expect(edit(h, { qty: -1 })).rejects.toThrow("NOT_EDITABLE:verified");
  });

  it("a missing document is NOT_FOUND before a bad field", async () => {
    const h = harness({ doc: null, before: null });
    await expect(edit(h, { qty: -1 })).rejects.toThrow("NOT_FOUND");
  });

  it("a bad field wins over a missing line", async () => {
    const h = harness({ before: null });
    await expect(edit(h, { qty: -1 })).rejects.toThrow("BAD_FIELD:qty");
  });

  it("an empty patch wins over a missing line", async () => {
    const h = harness({ before: null });
    await expect(edit(h, {})).rejects.toThrow("EMPTY_PATCH");
  });

  it("a missing line is NOT_FOUND once the document and patch are fine", async () => {
    const h = harness({ before: null });
    await expect(edit(h)).rejects.toThrow("NOT_FOUND");
    expect(h.writes).toEqual([]);
  });

  it("a document verified mid-edit restores the line and discards the tie-out", async () => {
    const h = harness({ statusNow: "verified" });
    await expect(edit(h)).rejects.toThrow("NOT_EDITABLE:verified");
    expect(h.writes.map((w) => w.key)).toEqual(["line.restore"]);
    expect(h.writes[0].value).toEqual({ qty: 2, qty_bottles: 2 });
  });

  // Merge train B6: the status re-read went into a Promise.all and its error
  // was dropped, so a failed re-read read as "still awaiting review" and the
  // tie-out was written onto a paper that may have been sealed meanwhile.
  it("a failed status re-read takes the edit back and writes no tie-out", async () => {
    const h = harness({ statusErr: "connection reset" });
    await expect(edit(h)).rejects.toThrow(
      "The paper could not be re-checked after the edit, so the edit was taken back. Try again.",
    );
    expect(h.writes.map((w) => w.key)).toEqual(["line.restore"]);
    expect(h.writes[0].value).toEqual({ qty: 2, qty_bottles: 2 });
  });

  it("says so when the take-back itself fails", async () => {
    const h = harness({ statusErr: "connection reset", restoreErr: "timeout" });
    await expect(edit(h)).rejects.toThrow(
      "The paper could not be re-checked after the edit, and the line could not be put back. Reopen the paper before editing again.",
    );
    expect(h.writes.map((w) => w.key)).toEqual(["line.restore"]);
  });
});

describe("editLine and a quantity nobody read", () => {
  const extracted = {
    lines: [{ lineNo: 1, qty: 0, unreadQty: true }],
    fieldChecks: [{ lineNo: 1, field: "qty", why: "SYN" }],
  };
  const unread = {
    doc: { id: "d1", status: "needs_review", total: 100, extracted },
    before: { id: "l1", line_no: 1, qty: 0, qty_bottles: 0, pack_size: 1, uom: "bottle", unit_price: 50, line_total: 100 },
  };

  it("a typed 0 takes the unread mark off, so it is kept as a count of none", async () => {
    const h = harness(unread);
    await edit(h, { qty: 0 });
    expect(h.writes.find((w) => w.key === "doc.tie")?.value).toMatchObject({
      extracted: { lines: [{ lineNo: 1, qty: 0 }], fieldChecks: [] },
    });
    expect(JSON.stringify(h.writes)).not.toContain("unreadQty");
  });

  it("an edit of another field, or of a line that was read, leaves the reading alone", async () => {
    const h = harness(unread);
    await edit(h, { unitPrice: 40 });
    const read = harness({});
    await edit(read, { qty: 0 });
    for (const x of [h, read]) {
      // As sent: JSON leaves an undefined column out of the request.
      const sent = JSON.parse(JSON.stringify(x.writes.find((w) => w.key === "doc.tie")?.value));
      expect(sent).toHaveProperty("ties_out");
      expect(sent).not.toHaveProperty("extracted");
    }
  });

  it("a paper verified meanwhile keeps its reading as it was", async () => {
    const h = harness({ ...unread, statusNow: "verified" });
    await expect(edit(h, { qty: 0 })).rejects.toThrow("NOT_EDITABLE:verified");
    expect(h.writes.map((w) => w.key)).toEqual(["line.restore"]);
  });
});
