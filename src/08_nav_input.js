import { THREE, lerp, pick } from './01_core.js';
import { MAX_SLOPE } from './04_collision.js';
/* =====================================================================
   NAV GRAPH — multi-level walkable grid (auto-sampled at every nav
   level), door nodes, stair/ramp chains, largest-component pruning,
   binary-heap A* and string-pulling.
   ===================================================================== */
// v68c baked nav for maps that sample their floors at run time (SF2 maps: 19.6 s of Desert Camp's 28 s load). tools/sf2_navbake.mjs
// stores the finished graph; it is used only while its key matches: a hash of the collision triangles (builder.navKeyBase), the
// nav parameters and seeds, and the source of the nav and collision code itself — change any of them and the graph is sampled
// again at run time (the old answer), never a stale one.
function navHash(parts) {
  let h = 0x811c9dc5;
  const mix = (x) => { h = Math.imul(h ^ x, 0x01000193) >>> 0; };
  for (const v of parts) {
    if (v && v.buffer instanceof ArrayBuffer) { const u = new Uint32Array(v.buffer, v.byteOffset, v.byteLength >> 2); for (let i = 0; i < u.length; i++) mix(u[i]); mix(v.byteLength); }
    else { const t = String(v); for (let i = 0; i < t.length; i++) mix(t.charCodeAt(i)); mix(t.length); }
  }
  return h.toString(36);
}
const srcOf = (o) => (o ? Object.getOwnPropertyNames(o).map((k) => { const f = Object.getOwnPropertyDescriptor(o, k).value; return typeof f === 'function' ? k + f : ''; }).join('') : '');
class NavGraph {
  constructor(col, builder, def) {
    this.col = col; this.nodes = []; this.hash = new Map(); this.cellSize = 3;
    this.bounds = def.bounds; this.climb = def.navClimb ?? 0.2; this.bodyR = def.bodyRadius ? def.bodyRadius + 0.04 : 0.38; // (v65v def.navClimb: the rise a node / link may step over — SF2's bumpy floors 0.45, the motor's step)
    this.build(builder, def);
  }

  walkable(x, y, z, tol = this.climb > 0.2 ? 0.45 : 0.25) {
    const B = this.bounds;
    if (x < B.minX + 0.5 || x > B.maxX - 0.5 || z < B.minZ + 0.5 || z > B.maxZ - 0.5) return null;
    const g = this.col.groundBelow(x, y + 0.4, z, 0.12, 0.8, 0.02);
    if (!g || Math.abs(g.y - y) > tol || g.steep) return null;
    if (!this.col.fits(x, g.y + this.climb, z, this.bodyR, 1.5)) return null; // +0.2: curbs / plinth steps (≤ 0.2 m) are walkable, the motor steps 0.45
    for (const rp of this.col.ramps) {
      if (x + 0.4 <= rp.minX || x - 0.4 >= rp.maxX || z + 0.4 <= rp.minZ || z - 0.4 >= rp.maxZ) continue;
      if (this.col.rampMaxUnder(rp, x, z, 0.4) > g.y + 0.5) return null;
    }
    return g.y;
  }

  // v5 terrain link: every 0.8 m the slope must be walkable and the capsule must fit on the ground.
  terrainLink(a, b) {
    const T = this.col.terrain, dx = b.x - a.x, dz = b.z - a.z, steps = Math.ceil(Math.hypot(dx, dz) / 0.8);
    for (let i = 1; i < steps; i++) {
      const t = i / steps, x = a.x + dx * t, z = a.z + dz * t;
      if (T.slopeAt(x, z) > MAX_SLOPE * 0.95 || !this.col.fits(x, T.heightAt(x, z) + 0.06, z, 0.36, 1.6)) return false;
    }
    return true;
  }
  rel(p) { return p.y - (this.col.terrain ? this.col.terrain.heightAt(p.x, p.z) : 0); }

  segmentWalkable(a, b) {
    const dx = b.x - a.x, dz = b.z - a.z, dist = Math.hypot(dx, dz), steps = Math.ceil(dist / 0.35);
    for (let i = 1; i < steps; i++) { const t = i / steps; if (this.walkable(a.x + dx * t, lerp(a.y, b.y, t), a.z + dz * t) === null) return false; }
    return true;
  }

