// The ground, off the page: holds the terrain grid, fetches and decodes its tiles, meshes a tile
// at the detail the page asks for, and drapes the land / water / park polygons on it. Meshes go
// straight to the render worker when there is a port to it (gfx.js worker mode), else back to the
// page. The page keeps only the tile list and which tiles are in (for its level-of-detail choice).
//
//   { op: 'init', meta?, dir, version, gz, imagery? }  meta: terrain.json, or none (polygons only);
//                                                 imagery: basemap.json's (pipeline basemap)
//   { op: 'fetch', order }                        -> { op: 'tile', k } per tile, then { op: 'all' }
//   { op: 'mesh', k, step, id, sat?, node?, texNode?, hidden? } -> { op: 'mesh', id, k, step, empty, spec? }
//                                                 node: a quadtree node of tile k ({ id, i0, j0, nx, nz }
//                                                 in grid cells; default the whole tile, id = k).
//                                                 sat: textured with texNode's image ('tex:<id>'; default
//                                                 node's own), which covers node: uv into its part
//   { op: 'imagery', id, k, level } / { op: 'imagery', id, node, px }
//                                                 -> the image to the renderer (setTexture), then
//                                                 { op: 'imagery', id, ok }: a level of the tile's
//                                                 own images, or `node` fetched from the WMS at px
//   { op: 'imagerySet', tiles }                   the tiles' own images come from this list from now on
//   { op: 'polys', jobs: [{ name, url, minY, sub, mat, id, gz? }] } -> { op: 'polys', found, ms, specs? }
//   { op: 'port', port }
//   { op: 'canals', url, hexUrl, on, minWidth, depth } -> carves the streets at least minWidth m wide
//                                                 into the terrain as canals depth m deep (canals.js), or
//                                                 removes them; draws them ('poly:canals') and hands them to
//                                                 the flood fluid, then { op: 'canals', tiles, stats }:
//                                                 the tiles to mesh again
//                                                 (gates?, residual?: as for 'drainage')
//   { op: 'canalStats', url, minWidth }            -> { op: 'canalStats', minWidth, ways, km, kmBySource }
//   { op: 'drainage', gates?, residual? }          gates 'auto' | 'closed' | 'open' where canals meet a river;
//                                                 residual: a receding flood leaves what cannot run off
//   { op: 'traffic', url, minWidth, kind, spray }   the pontoon streets (traffic.js): cars ('car', street mode)
//                                                 or boats ('boat', channel mode) on the streets at least
//                                                 minWidth m wide; spray: sprayers along the channels wet
//                                                 their hexes against the fire -> { op: 'traffic', … }
//   { op: 'view', x, z, dist }                     the camera's target and distance: traffic is drawn near it
//   { op: 'heat', url, on, urban?, people?, restart?, t?, rate?, show? }  a hot day (heat-sim.js): the
//                                                 temperature over the hexes near the camera ('temp': over
//                                                 the air outside the city; 'cooling': what the channels
//                                                 change) and vapour rising off the channels -> { op: 'heat', … }
//   { op: 'rise', hold?, go? }                     the barriers on the map: hold them in the ground, or let
//                                                 them rise (for the films: they rise while the camera watches)
//   { op: 'trees', url, on }                       the green city's trees (trees.bin, scripts/29_greening.mjs): drawn
//                                                 in 1 km squares near the camera (view)

import { Terrain, drape, subdivide, loadPolys } from './terrain.js';
import { setDataVersion, setParts, dataUrl, fetchBin } from './dataurl.js';
import { FloodSim } from './flood-sim.js';
import { FireSim } from './fire-sim.js';
import { parseHexGrid, hexLocator } from './hex-grid.js';
import { parseStreets, selectStreets, carve, hexCanals, canalRibbons, gapSquares } from './canals.js';
import { Traffic, CAR_MATS, Builder } from './traffic.js';
import { HeatSim } from './heat-sim.js';

// PangeAI's H3 hexes (hex.bin), shared by the water and the fire; read once the terrain is all in
let hexGrid = null;
const hexes = url => (hexGrid ||= Promise.all([inited.then(() => fetchBin(url, gz)), allTiles]).then(([b]) => parseHexGrid(b)));   // downloads while the tiles come in

let T = null, port = null, gz = false, imagery = null, dir = '';
let initDone;
const inited = new Promise(r => { initDone = r; });   // init sets gz: data fetched before it waits
const PART_VERTS = 100000;

const buffersOf = spec => (spec.parts || [spec]).flatMap(q => [q.pos, q.nrm, q.idx, q.uv]).filter(Boolean).map(a => a.buffer);
/** Hand a finished mesh to the renderer: straight to the render worker, or back to the page. */
function send(id, spec, reply) {
  if (port) { port.postMessage({ op: 'addMesh', args: [id, spec] }, buffersOf(spec)); postMessage(reply); }
  else postMessage({ ...reply, spec }, buffersOf(spec));
}

self.onmessage = async ({ data: d }) => {
  if (d.op === 'port') { port = d.port; return; }
  if (d.op === 'init') {
    setDataVersion(d.version); setParts('', d.parts); gz = d.gz; imagery = d.imagery || null; dir = d.dir;
    initDone();
    if (d.meta) {
      T = new Terrain(d.meta, new Uint16Array(d.meta.nx * d.meta.nz).fill(d.meta.nodata));
      T.dir = d.dir; T.gz = gz;
      T.onTile = k => postMessage({ op: 'tile', k });
    } else tilesIn?.();
    return;
  }
  if (d.op === 'flood') { flood(d); return; }
  if (d.op === 'fire') { fire(d); return; }
  if (d.op === 'canals') { canals(d); return; }
  if (d.op === 'canalStats') { canalStats(d); return; }
  if (d.op === 'drainage') { setDrainage(d); return; }
  if (d.op === 'traffic') { setTraffic(d); return; }
  if (d.op === 'view') { view = d; if (traffic && !trafficTimer) trafficTick(); if (heatOn) heatDirty = true; if (curtainOn && !sprinklerTimer) sprinklerTick(); if (treesOn) treesNear(); return; }
  if (d.op === 'heat') { heat(d); return; }
  if (d.op === 'rise') { setRise(d); return; }
  if (d.op === 'trees') { setTrees(d); return; }
  if (d.op === 'fetch') { await T.fetchTiles(d.order); tilesIn(); postMessage({ op: 'all' }); return; }
  if (d.op === 'mesh') {
    const m = T.tileMesh(d.node || T.meta.tiles[d.k], d.step);
    if (!m.idx.length) { postMessage({ op: 'mesh', id: d.id, k: d.k, step: d.step, empty: true }); return; }
    const sat = d.sat && imagery?.tiles[d.k];
    const n = d.node, tn = d.texNode;
    if (sat && n && tn && tn.id !== n.id) {
      const su = (n.nx - 1) / (tn.nx - 1), sv = (n.nz - 1) / (tn.nz - 1), ou = (n.i0 - tn.i0) / (tn.nx - 1), ov = (n.j0 - tn.j0) / (tn.nz - 1);
      for (let i = 0; i < m.uv.length; i += 2) { m.uv[i] = ou + m.uv[i] * su; m.uv[i + 1] = ov + m.uv[i + 1] * sv; }
    }
    send(d.id, { mat: sat ? `tex:${tn?.id ?? n?.id ?? d.k}` : 'terrain', pos: m.pos, nrm: m.nrm, idx: m.idx, uv: sat ? m.uv : undefined, position: [m.origin[0], 0, m.origin[1]], hidden: !!d.hidden },
      { op: 'mesh', id: d.id, k: d.k, step: d.step });
    return;
  }
  // another set of tile images for the basemap (the aerial photos, or a bonus-model layer); the WMS stays
  if (d.op === 'imagerySet') { if (imagery) imagery = { ...imagery, tiles: d.tiles }; return; }
  if (d.op === 'imagery') {
    let ok = false;
    try {
      const r = await fetch(d.node ? wmsUrl(d.node, d.px) : dataUrl(dir + imagery.tiles[d.k][d.level].file));
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const bmp = await createImageBitmap(await r.blob());
      const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d');
      g.drawImage(bmp, 0, 0);
      bmp.close();
      // row 0 is the tile's northern edge, which is uv v = 0 (terrain.js tileMesh)
      const px = new Uint8Array(g.getImageData(0, 0, c.width, c.height).data.buffer);
      hillshade(px, c.width, c.height, d.node || T.meta.tiles[d.k]);
      const args = [String(d.id), c.width, c.height, px];
      if (port) port.postMessage({ op: 'setTexture', args }, [px.buffer]);
      else postMessage({ op: 'texture', args }, [px.buffer]);
      ok = true;
    } catch { /* the tile keeps what it had */ }
    postMessage({ op: 'imagery', id: d.id, ok });
    return;
  }
  if (d.op === 'polys') {
    const t0 = performance.now(), found = {};
    for (const j of d.jobs) {
      let poly = null;
      try { poly = await loadPolys(j.url, j.gz ?? gz); } catch { }   // gz: false for blob meshes made in the page
      found[j.name] = !!poly;
      if (j.name === 'water' && poly?.idx.length) { shore = shoreOf(poly); bankWalls = null; if (liveFlood) { gateKey = ''; gatesPosted = ''; sendGates(liveFlood); } }
      if (!poly?.idx.length || (j.name === 'land' && T)) continue;   // land only where there is no DEM
      const p = j.sub && T ? subdivide(poly.xz, poly.idx, T.cell * 4) : poly;
      const m = drape(p, T, 0, j.minY);
      send(j.id, { mat: j.mat, hidden: !!j.hidden, parts: splitIndexed(m.pos, m.nrm, m.idx) }, { op: 'part', id: j.id });
    }
    postMessage({ op: 'polys', found, ms: performance.now() - t0 });
  }
};

