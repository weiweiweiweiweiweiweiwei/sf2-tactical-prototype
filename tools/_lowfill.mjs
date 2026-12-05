// v68s the low preset's ambient fill, measured per map (user 12-05 3A). The low preset drops the world IBL and lights the shadowed side
// with one uniform AmbientLight (15_postfx); its strength was a formula matched in 09-25 to the high look of that time, and the high look
// got brighter in v65z (the IBL strength stopped being scaled) — the warehouse on low came out at about half the brightness of high.
// Per map: the high preset's mean brightness from the same views (2 per base, the map's shot and thumb; soldiers and the gun hidden),
// then on the low preset the fill swept over FILLS and the value whose mean brightness equals high's (interpolated) printed.
//   node tools/_lowfill.mjs [maps=all]  FILE= (another build)     → LOW_FILL table (paste into src/15_postfx.js) + tools/out/lowfill.json
import { chromium } from 'playwright'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const ROOT = process.cwd(), T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.json': 'application/json', '.ktx2': 'application/octet-stream', '.wasm': 'application/wasm' };
const srv = http.createServer((q, s) => { let u = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (u === '/__l.html') u = '/' + (process.env.FILE || 'index.html');
  const p = path.join(ROOT, u); if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': T[path.extname(p).toLowerCase()] || 'application/octet-stream' }); fs.createReadStream(p).pipe(s); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
setTimeout(() => { console.log('timeout'); process.exit(2); }, 3600e3);
const FILLS = [0, 0.15, 0.3, 0.45, 0.6, 0.8, 1.0, 1.25, 1.5, 1.8, 2.2, 2.7, 3.3, 4.0, 5.0, 6.0];
const b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
let MAPS = process.argv[2] || 'all';
if (MAPS === 'all') { const p0 = await b.newPage(); await p0.goto(`http://127.0.0.1:${srv.address().port}/__l.html`); await p0.waitForFunction(() => window.app && window.SF2); MAPS = (await p0.evaluate(() => SF2.MAPS.map((x) => x.id))).join(','); await p0.close(); }
async function run(map, Q, views, fills) {
  const page = await b.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 }), errs = [];
  page.on('pageerror', (e) => errs.push(e.message.slice(0, 160)));
  await page.addInitScript(() => { let a = 7; Math.random = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; });
  await page.goto(`http://127.0.0.1:${srv.address().port}/__l.html`); await page.waitForFunction(() => window.app && window.SF2);
  const r = await page.evaluate(async ([map, Q, views, fills]) => {
    const S = SF2.Settings.data, THREE = SF2.THREE; S.quality = Q;
    const idx = SF2.MAPS.findIndex((x) => x.id === map), def = SF2.MAPS[idx]; Object.assign(S.lobby, { map: idx, rule: 'tdm', pm: 'ai_tdm', allies: 2, enemies: 2 });
    await app.startMatch(); const M = app.match; if (!M) return { err: 'no match' };
    while (/count|pre|wait|freeze|load/i.test(String(M.phase))) await new Promise((ok) => setTimeout(ok, 200));
    app.state = 'playing'; await new Promise((ok) => setTimeout(ok, 1200)); app.state = 'paused'; await new Promise((ok) => setTimeout(ok, 300));
    app.post.scale = 0; app.post.setScale(1); app.post.setScale = () => {};
    for (const o of M.scene.children) { let sk = o === M._warm || o.isSprite; o.traverse((x) => { if (x.isSkinnedMesh) sk = true; }); if (sk) o.visible = false; }
    if (M.weapons && M.weapons.scene) M.weapons.scene.visible = false;
    const post = app.post, R = post.r, cam = M.camera;
    if (!views) {
      const P = [...M.spawns.alpha.pts.slice(0, 2), ...M.spawns.bravo.pts.slice(0, 2)];
      views = P.map((p, i) => ({ p: [p.x, p.y + 1.6, p.z], yaw: i * 1.7 + 0.4 }));
      for (const v of [def.shot, def.thumb]) if (v) views.push({ p: v.pos, t: v.target });
    }
    const c2 = document.createElement('canvas'); c2.width = 160; c2.height = 90; const g2 = c2.getContext('2d', { willReadFrequently: true });
    const lumOf = (v) => {
      cam.position.set(...v.p); if (v.t) cam.lookAt(new THREE.Vector3(...v.t)); else cam.rotation.set(-0.06, v.yaw, 0); cam.updateMatrixWorld(true);
      if (M.followShadow) M.followShadow(); R.shadowMap.needsUpdate = true; for (const mc of (M.builder && M.builder.mechs) || []) if ('cullT' in mc) { mc.cullT = 0; mc.render(0); }
      for (let i = 0; i < 3; i++) post.render(0, false);
      g2.drawImage(R.domElement, 0, 0, 160, 90); const d = g2.getImageData(0, 0, 160, 90).data; let s = 0; for (let k = 0; k < d.length; k += 4) s += 0.2126 * d[k] + 0.7152 * d[k + 1] + 0.0722 * d[k + 2]; return s / (d.length / 4);
    };
    const mean = () => views.reduce((a, v) => a + lumOf(v), 0) / views.length;
    if (!fills) return { views, lum: mean() };
    const cur = M.ambFill ? M.ambFill.intensity : null, curve = [];
    for (const f of fills) { M.ambFill.intensity = f; curve.push(+mean().toFixed(2)); }
    M.ambFill.intensity = cur; const now = +mean().toFixed(2);
    return { cur, curve, now };
  }, [map, Q, views, fills]);
  await page.close(); return { ...r, errs };
}
const out = {};
for (const map of MAPS.split(',')) {
  const H = await run(map, 'high'); if (H.err) { console.log(map, H.err, H.errs); continue; }
  const L = await run(map, 'low', H.views, FILLS); if (L.err || L.cur === null) { console.log(map, 'low', L.err || 'no ambient fill', L.errs); continue; }
  // the fill whose brightness equals high's: interpolated on the (rising) curve
  let f = null; const c = L.curve, target = H.lum;
  if (target <= c[0]) f = 0; else for (let i = 1; i < c.length; i++) if (c[i] >= target) { f = FILLS[i - 1] + (FILLS[i] - FILLS[i - 1]) * (target - c[i - 1]) / Math.max(1e-6, c[i] - c[i - 1]); break; }
  if (f === null) f = FILLS[FILLS.length - 1];
  out[map] = { high: +H.lum.toFixed(1), lowNow: L.now, cur: +L.cur.toFixed(2), fill: +f.toFixed(2), curve: c };
  console.log(map, JSON.stringify(out[map]), [...H.errs, ...L.errs].slice(0, 2).join(' | '));
}
fs.writeFileSync('tools/out/lowfill.json', JSON.stringify(out, null, 1));
console.log('\nconst LOW_FILL = { ' + Object.entries(out).map(([k, v]) => `${k}: ${v.fill}`).join(', ') + ' };');
await b.close(); srv.close(); process.exit(0);
