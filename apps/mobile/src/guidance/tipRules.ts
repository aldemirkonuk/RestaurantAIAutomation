import {
  DEFAULT_GUIDANCE_STATE,
  ROUTE_TO_PAGE_TOUR,
  type GuidanceState,
  type PageTourId,
} from "./types";

/** The person's saved guidance, or `null` while it has not been read. */
export function readGuidance(
  preferences: Record<string, unknown> | undefined,
): GuidanceState | null {
  if (!preferences) return null;
  const raw = preferences.guidance;
  const g = (raw && typeof raw === "object" ? raw : {}) as Partial<GuidanceState>;
  return {
    global: { ...DEFAULT_GUIDANCE_STATE.global, ...g.global },
    pages: { ...DEFAULT_GUIDANCE_STATE.pages, ...g.pages },
  };
}

/**
 * The one tip this page may show, or `null`.
 *
 * A tip is offered once: any answer to it, "snoozed" from older versions
 * included, ends it until Help brings it back. One page per launch gets to
 * offer one, and nothing is offered while the saved answers are unread, since
 * that would show a tip to someone who already closed it.
 */
export function tipFor(input: {
  pathname: string;
  guidance: GuidanceState | null;
  touring: boolean;
  offeredThisLaunch: PageTourId | null;
}): PageTourId | null {
  const { pathname, guidance, touring, offeredThisLaunch } = input;
  if (!guidance || touring || guidance.global.hide_all_tips) return null;
  const pageId = ROUTE_TO_PAGE_TOUR[pathname];
  if (!pageId) return null;
  if ((guidance.pages[pageId]?.tip ?? "unseen") !== "unseen") return null;
  if (offeredThisLaunch && offeredThisLaunch !== pageId) return null;
  return pageId;
}

/** `preferences` with one page's change applied, as the server merges it. */
export function withPages(
  preferences: Record<string, unknown> | undefined,
  pages: GuidanceState["pages"],
): Record<string, unknown> | undefined {
  const saved = readGuidance(preferences);
  if (!saved) return undefined;
  const merged = { ...saved.pages };
  for (const [id, patch] of Object.entries(pages) as [
    PageTourId,
    NonNullable<GuidanceState["pages"][PageTourId]>,
  ][]) {
    merged[id] = { ...merged[id], ...patch };
  }
  return { ...preferences, guidance: { ...saved, pages: merged } };
}
