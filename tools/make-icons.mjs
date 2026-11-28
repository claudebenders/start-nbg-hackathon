// Draws the Darta logo into site/icons/: a blue rounded square with a white "द"
// (the first letter of दर्ता, "registration") and a small red dot, like a "new" badge.
// Run once after changing the design: node tools/make-icons.mjs
// Node only, no packages. The PNGs are written by hand: RGBA, one IDAT chunk, zlib from Node.
// Shapes are filled with a small scanline rasteriser (non-zero winding, 4x4 samples per pixel).
import { deflateSync, crc32 } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "site", "icons");
const BLUE = [0x2d, 0x4f, 0x8e];  // brand blue, same as --accent in style.css
const WHITE = [0xff, 0xff, 0xff];
const RED = [0xcf, 0x3f, 0x49];   // brand red, same as --brand-red in style.css

// The letter द from Noto Sans Devanagari Bold (SIL Open Font License), so it looks the same
// everywhere instead of depending on the fonts of each phone. Font units, y pointing up.
const DA = {
  path:
    "M427 -68Q407 -35 388 2Q369 39 356 66Q330 63 297 63Q250 63 204 73.5Q158 84 120 107.5Q82 131 59.5 171Q37 211 37 269" +
    "Q37 313 53.5 345.5Q70 378 98 400Q130 425 174.5 438.5Q219 452 273 455V512H0V622H572V512H407V345H356Q298 345 266.5 340" +
    "Q235 335 212 324Q170 304 170 260Q170 222 201 197.5Q232 173 308 173Q311 173 315.5 173Q320 173 326 174Q324 185 324 195" +
    "Q324 232 351 248Q378 264 409 264Q462 264 490 235.5Q518 207 518 169Q518 134 502.5 116Q487 98 464 87Q493 38 536 -20Z",
  minX: 0, maxX: 572, minY: -68, maxY: 622,
};

// Layout on a 512 x 512 canvas.
const CANVAS = 512;
const GLYPH_SCALE = 0.42;                 // font units -> canvas units
const GLYPH_CENTER = [244, 268];          // a little left and low, to leave room for the dot
const DOT = { cx: 402, cy: 112, r: 30 };
const CORNER = 0.22;                      // corner radius as a share of the size

// The glyph's placement: canvas x = gx + x * k, canvas y = gy - y * k (font y points up).
function glyphPlacement() {
  const k = GLYPH_SCALE;
  const gx = GLYPH_CENTER[0] - ((DA.minX + DA.maxX) / 2) * k;
  const gy = GLYPH_CENTER[1] + ((DA.minY + DA.maxY) / 2) * k;
  return { k, gx, gy };
}

// ---------- outlines as polygons (canvas units) ----------
function pathToPolygons(d, map) {
  const tokens = d.match(/[MLHVQZ]|-?\d*\.?\d+/g);
  const polys = [];
  let poly = [];
  let x = 0, y = 0, i = 0, cmd = "";
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    if (/[MLHVQZ]/.test(tokens[i])) cmd = tokens[i++];
    if (cmd === "M") { if (poly.length) polys.push(poly); x = num(); y = num(); poly = [map(x, y)]; cmd = "L"; }
    else if (cmd === "L") { x = num(); y = num(); poly.push(map(x, y)); }
    else if (cmd === "H") { x = num(); poly.push(map(x, y)); }
    else if (cmd === "V") { y = num(); poly.push(map(x, y)); }
    else if (cmd === "Q") {
      const cx = num(), cy = num(), ex = num(), ey = num();
      for (let t = 1; t <= 12; t++) {
        const s = t / 12, a = (1 - s) * (1 - s), b = 2 * (1 - s) * s, c = s * s;
        poly.push(map(a * x + b * cx + c * ex, a * y + b * cy + c * ey));
      }
      x = ex; y = ey;
    } else if (cmd === "Z") { if (poly.length) polys.push(poly); poly = []; cmd = ""; }
  }
  if (poly.length) polys.push(poly);
  return polys;
}

