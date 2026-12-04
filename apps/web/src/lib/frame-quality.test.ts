import { describe, expect, it } from 'vitest'
import {
  assessFrame,
  greyFromRgba,
  scaledSize,
  BLUR_VARIANCE_BELOW,
  FRAME_CAUSE_WORDS,
} from './frame-quality'

const W = 128
const H = 96
const BIG = { width: 1600, height: 1200 }

function checkerboard(cell = 5): Uint8ClampedArray {
  const g = new Uint8ClampedArray(W * H)
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) g[y * W + x] = (Math.floor(x / cell) + Math.floor(y / cell)) % 2 ? 200 : 80
  return g
}

/** Separable 5 px box blur, edges clamped. */
function boxBlur(src: Uint8ClampedArray, r = 2): Uint8ClampedArray {
  const tmp = new Float32Array(W * H)
  const out = new Uint8ClampedArray(W * H)
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let s = 0
      for (let k = -r; k <= r; k++) s += src[y * W + Math.min(W - 1, Math.max(0, x + k))]
      tmp[y * W + x] = s / (2 * r + 1)
    }
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let s = 0
      for (let k = -r; k <= r; k++) s += tmp[Math.min(H - 1, Math.max(0, y + k)) * W + x]
      out[y * W + x] = s / (2 * r + 1)
    }
  return out
}

describe('assessFrame', () => {
  it('passes a sharp, well lit, large frame', () => {
    const v = assessFrame(checkerboard(), W, H, BIG)
    expect(v.flags).toEqual([])
    expect(v.cause).toBeNull()
    expect(v.metrics.laplacianVariance).toBeGreaterThan(BLUR_VARIANCE_BELOW * 10)
  })

  it('sits the blur line between the blurred and the sharp fixture', () => {
    const blurred = assessFrame(boxBlur(checkerboard()), W, H, BIG).metrics.laplacianVariance
    const sharp = assessFrame(checkerboard(), W, H, BIG).metrics.laplacianVariance
    expect(blurred).toBeLessThan(BLUR_VARIANCE_BELOW)
    expect(sharp).toBeGreaterThan(BLUR_VARIANCE_BELOW)
  })

  it('flags the checkerboard blurred by a 5 px box, and only blur', () => {
    const v = assessFrame(boxBlur(checkerboard()), W, H, BIG)
    expect(v.flags).toEqual(['blurry'])
    expect(v.cause).toBe('blurry')
    expect(FRAME_CAUSE_WORDS[v.cause!]).toBe('Blurry: the numbers may be misread')
  })

  it('flags a dark frame as dark first', () => {
    const dark = checkerboard().map((p) => Math.round(p * 0.2))
    const v = assessFrame(dark, W, H, BIG)
    expect(v.metrics.meanLuma).toBeLessThan(50)
    expect(v.flags).toContain('dark')
    expect(v.cause).toBe('dark')
  })

  it('does not call a frame dark at the line', () => {
    const g = new Uint8ClampedArray(W * H).fill(50)
    expect(assessFrame(g, W, H, BIG).flags).not.toContain('dark')
    expect(assessFrame(g.map(() => 49), W, H, BIG).flags).toContain('dark')
  })

  it('flags a clipped frame as glare, past 8 percent of pixels above 250', () => {
    const g = checkerboard()
    const clip = (share: number) => {
      const c = g.slice()
      const n = Math.round(W * H * share)
      for (let i = 0; i < n; i++) c[i] = 255
      return c
    }
    expect(assessFrame(clip(0.12), W, H, BIG).flags).toContain('glare')
    expect(assessFrame(clip(0.12), W, H, BIG).cause).toBe('glare')
    expect(assessFrame(clip(0.05), W, H, BIG).flags).not.toContain('glare')
  })

  it('flags a short side below 1000 px as small, at 1000 not', () => {
    expect(assessFrame(checkerboard(), W, H, { width: 1600, height: 999 }).flags).toEqual(['small'])
    expect(assessFrame(checkerboard(), W, H, { width: 1600, height: 1000 }).flags).toEqual([])
  })

  it('names one cause by priority: dark, glare, blur, small', () => {
    const flat = new Uint8ClampedArray(W * H).fill(10)
    expect(assessFrame(flat, W, H, { width: 640, height: 480 }).flags).toEqual(['dark', 'blurry', 'small'])
  })
})

/**
 * A sparse invoice at 512 px on the long side (a 1080 x 1920 photo): blank paper
 * with `lines` lines of 1 px strokes. Synthetic; real photos are not measured.
 */
const IW = 288
const IH = 512
const PHONE = { width: 1080, height: 1920 }
function sparseInvoice(lines: number, blurRadius = 0): Uint8ClampedArray {
  const g = new Uint8ClampedArray(IW * IH).fill(235)
  for (let l = 0; l < lines; l++)
    for (let y = 40 + l * 30; y < 45 + l * 30; y++)
      for (let x = 20; x < 268; x += 4) g[y * IW + x] = 60
  if (!blurRadius) return g
  const r = blurRadius
  const tmp = new Float32Array(IW * IH)
  const out = new Uint8ClampedArray(IW * IH)
  for (let y = 0; y < IH; y++)
    for (let x = 0; x < IW; x++) {
      let s = 0
      for (let k = -r; k <= r; k++) s += g[y * IW + Math.min(IW - 1, Math.max(0, x + k))]
      tmp[y * IW + x] = s / (2 * r + 1)
    }
  for (let y = 0; y < IH; y++)
    for (let x = 0; x < IW; x++) {
      let s = 0
      for (let k = -r; k <= r; k++) s += tmp[Math.min(IH - 1, Math.max(0, y + k)) * IW + x]
      out[y * IW + x] = s / (2 * r + 1)
    }
  return out
}

describe('assessFrame on a sparse invoice (blank paper dilutes a whole-frame score)', () => {
  it.each([1, 2, 6, 12, 20])('a sharp invoice with %i lines of print is not called blurry', (lines) => {
    const v = assessFrame(sparseInvoice(lines), IW, IH, PHONE)
    expect(v.flags).toEqual([])
    expect(v.metrics.laplacianVariance).toBeGreaterThan(BLUR_VARIANCE_BELOW)
  })

  it.each([1, 6, 20])('the same invoice with %i lines, blurred, is still called blurry', (lines) => {
    const v = assessFrame(sparseInvoice(lines, 2), IW, IH, PHONE)
    expect(v.flags).toEqual(['blurry'])
  })

  it('a blank page has no edges to score and reads as blurry, as before', () => {
    const blank = new Uint8ClampedArray(IW * IH).fill(235)
    expect(assessFrame(blank, IW, IH, PHONE).flags).toEqual(['blurry'])
  })
})

describe('helpers', () => {
  it('turns RGBA into luma', () => {
    expect(Array.from(greyFromRgba([255, 255, 255, 255, 0, 0, 0, 255]))).toEqual([255, 0])
  })
  it('scales the long side to 512 and never enlarges', () => {
    expect(scaledSize(2048, 1024)).toEqual({ width: 512, height: 256 })
    expect(scaledSize(300, 200)).toEqual({ width: 300, height: 200 })
  })
})
