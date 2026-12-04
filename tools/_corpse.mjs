// v68l bodies left half-standing against walls (user 12-04): every bot is moved 0.45 m from the nearest wall (8 directions, chest
// height), killed with the shot pushing it into that wall, and 3 s later each body's tilt is read: upY = cos(angle from vertical) —
// 1 standing, 0 lying. Prints how many are still propped (upY > 0.45) and the spread, per map.
//   node tools/_corpse.mjs [maps=sf2_desertcamp,apex_skulltown,warehouse] [rounds=3]      FILE=tools/out/old.html (another build)
import { chromium } from 'playwright'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const ROOT = process.cwd(), T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json', '.wasm': 'application/wasm' };
const srv = http.createServer((q, s) => { let u = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (u === '/__cmp.html' && process.env.FILE) u = '/' + process.env.FILE;
  const p = path.join(ROOT, u); if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': T[path.extname(p).toLowerCase()] || 'application/octet-stream' }); fs.createReadStream(p).pipe(s); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const [MAPS = 'sf2_desertcamp,apex_skulltown,warehouse', ROUNDS = '3'] = process.argv.slice(2);
const b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] });
for (const map of MAPS.split(',')) {
  const page = await b.newPage({ viewport: { width: 960, height: 540 } }); const errs = []; page.on('pageerror', (e) => errs.push(e.message.slice(0, 160)));
  await page.goto(`http://127.0.0.1:${srv.address().port}/${process.env.FILE ? '__cmp.html' : 'index.html'}`); await page.waitForFunction(() => window.app && window.SF2);
  const r = await page.evaluate(async ([map, rounds]) => {
    const S = SF2.Settings.data, THREE = SF2.THREE; Object.assign(S.lobby, { map: SF2.MAPS.findIndex((x) => x.id === map), rule: 'tdm', allies: 8, enemies: 8 });
    await app.startMatch(); const M = app.match; while (/count|pre|wait|freeze|load/i.test(String(M.phase))) await new Promise((ok) => setTimeout(ok, 200));
    app.state = 'playing'; M.player.hp = 1e9;
    const ups = [], laid = [];
    for (let k = 0; k < rounds; k++) {
      const bots = M.combatants.filter((c) => c.alive && c !== M.player);
      for (const c of bots) {
        const p = c.motor.pos, o = new THREE.Vector3(p.x, p.y + 1.1, p.z); let best = null;
        for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, d = new THREE.Vector3(Math.sin(a), 0, Math.cos(a)); const h = M.collision.raycastAll(o, d, 6).reduce((a, x) => (!a || x.t < a.t ? x : a), null); if (h && (!best || h.t < best.t)) best = { t: h.t, d }; }
        if (best && best.t > 0.5) c.motor.teleport(new THREE.Vector3(p.x + best.d.x * (best.t - 0.45), p.y, p.z + best.d.z * (best.t - 0.45)));
        c.die(best ? best.d : new THREE.Vector3(1, 0, 0), 2.5);
      }
      await new Promise((ok) => setTimeout(ok, 3000));
      for (const d of M.physics.dynamics) if (d.corpse && !d.removed && !d.sinking && d.age > 2.5 && d.age < 4.5 && !d.counted) { d.counted = true; const q = d.body.quaternion; ups.push(+(1 - 2 * (q.x * q.x + q.z * q.z)).toFixed(2)); laid.push(!!d.laid); }
      await new Promise((ok) => setTimeout(ok, 4000)); // respawn (3 s) before the next round
    }
    ups.sort((a, b) => b - a);
    return { map, bodies: ups.length, propped: ups.filter((u) => u > 0.45).length, laid: laid.filter(Boolean).length, top: ups.slice(0, 8) };
  }, [map, +ROUNDS]).catch((e) => ({ map, err: String(e).slice(0, 200) }));
  console.log(JSON.stringify(r), errs.length ? 'errors: ' + errs.slice(0, 3).join(' | ') : ''); await page.close();
}
await b.close(); srv.close();
