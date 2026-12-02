import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ photosToPages: vi.fn() }))
vi.mock('./menuPhotos', async (orig) => ({
  ...(await orig<typeof import('./menuPhotos')>()),
  photosToPages: h.photosToPages,
}))
import { readDroppedMenu } from './menuDrop'

const file = (name: string, type: string, bytes = 10) =>
  new File([new Uint8Array(bytes)], name, { type })

beforeEach(() => {
  h.photosToPages.mockReset()
  h.photosToPages.mockImplementation(async (files: File[]) => files.map((f) => `page:${f.name}`))
})

describe('the first-menu drop zone (r105 g4)', () => {
  it('a PDF routes to the file reader with the file in hand, not dropped', async () => {
    const pdf = file('menu.pdf', 'application/pdf')
    const out = await readDroppedMenu([pdf])
    expect(out).toEqual({ kind: 'files', files: [pdf] })
    expect(h.photosToPages).not.toHaveBeenCalled()
  })

  it('three photos all go to the file reader, in the order dropped, none dropped', async () => {
    const a = file('a.jpg', 'image/jpeg')
    const b = file('b.jpg', 'image/jpeg')
    const c = file('c.jpg', 'image/jpeg')
    const out = await readDroppedMenu([a, b, c])
    expect(out).toEqual({ kind: 'files', files: [a, b, c] })
    expect(h.photosToPages).not.toHaveBeenCalled()
  })

  it('one photo is read at once, as the page drawn for it', async () => {
    const a = file('a.jpg', 'image/jpeg')
    const out = await readDroppedMenu([a])
    expect(h.photosToPages).toHaveBeenCalledWith([a])
    expect(out).toEqual({ kind: 'pages', pages: ['page:a.jpg'] })
  })

  // The merged tree (#2076 x the r28 gap-11/12 chain): a browser that cannot draw is not a reason to refuse
  // the one photo; the chain's fitPhotoForReading sends it as it came, and so does this.
  it('one photo the browser cannot draw is sent as it came, not refused', async () => {
    h.photosToPages.mockRejectedValue(new Error('URL.createObjectURL is not a function'))
    const out = await readDroppedMenu([new File(['abc'], 'a.jpg', { type: 'image/jpeg' })])
    expect(out).toEqual({ kind: 'pages', pages: [btoa('abc')] })
  })

  it('a photo and a PDF together go to the file reader, none dropped', async () => {
    const photo = file('p.jpg', 'image/jpeg')
    const pdf = file('m.pdf', 'application/pdf')
    const out = await readDroppedMenu([photo, pdf])
    expect(out).toEqual({ kind: 'files', files: [photo, pdf] })
  })

  it('a large phone photo is redrawn, never sent raw', async () => {
    const big = file('IMG_1.jpg', 'image/jpeg', 14 * 1024 * 1024)
    const out = await readDroppedMenu([big])
    expect(h.photosToPages).toHaveBeenCalledWith([big])
    expect(out).toEqual({ kind: 'pages', pages: ['page:IMG_1.jpg'] })
  })

  it('a photo that cannot be opened is refused in the words of the error', async () => {
    h.photosToPages.mockRejectedValue(new Error('x.heic could not be opened in this browser.'))
    const out = await readDroppedMenu([file('x.heic', 'image/heic')])
    expect(out).toEqual({ kind: 'refused', words: 'x.heic could not be opened in this browser.' })
  })

  it('a file that is not a menu is refused with a sentence', async () => {
    const out = await readDroppedMenu([file('notes.exe', 'application/x-msdownload')])
    expect(out.kind).toBe('refused')
    expect((out as { words: string }).words.length).toBeGreaterThan(0)
  })
})
