// What the redesign changes, drawn over the map as an SVG layer that follows the camera:
//
//  - Movers: in Redesign 2031, arcs from where people leave (homes on the flood plain and among forest,
//    hazards.bin design = 1, gathered into ~1.5 km districts) to the new quarters (hex.bin quarter
//    hexes, joined into their clusters), as wide as the people they carry. The plan places the movers
//    in all quarters together; the arcs send each district to the nearest quarter with room left, an
//    illustration of the move, not a list of who goes where.
//  - Infrastructure: while a river flood is on, the substations the worst case reaches (data/projects/
//    resilience.geojson, scripts/25_resilience.py): red today, green and labelled with their plinth in
//    the redesign, the railway raised on embankments as green lines, and (pumps.json, when present)
//    the drainage pumping stations as blue squares labelled with their m³/s.
//  - Sprinklers: while the wildfire is on in Redesign 2031, the wetting line along the forest edge
//    (sprinklers.json, scripts/26_sprinklers.py) as cyan dots, one per 50 m cell, and each stretch's
//    pump as a teal square labelled with its L/s; with it the fire-safe edge (firesafe.json,
//    scripts/28_firesafe.py): smoke-camera towers as slate triangles, firefighting water as navy
//    circles (suction points at open water) and diamonds (buried tanks).
//  - Fountains: while the heat is on in Redesign 2031, the drinking and mist fountains (fountains.json,
//    scripts/27_fountains.py) as sky-blue drops, labelled with the people within reach.
//
// Points are projected with the twin's own camera (position, look-at, 35° vertical field of view) and
// stood on the terrain, so the overlay stays put while the map moves. It never takes a click.
//
//   import { startOverlay } from './overlay.js';
//   startOverlay({ camera, canvas, terrain: () => terrain, hz, origin: M.origin, mx, mz, url })

import { parseHexGrid } from './hex-grid.js';
import { fetchBin } from './dataurl.js';

const DISTRICT_M = 2500;      // origins gathered into squares this wide
const MIN_PEOPLE = 500;       // smaller flows are not drawn
const MAX_FLOWS = 18;         // only the largest flows: the move, not a tangle
const ARC_LIFT = 0.12;        // arc height, as a share of its length
const LABEL_WITHIN = 7000;    // m from the camera to its target: closer than this the pins say their plinth
const LINE_POINTS = 40;       // most points kept per railway line
const SVGNS = 'http://www.w3.org/2000/svg';

const CSS = `#overlay { position: fixed; inset: 0; pointer-events: none; overflow: visible; transition: opacity .6s; }
#overlay .mv { fill: none; stroke: #7c3aed; stroke-linecap: round; opacity: .75; stroke-dasharray: 2 10; animation: ov-flow 1.4s linear infinite; }
#overlay .mv-base { fill: none; stroke: #7c3aed; stroke-linecap: round; opacity: .18; }
#overlay .dst { fill: #7c3aed; stroke: #fff; stroke-width: 2; }
#overlay .sub { stroke: #fff; stroke-width: 1.5; }
#overlay .sub.risk { fill: #b4232a; } #overlay .sub.safe { fill: #2d8a5b; }
#overlay .pump { fill: #1d6fd1; stroke: #fff; stroke-width: 2; }
#overlay .spr { fill: #22d3ee; opacity: .85; }
#overlay .spump { fill: #0e7490; stroke: #fff; stroke-width: 2; }
#overlay .tower { fill: #1e293b; stroke: #fff; stroke-width: 2; }
#overlay .fw { fill: #1e3a8a; stroke: #fff; stroke-width: 1.5; }
#overlay .fount { fill: #0ea5e9; stroke: #fff; stroke-width: 2; }
#overlay .rail { fill: none; stroke: #2d8a5b; stroke-width: 3; stroke-dasharray: 6 4; opacity: .9; }
#overlay text { font: 700 11px system-ui, sans-serif; fill: #10261b; paint-order: stroke; stroke: #fff; stroke-width: 3px; }
#overlay .key { font: 600 12px system-ui, sans-serif; }
@keyframes ov-flow { to { stroke-dashoffset: -24; } }`;

function el(tag, attrs = {}, parent) {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  parent?.append(e);
  return e;
}

