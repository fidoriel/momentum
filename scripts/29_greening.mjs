// The green city: where the twin plants its 3D trees, and which buildings keep their old face.
//
// Trees, placed by rule over the twin's own data (not a tree survey):
//   - street trees: both sides of every street that is not a motorway, trunk, link or service way, one every
//     STREET_EVERY m, STREET_GAP m beyond the carriageway (streets.bin widths);
//   - park trees: scattered over the parks (parks.bin), PARK_EVERY m apart;
//   - yard trees: in the free ground within YARD_NEAR m of a building (gardens, courtyards), YARD_EVERY m apart.
// None stands on a building (or within 2 m of one), a carriageway, water, the railway, in a historic garden
// (Sanssouci, Neuer Garten, Babelsberg, Pfingstberg, Sacrow: UNESCO world heritage, their planting is
// historic) or near a landmark. The forests are not planted: the aerial photo has them.
//
// Landmarks: the buildings that keep their face (no green roof, no climbing plants): every building in a
// historic garden, the churches and other places of worship (OSM building class), and the listed landmarks
// below (the building under the point, and any whose middle is within its radius).
//
// Writes twin/web/data/potsdam/trees.bin (+ .gz, .br) and landmarks.json; twin/POTSDAM.md "The green city". Run from the repo root:
//   node scripts/29_greening.mjs
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { pathToFileURL } from 'url';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DATA = path.join(ROOT, 'twin/web/data/potsdam');
const { parseStreets, STREET_CLASSES } = await import(pathToFileURL(path.join(ROOT, 'twin/web/canals.js')));

const STREET_EVERY = 13, STREET_GAP = 2.5;   // m between street trees, and from the carriageway's edge
const PARK_EVERY = 11, PARK_KEEP = 0.55;     // park trees: a jittered grid, this share kept
const YARD_EVERY = 12, YARD_KEEP = 0.3, YARD_NEAR = 40;
const MIN_APART = 6;                         // m between any two trees
const CELL = 2;                              // m, the occupancy raster
const STREET_SKIP = new Set(['motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link', 'service']);
const WORSHIP = new Set(['church', 'chapel', 'cathedral', 'religious', 'temple', 'synagogue', 'mosque', 'shrine', 'monastery', 'presbytery']);

// [name, lat, lon, radius m] (radius: buildings whose middle is this near count too; the ensembles larger)
const LANDMARKS = [
  ['Schloss Sanssouci', 52.4043, 13.0384, 60], ['Bildergalerie', 52.4041, 13.0413, 30], ['Neue Kammern', 52.4046, 13.0350, 30],
  ['Historische Mühle', 52.4054, 13.0364, 25], ['Orangerieschloss', 52.4060, 13.0262, 80], ['Neues Palais', 52.4005, 13.0137, 120],
  ['Communs', 52.4003, 13.0098, 80], ['Chinesisches Haus', 52.3994, 13.0325, 20], ['Schloss Charlottenhof', 52.3974, 13.0282, 30],
  ['Römische Bäder', 52.3985, 13.0300, 50], ['Friedenskirche', 52.3999, 13.0434, 50], ['Drachenhaus', 52.4062, 13.0223, 15],
  ['Belvedere Klausberg', 52.4080, 13.0212, 25], ['Normannischer Turm', 52.4100, 13.0390, 20], ['Schloss Lindstedt', 52.4053, 13.0007, 40],
  ['Schloss Cecilienhof', 52.4194, 13.0703, 80], ['Marmorpalais', 52.4127, 13.0697, 30], ['Belvedere Pfingstberg', 52.4160, 13.0618, 50],
  ['Pomonatempel', 52.4166, 13.0595, 15], ['Landtag (Stadtschloss)', 52.3953, 13.0606, 80], ['Nikolaikirche', 52.3958, 13.0617, 40],
  ['Altes Rathaus', 52.3956, 13.0631, 25], ['Museum Barberini', 52.3946, 13.0616, 30], ['Marstall (Filmmuseum)', 52.3962, 13.0582, 40],
  ['Brandenburger Tor', 52.4000, 13.0492, 20], ['Nauener Tor', 52.4033, 13.0597, 20], ['Jägertor', 52.4021, 13.0547, 15],
  ['Peter-und-Paul-Kirche', 52.4000, 13.0569, 35], ['Französische Kirche', 52.3985, 13.0642, 15],
  ['Holländisches Viertel', 52.4020, 13.0605, 140], ['Alexandrowka', 52.4105, 13.0570, 160], ['Alexander-Newski-Kirche', 52.4152, 13.0577, 20],
  ['Einsteinturm', 52.3791, 13.0632, 25], ['Telegrafenberg', 52.3807, 13.0645, 90], ['Dampfmaschinenhaus (Moschee)', 52.3932, 13.0455, 25],
  ['Schloss Babelsberg', 52.4076, 13.0935, 60], ['Flatowturm', 52.4013, 13.0872, 20], ['Heilandskirche Sacrow', 52.4302, 13.0969, 25],
  ['Schloss Sacrow', 52.4294, 13.0942, 40], ['Kaiserbahnhof', 52.3929, 13.0160, 40], ['Bornstedter Kirche', 52.4106, 13.0261, 30],
];
// historic gardens: the park (parks.bin) round each of these points
const GARDENS = [
  ['Park Sanssouci', 52.4043, 13.0384], ['Park Sanssouci', 52.4005, 13.0160], ['Park Charlottenhof', 52.3974, 13.0282],
  ['Neuer Garten', 52.4194, 13.0703], ['Park Babelsberg', 52.4076, 13.0935], ['Pfingstberg', 52.4160, 13.0618],
  ['Park Sacrow', 52.4294, 13.0942],
];

