import { execFileSync } from 'node:child_process';
import { localToUtcIso } from './time.mjs';

// EXIF DateTimeOriginal extraction, zero npm dependencies (spec §10).
// JPEG: parsed directly from the APP1/TIFF structure. HEIC and anything
// else: falls back to macOS `sips` metadata. Returns
// { iso, raw } or { error } — a photo without a readable
// DateTimeOriginal is rejected loudly with the reason (spec §8.7).

const DATETIME_RE = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/;

function toIso(exifString) {
  const m = DATETIME_RE.exec(exifString);
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m.map(Number);
  return localToUtcIso(y, mo, d, h, mi, s);
}

function parseJpegExif(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let off = 2;
  while (off + 4 <= buf.length) {
    if (buf[off] !== 0xff) break;
    const marker = buf[off + 1];
    if (marker === 0xd9 || marker === 0xda) break; // EOI / start of scan
    const len = buf.readUInt16BE(off + 2);
    if (marker === 0xe1 && buf.toString('latin1', off + 4, off + 10) === 'Exif\0\0') {
      return parseTiff(buf.subarray(off + 10, off + 2 + len));
    }
    off += 2 + len;
  }
  return null;
}

function parseTiff(tiff) {
  if (tiff.length < 8) return null;
  const order = tiff.toString('latin1', 0, 2);
  if (order !== 'II' && order !== 'MM') return null;
  const u16 = (o) => (order === 'II' ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
  const u32 = (o) => (order === 'II' ? tiff.readUInt32LE(o) : tiff.readUInt32BE(o));
  if (u16(2) !== 42) return null;

  const readIfd = (ifdOff, wantTag) => {
    if (ifdOff + 2 > tiff.length) return null;
    const count = u16(ifdOff);
    for (let i = 0; i < count; i++) {
      const e = ifdOff + 2 + i * 12;
      if (e + 12 > tiff.length) return null;
      if (u16(e) === wantTag) return e;
    }
    return null;
  };

  const ifd0 = u32(4);
  const exifPtrEntry = readIfd(ifd0, 0x8769);
  if (exifPtrEntry === null) return null;
  const exifIfd = u32(exifPtrEntry + 8);
  const dtoEntry = readIfd(exifIfd, 0x9003); // DateTimeOriginal
  if (dtoEntry === null) return null;
  const strOff = u32(dtoEntry + 8);
  const raw = tiff.toString('latin1', strOff, strOff + 19);
  return DATETIME_RE.test(raw) ? raw : null;
}

function sipsCreation(path) {
  try {
    const out = execFileSync('sips', ['-g', 'creation', path], { encoding: 'utf8' });
    const m = /creation:\s*(.+)/.exec(out);
    if (!m || m[1].includes('nil')) return null;
    return DATETIME_RE.test(m[1].trim()) ? m[1].trim() : null;
  } catch {
    return null;
  }
}

export function exifDateTimeOriginal(path, buf) {
  const raw = parseJpegExif(buf) ?? sipsCreation(path);
  if (!raw) return { error: 'no EXIF DateTimeOriginal — the photo cannot verify a session' };
  const iso = toIso(raw);
  if (!iso) return { error: `unreadable EXIF date: ${raw}` };
  return { iso, raw };
}
