import { beforeEach, describe, expect, it, vi } from 'vitest'

const post = vi.hoisted(() => vi.fn())
vi.mock('../services/api/inventory', () => ({ bulkCreateInventoryItems: post }))

import { newBatchId, persistBatchToInventory } from './menuScannerPersistence'

const keys = (call: number) => post.mock.calls[call][0].items.map((i: any) => i.idempotencyKey)

beforeEach(() => {
  post.mockReset()
  post.mockResolvedValue({ results: [] })
})

describe('persistBatchToInventory keys each line, so a retry books it once', () => {
  it('keeps a line’s key when the rows before it have landed and gone', async () => {
    const id = newBatchId()
    await persistBatchToInventory([{ wineId: 'a' }, { wineId: 'b' }], {
      source: 'manual_receipt',
      batch: { id, rowKeys: ['receipt-1', 'receipt-2'] },
    })
    await persistBatchToInventory([{ wineId: 'b' }], {
      source: 'manual_receipt',
      batch: { id, rowKeys: ['receipt-2'] },
    })
    expect(new Set(keys(0)).size).toBe(2)
    expect(keys(1)).toEqual([keys(0)[1]])
    // The shape the gateway accepts (BulkInventoryLineDto.idempotencyKey).
    for (const key of keys(0)) expect(key).toMatch(/^[A-Za-z0-9:._-]{8,120}$/)
  })

  it('gives the same row a new key in a new batch', async () => {
    for (const id of [newBatchId(), newBatchId()]) {
      await persistBatchToInventory([{ wineId: 'a' }], {
        source: 'manual_receipt',
        batch: { id, rowKeys: ['receipt-1'] },
      })
    }
    expect(keys(1)[0]).not.toBe(keys(0)[0])
  })

  it('refuses a batch whose rows and lines do not match, before anything is sent', async () => {
    await expect(
      persistBatchToInventory([{ wineId: 'a' }], { source: 'x', batch: { id: newBatchId(), rowKeys: [] } }),
    ).rejects.toThrow('row key')
    expect(post).not.toHaveBeenCalled()
  })
})