// The photos are drawn unlit (render-core.js), so hills would look flat: shade them from the
// terrain, as the Map ground is (GROUND_FRAGMENT's light and strength), relief a little steeper.
const SHADE = 0.6, SHADE_Z = 1.6, LIGHT = (l => l.map(v => v / Math.hypot(...l)))([-0.55, 0.75, 0.62]);
/** Multiply an RGBA image covering grid rect n ({ i0, j0, nx, nz }) by the terrain's hillshade. */
function hillshade(px, W, H, n) {
  const C = T.cell, at = (i, j) => { const h = T.at(i, j); return Number.isNaN(h) ? null : h; };
  const flat = Math.min(1.15, 0.55 + 0.6 * LIGHT[1]);
  const S = new Float32Array(n.nx * n.nz);
  for (let b = 0; b < n.nz; b++) for (let a = 0; a < n.nx; a++) {
    const i = n.i0 + a, j = n.j0 + b, h = at(i, j) ?? 0;
    const hx = ((at(i + 1, j) ?? h) - (at(i - 1, j) ?? h)) * SHADE_Z, hz = ((at(i, j + 1) ?? h) - (at(i, j - 1) ?? h)) * SHADE_Z;
    const l = Math.hypot(hx, 2 * C, hz);
    const s = (-hx * LIGHT[0] + 2 * C * LIGHT[1] - hz * LIGHT[2]) / l;
    S[b * n.nx + a] = 1 - SHADE + SHADE * Math.min(1.15, Math.max(0, 0.55 + 0.6 * s)) / flat;
  }
  for (let y = 0; y < H; y++) {
    const fj = (y + 0.5) / H * (n.nz - 1), j = Math.min(n.nz - 2, fj | 0), v = fj - j;
    for (let x = 0; x < W; x++) {
      const fi = (x + 0.5) / W * (n.nx - 1), i = Math.min(n.nx - 2, fi | 0), u = fi - i, k = j * n.nx + i;
      const f = (S[k] * (1 - u) + S[k + 1] * u) * (1 - v) + (S[k + n.nx] * (1 - u) + S[k + n.nx + 1] * u) * v;
      const o = (y * W + x) * 4;
      px[o] = Math.min(255, px[o] * f); px[o + 1] = Math.min(255, px[o + 1] * f); px[o + 2] = Math.min(255, px[o + 2] * f);
    }
  }
}

/** WMS GetMap for a quadtree node: its vertices' extent, north-up, the long side `px` pixels. */
function wmsUrl(n, px) {
  const w = imagery.wms, C = T.cell;
  const x0 = T.x0 + n.i0 * C, z0 = T.z0 + n.j0 * C, x1 = x0 + (n.nx - 1) * C, z1 = z0 + (n.nz - 1) * C;
  const lon = x => w.lon0 + x * w.lonPerM, lat = z => w.lat0 - z * w.latPerM;
  const s = px / Math.max(x1 - x0, z1 - z0);
  const W = Math.max(1, Math.round((x1 - x0) * s)), H = Math.max(1, Math.round((z1 - z0) * s));
  return `${w.url}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=${w.layer}&STYLES=&CRS=EPSG:4326` +
    `&BBOX=${lat(z1)},${lon(x0)},${lat(z0)},${lon(x1)}&WIDTH=${W}&HEIGHT=${H}&FORMAT=image/jpeg`;
}

/**
 * An indexed mesh in pieces of at most PART_VERTS vertices (triangles in order, each piece with
 * the vertices it uses): the renderer adds pieces a few a frame (render-core.js).
 */
function splitIndexed(pos, nrm, idx) {
  const parts = [], map = new Int32Array(pos.length / 3).fill(-1);
  let tri = 0;
  while (tri * 3 < idx.length) {
    const used = [], out = [];
    for (; tri * 3 < idx.length; tri++) {
      let fresh = 0;
      for (let c = 0; c < 3; c++) if (map[idx[tri * 3 + c]] < 0) fresh++;
      if (used.length + fresh > PART_VERTS && out.length) break;
      for (let c = 0; c < 3; c++) {
        const v = idx[tri * 3 + c];
        if (map[v] < 0) { map[v] = used.length; used.push(v); }
        out.push(map[v]);
      }
    }
    const P = new Float32Array(used.length * 3), N = new Float32Array(used.length * 3);
    used.forEach((v, i) => { P.set(pos.subarray(v * 3, v * 3 + 3), i * 3); N.set(nrm.subarray(v * 3, v * 3 + 3), i * 3); map[v] = -1; });
    parts.push({ pos: P, nrm: N, idx: Uint32Array.from(out) });
  }
  return parts;
}

// ---------- flood water (flood-sim.js): { op: 'flood', url, scenario: 0 | 1 | 2 | -1 } ----------
// Steps the fluid ~15 times a second while it moves and sends the wet cells as one mesh.
const FLOOD_ID = 'flood:water';
const SIM_PER_TICK = 1.0;    // seconds of simulated time per tick (15 s a second): the water takes ~10-15 s to spread
const SETTLED = 400;         // seconds of simulated time after which a flood has settled
const RECEDE_PER_TICK = 4.0; // a receding flood with residual water runs slower down to the rivers: 60 s a second
let floodSim = null, floodTimer = 0, floodFrame = 0, tilesIn;
// the fluids read the ground as surveyed: the carved canals reach the flood through setCanals
const surveyed = (x, z) => T ? T.sample(x, z, true) : 0;
// with canals, a second fluid runs the same flood without them (same gates, same residual water
// rule), for the comparison in the panel
let baseSim = null, canalHex = null, drainage = { gates: 'auto', residual: false, barriers: false, barrierH: 1.2 }, gateKey = '';
/** The drainage settings a message changes (gates, residual water, bank barriers and their crest). */
// The comparison fluid: without the canals (same drainage) while there are canals; with bank barriers
// on, the same fluid (canals and all) without the barriers (crest -Infinity: they never hold), so the
// panel and the damage compare like with like (behind barriers the fluid runs on its own physics).
let floodRun = 0;   // counts restarts of the flood, so the damage tally starts afresh with each
const wantBase = () => drainage.barriers || !!canalHex;
const baseKind = () => drainage.barriers ? 'barriers' : 'canals';
const baseConfig = () => drainage.barriers ? { canals: canalHex, ...drainage, barrierH: -Infinity } : { canals: null, ...drainage };
/** Make, configure (the water starts again) or drop the comparison fluid to match the settings. */
function syncBase(sim) {
  if (!wantBase()) { baseSim = null; return; }
  baseSim ||= new FloodSim(sim.h, surveyed);
  baseSim.configure(baseConfig());
  baseSim.reset();
  baseSim.setScenario(sim.scenario);
  baseSim.pump = baseSim.hasCanals ? sim.pump : 0;
  baseSim.pumpBusy = baseSim.pump > 0;
}
const mergeDrainage = d => {
  for (const k of ['gates', 'residual', 'barriers', 'barrierH']) if (d[k] !== undefined && d[k] !== null) drainage[k] = d[k];
  return drainage;
};
const allTiles = new Promise(r => { tilesIn = r; });   // the fluid reads the ground once: wait for all of it
/** The fluid (made once, with the canals and drainage as they are), and the comparison fluid. */
function fluid(url) {
  return floodSim ||= hexes(url).then(h => {
    const sim = new FloodSim(h, surveyed);
    sim.configure({ canals: canalHex, ...drainage });
    liveFlood = sim; locate ||= hexLocator(h);
    syncBase(sim);
    return sim;
  });
}
async function flood(d) {
  const sim = await fluid(d.url);
  sim.setScenario(d.scenario);
  baseSim?.setScenario(d.scenario);
  if (!floodTimer) tick();
}
/** A fluid's own end: a flood settles after SETTLED; a receding one once dry and no hex is drawn any more
 *  (a drawn hex stays until HIDE, under WET: stopping at wet 0 left its last mesh on screen), or (residual water) still. */
