import { freshnessWords } from "@/components/ui/freshness";

const NOW = 1_000_000_000_000;
const ago = (mins: number) => NOW - mins * 60_000;

describe("freshnessWords", () => {
  it("is silent about young data and about no data", () => {
    expect(freshnessWords(ago(1), NOW)).toBeNull();
    expect(freshnessWords(null, NOW, true)).toBeNull();
  });

  it("says a failed refresh even when the data is young", () => {
    expect(freshnessWords(ago(1), NOW, true)).toBe("Could not refresh just now");
    expect(freshnessWords(ago(18), NOW, true)).toBe("Could not refresh. This is from 18 min ago");
  });

  it("counts days once hours stop meaning anything", () => {
    expect(freshnessWords(ago(18), NOW)).toBe("as of 18 min ago");
    expect(freshnessWords(ago(60 * 5), NOW)).toBe("as of 5h ago");
    expect(freshnessWords(ago(60 * 24 * 3), NOW)).toBe("as of 3 days ago");
  });
});
