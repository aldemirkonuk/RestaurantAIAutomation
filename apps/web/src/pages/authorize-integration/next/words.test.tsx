import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { inWords } from './words'

const said = (words: string) => render(<p>{inWords(words)}</p>).container.textContent

describe('the consent’s words', () => {
  it('names a page, not its address', () => {
    expect(said('You, on /profile. A manager sees that it exists.')).toBe('You, on your Profile page. A manager sees that it exists.')
    expect(said('A letter written on /communications is sent.')).toBe('A letter written on the Communications page is sent.')
  })

  it('prints no backtick, and keeps the name between them whole', () => {
    expect(said('It is stored on `integration_oauth_connections.account_email`, and the tokens beside it.')).toBe(
      'It is stored on integration_oauth_connections.account_email, and the tokens beside it.',
    )
    expect(said('Written into a `Mudavym mail archive` folder.')).toBe('Written into a Mudavym mail archive folder.')
  })

  it('leaves alone what it does not know: a web address, a date, an unknown path', () => {
    for (const words of ['https://www.googleapis.com/auth/drive.file', 'and/or 1/2', 'see /elsewhere now']) expect(said(words)).toBe(words)
  })
})
