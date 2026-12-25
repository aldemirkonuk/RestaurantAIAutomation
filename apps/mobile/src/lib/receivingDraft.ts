import type { PhotoHint } from "@/lib/photoCheck";
import { outboxStorage } from "@/lib/mmkv";

/**
 * A count in progress, kept on the phone per person, house and order, so a
 * closed app or a refused receipt never costs the count. It lives beside the
 * outbox because clearing the query cache must not touch it.
 */
export type ReceivingStep = "count" | "rejected" | "paper" | "check";
export const STEPS: ReceivingStep[] = ["count", "rejected", "paper", "check"];

export interface DraftPage {
  key: string;
  hints: PhotoHint[];
  size: number;
}

export interface CountBase {
  good: number;
  rejected: number;
}

export interface ReceivingDraft {
  savedAt: number;
  step: ReceivingStep;
  /** Good bottles for the whole order. Null until a person states a count. */
  accepted: number | null;
  /** Labels already accepted as this wine. */
  codes: string[];
  rejected: number;
  /**
   * What an earlier count of this order recorded and this one stands on:
   * zeros for a recount, null until a person says which it is.
   */
  base: CountBase | null;
  rejectedReason: string;
  invoiceQty: number | null;
  priceText: string;
  currency: string;
  overrideReason: string;
  note: string;
  pages: DraftPage[];
  /** Pages already handed to the outbox with an earlier try. */
  pagesSent: number;
}

export const emptyDraft = (): ReceivingDraft => ({
  savedAt: 0,
  step: "count",
  accepted: null,
  codes: [],
  rejected: 0,
  base: null,
  rejectedReason: "",
  invoiceQty: null,
  priceText: "",
  currency: "",
  overrideReason: "",
  note: "",
  pages: [],
  pagesSent: 0,
});

const PREFIX = "receiving:v1:";
const PAGE_PREFIX = "receiving-page:";
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

export const draftKey = (userId: string, houseId: string, orderId: string) =>
  `${PREFIX}${houseId}:${userId}:${orderId}`;

export function loadDraft(key: string): ReceivingDraft {
  try {
    const raw = outboxStorage.getString(key);
    return raw ? { ...emptyDraft(), ...JSON.parse(raw) } : emptyDraft();
  } catch {
    return emptyDraft();
  }
}

export function saveDraft(key: string, draft: ReceivingDraft, now = Date.now()) {
  outboxStorage.set(key, JSON.stringify({ ...draft, savedAt: now }));
}

export function savePage(base64: string, now = Date.now()): string {
  const key = `${PAGE_PREFIX}${now.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  outboxStorage.set(key, base64);
  return key;
}

export const readPage = (key: string) => outboxStorage.getString(key);
export const dropPage = (key: string) => outboxStorage.delete(key);

/** Counts nobody finished in 30 days go, with their photos. */
export function pruneDrafts(now = Date.now()) {
  for (const key of outboxStorage.getAllKeys()) {
    if (!key.startsWith(PREFIX)) continue;
    const draft = loadDraft(key);
    if (now - draft.savedAt < KEEP_MS) continue;
    for (const page of draft.pages) dropPage(page.key);
    outboxStorage.delete(key);
  }
}
