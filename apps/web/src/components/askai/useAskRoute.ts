import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { getErrorMessage } from '../../services/api/client'
import { askRouteApi, calendarForm, openPage, type AskDecision, type FigureAnswer } from './ask-route'

export type RoutedResult =
  | { kind: 'figures'; words: string; answer: FigureAnswer }
  | { kind: 'ask_back'; words: string; decision: Extract<AskDecision, { kind: 'ask_back' }> }
  | { kind: 'refused'; words: string; decision: Extract<AskDecision, { kind: 'refused' }> }
  | { kind: 'failed'; words: string; title: string; line: string }

export interface AskRouteHandlers {
  onRead: (words: string, d: Extract<AskDecision, { kind: 'read' }>) => void
  /** An action only a seal applies. */
  onPropose: (words: string) => void
  /** Nothing here fits by code alone, or the gateway did not answer: the model path takes it. */
  onUnknown: (words: string) => void
  onOpened?: () => void
}

/**
 * Asks the gateway what the words want and does it: opens a page, reads a
 * figure, or hands on. A page is only opened while the asker is still here.
 */
export function useAskRoute(handlers: AskRouteHandlers) {
  const navigate = useNavigate()
  const location = useLocation()
  const here = `${location.pathname}${location.search}`
  const [routing, setRouting] = useState(false)
  const [result, setResult] = useState<RoutedResult | null>(null)
  const latest = useRef({ handlers, here, navigate })
  latest.current = { handlers, here, navigate }
  const alive = useRef(true)
  const inFlight = useRef(false)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const act = useCallback(async (words: string, d: AskDecision): Promise<void> => {
    const { handlers: h, here: from, navigate: go } = latest.current
    if (d.kind === 'open') {
      openPage(go, from, d)
      h.onOpened?.()
    } else if (d.kind === 'propose' && d.capability === 'propose.calendar_event') {
      const href = calendarForm(d.params)
      // /calendar reads a drafted entry only as it loads, so from the calendar itself it is loaded again.
      if (from.startsWith('/calendar')) window.location.assign(href)
      else openPage(go, from, { href, said: 'Opened a calendar entry. Save it there.' })
      h.onOpened?.()
    } else if (d.kind === 'propose') h.onPropose(words)
    else if (d.kind === 'read') h.onRead(words, d)
    else if (d.kind === 'figures') {
      try {
        const answer = await askRouteApi.figures(d.capability, d.params)
        if (alive.current) setResult({ kind: 'figures', words, answer })
      } catch (e) {
        if (alive.current) setResult({ kind: 'failed', words, title: d.title, line: `${d.title} could not be read: ${getErrorMessage(e)}` })
      }
    } else if (d.kind === 'ask_back') setResult({ kind: 'ask_back', words, decision: d })
    else if (d.kind === 'refused') setResult({ kind: 'refused', words, decision: d })
    else h.onUnknown(words)
  }, [])

  const run = useCallback(async (words: string, work: () => Promise<AskDecision>) => {
    if (inFlight.current) return
    inFlight.current = true
    setRouting(true)
    setResult(null)
    try {
      const d = await work().catch((): AskDecision => ({ kind: 'unknown' }))
      if (alive.current) await act(words, d)
    } finally {
      inFlight.current = false
      if (alive.current) setRouting(false)
    }
  }, [act])

  const ask = useCallback((words: string) => run(words, () => askRouteApi.route(words, latest.current.here)), [run])
  /** A decision already made: an offer beside an answer. */
  const take = useCallback((words: string, d: AskDecision) => run(words, async () => d), [run])
  const clear = useCallback(() => setResult(null), [])
  return { ask, take, clear, routing, result }
}
