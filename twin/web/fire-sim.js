// Wildfire as it spreads, on PangeAI's H3 hexes: a cellular-automaton fire (as in Alexandridis et
// al. 2008, whose hexagonal form spreads evenly in every direction) over hex.bin (see hex-grid.js and
// crates/pipeline/src/hazards.rs hex_grid). Fires start deep in the forests; each burning hex lights
// its six neighbours with a chance that grows with their fuel (the WUI map's own vegetation
// classes), with the wind behind it and uphill; a hex burns for a few ticks, then is burnt out.
// Homes are reached where the scored wildfire zone holds, so the picture agrees with the numbers.
// The sprinkler line (setBarriers): the fewest hexes that, kept wet, cut every way the fire can take from
// the deep forest (where it starts) to a hex with buildings: a minimum vertex cut (Dinic's max flow), so
// it protects buildings, not only where people live. Its hexes do not burn. scripts/fire_compare.mjs
// still runs the earlier forest-edge line (sprinklers.json, scripts/26_sprinklers.py: hexes it wets light
// with a WET share of the chance) through setWet. The scored zone itself does not change.
//
// The toolkit has wind speed but not direction: the wind here is Potsdam's prevailing
// west-southwesterly, an assumption the panel states. Seeded, so every run burns the same way.
// Runs in the ground worker (terrain-worker.js) beside the flood fluid.

import { hexMesh, sampleGround } from './hex-grid.js';

const BURN_TICKS = 7;        // ticks a hex burns before it is burnt out
const SPREAD = 0.15;         // chance per tick of lighting a neighbour of full fuel, no wind, flat
const IGNITIONS = 6;         // fires started at once, in the deepest forest
const WIND_FROM_DEG = 247.5; // west-southwest (compass, where the wind comes from)
const WIND = 0.9;            // how much the wind favours spread downwind (0 = none)
const LIFT_BURNING = 3.0, LIFT_BURNT = 0.8;   // m above the ground
const BURNS = 0.05;          // fuel from which a hex burns (as in step())
const DEEP = 0.85;           // fuel of the deep forest where fires start (setOn), the hex and its six neighbours
const WET = 0.1;             // share of the chance a hex the sprinklers wet still lights (assumption: soaked
                             // gardens, roofs and forest edge catch from a neighbour's flames or embers rarely)

