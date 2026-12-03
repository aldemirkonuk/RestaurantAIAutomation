/** r112 onboarding g5: the till row promises nothing for the counts, since no reader of the kept days exists yet. Retire when g1 merges (it says 'for your pars'). */
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ importTillHistory: vi.fn() }))
vi.mock('../../services/api/posHub', () => ({ importTillHistory: h.importTillHistory }))

import { TillHistory } from './TillHistory'

beforeEach(() => {
  h.importTillHistory.mockResolvedValue({
    daysRead: 2, salesSaved: 4, rowsRead: 6, refused: [], refusedCount: 0,
    netDropped: false, stockMoved: false, fileRefused: null, errors: [],
  })
})

describe('TillHistory words', () => {
  it('calls the row kept for later, never for your counts', () => {
    render(<TillHistory houseId="h1" />)
    expect(screen.getByText('Optional · kept for later')).toBeInTheDocument()
    expect(screen.queryByText(/for your counts/)).toBeNull()
  })

  it('says nothing uses the days yet once they are read', async () => {
    render(<TillHistory houseId="h1" />)
    fireEvent.change(screen.getByLabelText("Your till's item sales export"), {
      target: { files: [new File(['Date,Item\n'], 'a.csv', { type: 'text/csv' })] },
    })
    expect(await screen.findByText('Nothing uses these days yet.')).toBeInTheDocument()
    expect(screen.getByText('2 days read; stock was not moved.')).toBeInTheDocument()
  })
})
