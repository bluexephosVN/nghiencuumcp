/** Image formats `read_image` can hand to a vision-capable model. */
export const IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;
export type ImageMime = (typeof IMAGE_MIME_TYPES)[number];

/**
 * Max image size for `read_image` (5MB, the per-image limit of the Claude API).
 * Larger images are rejected before they are read into memory.
 */
export const MAX_IMAGE_SIZE = 5 * 1024 * 1024;

/** Pixel size of a PNG or JPEG, read from its header; undefined for other/corrupt data. */
export function imageDimensions(buf: Uint8Array): { width: number; height: number } | undefined {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const mime = detectImageMime(buf);
  if (mime === 'image/png' && buf.length >= 24) {
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (mime === 'image/jpeg') {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) return undefined;
      const marker = buf[i + 1];
      if (marker === 0xff) {
        i += 1; // fill byte
        continue;
      }
      // SOF0..SOF15 carry the frame size, except DHT (C4), JPG (C8) and DAC (CC)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { width: view.getUint16(i + 7), height: view.getUint16(i + 5) };
      }
      i += 2 + view.getUint16(i + 2);
    }
  }
  return undefined;
}

/**
 * Identify an image by its magic bytes (the file extension is not trusted).
 * Returns undefined for anything that is not PNG, JPEG, GIF or WebP.
 */
export function detectImageMime(buf: Uint8Array): ImageMime | undefined {
  const at = (offset: number, ascii: string) =>
    buf.length >= offset + ascii.length && [...ascii].every((ch, i) => buf[offset + i] === ch.charCodeAt(0));

  if (buf.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => buf[i] === b)) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (at(0, 'GIF87a') || at(0, 'GIF89a')) return 'image/gif';
  if (at(0, 'RIFF') && at(8, 'WEBP')) return 'image/webp';
  return undefined;
}
