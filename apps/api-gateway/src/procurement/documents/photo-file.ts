import { degrees, PDFDocument } from "pdf-lib";

/** What a file is, by its own first bytes. "unknown" when they match nothing here. */
export type FileKind =
  | "application/pdf"
  | "image/jpeg"
  | "image/png"
  | "image/webp"
  | "image/gif"
  | "heic"
  | "tiff"
  | "bmp"
  | "office"
  | "unknown";

const HEIF_BRANDS = /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1|avif)/;

export function fileKind(b: Buffer): FileKind {
  const ascii = (from: number, to: number) => b.subarray(from, to).toString("latin1");
  if (ascii(0, 5) === "%PDF-") return "application/pdf";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (ascii(0, 8) === "\x89PNG\r\n\x1a\n") return "image/png";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(0, 4) === "GIF8") return "image/gif";
  if (ascii(4, 8) === "ftyp" && HEIF_BRANDS.test(ascii(8, 12))) return "heic";
  if (ascii(0, 4) === "II*\0" || ascii(0, 4) === "MM\0*") return "tiff";
  if (ascii(0, 2) === "BM" && b.length > 26 && b.readUInt32LE(2) === b.length) return "bmp";
  // Word and Excel, new (zip) and old (OLE).
  if (ascii(0, 4) === "PK\x03\x04" || ascii(0, 4) === "\xd0\xcf\x11\xe0") return "office";
  return "unknown";
}

/** The file arrived whole and is of a kind the reader cannot open. The message is for a person. */
export class UnreadableFileError extends Error {}

export function assertReadable(kind: FileKind): void {
  const why: Partial<Record<FileKind, string>> = {
    heic: "This photo is in the HEIC format, which cannot be read here. Send it as a JPEG: on an iPhone, Settings, Camera, Formats, Most Compatible, then take the photo again.",
    tiff: "This picture is a TIFF file, which cannot be read here. Send it as a JPEG, a PNG or a PDF.",
    bmp: "This picture is a BMP file, which cannot be read here. Send it as a JPEG, a PNG or a PDF.",
    office: "This is a Word, old Excel (.xls) or zip file, which cannot be read here. Save a document as a PDF, or a spreadsheet as .xlsx or CSV, and send that.",
  };
  const said = why[kind];
  if (said) throw new UnreadableFileError(said);
}

/**
 * How far a JPEG has to be turned clockwise to stand upright, from its EXIF
 * orientation. Phones store the picture as the sensor saw it and write the turn
 * beside it, so a reader that ignores the tag gets the paper on its side.
 */
export function quarterTurn(b: Buffer): 0 | 90 | 180 | 270 {
  if (b[0] !== 0xff || b[1] !== 0xd8) return 0;
  let at = 2;
  while (at + 4 <= b.length && b[at] === 0xff) {
    const marker = b[at + 1];
    if (marker === 0xda) return 0;
    const size = b.readUInt16BE(at + 2);
    if (marker === 0xe1 && b.subarray(at + 4, at + 10).toString("latin1") === "Exif\0\0")
      return turnOf(b.subarray(at + 10, at + 2 + size));
    if (size < 2) return 0;
    at += 2 + size;
  }
  return 0;
}

function turnOf(tiff: Buffer): 0 | 90 | 180 | 270 {
  if (tiff.length < 14) return 0;
  const le = tiff.subarray(0, 2).toString("latin1") === "II";
  const u16 = (o: number) => (le ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
  const ifd = le ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  if (ifd + 2 > tiff.length) return 0;
  const count = u16(ifd);
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 10 > tiff.length) return 0;
    if (u16(entry) === 0x0112) return ({ 3: 180, 6: 90, 8: 270 } as const)[u16(entry + 8) as 3 | 6 | 8] ?? 0;
  }
  return 0;
}

/** One sideways photo as a one-page PDF that stands upright, its pixels untouched. */
export async function uprightPdf(jpeg: Buffer, turn: 90 | 180 | 270): Promise<Buffer> {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  // A plain copy, for the reason compose-pages.ts states.
  const img = await pdf.embedJpg(new Uint8Array(jpeg));
  const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
  const size: [number, number] = [Math.max(1, Math.round(img.width * scale)), Math.max(1, Math.round(img.height * scale))];
  const page = pdf.addPage(size);
  page.drawImage(img, { x: 0, y: 0, width: size[0], height: size[1] });
  page.setRotation(degrees(turn));
  return Buffer.from(await pdf.save({ useObjectStreams: false }));
}
