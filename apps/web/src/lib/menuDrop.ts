import { isPhoto, pagesProblem, photosToPages } from './menuPhotos'
import { isScannable, isTabular, validateSelection } from './uploadAccept'

/**
 * What the first-menu drop zone does with what was dropped (r105, onboarding
 * g4). It used to read only the first file, send it raw (a phone photo over
 * the 15 MB body came back as a generic error) and, for a PDF, open the file
 * panel and drop the file. Now every dropped file is looked at:
 * - all photos: each is redrawn as a JPEG that fits and they go up as one menu;
 * - anything else (a PDF, a sheet), or a mix: the file reader takes them all;
 * - photos this browser cannot redraw: the file reader takes them, as it is;
 * - nothing usable: the refusal says why, in words.
 */
export type DroppedMenu =
  | { kind: 'pages'; pages: string[] }
  | { kind: 'files'; files: File[] }
  | { kind: 'refused'; words: string }

export async function readDroppedMenu(dropped: File[]): Promise<DroppedMenu> {
  // A photo is redrawn smaller below, so its raw weight is no reason to turn
  // it away; a PDF or a sheet is sent as it is and keeps the size limit.
  // The count of pages is pagesProblem's (MAX_PAGES, the gateway's), not the
  // file box's ten: a cap here skipped the 11th photo without a word.
  const photos = validateSelection(dropped.filter(isPhoto), {
    maxBytes: Number.POSITIVE_INFINITY,
    maxFiles: Number.POSITIVE_INFINITY,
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
  if (others.accepted.length > 0) return { kind: 'files', files: [...dropped.filter((f) => accepted.includes(f))] }
  // Some of what was dropped was turned away: never read the rest as if it
  // were all. The file box stages what it takes and names what it skipped.
  if (errors.length > 0) return { kind: 'files', files: dropped }
  try {
    const pages = await photosToPages(accepted)
    const problem = pagesProblem(pages)
    if (problem) return { kind: 'refused', words: problem }
    return { kind: 'pages', pages }
  } catch {
    // This browser cannot redraw them (a HEIC outside Safari, no canvas). The
    // file reader takes them one by one and sends a photo it cannot redraw as
    // it is, saying when one is too large: a refusal here was a dead end for
    // pages the reader could still read (B2 seam on #2076).
    return { kind: 'files', files: accepted }
  }
}
