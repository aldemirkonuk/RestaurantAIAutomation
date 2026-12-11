import { useEffect, useRef, useState } from 'react'
import { getDataTerms } from '../../services/api/dataTerms'
import { estimateCountFromPhoto } from '../../services/api/inventory'

/**
 * r112 onboarding g3: the first count can be said or photographed. Both only
 * FILL the count field; Next still writes. Hidden until the house has accepted
 * its data terms (DD-r108-13), since the photo goes to the model and the
 * speech to the browser's vendor. Motion: none. "Listening" is a still dot and
 * words, and a filled value swaps in without a tween.
 */

/** The most a spoken count fills; past it the field is typed. */
export const SPOKEN_MAX = 99

const WORDS: Record<string, number> = {
  zero: 0, none: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90,
}

/** Words that may sit beside a spoken count: "forty-two bottles", "twenty and five". */
const FILLERS = new Set(['and', 'bottle', 'bottles'])

/** A whole number from 0 to 99, said in digits or English words; null for anything else. */
export function readSpokenCount(transcript: string): number | null {
  const said = transcript.trim().toLowerCase()
  if (!said) return null
  // "two and a half", "2.5", "1/2": not a whole count.
  if (/\d\s*[.,/]\s*\d|half|quarter|point/.test(said)) return null
  // Number words this reader does not do: a wrong count is worse than a typed one.
  if (/\b(hundred|thousand|dozen|million|minus|negative)\b|(^|\s)[-\u2212]\s*\d/.test(said)) return null
  const digits = said.match(/\d+/g)
  if (digits) {
    if (digits.length !== 1) return null
    const n = Number(digits[0])
    return n <= SPOKEN_MAX ? n : null
  }
  const tokens = said.replace(/[^a-z\s-]/g, ' ').split(/[\s-]+/).filter(Boolean)
  // Any word that is neither a number word nor a filler means this is not a plain count.
  if (tokens.some((w) => !(w in WORDS) && !FILLERS.has(w))) return null
  const words = tokens.filter((w) => w in WORDS)
  if (words.length === 0 || words.length > 2) return null
  const [a, b] = words.map((w) => WORDS[w])
  if (b === undefined) return a
  // "twenty five" is 25; "five twenty" or "two three" is not a number.
  return a >= 20 && a % 10 === 0 && b > 0 && b < 10 ? a + b : null
}

type Recognition = {
  lang: string
  continuous: boolean
  interimResults: boolean
  start: () => void
  stop: () => void
  abort: () => void
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onerror: (() => void) | null
  onend: (() => void) | null
}

function speechCtor(): (new () => Recognition) | null {
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result)
      resolve(result.slice(result.indexOf(',') + 1))
    }
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

export function CountAssist({
  goodId,
  houseId,
  onFill,
}: {
  goodId: string
  /** The session's house: the photo estimate is asked for this house, never a stored fallback. */
  houseId: string
  onFill: (value: string) => void
}) {
  const [accepted, setAccepted] = useState(false)
  const [listening, setListening] = useState(false)
  const [reading, setReading] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const recognition = useRef<Recognition | null>(null)
  // Which good the card is on, as a number that changes with it. An answer started on one good
  // is dropped once the person has moved to another, even if they come back to the first.
  const run = useRef(0)
  const canSpeak = speechCtor() !== null

  useEffect(() => {
    let live = true
    getDataTerms()
      .then((terms) => {
        if (live) setAccepted(terms.readable && terms.current)
      })
      .catch(() => {
        if (live) setAccepted(false)
      })
    return () => {
      live = false
    }
  }, [houseId])

  // A new good starts with no note, and no microphone left open. abort(), not stop(): stop() still
  // delivers the audio already captured, and that answer belongs to the card just left.
  useEffect(() => {
    setNote(null)
    return () => {
      run.current += 1
      recognition.current?.abort()
    }
  }, [goodId])

  if (!accepted) return null

  const listen = () => {
    const Ctor = speechCtor()
    if (!Ctor || listening) return
    const mine = run.current
    const r = new Ctor()
    r.lang = navigator.language || 'en-US'
    r.continuous = false
    r.interimResults = false
    r.onresult = (event) => {
      if (run.current !== mine) return
      const heard = event.results?.[0]?.[0]?.transcript ?? ''
      const n = readSpokenCount(heard)
      if (n === null) {
        setNote(`Heard "${heard}". Say one whole number up to ${SPOKEN_MAX}, or type it.`)
      } else {
        onFill(String(n))
        setNote(null)
      }
    }
    r.onerror = () => {
      if (run.current === mine) setNote('Nothing was heard. Type the count, or try again.')
    }
    r.onend = () => setListening(false)
    recognition.current = r
    setNote(null)
    setListening(true)
    r.start()
  }

  const photograph = async (file: File | undefined) => {
    if (!file || reading) return
    const mine = run.current
    setReading(true)
    setNote(null)
    try {
      const guess = await estimateCountFromPhoto(goodId, await toBase64(file), houseId)
      if (run.current !== mine) return
      if (guess.suggestedQty === null || guess.confidence === 'low') {
        setNote(guess.note || 'The photo could not be counted. Type the count.')
      } else {
        onFill(String(guess.suggestedQty))
        setNote('Open bottles count as whole here; check it.')
      }
    } catch {
      if (run.current === mine) setNote('The photo could not be read just now. Type the count.')
    } finally {
      setReading(false)
    }
  }

  return (
    <div className="mt-3 text-sm text-[#6d685f]" data-testid="house-count-assist">
      <div className="flex flex-wrap items-center gap-4">
        {canSpeak && (
          <button
            type="button"
            onClick={listen}
            disabled={listening}
            className="min-h-[44px] text-[#1a5e6b] underline underline-offset-4 disabled:no-underline"
          >
            {listening ? (
              <span className="inline-flex items-center gap-2" role="status">
                <span aria-hidden="true" className="inline-block h-2 w-2 rounded-full bg-[#1a5e6b]" />
                Listening
              </span>
            ) : (
              'Say the number'
            )}
          </button>
        )}
        <label className="flex min-h-[44px] cursor-pointer items-center text-[#1a5e6b] underline underline-offset-4">
          {reading ? 'Reading the photo…' : 'Photograph the shelf'}
          <input
            type="file"
            accept="image/*"
            className="sr-only"
            aria-label="Photograph the shelf"
            disabled={reading}
            onChange={(event) => {
              const input = event.target
              void photograph(input.files?.[0])
              input.value = ''
            }}
          />
        </label>
      </div>
      <p className="mt-1 text-xs">
        A photo goes to our counting model{canSpeak ? "; what you say goes to your browser's speech service" : ''}. Either only fills the number.
      </p>
      {note && (
        <p className="mt-1" role="status" data-testid="house-count-assist-note">
          {note}
        </p>
      )}
    </div>
  )
}