// ---------- the city frame (FORMAT.md: equirectangular, WGS84 metres per degree at the origin) ----------
const M = JSON.parse(fs.readFileSync(path.join(DATA, 'index.json')));
const phi = M.origin.lat * Math.PI / 180;
const mLat = 111132.954 - 559.822 * Math.cos(2 * phi) + 1.175 * Math.cos(4 * phi);
const mLon = 111412.84 * Math.cos(phi) - 93.5 * Math.cos(3 * phi) + 0.118 * Math.cos(5 * phi);
const toXZ = (lat, lon) => [(lon - M.origin.lon) * mLon, -(lat - M.origin.lat) * mLat];

// ---------- buildings (SFT5 tiles; twin/web/worker.js parseSft5) ----------
function parseSft5(buf, off) {
  const h = new DataView(buf.buffer, buf.byteOffset + off), u8 = new Uint8Array(buf.buffer, buf.byteOffset + off);
  const nB = h.getUint32(4, true), nP = h.getUint32(8, true), nR = h.getUint32(12, true), gid0 = h.getUint32(20, true);
  const ox = h.getFloat32(24, true), oz = h.getFloat32(28, true);
  let o = 32;
  const pad = n => { o += (n + 3) & ~3; };
  const u16 = n => { const a = []; for (let i = 0; i < n; i++) a.push(h.getUint16(o + 2 * i, true)); pad(2 * n); return a; };
  pad(2 * nB); for (let k = 0; k < 6; k++) pad(nB);   // year, flags, period, floors, use, yearSrc, heightSrc
  const parts = u16(nB); u16(nP); u16(nP);              // parts per building; height, base
  const rings = u16(nP), verts = u16(nR);
  const len = h.getUint32(o, true); o += 4;
  let k = o;
  const next = () => { let v = 0, s = 0, c; do { c = u8[k++]; v |= (c & 0x7f) << s; s += 7; } while (c & 0x80); v >>>= 0; return (v >>> 1) ^ -(v & 1); };
  const out = [];
  let P = 0, R = 0;
  for (let b = 0; b < nB; b++) {
    const B = { gid: gid0 + b, parts: [] };
    for (let p = 0; p < parts[b]; p++, P++) {
      const rs = [];
      for (let r = 0; r < rings[P]; r++, R++) {
        const ring = []; let x = 0, z = 0;
        for (let v = 0; v < verts[R]; v++) { x += next(); z += next(); ring.push([ox + x / 10, oz + z / 10]); }
        rs.push(ring);
      }
      B.parts.push(rs);
    }
    out.push(B);
  }
  if (k > o + len) throw new Error('vertex stream overrun');
  return out;
}
const buildings = [];
const packs = new Map();
for (const t of M.tiles) {
  if (!packs.has(t.file)) packs.set(t.file, fs.readFileSync(path.join(DATA, t.file)));
  buildings.push(...parseSft5(packs.get(t.file), t.offset));
}
const cls = new Map();
for (const r of M.regions) {
  const a = JSON.parse(fs.readFileSync(path.join(DATA, r.attrs)));
  a.forEach((row, i) => cls.set(r.gid0 + i, row[1] || ''));
}
console.log(`${buildings.length} buildings`);

