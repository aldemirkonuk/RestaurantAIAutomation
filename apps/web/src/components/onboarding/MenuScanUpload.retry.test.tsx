/**
 * r28 onboarding gap 13: the photo box's "Retry" only cleared the message,
 * so the owner had to take the photo again with nothing said. It now sends
 * the same photo again, and the wait says "Reading your menu…".
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { importMenu } = vi.hoisted(() => ({ importMenu: vi.fn() }))
vi.mock('../../services/api/menus', () => ({ importMenu, readRefusalWords: (_e: unknown, fallback: string) => fallback }))
vi.mock('../../lib/photoDataUrl', () => ({ fileToDataUrl: async () => 'data:image/jpeg;base64,AAAA' }))

import { MenuScanUpload } from './MenuScanUpload'

const take = () =>
  fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, {
    target: { files: [new File([new Uint8Array([1])], 'menu.jpg', { type: 'image/jpeg' })] },
  })
const onSuccess = vi.fn()

beforeEach(() => vi.clearAllMocks())

describe('MenuScanUpload sends the same photo again', () => {
  it('after a refused read, "Send this photo again" sends that photo, and a read then goes on', async () => {
    importMenu
      .mockRejectedValueOnce(Object.assign(new Error('Network Error'), { response: { status: 503, data: { message: 'The reader is busy.' } } }))
      .mockResolvedValueOnce({ menuId: 'm-1', items: [] })
    render(<MenuScanUpload onSuccess={onSuccess} />)
    take()
    const again = await screen.findByRole('button', { name: 'Send this photo again' })
    fireEvent.click(again)
    await waitFor(() => expect(importMenu).toHaveBeenCalledTimes(2))
    // The reader gets bare base64 (r28 gap 12); the page keeps a data URL.
    expect(importMenu.mock.calls[0]).toEqual(['scan', { imageBase64: 'AAAA' }, expect.objectContaining({ onReading: expect.any(Function) })])
    expect(importMenu.mock.calls[1]).toEqual(['scan', { imageBase64: 'AAAA' }, expect.objectContaining({ onReading: expect.any(Function) })])
    await waitFor(() =>
      expect(onSuccess).toHaveBeenCalledWith({ menuId: 'm-1', items: [] }, { image: 'data:image/jpeg;base64,AAAA' }),
    )
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('the wait says it is reading, with no word about AI', async () => {
    let finish: (value: unknown) => void = () => undefined
    importMenu.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
    render(<MenuScanUpload onSuccess={onSuccess} />)
    take()
    expect(await screen.findByText('Reading your menu…')).toBeInTheDocument()
    expect(screen.queryByText(/AI/)).toBeNull()
    finish({ menuId: 'm-1', items: [] })
    await waitFor(() => expect(onSuccess).toHaveBeenCalled())
  })
})

describe('MenuScanUpload photo input and elapsed words', () => {
  it('the one input takes an image and lets a phone choose the camera or the library', () => {
    render(<MenuScanUpload onSuccess={onSuccess} />)
    const input = document.querySelector('input[type="file"]') as HTMLInputElement
    expect(input.getAttribute('accept')).toBe('image/*')
    // `capture` would open only the camera and hide the photo library.
    expect(input.hasAttribute('capture')).toBe(false)
    expect(screen.queryByRole('button', { name: 'Open Camera' })).toBeNull()
  })

  it('says how long the read has run only once ten seconds have passed, silently', async () => {
    vi.useFakeTimers()
    try {
      importMenu.mockReturnValueOnce(new Promise(() => undefined))
      render(<MenuScanUpload onSuccess={onSuccess} />)
      take()
      await act(async () => {})
      expect(screen.getByRole('status')).toHaveTextContent('Reading your menu…')
      expect(screen.queryByText(/10–20 seconds/)).toBeNull()
      expect(screen.queryByText(/so far/)).toBeNull()
      await act(async () => {
        vi.advanceTimersByTime(10_000)
      })
      const words = screen.getByText('10 s so far')
      expect(words.getAttribute('aria-hidden')).toBe('true')
      await act(async () => {
        vi.advanceTimersByTime(60_000)
      })
      expect(screen.getByText('1 min 10 s so far')).toBeInTheDocument()
      // Only the one status line is spoken; the elapsed words are not inside it.
      expect(screen.getByRole('status')).not.toHaveTextContent('so far')
    } finally {
      vi.useRealTimers()
    }
  })
})