function mulberry32(a) {
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

export class FireSim {
  constructor(hex, ground) {
    this.h = hex;
    this.ground = sampleGround(hex, ground);
    this.state = new Uint8Array(hex.n);   // 0 unburnt, 1..BURN_TICKS burning, 255 burnt out
    this.on = false;
    this.burning = 0; this.burnt = 0; this.homesReached = 0;
    this.wet = new Uint8Array(hex.n); this.wetHexes = 0; this.held = 0;   // held: lightings the wet line stopped
    const to = (WIND_FROM_DEG + 180) * Math.PI / 180;
    this.wind = [Math.sin(to), -Math.cos(to)];   // downwind, in x east / z south
  }

  /** In the redesign the new quarters are built up: no fuel there. */
  setDesign(on) { this.design = !!on; }
  /**
   * Hexes kept wet by the sprayers along the channels (traffic.js; Uint8Array, 1 = wet), or null.
   * A wet hex does not catch fire, and one already burning goes out on the next step.
   */
  setSpray(mask) { this.spray = mask; }
  /**
   * The sprinkler line, on or off. `homes`: per hex, 1 where there are buildings (the page's table; the
   * scored zone if not given). The line is the minimum vertex cut between the deep forest and those
   * hexes (sprinklerLine); its hexes are kept wet and do not burn. barrierEdges() are the line hexes'
   * edges toward the forest, where the pipes run (i*6 + m, from the line hex i).
   */
  setBarriers(on, homes) {
    this.blocked = null; this.line = null;
    if (!on) return;
    if (homes) this.homes = homes;
    const key = `${this.design}|${this.homes ? this.homes.length : 0}`;
    if (key !== this._lineKey || homes) { this._lineKey = key; this._line = this.sprinklerLine(this.homes || this.h.zone); }
    this.line = this._line.mask;
  }
  barrierEdges() { return this.line ? this._line.edges : []; }
  /** Deep forest: a hex of DEEP fuel whose six neighbours are too (the fires start in it). */
  deepAt(i) {
    const { nb, fuel } = this.h;
    if (fuel[i] < DEEP) return false;
    for (let m = 0; m < 6; m++) { const j = nb[i * 6 + m]; if (j < 0 || fuel[j] < DEEP) return false; }
    return true;
  }
  /**
   * The fewest burnable hexes whose removal leaves no burnable path from a deep-forest hex to a hex with
   * homes (homes inside the deep forest itself cannot be cut off and are left out). Each hex is split
   * into in -> out with capacity 1 (wetting it); max flow (Dinic), then the cut is the hexes whose in
   * side the source still reaches and whose out side it does not.
   */
  sprinklerLine(homes) {
    const { n, nb } = this.h, burn = i => this.fuelOf(i) >= BURNS, deep = new Uint8Array(n);
    for (let i = 0; i < n; i++) deep[i] = this.deepAt(i) ? 1 : 0;
    const N = 2 * n + 2, S = 2 * n, T = S + 1, INF = 1e9;
    const head = new Int32Array(N).fill(-1), to = [], cap = [], nxt = [];
    const add = (u, v, c) => { to.push(v, u); cap.push(c, 0); nxt.push(head[u], head[v]); head[u] = to.length - 2; head[v] = to.length - 1; };
    for (let i = 0; i < n; i++) {
      if (!burn(i)) continue;
      add(2 * i, 2 * i + 1, deep[i] ? INF : 1);
      if (deep[i]) add(S, 2 * i + 1, INF);
      else if (homes[i]) add(2 * i + 1, T, INF);
      for (let m = 0; m < 6; m++) { const j = nb[i * 6 + m]; if (j >= 0 && burn(j)) add(2 * i + 1, 2 * j, INF); }
    }
    const C = Float64Array.from(cap), level = new Int32Array(N), it = new Int32Array(N), q = new Int32Array(N);
    const bfs = () => {
      level.fill(-1); level[S] = 0; q[0] = S;
      for (let h = 0, t = 1; h < t; h++) { const u = q[h]; for (let e = head[u]; e >= 0; e = nxt[e]) if (C[e] > 0 && level[to[e]] < 0) { level[to[e]] = level[u] + 1; q[t++] = to[e]; } }
      return level[T] >= 0;
    };
    // augmenting paths, iteratively (the graph is too deep for recursion)
    const path = new Int32Array(N);
    const augment = () => {
      let u = S, d = 0;
      for (;;) {
        if (u === T) {
          let f = INF; for (let k = 0; k < d; k++) f = Math.min(f, C[path[k]]);
          for (let k = 0; k < d; k++) { C[path[k]] -= f; C[path[k] ^ 1] += f; }
          return f;
        }
        let e = it[u];
        while (e >= 0 && !(C[e] > 0 && level[to[e]] === level[u] + 1)) e = it[u] = nxt[e];
        if (e < 0) { if (u === S) return 0; level[u] = -1; u = d > 0 ? (to[path[--d] ^ 1]) : S; continue; }
        path[d++] = e; u = to[e];
      }
    };
    while (bfs()) { it.set(head); while (augment() > 0) { /* more flow */ } }
    const seen = new Uint8Array(N); q[0] = S; seen[S] = 1;
    for (let h = 0, t = 1; h < t; h++) { const u = q[h]; for (let e = head[u]; e >= 0; e = nxt[e]) if (C[e] > 0 && !seen[to[e]]) { seen[to[e]] = 1; q[t++] = to[e]; } }
    const mask = new Uint8Array(n), edges = [];
    for (let i = 0; i < n; i++) if (burn(i) && seen[2 * i] && !seen[2 * i + 1]) mask[i] = 1;
    // the pipes: along each line hex's edges toward the burnable land the source reaches (the forest side)
    for (let i = 0; i < n; i++) if (mask[i]) for (let m = 0; m < 6; m++) {
      const j = nb[i * 6 + m];
      if (j >= 0 && !mask[j] && burn(j) && seen[2 * j + 1]) edges.push(i * 6 + m);
    }
    let hexes = 0; for (let i = 0; i < n; i++) hexes += mask[i];
    return { mask, edges, hexes };
  }
  fuelAt(i) { return (this.design && this.h.quarter[i]) || this.spray?.[i] || this.line?.[i] ? 0 : this.h.fuel[i]; }
  /** Fuel without the defences (where the line is placed). */
  fuelOf(i) { return this.design && this.h.quarter[i] ? 0 : this.h.fuel[i]; }
  /** The H3 ids (hex strings) the sprinklers wet; they count in the redesign only. */
  setWet(ids) {
    const at = new Map();
    for (let i = 0; i < this.h.n; i++) at.set(this.h.h3[i], i);
    this.wet.fill(0); this.wetHexes = 0;
    for (const id of ids || []) { const i = at.get(BigInt('0x' + id)); if (i !== undefined) { this.wet[i] = 1; this.wetHexes++; } }
  }

  /** Start (fires lit afresh, same places every time) or stop (everything clears). `seed`: other places (scripts/fire_compare.mjs). */
  setOn(on, restart = false, seed = 2026) {
    if (on === this.on && !restart) return;
    this.on = on;
    this.state.fill(0);
    this.burning = this.burnt = this.homesReached = this.held = 0;
    if (!on) return;
    const { n, nb, fuel } = this.h, rnd = mulberry32(seed);
    // ignitions: random hexes of full fuel whose six neighbours are full forest too
    const deep = [];
    for (let i = 0; i < n; i++) {
      if (fuel[i] < 0.85) continue;
      let ok = true;
      for (let m = 0; m < 6 && ok; m++) { const j = nb[i * 6 + m]; ok = j >= 0 && fuel[j] >= 0.85; }
      if (ok) deep.push(i);
    }
    for (let k = 0; k < IGNITIONS && deep.length; k++) this.state[deep.splice(Math.floor(rnd() * deep.length), 1)[0]] = 1;
    this.rnd = rnd;
  }

  step() {
    if (!this.on) return;
    const { n, nb, fuel, zone, x, z } = this.h, { state, rnd } = this, b = this.ground.centre;
    const lit = [];
    let burning = 0;
    for (let i = 0; i < n; i++) {
      const s = state[i];
      if (s === 0 || s === 255) continue;
      for (let m = 0; m < 6; m++) {
        const j = nb[i * 6 + m];
        if (j < 0 || state[j] !== 0 || this.fuelAt(j) < 0.05 || this.blocked?.[i * 6 + m]) continue;
        const ex = x[j] - x[i], ez = z[j] - z[i], dist = Math.hypot(ex, ez);
        const along = (ex * this.wind[0] + ez * this.wind[1]) / dist;
        const slope = Math.min(3, Math.max(0.4, Math.exp(3.5 * (b[j] - b[i]) / dist)));
        const p = SPREAD * Math.pow(this.fuelAt(j), 1.2) * (1 + WIND * along) * slope, r = rnd();
        const wet = this.design && this.wet[j];
        if (r < (wet ? p * WET : p)) lit.push(j);
        else if (wet && r < p) this.held++;
      }
      state[i] = s >= BURN_TICKS || this.spray?.[i] ? 255 : s + 1;   // burnt out, or put out by the sprayers
      if (state[i] !== 255) burning++; else this.burnt++;
    }
    for (const j of lit) if (state[j] === 0) { state[j] = 1; burning++; if (zone[j]) this.homesReached++; }
    this.burning = burning;
  }

  /** Burning and burnt hexes as two meshes, draped over the ground. */
  meshes() {
    const { centre, corner } = this.ground, st = this.state;
    const y = lift => (k, m) => (m < 0 ? centre[k] : corner[k * 6 + m]) + lift;
    return {
      burning: hexMesh(this.h, k => st[k] > 0 && st[k] < 255, y(LIFT_BURNING)),
      burnt: hexMesh(this.h, k => st[k] === 255, y(LIFT_BURNT)),
    };
  }
}