const ringArea = r => { let s = 0; for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
const inRing = (r, x, z) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, zi] = r[i], [xj, zj] = r[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; };
const inPart = (rs, x, z) => inRing(rs[0], x, z) && !rs.slice(1).some(h => inRing(h, x, z));
for (const B of buildings) {
  let a = 0, cx = 0, cz = 0;
  for (const rs of B.parts) { const r = rs[0], s = Math.abs(ringArea(r)); a += s; for (const [x, z] of r) { cx += x * s / r.length; cz += z * s / r.length; } }
  B.area = a; B.c = a > 0 ? [cx / a, cz / a] : B.parts[0][0][0];
}

// ---------- landmarks ----------
const marks = new Map();   // gid -> why
const places = [];
for (const [name, lat, lon, r] of LANDMARKS) {
  const [x, z] = toXZ(lat, lon);
  const hit = [];
  for (const B of buildings) {
    if (Math.abs(B.c[0] - x) > r + 300 || Math.abs(B.c[1] - z) > r + 300) continue;
    if (Math.hypot(B.c[0] - x, B.c[1] - z) <= r || B.parts.some(rs => inPart(rs, x, z))) { hit.push(B); if (!marks.has(B.gid)) marks.set(B.gid, name); }
  }
  const big = hit.reduce((m, B) => Math.max(m, B.area), 0);
  places.push({ name, x: +x.toFixed(1), z: +z.toFixed(1), buildings: hit.length, largest_m2: Math.round(big) });
}

