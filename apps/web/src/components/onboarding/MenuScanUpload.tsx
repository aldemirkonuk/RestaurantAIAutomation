import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { importMenu, readRefusalWords, type MenuImportSuccess } from '../../services/api/menus'
import { getActiveRestaurantId } from '../../services/api/client'
import { fitPhotoForReading } from '../../lib/fitPhoto'
import { Pending } from '@/components/onboarding/Pending'
import { writeMenuReading } from '../../lib/houseMenuReading'
import { fileToDataUrl } from '../../lib/photoDataUrl'
import { elapsedWords, READING_TICK_MS } from './MenuReadingLine'

/** How long a background read runs before the owner is offered the house (r109 g4). */
export const GO_ON_AFTER_MS = 3000

interface MenuScanUploadProps {
  onSuccess: MenuImportSuccess
  /**
   * Opens the house while the read goes on. Given, a read still running
   * GO_ON_AFTER_MS after the server took the photo offers "Go on to the house".
   */
  onGoOn?: () => void
}

export function MenuScanUpload({ onSuccess, onGoOn }: MenuScanUploadProps) {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The version the server is reading, once it says so, and whether the
  // offer to go on is showing (only after the read has run GO_ON_AFTER_MS).
  const [reading, setReading] = useState<{ houseId: string; menuId: string } | null>(null)
  const [offer, setOffer] = useState(false)
  // Once the owner went on, the read's ending belongs to /house and the bell:
  // it must not pull them back to the proof, nor say a word here.
  const wentOn = useRef(false)
  // The wait on the current read. It stops when the owner goes on or leaves the
  // page, so no poll runs on for a person who is no longer looking.
  const wait = useRef<AbortController | null>(null)
  useEffect(() => () => wait.current?.abort(), [])

  // Keyed on whether a way on exists, not on the callback: a parent's new
  // arrow on each render must not restart the three seconds.
  const canGoOn = Boolean(onGoOn)
  useEffect(() => {
    if (!reading || !canGoOn) return
    const timer = setTimeout(() => setOffer(true), GO_ON_AFTER_MS)
    return () => clearTimeout(timer)
  }, [reading, canGoOn])
  // The photo last sent, so "Try again" sends it again (r28 gap 13: a
  // "Retry" that only cleared the message left the owner to take the
  // photo again, with nothing said).
  const [lastImage, setLastImage] = useState<string | null>(null)
  // A failed read puts its words where the eye and a screen reader are: focus
  // moves to the failure line (a focus move draws nothing, so reduced motion
  // has nothing to switch off).
  const failureRef = useRef<HTMLParagraphElement | null>(null)
  useEffect(() => {
    if (error) failureRef.current?.focus({ preventScroll: false })
  }, [error])

  // How long this read has run, said every ten seconds once it passes ten.
  // Drawn aria-hidden: the polite status line is the only thing spoken.
  const [since, setSince] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!loading) return
    const start = Date.now()
    setSince(start)
    setNow(start)
    const tick = setInterval(() => setNow(Date.now()), READING_TICK_MS)
    return () => clearInterval(tick)
  }, [loading])
  const elapsed = loading && since !== null ? elapsedWords(now - since) : null

  // One input for the photo. It carries no `capture`: that makes iOS and
  // Android open only the camera, and the button says "take or choose". Without
  // it the phone offers Take Photo and the library. A PDF or a sheet goes by
  // "Send a file".
  const pickRef = useRef<HTMLInputElement | null>(null)
  const onPick = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    let image: string
    try {
      image = await fileToDataUrl(file)
    } catch {
      // The earlier photo is not this one: no "send again" for it.
      setLastImage(null)
      setError('That photo could not be opened. Please choose it again.')
      return
    }
    await handleImage(image)
  }

  const handleImage = async (imageBase64: string) => {
    setLastImage(imageBase64)
    setLoading(true)
    setError(null)
    setReading(null)
    setOffer(false)
    wait.current?.abort()
    const mine = new AbortController()
    wait.current = mine
    // The house the photo is sent for: importMenu posts this same id.
    const houseId = getActiveRestaurantId()
    try {
      // Bare base64 for the reader, a data URL for the first proof's crops,
      // and a phone photo fitted first (r28 gap 12).
      const photo = await fitPhotoForReading(imageBase64)
      const result = await importMenu(
        'scan',
        { imageBase64: photo.base64 },
        { onReading: (menuId) => setReading(houseId ? { houseId, menuId } : null), signal: mine.signal },
      )
      if (wentOn.current || mine.signal.aborted) return
      onSuccess(result, { image: photo.dataUrl })
    } catch (e: any) {
      if (wentOn.current || mine.signal.aborted) return
      setError(readRefusalWords(e, 'The menu was not read. Please try again.'))
    } finally {
      if (!wentOn.current && !mine.signal.aborted) {
        setLoading(false)
        setReading(null)
        setOffer(false)
      }
    }
  }

  const goOn = () => {
    if (!reading || !onGoOn) return
    wentOn.current = true
    wait.current?.abort()
    writeMenuReading({ ...reading, at: Date.now() })
    onGoOn()
  }

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-16 gap-4">
        <Pending size="lg" className="flex-col gap-4 text-[#1A5E6B] font-medium" label="Reading your menu…" />
        {/* The slot is held, so the words arriving move nothing. */}
        <p aria-hidden="true" className="min-h-5 text-sm text-gray-400">
          {elapsed ? `${elapsed} so far` : ''}
        </p>
        {offer && reading ? (
          <>
            <p className="max-w-xs text-center text-sm text-gray-600">
              This can take a minute. Go on to your house; it says there when the menu is read.
            </p>
            <button
              type="button"
              onClick={goOn}
              className="min-h-11 rounded-xl bg-[#1A5E6B] px-5 text-sm font-semibold text-white hover:bg-[#164f5a]"
            >
              Go on to the house
            </button>
          </>
        ) : null}
      </div>
    )
  }

  return (
    <div className="mdv-spread-stack">
      {error && (
        <div>
          <p ref={failureRef} role="alert" tabIndex={-1} className="mdv-alert">
            {error}
          </p>
          {lastImage && (
            <button type="button" onClick={() => void handleImage(lastImage)} className="mdv-spread-textlink">
              Send this photo again
            </button>
          )}
        </div>
      )}
      <input
        ref={pickRef}
        type="file"
        accept="image/*"
        aria-label="Photo of the menu"
        onChange={(event) => void onPick(event)}
        className="hidden"
      />
      <div>
        <h3 className="mdv-spread-drop-title mb-2">Photograph the menu</h3>
        <p className="mdv-spread-drop-sub mb-4">
          Take a photo of the printed menu, or choose one. Mudavym reads every line, drinks and dishes.
        </p>
        <button type="button" onClick={() => pickRef.current?.click()} className="mdv-btn mdv-btn--seal w-full min-h-11">
          Take or choose a photo
        </button>
      </div>
    </div>
  )
}
