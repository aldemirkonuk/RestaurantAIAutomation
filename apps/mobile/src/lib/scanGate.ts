/**
 * Turns a camera's stream of barcode reads into bottles.
 *
 * The camera reports the same label many times a second, so a bottle is one
 * continuous sighting: it counts when it comes into view, and again only after
 * it has been out of view for `GONE_MS`.
 */
export const GONE_MS = 700;

export type ScanResult =
  | "counted"
  /** The same bottle, still in view. */
  | "same"
  /** A label unlike the first one: a person has to say it belongs. */
  | "different";

/** Bottle labels only: a case label (Code 128) or a QR link is not one bottle. */
export const BOTTLE_CODES = ["ean13", "ean8", "upc_a", "upc_e"] as const;

export function scanGate(accepted: string[] = []) {
  const known = new Set(accepted);
  const lastSeen = new Map<string, number>();
  return {
    read(code: string, now: number): ScanResult {
      const seen = lastSeen.get(code);
      lastSeen.set(code, now);
      if (seen !== undefined && now - seen < GONE_MS) return "same";
      if (known.size > 0 && !known.has(code)) return "different";
      known.add(code);
      return "counted";
    },
    /** The person says this label is the same wine. */
    accept(code: string) {
      known.add(code);
    },
    codes: () => [...known],
  };
}
