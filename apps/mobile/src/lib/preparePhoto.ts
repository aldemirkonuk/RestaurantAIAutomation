import {
  FilterMode,
  ImageFormat,
  MipmapMode,
  Skia,
  type SkImage,
} from "@shopify/react-native-skia";
import { checkPhoto, type PhotoHint } from "@/lib/photoCheck";

/** Long side of the page that is sent, and of the copy that is checked. */
const SEND_SIDE = 2400;
const CHECK_SIDE = 800;
const JPEG_QUALITY = 82;

export interface PreparedPage {
  /** JPEG, base64, no data: prefix. */
  base64: string;
  hints: PhotoHint[];
  /** False when the pixels could not be read, so no hint is not a clean bill. */
  checked: boolean;
}

function scaled(image: SkImage, longSide: number): SkImage | null {
  const w = image.width();
  const h = image.height();
  const scale = Math.min(1, longSide / Math.max(w, h));
  const width = Math.max(1, Math.round(w * scale));
  const height = Math.max(1, Math.round(h * scale));
  const surface = Skia.Surface.Make(width, height);
  if (!surface) return null;
  surface
    .getCanvas()
    .drawImageRectOptions(
      image,
      Skia.XYWHRect(0, 0, w, h),
      Skia.XYWHRect(0, 0, width, height),
      FilterMode.Linear,
      MipmapMode.None,
    );
  surface.flush();
  return surface.makeImageSnapshot();
}

/**
 * Shrink a camera photo to what a reader needs and look for blur, glare and
 * cut-off edges. If the picture cannot be processed here it is kept as taken.
 */
export function preparePhoto(
  base64: string,
  taken: { width: number; height: number },
): PreparedPage {
  try {
    const image = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBase64(base64));
    // Re-encoding drops the camera's rotation mark. If the decoder did not
    // apply it, the page would be sent sideways, so the original is kept.
    if (
      image &&
      image.width() > image.height() !== taken.width > taken.height
    )
      return { base64, hints: [], checked: false };
    const page = image && scaled(image, SEND_SIDE);
    if (!page) return { base64, hints: [], checked: false };
    const encoded = page.encodeToBase64(ImageFormat.JPEG, JPEG_QUALITY);
    const small = scaled(page, CHECK_SIDE);
    const pixels = small?.readPixels();
    return {
      base64: encoded || base64,
      hints:
        small && pixels
          ? checkPhoto(pixels, small.width(), small.height())
          : [],
      checked: !!pixels,
    };
  } catch {
    return { base64, hints: [], checked: false };
  }
}
