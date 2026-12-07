/**
 * The socket client is fetched on demand (B6). When that fetch fails the
 * provider must say so (connection state ERROR, the tracker told), never leave
 * an unhandled rejection, and fetch again on the next token.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, act, waitFor, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { WebSocketProvider, useWebSocket } from './websocket'
import { storeRenewedSession } from './sessionRenewed'
import { errorTracking } from './error-tracking'

const state = vi.hoisted(() => ({ failures: 1, opened: [] as string[] }))

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { userId: '11111111-1111-4111-8111-111111111111' },
    activeRestaurantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  }),
}))

vi.mock('socket.io-client', () => {
  if (state.failures > 0) {
    state.failures -= 1
    throw new Error('Failed to fetch dynamically imported module: socket.io-client')
  }
  return {
    io: vi.fn((_url: string, opts: { auth: { token: string } }) => {
      state.opened.push(opts.auth.token)
      return {
        on: vi.fn(),
        off: vi.fn(),
        emit: vi.fn(),
        close: vi.fn(),
        disconnect: vi.fn(),
        removeAllListeners: vi.fn(),
        connected: false,
        io: { on: vi.fn(), off: vi.fn() },
      }
    }),
  }
})

function Probe() {
  const { connectionState, lastError } = useWebSocket()
  return (
    <div data-testid="probe">
      {String(connectionState)}|{lastError ?? ''}
    </div>
  )
}

beforeEach(() => {
  localStorage.clear()
})

describe('WebSocketProvider when the socket client cannot load', () => {
  it('says so (ERROR, the tracker told) and fetches it again on the next token', async () => {
    const capture = vi.spyOn(errorTracking, 'captureException').mockReturnValue(null)
    localStorage.setItem('accessToken', 'first-access')
    render(
      <QueryClientProvider client={new QueryClient()}>
        <WebSocketProvider>
          <Probe />
        </WebSocketProvider>
      </QueryClientProvider>,
    )
    await waitFor(() => expect(screen.getByTestId('probe').textContent).toMatch(/^error\|The live connection could not load/))
    expect(capture).toHaveBeenCalledTimes(1)
    expect(state.opened).toEqual([])

    act(() => {
      storeRenewedSession({ accessToken: 'second-access', refreshToken: 'second-refresh' })
    })
    await waitFor(() => expect(state.opened).toEqual(['second-access']))
  })
})