const finished = s => s.pumpBusy ? false : s.scenario >= 0 ? s.t > SETTLED : s.residual ? s.settled : s.wet === 0 && !s.drawn;
// In a wildfire with no flood on, the water on the land (what an earlier flood left) is not drawn:
// the picture is the fire, the channels and the sprinklers
let fireShown = false;
function sendFloodMesh(sim) {
  let m = sim.mesh();   // always: it keeps shown and drawn up to date
  if (fireShown && sim.scenario < 0) m = { idx: [] };
  if (!m.idx.length) {   // nothing wet: one degenerate triangle replaces the last mesh
    m.pos = new Float32Array(9); m.nrm = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]); m.idx = new Uint32Array([0, 1, 2]);
  }
  // one mesh, not pieces: the renderer swaps a whole mesh in one upload, so the water never flickers
  send(FLOOD_ID, { mat: 'floodWater', pos: m.pos, nrm: m.nrm, idx: m.idx }, { op: 'part', id: FLOOD_ID });
}
async function tick() {
  const sim = await floodSim;
  const dt = sim.scenario < 0 && sim.residual ? RECEDE_PER_TICK : SIM_PER_TICK;
  sim.step(dt);
  baseSim?.step(dt);
  const done = finished(sim) && (!baseSim || finished(baseSim));
  // the water is uploaded every other tick (7.5 a second, smooth enough to watch) and on the last one
  if (done || floodFrame++ % 2 === 0) {
    sendFloodMesh(sim);
    sendChannelWater(sim);
  }
  sendGates(sim);
  postMessage({
    op: 'flood', wet: sim.wet, t: sim.t, done, scenario: sim.scenario, land: sim.land, residual: sim.residual,
    baseLand: baseSim?.land ?? null, baseKind: baseKind(), run: floodRun,
    channelHexes: sim.shown.reduce((a, v) => a + (v === 2), 0), pump: sim.pump,
    ...(sim.hasCanals ? {
      canalWater: sim.canalWater, canalCap: sim.canalCap,
      gates: sim.gates.length, gatesOpen: sim.gateOpen.reduce((a, v) => a + v, 0), gateMode: sim.gateMode,
      released: sim.released, intake: sim.intake,
    } : {}),
    ...(sim.bankBarriers ? { barriers: sim.bankEdges().length, overtopped: sim.bankOver ? sim.bankOver.reduce((a, v) => a + v, 0) : 0, barrierH: sim.barrierH } : {}),
  });
  postDamage(sim, done);
  floodTimer = done ? 0 : setTimeout(tick, 66);
}
// ---------- live damage (damage.js): the state per hex, a few times a second ----------
// { op: 'floodDepth', depth, base?, scenario, done }: water standing on the land per hex (m; the
// canals' share and the rivers themselves left out), and the same without canals when they are on.
// { op: 'fireState', state, done }: 0 unburnt, 1..7 burning, 255 burnt out, per hex.
const DAMAGE_EVERY = 4;      // ticks between two posts (~0.25 s of flood, 0.4 s of fire)
let damageTick = 0, fireDamageTick = 0;
// While a flood is on, only its own land counts (the hexes JRC's flood reaches, as FloodSim.measure
// does): the thin fringe that seeps past them and drains away is the fluid's, not the flood's.
function landDepth(s) {
  const { n, source } = s.h, d = s.d, cap = s.cap, out = new Float32Array(n);
  const target = s.scenario >= 0 ? s.h.depth[s.scenario] : null;
  for (let i = 0; i < n; i++) {
    if (source[i] || (target && !(target[i] > 0))) continue;
    const v = cap ? d[i] - cap[i] : d[i];
    out[i] = v > 0 ? v : 0;
  }
  return out;
}
function postDamage(sim, done) {
  if (!done && damageTick++ % DAMAGE_EVERY) return;
  const depth = landDepth(sim), base = baseSim ? landDepth(baseSim) : null;
  postMessage({ op: 'floodDepth', depth, base, baseKind: baseKind(), run: floodRun, scenario: sim.scenario, done }, base ? [depth.buffer, base.buffer] : [depth.buffer]);
}
function postFire(sim, done, off = false) {
  if (!done && fireDamageTick++ % DAMAGE_EVERY) return;
  const state = off ? null : sim.state.slice();
  postMessage({ op: 'fireState', state, done }, state ? [state.buffer] : []);
}
// The water in the channels: the canal layer's ribbons and merged cells (chanGeo, made with the canals)
// at each hex's water level, never above the street level, drawn where it stands above the bed.
let chanGeo = null, chanSent = false;
function channelGeometry(meshes) {
  const parts = meshes.filter(m => m.idx.length);
  if (!parts.length || !locate) return null;
  const nv = parts.reduce((a, m) => a + m.pos.length / 3, 0), ni = parts.reduce((a, m) => a + m.idx.length, 0);
  const pos = new Float32Array(nv * 3), idx = new Uint32Array(ni), hex = new Int32Array(nv), top = new Float32Array(nv), bed = new Float32Array(nv);
  let v = 0, t = 0;
  for (const m of parts) {
    for (let k = 0; k < m.idx.length; k++) idx[t++] = m.idx[k] + v;
    for (let k = 0; k < m.pos.length / 3; k++, v++) {
      const x = m.pos[3 * k], z = m.pos[3 * k + 2];
      pos[3 * v] = x; pos[3 * v + 2] = z;
      hex[v] = locate(x, z);
      bed[v] = m.pos[3 * k + 1];
      top[v] = m.top ? m.top[k] : bed[v];   // the street level at the canal's centreline
    }
  }
  const hexes = Int32Array.from(new Set(hex.filter(h => h >= 0)));   // the hexes the channels run through
  return { pos, idx, hex, top, bed, hexes, last: new Float32Array(hexes.length).fill(NaN), fresh: true };
}
/**
 * Send the channel water again, but only when it changed: a hex's level by more than CHAN_EPS m, or
 * a hex came or went (the fluid steps ~15 times a second; the channels mostly sit still).
 */
const CHAN_EPS = 0.01;
function sendChannelWater(sim) {
  const G = chanGeo;
  if (!G || !sim.surf) {
    if (chanSent) { const e = EMPTY(); send('flood:channels', { mat: 'channelWater', pos: e.pos, nrm: e.nrm, idx: e.idx }, { op: 'part', id: 'flood:channels' }); chanSent = false; }
    return;
  }
  let changed = false;
  for (let k = 0; k < G.hexes.length; k++) {
    const h = G.hexes[k], y = sim.shown[h] ? sim.surf[h] : NaN, was = G.last[k];
    if (Number.isNaN(y) !== Number.isNaN(was) || Math.abs(y - was) > CHAN_EPS) { changed = true; G.last[k] = y; }
  }
  if (!changed && chanSent && !G.fresh) return;   // (new channels replace the old ones' water even when dry)
  G.fresh = false;
  const n = G.hex.length, pos = new Float32Array(G.pos), nrm = new Float32Array(n * 3), wet = new Uint8Array(n);
  // each vertex at its hex's level, smoothed along the ribbon (its neighbours 5 m either way, same
  // side) so the water does not step at every hex border; never above the street level
  let lev = new Float32Array(n), next = new Float32Array(n);
  for (let v = 0; v < n; v++) { const h = G.hex[v]; lev[v] = h >= 0 && sim.shown[h] ? sim.surf[h] : NaN; }
  for (let pass = 0; pass < 3; pass++) {
    for (let v = 0; v < n; v++) {
      const l = lev[v];
      if (l !== l) { next[v] = l; continue; }   // NaN: no water
      let s = l, c = 1;
      if (v >= 2 && Math.abs(lev[v - 2] - l) < 1) { s += lev[v - 2]; c++; }
      if (v + 2 < n && Math.abs(lev[v + 2] - l) < 1) { s += lev[v + 2]; c++; }
      next[v] = s / c;
    }
    [lev, next] = [next, lev];
  }
  for (let v = 0; v < n; v++) {
    nrm[3 * v + 1] = 1;
    const l = lev[v];
    if (l !== l) continue;
    const y = Math.min(l, G.top[v] - 0.05);
    pos[3 * v + 1] = y;
    wet[v] = y > G.bed[v] + 0.02 ? 2 : 1;
  }
  const out = new Uint32Array(G.idx.length);
  let m = 0;
  for (let t = 0; t < G.idx.length; t += 3) {
    const a = G.idx[t], b = G.idx[t + 1], c = G.idx[t + 2];
    if (wet[a] && wet[b] && wet[c] && (wet[a] === 2 || wet[b] === 2 || wet[c] === 2)) { out[m++] = a; out[m++] = b; out[m++] = c; }
  }
  const x = m ? { pos, nrm, idx: out.slice(0, m) } : EMPTY();
  send('flood:channels', { mat: 'channelWater', pos: x.pos, nrm: x.nrm, idx: x.idx }, { op: 'part', id: 'flood:channels' });
  chanSent = true;
}

