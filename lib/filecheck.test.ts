import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { inspectBytes } from "./filecheck";

const pdf = (body = "", tail = "%%EOF\n") => Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n${body}${tail}`, "latin1");
const chunk = (type: string, data: Buffer) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(type, 4, "latin1"); data.copy(b, 8); return b; };
const png = (w: number, h: number, end = true) => {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", Buffer.from([1, 2, 3])), ...(end ? [chunk("IEND", Buffer.alloc(0))] : [])]);
};
const jpeg = (w: number, h: number, end = true) => {
  const sof = Buffer.from([0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0]);
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0]), sof, Buffer.alloc(120, 7), ...(end ? [Buffer.from([0xff, 0xd9])] : [])]);
};

test("ordinary files pass", () => {
  assert.equal(inspectBytes("application/pdf", pdf()).ok, true);
  assert.equal(inspectBytes("image/png", png(1200, 1600)).ok, true);
  assert.equal(inspectBytes("image/jpeg", jpeg(1200, 1600)).ok, true);
});

test("a PDF with scripts or launch actions is refused, including hidden by escapes", () => {
  for (const body of ["<< /S /JavaScript /JS (app.alert(1)) >>\n", "<< /OpenAction 2 0 R >>\n", "<< /Type /Action /S /Launch >>\n", "<< /Type /EmbeddedFile >>\n", "<< /S /#4Aava#53cript >>\n", "<< /AA << >> >>\n"])
    assert.equal(inspectBytes("application/pdf", pdf(body)).ok, false, body);
});

test("a cut-short or wrong file is refused", () => {
  assert.equal(inspectBytes("application/pdf", pdf("", "")).ok, false);
  assert.equal(inspectBytes("application/pdf", Buffer.from("<html>" + "x".repeat(60) + "%%EOF")).ok, false);
  assert.equal(inspectBytes("image/png", png(10, 10, false)).ok, false);
  assert.equal(inspectBytes("image/jpeg", jpeg(10, 10, false)).ok, false);
  assert.equal(inspectBytes("image/gif", Buffer.alloc(200)).ok, false);
});

test("a tiny picture that claims a huge size is refused", () => {
  assert.equal(inspectBytes("image/png", png(40_000, 40_000)).ok, false);
  assert.equal(inspectBytes("image/png", png(15_000, 15_000)).ok, false);
  assert.equal(inspectBytes("image/jpeg", jpeg(60_000, 60_000)).ok, false);
});

test("a compressed PDF stream that unpacks to a huge size is refused; a normal one passes", () => {
  const stream = (data: Buffer) => `2 0 obj\n<< /Filter /FlateDecode /Length ${data.length} >>\nstream\n${data.toString("latin1")}\nendstream\nendobj\n`;
  assert.equal(inspectBytes("application/pdf", pdf(stream(deflateSync(Buffer.from("BT /F1 12 Tf (hello) Tj ET"))))).ok, true);
  const bomb = deflateSync(Buffer.alloc(40_000_000), { level: 9 });
  assert.ok(bomb.length < 100_000);
  assert.equal(inspectBytes("application/pdf", pdf(stream(bomb))).ok, false);
});
