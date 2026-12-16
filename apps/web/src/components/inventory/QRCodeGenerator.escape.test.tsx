/**
 * The print window is written with document.write from a wine name (BC-05).
 * A name is data: it must reach the blank same-origin window as text.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { QRCodeGenerator } from './QRCodeGenerator'

afterEach(() => vi.restoreAllMocks())

describe('QRCodeGenerator print window (BC-05)', () => {
  it('escapes the wine name in the document it writes', () => {
    const written: string[] = []
    const fake = { document: { write: (h: string) => written.push(h), close: vi.fn() }, focus: vi.fn(), print: vi.fn(), close: vi.fn() }
    vi.spyOn(window, 'open').mockReturnValue(fake as unknown as Window)
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AAAA')
    const name = 'Pinot </title><script>window.__pwned=1</script><img src=x onerror=1>'
    render(<QRCodeGenerator wines={[{ id: 'w1', name }]} />)
    fireEvent.click(screen.getByRole('button', { name: /print/i }))
    const html = written.join('')
    expect(html).toContain('Pinot &lt;/title&gt;&lt;script&gt;')
    expect(html).not.toMatch(/<script|<img src=x/)
  })
})
