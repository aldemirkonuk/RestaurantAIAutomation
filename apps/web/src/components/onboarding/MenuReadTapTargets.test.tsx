/**
 * r112 onboarding-6: the two small taps on the menu step are 44 px tall at 375
 * (WALK r111: "Change file" measured 64x16, the website label row 204x14) and
 * the rows they sit in keep the height they always had. jsdom has no layout, so
 * this pins the classes and margins that make that so; the pixels were measured
 * in a browser (BUILD-onboarding-fix-r112.md).
 */
import { render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../services/api/menus', () => ({
  importMenu: vi.fn(),
  readRefusalWords: (_e: unknown, fallback: string) => fallback,
}))

import { MenuCsvUpload } from './MenuCsvUpload'
import { MenuFromWebsite } from './MenuFromWebsite'

describe('menu step taps', () => {
  it('Change file is a 44 px tap that gives the room back', async () => {
    const pdf = new File(['%PDF-1.4'], 'menu.pdf', { type: 'application/pdf' })
    render(<MenuCsvUpload onSuccess={vi.fn()} droppedFiles={[pdf]} />)
    const change = await waitFor(() => screen.getByText('Change file'))
    expect(change.className).toContain('min-h-11')
    expect(change.className).toContain('-my-3.5')
  })

  it('the website label is a 44 px tap that keeps its room, whatever its line height', () => {
    render(<MenuFromWebsite website={null} onSuccess={vi.fn()} />)
    const label = screen.getByText('Or the menu on your website')
    const pad = parseInt(label.style.paddingTop, 10)
    // text + 2 x 15 >= 44 for any line of 14 px or more
    expect(pad).toBeGreaterThanOrEqual(15)
    expect(label.style.paddingBottom).toBe(label.style.paddingTop)
    // the margin before was 10 px (endpaper.css); what padding adds, margin takes back
    expect(parseInt(label.style.marginTop, 10)).toBe(10 - pad)
    expect(parseInt(label.style.marginBottom, 10)).toBe(-pad)
  })
})
