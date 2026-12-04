import { useEffect, useRef, useState } from 'react'
import { Panel } from '../mudavym/Sheet'
import { apiClient } from '../../services/api/client'
import { useDataTermsSignInBusy } from '../../hooks/queries/useDataTerms'

export type SetupStep = 'verify-email' | 'get-started' | 'house-menu' | 'house'

type Answer = { kind: 'sent'; to: string } | { kind: 'refused'; words: string } | null

const NOT_SENT = 'Your question did not leave. Try Send again.'
// The page says the limit itself: the gateway's 429 line also promises "we have
// your questions", which is no longer true (a question that did not leave gives
// its place back, #2831).
const ASKED_THREE = 'Three questions an hour is all we can take. Try again in a little while.'

/**
 * "Stuck? Ask a person" (r111 onboarding-g4). A quiet line on the signed-in
 * onboarding pages; it opens a Panel (an ask) with a textarea and Send, and
 * the gateway mails a person with where the asker is in setup.
 *
 * The line appears only when `GET /support/setup-question` says a person can
 * be reached (`{ available: true }`); `false` (no inbox), a 404 from an older
 * gateway, or any failed read hides it, so nobody is offered a door that goes
 * nowhere. Its slot is held either way.
 *
 * The Panel waits while the data-terms sheet is up, so one overlay is topmost
 * (ADR 0112, DD-r108-13). It enters on the primitive's own token, has no exit
 * animation, and under reduced motion does not animate at all (the primitive's
 * rule).
 */
export function SetupQuestion({ step }: { step: SetupStep }) {
  const termsBusy = useDataTermsSignInBusy()
  const [reachable, setReachable] = useState(false)
  const [wanted, setWanted] = useState(false)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [answer, setAnswer] = useState<Answer>(null)
  const field = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    let live = true
    // A throw before the request (no client) is a failed read: the line hides.
    Promise.resolve()
      .then(() => apiClient.get<{ available?: boolean }>('/support/setup-question'))
      .then((res) => live && setReachable(res?.data?.available === true))
      .catch(() => live && setReachable(false))
    return () => {
      live = false
    }
  }, [])

  const send = async () => {
    const words = text.trim()
    if (!words || sending) return
    setSending(true)
    try {
      const { data } = await apiClient.post<{ sentTo?: string }>('/support/setup-question', { step, text: words })
      setAnswer({ kind: 'sent', to: typeof data?.sentTo === 'string' ? data.sentTo : 'you' })
      setText('')
    } catch (err) {
      const said = (err as { response?: { status?: number } })?.response
      const words = said?.status === 429 ? ASKED_THREE : NOT_SENT
      setAnswer({ kind: 'refused', words })
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="mt-10 min-h-[44px]" data-testid="setup-question">
      {reachable ? (
        <button
          type="button"
          onClick={() => {
            setAnswer(null)
            setWanted(true)
          }}
          className="min-h-[44px] text-sm text-[#6d685f] underline underline-offset-4"
        >
          Stuck? Ask a person
        </button>
      ) : null}
      <Panel
        open={wanted && !termsBusy}
        onClose={() => setWanted(false)}
        closeLabel="Close"
        scrim
        initialFocusRef={field}
        label="Write a question to a person at Mudavym. Send mails your question and where you are in setup; Close sends nothing."
        eyebrow="Stuck?"
        title="Ask a person"
        contract={<span>We send your question and where you are in setup.</span>}
        footer={
          <div style={{ display: 'grid', gap: 8 }}>
            <button
              type="button"
              onClick={() => void send()}
              disabled={sending || !text.trim()}
              className="min-h-[44px] bg-[#1a5e6b] px-5 text-white disabled:opacity-40"
            >
              {sending ? 'Sending…' : 'Send'}
            </button>
            {/* Held open: the answer lands without moving the Panel. */}
            <p className="min-h-[2.5rem] text-sm" role="status" data-testid="setup-question-answer">
              {answer?.kind === 'sent' ? `We write back to ${answer.to} within a day.` : ''}
              {answer?.kind === 'refused' ? <span className="text-red-700">{answer.words}</span> : null}
            </p>
          </div>
        }
      >
        <label className="block">
          <span className="block text-sm text-[#6d685f]">Your question</span>
          <textarea
            ref={field}
            value={text}
            maxLength={2000}
            rows={5}
            onChange={(e) => setText(e.target.value)}
            className="mt-2 block w-full border border-[#211f1b]/25 bg-transparent p-3 text-base"
          />
        </label>
      </Panel>
    </div>
  )
}
