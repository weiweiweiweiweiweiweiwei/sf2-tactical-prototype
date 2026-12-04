// v68m SF2 penetration check (user 12-04 2A): from random spots on each map, level rays in random directions; per gun how many
// rays went through at least one wall / crate, what the first wall they stopped at or went through was made of, and the
// power left. No one is hit (the combatant list is emptied for the test).
//   node tools/_pen.mjs [maps=warehouse,sf2_desertcamp,sf2_tower,apex_skulltown] [rays=600]      FILE=tools/out/new.html (another build)
import { chromium } from 'playwright'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const ROOT = process.cwd(), T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.json': 'application/json', '.wasm': 'application/wasm' };
const srv = http.createServer((q, s) => { let u = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (u === '/__cmp.html' && process.env.FILE) u = '/' + process.env.FILE;
  const p = path.join(ROOT, u); if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': T[path.extname(p).toLowerCase()] || 'application/octet-stream' }); fs.createReadStream(p).pipe(s); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const [MAPS = 'warehouse,sf2_desertcamp,sf2_tower,apex_skulltown', RAYS = '600'] = process.argv.slice(2);
const b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] });
for (const map of MAPS.split(',')) {
  const page = await b.newPage({ viewport: { width: 640, height: 360 } }); const errs = []; page.on('pageerror', (e) => errs.push(e.message.slice(0, 160)));
  await page.goto(`http://127.0.0.1:${srv.address().port}/${process.env.FILE ? '__cmp.html' : 'index.html'}`); await page.waitForFunction(() => window.app && window.SF2);
  const r = await page.evaluate(async ([map, n]) => {
    const S = SF2.Settings.data, THREE = SF2.THREE; Object.assign(S.lobby, { map: SF2.MAPS.findIndex((x) => x.id === map), rule: 'tdm', allies: 2, enemies: 2 });
    await app.startMatch(); const M = app.match; while (/count|pre|wait|freeze|load/i.test(String(M.phase))) await new Promise((ok) => setTimeout(ok, 200));
    app.state = 'paused'; const keep = M.combatants; M.combatants = [];
    const spots = (M.nav && M.nav.nodes ? M.nav.nodes.map((x) => x.p) : keep.map((c) => c.motor.pos)).filter(Boolean);
    const guns = ['p226', 'm4a1', 'mp5k', 'remington870', 'm40a1', 'awp', 'cheytac_m200', 'barrett', 'mg4'].filter((g) => SF2.WEAPON_DEFS[g]);
    let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const rays = []; for (let i = 0; i < n; i++) { const p = spots[Math.floor(rnd() * spots.length)], a = rnd() * Math.PI * 2; rays.push([new THREE.Vector3(p.x, p.y + 1.2, p.z), new THREE.Vector3(Math.sin(a), (rnd() - 0.5) * 0.1, Math.cos(a)).normalize()]); }
    const first = {}; for (const [o, d] of rays) { const h = M.collision.raycastAll(o, d, 80)[0]; if (h) { const k = h.pen || h.material; first[k] = (first[k] || 0) + 1; } }
    const out = { map, spots: spots.length, first, guns: {} }, shooter = { team: 'nobody', isPlayer: false };
    for (const g of guns) {
      const def = SF2.WEAPON_DEFS[g]; let thru = 0, left = 0, walls = 0, t0 = performance.now();
      for (const [o, d] of rays) { const res = M.fireBullet(shooter, o, d, def, { pellet: 5 }); if (res.walls > 0) { thru++; left += res.left; walls += res.walls; } }
      out.guns[g] = { pen: (def.pen || []).join('/'), through: +(thru / n).toFixed(3), leftAvg: thru ? +(left / thru).toFixed(2) : 0, wallsAvg: thru ? +(walls / thru).toFixed(2) : 0, usPerShot: +((performance.now() - t0) * 1000 / n).toFixed(1) };
    }
    M.combatants = keep; return out;
  }, [map, +RAYS]).catch((e) => ({ map, err: String(e).slice(0, 300) }));
  console.log(JSON.stringify(r), errs.length ? 'errors: ' + errs.slice(0, 3).join(' | ') : ''); await page.close();
}
await b.close(); srv.close();
