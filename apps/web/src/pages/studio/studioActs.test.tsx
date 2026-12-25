import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { QueueTable } from './queue/QueueTable'
import type { QueueItem } from './queue/QueueRow'
import StudioCertify from './StudioCertify'
import { studioRequest } from './studioApi'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn() }) }))
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { name: 'Deniz', studioRoles: ['review_admin'] } }) }))
vi.mock('./studioApi', async (load) => ({ ...(await load<typeof import('./studioApi')>()), studioRequest: vi.fn() }))

const item: QueueItem = {
  id: 'ov-1', submission_id: 's', actor_id: 'actor-1', field_name: 'region', old_value: null, new_value: 'Urla', old_confidence: null,
  reason: null, citation_url: 'https://example.com', promotion_status: 'pending', created_at: '2026-12-20T10:00:00Z', wine_name: 'Urla Karası',
}

describe('a decision answers on the button that made it', () => {
  it('asks once, and ticks only after the server took it', async () => {
    let answer = (_: unknown) => {}
    const decide = vi.fn(() => new Promise((ok) => { answer = ok }))
    render(<QueueTable items={[item]} onDecide={decide} />)
    const approve = screen.getByRole('button', { name: /Approve/ })
    fireEvent.click(approve)
    fireEvent.click(approve)
    expect(decide).toHaveBeenCalledTimes(1)
    expect(approve.dataset.state).toBe('busy')
    expect(screen.getByRole('button', { name: /Reject/ })).toBeDisabled()
    answer({})
    await waitFor(() => expect(approve.dataset.state).toBe('done'))
  })

  it('a refusal never says approved or rejected, and can be tried again', async () => {
    const decide = vi.fn(() => Promise.reject(new Error('403')))
    render(<QueueTable items={[item]} onDecide={decide} />)
    fireEvent.click(screen.getByRole('button', { name: /Reject/ }))
    fireEvent.change(await screen.findByLabelText('Reason for rejection'), { target: { value: 'No source' } })
    const confirm = screen.getByRole('button', { name: /Confirm Rejection/ })
    fireEvent.click(confirm)
    await waitFor(() => expect(confirm.dataset.state).toBe('failed'))
    expect(decide).toHaveBeenCalledWith('ov-1', 'rejected', 'No source')
    expect(screen.getByText('Not rejected')).toHaveAttribute('role', 'status')
    fireEvent.click(confirm)
    expect(decide).toHaveBeenCalledTimes(2)
  })

  it('names the citation link', () => {
    render(<QueueTable items={[item]} onDecide={vi.fn()} />)
    expect(screen.getByRole('link', { name: 'Citation for Urla Karası, region' })).toBeInTheDocument()
  })
})

it('the contributors line does not say 0 while it is still reading, and counts only the active', async () => {
  let answer = (_: unknown) => {}
  vi.mocked(studioRequest).mockReturnValue(new Promise((ok) => { answer = ok }) as never)
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter><StudioCertify /></MemoryRouter>
    </QueryClientProvider>,
  )
  expect(screen.getByText('Reading the contributors…')).toBeInTheDocument()
  const c = (id: string, revoked_at: string | null) => ({ id, user_id: `user-${id}`, role: 'certified_contributor', granted_at: '2026-10-01T00:00:00Z', revoked_at, consecutive_approved_overrides: 0, promotion_policy: 'queue', auto_promote_earned_at: null })
  answer({ contributors: [c('1', null), c('2', '2026-11-01T00:00:00Z')] })
  expect(await screen.findByText('1 active contributors')).toBeInTheDocument()
})
