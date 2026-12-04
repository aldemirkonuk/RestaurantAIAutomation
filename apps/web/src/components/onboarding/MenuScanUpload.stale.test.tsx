/**
 * r111 onboarding review: when a photo cannot be opened, the failure card must
 * not offer "Send this photo again" for the photo before it.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { importMenu } = vi.hoisted(() => ({ importMenu: vi.fn() }))
vi.mock('../../services/api/menus', () => ({ importMenu, readRefusalWords: (_e: unknown, fallback: string) => fallback }))
vi.mock('../../lib/photoDataUrl', () => ({
  fileToDataUrl: async (file: File) => {
    if (file.name === 'broken.jpg') throw new Error('unreadable')
    return 'data:image/jpeg;base64,AAAA'
  },
}))

import { MenuScanUpload } from './MenuScanUpload'

const pick = (name: string) =>
  fireEvent.change(document.querySelector('input[type="file"]') as HTMLInputElement, {
    target: { files: [new File([new Uint8Array([1])], name, { type: 'image/jpeg' })] },
  })

beforeEach(() => vi.clearAllMocks())

describe('MenuScanUpload after a photo that cannot be opened', () => {
  it('offers no re-send of the earlier photo', async () => {
    importMenu.mockRejectedValue(new Error('down'))
    render(<MenuScanUpload onSuccess={vi.fn()} />)
    pick('a.jpg')
    expect(await screen.findByRole('button', { name: 'Send this photo again' })).toBeInTheDocument()
    pick('broken.jpg')
    expect(await screen.findByText('That photo could not be opened. Please choose it again.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Send this photo again' })).toBeNull()
    expect(importMenu).toHaveBeenCalledTimes(1)
  })
})
