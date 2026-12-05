/**
 * The address a picked image is previewed from: a `blob:` URL the browser
 * mints for the file's own bytes. Only that scheme is ever handed to an
 * `<img src>` — a preview never shows an address a file or its name could
 * have spelled. Not an image, no `createObjectURL` (an older test DOM), or an
 * address of any other scheme: null, and the caller shows the file's
 * extension instead.
 *
 * The caller revokes what it was given (`URL.revokeObjectURL`) when the
 * preview goes.
 */
export function imagePreviewUrl(file: File): string | null {
  if (!file.type.startsWith('image/') || typeof URL.createObjectURL !== 'function') return null
  const url = URL.createObjectURL(file)
  if (url.startsWith('blob:')) return url
  URL.revokeObjectURL?.(url)
  return null
}
