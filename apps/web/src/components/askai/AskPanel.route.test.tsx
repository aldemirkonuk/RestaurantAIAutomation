/** A typed request the gateway decides by code: what the panel does with each decision. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { AuthContext } from '../../contexts/AuthContext'
import { askApi, type AskFolio } from '../../services/api/ask'
import { listCandidates, listOpenProposals, proposeAction } from '../../services/api/askAi'
import { OpenedNote } from '../command/OpenedNote'
import { AskPanel } from './AskPanel'
import { askRouteApi, calendarForm, offerOf, type AskDecision } from './ask-route'
import { openAskAi } from './events'
import { figureText } from './RoutedAnswer'
import { useAskPanel } from './useAskPanel'

vi.mock('../../services/api/askAi', async () => ({
  ...(await vi.importActual<object>('../../services/api/askAi')),
  proposeAction: vi.fn(),
  listOpenProposals: vi.fn(),
  listCandidates: vi.fn(),
}))
vi.mock('../../services/api/ask', async () => {
  const actual = await vi.importActual<typeof import('../../services/api/ask')>('../../services/api/ask')
  return { ...actual, askApi: { ...actual.askApi, submit: vi.fn(), folio: vi.fn() } }
})
vi.mock('./ask-route', async () => {
  const actual = await vi.importActual<typeof import('./ask-route')>('./ask-route')
  return { ...actual, askRouteApi: { route: vi.fn(), figures: vi.fn(), suggestions: vi.fn() } }
})
vi.mock('../../hooks/useUserPreferences', () => ({
  useUserPreferences: () => ({ preferences: {}, isPlaceholderData: false, updatePreferences: vi.fn() }),
}))

const route = vi.mocked(askRouteApi.route)
const figures = vi.mocked(askRouteApi.figures)
const submit = vi.mocked(askApi.submit)
const propose = vi.mocked(proposeAction)

const saved = (over: Partial<AskFolio> = {}) =>
  ({ id: 'f-1', origin: 'panel', utterance: 'x', status: 'complete', reading_args: {}, answer: { kind: 'model_knowledge', sourceLabel: 'x', text: 'Twelve.' }, created_at: '2026-09-26T10:00:00Z', ...over }) as AskFolio

function Where() {
  const l = useLocation()
  return <p data-testid="where">{`${l.pathname}${l.search}`}</p>
}
function House({ placement }: { placement: 'docked' | 'overlay' }) {
  const ask = useAskPanel()
  return (
    <>
      <AskPanel placement={placement} open={ask.open} onClose={ask.close} followUp={ask.followUp} onDropFollowUp={ask.dropFollowUp} session={ask.session} />
      <OpenedNote />
      <Where />
    </>
  )
}
function mount(placement: 'docked' | 'overlay' = 'docked') {
  render(
    <AuthContext.Provider value={{ activeRole: 'owner', activeRestaurantId: 'r-1', user: { userId: 'u-1' } } as never}>
      <MemoryRouter initialEntries={['/orders?station=pending']}>
        <House placement={placement} />
      </MemoryRouter>
    </AuthContext.Provider>,
  )
  act(() => openAskAi())
}
const box = () => screen.getByLabelText(/your question for the books/i)
const where = () => screen.getByTestId('where').textContent
const say = async (words: string, decision: AskDecision | Error) => {
  if (decision instanceof Error) route.mockRejectedValue(decision)
  else route.mockResolvedValue(decision)
  await userEvent.type(box(), `${words}{Enter}`)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(listOpenProposals).mockResolvedValue([])
  vi.mocked(listCandidates).mockResolvedValue({ inventory: [], providers: [], orders: [] } as never)
  vi.mocked(askRouteApi.suggestions).mockResolvedValue([])
  submit.mockResolvedValue(saved())
})

const OPEN: AskDecision = { kind: 'open', capability: 'view.reports', title: 'Reports', href: '/reports?days=7', said: 'Opened Reports: last 7 days.' }

describe('a page', () => {
  it('opens at once, says what it opened, and goes back; no model is asked', async () => {
    mount()
    await say('reports for last week', OPEN)
    await waitFor(() => expect(where()).toBe('/reports?days=7'))
    expect(screen.getByTestId('opened-note')).toHaveTextContent('Opened Reports: last 7 days.')
    expect(submit).not.toHaveBeenCalled()
    expect(propose).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(where()).toBe('/orders?station=pending')
    expect(screen.queryByTestId('opened-note')).toBeNull()
  })

  it('a panel lying over the page closes; a docked one stays', async () => {
    mount('overlay')
    await say('reports', OPEN)
    await waitFor(() => expect(screen.queryByLabelText(/your question for the books/i)).toBeNull())
    expect(where()).toBe('/reports?days=7')
  })

  it('never leaves the site', async () => {
    mount()
    await say('reports', { ...OPEN, href: '//evil.example/x' } as AskDecision)
    await waitFor(() => expect(box()).toBeEnabled())
    expect(where()).toBe('/orders?station=pending')
  })

  it('is not opened after the person closed the panel', async () => {
    let answer!: (d: AskDecision) => void
    route.mockReturnValue(new Promise((r) => (answer = r)))
    mount()
    await userEvent.type(box(), 'reports{Enter}')
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    await act(async () => answer(OPEN))
    expect(where()).toBe('/orders?station=pending')
  })
})

describe('a figure', () => {
  const ASK: AskDecision = { kind: 'figures', capability: 'figures.sales', title: 'Sales', params: { days: 7 } }
  it('is read and shown with what it covers and where it is on the site', async () => {
    figures.mockResolvedValue({ capability: 'figures.sales', title: 'Sales', status: 'read', line: 'What the till took.', headline: { label: 'Sales', value: 1200, unit: 'money', currency: 'EUR' }, rows: [{ label: 'Checks', value: 40 }], covers: '19 to 25 December', href: '/reports?days=7', hrefTitle: 'Reports' })
    mount()
    await say('sales last 7 days', ASK)
    const card = await screen.findByTestId('ask-routed')
    expect(card).toHaveTextContent(/1[.,]200/)
    expect(card).toHaveTextContent('19 to 25 December')
    expect(screen.getByRole('link', { name: 'Open Reports' })).toHaveAttribute('href', '/reports?days=7')
    expect(figures).toHaveBeenCalledWith('figures.sales', { days: 7 })
    expect(submit).not.toHaveBeenCalled()
  })

  it('that could not be read says so, with no number', async () => {
    figures.mockRejectedValue(new Error('down'))
    mount()
    await say('sales last 7 days', ASK)
    expect(await screen.findByRole('alert')).toHaveTextContent(/Sales could not be read/)
  })

  it('without a currency is printed bare, and says so', () => {
    expect(figureText({ label: 'x', value: 5, unit: 'money', currency: null })).toBe('5 (no currency set)')
  })
})

describe('the rest', () => {
  it('a known reading is read by name, so no model picks it', async () => {
    mount()
    await say('late deliveries', { kind: 'read', capability: 'read.orders.late_deliveries', title: 'Late', readingId: 'orders.late_deliveries', version: 1, args: { from: '2026-11-25', to: '2026-12-24' } })
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1))
    expect(submit.mock.calls[0][0]).toMatchObject({ readingId: 'orders.late_deliveries', readingVersion: 1, args: { from: '2026-11-25', to: '2026-12-24' } })
  })

  it('an order is drafted for the seal, and the mode the person picked stays', async () => {
    propose.mockResolvedValue({ proposed: false, reason: 'Which vendor?' })
    mount()
    await say('order 12 gin', { kind: 'propose', capability: 'propose.reorder', title: 'Order stock', params: { item: 'gin' } })
    await waitFor(() => expect(propose).toHaveBeenCalledTimes(1))
    expect(await screen.findByTestId('askai-refusal')).toHaveTextContent('Which vendor?')
    expect(screen.getByRole('radio', { name: /ask the books/i })).toHaveAttribute('aria-checked', 'true')
  })

  it('a calendar entry opens filled in, for the person to save', async () => {
    mount()
    await say('add a tasting on 14 January', { kind: 'propose', capability: 'propose.calendar_event', title: 'Add', params: { title: '50% off tasting', date: '2027-01-14' } })
    await waitFor(() => expect(where()).toMatch(/^\/calendar\?new=/))
    const raw = new URLSearchParams(where()!.split('?')[1]).get('new')!
    // The calendar page decodes what it is given once more.
    expect(JSON.parse(decodeURIComponent(raw))).toEqual({ title: '50% off tasting', date: '2027-01-14' })
    expect(calendarForm({})).toMatch(/^\/calendar\?new=/)
  })

  it('an unclear request is asked back; a choice is one press, and the books are still there', async () => {
    mount()
    await say('stock', { kind: 'ask_back', question: 'Which of these?', options: [{ capability: 'view.inventory', title: 'Inventory', text: 'open inventory' }] })
    expect(await screen.findByText('Which of these?')).toBeInTheDocument()
    expect(submit).not.toHaveBeenCalled()
    route.mockResolvedValue(OPEN)
    await userEvent.click(screen.getByRole('button', { name: 'Inventory' }))
    await waitFor(() => expect(route).toHaveBeenLastCalledWith('open inventory', '/orders?station=pending'))
  })

  it('a refusal is shown with where to do it, and nothing is sent on', async () => {
    mount()
    await say('approve all orders', { kind: 'refused', line: 'Nothing was changed.', href: '/orders', hrefTitle: 'Orders' })
    expect(await screen.findByTestId('ask-routed')).toHaveTextContent('Nothing was changed.')
    expect(submit).not.toHaveBeenCalled()
    expect(propose).not.toHaveBeenCalled()
  })

  it('a request read as a command can still be asked, or drafted for the seal, by a press', async () => {
    propose.mockResolvedValue({ proposed: false, reason: 'Which order?' })
    mount()
    await say('send Metro an email about the fish', { kind: 'refused', reason: 'no_such_act', line: 'Nothing was changed.', draft: true })
    await userEvent.click(await screen.findByRole('button', { name: 'Draft it for a seal' }))
    await waitFor(() => expect(propose).toHaveBeenCalledTimes(1))
    expect(propose.mock.calls[0][0]).toMatch(/^send Metro an email about the fish/)
    expect(submit).not.toHaveBeenCalled()

    await userEvent.clear(box())
    await say('approve the lot?', { kind: 'refused', reason: 'no_such_act', line: 'Nothing was changed.' })
    await screen.findByText('Nothing was changed.')
    expect(screen.queryByRole('button', { name: 'Draft it for a seal' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Ask the books' }))
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1))
    expect(submit.mock.calls[0][0].utterance).toBe('approve the lot?')
  })

  it('in Propose mode a refused command can always be drafted', async () => {
    mount()
    await userEvent.click(screen.getByRole('radio', { name: /propose an action/i }))
    route.mockResolvedValue({ kind: 'refused', reason: 'no_such_act', line: 'Nothing was changed.' })
    await userEvent.type(screen.getByLabelText(/the action to propose/i), 'cancel the order{Enter}')
    expect(await screen.findByRole('button', { name: 'Draft it for a seal' })).toBeInTheDocument()
  })

  it('a refusal by role has no way round it', async () => {
    mount()
    await say('sales yesterday', { kind: 'refused', reason: 'role', line: 'Not for your role.' })
    await screen.findByText('Not for your role.')
    expect(screen.queryByRole('button', { name: 'Ask the books' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Draft it for a seal' })).toBeNull()
  })

  it('words handed over to be drafted are drafted, not read again', async () => {
    propose.mockResolvedValue({ proposed: false, reason: 'Which order?' })
    mount()
    act(() => openAskAi({ ask: 'send Metro a note', draft: true }))
    await waitFor(() => expect(propose).toHaveBeenCalledTimes(1))
    expect(route).not.toHaveBeenCalled()
  })

  it('words it does not know, or a gateway that does not answer, go to the books as before', async () => {
    mount()
    await say('why is the sky blue', new Error('404'))
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1))
    expect(submit.mock.calls[0][0].utterance).toBe('why is the sky blue')
  })

  it('words typed elsewhere are asked once, in the open panel', async () => {
    route.mockResolvedValue(OPEN)
    mount()
    act(() => openAskAi({ ask: 'reports' }))
    await waitFor(() => expect(where()).toBe('/reports?days=7'))
    expect(route).toHaveBeenCalledTimes(1)
  })

  it('suggests what this page is for, and one press asks it', async () => {
    vi.mocked(askRouteApi.suggestions).mockResolvedValue([{ capability: 'view.reports', title: 'Reports', text: 'reports for last week' }])
    route.mockResolvedValue(OPEN)
    mount()
    await userEvent.click(await screen.findByRole('button', { name: /reports for last week/ }))
    await waitFor(() => expect(where()).toBe('/reports?days=7'))
  })

  it('an offer the model named waits for a press', async () => {
    submit.mockResolvedValue(saved({ answer: { kind: 'no_reading_matched', reason: 'no_matching_question', offer: OPEN } as never }))
    mount()
    await say('how did we do', { kind: 'unknown' })
    const offer = await screen.findByTestId('askpanel-offer')
    expect(where()).toBe('/orders?station=pending')
    await userEvent.click(offer)
    await waitFor(() => expect(where()).toBe('/reports?days=7'))
    expect(offerOf({ kind: 'not_built', reason: 'x', offer: { ...OPEN, href: 'https://evil.example' } } as never)).toBeNull()
  })
})
