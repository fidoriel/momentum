// Films, each on its own: one hazard and its defences, played from a clean start. The camera flies low
// and flat over how the defences are built (the barriers rise out of the ground while it watches), then
// the hazard runs and the camera pulls back, still low, to watch it meet them. A caption at the bottom
// reads the simulation live. hazards.js starts them (panel buttons, or ?play=flood|fire|heat).
//
//   flood  flood gates where the channels meet the rivers, barriers along every bank, the 1-in-500 flood
//   fire   the sprinkler line between the forest and the buildings, sprayers along the channels, the wildfire
//   heat   a hot day: pontoon streets with cars, then lowered into channels; the water evaporates and
//          cools the air around it (heat-sim.js)
//
// Every step is something a person could do in the panel, so the readouts stay true while it plays.

import { card } from './tour.js';

const fmt = n => Math.round(n).toLocaleString('en-US');
const hhmm = t => `${String(Math.floor(t) % 24).padStart(2, '0')}:${String(Math.floor((t % 1) * 60)).padStart(2, '0')}`;
const CARD_S = 3;
// the low, flat camera: metres from the target, degrees over the horizon (the camera's floor is 10°)
const LOW = { distance: 260, elevation: 15 };
const WIDE = { distance: 1500, elevation: 14 };
const CITY = [-900, -700];   // the old town, where the films start looking

class Abort extends Error {}

function caption() {
  let el = document.getElementById('film-caption');
  if (!el) {
    el = document.createElement('div');
    el.id = 'film-caption';
    el.className = 'film-caption';
    el.setAttribute('aria-live', 'polite');
    document.body.append(el);
  }
  return el;
}

/** The camera's heading (degrees, MapCamera's azimuth) to look from a toward b, turned by `turn`. */
const heading = (a, b, turn = 0) => Math.atan2(-(b[0] - a[0]), -(b[1] - a[1])) * 180 / Math.PI + turn;

/**
 * A path over `pts` ([x, z, y]): from the point nearest `from`, `legs` hops of about `spacing` m, each to
 * the nearest point that is at least that far on and keeps roughly the same direction.
 */
export function route(pts, from, legs = 4, spacing = 220) {
  if (!pts?.length) return [];
  const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
  let at = pts.reduce((b, p) => d2(p, from) < d2(b, from) ? p : b, pts[0]);
  const out = [at];
  let dir = null;
  for (let k = 0; k < legs; k++) {
    let best = null, bd = Infinity;
    for (const p of pts) {
      const d = Math.sqrt(d2(p, at));
      if (d < spacing * 0.8 || d > spacing * 2.5) continue;
      const u = [(p[0] - at[0]) / d, (p[1] - at[1]) / d];
      if (dir && u[0] * dir[0] + u[1] * dir[1] < 0.3) continue;   // no turning back
      if (out.some(q => d2(q, p) < (spacing * 0.6) ** 2)) continue;
      const score = Math.abs(d - spacing) - (dir ? 60 * (u[0] * dir[0] + u[1] * dir[1]) : 0);
      if (score < bd) { bd = score; best = p; }
    }
    if (!best) break;
    const d = Math.sqrt(d2(best, at));
    dir = [(best[0] - at[0]) / d, (best[1] - at[1]) / d];
    out.push(best); at = best;
  }
  return out;
}