// ---------- the occupancy raster: 0 free, 1 building, 2 carriageway, 3 water, 4 rail; parks flagged apart ----------
const b = M.bounds, X0 = b.min[0] - 100, Z0 = b.min[1] - 100;
const NX = Math.ceil((b.max[0] - X0 + 100) / CELL), NZ = Math.ceil((b.max[1] - Z0 + 100) / CELL);
const occ = new Uint8Array(NX * NZ), park = new Uint8Array(NX * NZ);
console.log(`raster ${NX} x ${NZ}`);
// fill polygons (rings, even-odd) by scanlines through cell centres
function fillRings(rings, grid, v) {
  let zmin = Infinity, zmax = -Infinity;
  for (const r of rings) for (const p of r) { zmin = Math.min(zmin, p[1]); zmax = Math.max(zmax, p[1]); }
  const j0 = Math.max(0, Math.ceil((zmin - Z0) / CELL - 0.5)), j1 = Math.min(NZ - 1, Math.floor((zmax - Z0) / CELL - 0.5));
  for (let j = j0; j <= j1; j++) {
    const z = Z0 + (j + 0.5) * CELL, xs = [];
    for (const r of rings) for (let i = 0, k = r.length - 1; i < r.length; k = i++) {
      const [xi, zi] = r[i], [xk, zk] = r[k];
      if ((zi > z) !== (zk > z)) xs.push(xi + (z - zi) / (zk - zi) * (xk - xi));
    }
    xs.sort((a, c) => a - c);
    for (let q = 0; q + 1 < xs.length; q += 2) {
      const i0 = Math.max(0, Math.ceil((xs[q] - X0) / CELL - 0.5)), i1 = Math.min(NX - 1, Math.floor((xs[q + 1] - X0) / CELL - 0.5));
      for (let i = i0; i <= i1; i++) grid[j * NX + i] = v;
    }
  }
}
function strokeLine(pts, half, grid, v) {
  for (let p = 0; p + 1 < pts.length; p++) {
    const [ax, az] = pts[p], [bx, bz] = pts[p + 1], dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - half - X0) / CELL)), i1 = Math.min(NX - 1, Math.ceil((Math.max(ax, bx) + half - X0) / CELL));
    const j0 = Math.max(0, Math.floor((Math.min(az, bz) - half - Z0) / CELL)), j1 = Math.min(NZ - 1, Math.ceil((Math.max(az, bz) + half - Z0) / CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = X0 + (i + 0.5) * CELL, z = Z0 + (j + 0.5) * CELL;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
      if (Math.hypot(x - ax - t * dx, z - az - t * dz) <= half && grid[j * NX + i] === 0) grid[j * NX + i] = v;
    }
  }
}
function polys(file) {   // SFL1: vertices, then triangles
  const buf = fs.readFileSync(path.join(DATA, file)), dv = new DataView(buf.buffer, buf.byteOffset);
  const nV = dv.getUint32(4, true), nI = dv.getUint32(8, true);
  const xz = [], tris = [];
  for (let i = 0; i < nV; i++) xz.push([dv.getFloat32(12 + 8 * i, true), dv.getFloat32(16 + 8 * i, true)]);
  for (let i = 0; i < nI; i += 3) tris.push([xz[dv.getUint32(12 + nV * 8 + 4 * i, true)], xz[dv.getUint32(16 + nV * 8 + 4 * i, true)], xz[dv.getUint32(20 + nV * 8 + 4 * i, true)]]);
  return tris;
}
for (const B of buildings) for (const rs of B.parts) fillRings(rs, occ, 1);
// a 2 m margin round every building
{
  const near = new Uint8Array(occ.length);
  for (let j = 1; j < NZ - 1; j++) for (let i = 1; i < NX - 1; i++) {
    const k = j * NX + i;
    if (occ[k] === 1 && (occ[k - 1] !== 1 || occ[k + 1] !== 1 || occ[k - NX] !== 1 || occ[k + NX] !== 1)) near[k] = 1;
  }
  for (let j = 1; j < NZ - 1; j++) for (let i = 1; i < NX - 1; i++) if (near[j * NX + i]) for (let b2 = -1; b2 <= 1; b2++) for (let a = -1; a <= 1; a++) occ[(j + b2) * NX + i + a] ||= 1;
}
for (const t of polys('water.bin')) fillRings([t], occ, 3);
for (const t of polys('parks.bin')) fillRings([t], park, 1);
// the historic gardens: on 10 m cells (park if any of its 2 m cells is), the park piece round each point
const G = 5, gx = Math.ceil(NX / G), gz = Math.ceil(NZ / G), coarse = new Uint8Array(gx * gz), gardenC = new Uint8Array(gx * gz);
for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) if (park[j * NX + i]) coarse[Math.floor(j / G) * gx + Math.floor(i / G)] = 1;
{
  const grow = coarse;
  const gardenHa = {};
  for (const [name, lat, lon] of GARDENS) {
    const [x, z] = toXZ(lat, lon), si = Math.floor((x - X0) / CELL / G), sj = Math.floor((z - Z0) / CELL / G);
    let s0 = -1;   // the nearest park cell to the point (the palace itself is a hole in the park), within 200 m
    for (let r = 0; r <= 20 && s0 < 0; r++) for (let b2 = -r; b2 <= r && s0 < 0; b2++) for (let a2 = -r; a2 <= r; a2++) if (grow[(sj + b2) * gx + si + a2]) { s0 = (sj + b2) * gx + si + a2; break; }
    if (s0 < 0) { console.log(`  garden ${name}: no park near`); continue; }
    if (gardenC[s0]) continue;
    const q = [s0]; gardenC[s0] = 1; let n = 0;
    while (q.length) { const k = q.pop(); n++; for (const d of [-1, 1, -gx, gx]) { const m = k + d; if (grow[m] && !gardenC[m]) { gardenC[m] = 1; q.push(m); } } }
    gardenHa[name] = (gardenHa[name] || 0) + n * (CELL * G) ** 2 / 1e4;
  }
  for (const [k, v] of Object.entries(gardenHa)) console.log(`  garden ${k}: ${Math.round(v)} ha`);
}
if (process.env.GARDEN_PGM) {   // a picture to check the gardens: park grey, gardens white
  const img = Buffer.alloc(gx * gz); for (let k = 0; k < gx * gz; k++) img[k] = gardenC[k] ? 255 : coarse[k] ? 90 : 0;
  fs.writeFileSync(process.env.GARDEN_PGM, Buffer.concat([Buffer.from(`P5 ${gx} ${gz} 255\n`), img]));
}
const inGarden = (x, z) => { const i = Math.floor((x - X0) / CELL / G), j = Math.floor((z - Z0) / CELL / G); return i >= 0 && j >= 0 && i < gx && j < gz && gardenC[j * gx + i] === 1; };
let worship = 0, garden = 0;
for (const B of buildings) {
  if (WORSHIP.has(cls.get(B.gid))) { if (!marks.has(B.gid)) { marks.set(B.gid, 'place of worship'); worship++; } }
  else if (inGarden(B.c[0], B.c[1]) && !marks.has(B.gid)) { marks.set(B.gid, 'historic garden'); garden++; }
}
console.log(`${marks.size} landmark buildings (${worship} places of worship, ${garden} in historic gardens)`);
const S = (() => { const f = fs.readFileSync(path.join(DATA, 'streets.bin')); return parseStreets(f.buffer.slice(f.byteOffset, f.byteOffset + f.length)); })();
const wayPts = w => { const a = []; for (let p = S.start[w]; p < S.start[w + 1]; p++) a.push([S.pts[2 * p], S.pts[2 * p + 1]]); return a; };
for (let w = 0; w < S.n; w++) strokeLine(wayPts(w), S.width[w] / 2 + 0.5, occ, 2);
// railways (infra_railways.bin is the twin's own line format: skip it if it is not lines)
try {
  const rails = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/raw/features/railways.geojson')));
  for (const f of rails.features) {
    const g = f.geometry, lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
    for (const l of lines) strokeLine(l.map(([lon, lat]) => toXZ(lat, lon)), 4, occ, 4);
  }
} catch (e) { console.warn('no railways:', e.message); }

