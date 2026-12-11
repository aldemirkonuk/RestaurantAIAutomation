import { getOnboardingProgress } from '../services/api/menus'
import { settingsApi } from '../services/api/settings'
import { documentsApi } from '../services/api/documents'
import { readEvidenceRecorded } from '../services/api/arrival'
import { getActiveRestaurantId } from '../services/api/client'
import { menuKept, moneySetIn, type MenuStandingRead } from './menuKept'

/**
 * The reads behind the house's standing (onboarding-r114-g3): the same two
 * answers /house and the shell's chip count from. A read held here is shared
 * for a minute, so the chip costs no request /house did not already make, and a
 * route change makes none. A read that failed is never kept (ADR 0020).
 */
export interface ProgressReads {
  vendorRead: 'on-book' | 'ask'
  menuStanding: MenuStandingRead
  moneySet: boolean | null
  moneyFailed: boolean
  progressFailed: boolean
}
export type InvoiceRead = 'set' | 'unset' | 'failed'

const TTL_MS = 60_000
const held = new Map<string, { at: number; p: Promise<unknown>; value?: unknown }>()

function keep<T>(kind: string, failed: (v: T) => boolean, make: () => Promise<T>): Promise<T> {
  const key = `${kind}:${getActiveRestaurantId() ?? ''}`
  const now = Date.now()
  const hit = held.get(key)
  if (hit && now - hit.at < TTL_MS) return hit.p as Promise<T>
  const p = make()
  held.set(key, { at: now, p })
  void p.then(
    (v) => {
      const entry = held.get(key)
      if (entry?.p !== p) return
      if (failed(v)) held.delete(key)
      else entry.value = v
    },
    () => held.get(key)?.p === p && held.delete(key),
  )
  return p
}

/** What a read held for this house already answered, so a chip that remounts does not blink. */
function peek<T>(kind: string): T | null {
  const hit = held.get(`${kind}:${getActiveRestaurantId() ?? ''}`)
  return hit && Date.now() - hit.at < TTL_MS && hit.value !== undefined ? (hit.value as T) : null
}
export const peekProgressStanding = () => peek<ProgressReads>('progress')
export const peekInvoiceStanding = () => peek<InvoiceRead>('invoice')

/** Forget what was read: after a write, or when the person asks to look again. */
export function dropHouseStandingReads(): void {
  held.clear()
}

export function readProgressStanding(): Promise<ProgressReads> {
  return keep<ProgressReads>(
    'progress',
    (v) => v.progressFailed || v.moneyFailed,
    async () => {
      const askMoney = () =>
        settingsApi.houseCurrency().then(
          (money) =>
            money?.readable === true
              ? { moneySet: money.code != null, moneyFailed: false }
              : { moneySet: null, moneyFailed: true },
          () => ({ moneySet: null, moneyFailed: true }),
        )
      try {
        const progress = await getOnboardingProgress()
        const answered = moneySetIn(progress)
        const money = answered === null ? await askMoney() : { moneySet: answered, moneyFailed: false }
        return {
          vendorRead: progress?.vendor_added ? 'on-book' : 'ask',
          menuStanding: menuKept(progress),
          progressFailed: false,
          ...money,
        }
      } catch {
        const money = await askMoney()
        return { vendorRead: 'ask', menuStanding: 'unread', progressFailed: true, ...money }
      }
    },
  )
}

export function readInvoiceStanding(): Promise<InvoiceRead> {
  return keep<InvoiceRead>(
    'invoice',
    (v) => v === 'failed',
    async () => {
      const book = readEvidenceRecorded().then(
        (recorded) => recorded,
        () => null,
      )
      const doc = documentsApi.list({ limit: 1 }).then(
        (documents) => (Array.isArray(documents) ? documents.length > 0 : null),
        () => null,
      )
      const [recorded, hasDocument] = await Promise.all([book, doc])
      if (recorded === true || hasDocument === true) return 'set'
      return recorded === false && hasDocument === false ? 'unset' : 'failed'
    },
  )
}
