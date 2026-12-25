import { useState } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Watched } from './Watched'

/** Two rows on one request, as a list of servers shares one mutation. */
function Two({ landed }: { landed: boolean | null }) {
  const [busy, setBusy] = useState(false)
  return (
    <>
      {['One', 'Two'].map((n) => (
        <Watched key={n} busy={busy} landed={landed} doneLabel="Agreed" onClick={() => setBusy(true)}>{n}</Watched>
      ))}
      <button onClick={() => setBusy(false)}>answer</button>
    </>
  )
}
const row = (name: RegExp) => screen.getByRole('button', { name })

describe('Watched', () => {
  it.each([[true, 'done'], [false, 'failed'], [null, 'idle']] as const)('landed %s: only the pressed button says %s', (landed, state) => {
    render(<Two landed={landed} />)
    fireEvent.click(row(/One/))
    expect(row(/One/)).toHaveAttribute('data-state', 'busy')
    expect(row(/Two/)).toHaveAttribute('data-state', 'idle')
    expect(row(/Two/)).toBeDisabled()
    act(() => screen.getByText('answer').click())
    expect(row(/One/)).toHaveAttribute('data-state', state)
    expect(row(/Two/)).toHaveAttribute('data-state', 'idle')
  })
})