function make({ hz, flyTo, apply, signal, onStep }) {
  const live = { fn: null, timer: 0 };
  const cap = caption();
  const check = () => { if (signal.aborted) throw new Abort(); };
  const wait = async s => { check(); await new Promise(r => setTimeout(r, s * 1000)); check(); };
  const until = async (ok, timeout = 30) => {
    const t0 = performance.now();
    while (!ok()) { if (performance.now() - t0 > timeout * 1000) return false; await wait(0.15); }
    return true;
  };
  const fly = async (v, s) => { check(); await flyTo(v, s); check(); };
  const say = (text, fn = null) => {
    live.fn = fn;
    const draw = () => { cap.innerHTML = `<b>${text}</b>${live.fn ? `<span>${live.fn() ?? ''}</span>` : ''}`; };
    draw();
    cap.classList.add('on');
    clearInterval(live.timer);
    if (fn) live.timer = setInterval(draw, 250);
  };
  let stepN = 0;
  const title = async (n, head, shown, sim) => {
    const el = card();
    el.innerHTML = `<div class="stage-step">${esc(n)}</div><h2>${esc(head)}</h2><p><b>Shown</b>${shown}</p><p><b>Simulated</b>${sim}</p>`;
    el.classList.add('on');
    cap.classList.remove('on');
    onStep?.(stepN++, 0, head);
    await wait(CARD_S);
    el.classList.remove('on');
  };
  /** Low glide along a path: in to the first point, then hop to hop at `speed` m/s, looking along the path. */
  const glide = async (path, o = {}) => {
    const { distance = LOW.distance, elevation = LOW.elevation, turn = 25, speed = 45, inS = 4 } = o;
    if (!path.length) return;
    const look = k => heading(path[Math.max(0, k - 1)], path[Math.min(path.length - 1, Math.max(1, k))], turn);
    await fly({ x: path[0][0], z: path[0][1], y: path[0][2], distance, elevation, azimuth: look(path.length > 1 ? 1 : 0) }, inS);
    for (let k = 1; k < path.length; k++) {
      const d = Math.hypot(path[k][0] - path[k - 1][0], path[k][1] - path[k - 1][1]);
      await fly({ x: path[k][0], z: path[k][1], y: path[k][2], distance, elevation, azimuth: look(k), ease: k === path.length - 1 ? 'out' : 'linear', arc: false }, Math.max(2, d / speed));
    }
  };
  /** Turn slowly about where the camera looks: `deg` over `s` seconds, optionally moving out to `to`. */
  const orbit = (deg, s, to = {}) => {
    const g = hz.o.view?.() || {};
    return fly({ azimuth: (g.azimuth ?? 0) + deg, ...to, ease: 'linear', arc: false }, s);
  };
  const done = () => { clearInterval(live.timer); cap.classList.remove('on'); card().classList.remove('on'); };
  return { wait, until, fly, say, title, glide, orbit, done, apply };
}

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
/** A clean start: today's city, no hazards, nothing counted per building, the water started afresh. */
function clean(hz) {
  hz.setDesign(false);
  hz.multi = false;
  hz.active = new Set();
  hz.flood = -1;   // no flood: the fluid is told with the reset (one message, so the order holds)
  hz.o.onDrainage({ reset: true, scenario: -1 });
}

// ---------- the flood ----------
async function flood(hz, f) {
  clean(hz);
  const c = hz.canals, H = 2;
  hz.o.onRise({ hold: true });
  Object.assign(c, { mode: 'channel', gates: 'auto', barriers: true, barrierH: H });
  hz.o.onDrainage({ gates: 'auto', barriers: true, barrierH: H });
  f.apply();
  await f.title('Film · Flood', 'Flood defences', 'Flood gates where the channels meet the rivers, and a barrier along every bank',
    'The 1-in-500 river flood flowing against them');
  f.say('Lowering the pontoon streets into channels and placing the defences…');
  await f.until(() => hz.gates.length && hz.walls?.length, 60);
  const gates = hz.gates.map(g => [g[0], g[1], g[3] ?? 0]);
  const start = gates.length ? gates.reduce((b, g) => Math.hypot(g[0] - CITY[0], g[1] - CITY[1]) < Math.hypot(b[0] - CITY[0], b[1] - CITY[1]) ? g : b) : CITY;
  const path = route(hz.walls, start, 4, 230);
  // the gate first: a wall across the channel where it reaches the river
  if (gates.length) {
    await f.fly({ x: start[0], z: start[1], y: start[2], ...LOW, distance: 170, azimuth: heading(start, path[1] || path[0] || CITY, 40) }, 5);
    f.say('A flood gate: a wall across the channel where it reaches the river', () => 'Flap gate: the channel drains out whenever it stands higher than the river; the river never comes in');
    hz.o.onRise({ go: true });
    await f.orbit(35, 5);
  } else hz.o.onRise({ go: true });
  f.say(`Bank barriers: a wall along every river and lake edge, ${H} m over the land behind`, () => `${fmt(hz.gates.length)} gates, the walls on the real shore; the flood gates' mode applies to them (water out, never in)`);
  await f.glide(path, { speed: 40, inS: 3 });
  // the flood
  hz.active = new Set(['flood500']);
  f.apply();
  f.say('River flood, 1 in 500 years', () => floodLine(hz));
  await f.wait(6);
  await f.orbit(25, 12, { ...WIDE });
  await f.until(() => hz.floodLive?.done, 25);
  await f.orbit(20, 8);
  f.say('Flood defences: the result', () => floodLine(hz));
  await f.wait(5);
}
function floodLine(hz) {
  const d = hz.floodLive;
  if (!d) return 'The water is rising…';
  const ha = m2 => `${fmt(m2 / 1e4)} ha`;
  const cmp = d.baseLand != null ? ` · <i>without the barriers ${ha(d.baseLand)}</i>` : '';
  const walls = d.barriers ? ` · barriers hold ${fmt(d.barriers - d.overtopped)} of ${fmt(d.barriers)} edges` : '';
  return `Flooded land ${ha(d.land)}${cmp}${walls}${d.done ? '' : ' · still flowing'}`;
}

