/**
 * The restaurant's name typed on the landing page, carried to sign-up and
 * /get-started (r111 onboarding g3).
 *
 * The same rules as the get-started draft (getStartedDraft.ts): sessionStorage
 * (tab-scoped, gone on close), 30 minutes, plain text only. It is never put in
 * the address: a query would sit in history and in referrers. A visitor has no
 * account yet, so unlike the draft it is not tied to a person; /get-started
 * reads it once and its own draft takes over.
 */
const KEY = 'mudavym:landing-house-name'
const TTL_MS = 30 * 60 * 1000
export const LANDING_NAME_MAX = 120

function store(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null
  } catch {
    return null
  }
}

/** Keep a name. A blank one clears what was kept, so Start free stays as it was. */
export function writeLandingHouseName(name: string, now: number = Date.now()): void {
  const s = store()
  if (!s) return
  try {
    const clean = name.trim().slice(0, LANDING_NAME_MAX)
    if (!clean) s.removeItem(KEY)
    else s.setItem(KEY, JSON.stringify({ name: clean, at: now }))
  } catch {
    /* storage refused: the name is simply not carried */
  }
}

export function readLandingHouseName(now: number = Date.now()): string | null {
  const s = store()
  if (!s) return null
  try {
    const raw = s.getItem(KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { name?: unknown; at?: unknown }
    if (typeof parsed.at !== 'number' || now - parsed.at > TTL_MS || parsed.at > now + 60_000) {
      s.removeItem(KEY)
      return null
    }
    return typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim().slice(0, LANDING_NAME_MAX) : null
  } catch {
    return null
  }
}

export function clearLandingHouseName(): void {
  try {
    store()?.removeItem(KEY)
  } catch {
    /* nothing to clear */
  }
}
