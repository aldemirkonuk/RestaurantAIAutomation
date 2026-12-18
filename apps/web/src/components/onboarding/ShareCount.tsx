import { useState } from 'react'
import { apiClient } from '../../services/api/client'
import { shelfHref, type Shelf } from '../../lib/firstCount'

/** The house's storage location names, by id. An unread list leaves the map empty. */
export async function readLocationNames(houseId: string): Promise<Map<string, string>> {
  const names = new Map<string, string>()
  try {
    const { data } = await apiClient.get(`/storage-locations/${houseId}`)
    for (const l of Array.isArray(data) ? data : []) {
      if (typeof l?.id === 'string' && typeof l?.name === 'string' && l.name.trim()) names.set(l.id, l.name.trim())
    }
  } catch {
    // Names only order the walk; without them it still groups by shelf.
  }
  return names
}

type Sent = Record<string, 'copied' | 'failed'>

/**
 * onboarding-r113-g1: "Share the count" on /house/count. One link per shelf
 * that still has goods to count; navigator.share when the phone has it, else
 * Copy. The link carries the shelf only: whoever opens it walks their own
 * session's house, and a shelf that is not in it is refused there.
 * Motion: none. The list opens in place and "Copied" swaps in with no tween.
 */
export function ShareCount({ shelves }: { shelves: Shelf[] }) {
  const [open, setOpen] = useState(false)
  const [sent, setSent] = useState<Sent>({})
  const left = shelves.filter((s) => s.counted < s.total)
  if (left.length === 0) return null
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  const send = async (shelf: Shelf) => {
    const url = `${window.location.origin}${shelfHref(shelf.id)}`
    if (canShare) {
      try {
        await navigator.share({ title: `Count ${shelf.name}`, url })
      } catch {
        // Closed the share sheet: nothing was sent, nothing to say.
      }
      return
    }
    try {
      await navigator.clipboard.writeText(url)
      setSent((s) => ({ ...s, [shelf.id]: 'copied' }))
    } catch {
      setSent((s) => ({ ...s, [shelf.id]: 'failed' }))
    }
  }

  return (
    <section className="mb-8" data-testid="share-count">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="min-h-[44px] text-sm text-[#1a5e6b] underline underline-offset-4"
      >
        Share the count
      </button>
      {open ? (
        <ul className="mt-2 divide-y divide-[#211f1b]/10 border-y border-[#211f1b]/10">
          {left.map((shelf) => (
            <li key={shelf.id} className="flex min-h-[44px] items-center justify-between gap-3 py-1" data-shelf={shelf.id}>
              <span>
                {shelf.name}
                <span className="text-sm tabular-nums text-[#6d685f]">
                  {' '}
                  · {shelf.counted} of {shelf.total} counted
                </span>
              </span>
              <span className="flex items-center gap-2">
                {sent[shelf.id] === 'failed' ? (
                  <span className="select-all break-all text-xs text-[#6d685f]">{`${window.location.origin}${shelfHref(shelf.id)}`}</span>
                ) : null}
                <button
                  type="button"
                  onClick={() => void send(shelf)}
                  aria-label={`${canShare ? 'Share' : 'Copy'} the link for ${shelf.name}`}
                  className="min-h-[44px] min-w-[44px] px-3 text-sm text-[#1a5e6b] underline underline-offset-4"
                >
                  {canShare ? 'Share' : sent[shelf.id] === 'copied' ? 'Copied' : 'Copy'}
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