// Flood barriers: the fluid has a gate on every hex edge from a hex with channels to a river or lake
// hex (flood-sim.js). On the map each is a barrier where a channel reaches that bank: a wall across
// the channel at its point nearest the river hex, as wide as the channel, from below its bed to
// the fluid's crest (barrierH) above the street.
const BARRIER_THICK = 1.0;   // m: a gate's wall along the channel (its crest: the fluid's barrierH over the street)
let canalWays = null, gatePlaces = [], gatesPosted = '';
/** Where each of the fluid's gates stands: { x, z, ux, uz (along the channel), w (its width) }. */
function placeGates(sim) {
  if (!sim.gates.length || !canalWays || !locate) return [];
  const { S, ways } = canalWays, { x: hx, z: hz } = sim.h, byHex = new Map();
  sim.gates.forEach((g, n) => { (byHex.get(g.i) || byHex.set(g.i, []).get(g.i)).push(n); });
  const best = sim.gates.map(() => null);
  for (const w of ways) for (let p = S.start[w]; p < S.start[w + 1] - 1; p++) {
    const ax = S.pts[2 * p], az = S.pts[2 * p + 1], bx = S.pts[2 * p + 2], bz = S.pts[2 * p + 3];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-3) continue;
    const steps = Math.ceil(len / 2), ux = (bx - ax) / len, uz = (bz - az) / len;
    for (let s = 0; s <= steps; s++) {
      const x = ax + (bx - ax) * s / steps, z = az + (bz - az) * s / steps, list = byHex.get(locate(x, z));
      if (!list) continue;
      for (const n of list) {
        const j = sim.gates[n].j, d = Math.hypot(x - hx[j], z - hz[j]);
        if (!best[n] || d < best[n].d) best[n] = { d, x, z, ux, uz, w: S.width[w] };
      }
    }
  }
  return best.map((b, n) => b || { x: sim.gates[n].x, z: sim.gates[n].z, ux: 1, uz: 0, w: 8 });
}
// The bank barriers (flood-sim.js bankBarriers): the fluid holds the water at each hex edge from the land
// to a river or lake, but the hex edges zigzag across the water and the land. On the map the barriers
// stand on the real shore instead: the outline of the water polygons (water.bin), cut into pieces of
// SHORE_PIECE m, each piece belonging to the nearest bank edge of its own hex (within SHORE_NEAR m), so
// it shows that edge's state; up to the crest the fluid uses (barrierH over the land hex's ground),
// orange where the river spills over it. Before the water polygons are in, the hex edges stand in.
const SHORE_PIECE = 20, SHORE_NEAR = 120;
let bankWalls = null, shore = null;
/** The water polygons' outline: the triangle edges only one triangle has (shared edges cancel, also between polygons). */
function shoreOf({ xz, idx }) {
  const seen = new Map(), r = v => Math.round(v * 10);
  for (let t = 0; t < idx.length; t += 3) for (let e = 0; e < 3; e++) {
    const u = idx[t + e], v = idx[t + (e + 1) % 3];
    const a = `${r(xz[2 * u])},${r(xz[2 * u + 1])}`, b = `${r(xz[2 * v])},${r(xz[2 * v + 1])}`;
    const k = a < b ? a + '|' + b : b + '|' + a;
    if (seen.has(k)) seen.delete(k); else seen.set(k, [xz[2 * u], xz[2 * u + 1], xz[2 * v], xz[2 * v + 1]]);
  }
  const out = [];
  for (const [ax, az, bx, bz] of seen.values()) {
    const len = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(len / SHORE_PIECE));
    for (let s = 0; s < n; s++) out.push([ax + (bx - ax) * s / n, az + (bz - az) * s / n, ax + (bx - ax) * (s + 1) / n, az + (bz - az) * (s + 1) / n]);
  }
  return out;
}
/** The hex edge of bank edge k: its two shared corners, or null. */
function bankEdgeLine(sim, { i, j }) {
  const { corners } = sim.h, near = (m, p) => Math.hypot(corners[i * 12 + 2 * m] - corners[j * 12 + 2 * p], corners[i * 12 + 2 * m + 1] - corners[j * 12 + 2 * p + 1]) < 1;
  const shared = [];
  for (let m = 0; m < 6; m++) for (let p = 0; p < 6; p++) if (near(m, p)) shared.push([corners[i * 12 + 2 * m], corners[i * 12 + 2 * m + 1]]);
  return shared.length >= 2 ? { a: shared[0], b: shared[1] } : null;
}
const segDist = (x, z, [ax, az], [bx, bz]) => {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz, s = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
  return Math.hypot(x - ax - s * dx, z - az - s * dz);
};
/** The walls on the map: [{ k (bank edge), a: [x, z], b: [x, z] }]. */
function wallsOf(sim) {
  if (bankWalls) return bankWalls;
  const bank = sim.bankEdges(), lines = bank.map(e => bankEdgeLine(sim, e));
  if (!shore || !locate) return lines.map((l, k) => l && { k, ...l }).filter(Boolean);   // not cached: the shore comes later
  const byHex = new Map();
  bank.forEach((e, k) => { for (const h of [e.i, e.j]) (byHex.get(h) || byHex.set(h, []).get(h)).push(k); });
  const out = [];
  for (const [ax, az, bx, bz] of shore) {
    const x = (ax + bx) / 2, z = (az + bz) / 2, list = byHex.get(locate(x, z));
    if (!list) continue;
    let best = -1, bd = SHORE_NEAR;
    for (const k of list) { const l = lines[k]; if (!l) continue; const d = segDist(x, z, l.a, l.b); if (d < bd) { bd = d; best = k; } }
    if (best >= 0) out.push({ k: best, a: [ax, az], b: [bx, bz] });
  }
  return bankWalls = out;
}
function bankMeshes(sim) {
  const hold = new Builder(), over = new Builder(), f = riseFactor();
  if (sim.bankBarriers && f > 0) {
    const walls = wallsOf(sim), bank = sim.bankEdges(), ground = (x, z) => { const y = T?.sample(x, z, true); return Number.isFinite(y) ? y : NaN; };
    walls.forEach(w => {
      const k = w.k, [ax, az] = w.a, [bx, bz] = w.b, len = Math.hypot(bx - ax, bz - az);
      const ga = ground(ax, az), gb = ground(bx, bz);
      if (!(len > 0) || Number.isNaN(ga) || Number.isNaN(gb)) return;
      const y0 = Math.min(ga, gb) - 0.3, top = Math.max(sim.b[bank[k].i] + sim.barrierH, Math.max(ga, gb) + 0.3);
      (sim.bankOver?.[k] ? over : hold).box((ax + bx) / 2, (az + bz) / 2, (bx - ax) / len, (bz - az) / len, len, 0.8, y0, (top - y0) * f);
    });
  }
  return [['barriers:hold', 'barrier', hold.done()], ['barriers:over', 'barrierOver', over.done()]];
}
/** The barriers on the map, open and shut, sent again only when one changes. */
function sendGates(sim) {
  const f = riseFactor();
  const key = `${sim.gates.length}:${sim.gateOpen?.join('') ?? ''}|${sim.bankBarriers}:${sim.barrierH}:${sim.bankBarriers && sim.bankOver ? sim.bankOver.join('') : ''}|${f}`;
  if (key === gateKey) return;
  const placesKey = `${sim.gates.length}:${sim.gateOpen?.join('') ?? ''}|${sim.bankBarriers}`;
  gateKey = key;
  for (const [id, mat, mesh] of bankMeshes(sim)) { const x = mesh || EMPTY(); send(id, { mat, pos: x.pos, nrm: x.nrm, idx: x.idx }, { op: 'part', id }); }
  if (gatePlaces.length !== sim.gates.length) gatePlaces = placeGates(sim);
  // where they are, for the panel's "fly to a gate" and the films (the bank barriers' midpoints too)
  if (placesKey !== gatesPosted) {
    gatesPosted = placesKey;
    const walls = sim.bankBarriers ? wallsOf(sim).filter((w, n) => n % 3 === 0).map(w => withY((w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2)) : [];
    postMessage({ op: 'gates', list: gatePlaces.map((g, n) => [g.x, g.z, sim.gateOpen[n], groundY(g.x, g.z)]), walls });
  }
  const open = new Builder(), shut = new Builder();
  if (f > 0) gatePlaces.forEach((g, n) => {
    const bed = T?.sample(g.x, g.z), top = T?.sample(g.x, g.z, true);
    if (!Number.isFinite(bed) || !Number.isFinite(top)) return;
    (sim.gateOpen[n] ? open : shut).box(g.x, g.z, g.ux, g.uz, BARRIER_THICK, g.w + 2, bed - 0.3, (top + sim.barrierH - (bed - 0.3)) * f);
  });
  for (const [id, mat, mesh] of [['gates:open', 'gateOpen', open.done()], ['gates:shut', 'gateShut', shut.done()]]) {
    const x = mesh || EMPTY();
    send(id, { mat, pos: x.pos, nrm: x.nrm, idx: x.idx }, { op: 'part', id });
  }
}
/** Restart the ticks if the fluid had stopped but has something to do again. */
function wake(sim) { if (!floodTimer && !finished(sim)) tick(); }

// ---------- wildfire spread (fire-sim.js): { op: 'fire', url, on } ----------
let fireSim = null, fireTimer = 0;
const EMPTY = () => ({ pos: new Float32Array(9), nrm: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), idx: new Uint32Array([0, 1, 2]) });
function sendFire(m) {
  for (const [id, mat, mesh] of [['fire:burning', 'fireBurning', m.burning], ['fire:burnt', 'fireBurnt', m.burnt]]) {
    const x = mesh.idx.length ? mesh : EMPTY();
    send(id, { mat, pos: x.pos, nrm: x.nrm, idx: x.idx }, { op: 'part', id });   // whole: no flicker
  }
}
async function fire(d) {
  fireSim ||= hexes(d.url).then(h => new FireSim(h, surveyed));
  const sim = liveFire = await fireSim;
  if (fireShown !== !!d.on) { fireShown = !!d.on; if (liveFlood) sendFloodMesh(liveFlood); }
  applyWet();
  const redesign = !!d.design !== !!sim.design;
  sim.setDesign(d.design);
  // the sprinkler line between the forest and the buildings (fire-sim.js setBarriers: a minimum cut,
  // placed again when the city changes)
  const barriers = !!d.barriers, changed = barriers !== !!sim.line || (barriers && redesign);
  if (changed) sim.setBarriers(barriers, d.homes);
  sendFireBarriers(sim, barriers);
  sim.setOn(d.on, d.on && (redesign || changed));   // the city or its defences changed under a burning fire: light it afresh
  if (!d.on) { clearTimeout(fireTimer); fireTimer = 0; sendFire({ burning: EMPTY(), burnt: EMPTY() }); postMessage({ op: 'fire', burning: 0, burnt: 0, homes: 0, done: true }); postFire(sim, true, true); return; }
  if (!fireTimer) fireTick();
}
// The water barriers on the map: a sprinkler line along each edge the fire cannot cross (from
// wildland into the homes). A pipe on the ground (drawn always) with a sprinkler head every
// SPRINKLER_EVERY m; the heads spray all the time, throwing water both ways along the line, so the
// strip stays soaked. The jets are drawn near the camera only (sprinklerTick), like the traffic.
const PIPE_W = 0.5, PIPE_H = 0.35, SPRINKLER_EVERY = 8, JET_TOP = 5, JET_REACH = 5.5;
let curtainOn = null, curtainKey = '', liveFire = null, sprinklerLines = [], sprinklerTimer = 0, jetsSent = false;
function sendFireBarriers(sim, on) {
  const key = `${on}|${sim._lineKey}|${sim.design}`;   // the pipes; the jets read riseFactor() as they go (held: laid but not yet spraying)
  if (key === curtainKey) return;
  curtainKey = key;
  curtainOn = on;
  const B = new Builder(), pts = [];
  sprinklerLines = [];
  if (on) {
    const { corners, nb } = sim.h, near = (k, m, q, p) => Math.hypot(corners[k * 12 + 2 * m] - corners[q * 12 + 2 * p], corners[k * 12 + 2 * m + 1] - corners[q * 12 + 2 * p + 1]) < 1;
    for (const e of sim.barrierEdges()) {
      const i = (e / 6) | 0, j = nb[e], shared = [];
      for (let m = 0; m < 6; m++) for (let p = 0; p < 6; p++) if (near(i, m, j, p)) shared.push([corners[i * 12 + 2 * m], corners[i * 12 + 2 * m + 1]]);
      if (shared.length < 2) continue;
      const [[ax, az], [bx, bz]] = shared, len = Math.hypot(bx - ax, bz - az);
      const ga = T?.sample(ax, az, true), gb = T?.sample(bx, bz, true);
      if (!(len > 0) || !Number.isFinite(ga) || !Number.isFinite(gb)) continue;
      pts.push(withY((ax + bx) / 2, (az + bz) / 2));
      sprinklerLines.push([ax, az, bx, bz, len]);
      // the pipe, in pieces along the ground
      const n = Math.max(1, Math.ceil(len / 10)), ux = (bx - ax) / len, uz = (bz - az) / len;
      for (let k = 0; k < n; k++) {
        const x = ax + (bx - ax) * (k + 0.5) / n, z = az + (bz - az) * (k + 0.5) / n, g = T.sample(x, z, true);
        if (Number.isFinite(g)) B.box(x, z, ux, uz, len / n + 0.2, PIPE_W, g - 0.1, PIPE_H + 0.1);
      }
    }
  }
  const x = B.done() || EMPTY();
  send('fire:barriers', { mat: 'sprinklerPipe', pos: x.pos, nrm: x.nrm, idx: x.idx }, { op: 'part', id: 'fire:barriers' });
  postMessage({ op: 'fireBarriers', on, hexes: on ? sim._line.hexes : 0, edges: on ? sim.barrierEdges().length : 0, heads: on ? sprinklerLines.reduce((a, l) => a + Math.floor(l[4] / SPRINKLER_EVERY) + 1, 0) : 0, pts });
  if (!sprinklerTimer) sprinklerTick();
}
/** The sprinklers' jets near the camera, a few times a second (their height grows as they rise). */
function sprinklerTick() {
  sprinklerTimer = 0;
  const f = riseFactor();
  if (!curtainOn || !sprinklerLines.length) { if (jetsSent) { sendJets(null); } return; }
  if (!view || view.dist > 4000 || f <= 0) sendJets(null);
  else {
    const B = new Builder(), r = Math.min(1800, Math.max(400, view.dist * 1.6)), t = performance.now() / 1000;
    for (const [ax, az, bx, bz, len] of sprinklerLines) {
      const mx = (ax + bx) / 2, mz = (az + bz) / 2;
      if ((mx - view.x) ** 2 + (mz - view.z) ** 2 > (r + len) ** 2) continue;
      const ux = (bx - ax) / len, uz = (bz - az) / len, n = Math.floor(len / SPRINKLER_EVERY);
      for (let k = 0; k <= n; k++) {
        const hx = ax + ux * k * SPRINKLER_EVERY, hz = az + uz * k * SPRINKLER_EVERY;
        if ((hx - view.x) ** 2 + (hz - view.z) ** 2 > r * r) continue;
        const g = T.sample(hx, hz, true);
        if (!Number.isFinite(g)) continue;
        B.box(hx, hz, ux, uz, 0.2, 0.2, g, 1.2);   // the riser
        // two jets, along the line both ways, swaying a little across it: together a curtain of water
        const ph = (hx * 0.37 + hz * 0.71) % 6.283;
        for (const dir of [1, -1]) {
          const a = Math.sin(t * 1.7 + ph + dir) * 0.35, c = Math.cos(a), sn = Math.sin(a);
          const jx = (ux * c - uz * sn) * dir, jz = (ux * sn + uz * c) * dir;
          jet(B, hx, hz, g + 1.2, jx, jz, JET_REACH * f, (JET_TOP * (0.85 + 0.15 * Math.sin(t * 3 + ph))) * f);
        }
      }
    }
    sendJets(B.done());
  }
  sprinklerTimer = setTimeout(sprinklerTick, view && view.dist < 4000 ? 150 : 400);
}
/** One jet: a ribbon from the nozzle up to `top` m and down onto the ground `reach` m away. */
function jet(B, x, z, y, jx, jz, reach, top) {
  const px = -jz, pz = jx, b = B.verts, SEG = 7;
  for (let k = 0; k <= SEG; k++) {
    const f = k / SEG, half = 0.1 + 0.9 * f, h = y + top * 4 * f * (1 - f) - 1.2 * f * f;
    const cx = x + jx * reach * f, cz = z + jz * reach * f;
    B.pos.push(cx + px * half, h, cz + pz * half, cx - px * half, h, cz - pz * half);
    B.nrm.push(0, 1, 0, 0, 1, 0);
    if (k) B.idx.push(b + 2 * k - 2, b + 2 * k - 1, b + 2 * k + 1, b + 2 * k - 2, b + 2 * k + 1, b + 2 * k);
  }
}
function sendJets(mesh) {
  if (!mesh && !jetsSent) return;
  jetsSent = !!mesh;
  const x = mesh || EMPTY();
  send('fire:jets', { mat: 'spray', pos: x.pos, nrm: x.nrm, idx: x.idx }, { op: 'part', id: 'fire:jets' });
}
async function fireTick() {
  const sim = await fireSim;
  sim.step();
  sendFire(sim.meshes());
  const done = sim.burning === 0;
  postMessage({ op: 'fire', burning: sim.burning, burnt: sim.burnt, homes: sim.homesReached, held: sim.design ? sim.held : 0, wet: sim.design ? sim.wetHexes : 0, done });
  postFire(sim, done);
  fireTimer = done || !sim.on ? 0 : setTimeout(fireTick, 100);
}

