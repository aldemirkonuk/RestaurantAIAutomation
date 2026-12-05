/**
 * r111 onboarding walk finding 4: a failed menu-photo read said its words in
 * a ~90 px column beside the retry, told a screen reader nothing, left focus
 * on the Drop button, and sat above a second indigo capture card. The failure
 * is now an alert with focus on it, the retry sits under it, and the one
 * capture panel is drawn in the spread's own classes.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { importMenu } = vi.hoisted(() => ({ importMenu: vi.fn() }))
vi.mock('../../services/api/menus', () => ({ importMenu, readRefusalWords: (_e: unknown, fallback: string) => fallback }))

import { MenuScanUpload } from './MenuScanUpload'

// A tiny PNG file stands in for the chosen photo; the real CameraCapture reads it.
const photo = () => new File([new Uint8Array([1, 2, 3])], 'menu.png', { type: 'image/png' })

beforeEach(() => vi.clearAllMocks())

describe('MenuScanUpload after a failed read', () => {
  async function fail() {
    importMenu.mockRejectedValue(new Error('down'))
    const { container } = render(<MenuScanUpload onSuccess={vi.fn()} />)
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [photo()] } })
    return screen.findByRole('alert')
  }

  it('says the failure as an alert and puts focus on it', async () => {
    const alert = await fail()
    expect(alert).toHaveTextContent('The menu was not read. Please try again.')
    await waitFor(() => expect(document.activeElement).toBe(alert))
  })

  it('stacks the retry under the words, not beside them', async () => {
    const alert = await fail()
    const again = await screen.findByRole('button', { name: 'Send this photo again' })
    expect(alert.parentElement).toBe(again.parentElement)
    expect(alert.parentElement?.className).not.toMatch(/\bflex\b/)
    expect(again.className).toContain('mdv-spread-textlink')
  })

  it('draws one photo button, in the spread classes, with no indigo and no animated scale', async () => {
    await fail()
    expect(screen.getAllByRole('button', { name: 'Take or choose a photo' })).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Open Camera' })).toBeNull()
    expect(document.body.innerHTML).not.toMatch(/indigo|transition-all|active:scale|min-h-\[400px\]/)
  })
})
