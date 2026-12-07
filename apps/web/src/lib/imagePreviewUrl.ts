/**
 * The address a picked image is previewed from: a `blob:` URL the browser
 * mints for the file's own bytes. Only that scheme is ever handed to an
 * `<img src>` — a preview never shows an address a file or its name could
 * have spelled. Not an image, no `createObjectURL` (an older test DOM), or an
 * address of any other scheme: null, and the caller shows the file's
 * extension instead.
 *
 * The address handed back is `encodeURI` of the minted one, and only when the
 * two are identical: a real `blob:` address (scheme, origin, a UUID) is already
 * URI-safe, so this is the same string in practice. An address that would
 * need escaping is not one the browser mints, and since an escaped copy would
 * name no blob anyway, it is freed and the caller shows the extension.
 *
 * The caller revokes what it was given (`URL.revokeObjectURL`) when the
 * preview goes; it is the same string that was minted.
 */
export function imagePreviewUrl(file: File): string | null {
  if (!file.type.startsWith('image/') || typeof URL.createObjectURL !== 'function') return null
  const url = URL.createObjectURL(file)
  const safe = encodeURI(url)
  if (safe === url && safe.startsWith('blob:')) return safe
  URL.revokeObjectURL?.(url)
  return null
}