// ---------- streets into canals (canals.js) ----------
let streetsP = null, canalSeq = 0;
const streets = url => (streetsP ||= inited.then(() => fetchBin(url, gz)).then(parseStreets));
async function canalStats(d) {
  try {
    const sel = selectStreets(await streets(d.url), d.minWidth);
    postMessage({ op: 'canalStats', minWidth: d.minWidth, ways: sel.ways.length, km: sel.km, kmBySource: sel.kmBySource });
  } catch (e) { postMessage({ op: 'canalStats', minWidth: d.minWidth, error: String(e) }); }
}
async function canals(d) {
  const seq = ++canalSeq;
  let S, hex;
  try {
    [S] = await Promise.all([streets(d.url), allTiles]);
    hex = await hexes(d.hexUrl);
  } catch (e) { postMessage({ op: 'canals', tiles: [], error: String(e) }); return; }
  if (seq !== canalSeq) return;   // a newer request came in while this one waited
  if (!T) { postMessage({ op: 'canals', tiles: [], error: 'no terrain' }); return; }
  const sel = d.on ? selectStreets(S, d.minWidth) : { ways: [], km: 0, kmBySource: [0, 0, 0] };
  const c = carve(T, S, sel.ways, d.depth);
  canalHex = sel.ways.length ? { ...hexCanals(hex, hexLocator(hex), T, S, sel.ways), depth: d.depth } : null;
  // the layer: the canals as drawn ground
  const r = sel.ways.length ? canalRibbons(S, sel.ways, T) : EMPTY(), g = sel.ways.length ? gapSquares(T) : EMPTY();
  const parts = [r, g].filter(x => x.idx.length && sel.ways.length).flatMap(x => splitIndexed(x.pos, x.nrm, x.idx));
  locate ||= hexLocator(hex);
  chanGeo = sel.ways.length ? channelGeometry([r, g]) : null;
  canalWays = sel.ways.length ? { S, ways: sel.ways } : null;
  gatePlaces = []; gateKey = null; gatesPosted = '';   // placed and sent again for the new channels, or removed (sendGates)
  send('poly:canals', { mat: 'canal', parts: parts.length ? parts : [EMPTY()] }, { op: 'part', id: 'poly:canals' });
  // the flood finds them: both fluids start again, the one with canals and the one without
  mergeDrainage(d);
  const fresh = !floodSim;
  const sim = await fluid(d.hexUrl);
  if (!fresh) {
    sim.configure({ canals: canalHex, ...drainage });
  }
  floodRun++;
  syncBase(sim);
  sendGates(sim);
  sendChannelWater(sim);   // the old channels' water goes (the fluid restarted)
  setPump(sim);
  wake(sim);
  applyWet();
  const V = canalHex ? canalHex.V.reduce((a, v) => a + v, 0) : 0;
  postMessage({
    op: 'canals', tiles: c.tiles,
    stats: { on: !!d.on, minWidth: d.minWidth, depth: d.depth, ways: sel.ways.length, km: sel.km, kmBySource: sel.kmBySource,
      volume: c.volume, area: c.area, volumeInHexes: V, gates: sim.gates.length, merged: c.merged },
  });
}
// { op: 'drainage', gates?, residual? }: the gates and the residual water rule change on the running fluids
async function setDrainage(d) {
  mergeDrainage(d);
  if (!floodSim) return;
  const sim = await floodSim;
  sim.configure(drainage);
  // barriers and gates change where the water can go: the flood runs again from the start, so
  // their effect shows (the residual water rule alone changes the running fluid)
  if (d.barriers !== undefined || d.barrierH !== undefined || d.gates !== undefined || d.reset) {
    // a clean city (the films): no flood on, nothing on the land, and the locks hold the channels
    if (d.scenario !== undefined) { sim.setScenario(d.scenario); baseSim?.setScenario(d.scenario); }
    sim.reset();
    if (sim.pump > 0) sim.pumpBusy = true;   // the pumps fill the channels again
    floodRun++;
    syncBase(sim);
  } else if (baseSim) baseSim.configure(drainage.barriers ? { ...drainage, barrierH: -Infinity } : drainage);
  sendGates(sim);
  wake(sim);
}