  _hk(x, z) { return (Math.floor(x / this.cellSize) + 1000) * 4000 + (Math.floor(z / this.cellSize) + 1000); }
  _add(p) {
    const n = { id: this.nodes.length, p: p.clone(), edges: [], ok: true };
    this.nodes.push(n);
    const k = this._hk(p.x, p.z); let l = this.hash.get(k); if (!l) this.hash.set(k, l = []); l.push(n);
    return n;
  }
  _link(a, b, mult = 1) {
    if (a === b || a.edges.some((e) => e.to === b.id)) return;
    const c = a.p.distanceTo(b.p) * mult; a.edges.push({ to: b.id, cost: c }); b.edges.push({ to: a.id, cost: c });
  }
  near(p, r, fn) {
    const cs = this.cellSize, x0 = Math.floor((p.x - r) / cs), x1 = Math.floor((p.x + r) / cs), z0 = Math.floor((p.z - r) / cs), z1 = Math.floor((p.z + r) / cs);
    for (let ix = x0; ix <= x1; ix++) for (let iz = z0; iz <= z1; iz++) {
      const l = this.hash.get((ix + 1000) * 4000 + (iz + 1000)); if (l) for (const n of l) fn(n);
    }
  }

  // v68c the key of this map's sampled graph (null: this map has no stable base to key on)
  cacheKey(builder, def) {
    if (!builder.navKeyBase) return null;
    const pt = (p) => [+p.x.toFixed(3), +p.y.toFixed(3), +p.z.toFixed(3)];
    const seeds = JSON.stringify({ L: def.navLevels, g: def.navGrid, s: def.navStep, c: this.climb, r: this.bodyR, B: this.bounds, z: builder.zones && builder.zones.alpha,
      R: builder.navRegions, X: builder.navExtra.map(pt), C: builder.navChains.map((c) => [c.ladder ? 1 : 0, c.force ? 1 : 0, c.cost || 1, c.map(pt)]) });
    return navHash([builder.navKeyBase, seeds, srcOf(NavGraph.prototype), srcOf(Object.getPrototypeOf(this.col)), srcOf(this.col.tris && Object.getPrototypeOf(this.col.tris))]);
  }
  // v68c the graph as typed arrays (nodes, flags, links in order) — what tools/sf2_navbake.mjs stores
  serialize() {
    const n = this.nodes.length, pos = new Float32Array(n * 3), flags = new Uint8Array(n), start = new Uint32Array(n + 1), to = [], cost = [];
    this.nodes.forEach((d, i) => { pos.set([d.p.x, d.p.y, d.p.z], i * 3); flags[i] = (d.p.ladder ? 1 : 0) | (d.p.terr ? 2 : 0) | (d.ok ? 4 : 0); start[i] = to.length; for (const e of d.edges) { to.push(e.to); cost.push(e.cost); } });
    start[n] = to.length;
    return { key: this.key, pos, flags, start, to: new Uint32Array(to), cost: new Float32Array(cost) };
  }
  _fromCache({ pos, flags, start, to, cost }) {
    for (let i = 0; i < flags.length; i++) {
      const n = this._add(new THREE.Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]));
      if (flags[i] & 1) n.p.ladder = true; if (flags[i] & 2) n.p.terr = true; n.ok = !!(flags[i] & 4);
      for (let k = start[i]; k < start[i + 1]; k++) n.edges.push({ to: to[k], cost: cost[k] });
    }
    this.valid = this.nodes.filter((n) => n.ok);
    this.groundNodes = this.valid.filter((n) => this.rel(n.p) < 0.6);
    this.upperNodes = this.valid.filter((n) => this.rel(n.p) > 2.5);
  }

  build(builder, def) {
    if (builder.navBaked) { this._baked(builder.navBaked); return; }
    this.key = this.cacheKey(builder, def);
    if (this.key && builder.navCache && builder.navCache.key === this.key) { this._fromCache(builder.navCache); this.fromCache = true; return; }
    const B = def.bounds, step = def.navGrid || 2, T = this.col.terrain; // (v65v def.navGrid: SF2 maps sample every 1 m — their doorways and alleys are narrower than a 2 m grid)
    for (const lvl of def.navLevels || []) {
      for (let x = B.minX + 1; x <= B.maxX - 1; x += step) for (let z = B.minZ + 1; z <= B.maxZ - 1; z += step) {
        const y = this.walkable(x, lvl, z); if (y !== null) this._add(new THREE.Vector3(x, y, z));
      }
    }
    if (T) { // v5: sample the heightfield itself (slope-aware), then every storey / roof region of the buildings
      const ts = def.navStep || 2.5;
      for (let x = B.minX + 1; x <= B.maxX - 1; x += ts) for (let z = B.minZ + 1; z <= B.maxZ - 1; z += ts) {
        if (T.slopeAt(x, z) > MAX_SLOPE * 0.92) continue;
        const th = T.heightAt(x, z), y = this.walkable(x, th, z, 0.3);
        if (y !== null) { const n = this._add(new THREE.Vector3(x, y, z)); if (Math.abs(y - th) < 0.05) n.p.terr = true; }
      }
    }
    for (const r of builder.navRegions) for (let x = r.x0; x <= r.x1 + 1e-3; x += r.step) for (let z = r.z0; z <= r.z1 + 1e-3; z += r.step) {
      const y = this.walkable(x, r.y, z); if (y !== null) this._add(new THREE.Vector3(x, y, z));
    }
    for (const p of builder.navExtra) { const y = this.walkable(p.x, p.y, p.z); if (y !== null) this._add(new THREE.Vector3(p.x, y, p.z)); }
    const base = this.nodes.slice();
    for (const a of base) this.near(a.p, 3.6, (b) => {
      if (b.id <= a.id) return;
      const tt = a.p.terr && b.p.terr, d = Math.hypot(a.p.x - b.p.x, a.p.z - b.p.z);
      if (d > (tt ? 3.6 : 2.95) || Math.abs(a.p.y - b.p.y) > (tt ? Math.max(0.5, d * 0.95) : this.climb > 0.2 ? Math.max(0.5, d * 0.7) : 0.5)) return; // (v65v SF2 maps: their stairs and ramps are geometry — a rise up to 0.7 × the run, the segment check still walks it)
      if (tt ? this.terrainLink(a.p, b.p) : this.segmentWalkable(a.p, b.p)) this._link(a, b);
    });
    for (const chain of builder.navChains) {
      const cn = chain.map((p) => this._add(p));
      if (chain.ladder) for (const n of cn) n.p.ladder = true; // bots switch to climb input on these links
      for (let i = 0; i < cn.length - 1; i++) this._link(cn[i], cn[i + 1], chain.cost || 1);
      for (const end of [cn[0], cn[cn.length - 1]]) {
        const cand = [];
        this.near(end.p, 3.4, (n) => { if (!chain.includes(n.p) && cn.indexOf(n) < 0 && Math.abs(n.p.y - end.p.y) < 0.6 && n.p.distanceTo(end.p) < 3.4) cand.push(n); });
        cand.sort((a, b) => a.p.distanceTo(end.p) - b.p.distanceTo(end.p));
        let linked = 0;
        for (const n of cand) { if (linked >= 4) break; if (chain.force ? end.p.distanceTo(n.p) < 2.5 : this.segmentWalkable(end.p, n.p)) { this._link(end, n); linked++; } } // (v65z chain.force: a stair flight's ends join the floor it lands on — the walk check fails at a flight's railings)
      }
    }
    // keep only the component that contains the Alpha spawn (unreachable roofs/islands are dropped)
    const comp = new Int32Array(this.nodes.length).fill(-1); let best = -1, bestSize = 0, c = 0;
    for (const n of this.nodes) {
      if (comp[n.id] >= 0) continue;
      const stack = [n.id]; comp[n.id] = c; let size = 0;
      while (stack.length) { const id = stack.pop(); size++; for (const e of this.nodes[id].edges) if (comp[e.to] < 0) { comp[e.to] = c; stack.push(e.to); } }
      if (size > bestSize) { bestSize = size; best = c; }
      c++;
    }
    const z = builder.zones.alpha;
    if (z) {
      const cx = (z.x0 + z.x1) / 2, cz = (z.z0 + z.z1) / 2; let seed = null, sd = Infinity;
      for (const n of this.nodes) { if (this.rel(n.p) > 1 || !n.edges.length) continue; const d = (n.p.x - cx) ** 2 + (n.p.z - cz) ** 2; if (d < sd) { sd = d; seed = n; } }
      if (seed) best = comp[seed.id];
    }
    for (const n of this.nodes) n.ok = comp[n.id] === best && n.edges.length > 0;
    this.valid = this.nodes.filter((n) => n.ok);
    this.groundNodes = this.valid.filter((n) => this.rel(n.p) < 0.6);
    this.upperNodes = this.valid.filter((n) => this.rel(n.p) > 2.5);
  }

  // v57 prebaked graph (tools/bake-apex-nav.mjs): nodes plus links as typed arrays — kind 0 both ways, bit 1 one way (a drop
  // or a jump up), already cut to what can reach and be reached from the spawn area, so nothing is sampled at match start.
  _baked({ pos, from, to, kind, cost }) {
    for (let i = 0; i < pos.length; i += 3) this._add(new THREE.Vector3(pos[i], pos[i + 1], pos[i + 2]));
    for (let i = 0; i < from.length; i++) {
      const a = this.nodes[from[i]], b = this.nodes[to[i]];
      a.edges.push({ to: b.id, cost: cost[i] }); if (!(kind[i] & 1)) b.edges.push({ to: a.id, cost: cost[i] });
    }
    this.valid = this.nodes; this.groundNodes = this.nodes; this.upperNodes = []; // no heightfield to measure "upper" against
  }

  nearest(p, requireLOS = true) {
    let best = null, bestS = Infinity; const cands = [];
    for (let r = 3; r <= 24 && !cands.length; r *= 2) this.near(p, r, (n) => { if (!n.ok) return; const dx = n.p.x - p.x, dz = n.p.z - p.z, dy = (n.p.y - p.y) * 3; cands.push([dx * dx + dz * dz + dy * dy, n]); });
    if (!cands.length) for (const n of this.valid) { const dx = n.p.x - p.x, dz = n.p.z - p.z, dy = (n.p.y - p.y) * 3; cands.push([dx * dx + dz * dz + dy * dy, n]); }
    for (const [s, n] of cands) if (s < bestS) { bestS = s; best = n; }
    if (!requireLOS) return best;
    cands.sort((a, b) => a[0] - b[0]);
    const eye = new THREE.Vector3(p.x, p.y + 1.0, p.z);
    for (let i = 0; i < Math.min(6, cands.length); i++) { const n = cands[i][1]; if (this.col.segmentClear(eye, new THREE.Vector3(n.p.x, n.p.y + 1.0, n.p.z))) return n; }
    return best;
  }

  // v73a the links as flat arrays (a search walks up to ~70 000 of them), and the arrays every search uses, stamped with its number
  _flat() {
    const N = this.nodes.length, es = new Uint32Array(N + 1), et = [], ec = [];
    this.nodes.forEach((n, i) => { for (const e of n.edges) { et.push(e.to); ec.push(e.cost); } es[i + 1] = et.length; });
    return (this._F = { N, es, et: Uint32Array.from(et), ec: Float64Array.from(ec), gs: new Float32Array(N), came: new Int32Array(N), seen: new Uint32Array(N), done: new Uint32Array(N), nz: new Float64Array(N), hd: new Float64Array(N), zn: new Array(N).fill(null), run: 0, hf: new Float64Array(4096), hi: new Int32Array(4096) });
  }
  // seed ≠ 0 → per-bot deterministic cost noise (1.0–1.8× per node), so different bots prefer different routes.
  // v68p avoid: [{ x, z, r2, k }] — a node within √r2 of a zone costs ×k (a team's recent death spots, a known camper)
  // v73a the same search and the same answer without garbage: a node's noise, zones and distance to the goal are worked out once (they were
  // for every link into it), the open list is a heap in two arrays (it was one array per entry) — Skull Town 5–8 ms → about 1
  // lazy: only its first waypoints are pulled straight, the rest by more()
  findPath(from, to, seed = 0, avoid = null, lazy = false) {
    const s = this.nearest(from), g = this.nearest(to); if (!s || !g) return [];
    const F = this._F && this._F.N === this.nodes.length ? this._F : this._flat(), { es, et, ec, gs, came, seen, done, nz, hd, zn } = F, nodes = this.nodes, run = ++F.run;
    let { hf, hi } = F, hn = 0;
    const push = (f, id) => { // sift up
      if (hn === hf.length) { const a = new Float64Array(hn * 2), b = new Int32Array(hn * 2); a.set(hf); b.set(hi); F.hf = hf = a; F.hi = hi = b; }
      let i = hn++; while (i > 0) { const p = (i - 1) >> 1; if (hf[p] <= f) break; hf[i] = hf[p]; hi[i] = hi[p]; i = p; } hf[i] = f; hi[i] = id;
    };
    gs[s.id] = 0; came[s.id] = -1; seen[s.id] = run; push(s.p.distanceTo(g.p), s.id);
    while (hn) {
      const cur = hi[0], lf = hf[--hn], li = hi[hn]; // pop: the last entry sifts down from the top
      if (hn) { let i = 0; for (;;) { const l = i * 2 + 1, r = l + 1; let m = i, mf = lf; if (l < hn && hf[l] < mf) { m = l; mf = hf[l]; } if (r < hn && hf[r] < mf) { m = r; mf = hf[r]; } if (m === i) break; hf[i] = mf; hi[i] = hi[m]; i = m; } hf[i] = lf; hi[i] = li; }
      if (done[cur] === run) continue;
      if (cur === g.id) break;
      done[cur] = run; const gc = gs[cur];
      for (let k = es[cur], end = es[cur + 1]; k < end; k++) {
        const e = et[k]; if (done[e] === run) continue;
        const fresh = seen[e] !== run;
        if (fresh) {
          const n = nodes[e]; if (!n.ok) continue;
          const q = n.p; hd[e] = q.distanceTo(g.p); zn[e] = null;
          if (seed) { const x = Math.sin(e * 12.9898 + seed * 78.233) * 43758.5453; nz[e] = 1 + 0.8 * (x - Math.floor(x)); }
          if (avoid) for (const z of avoid) if ((q.x - z.x) * (q.x - z.x) + (q.z - z.z) * (q.z - z.z) < z.r2) (zn[e] || (zn[e] = [])).push(z.k);
        }
        let c = seed ? ec[k] * nz[e] : ec[k]; if (zn[e]) for (const w of zn[e]) c *= w;
        const ng = gc + c;
        if (fresh || ng < gs[e]) { seen[e] = run; gs[e] = ng; came[e] = cur; push(ng + hd[e], e); }
      }
    }
    if (seen[g.id] !== run) return [];
    const path = [];
    for (let c = g.id; c !== -1; c = came[c]) path.push(this.nodes[c].p);
    path.reverse();
    return this.more(this._smooth(path), lazy ? 3 : Infinity);
  }

  // string-pulling: from each waypoint on to the furthest of the next 8 nodes that can be walked to in a straight line. v73a more(out, n): only
  // until the path has n waypoints — a bot asks for the next ones as he walks (BotAI._follow). Each one is up to 7 walks of up to 20 m over
  // the collision; all at once they were most of a 10–24 ms stop on Skull Town, and a bot rarely walks a path to its end before the next one
  _smooth(path) {
    if (path.length < 3) return path.slice();
    const out = [path[0]]; out.raw = path; out.at = 0; return out;
  }
  more(out, n = Infinity) {
    const path = out.raw; if (!path) return out;
    while (out.length < n && out.at < path.length - 1) {
      const i = out.at; let j = Math.min(path.length - 1, i + 8);
      for (; j > i + 1; j--) {
        let terr = true; for (let k = i; k <= j; k++) if (!path[k].terr) { terr = false; break; }
        if (terr) { if (this.terrainLink(path[i], path[j])) break; continue; }
        let flat = true; for (let k = i; k < j; k++) if (Math.abs(path[k + 1].y - path[k].y) > 0.25) { flat = false; break; }
        if (flat && this.segmentWalkable(path[i], path[j])) break;
      }
      out.push(path[j]); out.at = j;
    }
    if (out.at >= path.length - 1) out.raw = null; // (all of it)
    return out;
  }

  // Nearest open node to a designer point (same level preferred, open surroundings preferred).
  snap(p, maxDist = 12) {
    let best = null, bs = Infinity;
    this.near(p, maxDist, (n) => {
      if (!n.ok || Math.abs(n.p.y - p.y) > 1.2) return;
      const d = Math.hypot(n.p.x - p.x, n.p.z - p.z); if (d > maxDist) return;
      let open = 0; this.near(n.p, 2.1, (m) => { if (m.ok && Math.abs(m.p.y - n.p.y) < 0.5) open++; });
      const sc = d + Math.max(0, 7 - open) * 0.6; if (sc < bs) { bs = sc; best = n; }
    });
    return best ? best.p.clone() : p.clone();
  }

  randomNode(upperChance = 0.2, filter = null) {
    let pool = Math.random() < upperChance && this.upperNodes.length ? this.upperNodes : this.groundNodes;
    if (filter) { const f = pool.filter(filter); if (f.length) pool = f; }
    return pool.length ? pick(pool) : null;
  }
}

