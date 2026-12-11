import { useCallback, useEffect, useRef, useState } from 'react'
import { houseStanding, type HouseStanding } from '../lib/houseStanding'
import {
  dropHouseStandingReads,
  peekInvoiceStanding,
  peekProgressStanding,
  readInvoiceStanding,
  readProgressStanding,
  type InvoiceRead,
  type ProgressReads,
} from '../lib/houseStandingReads'

/**
 * The house's four facts, read once for /house and for the shell's chip
 * (onboarding-r114-g3): the menu is current, a vendor is on the book, the last
 * invoice is sent or skipped, the money is set. `vendorSaved` and `paperDone`
 * are what this visit just did, ahead of what the next read will say.
 * `enabled: false` reads nothing.
 */
export function useHouseStanding({
  enabled = true,
  fresh = false,
  vendorSaved = false,
  paperDone = false,
}: { enabled?: boolean; fresh?: boolean; vendorSaved?: boolean; paperDone?: boolean } = {}) {
  // /house reads afresh when it opens (a visit starts from what the house says now); the chip then
  // shares that read for a minute. Before the first state below, so nothing stale is picked up.
  const dropped = useRef(false)
  if (fresh && !dropped.current) {
    dropped.current = true
    dropHouseStandingReads()
  }
  const [progress, setProgress] = useState<ProgressReads | null>(() => (enabled ? peekProgressStanding() : null))
  const [invoiceRead, setInvoiceRead] = useState<InvoiceRead | 'reading'>(() => (enabled ? (peekInvoiceStanding() ?? 'reading') : 'reading'))
  const [readCount, setReadCount] = useState(0)

  useEffect(() => {
    if (!enabled) return
    let live = true
    void readProgressStanding().then((reads) => live && setProgress(reads))
    return () => {
      live = false
    }
  }, [enabled, readCount])

  useEffect(() => {
    if (!enabled) return
    let live = true
    void readInvoiceStanding().then((read) => live && setInvoiceRead(read))
    return () => {
      live = false
    }
  }, [enabled, readCount])

  /** Forget what was read, say "reading", and read again. */
  const lookAgain = useCallback(() => {
    dropHouseStandingReads()
    setProgress(null)
    setInvoiceRead('reading')
    setReadCount((count) => count + 1)
  }, [])

  const menuStanding = progress?.menuStanding ?? null
  const vendorRead: 'reading' | 'on-book' | 'ask' = progress?.vendorRead ?? 'reading'
  const moneySet = progress?.moneySet ?? null
  const moneyFailed = progress?.moneyFailed ?? false
  const progressFailed = progress?.progressFailed ?? false

  const vendorSet =
    vendorSaved || vendorRead === 'on-book'
      ? true
      : progressFailed
        ? 'failed'
        : vendorRead === 'reading'
          ? null
          : false
  const menuSet =
    menuStanding === 'current'
      ? true
      : menuStanding === 'draft' || menuStanding === 'none'
        ? false
        : menuStanding === 'unread'
          ? 'failed'
          : null
  const invoiceSet =
    paperDone || invoiceRead === 'set'
      ? true
      : invoiceRead === 'unset'
        ? false
        : invoiceRead === 'failed'
          ? 'failed'
          : null
  const moneyRow = moneySet !== null ? moneySet : moneyFailed ? 'failed' : null
  const standing: HouseStanding = houseStanding([menuSet, vendorSet, invoiceSet, moneyRow])

  return { standing, menuStanding, vendorRead, moneySet, moneyFailed, progressFailed, invoiceRead, lookAgain }
}