// ---------- traffic on the pontoon streets (traffic.js) ----------
// Cars while the pontoons are raised to street level (street mode), boats once they are lowered into
// channels (channel mode); in a wildfire in channel mode, sprayers along the channels wet the hexes
// they run through, and the fire cannot spread into those.
const TRAFFIC_IDS = [...CAR_MATS, 'boatHull', 'boatCabin', 'spray'];
const TRAFFIC_HIDE = 7000;   // m of camera distance beyond which the vehicles (a few metres long) are not drawn
let traffic = null, trafficKey = '', trafficTimer = 0, trafficAt = 0, view = null, spray = false, wetHexes = 0;
let liveFlood = null, locate = null;
const trafficSent = new Map();   // id -> whether the last mesh sent was a real one (empty ones are sent once)
async function setTraffic(d) {
  spray = !!d.spray;
  const key = `${d.kind}|${d.minWidth}`;
  if (key !== trafficKey) {
    trafficKey = key;
    let S;
    try { [S] = await Promise.all([streets(d.url), allTiles]); } catch (e) { postMessage({ op: 'traffic', error: String(e) }); return; }
    if (key !== trafficKey) return;   // a newer request came in while this one waited
    traffic = new Traffic(S, selectStreets(S, d.minWidth).ways, d.kind);
    // points along the pontoon streets, for the films' camera (every PTS_EVERY m), and where vapour
    // rises off the channels on a hot day (every VAPOUR_EVERY m)
    const pts = [], src = [];
    for (let wi = 0; wi < traffic.ways.length; wi++) {
      for (let s = PTS_EVERY / 2; s < traffic.len[wi]; s += PTS_EVERY) { const p = traffic.at(wi, s); pts.push(withY(p.x, p.z)); }
      for (let s = VAPOUR_EVERY / 2; s < traffic.len[wi]; s += VAPOUR_EVERY) { const p = traffic.at(wi, s); src.push(p.x, p.z); }
    }
    vapourSrc = d.kind === 'boat' ? Float32Array.from(src) : null;
    postMessage({ op: 'trafficPts', kind: d.kind, pts, sprayers: d.kind === 'boat' ? traffic.sprayers.map(([x, z]) => withY(x, z)) : [] });
    // street mode: the pontoon streets drawn at street level (channel mode draws the canals instead)
    const m = d.kind === 'car' && traffic.ways.length ? canalRibbons(S, traffic.ways, T, true) : EMPTY();
    send('poly:pontoons', { mat: 'pontoonStreet', parts: m.idx.length ? splitIndexed(m.pos, m.nrm, m.idx) : [EMPTY()] }, { op: 'part', id: 'poly:pontoons' });
  }
  await applyWet();
  if (floodSim) { const sim = await floodSim; setPump(sim); wake(sim); }
  trafficStatus(0, 0);
  if (!trafficTimer) trafficTick();
}
/** The fire's wet hexes: those the channels run through, while the sprayers are on. */
async function applyWet() {
  if (!fireSim) return;
  const sim = await fireSim;
  let wet = null;
  wetHexes = 0;
  if (spray && canalHex && traffic?.kind === 'boat') {
    wet = new Uint8Array(sim.h.n);
    for (let i = 0; i < wet.length; i++) if (canalHex.V[i] > 0) { wet[i] = 1; wetHexes++; }
  }
  sim.setSpray(wet);
}
function trafficStatus(shown, sprayers) {
  postMessage({ op: 'traffic', kind: traffic?.kind, vehicles: traffic?.n ?? 0, shown, sprayers, first: trafficFirst, sprayersAll: spray && traffic ? traffic.sprayers.length : 0, wetHexes });
}
/**
 * Channel mode: the channels are kept filled from the rivers (flood-sim.js pump), NAV_DEPTH m deep
 * for the boats (at most 80 % of the channel), nearly full (90 %) in a wildfire.
 */
const NAV_DEPTH = 1.0, BOAT_DRAFT = 0.4;
function setPump(sim) {
  const depth = canalHex?.depth ?? 0;
  const to = traffic?.kind === 'boat' && sim.hasCanals && depth > 0 ? (spray ? 0.9 * depth : Math.min(NAV_DEPTH, 0.8 * depth)) : 0;
  if (to > sim.pump) sim.pumpBusy = true;   // wake() runs the fluid until they are filled
  sim.pump = to;
  if (baseSim?.hasCanals) { if (to > baseSim.pump) baseSim.pumpBusy = true; baseSim.pump = to; }   // the barriers' comparison has the canals too
}
/** The water level the fluid draws at (x, z) (flood-sim.js mesh), where it is deep enough for a boat; else NaN. */
function waterAt(x, z) {
  const sim = liveFlood, h = locate ? locate(x, z) : -1;
  if (!sim?.surf || h < 0 || !sim.shown[h] || sim.wdepth[h] < BOAT_DRAFT) return NaN;
  // in the channel: never above the street level, as the channel water is drawn
  return sim.shown[h] === 2 ? Math.min(sim.surf[h], (T?.sample(x, z, true) ?? Infinity) - 0.05) : sim.surf[h];
}
const groundAt = (x, z) => T ? T.sample(x, z) : 0;
let lastShown = -1, lastSprayers = -1, trafficFirst = null;
function trafficTick() {
  trafficTimer = 0;
  if (!traffic) return;
  const now = performance.now(), dt = trafficAt ? Math.min(0.25, (now - trafficAt) / 1000) : 0;
  trafficAt = now;
  traffic.step(dt);
  let verts = 0, shown = 0, sprayers = 0;
  if (view && view.dist < TRAFFIC_HIDE) {
    const r = Math.min(4500, Math.max(400, view.dist * 1.3));
    const m = traffic.meshes({ x: view.x, z: view.z, r, detail: view.dist < 1500 }, groundAt, waterAt, spray);
    shown = m.shown; sprayers = m.sprayers; trafficFirst = m.first;
    const got = new Map(m.meshes);
    for (const mat of TRAFFIC_IDS) {
      const mesh = got.get(mat);
      if (mesh) verts += mesh.pos.length / 3;
      sendTraffic(mat, mesh);
    }
  } else for (const mat of TRAFFIC_IDS) sendTraffic(mat, null);
  if (shown !== lastShown || sprayers !== lastSprayers) { lastShown = shown; lastSprayers = sprayers; trafficStatus(shown, sprayers); }
  // 10 updates a second (fewer when many are in view, few while none are drawn): each is an upload
  trafficTimer = setTimeout(trafficTick, !verts ? 250 : verts > 40000 ? 200 : 100);
}
function sendTraffic(mat, mesh) {
  const id = `traffic:${mat}`;
  if (!mesh && trafficSent.get(id) === false) return;
  trafficSent.set(id, !!mesh);
  const x = mesh || EMPTY();
  send(id, { mat, pos: x.pos, nrm: x.nrm, idx: x.idx }, { op: 'part', id });   // whole: no flicker
}

