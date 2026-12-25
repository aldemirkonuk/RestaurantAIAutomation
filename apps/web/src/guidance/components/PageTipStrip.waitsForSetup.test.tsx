/**
 * Onboarding walk 2026-11-12: a new owner's first desk stacked four things at
 * once (the terms sheet, the theme question, the finish-setup banner and the
 * dashboard's "Take tour" tip). The tip now waits while the setup banner is
 * up, and it is counted and announced only when it is actually on screen.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { PageTipStrip } from './PageTipStrip'
import { useThemeAsk } from '../themeAsk'

const offerTip = vi.fn()
let nudgeShowing = false
let nudgeRead = 'read'

vi.mock('../usePageGuidance', () => ({
  usePageGuidance: () => ({
    showTip: true,
    pageId: 'dashboard',
    tipDef: { title: 'Your desk', body: 'What needs you today.' },
    guidance: {
      offerTip,
      completeTipViaTour: vi.fn(),
      snoozeTip: vi.fn(),
      dismissTip: vi.fn(),
    },
  }),
}))
vi.mock('../useSetupNudge', () => ({
  useSetupNudgeShowing: () => nudgeShowing,
  useSetupNudgeRead: () => nudgeRead,
}))

describe('PageTipStrip waits for the setup nudge', () => {
  beforeEach(() => {
    offerTip.mockClear()
    nudgeShowing = false
    nudgeRead = 'read'
  })

  it('shows no tip, and offers none, while the setup nudge is up', () => {
    nudgeShowing = true
    render(<PageTipStrip />)
    expect(screen.queryByRole('button', { name: 'Take tour' })).not.toBeInTheDocument()
    expect(screen.queryByText('Your desk')).not.toBeInTheDocument()
    expect(offerTip).not.toHaveBeenCalled()
  })

  it('shows the tip, and offers it once, when no setup nudge is up', () => {
    const { rerender } = render(<PageTipStrip />)
    expect(screen.getByRole('button', { name: 'Take tour' })).toBeInTheDocument()
    expect(screen.getByText('Your desk')).toBeInTheDocument()
    rerender(<PageTipStrip />)
    expect(offerTip).toHaveBeenCalledTimes(1)
    expect(offerTip).toHaveBeenCalledWith('dashboard')
  })

  it('holds its place while the setup answer is on its way, and counts nothing yet', () => {
    nudgeRead = 'reading'
    const { container } = render(<PageTipStrip />)
    expect(screen.queryByRole('button', { name: 'Take tour' })).not.toBeInTheDocument()
    expect(container.querySelector('.mdv-gs--slot')).not.toBeNull()
    expect(offerTip).not.toHaveBeenCalled()
  })

  it('comes back once the nudge is put away', () => {
    nudgeShowing = true
    const { rerender } = render(<PageTipStrip />)
    expect(screen.queryByRole('button', { name: 'Take tour' })).not.toBeInTheDocument()
    nudgeShowing = false
    rerender(<PageTipStrip />)
    expect(screen.getByRole('button', { name: 'Take tour' })).toBeInTheDocument()
    expect(offerTip).toHaveBeenCalledWith('dashboard')
  })
})

describe('the theme question is asked in the strip, not over the page', () => {
  beforeEach(() => {
    nudgeShowing = false
    nudgeRead = 'read'
    useThemeAsk.setState({ due: true, wanted: false })
  })
  afterEach(() => useThemeAsk.setState({ due: false, wanted: false }))

  it('takes the tip’s place, and only Choose opens the dialog', () => {
    render(<PageTipStrip />)
    expect(screen.queryByRole('button', { name: 'Take tour' })).not.toBeInTheDocument()
    expect(useThemeAsk.getState().wanted).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Choose' }))
    expect(useThemeAsk.getState().wanted).toBe(true)
  })

  it('Later puts it away for this load and the tip returns', () => {
    render(<PageTipStrip />)
    fireEvent.click(screen.getByRole('button', { name: 'Later' }))
    expect(useThemeAsk.getState()).toMatchObject({ due: false, wanted: false })
    expect(screen.getByRole('button', { name: 'Take tour' })).toBeInTheDocument()
  })

  it('waits behind the setup nudge', () => {
    nudgeShowing = true
    render(<PageTipStrip />)
    expect(screen.queryByRole('button', { name: 'Choose' })).not.toBeInTheDocument()
  })
})