// ---------- the wildfire ----------
async function fire(hz, f) {
  clean(hz);
  hz.o.onRise({ hold: true });
  hz.canals.mode = 'channel';
  hz.fireBarriers = true;
  hz.filmSpray = true;   // the sprayers run before the fire comes, so the ride sees them
  f.apply();
  hz.syncTraffic();
  await f.title('Film · Wildfire', 'Wildfire defences', 'A sprinkler line between the forest and the buildings, sprayers along the channels',
    'Fires starting in the forests and spreading with fuel, slope and wind');
  f.say('Laying the sprinkler line and the sprayers…');
  await f.until(() => hz.curtainPts?.length && hz.sprayPts?.length, 60);
  const path = route(hz.curtainPts, CITY, 4, 200);
  if (path.length) {
    await f.fly({ x: path[0][0], z: path[0][1], y: path[0][2], ...LOW, azimuth: heading(path[0], path[1] || CITY, 35) }, 5);
    f.say('The sprinkler line: the fewest hexes that cut every way from the deep forest to the buildings', () => `${fmt(hz.fireLineHexes)} hexes kept wet, ${fmt(hz.sprinklerHeads)} sprinklers every 8 m spraying all the time: the fire cannot cross them`);
    hz.o.onRise({ go: true });
    await f.orbit(30, 4.5);
    await f.glide(path, { speed: 40, inS: 2.5 });
  } else hz.o.onRise({ go: true });
  const last = path[path.length - 1] || CITY;
  const spray = route(hz.sprayPts, last, 3, 120);
  if (spray.length) {
    f.say('Sprayers along the channels, every 60 m on alternating sides', () => `${fmt(hz.traffic?.sprayersAll ?? hz.sprayPts.length)} sprayers keep ${fmt(hz.traffic?.wetHexes ?? 0)} hexes wet: the fire cannot spread into them`);
    await f.glide(spray, { distance: 150, speed: 30, inS: 5 });
  }
  // the fire
  hz.active = new Set(['wildfire']);
  f.apply();
  f.say('Wildfire', () => fireLine(hz));
  const at = path[path.length >> 1] || last;
  await f.fly({ x: at[0], z: at[1], y: at[2], distance: 2600, elevation: 15, azimuth: heading(at, CITY, 180) }, 7);
  await f.orbit(30, 14);
  await f.until(() => hz.fireLive?.done, 15);
  f.say('Wildfire defences: the result', () => fireLine(hz));
  await f.orbit(15, 6);
}
function fireLine(hz) {
  const d = hz.fireLive;
  if (!d) return 'The fires are starting…';
  const W = hz.damage?.fire;   // damage.js: the buildings whose hex burns or has burnt
  return `${fmt(d.burning)} hexes burning · ${fmt(d.burnt)} burnt${W ? ` · buildings reached: ${fmt(W.reached)}, people moved out: ${fmt(W.people)}` : ''}`;
}

