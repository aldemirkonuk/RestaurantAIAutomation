/**
 * What can be said about a photographed page from its pixels alone.
 *
 * Every answer is a hint beside the photo, never a refusal: the thresholds are
 * set on drawn test pages, not on a measured set of real invoices.
 */
export type PhotoHint = "blurry" | "dark" | "glare" | "edges" | "blank";

export const HINT_WORDS: Record<PhotoHint, string> = {
  blurry: "Looks blurry. Hold still and tap again.",
  dark: "Too dark. Turn the light on.",
  glare: "Glare on the page. Tilt the phone.",
  edges: "An edge may be cut off. Move back a little.",
  blank: "No writing found on this photo.",
};

const TILE = 16;

const median = (values: number[]): number =>
  values.length
    ? [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
    : 0;

/** `rgba` is 8-bit, four values a pixel, `width * height` pixels. */
export function checkPhoto(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
): PhotoHint[] {
  const luma = new Uint8Array(width * height);
  let sum = 0;
  for (let i = 0; i < luma.length; i++) {
    const p = i * 4;
    luma[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
    sum += luma[i];
  }
  const mean = luma.length ? sum / luma.length : 0;

  const tileMeans: number[] = [];
  const acuity: number[] = [];
  let blown = 0;
  let tiles = 0;
  for (let ty = 0; ty + TILE < height; ty += TILE) {
    for (let tx = 0; tx + TILE < width; tx += TILE) {
      let lo = 255;
      let hi = 0;
      let step = 0;
      let total = 0;
      for (let y = ty; y < ty + TILE; y++) {
        for (let x = tx; x < tx + TILE; x++) {
          const at = y * width + x;
          const v = luma[at];
          total += v;
          if (v < lo) lo = v;
          if (v > hi) hi = v;
          const across = Math.abs(v - luma[at + 1]);
          const down = Math.abs(v - luma[at + width]);
          if (across > step) step = across;
          if (down > step) step = down;
        }
      }
      tiles += 1;
      tileMeans.push(total / (TILE * TILE));
      if (lo >= 250) blown += 1;
      // Ink against paper: how much of the contrast one pixel step covers.
      if (hi - lo > 50) acuity.push(Math.min(1, step / (hi - lo)));
    }
  }

  const hints: PhotoHint[] = [];
  if (mean < 60) hints.push("dark");
  if (acuity.length < tiles * 0.02) {
    if (!hints.length) hints.push("blank");
    return hints;
  }
  if (median(acuity) < 0.3) hints.push("blurry");

  // A lamp's reflection is much brighter than the paper around it; plain white
  // paper that is bright all over is not glare.
  const paper = median(tileMeans.filter((m) => m >= mean));
  if (paper < 238 && blown > tiles * 0.02) hints.push("glare");

  const strip = Math.max(2, Math.round(Math.min(width, height) * 0.02));
  const brightShare = (x0: number, x1: number, y0: number, y1: number) => {
    let bright = 0;
    let n = 0;
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        n += 1;
        if (luma[y * width + x] > paper * 0.85) bright += 1;
      }
    return n ? bright / n : 0;
  };
  const sides = [
    brightShare(0, width, 0, strip),
    brightShare(0, width, height - strip, height),
    brightShare(0, strip, 0, height),
    brightShare(width - strip, width, 0, height),
  ];
  if (sides.some((share) => share > 0.6)) hints.push("edges");
  return hints;
}

/** A JPEG's first three bytes, as base64. A page is sent as `image/jpeg`. */
export const isJpeg = (base64: string): boolean => base64.startsWith("/9j/");
