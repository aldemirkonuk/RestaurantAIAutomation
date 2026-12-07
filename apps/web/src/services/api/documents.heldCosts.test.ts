/**
 * `heldCosts` — an answer that is not the held-cost shape is a failed read.
 *
 * The receipts page renders the note inside the paper it is sealing; an answer
 * without `held` once reached it as data and `held.length` took the whole page
 * down (Test E2E, receipts-seal-focus). It must reject instead, so the note
 * says the read failed and the paper stays sealable.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { documentsApi } from './documents'
import { apiClient } from './client'

vi.mock('./client', async () => {
  const actual = await vi.importActual<typeof import('./client')>('./client')
  return { ...actual, apiClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() } }
})

const http = vi.mocked(apiClient) as unknown as { get: ReturnType<typeof vi.fn> }

beforeEach(() => {
  http.get.mockReset()
})

describe('documentsApi.heldCosts', () => {
  it('hands back a well-formed answer as it came', async () => {
    const body = {
      taxBasisKnown: false,
      held: [{ deliveryId: 'dv1', inventoryId: 'i1', why: 'Tax basis unknown.', cause: 'tax_basis' }],
    }
    http.get.mockResolvedValue({ data: body })
    await expect(documentsApi.heldCosts('d1')).resolves.toEqual(body)
    expect(http.get).toHaveBeenCalledWith('/procurement/documents/d1/held-costs')
  })

  it.each([
    ['a list answer of another shape', { items: [] }],
    ['no body', null],
    ['a held list with no tax word', { held: [] }],
    ['a tax word with no list', { taxBasisKnown: true }],
  ])('rejects %s rather than reporting nothing held', async (_label, body) => {
    http.get.mockResolvedValue({ data: body })
    await expect(documentsApi.heldCosts('d1')).rejects.toThrow(/could not be read/)
  })
})
