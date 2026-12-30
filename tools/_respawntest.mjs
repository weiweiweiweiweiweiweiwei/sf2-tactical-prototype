// v73b the automatic respawn test (user 12-29): every map, thousands of respawns through the game's own Match.pickSpawn, judged by
// tools/_respawnlib.mjs (rules of its own). The soldiers of an 8 v 8 are put on the same seeded places in every build:
//   battle  everybody spread over the map as in a running fight, one soldier comes back
//   wipe    the whole team dead, eight enemies anywhere: all eight come back within a second
//   pushed  eight enemies in and around the team's own base (within 0.3 of the way between the bases), two mates left: four come back
//   full    all sixteen on the field, the mates crowded in their own half, some enemies among them: one comes back
//   camp    one enemy stands where he sees most of the team's respawn points, the others roam: six come back one by one
// Counted: odd = a bad place (roof, corner, dead end, stuck …), out = off the playable map, over = put into another soldier, foe = on the
// enemy's half (or near his base), seen = an enemy within 80 m has the head or chest of the soldier in sight the moment he appears,
// again = the very spot the team used less than 1.5 s ago; cells = different 4 m squares used, top = share of the busiest one, dist = m to the nearest enemy.
//   node tools/_respawntest.mjs [maps=all] [rounds=60]      FILES=old=tools/out/base.html,new=index.html (the last one is graded)   DETAIL=1
// Ends with RESPAWN_OK / RESPAWN_FAILED (exit 1): odd, out, over and foe must be 0, and on no map may seen be higher than in the build before v73b
// (SEEN0, or FILES' first). By scenario it may: v72a hid people from enemies in their base by putting them on the enemy's half.
import fs from 'node:fs'; import path from 'node:path';
import { chromium } from 'playwright';
import { cdnCache, gpuArgs, serveRoot } from './pw.mjs';
import { REASON, install } from './_respawnlib.mjs';
const [LIST = 'all', ROUNDS = '60'] = process.argv.slice(2), KINDS = ['battle', 'wipe', 'pushed', 'full', 'camp'];
const FILES = (process.env.FILES || 'new=index.html').split(',').map((s) => { const i = s.indexOf('='); return i < 0 ? [path.basename(s, '.html'), s] : [s.slice(0, i), s.slice(i + 1)]; });
// % seen in v72a (60 rounds). By scenario, mean of the 22 maps: battle 25.5, wipe 42.0, pushed 21.9, full 34.9, camp 42.5
const SEEN0 = { warehouse: 67.2, desert: 45.9, harbor: 66.9, office: 13.8, snow: 42, ruins: 32.8, ridge: 21.9, satellite: 47.4, farmhouse: 61.6, dam: 56.1, hangar: 50.7, temple: 57.8, canyon: 10.8, river: 13.7, polar: 10.5, ryokan: 11.8,
  skycity: 76.1, apex_skulltown: 17, apex_full: 21.8, apex_thunderdome: 5.2, sf2_desertcamp: 7.1, sf2_tower: 75.2 };
const srv = await serveRoot(), luid = (await gpuArgs('nvidia')) || [];
const b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', ...luid] });
const open = async (file) => { const p = await b.newPage({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 }); await cdnCache(p);
  await p.addInitScript(() => { let a = 7; Math.random = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; });
  await p.goto(srv.url(file)); await p.waitForFunction(() => window.app && window.SF2, null, { timeout: 60000 }); return p; };
let maps = LIST.split(','); if (LIST === 'all') { const p = await open(FILES[0][1]); maps = await p.evaluate(() => SF2.MAPS.map((x) => x.id)); await p.close(); }

