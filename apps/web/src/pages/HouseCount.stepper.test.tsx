/** /house/count, one-handed: the − and + around the number, and what was saved. */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, expect, it, vi } from 'vitest'

const { getInventory, submitSpotCount } = vi.hoisted(() => ({ getInventory: vi.fn(), submitSpotCount: vi.fn() }))
vi.mock('../services/api/inventory', () => ({ getInventory }))
vi.mock('../services/api/client', () => ({ apiClient: { get: vi.fn().mockResolvedValue({ data: [] }) }, getActiveRestaurantId: () => null }))
vi.mock('../contexts/AuthContext', async () => {
  const { createContext } = await import('react')
  return { useAuth: () => ({ user: { restaurantId: 'r1' } }), AuthContext: createContext(null) }
})
vi.mock('../lib/spotCountOutbox', () => ({ submitSpotCount, newClientCountId: () => 'k' }))

import HouseCount from './HouseCount'

const good = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id,
  wineName: name,
  uom: 'bottle',
  storage_location_id: null,
  lastCountedAt: null,
  isActive: true,
  ...over,
})

const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }))
  })
const value = () => (screen.getByRole('textbox') as HTMLInputElement).value

beforeEach(async () => {
  getInventory.mockResolvedValue([good('a', 'Ayran'), good('b', 'Efes')])
  submitSpotCount.mockReset().mockResolvedValue({ synced: true })
  render(<MemoryRouter><HouseCount /></MemoryRouter>)
  await screen.findByTestId('house-count-card')
})

it('steps by one from blank, never below 0, and Next writes that number', async () => {
  expect(screen.getByRole('button', { name: 'One fewer' })).toBeDisabled()
  await press('One more')
  await press('One more')
  await press('One fewer')
  expect(value()).toBe('1')
  await press('Next')
  expect(submitSpotCount.mock.calls[0][0].body.countedQty).toBe(1)
  expect(screen.getByTestId('house-count-saved')).toHaveTextContent('Ayran: 1 saved')
})

it('an explicit 0 can be stepped to and is written as 0', async () => {
  await press('One more')
  await press('One fewer')
  expect(value()).toBe('0')
  await press('Next')
  expect(submitSpotCount.mock.calls[0][0].body.countedQty).toBe(0)
})

it('a count still on this phone is never called saved', async () => {
  submitSpotCount.mockResolvedValue({ synced: false })
  await press('One more')
  await press('Next')
  expect(screen.getByTestId('house-count-saved')).toHaveTextContent('Ayran: 1 kept on this phone')
})

it('+ never replaces a number it cannot read; it says why', async () => {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '1,5' } })
  await press('One more')
  expect(value()).toBe('1,5')
  expect(screen.getByRole('alert')).toHaveTextContent('Whole bottles only')
})
