/** onboarding-r114: the address pre-check never refuses what the gateway's isEmail takes. */
import { describe, expect, it } from 'vitest'
import { badLines } from './HousePeople'

const bad = (...emails: string[]) => badLines(emails.map((email) => ({ email })))

describe('badLines', () => {
  it('[REVERT-FAILS] takes an IDN domain and a punycode top level, as the gateway does', () => {
    expect(bad('ali@şirket.com.tr', 'x@mail.xn--p1ai', 'müdür@örnek.de')).toEqual([])
  })

  it('takes ordinary addresses, with spaces around them and plus tags', () => {
    expect(bad(' a@x.com ', 'boss+tag@mail.example.co.uk', '')).toEqual([])
  })

  it.each(['plain', 'a@b', 'a b@x.com', 'a@@x.com', '@x.com', 'a@x.c', 'a@x.com.'])('refuses %s by its line', (email) => {
    expect(bad('ok@x.com', email)).toEqual([1])
  })
})
