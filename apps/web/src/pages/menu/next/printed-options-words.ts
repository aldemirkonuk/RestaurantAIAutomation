import { formatMoney } from '@/lib/currency'
import type { PrintedOption } from '../../../services/api/menus'

/**
 * A line's printed options as one line of words (r113 menu-g2b, DD-r112-36):
 * "Options: add chicken +₺4.00, choice of fries or salad". Read-only: options
 * never reach a house price, the carry, the plan fingerprint or menuDiff, so
 * nothing here writes. Mirrors the gateway's `optionsWords`
 * (apps/api-gateway/src/menus/parsers/printed-options.ts).
 *
 * A delta is integer minor units of the HOUSE money (the gateway keeps a delta
 * only in the house money), divided by that money's digits as `Intl` reports
 * them, which is the same rule the gateway used to multiply. A money whose
 * digits are unknown, or no money at all, says the labels alone: a number
 * with the wrong digits is a different price.
 */
export const OPTIONS_LEAD = 'Options: '

function digitsOf(currency: string | null | undefined): number | null {
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) return null
  try {
    const d = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits
    return typeof d === 'number' ? d : null
  } catch {
    return null
  }
}

export function optionsWords(options: PrintedOption[] | null | undefined, currency: string | null | undefined): string | null {
  if (!Array.isArray(options)) return null
  const digits = digitsOf(currency)
  const said = options
    .filter((o) => o && typeof o.label === 'string' && o.label.trim())
    .map((o) => {
      const label = o.label.trim()
      if (digits === null || typeof o.delta_minor !== 'number' || !Number.isSafeInteger(o.delta_minor) || o.delta_minor <= 0) return label
      const amount = formatMoney(o.delta_minor / 10 ** digits, currency, { maximumFractionDigits: digits })
      return `${label} ${o.price_kind === 'add' ? '+' : ''}${amount}`
    })
  return said.length > 0 ? `${OPTIONS_LEAD}${said.join(', ')}` : null
}

/**
 * The options beside one line (ADR 0403 item 5, DD-r114-26, r115): a delta is a
 * price, so it is said only beside a price the line itself shows. A line that
 * shows no price (sold out, updating, or never priced) says the labels alone,
 * never "+$9.00" beside nothing. One rule for the guest page, /menu and
 * /menu/print. Words only: it reaches no price, carry, plan or menuDiff.
 */
export function optionsBeside(
  options: PrintedOption[] | null | undefined,
  lineShowsPrice: boolean,
  currency: string | null | undefined,
): string | null {
  if (lineShowsPrice || !Array.isArray(options)) return optionsWords(options, currency)
  return optionsWords(options.map((o) => (o && typeof o === 'object' ? { ...o, delta_minor: null } : o)), currency)
}
