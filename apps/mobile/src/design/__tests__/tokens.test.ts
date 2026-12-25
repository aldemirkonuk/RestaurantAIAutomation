import fs from "fs";
import path from "path";
import { color, space, touchTarget } from "@/design/tokens";

/** WCAG contrast of two opaque hex colours. */
function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const TEXT: Array<[string, string, string]> = [
  ...(["ink", "inkSecondary", "inkTertiary", "wine", "success", "warning", "danger"] as const).flatMap(
    (ink): Array<[string, string, string]> => [
      [ink, "surface", color[ink]],
      [ink, "surfaceSecondary", color[ink]],
    ],
  ),
  ["onWine", "wine", color.onWine],
  ["onWine", "wineStrong", color.onWine],
  ["ink", "fill", color.ink],
  ["inkSecondary", "fill", color.inkSecondary],
  ["wine", "wineTint", color.wine],
  ["wine", "wineTintStrong", color.wine],
  ["success", "successTint", color.success],
  ["warning", "warningTint", color.warning],
  ["danger", "dangerTint", color.danger],
];

describe("tokens", () => {
  it.each(TEXT)("%s on %s is readable text (4.5:1)", (_ink, ground, ink) => {
    expect(contrast(ink, color[ground as keyof typeof color])).toBeGreaterThanOrEqual(4.5);
  });

  it("spaces on one scale, and gives a finger 44 points", () => {
    expect(Object.values(space)).toEqual([4, 8, 12, 16, 24, 32, 48]);
    expect(touchTarget).toBe(44);
  });

  it("does not vibrate on a touch", () => {
    const press = fs.readFileSync(
      path.resolve(__dirname, "../../components/ui/PressableScale.tsx"),
      "utf8",
    );
    expect(press).not.toMatch(/design\/haptics|haptic\./);
  });

  it("carries the web's paper ground", () => {
    const css = fs.readFileSync(
      path.resolve(__dirname, "../../../../web/src/styles/mudavym.css"),
      "utf8",
    );
    const paper = css.slice(css.indexOf('.mudavym[data-ground="paper"] {'));
    const web = (name: string) =>
      new RegExp(`--${name}: (#[0-9a-f]{6})`, "i").exec(paper)?.[1].toUpperCase();
    expect([color.seal, color.sealDeep]).toEqual([web("seal"), web("seal-deep")]);
    expect([color.surface, color.surfaceSecondary, color.surfaceTertiary]).toEqual(
      ["paper-0", "paper-1", "paper-2"].map(web),
    );
    expect([color.ink, color.inkSecondary, color.inkQuaternary, color.inkTertiary]).toEqual(
      ["ink-1", "ink-2", "ink-3", "ink-4"].map(web),
    );
    expect(color.danger).toBe(web("alarm"));
  });
});
