// Draws the app icons (a plain form sheet with three lines; no business logo) into site/icons/.
// Run once after changing the design: node tools/make-icons.mjs
// Node only, no packages. The PNGs are written by hand: RGBA, one IDAT chunk, zlib from Node.
import { deflateSync, crc32 } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "site", "icons");
const BG = [0x1f, 0x5c, 0x4a];    // same as theme-color in index.html
const SHEET = [0xfa, 0xf8, 0xf3]; // same as --paper in style.css
const INK = [0x1f, 0x5c, 0x4a];

// Shapes in units of the icon size (0..1). "pad" shrinks everything towards the middle
// (maskable icons must keep their content inside the central 80% circle).
function shapes(pad) {
  const s = (v) => 0.5 + (v - 0.5) * pad;
  const rect = (x0, y0, x1, y1, color) => ({ x0: s(x0), y0: s(y0), x1: s(x1), y1: s(y1), color });
  return [
    rect(0.25, 0.17, 0.75, 0.83, SHEET),
    rect(0.33, 0.33, 0.67, 0.38, INK),
    rect(0.33, 0.47, 0.67, 0.52, INK),
    rect(0.33, 0.61, 0.56, 0.66, INK),
  ];
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}

function png(size, pad, roundCorners) {
  const list = shapes(pad);
  const radius = roundCorners ? size * 0.18 : 0;
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      let color = BG;
      for (const r of list) if (u >= r.x0 && u < r.x1 && v >= r.y0 && v < r.y1) color = r.color;
      let alpha = 255;
      if (radius) {
        const cx = Math.min(Math.max(x + 0.5, radius), size - radius);
        const cy = Math.min(Math.max(y + 0.5, radius), size - radius);
        if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > radius) alpha = 0;
      }
      const i = y * (size * 4 + 1) + 1 + x * 4;
      raw[i] = color[0]; raw[i + 1] = color[1]; raw[i + 2] = color[2]; raw[i + 3] = alpha;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;  // bit depth
  header[9] = 6;  // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function svg() {
  const hex = (c) => "#" + c.map((n) => n.toString(16).padStart(2, "0")).join("");
  const r = shapes(1).map((s) =>
    `<rect x="${Math.round(s.x0 * 512)}" y="${Math.round(s.y0 * 512)}" width="${Math.round((s.x1 - s.x0) * 512)}" height="${Math.round((s.y1 - s.y0) * 512)}" fill="${hex(s.color)}"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="92" fill="${hex(BG)}"/>${r.join("")}</svg>\n`;
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, "icon-192.png"), png(192, 1, true));
writeFileSync(join(out, "icon-512.png"), png(512, 1, true));
writeFileSync(join(out, "icon-maskable-512.png"), png(512, 0.8, false));
writeFileSync(join(out, "apple-touch-icon-180.png"), png(180, 1, false));
writeFileSync(join(out, "icon.svg"), svg());
console.log("Icons written to site/icons/");
