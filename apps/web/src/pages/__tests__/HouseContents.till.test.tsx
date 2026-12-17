/** r109 onboarding g3: /house brings the till's last 90 days, and says stock was not moved. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ importTillHistory: vi.fn(), getHistoryParProposals: vi.fn(), role: 'owner' as string }))
// r114 onboarding-r114-g1: the owner's till row also asks whether the till has a key.
vi.mock('../../services/api/posHub', () => ({
  importTillHistory: h.importTillHistory,
  getHistoryParProposals: h.getHistoryParProposals,
  getTillKey: vi.fn().mockResolvedValue({ exists: false, provider: null, createdAt: null, rotatedAt: null }),
  mintTillKey: vi.fn(),
  getPosStatus: vi.fn(),
  tillWebhookUrl: (path: string) => path,
}))
vi.mock('../../services/api/documents', () => ({ documentsApi: { upload: vi.fn(), list: vi.fn().mockResolvedValue([]) } }))
vi.mock('../../services/api/arrival', () => ({ skipFolio: vi.fn(), readEvidenceRecorded: vi.fn().mockResolvedValue(false) }))
vi.mock('../../services/api/vendors', () => ({ addCustomProvider: vi.fn() }))
vi.mock('../../services/api/menus', () => ({ getOnboardingProgress: vi.fn().mockResolvedValue({ vendor_added: true }) }))
vi.mock('../../services/api/settings', () => ({ settingsApi: { houseCurrency: vi.fn().mockResolvedValue(null) } }))
vi.mock('../../components/brand/BrandMark', () => ({ BrandMark: () => <span>Mudavym</span> }))
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { role: h.role, restaurantId: 'h1' } }) }))

import HouseContents from '../HouseContents'

const CSV = 'Date,Item,Qty,Net Sales\n2026-11-20,Meze,3,30\n'
const exportFile = (body = CSV) => new File([body], 'item-sales.csv', { type: 'text/csv' })
// The page holds its rows until the setup read lands (#2354), so a test starts
// from the settled page: wait for the closing link, which shows with the rows.
const page = async () => {
  const view = render(<MemoryRouter><HouseContents /></MemoryRouter>)
  await screen.findAllByRole('link', { name: 'Go to the desk' })
  return view
}
const drop = (file: File) => fireEvent.change(screen.getByLabelText("Your till's item sales export"), { target: { files: [file] } })
const answer = (over: Record<string, unknown> = {}) => ({
  daysRead: 2,
  salesSaved: 4,
  rowsRead: 6,
  refused: [],
  refusedCount: 0,
  netDropped: false,
  stockMoved: false,
  fileRefused: null,
  errors: [],
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
  h.role = 'owner'
  h.importTillHistory.mockResolvedValue(answer())
  h.getHistoryParProposals.mockResolvedValue({ days: 0, firstDay: null, lastDay: null, said: '', proposals: [], unmapped: [], noFigure: [] })
})

describe("/house: the till's last 90 days", () => {
  it('sends the export as text for the session house and says the days, and that stock was not moved', async () => {
    await page()
    drop(exportFile())
    expect(await screen.findByText('2 days read; stock was not moved.')).toBeInTheDocument()
    expect(h.importTillHistory).toHaveBeenCalledWith('h1', CSV)
    expect(screen.getByText(/Stock is not moved|stock was not moved/)).toBeInTheDocument()
  })

  it('names the refused rows, five at most, and counts the rest', async () => {
    const refused = Array.from({ length: 7 }, (_, i) => `2026-11-2${i} Meze: not read, the quantity is 0 or less (a refund or a void)`)
    h.importTillHistory.mockResolvedValue(answer({ refused, refusedCount: 9 }))
    await page()
    drop(exportFile())
    const list = await screen.findByTestId('house-till-refused')
    expect(list).toHaveTextContent('9 rows were not read:')
    expect(list.querySelectorAll('li')).toHaveLength(5)
    expect(list).toHaveTextContent('and 4 more.')
  })

  it('says the money was left out when the house has none', async () => {
    h.importTillHistory.mockResolvedValue(answer({ netDropped: true, daysRead: 1 }))
    await page()
    drop(exportFile())
    expect(await screen.findByText('1 day read; stock was not moved.')).toBeInTheDocument()
    expect(screen.getByText(/The money was left out/)).toBeInTheDocument()
  })

  it("a file the gateway refuses whole says the gateway's words and keeps the drop", async () => {
    h.importTillHistory.mockResolvedValue(answer({ fileRefused: 'The file is over 5 MB.' }))
    await page()
    drop(exportFile())
    expect(await screen.findByRole('alert')).toHaveTextContent('The file is over 5 MB.')
    expect(screen.getByLabelText("Your till's item sales export")).toBeInTheDocument()
  })

  it('over 5 MB is refused before anything is sent', async () => {
    await page()
    const big = exportFile()
    Object.defineProperty(big, 'size', { value: 5 * 1024 * 1024 + 1 })
    drop(big)
    expect(await screen.findByRole('alert')).toHaveTextContent('over 5 MB')
    expect(h.importTillHistory).not.toHaveBeenCalled()
  })

  it('a 403 says who may do it', async () => {
    h.importTillHistory.mockRejectedValue(Object.assign(new Error('no'), { response: { status: 403 } }))
    await page()
    drop(exportFile())
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Only an owner or a manager can bring the till's sales in."))
  })

  it('staff are not offered the row', async () => {
    h.role = 'staff'
    await page()
    expect(screen.queryByTestId('house-till-history')).not.toBeInTheDocument()
  })

  it('the drop control is at least 44 px', async () => {
    await page()
    expect(screen.getByLabelText("Your till's item sales export").closest('label')).toHaveClass('min-h-11')
  })

  it("after one month is read the drop stays, so month two can be sent", async () => {
    h.importTillHistory
      .mockResolvedValueOnce(answer({ daysRead: 2 }))
      .mockResolvedValueOnce(answer({ daysRead: 3 }))
    await page()
    drop(exportFile('Date,Item,Qty\n2026-10-20,Meze,3\n'))
    expect(await screen.findByText('2 days read; stock was not moved.')).toBeInTheDocument()
    expect(screen.getByText('Send another export (one month at a time).')).toBeInTheDocument()
    drop(exportFile('Date,Item,Qty\n2026-11-20,Meze,3\n'))
    expect(await screen.findByText('3 days read; stock was not moved.')).toBeInTheDocument()
    expect(h.importTillHistory).toHaveBeenCalledTimes(2)
  })

  it('the picker is emptied after a pick, so the same file can be chosen again', async () => {
    await page()
    const input = screen.getByLabelText("Your till's item sales export") as HTMLInputElement
    const reset = vi.fn()
    Object.defineProperty(input, 'value', { configurable: true, get: () => 'C:\\fakepath\\item-sales.csv', set: reset })
    const big = exportFile()
    Object.defineProperty(big, 'size', { value: 5 * 1024 * 1024 + 1 })
    // A file refused on size is never sent, so the control stays mounted with the file still in it.
    fireEvent.change(input, { target: { files: [big] } })
    expect(await screen.findByRole('alert')).toHaveTextContent('over 5 MB')
    expect(reset).toHaveBeenCalledWith('')
  })

  it("names the rows whose money was in another currency, and that the quantity was kept", async () => {
    h.importTillHistory.mockResolvedValue(
      answer({ netForeignCount: 2, netForeign: ['2026-11-20 House Red: the net sales is written in $, not the house\'s EUR, so the money was left out and the quantity kept'] }),
    )
    await page()
    drop(exportFile())
    const note = await screen.findByTestId('house-till-foreign')
    expect(note).toHaveTextContent('left out of 2 rows')
    expect(note).toHaveTextContent('House Red')
  })
  it('says which days the till\'s own checks already hold, so "2 days read" is not the whole answer', async () => {
    const said = '1 day already holds the till\'s own checks, so its history was not brought in: 2026-11-21.'
    h.importTillHistory.mockResolvedValue(
      answer({ daysRead: 2, daysHeldByChecks: ['2026-11-21'], daysHeldByChecksCount: 1, daysHeldByChecksSaid: said }),
    )
    await page()
    drop(exportFile())
    expect(await screen.findByTestId('house-till-held')).toHaveTextContent(said)
  })

  it('draws no held-days line when none is held', async () => {
    h.importTillHistory.mockResolvedValue(answer({ daysRead: 2, daysHeldByChecksSaid: null }))
    await page()
    drop(exportFile())
    await screen.findByText(/2 days read/)
    expect(screen.queryByTestId('house-till-held')).toBeNull()
  })
})
