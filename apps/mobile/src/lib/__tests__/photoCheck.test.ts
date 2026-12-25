import { checkPhoto, isJpeg } from "../photoCheck";

const W = 480;
const H = 640;

/** A page with rows of "text" on a dark table, as 0-255 luminance. */
function page(opts: { paper?: number; margin?: number; ink?: number } = {}) {
  const { paper = 200, margin = 40, ink = 30 } = opts;
  const px = new Float32Array(W * H).fill(60);
  for (let y = margin; y < H - margin; y++)
    for (let x = margin; x < W - margin; x++) {
      const text =
        y % 14 < 7 && x % 9 < 4 && x > margin + 20 && x < W - margin - 20;
      px[y * W + x] = text ? ink : paper;
    }
  return px;
}
function blur(src: Float32Array, r: number) {
  const pass = (a: Float32Array, step: number) => {
    const out = new Float32Array(a.length);
    for (let i = 0; i < a.length; i++) {
      let sum = 0;
      for (let k = -r; k <= r; k++)
        sum += a[Math.min(a.length - 1, Math.max(0, i + k * step))];
      out[i] = sum / (2 * r + 1);
    }
    return out;
  };
  return pass(pass(src, 1), W);
}
function rgba(px: Float32Array) {
  const out = new Uint8Array(px.length * 4);
  for (let i = 0; i < out.length; i++) out[i] = i % 4 === 3 ? 255 : px[i >> 2];
  return out;
}
const check = (px: Float32Array) => checkPhoto(rgba(px), W, H);

it("says nothing about a sharp, whole, evenly lit page", () => {
  expect(check(page())).toEqual([]);
});
it("does not call bright white paper glare", () => {
  expect(check(page({ paper: 255 }))).not.toContain("glare");
});
it("finds a blurry page", () => {
  expect(check(blur(page(), 5))).toContain("blurry");
});
it("finds a dark page", () => {
  expect(check(page().map((v) => v * 0.2))).toContain("dark");
});
it("finds a lamp's reflection", () => {
  const px = page();
  for (let y = 200; y < 330; y++)
    for (let x = 150; x < 290; x++) px[y * W + x] = 255;
  expect(check(px)).toContain("glare");
});
it("finds a page running out of the frame", () => {
  expect(check(page({ margin: 0 }))).toContain("edges");
});
it("finds a photo with no writing on it", () => {
  expect(check(new Float32Array(W * H).fill(150))).toEqual(["blank"]);
});

it("tells a JPEG from a HEIC by its first bytes", () => {
  const start = (...bytes: number[]) => Buffer.from(bytes).toString("base64");
  expect(isJpeg(start(0xff, 0xd8, 0xff, 0xe0, 0, 16))).toBe(true);
  expect(isJpeg(start(0, 0, 0, 0x18, ...Buffer.from("ftypheic")))).toBe(false);
  expect(isJpeg("")).toBe(false);
});
