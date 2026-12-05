/** r111 menu-r111-6: the client of POST /menus/import-url (#2580/#2581), rebuilt from #2252's web half. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./client', () => ({
  apiClient: { post: vi.fn(), get: vi.fn() },
  getActiveRestaurantId: vi.fn(() => 'rest-from-store'),
}))

import { apiClient } from './client'
import { importMenuFromUrl, LINK_NOT_READ } from './menus'

const post = apiClient.post as ReturnType<typeof vi.fn>
const get = apiClient.get as ReturnType<typeof vi.fn>

beforeEach(() => {
  post.mockReset()
  get.mockReset()
})
afterEach(() => vi.useRealTimers())

describe('importMenuFromUrl', () => {
  it('sends the link only: the house and the person are the session\'s on the gateway', async () => {
    post.mockResolvedValue({ data: { menuId: 'm1', itemsExtracted: 3, submissionsCreated: 0, items: [] } })
    const r = await importMenuFromUrl('https://meyhane.com.tr/')
    expect(post).toHaveBeenCalledWith('/menus/import-url', { url: 'https://meyhane.com.tr/' })
    expect(r.itemsExtracted).toBe(3)
  })

  it('a read that goes on in the background is told and waited on as a scan is', async () => {
    vi.useFakeTimers()
    post.mockResolvedValue({ data: { menuId: 'm2', reading: true, itemsExtracted: 0, submissionsCreated: 0, items: [] } })
    get.mockResolvedValue({ data: { state: 'done', reply: { menuId: 'm2', itemsExtracted: 7, submissionsCreated: 0, items: [] } } })
    const onReading = vi.fn()
    const pending = importMenuFromUrl('https://meyhane.com.tr/menu.pdf', { onReading })
    await vi.advanceTimersByTimeAsync(1500)
    const r = await pending
    expect(onReading).toHaveBeenCalledWith('m2')
    expect(get).toHaveBeenCalledWith('/menu-versions/m2/read')
    expect(r.itemsExtracted).toBe(7)
  })

  it('the fence\'s refusal is kept as the gateway wrote it', async () => {
    const refusal = { response: { status: 422, data: { message: 'That page shows no text to read. Send a photo or the PDF.' } } }
    post.mockRejectedValue(refusal)
    await expect(importMenuFromUrl('https://x.example/')).rejects.toBe(refusal)
  })

  it.each([404, 405, 500, 503])('a %i is never said in the router\'s or the fault\'s words', async (status) => {
    post.mockRejectedValue({ response: { status, data: { message: 'Cannot POST /api/v1/menus/import-url' } } })
    const err = await importMenuFromUrl('https://x.example/').catch((e: unknown) => e)
    expect((err as Error).message).toBe(LINK_NOT_READ)
    expect((err as { response?: unknown }).response).toBeUndefined()
  })
})