/** A projector for the camera as it is now: world (x, y, z) -> screen [px, py] or null behind. */
function projector(cam, W, H) {
  const [ex, ey, ez] = cam.p, [tx, ty, tz] = cam.t;
  let fx = tx - ex, fy = ty - ey, fz = tz - ez;
  const fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
  // right = f x up(0,1,0), up' = right x f
  let rx = -fz, rz = fx; const rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl;
  const ux = -rz * fy, uy = rz * fx - rx * fz, uz = rx * fy;
  const k = 1 / Math.tan((cam.fov || 35) * Math.PI / 360), aspect = W / H;
  return (x, y, z) => {
    const dx = x - ex, dy = y - ey, dz = z - ez;
    const d = dx * fx + dy * fy + dz * fz;
    if (d < 1) return null;
    const sx = (dx * rx + dz * rz) / d * k / aspect, sy = (dx * ux + dy * uy + dz * uz) / d * k;
    return [(sx + 1) / 2 * W, (1 - sy) / 2 * H];
  };
}

export async function startOverlay(o) {
  const { hz } = o;
  if (!hz || document.getElementById('overlay')) return;
  const [, hexBuf, res, pumpData, sprData, fountData, safeData] = await Promise.all([
    hz.load(),   // side by side with the files below, not before them
    fetchBin(o.url('hex.bin')),
    fetch(o.url('resilience.geojson')).then(r => (r.ok ? r.json() : null)).catch(() => null),   // scripts/25_resilience.py
    fetch(o.url('pumps.json')).then(r => (r.ok ? r.json() : null)).catch(() => null),           // the pumping stations (scripts/23_projects.py)
    fetch(o.url('sprinklers.json')).then(r => (r.ok ? r.json() : null)).catch(() => null),      // the wildfire sprinklers (scripts/26_sprinklers.py)
    fetch(o.url('fountains.json')).then(r => (r.ok ? r.json() : null)).catch(() => null),       // the heat fountains (scripts/27_fountains.py)
    fetch(o.url('firesafe.json')).then(r => (r.ok ? r.json() : null)).catch(() => null),        // towers and firefighting water (scripts/28_firesafe.py)
  ]);
  const hex = parseHexGrid(hexBuf);
  const C = hz.cols;
  const xz = ([lon, lat]) => [(lon - o.origin.lon) * o.mx, -(lat - o.origin.lat) * o.mz];
  // the terrain's tiles arrive as the camera needs them: a point on one not in yet stands at 0 for now
  const ground = (x, z) => { let y = 0; try { y = o.terrain()?.sample(x, z) ?? 0; } catch { y = 0; } return Number.isFinite(y) ? y : 0; };

  // ---- movers: origins (people leaving, by district) and quarters (clusters of quarter hexes)
  const origins = new Map();
  for (let g = 0; g < hz.n; g++) {
    if (C.design[g] !== 1 || !(C.hex[g] >= 0) || !(C.residents[g] > 0)) continue;
    const h = C.hex[g], x = hex.x[h], z = hex.z[h], k = `${Math.floor(x / DISTRICT_M)},${Math.floor(z / DISTRICT_M)}`;
    const a = origins.get(k) || { people: 0, sx: 0, sz: 0 };
    a.people += C.residents[g]; a.sx += x * C.residents[g]; a.sz += z * C.residents[g];
    origins.set(k, a);
  }
  const seen = new Uint8Array(hex.n), quarters = [];
  for (let i = 0; i < hex.n; i++) {
    if (!hex.quarter[i] || seen[i]) continue;
    const q = { sx: 0, sz: 0, n: 0 }, stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const j = stack.pop();
      q.sx += hex.x[j]; q.sz += hex.z[j]; q.n++;
      for (let m = 0; m < 6; m++) { const nb = hex.nb[j * 6 + m]; if (nb >= 0 && hex.quarter[nb] && !seen[nb]) { seen[nb] = 1; stack.push(nb); } }
    }
    quarters.push({ x: q.sx / q.n, z: q.sz / q.n, hexes: q.n });
  }
  const totalPeople = [...origins.values()].reduce((s, a) => s + a.people, 0);
  const moved = hz.meta?.design?.moved ?? Math.round(totalPeople);   // the plan's own count (design_v2.json), not the twin's estimate
  const totalHexes = quarters.reduce((s, q) => s + q.hexes, 0) || 1;
  for (const q of quarters) q.room = totalPeople * q.hexes / totalHexes;
  // biggest origins first, each to the nearest quarter with room (the rest of it to the next nearest)
  const flows = [];
  for (const a of [...origins.values()].sort((p, q) => q.people - p.people)) {
    const ox = a.sx / a.people, oz = a.sz / a.people;
    let left = a.people;
    for (const q of [...quarters].sort((p, r) => Math.hypot(p.x - ox, p.z - oz) - Math.hypot(r.x - ox, r.z - oz))) {
      if (left <= 0) break;
      const take = Math.min(left, q.room);
      if (take <= 0) continue;
      q.room -= take; left -= take;
      if (take >= MIN_PEOPLE) flows.push({ ox, oz, qx: q.x, qz: q.z, people: take });
    }
  }

  // ---- infrastructure from resilience.geojson
  const subs = [], rails = [];
  for (const f of res?.features || []) {
    const p = f.properties || {};
    if (p.kind === 'substation raised') { const [x, z] = xz(f.geometry.coordinates); subs.push({ x, z, plinth: p.plinth_m, depth: p.depth_m, name: p.name }); }
    if (p.kind === 'railway raised') {
      const c = f.geometry.coordinates, step = Math.max(1, Math.ceil(c.length / LINE_POINTS));
      rails.push({ pts: c.filter((_, i) => i % step === 0 || i === c.length - 1).map(xz), raise: p.raise_m });
    }
  }

  // ---- drainage pumping stations at the flood's edge (redesign only)
  const pumps = (pumpData?.stations || []).map(p => { const [x, z] = xz([p.lon, p.lat]); return { x, z, q: p.q_m3s, kw: p.kw, id: p.id }; });

  // ---- wildfire sprinklers along the forest edge (redesign only)
  const sprSystems = sprData?.systems || [];
  const sprDots = sprSystems.flatMap(s => s.line.map(xz));
  const sprPumps = sprSystems.map(s => { const [x, z] = xz([s.lon, s.lat]); return { x, z, q: s.q_lps, kw: s.kw, heads: s.heads, people: s.people, id: s.id }; });

  // ---- fountains against the heat (redesign only)
  const founts = (fountData?.fountains || []).map(f => { const [x, z] = xz([f.lon, f.lat]); return { x, z, people: f.people, id: f.id }; });

  // ---- the layer
  flows.sort((a, b) => b.people - a.people).splice(MAX_FLOWS);
  const st = document.createElement('style'); st.textContent = CSS; document.head.append(st);
  const svg = el('svg', { id: 'overlay', 'aria-hidden': 'true' });
  // right above the map, under the page's panels (they come later in the page)
  if (o.canvas?.parentNode) o.canvas.after(svg); else document.body.prepend(svg);
  const gMove = el('g', {}, svg), gInfra = el('g', {}, svg), gSpr = el('g', {}, svg), gFount = el('g', {}, svg), gKey = el('g', {}, svg);
  const width = p => Math.max(1.5, Math.min(14, Math.sqrt(p) / 9));
  const arcs = flows.map(f => ({ f, base: el('path', { class: 'mv-base', 'stroke-width': width(f.people) }, gMove),
    dash: el('path', { class: 'mv', 'stroke-width': width(f.people) }, gMove) }));
  arcs.forEach(a => { const t = el('title', {}, a.dash); t.textContent = `~${Math.round(a.f.people).toLocaleString('en-US')} people (illustrative)`; });
  const dots = quarters.map(() => el('circle', { class: 'dst', r: 5 }, gMove));
  const subEls = subs.map(s => {
    const g = el('g', {}, gInfra), c = el('circle', { class: 'sub', r: 5 }, g), t = el('text', { dx: 7, dy: 4 }, g);
    el('title', {}, c).textContent = `${s.name || 'Substation'}: ${s.depth} m of water in the worst case; plinth ${s.plinth} m`;
    return { g, c, t };
  });
  const railEls = rails.map(() => el('polyline', { class: 'rail' }, gInfra));
  const pumpEls = pumps.map(p => {
    const g = el('g', {}, gInfra), r = el('rect', { class: 'pump', x: -6, y: -6, width: 12, height: 12, rx: 3 }, g), t = el('text', { dx: 9, dy: 4 }, g);
    el('title', {}, r).textContent = `Pumping station ${p.id}: ${p.q} m³/s, ${Math.round(p.kw).toLocaleString('en-US')} kW`;
    return { g, t };
  });
  const sprDotEls = sprDots.map(() => el('circle', { class: 'spr', r: 2.2 }, gSpr));
  const towers = (safeData?.towers || []).map(t => { const [x, z] = xz([t.lon, t.lat]); return { x, z, id: t.id }; });
  const fwater = (safeData?.water || []).map(w => { const [x, z] = xz([w.lon, w.lat]); return { x, z, id: w.id, tank: w.kind === 'tank' }; });
  const fwEls = fwater.map(w => {
    const e = w.tank ? el('rect', { class: 'fw', x: -4, y: -4, width: 8, height: 8, transform: 'rotate(45)' }, el('g', {}, gSpr)) : el('circle', { class: 'fw', r: 4.5 }, gSpr);
    el('title', {}, e).textContent = w.tank ? `Firefighting water ${w.id}: buried tank` : `Firefighting water ${w.id}: suction point at open water`;
    return w.tank ? e.parentNode : e;
  });
  const towerEls = towers.map(t => {
    const g = el('g', {}, gSpr), e = el('path', { class: 'tower', d: 'M0,-11 L8,4 L-8,4 Z' }, g);
    el('title', {}, e).textContent = `Smoke-camera tower ${t.id}: watches the forest within ${safeData.view_km} km`;
    return g;
  });
  const sprPumpEls = sprPumps.map(p => {
    const g = el('g', {}, gSpr), r = el('rect', { class: 'spump', x: -5, y: -5, width: 10, height: 10, rx: 2 }, g), t = el('text', { dx: 8, dy: 4 }, g);
    el('title', {}, r).textContent = `Sprinkler pump ${p.id}: ${p.heads} heads, ${p.q} L/s, ${p.kw} kW on its battery, ~${p.people.toLocaleString('en-US')} people near the forest`;
    return { g, t };
  });
  const fountEls = founts.map(f => {
    const g = el('g', {}, gFount), d = el('path', { class: 'fount', d: 'M0,-9 C4,-3 6,0 6,3 A6,6 0 0 1 -6,3 C-6,0 -4,-3 0,-9 Z' }, g), t = el('text', { dx: 9, dy: 4 }, g);
    el('title', {}, d).textContent = `Fountain ${f.id}: drinking tap and mist ring, ~${f.people.toLocaleString('en-US')} people on hot ground within ${fountData.reach_m} m`;
    return { g, t };
  });
  const key = el('text', { class: 'key', x: 16, y: 0 }, gKey);

  let last = '';
  function frame() {
    requestAnimationFrame(frame);
    const cam = o.camera, W = innerWidth, H = innerHeight;
    const flood = hz.multi || ['flood10', 'flood100', 'flood500'].some(s => hz.active.has(s));
    const showMove = hz.design && flows.length > 0 && !flood && !hz.active.has('wildfire') && !hz.active.has('heat');
    const showInfra = flood && subs.length > 0;
    const showSpr = hz.design && hz.active.has('wildfire') && sprSystems.length > 0;
    const oldLine = !hz.sprinklersOn;   // the earlier forest-edge line: only while the twin's own sprinkler line is off
    const showFount = hz.design && hz.active.has('heat') && founts.length > 0;
    const state = `${cam.p}|${cam.t}|${W}x${H}|${showMove}|${showInfra}|${showSpr}|${oldLine}|${showFount}|${hz.design}|${Math.floor(performance.now() / 2000)}`;
    if (state === last) return;
    last = state;
    gMove.style.display = showMove ? '' : 'none';
    gInfra.style.display = showInfra ? '' : 'none';
    gSpr.style.display = showSpr ? '' : 'none';
    gFount.style.display = showFount ? '' : 'none';
    const P = projector(cam, W, H);
    if (showMove) {
      for (const a of arcs) {
        const { ox, oz, qx, qz } = a.f, L = Math.hypot(qx - ox, qz - oz);
        const y0 = ground(ox, oz), y1 = ground(qx, qz);
        const p0 = P(ox, y0, oz), p1 = P(qx, y1, qz), pc = P((ox + qx) / 2, Math.max(y0, y1) + L * ARC_LIFT * 2,   // the curve's top is half its control point's lift
        (oz + qz) / 2);
        const d = p0 && p1 && pc ? `M${p0[0].toFixed(1)},${p0[1].toFixed(1)} Q${pc[0].toFixed(1)},${pc[1].toFixed(1)} ${p1[0].toFixed(1)},${p1[1].toFixed(1)}` : '';
        a.base.setAttribute('d', d); a.dash.setAttribute('d', d);
      }
      quarters.forEach((q, i) => { const p = P(q.x, ground(q.x, q.z), q.z); dots[i].setAttribute('transform', p ? `translate(${p[0]},${p[1]})` : 'scale(0)'); });
    }
    if (showInfra) {
      const near = Math.hypot(cam.p[0] - cam.t[0], cam.p[1] - cam.t[1], cam.p[2] - cam.t[2]) < LABEL_WITHIN;
      subs.forEach((s, i) => {
        const p = P(s.x, ground(s.x, s.z) + 4, s.z), e = subEls[i];
        e.g.setAttribute('transform', p ? `translate(${p[0].toFixed(1)},${p[1].toFixed(1)})` : 'scale(0)');
        e.c.setAttribute('class', `sub ${hz.design ? 'safe' : 'risk'}`);
        e.t.textContent = hz.design && near ? `+${s.plinth} m` : '';
      });
      pumps.forEach((p, i) => {
        const e = pumpEls[i], pt = hz.design ? P(p.x, ground(p.x, p.z) + 4, p.z) : null;
        e.g.setAttribute('transform', pt ? `translate(${pt[0].toFixed(1)},${pt[1].toFixed(1)})` : 'scale(0)');
        e.t.textContent = near ? `${p.q.toFixed(1)} m³/s` : '';
      });
      rails.forEach((r, i) => {
        const pts = hz.design ? r.pts.map(([x, z]) => P(x, ground(x, z) + 2, z)).filter(Boolean) : [];
        railEls[i].setAttribute('points', pts.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' '));
      });
    }
    if (showSpr) {
      const near = Math.hypot(cam.p[0] - cam.t[0], cam.p[1] - cam.t[1], cam.p[2] - cam.t[2]) < LABEL_WITHIN;
      sprDots.forEach(([x, z], i) => {
        const p = oldLine && P(x, ground(x, z) + 2, z);
        sprDotEls[i].setAttribute('transform', p ? `translate(${p[0].toFixed(1)},${p[1].toFixed(1)})` : 'scale(0)');
      });
      fwater.forEach((w, i) => {
        const pt = P(w.x, ground(w.x, w.z) + 3, w.z);
        fwEls[i].setAttribute('transform', pt ? `translate(${pt[0].toFixed(1)},${pt[1].toFixed(1)})` : 'scale(0)');
      });
      towers.forEach((t, i) => {
        const pt = P(t.x, ground(t.x, t.z) + 40, t.z);
        towerEls[i].setAttribute('transform', pt ? `translate(${pt[0].toFixed(1)},${pt[1].toFixed(1)})` : 'scale(0)');
      });
      sprPumps.forEach((p, i) => {
        const e = sprPumpEls[i], pt = oldLine && P(p.x, ground(p.x, p.z) + 4, p.z);
        e.g.setAttribute('transform', pt ? `translate(${pt[0].toFixed(1)},${pt[1].toFixed(1)})` : 'scale(0)');
        e.t.textContent = near ? `${p.q} L/s` : '';
      });
    }
    if (showFount) {
      const near = Math.hypot(cam.p[0] - cam.t[0], cam.p[1] - cam.t[1], cam.p[2] - cam.t[2]) < LABEL_WITHIN;
      founts.forEach((f, i) => {
        const e = fountEls[i], pt = P(f.x, ground(f.x, f.z) + 4, f.z);
        e.g.setAttribute('transform', pt ? `translate(${pt[0].toFixed(1)},${pt[1].toFixed(1)})` : 'scale(0)');
        e.t.textContent = near ? `${(f.people / 1000).toFixed(1)}k` : '';
      });
    }
    key.setAttribute('y', H - 16);
    key.textContent = showMove ? `Arcs: ${moved.toLocaleString('en-US')} people move from the flood plain and the forest edge to ${quarters.length} new quarters (illustrative)`
      : showInfra ? (hz.design ? `Green: ${subs.length} substations raised above the worst-case water, railway on embankments${pumps.length ? `; blue: ${pumps.length} pumping stations` : ''}` : `Red: ${subs.length} substations the worst-case flood reaches`)
      : showFount && !showSpr ? `Blue drops: ${founts.length} drinking and mist fountains, each within ${fountData.reach_m} m of the people on hot ground`
      : showSpr ? `${oldLine ? `Cyan: sprinkler line along the forest edge, ${sprSystems.reduce((a, s) => a + s.heads, 0).toLocaleString('en-US')} heads; teal: ${sprPumps.length} pumps on batteries` : 'Blue pipes: the sprinkler line between the forest and the buildings'}${towers.length ? `; slate: ${towers.length} smoke-camera towers; navy: ${fwater.length} firefighting water points` : ''}` : '';
  }
  frame();
  return { flows, quarters, subs, rails, pumps, sprinklers: sprPumps, fountains: founts, towers, fwater };
}