// ---------- the barriers rising (films) ----------
// hold: the barriers stay in the ground (drawn 0 high) until go: then they rise over RISE_MS.
const RISE_MS = 4000;
let rise = { hold: false, t0: 0 }, riseTimer = 0;
function riseFactor() {
  if (rise.hold) return 0;
  if (!rise.t0) return 1;
  const t = Math.min(1, (performance.now() - rise.t0) / RISE_MS);
  return t >= 1 ? 1 : Math.round((1 - Math.pow(1 - t, 3)) * 50) / 50;   // eased out, in 50 steps
}
function setRise(d) {
  if (d.hold) rise = { hold: true, t0: 0 };
  if (d.go || (d.release && rise.hold)) rise = { hold: false, t0: performance.now() };
  riseTick();
}
function riseTick() {
  clearTimeout(riseTimer); riseTimer = 0;
  if (liveFlood) sendGates(liveFlood);
  if (curtainOn && !sprinklerTimer) sprinklerTick();
  if (!rise.hold && rise.t0 && performance.now() - rise.t0 < RISE_MS + 100) riseTimer = setTimeout(riseTick, 80);
  else if (!rise.hold) rise.t0 = 0;
}

// ---------- a hot day (heat-sim.js) ----------
// The temperature over the hexes near the camera, draped on the ground in HEAT_BINS classes ('heat0'..),
// and vapour rising off the channels' water (drawn as puffs: how many follows the evaporation rate;
// the puffs are a picture of it, not a simulation of the vapour).
const PTS_EVERY = 50, VAPOUR_EVERY = 14;
/** The ground as surveyed at (x, z) (m; 0 off the terrain), and [x, z, y] rounded, for the films' camera. */
const groundY = (x, z) => { const y = T?.sample(x, z, true); return Number.isFinite(y) ? Math.round(y * 10) / 10 : 0; };
const withY = (x, z) => [Math.round(x), Math.round(z), groundY(x, z)];
const HEAT_EDGES = { temp: [-2, -1.5, -1, -0.5, -0.25, 0.25, 0.5, 1, 1.5, 2, 2.5], cooling: [-1.5, -1, -0.5, -0.25, -0.1, Infinity, Infinity, Infinity, Infinity, Infinity, Infinity] };
const HEAT_SKIP = 5;   // the class between -0.25 and +0.25 K ('cooling': less than 0.1 K cooler): not drawn, the map shows through
const HEAT_IDS = Array.from({ length: 12 }, (_, k) => `heat${k}`);
let heatDrawn = 0, heatUntil = 22, heatSim = null, heatOn = false, heatTimer = 0, heatRate = 0.35, heatShow = 'temp', heatDirty = true, heatN = 0, vapourSrc = null, heatBase = null;
const heatSent = new Map();
async function heat(d) {
  if (d.urban) { heatBase = { urban: d.urban, people: d.people }; heatSim = null; }
  if (d.rate) heatRate = d.rate;
  if (d.until) heatUntil = Math.min(22, d.until);   // the clock stops there (a film holds it while the camera rides)
  if (d.show) { heatShow = d.show; heatDirty = true; }
  heatOn = !!d.on;
  if (!heatOn) {
    clearTimeout(heatTimer); heatTimer = 0;
    for (const id of [...HEAT_IDS, 'vapour']) sendHeatMesh(id, null);
    return;
  }
  if (!heatSim && heatBase) {
    const h = await hexes(d.url);
    locate ||= hexLocator(h);
    heatSim = new HeatSim(h, heatBase.urban, heatBase.people);
  }
  if (!heatSim) return;
  if (d.restart) heatSim.reset(d.t ?? 6);
  heatDirty = true;
  if (!heatTimer) heatTick();
}
function heatTick() {
  heatTimer = 0;
  if (!heatOn || !heatSim) return;
  const sim = heatSim, fl = liveFlood, A = canalHex?.A;
  // channel water's share of each hex: where the fluid has water in the channels (channel mode)
  sim.chan.fill(0);
  if (fl?.shown && A && traffic?.kind === 'boat') for (let i = 0; i < sim.chan.length; i++) if (fl.shown[i] === 2 && A[i] > 0) sim.chan[i] = Math.min(1, A[i] / sim.h.area[i]);
  const done = sim.t >= 22;
  if (!done && sim.t < heatUntil) sim.step(Math.min(heatRate * 0.1, heatUntil - sim.t));
  if (heatDirty || heatN++ % 5 === 0) { heatDirty = false; sendHeatMap(sim); }
  sendVapour(sim);
  postMessage({ op: 'heat', ...sim.stats(), done, drawn: heatDrawn, view: !!view });
  heatTimer = setTimeout(heatTick, 100);
}
/** The hexes near the camera, draped on the ground, one mesh per class. */
function sendHeatMap(sim) {
  const out = HEAT_IDS.map(() => ({ pos: [], idx: [] }));
  heatDrawn = 0;
  if (view && T) {
    const { n, x, z, corners, source } = sim.h, edges = HEAT_EDGES[heatShow];
    const R = Math.min(7000, Math.max(1500, view.dist * 3)), L = view.dist < 900 ? 6 : view.dist < 2500 ? 3 : 1;
    // on the ground itself (the lift orders it under the streets), and not over the carved channels:
    // a vertex on a carved cell drops its triangles, so the channels stay open
    const cut = T.cut, C = T.cell, nx = T.nx;
    const y = (px, pz) => {
      if (cut) { const i = Math.round((px - T.x0) / C), j = Math.round((pz - T.z0) / C); if (i >= 0 && j >= 0 && i < nx && cut[j * nx + i] > 0) return NaN; }
      const v = T.sample(px, pz, true);
      return Number.isFinite(v) ? v : NaN;
    };
    for (let i = 0; i < n; i++) {
      if (source[i] || (x[i] - view.x) ** 2 + (z[i] - view.z) ** 2 > R * R) continue;
      const v = heatShow === 'cooling' ? sim.a[i] - sim.a0[i] : sim.a[i];
      let k = 0;
      while (k < edges.length && v >= edges[k]) k++;
      if (k === HEAT_SKIP || k >= 12) continue;
      const M = out[k];
      heatDrawn++;
      for (let m = 0; m < 6; m++) {
        const ax = corners[i * 12 + 2 * m], az = corners[i * 12 + 2 * m + 1], m2 = (m + 1) % 6;
        const bx = corners[i * 12 + 2 * m2], bz = corners[i * 12 + 2 * m2 + 1];
        drapeTri(M, x[i], z[i], ax, az, bx, bz, L, y);
      }
    }
  }
  out.forEach((M, k) => {
    if (!M.idx.length) { sendHeatMesh(HEAT_IDS[k], null); return; }
    const pos = new Float32Array(M.pos), nrm = new Float32Array(pos.length);
    for (let q = 1; q < nrm.length; q += 3) nrm[q] = 1;
    sendHeatMesh(HEAT_IDS[k], { pos, nrm, idx: new Uint32Array(M.idx) });
  });
}
/** Triangle (a, b, c) split L times along each side, each vertex at the ground (NaN: the corner drops out). */
function drapeTri(M, ax, az, bx, bz, cx, cz, L, y) {
  const base = M.pos.length / 3, row = [];
  let v = 0;
  for (let r = 0; r <= L; r++) {
    row.push(v);
    for (let c = 0; c <= L - r; c++) {
      const u = r / L, w = c / L, px = ax + (bx - ax) * u + (cx - ax) * w, pz = az + (bz - az) * u + (cz - az) * w;
      M.pos.push(px, y(px, pz), pz);
      v++;
    }
  }
  const at = (r, c) => base + row[r] + c, ok = q => Number.isFinite(M.pos[3 * q + 1]);
  const tri = (p, q, s) => { if (ok(p) && ok(q) && ok(s)) M.idx.push(p, q, s); };
  for (let r = 0; r < L; r++) for (let c = 0; c < L - r; c++) {
    tri(at(r, c), at(r + 1, c), at(r, c + 1));
    if (c < L - r - 1) tri(at(r + 1, c), at(r + 1, c + 1), at(r, c + 1));
  }
  for (let q = base; q < M.pos.length / 3; q++) if (!ok(q)) M.pos[3 * q + 1] = 0;
}
// vapour: puffs rising off the channel water near the camera, drifting downwind; a share of the
// sources puffs, in proportion to the evaporation rate (E_PEAK mm/h: all of them)
const E_PEAK = 0.9, PUFFS = 5, PUFF_RISE = 28, PUFF_DRIFT = 14, PUFF_MIN = 0.25;
const WIND_TO = (247.5 + 180) * Math.PI / 180, WX = Math.sin(WIND_TO), WZ = -Math.cos(WIND_TO);
function sendVapour(sim) {
  const fl = liveFlood;
  if (!view || view.dist > 3500 || !vapourSrc || !fl?.shown || !(sim.E > 0)) { sendHeatMesh('vapour', null); return; }
  // every source puffs from a little evaporation on (PUFF_MIN of them at once), all of them at E_PEAK
  const B = new Builder(), r = Math.min(1800, Math.max(500, view.dist * 2)), share = Math.min(1, PUFF_MIN + (1 - PUFF_MIN) * sim.E / E_PEAK), now = performance.now() / 1000;
  for (let k = 0; k < vapourSrc.length; k += 2) {
    const sx = vapourSrc[k], sz = vapourSrc[k + 1];
    if ((sx - view.x) ** 2 + (sz - view.z) ** 2 > r * r) continue;
    const hash = ((k * 2654435761) >>> 0) / 4294967296;
    if (hash > share) continue;
    const h = locate(sx, sz);
    if (h < 0 || fl.shown[h] !== 2) continue;
    const w = Math.min(fl.surf[h], (T?.sample(sx, sz, true) ?? Infinity) - 0.05);
    if (!Number.isFinite(w)) continue;
    for (let p = 0; p < PUFFS; p++) {
      const age = (now * 0.1 + hash * 7 + p / PUFFS) % 1;
      const size = (1.5 + 5 * age) * (sim.E / E_PEAK * 0.6 + 0.4) * (age < 0.7 ? 1 : (1 - age) / 0.3);
      if (size < 0.2) continue;
      const cx = sx + WX * PUFF_DRIFT * age + Math.sin(hash * 40 + p) * 2, cz = sz + WZ * PUFF_DRIFT * age + Math.cos(hash * 40 + p) * 2;
      const ring = [];
      for (let q = 0; q < 6; q++) ring.push([cx + size * Math.cos(q * Math.PI / 3), cz + size * Math.sin(q * Math.PI / 3)]);
      B.prism(ring, w + 0.3 + age * PUFF_RISE, size * 0.8);
    }
  }
  sendHeatMesh('vapour', B.done());
}
function sendHeatMesh(id, mesh) {
  const key = `heat:${id}`;
  if (!mesh && heatSent.get(key) === false) return;
  heatSent.set(key, !!mesh);
  const x = mesh || EMPTY();
  send(key, { mat: id, pos: x.pos, nrm: x.nrm, idx: x.idx }, { op: 'part', id: key });
}

