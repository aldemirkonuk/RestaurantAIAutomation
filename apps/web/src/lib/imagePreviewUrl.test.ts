import { afterEach, describe, expect, it, vi } from 'vitest'
import { imagePreviewUrl } from './imagePreviewUrl'

const realCreate = URL.createObjectURL
const realRevoke = URL.revokeObjectURL
afterEach(() => {
  URL.createObjectURL = realCreate
  URL.revokeObjectURL = realRevoke
})

const photo = () => new File(['x'], 'menu.jpg', { type: 'image/jpeg' })

describe('imagePreviewUrl: only a blob address reaches an <img src>', () => {
  it('gives the blob address the browser minted for an image', () => {
    URL.createObjectURL = vi.fn(() => 'blob:http://localhost/1')
    expect(imagePreviewUrl(photo())).toBe('blob:http://localhost/1')
  })

  it('gives nothing, and frees it, for an address of any other scheme', () => {
    URL.createObjectURL = vi.fn(() => 'javascript:alert(1)')
    URL.revokeObjectURL = vi.fn()
    expect(imagePreviewUrl(photo())).toBeNull()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('javascript:alert(1)')
  })

  it('gives nothing, and frees it, for a blob address that would need escaping', () => {
    const odd = 'blob:http://localhost/"><img src=x onerror=alert(1)>'
    URL.createObjectURL = vi.fn(() => odd)
    URL.revokeObjectURL = vi.fn()
    expect(imagePreviewUrl(photo())).toBeNull()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(odd)
  })

  it('hands back the minted address unchanged, so the caller revokes what was minted', () => {
    const minted = 'blob:http://localhost:5173/3f2b8c1e-9d4a-4b7e-8f1a-2c6d5e4f3a2b'
    URL.createObjectURL = vi.fn(() => minted)
    expect(imagePreviewUrl(photo())).toBe(minted)
  })

  it('gives nothing for a file that is not an image', () => {
    URL.createObjectURL = vi.fn(() => 'blob:http://localhost/2')
    expect(imagePreviewUrl(new File(['%PDF'], 'menu.pdf', { type: 'application/pdf' }))).toBeNull()
    expect(URL.createObjectURL).not.toHaveBeenCalled()
  })
})
