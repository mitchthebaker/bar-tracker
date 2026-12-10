/** Photos are shown at most ~170 CSS px wide; 512 px stays sharp on 3x phone screens. */
export const MAX_IMAGE_SIDE = 512;
const JPEG_QUALITY = 0.85;

/**
 * Shrinks a picked photo to a small JPEG (tens of KB) before upload, so uploads
 * are quick on venue Wi-Fi and fit the server's size cap. Transparent areas
 * become white. Browsers apply the photo's EXIF rotation when decoding.
 */
export async function shrinkImage(file: Blob, maxSide = MAX_IMAGE_SIDE): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("That file isn't a picture this browser can open. Try a JPEG or PNG.");
  }
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't process pictures");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY));
  if (!blob) throw new Error("This browser can't process pictures");
  return blob;
}