// ---------- the green city's trees (trees.bin, scripts/29_greening.mjs) ----------
// Low-poly trees standing on the terrain: a trunk (a three-sided prism) and a crown, round (broadleaf:
// three rings of six) or a cone (pine), in one of three greens. They are built in 1 km squares
// within TREE_NEAR of the camera's target (more when it is further out, none from TREE_FAR), and a square
// is emptied again once it is well out of reach, so the GPU holds the trees round the view, not 160,000.
const TREE_SQ = 1000, TREE_FAR = 12000;
const TREE_MATS = ['treeTrunk', 'treeCrown0', 'treeCrown1', 'treeCrown2', 'treePine'];
let treesP = null, treesOn = false;
const treeSquares = new Map();   // key -> 'built' (its meshes are in) | 'busy'
function parseTrees(buf) {
  const dv = new DataView(buf), n = dv.getUint32(4, true);
  if (String.fromCharCode(...new Uint8Array(buf, 0, 4)) !== 'TRE1') throw new Error('trees.bin: bad magic');
  const t = { n, x: new Float32Array(buf.slice(8, 8 + 4 * n)), z: new Float32Array(buf.slice(8 + 4 * n, 8 + 8 * n)),
    h: new Uint16Array(buf.slice(8 + 8 * n, 8 + 10 * n)), kind: new Uint8Array(buf, 8 + 10 * n, n), shade: new Uint8Array(buf, 8 + 11 * n, n) };
  // by square
  t.sq = new Map();
  for (let i = 0; i < n; i++) {
    const k = `${Math.floor(t.x[i] / TREE_SQ)}_${Math.floor(t.z[i] / TREE_SQ)}`;
    (t.sq.get(k) || t.sq.set(k, []).get(k)).push(i);
  }
  return t;
}
async function setTrees(d) {
  treesOn = !!d.on;
  if (treesOn) { treesP ||= Promise.all([inited.then(() => fetchBin(d.url, gz)), allTiles]).then(([b]) => parseTrees(b)); await treesP; }
  if (!treesOn) { for (const k of treeSquares.keys()) dropSquare(k); return; }
  treesNear();
}
function dropSquare(k) {
  treeSquares.delete(k);
  for (const m of TREE_MATS) send(`trees:${k}:${m}`, { mat: m, ...EMPTY() }, { op: 'part', id: `trees:${k}:${m}` });
}
async function treesNear() {
  if (!treesOn || !view || !treesP) return;
  const t = await treesP, r = view.dist > TREE_FAR ? -1 : Math.min(5000, Math.max(1800, view.dist * 1.3));
  const near = (k, rr) => { const [a, b] = k.split('_').map(Number); const cx = (a + 0.5) * TREE_SQ, cz = (b + 0.5) * TREE_SQ; return Math.hypot(cx - view.x, cz - view.z) < rr + TREE_SQ * 0.71; };
  for (const k of [...treeSquares.keys()]) if (!near(k, r * 1.4)) dropSquare(k);
  if (r < 0) return;
  const want = [...t.sq.keys()].filter(k => !treeSquares.has(k) && near(k, r));
  for (const k of want) { treeSquares.set(k, 'built'); buildSquare(t, k); }
}
function buildSquare(t, k) {
  const B = TREE_MATS.map(() => ({ pos: [], nrm: [], idx: [] }));
  const put = (m, p, nr) => { const g = B[m]; g.pos.push(...p); g.nrm.push(...nr); return g.pos.length / 3 - 1; };
  for (const i of t.sq.get(k)) {
    const x = t.x[i], z = t.z[i], y = T ? T.sample(x, z) : 0;
    if (!Number.isFinite(y)) continue;
    const h = t.h[i] / 10, rot = (i * 2.399963) % (2 * Math.PI), pine = t.kind[i] === 2;
    // trunk: three sides, to under the crown
    {
      const g = B[0], rt = Math.max(0.18, h * 0.022), ht = h * (pine ? 0.35 : 0.45), v0 = g.pos.length / 3;
      for (let q = 0; q < 3; q++) {
        const a = rot + q * 2 * Math.PI / 3, cx = Math.cos(a), cz = Math.sin(a);
        put(0, [x + rt * cx, y - 0.3, z + rt * cz], [cx, 0, cz]); put(0, [x + rt * cx, y + ht, z + rt * cz], [cx, 0, cz]);
      }
      for (let q = 0; q < 3; q++) { const a = v0 + 2 * q, b = v0 + 2 * ((q + 1) % 3); g.idx.push(a, b, a + 1, b, b + 1, a + 1); }
    }
    if (pine) {
      // a cone from a third of the way up, six sides
      const g = B[4], R = h * 0.2, y0 = y + h * 0.28, v0 = g.pos.length / 3;
      put(4, [x, y + h, z], [0, 1, 0]);
      for (let q = 0; q < 6; q++) { const a = rot + q * Math.PI / 3, cx = Math.cos(a), cz = Math.sin(a); put(4, [x + R * cx, y0, z + R * cz], [cx * 0.8, 0.6, cz * 0.8]); }
      put(4, [x, y0 + 0.5, z], [0, -1, 0]);
      for (let q = 0; q < 6; q++) { const a = v0 + 1 + q, b = v0 + 1 + (q + 1) % 6; g.idx.push(v0, a, b, v0 + 7, b, a); }
    } else {
      // a round crown: three staggered rings of six between a bottom and a top point (an ellipsoid, roughly)
      const m = 1 + t.shade[i], g = B[m], R = h * (t.kind[i] === 0 ? 0.3 : 0.36), ry = h * 0.34, yc = y + h * 0.64, v0 = g.pos.length / 3;
      const vert = (dx, dy, dz) => { const l = Math.hypot(dx / R, dy / ry, dz / R) || 1; put(m, [x + dx, yc + dy, z + dz], [dx / R / l, dy / ry / l, dz / R / l]); };
      vert(0, ry, 0);
      const LAT = [0.95, 0.15, -0.6];   // ring latitudes (radians), top to bottom
      LAT.forEach((la, r) => { for (let q = 0; q < 6; q++) { const a = rot + (q + r * 0.5) * Math.PI / 3; vert(R * Math.cos(la) * Math.cos(a), ry * Math.sin(la), R * Math.cos(la) * Math.sin(a)); } });
      vert(0, -ry * 0.85, 0);
      const ring = (r, q) => v0 + 1 + r * 6 + ((q % 6) + 6) % 6, bot = v0 + 19;
      for (let q = 0; q < 6; q++) {
        g.idx.push(v0, ring(0, q), ring(0, q + 1));
        for (let r = 0; r < 2; r++) g.idx.push(ring(r, q), ring(r + 1, q), ring(r, q + 1), ring(r, q + 1), ring(r + 1, q), ring(r + 1, q + 1));
        g.idx.push(bot, ring(2, q + 1), ring(2, q));
      }
    }
  }
  TREE_MATS.forEach((m, j) => {
    const g = B[j], id = `trees:${k}:${m}`;
    const spec = g.idx.length ? { pos: Float32Array.from(g.pos), nrm: Float32Array.from(g.nrm), idx: Uint32Array.from(g.idx) } : EMPTY();
    send(id, { mat: m, castShadow: true, ...spec }, { op: 'part', id });
  });
}
