/**
 * A photo is checked for quality before it is sent (r112 invoices g4).
 *
 * Pure and offline: it works on a grey image already scaled to 512 px on its
 * long side, so the same call serves the shutter and a picked file. It never
 * blocks; it only names the likeliest cause so the person can retake.
 * Rejected: a server-side check (the verdict would arrive after the moment to
 * retake has passed).
 */

export const FRAME_LONG_SIDE = 512
/**
 * Variance of the Laplacian below this reads as blurred. Pinned between the
 * fixtures: a 5 px checkerboard measures ~15,900 sharp and ~500 after a 5 px
 * box blur, at 512 px on the long side.
 */
export const BLUR_VARIANCE_BELOW = 1000
/** Mean luma (0-255) below this reads as dark. */
export const DARK_MEAN_BELOW = 50
/** More than this share of pixels above GLARE_LUMA reads as glare. */
export const GLARE_SHARE_ABOVE = 0.08
export const GLARE_LUMA = 250
/** A short side below this many source pixels reads as too small. */
export const SMALL_SHORT_SIDE_BELOW = 1000

export type FrameFlag = 'dark' | 'glare' | 'blurry' | 'small'

export interface FrameMetrics {
  laplacianVariance: number
  meanLuma: number
  clippedShare: number
}

export interface FrameVerdict {
  flags: FrameFlag[]
  /** The one cause to name: dark, then glare, then blur, then small. */
  cause: FrameFlag | null
  metrics: FrameMetrics
}

export const FRAME_CAUSE_WORDS: Record<FrameFlag, string> = {
  dark: 'Too dark: the numbers may be misread',
  glare: 'Glare: part of the paper may be washed out',
  blurry: 'Blurry: the numbers may be misread',
  small: 'Small: too few pixels to read the numbers',
}

/** Rec. 601 luma of an RGBA buffer, one byte per pixel. */
export function greyFromRgba(rgba: ArrayLike<number>): Uint8ClampedArray {
  const n = Math.floor(rgba.length / 4)
  const out = new Uint8ClampedArray(n)
  for (let i = 0; i < n; i++) {
    out[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2]
  }
  return out
}

/** Size a source of w x h lands at with its long side at 512 px (never enlarged). */
export function scaledSize(w: number, h: number): { width: number; height: number } {
  const long = Math.max(w, h)
  if (long <= FRAME_LONG_SIDE) return { width: w, height: h }
  const k = FRAME_LONG_SIDE / long
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) }
}

function laplacianVariance(grey: ArrayLike<number>, w: number, h: number): number {
  if (w < 3 || h < 3) return 0
  let sum = 0
  let sumSq = 0
  let n = 0
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x
      const l = grey[i - 1] + grey[i + 1] + grey[i - w] + grey[i + w] - 4 * grey[i]
      sum += l
      sumSq += l * l
      n++
    }
  }
  const mean = sum / n
  return sumSq / n - mean * mean
}

/**
 * @param grey   w x h luma bytes, scaled to 512 px on the long side
 * @param source the photo's own pixel size, for the "small" check
 */
export function assessFrame(
  grey: ArrayLike<number>,
  w: number,
  h: number,
  source: { width: number; height: number },
): FrameVerdict {
  const n = w * h
  let total = 0
  let clipped = 0
  for (let i = 0; i < n; i++) {
    total += grey[i]
    if (grey[i] > GLARE_LUMA) clipped++
  }
  const metrics: FrameMetrics = {
    laplacianVariance: laplacianVariance(grey, w, h),
    meanLuma: n ? total / n : 0,
    clippedShare: n ? clipped / n : 0,
  }
  const flags: FrameFlag[] = []
  if (metrics.meanLuma < DARK_MEAN_BELOW) flags.push('dark')
  if (metrics.clippedShare > GLARE_SHARE_ABOVE) flags.push('glare')
  if (metrics.laplacianVariance < BLUR_VARIANCE_BELOW) flags.push('blurry')
  if (Math.min(source.width, source.height) < SMALL_SHORT_SIDE_BELOW) flags.push('small')
  return { flags, cause: flags[0] ?? null, metrics }
}

/** Draws a canvas-drawable source at 512 px, reads its grey, and assesses it. Null when no canvas. */
export function assessSource(
  src: CanvasImageSource,
  sourceW: number,
  sourceH: number,
): FrameVerdict | null {
  try {
    const { width, height } = scaledSize(sourceW, sourceH)
    const c = document.createElement('canvas')
    c.width = width
    c.height = height
    const ctx = c.getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.drawImage(src, 0, 0, width, height)
    const grey = greyFromRgba(ctx.getImageData(0, 0, width, height).data)
    return assessFrame(grey, width, height, { width: sourceW, height: sourceH })
  } catch {
    return null
  }
}
