/**
 * Mudavym mobile design tokens: the web's paper ground
 * (`apps/web/src/styles/mudavym.css`, `[data-ground="paper"]`). Tints are
 * written opaque because some of them feed Skia gradients.
 *
 * `wine*` is the app's one accent. The names are older than the colour: the
 * accent is the house seal, so new code should read `color.seal`.
 *
 * Radius rule: cards 16, controls 12, pills full. Nothing else.
 */

const seal = "#1A5E6B";
const sealDeep = "#14515C";

export const color = {
  // Grounds: cards on paper-0, the page on paper-1
  surface: "#FFFDF8",
  surfaceSecondary: "#F3EFE6",
  surfaceTertiary: "#EAE4D8",

  // Ink. Every step is readable text on both grounds; Quaternary is for icons.
  ink: "#211C16",
  inkSecondary: "#4F473C",
  inkTertiary: "#665D50",
  inkQuaternary: "#7C7365",

  // Hairlines and fills
  hairline: "#E3DCCE",
  fill: "#EFE9DD",
  fillStrong: "#DED6C6",

  // The one accent
  seal,
  sealDeep,
  wine: seal,
  wineStrong: sealDeep,
  wineDeep: "#0E3A43",
  wineTint: "#EDF1EE",
  wineTintStrong: "#D6E0DF",

  // Semantic state: signals, never decoration
  success: "#2F6B4F",
  successTint: "#E4EDE4",
  warning: "#8A5716",
  warningTint: "#F3EADC",
  danger: "#A33A2B",
  dangerTint: "#F6EAE3",

  // On-color
  onWine: "#FFFDF8",
} as const;

/** The one spacing scale: 4, 8, 12, 16, 24, 32, 48. */
export const space = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  huge: 48,
} as const;

export const radius = {
  card: 16,
  control: 12,
  pill: 999,
} as const;

export const font = {
  // Operator voice — all UI
  sans: "Inter_400Regular",
  sansMedium: "Inter_500Medium",
  sansSemiBold: "Inter_600SemiBold",
  sansBold: "Inter_700Bold",
  // House voice — screen headings, wine names, signature moments. Never figures.
  serif: "CormorantGaramond_600SemiBold",
  serifItalic: "CormorantGaramond_500Medium_Italic",
} as const;

export const type = {
  display: { fontSize: 28, lineHeight: 34, fontFamily: font.sansBold },
  title: { fontSize: 22, lineHeight: 28, fontFamily: font.sansSemiBold },
  headline: { fontSize: 17, lineHeight: 22, fontFamily: font.sansSemiBold },
  body: { fontSize: 15, lineHeight: 21, fontFamily: font.sans },
  bodyMedium: { fontSize: 15, lineHeight: 21, fontFamily: font.sansMedium },
  footnote: { fontSize: 13, lineHeight: 18, fontFamily: font.sans },
  caption: { fontSize: 12, lineHeight: 16, fontFamily: font.sansMedium },
  // Wine names get the serif at a size where its shapes read
  wineName: { fontSize: 19, lineHeight: 24, fontFamily: font.serif },
  wineNameLarge: { fontSize: 26, lineHeight: 31, fontFamily: font.serif },
  // Screen headings, one per screen. The web sets these in Fraunces; the serif
  // already bundled here stands in for it.
  heading: { fontSize: 30, lineHeight: 35, fontFamily: font.serif },
  // The one sentence a screen leads with
  lead: { fontSize: 18, lineHeight: 26, fontFamily: font.sansMedium },
  signature: { fontSize: 24, lineHeight: 30, fontFamily: font.serifItalic },
} as const;

/** Smallest side of anything a finger has to hit. */
export const touchTarget = 44;

/** Tinted, never pure-black. Used sparingly — hierarchy comes from spacing. */
export const shadow = {
  card: {
    shadowColor: "#211C16",
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  raised: {
    shadowColor: "#211C16",
    shadowOpacity: 0.1,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 8 },
    elevation: 5,
  },
} as const;
