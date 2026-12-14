import { describe, expect, it } from 'vitest';
import { detectImageMime, imageDimensions } from '../src/image.js';

const bytes = (...b: number[]) => Uint8Array.from(b);
const ascii = (s: string) => Uint8Array.from([...s].map((c) => c.charCodeAt(0)));

describe('detectImageMime', () => {
  it('recognises PNG, JPEG, GIF and WebP by magic bytes', () => {
    expect(detectImageMime(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe('image/png');
    expect(detectImageMime(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg');
    expect(detectImageMime(ascii('GIF89a......'))).toBe('image/gif');
    expect(detectImageMime(ascii('GIF87a......'))).toBe('image/gif');
    expect(detectImageMime(ascii('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
  });

  it('rejects other data, including truncated headers', () => {
    expect(detectImageMime(ascii('hello world'))).toBeUndefined();
    expect(detectImageMime(ascii('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeUndefined();
    expect(detectImageMime(ascii('RIFF\0\0\0\0WAVEfmt '))).toBeUndefined(); // RIFF but not WebP
    expect(detectImageMime(bytes(0x89, 0x50))).toBeUndefined();
    expect(detectImageMime(bytes())).toBeUndefined();
  });
});

describe('imageDimensions', () => {
  it('reads PNG sizes from the IHDR chunk', () => {
    const png = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
    png.writeUInt32BE(13, 8);
    png.write('IHDR', 12, 'ascii');
    png.writeUInt32BE(1920, 16);
    png.writeUInt32BE(1080, 20);
    expect(imageDimensions(png)).toEqual({ width: 1920, height: 1080 });
  });

  it('reads JPEG sizes from the SOF marker, skipping other segments', () => {
    const jpeg = Buffer.from([
      0xff, 0xd8, // SOI
      0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, // APP0 (length 16)
      0xff, 0xc4, 0x00, 0x04, 0x00, 0x00, // DHT must not be mistaken for a frame header
      0xff, 0xc0, 0x00, 0x11, 0x08, 0x04, 0x38, 0x07, 0x80, 0x03, // SOF0: 0x0438 = 1080 high, 0x0780 = 1920 wide
    ]);
    expect(imageDimensions(jpeg)).toEqual({ width: 1920, height: 1080 });
  });

  it('returns undefined for other or truncated data', () => {
    expect(imageDimensions(Buffer.from('hello'))).toBeUndefined();
    expect(imageDimensions(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]))).toBeUndefined();
    expect(imageDimensions(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBeUndefined();
  });
});
