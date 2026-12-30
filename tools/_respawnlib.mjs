// v73b judging respawn points from outside the game's own rules (user 12-29: they turned up in odd places) — shared by
// tools/_respawnmap.mjs (the diagnosis and its pictures) and tools/_respawntest.mjs (the automatic test). Nothing here is used by
// src/16_match.js: the test must not grade the code with the code's own filter. install() runs inside the page.
//   LAB.judge(p, team) → the reasons this spot is a bad place to come back (REASON below), [] = fine
//   LAB.side(p, team)  → 0 at the team's own base … 1 at the enemy's (walking distances: own / (own + enemy)); over 0.5 = the enemy's half
export const REASON = {
  out: '可玩範圍外', stuck: '卡在物件裡', head: '頭頂空間不足', slope: '陡坡', roof: '屋頂或孤立高台', dead: '死路或夾縫', remote: '地圖邊角（偏離兩邊基地之間的主戰場）',
  back: '走不回主戰場', enemy: '太靠近敵方基地', side: '在敵方那一側',
};
export function install() {
  const m = app.match, V3 = SF2.THREE.Vector3, col = m.collision, nav = m.nav, def = m.def, N = nav.nodes, T = col.terrain, S = col.tris;
  const body = m.player.motor, H = body.standHeight, RAD = body.radius, EYE = m.player.eyeHeight(), up = new V3(0, 1, 0), o = new V3(), d = new V3();
  const cen = (P) => P.reduce((s, p) => s.add(p), new V3()).divideScalar(P.length), base = { alpha: cen(m.spawns.alpha.pts), bravo: cen(m.spawns.bravo.pts) };
  const D = Math.hypot(base.alpha.x - base.bravo.x, base.alpha.z - base.bravo.z);
  // walking distance from one node to all (out: along the links; back: against them — a one-way drop cannot be climbed again)
  const rev = N.map(() => []); for (const n of N) for (const e of n.edges) rev[e.to].push({ to: n.id, cost: e.cost });
  const walk = (src, edges) => { const dist = new Float64Array(N.length).fill(Infinity), heap = [[0, src]]; dist[src] = 0;
    while (heap.length) { const [c, id] = heap[0], l = heap.pop(); if (heap.length) { heap[0] = l; for (let i = 0; ;) { const a = 2 * i + 1, b = a + 1; let k = i; if (a < heap.length && heap[a][0] < heap[k][0]) k = a; if (b < heap.length && heap[b][0] < heap[k][0]) k = b; if (k === i) break; [heap[k], heap[i]] = [heap[i], heap[k]]; i = k; } }
      if (c > dist[id]) continue; for (const e of edges(id)) { const nc = c + e.cost; if (N[e.to].ok && nc < dist[e.to]) { dist[e.to] = nc; heap.push([nc, e.to]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } } } }
    return dist; };
  const bn = { alpha: nav.nearest(m.spawns.alpha.pts[0], false).id, bravo: nav.nearest(m.spawns.bravo.pts[0], false).id }, out = (id) => N[id].edges, back = (id) => rev[id];
  const from = { alpha: walk(bn.alpha, out), bravo: walk(bn.bravo, out) }, to = { alpha: walk(bn.alpha, back), bravo: walk(bn.bravo, back) }, AB = Math.min(from.alpha[bn.bravo], from.bravo[bn.alpha]);
  const other = { alpha: 'bravo', bravo: 'alpha' };
  const nodeAt = (p, r = 2.6) => { let b = null, bd = Infinity; nav.near(p, r, (n) => { if (!n.ok || Math.abs(n.p.y - p.y) > 1) return; const q = (n.p.x - p.x) ** 2 + (n.p.z - p.z) ** 2; if (q < bd && q <= r * r) { bd = q; b = n; } }); return b; };
  const side = (p, team) => { const n = nodeAt(p); if (!n) return NaN; const a = to[team][n.id], b = to[other[team]][n.id]; return a === Infinity ? (b === Infinity ? NaN : 1) : b === Infinity ? 0 : a / (a + b); }; // (Sky City: no floor joins the two towers)
  const floor = (x, y, z, down = 1.2, rise = 0.6) => { const g = col.groundBelow(x, y + rise, z, 0.05, down + rise, 0.02); return g ? g.y : null; };
  // going out from p in 16 directions, 0.5 m at a time: how far the floor goes on, and whether it ends at a wall or a drop (> 1.6 m)
  const ways = (p, far = 12) => { const w = []; for (let k = 0; k < 16; k++) { const a = k * Math.PI / 8, dx = Math.sin(a), dz = Math.cos(a); let y = p.y, end = 'open', L = far;
      for (let s = 0.5; s <= far; s += 0.5) { const x = p.x + dx * s, z = p.z + dz * s, g = floor(x, y, z);
        if (g === null) { const deep = col.groundBelow(x, y + 0.3, z, 0.05, 200, 0.02); end = T && T.heightAt(x, z) > y ? 'wall' : !deep || y - deep.y > 1.6 ? 'drop' : 'wall'; L = s; break; } // (terrain that rises there: a wall)
        if (!col.fits(x, g + 0.35, z, 0.22, H - 0.4)) { end = 'wall'; L = s; break; } y = g; }
      w.push({ end, L }); } return w; };
  const sky = (p) => { o.set(p.x, p.y + H + 0.1, p.z); return !col.raycast(o, up, 40, false); };
  // SF2's own respawn points keep their places (user 12-29)
  const memo = new Map(), RP = m.respawnPts, own = new Set(!RP || !def.respawnKinds ? [] : (Array.isArray(RP) ? RP : [...RP.alpha, ...RP.bravo]).map((r) => [r.p.x, r.p.y, r.p.z].map((v) => v.toFixed(2)).join(',')));
  function judge(p, team = null) {
    const key = [p.x, p.y, p.z].map((v) => v.toFixed(2)).join(',') + team; if (memo.has(key)) return memo.get(key); const R = [], B = def.bounds, n = nodeAt(p);
    if (p.x < B.minX || p.x > B.maxX || p.z < B.minZ || p.z > B.maxZ || (def.killY !== undefined && p.y < def.killY + 1) || !n) R.push('out');
    // inside something, or nowhere to go: a body put down there must fit and be able to walk 1.5 m off in at least 3 of 8 directions
    let free = 0; const mo = m.player.motor, keep = [mo.pos.clone(), mo.prevPos.clone(), mo.vel.clone(), mo.grounded, mo.crouching, mo.height];
    for (let k = 0; k < 8; k++) { mo.crouching = false; mo.height = mo.standHeight; mo.teleport(p); const x = mo.pos.x, z = mo.pos.z, a = k * Math.PI / 4; for (let i = 0; i < 40; i++) mo.step(1 / 60, Math.sin(a), Math.cos(a), 4.5); if (Math.hypot(mo.pos.x - x, mo.pos.z - z) > 1.5 && Math.abs(mo.pos.y - p.y) < 1.5) free++; }
    mo.pos.copy(keep[0]); mo.prevPos.copy(keep[1]); mo.vel.copy(keep[2]); mo.grounded = keep[3]; mo.crouching = keep[4]; mo.height = keep[5]; mo.climbing = false; mo.stepOffset = 0; mo.landSpeed = 0;
    if (!col.fits(p.x, p.y + 0.05, p.z, RAD, H) || free < 1) R.push('stuck');
    let head = 99; for (const [dx, dz] of [[0, 0], [RAD, 0], [-RAD, 0], [0, RAD], [0, -RAD]]) { o.set(p.x + dx, p.y + 0.5, p.z + dz); const h = col.raycast(o, up, 6, false); if (h) head = Math.min(head, h.t + 0.5); }
    if (head < H + 0.15) R.push('head');
    // the ground's tilt over a 1.2 m wide patch (a kerb is not a slope: the best plane through 8 heights)
    { let sx = 0, sz = 0, c = 0; for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4, dx = Math.sin(a) * 0.6, dz = Math.cos(a) * 0.6, g = T && Math.abs(T.heightAt(p.x, p.z) - p.y) < 0.1 ? T.heightAt(p.x + dx, p.z + dz) : floor(p.x + dx, p.y, p.z + dz, 1); if (g === null) continue; sx += (g - p.y) * dx; sz += (g - p.y) * dz; c++; } if (c >= 5 && Math.hypot(sx, sz) / (c * 0.18) > 0.5) R.push('slope'); }
    const w = ways(p), drops = w.filter((q) => q.end === 'drop').length, edge = w.filter((q) => q.end === 'drop' && q.L <= 6).length, open = sky(p);
    // up on something: under the open sky, and either the floor ends in a drop within 6 m most ways, or the ground people walk on around it lies 2.2 m lower
    if (n) { const low = new Map(); nav.near(p, 10, (q) => { if (!q.ok || Math.hypot(q.p.x - p.x, q.p.z - p.z) > 10) return; const k = Math.floor(q.p.x / 2) + ',' + Math.floor(q.p.z / 2); if (!low.has(k) || q.p.y < low.get(k)) low.set(k, q.p.y); });
      const ys = [...low.values()].sort((a, b) => a - b), g = ys.length ? ys[ys.length >> 1] : p.y, hill = n.p.terr || w.filter((q) => q.end === 'open').length >= 9;
      if (open && (edge >= 8 || (p.y - g > 2.2 && !hill && drops >= 3))) R.push('roof'); }
    // a dead end or a crevice: little floor within an 8 m walk, or a single narrow way out of it
    if (n) { const seen = new Map([[n.id, 0]]), Q = [n.id], ring = []; for (let i = 0; i < Q.length; i++) { const id = Q[i], c = seen.get(id); for (const e of N[id].edges) { const nc = c + e.cost; if (!N[e.to].ok || nc > 11 || (seen.has(e.to) && seen.get(e.to) <= nc)) continue; seen.set(e.to, nc); Q.push(e.to); } }
      const cells = new Set(); for (const [id, c] of seen) { if (c <= 8) cells.add(Math.floor(N[id].p.x / 2) + ',' + Math.floor(N[id].p.z / 2)); else ring.push(id); }
      const rs = new Set(ring), done = new Set(); let exits = 0, width = 0; for (const id of ring) { if (done.has(id)) continue; exits++; const st = [id]; done.add(id); const an = []; while (st.length) { const x = st.pop(); an.push(Math.atan2(N[x].p.x - p.x, N[x].p.z - p.z)); for (const e of N[x].edges) if (rs.has(e.to) && !done.has(e.to)) { done.add(e.to); st.push(e.to); } } an.sort((a, b) => a - b); let gap = an[0] + 2 * Math.PI - an[an.length - 1]; for (let i = 1; i < an.length; i++) gap = Math.max(gap, an[i] - an[i - 1]); width += 2 * Math.PI - gap; }
      if (cells.size < 9 || free < 3 || !exits || (exits === 1 && width < 0.7 && cells.size < 22)) R.push('dead');
      // off the battlefield: going from base to base by way of it is over 1.75 × the shortest way
      const a = Math.min(from.alpha[n.id], to.alpha[n.id]), b = Math.min(from.bravo[n.id], to.bravo[n.id]); if ((a + b) / AB > 1.75) R.push('remote');
      if (team ? !isFinite(to[team][n.id]) : !isFinite(to.alpha[n.id]) && !isFinite(to.bravo[n.id])) R.push('back');
      if (team) { const eb = base[other[team]]; if (Math.hypot(p.x - eb.x, p.z - eb.z) < 0.4 * D) R.push('enemy'); if (side(p, team) > 0.5) R.push('side'); } }
    if (own.has(key.slice(0, -String(team).length))) for (const w of ['slope', 'roof', 'dead']) { const i = R.indexOf(w); if (i >= 0) R.splice(i, 1); } // (SF2 put it there: only standing room and whose half it is on count)
    memo.set(key, R); return R;
  }
  // the build's own respawn points in one shape: v68p one list for both teams, v73b a list per team; and the forward zones, the bases
  const points = !RP ? [] : Array.isArray(RP) ? RP.map((r) => ({ p: r.p, er: r.er, team: null })) : ['alpha', 'bravo'].flatMap((t) => (RP[t] || []).filter((r) => !r.spare).map((r) => ({ p: r.p, er: r.er, team: t }))), spares = !RP || Array.isArray(RP) ? [] : ['alpha', 'bravo'].flatMap((t) => RP[t].filter((r) => r.spare).map((r) => ({ p: r.p, team: t })));
  const fwd = ['alpha', 'bravo'].flatMap((t) => ((m.fwdSpawns && m.fwdSpawns[t]) || []).map((z) => ({ team: t, pts: z.pts })));
  window.LAB = { m, judge, side, base, D, AB, points, spares, fwd, EYE, H, RAD, ways, nodeAt, other };
  return { id: def.id, name: def.name, D: +D.toFixed(1), AB: +AB.toFixed(1), nodes: N.length, n: points.length, spares: spares.length, sparesOdd: spares.filter((q) => judge(q.p, q.team).length).length, fwd: fwd.length };
}