// ---------- planting ----------
const rnd = (s => () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; })(2031);
const cellOf = (x, z) => { const i = Math.floor((x - X0) / CELL), j = Math.floor((z - Z0) / CELL); return i < 1 || j < 1 || i >= NX - 1 || j >= NZ - 1 ? -1 : j * NX + i; };
const clear = (x, z) => { const k = cellOf(x, z); if (k < 0) return false; for (const d of [0, -1, 1, -NX, NX]) if (occ[k + d]) return false; return true; };
const marked = (x, z) => inGarden(x, z) || places.some(p => Math.hypot(p.x - x, p.z - z) < 60);
const H = 4, hash = new Map(), trees = [];
const key = (i, j) => i * 100003 + j;
function plant(x, z, kind, h) {
  if (!clear(x, z) || marked(x, z)) return false;
  const i = Math.floor(x / H), j = Math.floor(z / H), r = Math.ceil(MIN_APART / H);
  for (let a = -r; a <= r; a++) for (let c = -r; c <= r; c++) for (const t of hash.get(key(i + a, j + c)) || []) if (Math.hypot(t.x - x, t.z - z) < MIN_APART) return false;
  const t = { x, z, kind, h };
  trees.push(t);
  const k = key(i, j); (hash.get(k) || hash.set(k, []).get(k)).push(t);
  return true;
}
// kinds: 0 street tree (lime, plane, maple), 1 broadleaf (oak, beech), 2 pine
let nStreet = 0, nPark = 0, nYard = 0;
for (let w = 0; w < S.n; w++) {
  if (STREET_SKIP.has(STREET_CLASSES[S.cls[w]])) continue;
  const pts = wayPts(w), off = S.width[w] / 2 + STREET_GAP;
  let carry = STREET_EVERY / 2;
  for (let p = 0; p + 1 < pts.length; p++) {
    const [ax, az] = pts[p], [bx, bz] = pts[p + 1], L = Math.hypot(bx - ax, bz - az);
    if (L < 1e-3) continue;
    const ux = (bx - ax) / L, uz = (bz - az) / L;
    for (let s = carry; s < L; s += STREET_EVERY) {
      for (const side of [-1, 1]) {
        const j = (rnd() - 0.5) * 2;
        if (plant(ax + ux * (s + j) - uz * off * side, az + uz * (s + j) + ux * off * side, 0, 9 + rnd() * 6)) nStreet++;
      }
      carry = s + STREET_EVERY - L;
    }
    if (carry < 0 || carry > STREET_EVERY) carry = STREET_EVERY / 2;
  }
}
// near buildings: a coarse mask of 10 m cells within YARD_NEAR of one
const C10 = 10, nx10 = Math.ceil(NX * CELL / C10), nz10 = Math.ceil(NZ * CELL / C10), nearB = new Uint8Array(nx10 * nz10);
{
  const r = Math.ceil(YARD_NEAR / C10);
  for (const B of buildings) {
    if (B.area < 30) continue;
    const i = Math.floor((B.c[0] - X0) / C10), j = Math.floor((B.c[1] - Z0) / C10);
    for (let a = -r - 2; a <= r + 2; a++) for (let c = -r - 2; c <= r + 2; c++) { const ii = i + a, jj = j + c; if (ii >= 0 && jj >= 0 && ii < nx10 && jj < nz10) nearB[jj * nx10 + ii] = 1; }
  }
}
for (const [every, keep, want] of [[PARK_EVERY, PARK_KEEP, 'park'], [YARD_EVERY, YARD_KEEP, 'yard']]) {
  for (let z = Z0 + every / 2; z < Z0 + NZ * CELL; z += every) for (let x = X0 + every / 2; x < X0 + NX * CELL; x += every) {
    const px = x + (rnd() - 0.5) * every * 0.8, pz = z + (rnd() - 0.5) * every * 0.8, k = cellOf(px, pz);
    if (k < 0 || rnd() > keep) continue;
    const inPark = park[k] === 1;
    if (want === 'park' ? !inPark : inPark || !nearB[Math.floor((pz - Z0) / C10) * nx10 + Math.floor((px - X0) / C10)]) continue;
    const pine = rnd() < (want === 'park' ? 0.25 : 0.15);
    const h = pine ? 14 + rnd() * 10 : want === 'park' ? 11 + rnd() * 11 : 6 + rnd() * 8;
    if (plant(px, pz, pine ? 2 : 1, h)) want === 'park' ? nPark++ : nYard++;
  }
}
console.log(`${trees.length} trees: ${nStreet} street, ${nPark} park, ${nYard} yard`);

