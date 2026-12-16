import { useRef, useState } from 'react'
import { fetchProviders } from '../../services/api/providers'
import { addCustomProvider, addProviderFromCatalogue, matchVendorCatalogue } from '../../services/api/vendors'
import { getErrorStatus, isUnconfirmedWrite } from '../../services/api/client'
import { vendorKey, type SheetVendorName, type SheetVendorRef } from '../../lib/sheetVendors'

/**
 * The vendors a sheet names that the house does not keep (onboarding-r114-g2).
 * Nothing is created without the press. A name one edit from a vendor on the book is
 * offered as that vendor and never created on its own. Motion: none.
 */
interface Props {
  houseId: string
  names: SheetVendorName[]
  vendors: SheetVendorRef[]
  /** Vendors now on the book, and the sheet's spelling for each. `made`: added here, not one the house already held. */
  onResolved: (resolved: Array<{ vendor: SheetVendorRef; spelling: string; made?: boolean }>) => void
  onSkip: () => void
  /** True while names are being added, so Send waits. */
  onBusy: (busy: boolean) => void
  disabled?: boolean
}

function said(cause: unknown, name: string): string {
  if (isUnconfirmedWrite(cause)) {
    return `We could not tell whether ${name} was saved: the connection dropped. Look on Vendors before adding it again.`
  }
  const status = getErrorStatus(cause)
  if (status === 401 || status === 403) return 'This account cannot add vendors to this house. An owner or a manager can.'
  if (status === 400 || status === 422) return `${name} could not be saved as it is. Add it on Vendors.`
  return `We could not add ${name} just now. Try again, or add it on Vendors.`
}

export function SheetVendorsAsk({ houseId, names, vendors, onResolved, onSkip, onBusy, disabled }: Props) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string[]>([])
  const inFlight = useRef(false)
  const creatable = names.filter((n) => !n.near)
  const nearOnes = names.filter((n) => n.near)

  async function add() {
    if (inFlight.current || creatable.length === 0) return
    inFlight.current = true
    setBusy(true)
    onBusy(true)
    setFailed([])
    const resolved: Array<{ vendor: SheetVendorRef; spelling: string; made?: boolean }> = []
    const bad: string[] = []
    const book = [...vendors]
    for (const n of creatable) {
      try {
        // The catalogue first: a vendor it already knows by this name brings its email.
        const rows = await matchVendorCatalogue(n.name)
        const exact = Array.isArray(rows) ? rows.find((r) => vendorKey(r.name) === n.key) : undefined
        const made = exact ? await addProviderFromCatalogue(exact.id) : await addCustomProvider({ name: n.name })
        const vendor = { id: made.id, name: made.name || n.name }
        book.push(vendor)
        resolved.push({ vendor, spelling: n.name, made: true })
      } catch (cause) {
        if (getErrorStatus(cause) === 409) {
          // The house already holds it (the gateway folds spellings): that vendor, not a second one.
          const held = (cause as { response?: { data?: { existingName?: unknown } } })?.response?.data?.existingName
          const key = vendorKey(typeof held === 'string' && held.trim() !== '' ? held : n.name)
          let match = book.find((v) => vendorKey(v.name) === key)
          if (!match) {
            try {
              const fresh = await fetchProviders(houseId)
              match = fresh.map((p) => ({ id: p.id, name: p.name })).find((v) => vendorKey(v.name) === key)
            } catch {
              match = undefined
            }
          }
          if (match) {
            resolved.push({ vendor: match, spelling: n.name })
            continue
          }
        }
        bad.push(said(cause, n.name))
      }
    }
    if (resolved.length > 0) onResolved(resolved)
    setFailed(bad)
    setBusy(false)
    onBusy(false)
    inFlight.current = false
  }

  return (
    <section className="mt-8" aria-label="Vendors on your sheet" data-testid="sheet-vendors-ask">
      {creatable.length > 0 && (
        <p>
          {creatable.length === 1 ? '1 vendor' : `${creatable.length} vendors`} on your sheet{' '}
          {creatable.length === 1 ? 'is' : 'are'} not on your vendors: {creatable.map((n) => n.name).join(', ')}.
        </p>
      )}
      {nearOnes.map((n) => (
        <p key={n.key} className="mt-2" data-testid="sheet-vendor-near">
          {n.name}: is it {n.near!.name}?{' '}
          <button
            type="button"
            disabled={disabled || busy}
            onClick={() => onResolved([{ vendor: n.near!, spelling: n.name }])}
            className="min-h-[44px] px-2 underline underline-offset-4 disabled:opacity-50"
          >
            {`Yes, ${n.near!.name}`}
          </button>
        </p>
      ))}
      <div className="mt-3 flex flex-wrap gap-3">
        {creatable.length > 0 && (
          <button
            type="button"
            disabled={disabled || busy}
            onClick={() => void add()}
            className="min-h-[44px] bg-[#1a5e6b] px-5 py-2.5 text-white disabled:opacity-50"
          >
            {busy ? 'Adding…' : 'Add them'}
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={onSkip}
          className="min-h-[44px] px-3 underline underline-offset-4 disabled:opacity-50"
        >
          Skip
        </button>
      </div>
      {failed.map((f) => (
        <p key={f} role="alert" className="mt-2 text-sm text-red-700">
          {f}
        </p>
      ))}
    </section>
  )
}
