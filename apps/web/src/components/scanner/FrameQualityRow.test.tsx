import { describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { FrameQualityRow } from './FrameQualityRow'

describe('FrameQualityRow', () => {
  it('holds its 44 px with nothing to say, and says nothing', () => {
    render(<FrameQualityRow cause={null} onRetake={() => {}} onSendAnyway={() => {}} />)
    const row = screen.getByTestId('frame-quality-row')
    expect(row.className).toContain('h-11')
    expect(row.textContent).toBe('')
  })

  it('names the cause with Retake and Send anyway, both wired', () => {
    const retake = vi.fn()
    const send = vi.fn()
    render(<FrameQualityRow cause="blurry" onRetake={retake} onSendAnyway={send} />)
    expect(screen.getByText('Blurry: the numbers may be misread')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Retake' }))
    fireEvent.click(screen.getByRole('button', { name: 'Send anyway' }))
    expect(retake).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('is a text swap: no animation or transition classes, at the same height', () => {
    const { container, rerender } = render(<FrameQualityRow cause="dark" onRetake={() => {}} onSendAnyway={() => {}} />)
    rerender(<FrameQualityRow cause="glare" onRetake={() => {}} onSendAnyway={() => {}} />)
    expect(container.innerHTML).not.toMatch(/animate-|transition|duration-/)
    expect(screen.getByTestId('frame-quality-row').className).toContain('h-11')
  })
})