// ---------- out ----------
// trees.bin 'TRE1': u32 n, f32 x[n], f32 z[n], u16 height (dm)[n], u8 kind[n], u8 shade[n] (colour variant 0..2)
const n = trees.length, out = Buffer.alloc(8 + n * 12);
out.write('TRE1', 0, 'latin1'); out.writeUInt32LE(n, 4);
trees.forEach((t, i) => {
  out.writeFloatLE(t.x, 8 + 4 * i); out.writeFloatLE(t.z, 8 + 4 * n + 4 * i);
  out.writeUInt16LE(Math.round(t.h * 10), 8 + 8 * n + 2 * i);
  out[8 + 10 * n + i] = t.kind; out[8 + 11 * n + i] = Math.floor(rnd() * 3);
});
fs.writeFileSync(path.join(DATA, 'trees.bin'), out);
fs.writeFileSync(path.join(DATA, 'trees.bin.gz'), zlib.gzipSync(out, { level: 9 }));
fs.writeFileSync(path.join(DATA, 'trees.bin.br'), zlib.brotliCompressSync(out));
const gids = [...marks.keys()].sort((a, c) => a - c);
fs.writeFileSync(path.join(DATA, 'landmarks.json'), JSON.stringify({
  about: 'Buildings that keep their face in the twin\'s greening (no green roof, no climbing plants): scripts/29_greening.mjs',
  trees: { total: n, street: nStreet, park: nPark, yard: nYard },
  worship, garden, places, gardens: [...new Set(GARDENS.map(g => g[0]))], gids,
}));
console.log(`wrote trees.bin (${(out.length / 1e6).toFixed(1)} MB) and landmarks.json (${gids.length} gids)`);