async function test(file, map) {
  const p = await open(file), errs = []; p.on('pageerror', (e) => errs.push(e.message.slice(0, 160)));
  await p.evaluate(async (map) => { const S = SF2.Settings.data; S.quality = 'low'; Object.assign(S.lobby, { map: SF2.MAPS.findIndex((x) => x.id === map), rule: 'tdm', pm: 'ai_tdm', allies: 8, enemies: 8 }); S.lobby.ruleCfg.tdm.target = 1e9; await app.startMatch(); app.loop = () => {}; app.state = 'paused'; }, map);
  const info = await p.evaluate(`(${install})()`);
  const r = await p.evaluate(([rounds, KINDS]) => {
    const { m, judge, side, base, D, points, fwd, EYE, H, RAD, other } = LAB, V3 = SF2.THREE.Vector3, col = m.collision, a = new V3(), c = new V3();
    let s = 12345; const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }, pick = (l) => l[Math.floor(rnd() * l.length)];
    m.phase = 'live'; m.audio.gunshot = m.audio.footstep = () => {}; m.time = 100;
    const N = m.nav.nodes.filter((n) => n.ok), sd = new Map(N.map((n) => [n.id, side(n.p, 'alpha')])), S = (n, t) => (t === 'alpha' ? sd.get(n.id) : 1 - sd.get(n.id));
    const pool = {}; for (const t of ['alpha', 'bravo']) pool[t] = { field: [N.filter((n) => S(n, t) > 0.12 && S(n, t) < 0.72), N.filter((n) => S(n, t) < 0.72)].find((l) => l.length > 30), half: N.filter((n) => S(n, t) < 0.45), any: N, atBase: N.filter((n) => Math.hypot(n.p.x - base[t].x, n.p.z - base[t].z) < 0.3 * D) };
    const T = { alpha: m.combatants.filter((x) => x.team === 'alpha'), bravo: m.combatants.filter((x) => x.team === 'bravo') };
    const put = (x, n) => { x.alive = true; x.hp = 100; x.motor.teleport(n.p ? n.p : n); x.yaw = rnd() * 6.28; x.pitch = 0; if (x.ai) x.ai.goal = null; }, kill = (x) => { x.alive = false; x.motor.pos.set(0, -400, 0); };
    const spread = (list, from) => { const used = []; for (const x of list) { let n = pick(from); for (let k = 0; k < 20 && used.some((u) => u.p.distanceTo(n.p) < 1.2); k++) n = pick(from); used.push(n); put(x, n); } };
    const basePts = (t) => m.spawns[t].pts, isBase = (q, t) => basePts(t).some((x) => x.distanceToSquared(q) < 0.04), isFwd = (q, t) => fwd.some((z) => z.team === t && z.pts.some((x) => x.distanceToSquared(q) < 0.04));
    const out = {}, odd = new Map(); let ms = 0, msMax = 0, calls = 0; const last = { alpha: [], bravo: [] };
    // where an enemy sees most of a team's points (a camper's place): the best of 60 floor nodes in and next to its range
    const campAt = {}; for (const t of ['alpha', 'bravo']) { const mine = points.filter((q) => !q.team || q.team === t).map((q) => q.p).concat(basePts(t).slice(0, 4)).filter((q) => side(q, t) <= 0.5); let best = null, bs = -1; for (let i = 0; i < 60; i++) { const n = pick(pool[t].half); a.set(n.p.x, n.p.y + EYE, n.p.z); let v = 0; for (const q of mine) if (a.distanceTo(q) < 80 && col.segmentClear(a, c.set(q.x, q.y + EYE, q.z))) v++; if (v > bs) { bs = v; best = n; } } campAt[t] = best; }
    const one = (kind, who, camper = null) => {
      const t = who.team, K = out[kind], t0 = performance.now(), q = m.pickSpawn(t, [], true, who), dt = performance.now() - t0; ms += dt; calls++; if (dt > msMax) msMax = dt;
      const at = q.clone(), foes = T[other[t]].filter((x) => x.alive); K.n++;
      const B = isBase(at, t), F = isFwd(at, t), why = judge(at, t).filter((w) => !(B || F) || ['stuck', 'head', 'out'].includes(w)); // (the bases and forward zones are the map's own: only where nobody can stand counts)
      if (why.includes('out')) K.out++; if (why.includes('side') || why.includes('enemy')) K.foe++; const rest = why.filter((w) => !['out', 'side', 'enemy'].includes(w)); if (rest.length) K.odd++;
      for (const w of why) { const k = w + '|' + [at.x, at.y, at.z].map((v) => v.toFixed(1)).join(',') + '|' + t; odd.set(k, (odd.get(k) || 0) + 1); }
      if (m.combatants.some((x) => x !== who && x.alive && Math.hypot(x.motor.pos.x - at.x, x.motor.pos.z - at.z) < 2 * RAD && Math.abs(x.motor.pos.y - at.y) < H)) K.over++;
      let seen = false, bySel = false, near = 1e9; for (const f of foes) { const d = f.motor.pos.distanceTo(at); near = Math.min(near, d); if (d > 80 || (seen && f !== camper)) continue; f.eyePos(a); if (col.segmentClear(a, c.set(at.x, at.y + EYE, at.z)) || col.segmentClear(a, c.set(at.x, at.y + H * 0.62, at.z))) { seen = true; if (f === camper) bySel = true; } }
      if (seen) K.seen++; if (bySel) K.camper++; K.near.push(near); if (B) K.base++; if (F) K.fwd++;
      const L = last[t]; if (L.some((x) => m.time - x.t < 1.5 && x.p.distanceToSquared(at) < 0.04)) K.again++; L.push({ t: m.time, p: at }); if (L.length > 12) L.shift();
      const ck = t + Math.floor(at.x / 4) + ',' + Math.floor(at.z / 4) + ',' + Math.round(at.y / 3); K.cells[ck] = (K.cells[ck] || 0) + 1; put(who, at); K.sd.push(side(at, t));
    };
    for (const kind of KINDS) {
      out[kind] = { n: 0, odd: 0, out: 0, over: 0, foe: 0, seen: 0, again: 0, base: 0, fwd: 0, camper: 0, near: [], sd: [], cells: {} };
      for (let i = 0; i < rounds * 2; i++) {
        const t = i % 2 ? 'bravo' : 'alpha', e = other[t], mates = T[t], foes = T[e]; m.time += 3 + rnd() * 2; last.alpha.length = last.bravo.length = 0; for (const x of m.combatants) kill(x);
        if (kind === 'battle') { spread(mates, pool[t].field); spread(foes, pool[e].field); const w = pick(mates); kill(w); one(kind, w); }
        else if (kind === 'wipe') { spread(foes, pool[t].any); for (const w of mates) { one(kind, w); m.time += rnd() * 0.12; } }
        else if (kind === 'pushed') { spread(foes, pool[t].atBase); spread(mates.slice(0, 2), pool[t].half); for (const w of mates.slice(2, 6)) { one(kind, w); m.time += 0.3 + rnd() * 0.5; } }
        else if (kind === 'full') { spread(mates, pool[t].half); spread(foes.slice(0, 5), pool[e].field); spread(foes.slice(5), pool[t].half); const w = pick(mates); kill(w); one(kind, w); }
        else { spread(foes, pool[e].field); put(foes[0], campAt[t]); for (const w of mates.slice(0, 6)) { one(kind, w, foes[0]); m.time += 0.8 + rnd(); kill(w); } }
      }
    }
    for (const K of Object.values(out)) { const v = Object.values(K.cells); K.ncell = v.length; K.top = Math.max(...v) / K.n; delete K.cells; K.near.sort((x, y) => x - y); K.p10 = K.near[Math.floor(K.near.length * 0.1)]; K.dist = K.near[K.near.length >> 1]; delete K.near; K.smax = Math.max(...K.sd); delete K.sd; }
    return { out, odd: [...odd].sort((x, y) => y[1] - x[1]).slice(0, 12), ms: ms / calls, msMax, nPts: points.length };
  }, [+ROUNDS, KINDS]);
  await p.close(); return { info, ...r, errs };
}
const tot = {}, pct = (x, n) => (100 * x / Math.max(1, n)).toFixed(1);
for (const map of maps) for (const [tag, file] of FILES) {
  let r; try { r = await test(file, map); } catch (e) { console.log(map, tag, 'ERR', String(e).slice(0, 300)); (tot[tag] || (tot[tag] = { err: 0, k: {}, maps: {} })).err++; continue; }
  const A = tot[tag] || (tot[tag] = { err: 0, k: {}, maps: {} }), M = A.maps[map] = { n: 0, odd: 0, out: 0, over: 0, foe: 0, seen: 0, again: 0 };
  for (const [k, K] of Object.entries(r.out)) { const Z = A.k[k] || (A.k[k] = { n: 0, odd: 0, out: 0, over: 0, foe: 0, seen: 0, again: 0, base: 0, fwd: 0, camper: 0, dist: [], p10: [], ncell: [], top: [] }); for (const f of ['n', 'odd', 'out', 'over', 'foe', 'seen', 'again', 'base', 'fwd', 'camper']) Z[f] += K[f]; for (const f of ['dist', 'p10', 'ncell', 'top']) Z[f].push(K[f]); for (const f of Object.keys(M)) M[f] += K[f]; }
  M.ms = r.ms; M.msMax = r.msMax; M.pts = r.nPts; M.per = Object.fromEntries(Object.entries(r.out).map(([k, K]) => [k, +pct(K.seen, K.n)])); if (r.errs.length) { A.err++; console.log(map, tag, 'page errors', r.errs.slice(0, 2)); }
  console.log(`${map.padEnd(16)} ${tag.padEnd(5)} points ${String(r.nPts).padStart(3)} · respawns ${M.n} · odd ${M.odd} out ${M.out} over ${M.over} foe ${M.foe} again ${M.again} · seen ${pct(M.seen, M.n)} % (${Object.entries(M.per).map(([k, v]) => k + ' ' + v).join(', ')}) · ${r.ms.toFixed(2)} ms, max ${r.msMax.toFixed(1)}`);
  if (process.env.DETAIL) { for (const [k, K] of Object.entries(r.out)) console.log(`    ${k.padEnd(7)} n ${K.n} base ${pct(K.base, K.n)} % forward ${pct(K.fwd, K.n)} % · squares ${K.ncell}, busiest ${pct(K.top, 1)} % · nearest enemy ${K.dist.toFixed(0)} m (10 %: ${K.p10.toFixed(0)}) · furthest forward ${K.smax.toFixed(2)}`); for (const [k, n] of r.odd) console.log(`    ${n}× ${REASON[k.split('|')[0]]} (${k.split('|')[1]}) ${k.split('|')[2]}`); }
}
const mean = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length); console.log('');
for (const [tag, A] of Object.entries(tot)) { console.log(tag); console.table(Object.fromEntries(Object.entries(A.k).map(([k, Z]) => [k, { respawns: Z.n, odd: pct(Z.odd, Z.n) + ' %', out: Z.out, over: Z.over, foe: pct(Z.foe, Z.n) + ' %', 'seen %': +pct(Z.seen, Z.n), again: Z.again, 'by camper %': k === 'camp' ? +pct(Z.camper, Z.n) : '', 'base %': +pct(Z.base, Z.n), 'forward %': +pct(Z.fwd, Z.n), 'enemy m': +mean(Z.dist).toFixed(1), 'enemy m (10 %)': +mean(Z.p10).toFixed(1), squares: +mean(Z.ncell).toFixed(1), 'busiest %': +(100 * mean(Z.top)).toFixed(1) }]))); }
const [gtag] = FILES[FILES.length - 1], G = tot[gtag], ref = FILES.length > 1 ? Object.fromEntries(Object.entries(tot[FILES[0][0]].maps).map(([m, M]) => [m, 100 * M.seen / M.n])) : SEEN0, bad = [];
for (const [k, Z] of Object.entries(G.k)) { for (const f of ['odd', 'out', 'over', 'foe']) if (Z[f]) bad.push(`${k}: ${f} ${Z[f]}`); }
for (const [m, M] of Object.entries(G.maps)) if (ref[m] !== undefined && 100 * M.seen / M.n > ref[m] + 0.05) bad.push(`${m}: seen ${pct(M.seen, M.n)} % > ${ref[m].toFixed(1)} %`); if (G.err) bad.push(`${G.err} errors`);
fs.mkdirSync('tools/out/respawn', { recursive: true }); fs.writeFileSync('tools/out/respawn/test.json', JSON.stringify(tot)); console.log(bad.length ? 'RESPAWN_FAILED ' + bad.join(' · ') : 'RESPAWN_OK');
await b.close(); srv.close(); process.exit(bad.length ? 1 : 0);