function circle(cx, cy, r) {
  const pts = [];
  for (let i = 0; i < 96; i++) {
    const a = (i / 96) * Math.PI * 2;
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return [pts];
}

function roundedSquare(size, r) {
  if (r <= 0) return [[[0, 0], [size, 0], [size, size], [0, size]]];
  const pts = [];
  const corner = (cx, cy, start) => {
    for (let i = 0; i <= 16; i++) {
      const a = start + (i / 16) * (Math.PI / 2);
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
  };
  corner(size - r, r, -Math.PI / 2);
  corner(size - r, size - r, 0);
  corner(r, size - r, Math.PI / 2);
  corner(r, r, Math.PI);
  return [pts];
}

// Logo shapes for one icon. "pad" shrinks the letter and dot towards the middle
// (maskable icons must keep their content inside the central 80% circle).
function layers(size, pad, roundCorners) {
  const f = size / CANVAS;
  const s = (v) => (CANVAS / 2 + (v - CANVAS / 2) * pad) * f;
  const { k, gx, gy } = glyphPlacement();
  return [
    { color: BLUE, polys: roundedSquare(size, roundCorners ? size * CORNER : 0) },
    { color: WHITE, polys: pathToPolygons(DA.path, (x, y) => [s(gx + x * k), s(gy - y * k)]) },
    { color: RED, polys: circle(s(DOT.cx), s(DOT.cy), DOT.r * pad * f) },
  ];
}

// ---------- rasteriser ----------
const SS = 4; // samples per pixel in each direction

function coverage(size, polys) {
  const cov = new Float32Array(size * size);
  const edges = [];
  for (const poly of polys) {
    for (let i = 0; i < poly.length; i++) {
      const [x0, y0] = poly[i];
      const [x1, y1] = poly[(i + 1) % poly.length];
      if (y0 !== y1) edges.push({ x0, y0, x1, y1, dir: y1 > y0 ? 1 : -1 });
    }
  }
  const weight = 1 / (SS * SS);
  for (let row = 0; row < size * SS; row++) {
    const y = (row + 0.5) / SS;
    const hits = [];
    for (const e of edges) {
      const lo = Math.min(e.y0, e.y1), hi = Math.max(e.y0, e.y1);
      if (y < lo || y >= hi) continue;
      hits.push({ x: e.x0 + ((y - e.y0) / (e.y1 - e.y0)) * (e.x1 - e.x0), dir: e.dir });
    }
    if (!hits.length) continue;
    hits.sort((a, b) => a.x - b.x);
    const py = Math.floor(row / SS);
    let wind = 0;
    for (let h = 0; h < hits.length - 1; h++) {
      wind += hits[h].dir;
      if (wind === 0) continue;
      const from = Math.max(0, Math.ceil(hits[h].x * SS - 0.5));
      const to = Math.min(size * SS - 1, Math.floor(hits[h + 1].x * SS - 0.5));
      for (let col = from; col <= to; col++) cov[py * size + Math.floor(col / SS)] += weight;
    }
  }
  return cov;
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
  const [bg, ...marks] = layers(size, pad, roundCorners).map((l) => ({ ...l, cov: coverage(size, l.polys) }));
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const p = y * size + x;
      let color = bg.color;
      for (const m of marks) {
        const a = Math.min(1, m.cov[p]);
        color = color.map((c, i) => c + (m.color[i] - c) * a);
      }
      const i = y * (size * 4 + 1) + 1 + x * 4;
      raw[i] = Math.round(color[0]); raw[i + 1] = Math.round(color[1]); raw[i + 2] = Math.round(color[2]);
      raw[i + 3] = Math.round(Math.min(1, bg.cov[p]) * 255);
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
  const { k, gx, gy } = glyphPlacement();
  const r = (n) => Math.round(n * 1000) / 1000;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${CANVAS} ${CANVAS}">` +
    `<rect width="${CANVAS}" height="${CANVAS}" rx="${CANVAS * CORNER}" fill="${hex(BLUE)}"/>` +
    `<path transform="matrix(${r(k)} 0 0 ${r(-k)} ${r(gx)} ${r(gy)})" fill="${hex(WHITE)}" d="${DA.path}"/>` +
    `<circle cx="${DOT.cx}" cy="${DOT.cy}" r="${DOT.r}" fill="${hex(RED)}"/>` +
    `</svg>\n`
  );
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, "icon-192.png"), png(192, 1, true));
writeFileSync(join(out, "icon-512.png"), png(512, 1, true));
writeFileSync(join(out, "icon-maskable-512.png"), png(512, 0.8, false));
writeFileSync(join(out, "apple-touch-icon-180.png"), png(180, 1, false));
writeFileSync(join(out, "icon.svg"), svg());
console.log("Icons written to site/icons/");
