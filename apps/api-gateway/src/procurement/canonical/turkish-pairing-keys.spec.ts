import { compositeKey, LineMappingService, mappingKeyFor, memoryKeyFor } from "./line-mapping.service";

type Act = { action: "linked" | "unlinked"; inventory_id: string | null; key_value: string; linked_at: string };

/** A store that holds what `record` writes and answers what `proposalsFor` asks. */
function memory(stored: Act[] = []) {
  const rows: Record<string, unknown>[] = stored.map((a) => ({ key_kind: "description", linked_by: null, key_display: null, ...a }));
  let clock = 0;
  const from = () => {
    let asked: string[] = [];
    const chain: any = {
      select: () => chain,
      eq: () => chain,
      in: (_c: string, v: string[]) => ((asked = v), chain),
      order: async () => ({
        data: rows
          .filter((r) => asked.includes(r.key_value as string))
          .sort((a, b) => String(b.linked_at).localeCompare(String(a.linked_at))),
        error: null,
      }),
      insert: async (row: Record<string, unknown>) => {
        rows.push({ ...row, linked_at: `2026-12-01T10:00:0${clock++}.000Z` });
        return { error: null };
      },
    };
    return chain;
  };
  const service = new LineMappingService({ getClient: () => ({ from }) } as never);
  const link = (description: string, inventoryId: string | null) =>
    service.record({ restaurantId: "h", providerId: "v", line: { description }, inventoryId, source: "chosen", documentId: "d", lineNo: 1, linkedBy: null });
  const shelf = async (description: string) => {
    const got = await service.proposalsFor({ restaurantId: "h", providerId: "v", lines: [{ description }], nameFor: () => null });
    if (!got.ok) throw new Error(got.error);
    return got.value.get(compositeKey(memoryKeyFor({ description })!))?.inventoryId ?? null;
  };
  return { rows, link, shelf, service };
}

describe("a pairing remembered by a Turkish name", () => {
  it("does not hand one wine's shelf to another whose plain letters are the same", async () => {
    // Both were stored as "zg".
    const [a, b] = ["Öküzgözü", "Üzgü"];
    expect(mappingKeyFor({ description: a })?.value).toBe(mappingKeyFor({ description: b })?.value);
    const m = memory();
    await m.link(a, "shelf-okuzgozu");
    expect(await m.shelf(a)).toBe("shelf-okuzgozu");
    expect(await m.shelf(b)).toBeNull();
  });

  it("answers two such lines of one paper apart", async () => {
    const m = memory();
    await m.link("Öküzgözü", "shelf-1");
    await m.link("Üzgü", "shelf-2");
    expect([await m.shelf("Öküzgözü"), await m.shelf("Üzgü")]).toEqual(["shelf-1", "shelf-2"]);
  });

  it("remembers a name that had no plain letters left", async () => {
    expect(mappingKeyFor({ description: "Çiğ" })).toBeNull();
    const m = memory();
    await m.link("Çiğ", "shelf-1");
    expect(await m.shelf("ÇİĞ")).toBe("shelf-1");
  });

  it("meets the same wine printed without its accents", async () => {
    const m = memory();
    await m.link("Kavaklıdere Öküzgözü 75cl", "shelf-1");
    expect(await m.shelf("KAVAKLIDERE OKUZGOZU 75 CL")).toBe("shelf-1");
  });
});

describe("the newest act wins across the old key and the new one", () => {
  const old = { action: "linked" as const, inventory_id: "shelf-old", key_value: "kavakl dere zg||", linked_at: "2026-09-04T10:00:00.000Z" };
  const wine = "Kavaklıdere Öküzgözü";

  it("the old pairing is proposed until somebody answers again", async () => {
    const m = memory([old]);
    expect(await m.shelf(wine)).toBe("shelf-old");
    await m.link(wine, "shelf-new");
    expect(await m.shelf(wine)).toBe("shelf-new");
  });

  it("an un-link today forgets a pairing stored under the old key", async () => {
    const m = memory([old]);
    await m.link(wine, null);
    expect(await m.shelf(wine)).toBeNull();
  });

  it("writes new acts under the new key only", async () => {
    const m = memory();
    await m.link(wine, "shelf-1");
    expect(m.rows.map((r) => r.key_value)).toEqual(["g2:kavaklidere okuzgozu||"]);
  });
});
