import { useState } from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Answer } from './Answer'

const later = () => {
  let ok!: (v?: unknown) => void
  let no!: (e: Error) => void
  const promise = new Promise((a, b) => {
    ok = a
    no = b
  })
  return { promise, ok, no }
}

describe('Answer', () => {
  it('claims nothing until the act has answered, and sends one request for two presses', async () => {
    const d = later()
    const run = vi.fn(() => d.promise)
    render(<Answer run={run} done="Saved">Save</Answer>)
    const button = screen.getByRole('button', { name: /Save/ })
    fireEvent.click(button)
    fireEvent.click(button)
    expect(run).toHaveBeenCalledTimes(1)
    expect(button).toHaveAttribute('data-state', 'busy')
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    await act(async () => d.ok())
    expect(button).toHaveAttribute('data-state', 'done')
    expect(screen.getByRole('status')).toHaveTextContent('Saved')
  })

  it('says why beside the button when it was refused, and can be tried again', async () => {
    const run = vi.fn().mockRejectedValueOnce(new Error('The house is closed.')).mockResolvedValueOnce(undefined)
    render(<Answer run={run}>Save</Answer>)
    fireEvent.click(screen.getByRole('button'))
    expect(await screen.findByText('The house is closed.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button'))
    await waitFor(() => expect(screen.getByRole('button')).toHaveAttribute('data-state', 'done'))
    expect(screen.queryByText('The house is closed.')).toBeNull()
  })

  it('reads its own staying as the refusal, where landing takes it away', async () => {
    function Line({ lands }: { lands: boolean }) {
      const [shown, setShown] = useState(true)
      return shown ? <Answer leaves run={async () => void (lands && setShown(false))}>Try again</Answer> : <p>Read</p>
    }
    const { unmount } = render(<Line lands={false} />)
    fireEvent.click(screen.getByRole('button'))
    await waitFor(() => expect(screen.getByRole('button')).toHaveAttribute('data-state', 'failed'))
    unmount()
    render(<Line lands />)
    fireEvent.click(screen.getByRole('button'))
    expect(await screen.findByText('Read')).toBeInTheDocument()
  })
})
