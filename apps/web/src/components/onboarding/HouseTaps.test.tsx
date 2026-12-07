/**
 * r114 onboarding-5 (W7): the links and buttons the r113 walk measured under 44 px
 * are 44 px tall now. jsdom has no layout, so this pins the class on each
 * element's own opening tag, read from source (the rendered pages need a
 * session, a menu and a till to reach). The pixels at 375 and 1440 are in
 * BUILD-onboarding-fix-r114.md.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = join(__dirname, '..', '..')

/** The opening tag (from its `<Tag` to the `>` that ends it) whose body is followed by `label`. */
function tagBefore(file: string, label: string): string {
  const text = readFileSync(join(SRC, file), 'utf8')
  const at = text.indexOf(label)
  expect(at, `${label} in ${file}`).toBeGreaterThan(-1)
  const start = Math.max(text.lastIndexOf('<Link', at), text.lastIndexOf('<Button', at), text.lastIndexOf('<button', at))
  return text.slice(start, at)
}

describe('44 px taps', () => {
  it.each([
    ['pages/HouseSheet.tsx', 'See them on Inventory'],
    ['pages/HouseSheet.tsx', 'Back to your house\n            </Link>'],
    ['pages/HouseCount.tsx', 'Back to your house\n              </Link>\n            </p>'],
    ['components/HouseSetupOnly.tsx', 'Go to the desk'],
    ['components/onboarding/NoProofInThisTab.tsx', 'Go to the desk'],
    ['pages/HouseContents.tsx', 'Bring the sheet'],
    ['pages/HouseContents.tsx', 'Go to the desk'],
  ])('%s: "%s" is min-h-11', (file, label) => {
    expect(tagBefore(file, label)).toMatch(/min-h-11/)
  })

  it('Import the menu is an h-11 button', () => {
    expect(tagBefore('components/onboarding/MenuCsvUpload.tsx', "'Import the menu'")).toBeDefined()
    const text = readFileSync(join(SRC, 'components/onboarding/MenuCsvUpload.tsx'), 'utf8')
    expect(text).toMatch(/<Button\s+onClick=\{handleImport\}[^>]*className="h-11 min-h-11 /)
  })

  it('the /choose-house Sign out is min-h-11 in both of its looks', () => {
    const text = readFileSync(join(SRC, 'pages/ChooseHouse.tsx'), 'utf8')
    expect(text).toContain('"inline-flex min-h-11 items-center font-medium text-seal underline')
    expect(text).toContain('"inline-flex min-h-11 items-center font-medium text-wine-600 underline')
  })
})
