// v68p Where the bots go (user 12-05: on Desert Camp they all take one or two routes — stand at the junction and you mow them down,
// the rest of the map is empty). A bots-only TDM fast-forwarded (Match.tick at 60 Hz, nothing drawn), the player out of the game;
// every 0.5 s each live bot's 4 m cell is counted. Per run:
//   cover   share of the walkable 4 m cells (nav ground nodes) a bot stood in at least once
//   top10   share of all bot-time spent in the busiest 10 % of the walkable cells (lower = spread out)
//   ent     normalised entropy of bot-time over the walkable cells (1 = everywhere alike)
//   killCells  8 m cells that saw a kill; killStd  spread of the kill spots (m)
//   spawnD  mean distance from a respawn to the team's base centre (m); spawnCells  8 m cells respawned in
// CAMP=x,z: the player stands there as a camper — he cannot be hurt and kills any enemy bot he sees within 45 m (one every 0.6 s)
//   inside his ±55° view; he keeps facing his last kill and turns to whoever hits him 0.5 s later (like a person, not a turret);
//   camper = his kills per minute; campDie = how often he would have died (bot damage on him / 100 HP, per minute). With no CAMP the busiest cell away from both bases is printed (use it for CAMP).
//   node tools/_botspread.mjs [map=sf2_desertcamp] [seconds=240] [seeds=1,2,3] [allies=8] [enemies=8]   FILE=… (another build)
import { chromium } from 'playwright'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const ROOT = process.cwd(), T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm' };
const FILE = process.env.FILE || 'index.html';
const srv = http.createServer((q, s) => { let u = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (u === '/__b.html') u = '/' + FILE;
  const p = path.join(ROOT, u); if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': T[path.extname(p).toLowerCase()] || 'application/octet-stream' }); fs.createReadStream(p).pipe(s); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const [MAP = 'sf2_desertcamp', SEC = '240', SEEDS = '1,2,3', AL = '8', EN = '8'] = process.argv.slice(2), CAMP = process.env.CAMP || '';
setTimeout(() => { console.log('timeout'); process.exit(2); }, 1500e3);
const b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const all = [];
for (const seed of SEEDS.split(',').map(Number)) {
  const page = await b.newPage({ viewport: { width: 960, height: 540 } }), errs = [];
  page.on('pageerror', (e) => errs.push(e.message.slice(0, 160)));
  await page.addInitScript((sd) => { let a = sd >>> 0; Math.random = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }, seed * 7919);
  await page.goto(`http://127.0.0.1:${srv.address().port}/__b.html`); await page.waitForFunction(() => window.app && window.SF2);
  const r = await page.evaluate(async ([map, sec, al, en, camp]) => {
    const S = SF2.Settings.data; S.quality = 'low';
    Object.assign(S.lobby, { map: SF2.MAPS.findIndex((x) => x.id === map), rule: 'tdm', pm: 'ai_tdm', allies: +al, enemies: +en, difficulty: 1 });
    S.lobby.ruleCfg.tdm.target = 1e9;
    await app.startMatch(); app.state = 'paused'; const m = app.match, P = m.player, V = SF2.THREE.Vector3;
    m._killAnnounce = () => {}; // (no audio context in a page nobody clicked)
    let campDmg = 0, cyaw = null, turnAt = 0, turnTo = null; const ad = m.applyDamage.bind(m); m.applyDamage = (v, ...a) => { if (v === P) { const at = a[2]; if (m.phase === 'live' && at && at.team !== P.team) { campDmg += a[0] || 0; if (at.motor && !turnTo) { turnTo = at; turnAt = m.time + 0.5; } } return false; } return ad(v, ...a); };
    const cp = camp ? camp.split(',').map(Number) : null;
    if (!cp) { P.alive = false; P.respawnT = 1e9; P.motor.pos.set(0, -500, 0); }
    // walkable 4 m cells
    const C = 4, key = (x, z) => Math.floor(x / C) + ',' + Math.floor(z / C), walk = new Set();
    for (const n of m.nav.nodes) if (n.ok) walk.add(key(n.p.x, n.p.z));
    const base = {}; for (const t of ['alpha', 'bravo']) { const pts = m.spawns[t].pts; base[t] = pts.reduce((s, p) => s.add(p), new V()).divideScalar(pts.length); }
    const time = new Map(), kills = [], spawns = []; let campK = 0, campT = 0, sampleT = 0;
    const ok0 = m.onKill.bind(m); m.onKill = (v, k, ...a) => { if (k && k !== v) kills.push([v.motor.pos.x, v.motor.pos.z, k === P ? 1 : 0]); return ok0(v, k, ...a); };
    for (const bt of m.bots) { const rs = bt.respawn.bind(bt); bt.respawn = (p, y) => { if (m.time > 1) spawns.push([p.x, p.z, bt.team]); return rs(p, y); }; }
    while (m.phase !== 'live') { m.tick(1 / 60, { x: 0, y: 0 }); if (m.time > 60) break; }
    if (cp) { const g = m.collision.groundBelow(cp[0], 30, cp[1], 0.3, 60, 0); P.motor.pos.set(cp[0], g ? g.y : 0, cp[1]); P.spawnProtect = 0; }
    const t0 = m.time, eye = new V(), tgt = new V(), dir = new V();
    for (let i = 0; i < sec * 60; i++) {
      m.score.alpha = m.score.bravo = 0; m.timeLeft = 900;
      if (cp) { P.alive = true; P.hp = 100; P.spawnProtect = 0; const g = m.collision.groundBelow(cp[0], 30, cp[1], 0.3, 60, 0); P.motor.pos.set(cp[0], g ? g.y : 0, cp[1]); P.motor.vel && P.motor.vel.set(0, 0, 0); }
      m.tick(1 / 60, { x: 0, y: 0 });
      if (m.time - sampleT >= 0.5) { sampleT = m.time; for (const bt of m.bots) if (bt.alive) { const k = key(bt.motor.pos.x, bt.motor.pos.z); time.set(k, (time.get(k) || 0) + 1); } }
      if (cp && m.time - campT >= 0.6) {
        P.eyePos(eye); let best = null, bd = 45;
        if (turnTo && m.time >= turnAt) { cyaw = Math.atan2(turnTo.motor.pos.x - P.motor.pos.x, turnTo.motor.pos.z - P.motor.pos.z); turnTo = null; }
        for (const bt of m.bots) { if (!bt.alive || bt.team === P.team || bt.spawnProtect > 0) continue; const d = bt.motor.pos.distanceTo(P.motor.pos); if (d >= bd) continue;
          if (cyaw !== null) { const a = Math.atan2(bt.motor.pos.x - P.motor.pos.x, bt.motor.pos.z - P.motor.pos.z); if (Math.abs(Math.atan2(Math.sin(a - cyaw), Math.cos(a - cyaw))) > 0.96) continue; } tgt.set(bt.motor.pos.x, bt.motor.pos.y + 1.25, bt.motor.pos.z); if (m.collision.segmentClear(eye, tgt)) { best = bt; bd = d; } }
        if (best) { campT = m.time; dir.copy(tgt.set(best.motor.pos.x, best.motor.pos.y + 1.25, best.motor.pos.z)).sub(eye).normalize(); cyaw = Math.atan2(best.motor.pos.x - P.motor.pos.x, best.motor.pos.z - P.motor.pos.z); if (m.applyDamage(best, 250, 'chest', P, m.weapons.current.def, dir.clone(), tgt.clone())) campK++; }
      }
    }
    const dur = (m.time - t0) / 60, tot = [...time.values()].reduce((a, c) => a + c, 0);
    let cover = 0; for (const k of walk) if (time.has(k)) cover++;
    const vals = [...walk].map((k) => time.get(k) || 0).sort((a, c) => c - a), top = vals.slice(0, Math.ceil(vals.length / 10)).reduce((a, c) => a + c, 0);
    let H = 0; for (const v of vals) if (v) { const p = v / tot; H -= p * Math.log(p); }
    const kc = new Set(kills.map(([x, z]) => Math.floor(x / 8) + ',' + Math.floor(z / 8)));
    const mx = kills.reduce((a, k) => a + k[0], 0) / (kills.length || 1), mz = kills.reduce((a, k) => a + k[1], 0) / (kills.length || 1);
    const kstd = Math.sqrt(kills.reduce((a, k) => a + (k[0] - mx) ** 2 + (k[1] - mz) ** 2, 0) / (kills.length || 1));
    const spD = spawns.length ? spawns.reduce((a, s) => a + Math.hypot(s[0] - base[s[2]].x, s[1] - base[s[2]].z), 0) / spawns.length : 0;
    const spC = new Set(spawns.map(([x, z]) => Math.floor(x / 8) + ',' + Math.floor(z / 8))).size;
    // the busiest cell away from both bases (a junction to camp at)
    let hot = null, hv = 0;
    for (const [k, v] of time) { const [cx, cz] = k.split(',').map(Number), x = (cx + 0.5) * C, z = (cz + 0.5) * C; if (Math.hypot(x - base.alpha.x, z - base.alpha.z) < 18 || Math.hypot(x - base.bravo.x, z - base.bravo.z) < 18) continue; if (v > hv) { hv = v; hot = [+x.toFixed(1), +z.toFixed(1)]; } }
    return { min: +dur.toFixed(2), cover: +(cover / walk.size).toFixed(3), top10: +(top / tot).toFixed(3), ent: +(H / Math.log(walk.size)).toFixed(3), cells: walk.size,
      kills: kills.length, killCells: kc.size, killStd: +kstd.toFixed(1), camper: cp ? +(campK / dur).toFixed(2) : null, campDie: cp ? +(campDmg / 100 / dur).toFixed(2) : null, spawns: spawns.length, spawnD: +spD.toFixed(1), spawnCells: spC, hot };
  }, [MAP, +SEC, AL, EN, CAMP]);
  console.log('seed', seed, JSON.stringify(r), errs.length ? 'errs ' + JSON.stringify(errs.slice(0, 3)) : ''); all.push(r);
  await page.close();
}
const avg = (k) => +(all.reduce((a, r) => a + (r[k] || 0), 0) / all.length).toFixed(3);
console.log('MEAN', JSON.stringify({ map: MAP, file: FILE, camp: CAMP || null, cover: avg('cover'), top10: avg('top10'), ent: avg('ent'), kills: avg('kills'), killCells: avg('killCells'), killStd: avg('killStd'), camper: CAMP ? avg('camper') : null, campDie: CAMP ? avg('campDie') : null, spawnD: avg('spawnD'), spawnCells: avg('spawnCells') }));
await b.close(); srv.close(); process.exit(0);
