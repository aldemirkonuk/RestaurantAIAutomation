import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuthStore } from '../stores'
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
 * The house's four facts (menu current, vendor on the book, last invoice sent or skipped, money set),
 * read once for /house and the shell's chip. `vendorSaved` and `paperDone` are this visit's own sends.
 */
export function useHouseStanding({
  enabled = true,
  fresh = false,
  vendorSaved = false,
  paperDone = false,
}: { enabled?: boolean; fresh?: boolean; vendorSaved?: boolean; paperDone?: boolean } = {}) {
  // /house reads afresh when it opens; the chip then shares that read.
  const dropped = useRef(false)
  if (fresh && !dropped.current) {
    dropped.current = true
    dropHouseStandingReads()
  }
  const [progress, setProgress] = useState<ProgressReads | null>(() => (enabled ? peekProgressStanding() : null))
  const [invoiceRead, setInvoiceRead] = useState<InvoiceRead | 'reading'>(() => (enabled ? (peekInvoiceStanding() ?? 'reading') : 'reading'))
  const [readCount, setReadCount] = useState(0)

  // The header switches house in place (no navigation), so the standing is read again for the new
  // house and the last house's answer is dropped at once, never shown under the new name.
  const houseId = useAuthStore((s) => s.activeRestaurantId) ?? null
  const [seenHouse, setSeenHouse] = useState(houseId)
  if (seenHouse !== houseId) {
    setSeenHouse(houseId)
    setProgress(null)
    setInvoiceRead('reading')
  }

  useEffect(() => {
    if (!enabled) return
    let live = true
    void readProgressStanding().then((reads) => live && setProgress(reads))
    return () => {
      live = false
    }
  }, [enabled, readCount, houseId])

  useEffect(() => {
    if (!enabled) return
    let live = true
    void readInvoiceStanding().then((read) => live && setInvoiceRead(read))
    return () => {
      live = false
    }
  }, [enabled, readCount, houseId])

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
