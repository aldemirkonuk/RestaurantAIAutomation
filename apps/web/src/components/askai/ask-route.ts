/**
 * What a typed request asks for, as the gateway decides it by code
 * (`POST /ask/route`): no model is called and nothing is saved.
 */
import type { NavigateFunction } from 'react-router-dom'
import { apiClient } from '../../services/api/client'
import type { AskReadingArgs, AskReply } from '../../services/api/ask'
import { announceOpened } from './events'

export interface AskOption {
  capability: string
  title: string
  text: string
}
export type AskDecision =
  | { kind: 'open'; capability: string; title: string; href: string; said: string }
  | { kind: 'figures'; capability: string; title: string; params: Record<string, string | number> }
  | { kind: 'read'; capability: string; title: string; readingId: string; version: number; args: AskReadingArgs }
  | { kind: 'propose'; capability: string; title: string; params: Record<string, string | number> }
  | { kind: 'ask_back'; question: string; options: AskOption[] }
  /** `draft`: the words read like a message to someone, which can be drafted for the seal. */
  | { kind: 'refused'; reason?: 'no_such_act' | 'other_house' | 'rules' | 'role'; line: string; href?: string; hrefTitle?: string; draft?: boolean }
  | { kind: 'unknown' }

export interface FigureCell {
  label: string
  value: number | string
  unit?: string
  currency?: string | null
  note?: string
}
export interface FigureAnswer {
  capability: string
  title: string
  status: 'read' | 'empty' | 'not_set_up' | 'could_not_read' | 'refused'
  line: string
  headline?: FigureCell
  rows: FigureCell[]
  covers?: string
  href?: string
  hrefTitle?: string
}

/** The date where the person is: "today" is theirs, not the server's. */
export function localToday(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`
}

const KINDS = ['open', 'figures', 'read', 'propose', 'ask_back', 'refused', 'unknown']

export const askRouteApi = {
  async route(text: string, page: string, signal?: AbortSignal): Promise<AskDecision> {
    const { data } = await apiClient.post<AskDecision>('/ask/route', { text, page, today: localToday() }, { signal, timeout: 8_000 })
    if (!data || !KINDS.includes(data.kind)) throw new Error('The answer came back in a shape this page cannot read.')
    return data
  },
  async figures(capability: string, params: Record<string, string | number>): Promise<FigureAnswer> {
    const { data } = await apiClient.post<FigureAnswer>('/ask/figures', { capability, params }, { timeout: 20_000 })
    if (!data || typeof data.line !== 'string' || !Array.isArray(data.rows)) throw new Error('The answer came back in a shape this page cannot read.')
    return data
  },
  async suggestions(page: string, signal?: AbortSignal): Promise<AskOption[]> {
    const { data } = await apiClient.get<{ suggestions: AskOption[] }>('/ask/capabilities', { params: { page }, signal })
    return Array.isArray(data?.suggestions) ? data.suggestions : []
  },
}

/** Only an address inside this site is ever opened. */
const inSite = (href: string) => href.startsWith('/') && !href.startsWith('//')

/** Goes to the page and says so, with a way back (`OpenedNote`). */
export function openPage(navigate: NavigateFunction, from: string, to: { href: string; said: string }): void {
  if (!inSite(to.href)) return
  navigate(to.href)
  announceOpened({ said: to.said, from, to: to.href })
}

/** The calendar's own form, filled in; the person saves it there. Encoded twice because that page decodes twice. */
export function calendarForm(params: Record<string, string | number>): string {
  const draft = { ...(params.title ? { title: params.title } : {}), ...(params.date ? { date: params.date } : {}) }
  return `/calendar?new=${encodeURIComponent(encodeURIComponent(JSON.stringify(draft)))}`
}

/** A page or a figure the model named for a question no reading fits; pressed, never opened by itself. */
export function offerOf(answer: AskReply | null): Extract<AskDecision, { kind: 'open' | 'figures' | 'propose' }> | null {
  const offer = (answer as { offer?: AskDecision } | null)?.offer
  if (offer?.kind === 'open' && inSite(offer.href)) return offer
  return offer?.kind === 'figures' || offer?.kind === 'propose' ? offer : null
}
