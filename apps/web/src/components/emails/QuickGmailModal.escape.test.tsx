/**
 * The preview builds an HTML document from template fields and renders it
 * through dangerouslySetInnerHTML (BC-05). Every field is data, so none may
 * arrive as markup.
 */

import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { QuickGmailModal } from './QuickGmailModal'
import type { SavedTemplate } from '../documents/GmailTemplateBuilder'

const HOSTILE = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=2</script>'

const template = {
  id: 't1',
  name: `Name ${HOSTILE}`,
  description: '',
  subject: `Subject ${HOSTILE}`,
  thumbnail: '',
  category: 'general',
  panels: [{ id: 'p1', type: 'text', title: '', content: `Body ${HOSTILE}`, config: {} }],
  created_at: new Date(),
  last_modified: new Date(),
  used_count: 0,
} as unknown as SavedTemplate

describe('QuickGmailModal preview (BC-05)', () => {
  it('shows template fields as text, never as elements', () => {
    render(<QuickGmailModal onClose={() => {}} prefilledTemplate={template} />)
    fireEvent.click(screen.getByRole('button', { name: /show preview/i }))
    const preview = document.querySelector('[class*="max-h-96"]') as HTMLElement
    expect(preview).toBeTruthy()
    expect(preview.querySelector('img, script')).toBeNull()
    expect(preview.textContent).toContain('<img src=x onerror="window.__pwned=1">')
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined()
  })
})
