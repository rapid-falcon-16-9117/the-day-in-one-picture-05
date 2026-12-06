// Entry program for news-image-20261205: "The Day in One Picture".
// The front page is rendered ahead of time to entry.png (1024x1024, PNG).
// This program checks the image against the competition's limits
// (file signature, dimensions, size, PNG chunk checksums) and copies it
// to the output directory, so two runs always write the same bytes.

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);
const MAX_BYTES = 1048576;
const MAX_SIDE = 1024;

function fail(message: string): never {
  console.error(`entry check failed: ${message}`);
  process.exit(1);
}

// CRC-32 (IEEE 802.3) table, built once, used to verify every PNG chunk.
const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer, start: number, end: number): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

// Read width and height from a JPEG by scanning for a Start Of Frame marker.
function jpegDimensions(bytes: Buffer): { width: number; height: number } {
  let pos = 2;
  while (pos + 9 < bytes.length) {
    if (bytes[pos] !== 0xff) {
      fail("entry is a JPEG but its marker stream is malformed");
    }
    const marker = bytes[pos + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      pos += 2;
      continue;
    }
    const length = bytes.readUInt16BE(pos + 2);
    if (length < 2 || pos + 2 + length > bytes.length) {
      fail("entry is a JPEG with a truncated segment");
    }
    // SOF0-SOF15 except DHT (0xc4), JPG (0xc8) and DAC (0xcc) carry dimensions.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: bytes.readUInt16BE(pos + 5), width: bytes.readUInt16BE(pos + 7) };
    }
    pos += 2 + length;
  }
  fail("entry is a JPEG but no Start Of Frame marker was found");
}

// Validate a PNG end to end: signature, IHDR dimensions, and the CRC of
// every chunk up to and including IEND, so a truncated file is refused.
function pngDimensions(bytes: Buffer): { width: number; height: number } {
  if (bytes.length < 8 || !bytes.subarray(0, 8).equals(PNG_MAGIC)) {
    fail("entry.png is not a PNG (bad signature)");
  }
  if (bytes.length < 24 || bytes.toString("ascii", 12, 16) !== "IHDR") {
    fail("entry.png has no IHDR chunk where one is expected");
  }
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  let pos = 8;
  let sawIend = false;
  while (pos + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(pos);
    const type = bytes.toString("ascii", pos + 4, pos + 8);
    const dataEnd = pos + 8 + length;
    if (dataEnd + 4 > bytes.length) {
      fail(`entry.png chunk ${type} is truncated`);
    }
    const stored = bytes.readUInt32BE(dataEnd);
    const actual = crc32(bytes, pos + 4, dataEnd);
    if (stored !== actual) {
      fail(`entry.png chunk ${type} has a bad CRC`);
    }
    pos = dataEnd + 4;
    if (type === "IEND") {
      sawIend = true;
      break;
    }
  }
  if (!sawIend) {
    fail("entry.png has no IEND chunk (truncated file)");
  }
  if (pos !== bytes.length) {
    fail("entry.png has trailing bytes after IEND");
  }
  return { width, height };
}

// Resolve the image shipped beside this program.
const here = path.dirname(fileURLToPath(import.meta.url));
const sourcePath = path.join(here, "entry.png");

// Resolve the output directory: the harness sets MAKEFUN_OUTPUT_DIR,
// otherwise the competition's /output.
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
const outPath = path.join(outDir, "entry.png");

if (!fs.existsSync(sourcePath)) {
  fail(`missing image: ${sourcePath}`);
}

const bytes = fs.readFileSync(sourcePath);

// The file must be a whole PNG or JPEG: told apart by its first bytes.
let kind: string;
let width: number;
let height: number;
if (bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG_MAGIC)) {
  kind = "PNG";
  ({ width, height } = pngDimensions(bytes));
} else if (bytes.length >= 3 && bytes.subarray(0, 3).equals(JPEG_MAGIC)) {
  kind = "JPEG";
  ({ width, height } = jpegDimensions(bytes));
} else {
  fail("entry.png is neither a PNG nor a JPEG (bad signature)");
}

if (width === 0 || height === 0) {
  fail("entry.png has a zero dimension");
}
if (width > MAX_SIDE || height > MAX_SIDE) {
  fail(`entry.png is ${width}x${height}, over the ${MAX_SIDE}x${MAX_SIDE} limit`);
}
if (bytes.length > MAX_BYTES) {
  fail(`entry.png is ${bytes.length} bytes, over the 1 MiB limit`);
}

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(outPath, bytes);
console.log(`wrote ${outPath}: ${width}x${height} ${kind}, ${bytes.length} bytes`);