/* =====================================================================
   INPUT — raw pointer-lock mouse, key edges and immediate callbacks
   (clicks/keys are handled at event time: sub-frame latency).
   ===================================================================== */
class InputManager {
  constructor(canvas) {
    this.canvas = canvas; this.keys = new Set();
    this.mouseDX = 0; this.mouseDY = 0; this.buttons = [false, false, false]; this.wheel = 0; this.locked = false;
    this.onKey = null; this.onKeyUp = null; this.onButton = null; this.onLockChange = null; this.gameActive = false;
    this.bind();
  }
  bind() {
    const prevent = new Set(['Tab', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyQ', 'KeyR', 'KeyC', 'KeyG', 'KeyE']);
    const fkeys = new Set(['F1', 'F2', 'F3', 'F4', 'F5']); // loadout hotkeys: never let the browser open help / reload
    window.addEventListener('keydown', (e) => {
      if (this.locked && (prevent.has(e.code) || e.ctrlKey || e.altKey)) e.preventDefault();
      if (fkeys.has(e.code) && this.gameActive) e.preventDefault();
      if (e.code === 'Tab') e.preventDefault();
      if (e.repeat) return;
      this.keys.add(e.code);
      if (this.onKey) this.onKey(e.code, e);
    });
    window.addEventListener('keyup', (e) => { this.keys.delete(e.code); if (this.onKeyUp) this.onKeyUp(e.code); });
    window.addEventListener('blur', () => { this.keys.clear(); this.buttons = [false, false, false]; });
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      const dx = e.movementX || 0, dy = e.movementY || 0;
      if (Math.abs(dx) > 900 || Math.abs(dy) > 900) return;
      this.mouseDX += dx; this.mouseDY += dy;
    });
    document.addEventListener('mousedown', (e) => { if (!this.locked) return; this.buttons[e.button] = true; if (this.onButton) this.onButton(e.button, true); });
    document.addEventListener('mouseup', (e) => { this.buttons[e.button] = false; if (this.locked && this.onButton) this.onButton(e.button, false); });
    document.addEventListener('wheel', (e) => { if (this.locked) this.wheel += Math.sign(e.deltaY); }, { passive: true });
    document.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (!this.locked) { this.buttons = [false, false, false]; this.keys.clear(); }
      if (this.onLockChange) this.onLockChange(this.locked);
    });
    document.addEventListener('pointerlockerror', () => { if (this.onLockChange) this.onLockChange(false, true); });
  }
  lock() {
    const el = this.canvas;
    try {
      const p = el.requestPointerLock({ unadjustedMovement: true });
      if (p && p.catch) p.catch(() => { try { const q = el.requestPointerLock(); if (q && q.catch) q.catch(() => {}); } catch (e) { /* ignore */ } });
    } catch (e) { try { el.requestPointerLock(); } catch (e2) { /* ignore */ } }
  }
  unlock() { if (document.pointerLockElement) document.exitPointerLock(); }
  consumeMouse(out) { out.x = this.mouseDX; out.y = this.mouseDY; this.mouseDX = 0; this.mouseDY = 0; return out; }
  down(code) { return this.keys.has(code); }
  endFrame() { this.wheel = 0; }
}


export { InputManager, NavGraph };
