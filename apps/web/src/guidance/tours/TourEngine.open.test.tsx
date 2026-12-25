/**
 * A step whose element sits behind a tab: the engine presses the tab as the
 * step comes up, so the ring is drawn round something a person can see.
 */
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

type Config = Record<string, (...args: unknown[]) => void> & { steps: Array<{ element: string }> }
const made = vi.hoisted(() => ({ config: null as unknown, at: 0, moves: [] as string[] }))

vi.mock('driver.js', () => ({
  driver: (config: unknown) => {
    made.config = config
    made.at = 0
    return {
      drive: () => made.moves.push('drive'),
      destroy: () => undefined,
      isActive: () => true,
      isLastStep: () => made.at === (config as Config).steps.length - 1,
      getActiveIndex: () => made.at,
      moveNext: () => void (made.at += 1),
      movePrevious: () => void (made.at -= 1),
    }
  },
}))
vi.mock('driver.js/dist/driver.css', () => ({}))
vi.mock('../analytics', () => ({ trackGuidance: vi.fn() }))
vi.mock('../announce', () => ({ announceGuidance: vi.fn(), focusTourHelpButton: vi.fn() }))

import { useTourEngine } from './TourEngine'

const pressed: string[] = []
function desk(tabs: string[]) {
  document.body.innerHTML = `
    <div data-tour="dashboard-kpis"></div>
    ${tabs.map((t) => `<button data-testid="dn-tab-${t}"></button>`).join('')}
    <section aria-label="Waiting on you"></section>
    <section aria-label="Running low"></section>
    <button data-testid="one-tap-open-sheet"></button>`
  document.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => pressed.push(b.dataset.testid!)))
}

afterEach(() => {
  document.body.innerHTML = ''
  pressed.length = 0
  made.moves.length = 0
})

const engine = () => renderHook(() => useTourEngine({ onCompleted: vi.fn(), onSkipped: vi.fn() })).result.current

describe('the dashboard tour', () => {
  it('opens each step’s tab before it moves there, both ways', async () => {
    desk(['orders', 'tasks', 'low'])
    const tours = engine()
    await act(() => tours.startTour('dashboard'))
    const config = made.config as Config
    expect(config.steps).toHaveLength(4)
    expect(pressed).toEqual([])
    const drv = {
      isLastStep: () => false,
      isActive: () => true,
      getActiveIndex: () => made.at,
      moveNext: () => void (made.at += 1),
      movePrevious: () => void (made.at -= 1),
    }
    const press = async (which: 'onNextClick' | 'onPrevClick', want: number) => {
      config[which](null, null, { driver: drv })
      await waitFor(() => expect(made.at).toBe(want))
    }
    await press('onNextClick', 1)
    await press('onNextClick', 2)
    await press('onNextClick', 3)
    expect(pressed).toEqual(['dn-tab-orders', 'dn-tab-low', 'dn-tab-tasks'])
    await press('onPrevClick', 2)
    expect(pressed[3]).toBe('dn-tab-low')
  })

  it('takes a fast double press as one step', async () => {
    desk(['orders', 'tasks', 'low'])
    const tours = engine()
    await act(() => tours.startTour('dashboard'))
    const config = made.config as Config
    const drv = {
      isLastStep: () => false,
      isActive: () => true,
      getActiveIndex: () => made.at,
      moveNext: () => void (made.at += 1),
      movePrevious: () => void (made.at -= 1),
    }
    config.onNextClick(null, null, { driver: drv })
    config.onNextClick(null, null, { driver: drv })
    await new Promise((r) => setTimeout(r, 20))
    expect(made.at).toBe(1)
    expect(pressed).toEqual(['dn-tab-orders'])
    config.onNextClick(null, null, { driver: drv })
    await waitFor(() => expect(made.at).toBe(2))
  })

  it('leaves out a step whose tab is not on the page', async () => {
    desk(['orders'])
    const tours = engine()
    await act(() => tours.startTour('dashboard'))
    expect((made.config as Config).steps.map((s) => s.element)).toEqual([
      '[data-tour="dashboard-kpis"]',
      'section[aria-label="Waiting on you"]',
    ])
  })
})
