/**
 * One way to say a section heading, for the guest page and the printed menu (r113
 * menu-r113-6): the same menu must not read "red" on paper and "Red wine" on the link.
 * Moved here from MenuGuest unchanged; not HouseMenu `sectionName`, whose `\b\w` rule
 * breaks "çorba" into "çOrba".
 */

const KNOWN_HEADINGS: Record<string, string> = {
  red: 'Red wine',
  white: 'White wine',
  rose: 'Rosé',
  sparkling: 'Sparkling wine',
  spirit: 'Spirits',
  'soft drink': 'Soft drinks',
};

/**
 * r112 menu-r112-8: a section heading typed in lowercase ("red") prints as the owner's own
 * sheet says it ("Red wine"). Same names as the owner's drinks page (HouseMenu `sectionName`);
 * any other all-lowercase heading gets each word's first letter raised. Written for any
 * alphabet (the owner's `\b\w` rule splits "çorba"); a heading with a capital in it is
 * printed as typed ("BBQ", "Çorbalar"). The letter is raised in the house's alphabet, never
 * the guest's browser locale: Turkish and Azeri raise "i" to "İ", so a word with a Turkish
 * letter in it, or a heading of a house whose money is the lira or the manat, is raised
 * with that rule; every other heading is raised the English way, on any phone.
 */
const DOTTED_I_MONEY = new Set(['TRY', 'AZN']);
const TURKISH_LETTER = /[çğıöşüÇĞİÖŞÜ]/;

export function guestHeading(heading: string | null, currency: string | null = null): string | null {
  const typed = heading?.trim();
  if (!typed) return heading;
  const known = KNOWN_HEADINGS[typed];
  if (known) return known;
  if (typed !== typed.toLocaleLowerCase()) return typed;
  const houseDotted = currency !== null && DOTTED_I_MONEY.has(currency.toUpperCase());
  return typed.replace(/(^|[\s/&-])(\p{L}[^\s/&-]*)/gu, (_, gap: string, word: string) => {
    const locale = houseDotted || TURKISH_LETTER.test(word) ? 'tr' : 'en';
    return gap + word.charAt(0).toLocaleUpperCase(locale) + word.slice(1);
  });
}
