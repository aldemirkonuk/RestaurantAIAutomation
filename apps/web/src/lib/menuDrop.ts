import { isPhoto, pagesProblem, photosToPages } from './menuPhotos'
import { isScannable, isTabular, validateSelection } from './uploadAccept'

/**
 * What the first-menu drop zone does with what was dropped (r105, onboarding
 * g4). It used to read only the first file, send it raw (a phone photo over
 * the 15 MB body came back as a generic error) and, for a PDF, open the file
 * panel and drop the file. Now every dropped file is looked at:
 * - one photo: redrawn as a JPEG that fits and read at once (where the browser
 *   cannot draw at all it is sent as it came, as fitPhotoForReading does);
 * - several photos, a PDF, a sheet, or a mix: the file reader takes them all
 *   (its queue sends several photos up as one menu), so none is dropped;
 * - nothing usable: the refusal says why, in words.
 */
export type DroppedMenu =
  | { kind: 'pages'; pages: string[] }
  | { kind: 'files'; files: File[] }
  | { kind: 'refused'; words: string }

export async function readDroppedMenu(dropped: File[]): Promise<DroppedMenu> {
  // A photo is redrawn smaller below, so its raw weight is no reason to turn
  // it away; a PDF or a sheet is sent as it is and keeps the size limit.
  const photos = validateSelection(dropped.filter(isPhoto), {
    maxBytes: Number.POSITIVE_INFINITY,
    kindLabel: 'a photo',
  })
  const others = validateSelection(dropped.filter((f) => !isPhoto(f)), {
    accept: (f) => isScannable(f) || isTabular(f),
    kindLabel: 'a photo, PDF, or spreadsheet',
  })
  const accepted = [...photos.accepted, ...others.accepted]
  const errors = [...photos.errors, ...others.errors]
  if (accepted.length === 0)
    return { kind: 'refused', words: errors.join(' ') || 'Drop a photo, a PDF or a spreadsheet of the menu.' }
  if (others.accepted.length > 0 || accepted.length > 1) {
    return { kind: 'files', files: [...dropped.filter((f) => accepted.includes(f))] }
  }
  try {
    const pages = await photosToPages(accepted).catch(async (cause) => {
      // A photo the browser opened but cannot redraw (no canvas) goes as it came, never refused for it (r28
      // gap 12; fitPhotoForReading does the same). One the browser cannot open at all is refused in words.
      if (/could not be opened in this browser/.test(cause instanceof Error ? cause.message : '')) throw cause
      return [await bareBase64(accepted[0])]
    })
    const problem = pagesProblem(pages)
    if (problem) return { kind: 'refused', words: problem }
    return { kind: 'pages', pages }
  } catch (cause) {
    return { kind: 'refused', words: cause instanceof Error ? cause.message : 'We could not read those photos.' }
  }
}

function bareBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1] ?? '')
    reader.onerror = () => reject(new Error('Could not read that photo.'))
    reader.readAsDataURL(file)
  })
}