// ---------- a hot day ----------
async function heat(hz, f) {
  clean(hz);
  hz.canals.mode = 'street';
  hz.active = new Set(['heat']);
  hz.heatShow = 'temp';
  f.apply();
  hz.o.onHeat({ on: true, restart: true, t: 7, rate: 0.3, until: 10, show: 'temp' });   // the clock waits at 10:00 for the pontoons
  await f.title('Film · Hot day', 'A hot day', 'Pontoon streets and channels, and the temperature over the air outside the city (blue cooler, red warmer)',
    'The sun warming sealed ground; water in the channels evaporating and cooling the air around it');
  await f.until(() => hz.streetPts?.kind === 'car', 30);
  const path = route(hz.streetPts?.pts, CITY, 4, 160);
  f.say('Morning: the pontoon streets are raised and locked, cars drive on them', () => heatLine(hz));
  await f.glide(path, { distance: 240, speed: 30, inS: 4 });
  await f.until(() => (hz.heatLive?.t ?? 0) >= 10, 25);
  // the pontoons go down
  hz.canals.mode = 'channel';
  hz.syncPontoons();
  f.apply();
  f.say('10:00 · the pontoons are lowered: the streets become channels, filled from the Havel', () => heatLine(hz));
  hz.o.onHeat({ on: true, until: 12 });   // the morning goes on while the channels fill
  await f.until(() => hz.streetPts?.kind === 'boat' && hz.heatLive?.chanHexes > 0, 40);
  const ch = route(hz.streetPts?.pts, path[0] || CITY, 4, 170);
  f.say('The channels: boats, and vapour rising off the water', () => heatLine(hz));
  hz.o.onHeat({ on: true, until: 15, rate: 0.25 });   // held at the hottest hour for the cooling view
  await f.glide(ch, { distance: 220, speed: 28, inS: 4 });
  await f.orbit(30, 6, { elevation: 24 });   // a little higher: a turn this low runs into the taller blocks
  // what the channels change
  const end = ch[ch.length - 1] || CITY;
  await f.fly({ x: end[0], z: end[1], y: end[2], ...WIDE, azimuth: heading(end, CITY, 200) }, 6);
  hz.setHeatShow('cooling');
  f.say('What the channels change: how much cooler the air is than with streets', () => heatLine(hz, true));
  await f.orbit(30, 12);
  hz.setHeatShow('temp');
  hz.o.onHeat({ on: true, until: 17.5, rate: 0.25 });
  f.say('The afternoon', () => heatLine(hz));
  await f.until(() => (hz.heatLive?.t ?? 0) >= 17.4, 40);
  f.say('A hot day: the result', () => heatLine(hz, true));
  await f.orbit(15, 6);
}
function heatLine(hz, cooling = false) {
  const d = hz.heatLive;
  if (!d) return 'Starting the day…';
  const evap = d.evaporated > 1 ? ` · the channels gave ${fmt(d.evaporated)} m³ of water to the air (${d.mm.toFixed(1)} mm), refilled from the Havel` : '';
  const cool = d.chanHexes ? ` · along the channels ${d.coolMean.toFixed(1)} K cooler on average, up to ${d.cool.toFixed(1)} K` : '';
  const people = cooling && d.peopleCooler ? ` · ${fmt(d.peopleCooler)} people live where it is 0.5 K or more cooler` : '';
  return `${hhmm(d.t)} · ${d.air.toFixed(1)} °C outside the city · evaporation ${d.E.toFixed(2)} mm/h${evap}${cool}${people}`;
}

export const FILMS = {
  flood: { name: 'Flood defences', run: flood },
  fire: { name: 'Wildfire defences', run: fire },
  heat: { name: 'Hot day', run: heat },
};

/** Play film `name`. Resolves when it is done or stopped (`signal.aborted`). */
export async function playFilm(name, ctx) {
  const film = FILMS[name];
  if (!film) return;
  const f = make(ctx);
  try { await film.run(ctx.hz, f); }
  catch (e) { if (!(e instanceof Abort)) throw e; }
  finally {
    f.done();
    ctx.hz.o.onRise?.({ release: true });
    if (ctx.hz.filmSpray) { ctx.hz.filmSpray = false; ctx.hz.syncTraffic(); }
  }
}
