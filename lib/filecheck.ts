import { inflateSync } from "node:zlib";

// Checks on what an uploaded file really contains, before it is stored. This is NOT malware scanning (lib/scan.server.ts is).
// It refuses files that are malformed, truncated, a picture far larger than its file size suggests, a PDF with active content,
// or a compressed stream that unpacks to something huge. A file that fails is not stored and is never offered to a scanner.

export const MAX_PIXELS = 60_000_000;          // 60 megapixels: a decompression-bomb picture is tiny on disk and enormous in memory
export const MAX_SIDE = 16_000;
export const MAX_PDF_OBJECTS = 20_000;
export const MAX_STREAM_UNPACKED = 25_000_000;  // one compressed PDF stream may not unpack past 25 MB
export const MAX_TOTAL_UNPACKED = 100_000_000;  // and a whole PDF past 100 MB

export type Checked = { ok: true } | { ok: false; reason: string };
const no = (reason: string): Checked => ({ ok: false, reason });
const yes: Checked = { ok: true };

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function checkPng(bytes: Buffer): Checked {
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return no("not a PNG picture");
  let at = 8;
  let first = true;
  let sawEnd = false;
  let sawData = false;
  while (at + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(at);
    const type = bytes.toString("latin1", at + 4, at + 8);
    if (length > bytes.length || at + 12 + length > bytes.length) return no("the picture is cut short");
    if (first) {
      if (type !== "IHDR" || length !== 13) return no("the picture header is wrong");
      const width = bytes.readUInt32BE(at + 8);
      const height = bytes.readUInt32BE(at + 12);
      if (width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) return no("the picture is far too large in pixels");
      first = false;
    }
    if (type === "IDAT") sawData = true;
    at += 12 + length;
    if (type === "IEND") { sawEnd = true; break; }
  }
  if (!sawEnd || !sawData) return no("the picture is incomplete");
  if (bytes.length - at > 16) return no("the picture has extra data after its end");
  return yes;
}

function checkJpeg(bytes: Buffer): Checked {
  if (bytes.length < 125 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return no("not a JPEG picture");
  let at = 2;
  let sized = false;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) { at++; continue; }
    const marker = bytes[at + 1];
    if (marker === 0xff) { at++; continue; }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { at += 2; continue; }
    if (marker === 0xd9) break;
    const length = bytes.readUInt16BE(at + 2);
    if (length < 2) return no("the picture is damaged");
    const isFrame = (marker >= 0xc0 && marker <= 0xcf) && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) {
      if (at + 9 > bytes.length) return no("the picture is cut short");
      const height = bytes.readUInt16BE(at + 5);
      const width = bytes.readUInt16BE(at + 7);
      if (width < 1 || height < 1 || width * height > MAX_PIXELS) return no("the picture is far too large in pixels");
      sized = true;
      break;
    }
    at += 2 + length;
  }
  if (!sized) return no("the picture has no size");
  const tail = bytes.subarray(Math.max(0, bytes.length - 4096));
  if (tail.lastIndexOf(Buffer.from([0xff, 0xd9])) < 0) return no("the picture is cut short");
  return yes;
}

/** Name tokens that make a PDF do things on its own. A scanned invoice needs none of them. */
const ACTIVE = [/\/JavaScript\b/, /\/JS\b/, /\/Launch\b/, /\/OpenAction\b/, /\/AA\b/, /\/EmbeddedFile\b/, /\/RichMedia\b/, /\/XFA\b/, /\/SubmitForm\b/, /\/ImportData\b/, /\/GoToR\b/, /\/GoToE\b/];

function checkPdf(bytes: Buffer): Checked {
  if (bytes.length < 40 || !/^%PDF-[12]\.\d/.test(bytes.toString("latin1", 0, 8))) return no("not a PDF");
  const text = bytes.toString("latin1");
  if (!/%%EOF\s*$/.test(text.slice(-1100))) return no("the PDF is cut short");
  // Names can be written with escapes (#4A for J) to hide them. Any such escape in a name is refused rather than decoded.
  if (/\/[A-Za-z]*#[0-9A-Fa-f]{2}/.test(text)) return no("the PDF hides names with escapes");
  for (const pattern of ACTIVE) if (pattern.test(text)) return no("the PDF contains active content, such as scripts or launch actions. Print it to a new PDF and upload that");
  const objects = text.match(/\d+\s+\d+\s+obj\b/g)?.length ?? 0;
  if (objects > MAX_PDF_OBJECTS) return no("the PDF has far too many objects");
  // Compressed streams: unpack each with a hard cap, so a small file that expands to gigabytes is refused, not opened.
  let total = 0;
  const marker = /stream\r?\n/g;
  let found: RegExpExecArray | null;
  while ((found = marker.exec(text))) {
    const start = found.index + found[0].length;
    const end = text.indexOf("endstream", start);
    if (end < 0) return no("the PDF is damaged");
    const head = text.slice(Math.max(0, found.index - 400), found.index);
    marker.lastIndex = end + 9;
    if (!/\/FlateDecode\b/.test(head.slice(head.lastIndexOf("obj")))) continue;
    try {
      const out = inflateSync(bytes.subarray(start, end), { maxOutputLength: MAX_STREAM_UNPACKED });
      total += out.length;
    } catch (error) {
      if ((error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") return no("the PDF unpacks to far more data than its size suggests");
      continue; // a stream another tool wrote with trailing bytes is not proof of harm; the scanner and the viewer decide
    }
    if (total > MAX_TOTAL_UNPACKED) return no("the PDF unpacks to far more data than its size suggests");
  }
  return yes;
}

/** What the claimed type needs to be true of the bytes. */
export function inspectBytes(mime: string, bytes: Buffer): Checked {
  if (mime === "application/pdf") return checkPdf(bytes);
  if (mime === "image/png") return checkPng(bytes);
  if (mime === "image/jpeg") return checkJpeg(bytes);
  return no("this kind of file is not accepted");
}
