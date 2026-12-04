// v68n the SF2 atlas (user 12-04 3B: 外觀不變): the same views of a map from two builds — A = index.html (or OLD=file), B = FILE — the
// same seeded spawns; per view the mean / 99th-percentile / max per-channel difference and the pixels off by more than 8/255, then
// tools/out/atlasshot_<map>.png (left A, middle B, right the difference ×8). Also the frozen frame's cost in each build (render +
// 1-pixel readPixels, median) and its draw calls.
//   FILE=tools/out/atlas.html [DEF='{"atlasCell":32}' (B only)] node tools/_atlasshot.mjs [maps=sf2_desertcamp,sf2_tower] [nvidia|intel]
// eye = mean of the 4 eye-level views' medians, over = the overviews', pv = each view's median (ms)
import { chromium } from 'playwright'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const ROOT = process.cwd(), T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.json': 'application/json', '.wasm': 'application/wasm' };
const srv = http.createServer((q, s) => { let u = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (u === '/__a.html' && process.env.OLD) u = '/' + process.env.OLD; if (u === '/__b.html') u = '/' + process.env.FILE;
  const p = path.join(ROOT, u); if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': T[path.extname(p).toLowerCase()] || 'application/octet-stream' }); fs.createReadStream(p).pipe(s); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
if (!process.env.FILE) { console.log('FILE= the build to compare'); process.exit(1); }
const [MAPS = 'sf2_desertcamp,sf2_tower', GPU = 'nvidia'] = process.argv.slice(2);
let m = null;
for (let k = 0; k < 4 && !m; k++) {
  const pr = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] }), pg = await pr.newPage();
  await pg.goto('chrome://gpu').catch(() => {}); await pg.waitForTimeout(2500 + k * 1500);
  const txt = await pg.evaluate(() => { const iv = document.querySelector('info-view'); return iv && iv.shadowRoot ? iv.shadowRoot.textContent : ''; }); await pr.close();
  m = new RegExp(String.raw`VENDOR= 0x${GPU === 'intel' ? '8086' : '10de'}[^\n]*?LUID=\{(\d+),(\d+)\}`).exec(txt);
}
if (!m) { console.log('GPU not found'); process.exit(1); }
const OPT = { channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit', `--use-adapter-luid=${m[1]},${m[2]}`] };
const SEED = +(process.env.SEED || 7);
async function grab(file, map, defx = null) {
  const b = await chromium.launch(OPT), page = await b.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 }), errs = [];
  page.on('pageerror', (e) => errs.push(e.message.slice(0, 160))); page.on('console', (c) => { if (c.type() === 'error') errs.push(c.text().slice(0, 200)); });
  await page.addInitScript((seed) => { let a = seed >>> 0; Math.random = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }, SEED);
  await page.goto(`http://127.0.0.1:${srv.address().port}/${file}`); await page.waitForFunction(() => window.app && window.SF2);
  const r = await page.evaluate(async ([map, defx]) => {
    const S = SF2.Settings.data, THREE = SF2.THREE; S.quality = 'high';
    const idx = SF2.MAPS.findIndex((x) => x.id === map), def = SF2.MAPS[idx]; if (defx) Object.assign(def, defx); Object.assign(S.lobby, { map: idx, rule: 'tdm', allies: 4, enemies: 4 });
    await app.startMatch(); const M = app.match; while (/count|pre|wait|freeze|load/i.test(String(M.phase))) await new Promise((ok) => setTimeout(ok, 200));
    app.state = 'playing'; await new Promise((ok) => setTimeout(ok, 1500)); app.state = 'paused'; await new Promise((ok) => setTimeout(ok, 300));
    app.post.scale = 0; app.post.setScale(1); app.post.setScale = () => {}; // (scale 0 first: setScale skips a change under 0.02 — a 0.98 stayed)
    for (const o of M.scene.children) { let sk = o === M._warm || o.isSprite; o.traverse((x) => { if (x.isSkinnedMesh) sk = true; }); if (sk) o.visible = false; } // (soldiers stand wherever their 1.5 s took them: the map only)
    if (M.weapons && M.weapons.scene) M.weapons.scene.visible = false;
    const post = app.post, R = post.r, gl = R.getContext(), px = new Uint8Array(4), cam = M.camera;
    const sp = (t) => { const r = def.spawnPoints ? def.spawnPoints(t, M) : null; return (r && (r.pts || r)) || []; };
    const views = [...sp('alpha').slice(0, 2), ...sp('bravo').slice(0, 2)].map((p, i) => ({ p: new THREE.Vector3(p.x, p.y + 1.6, p.z), yaw: i * 1.7 + 0.4, pitch: -0.08 }));
    if (def.shot) views.push({ p: new THREE.Vector3(...def.shot.pos), t: new THREE.Vector3(...def.shot.target) });
    if (def.thumb) views.push({ p: new THREE.Vector3(...def.thumb.pos), t: new THREE.Vector3(...def.thumb.target) });
    const look = (v) => { cam.position.copy(v.p); if (v.t) cam.lookAt(v.t); else cam.rotation.set(v.pitch, v.yaw, 0); cam.updateMatrixWorld(true); if (M.followShadow) M.followShadow(); R.shadowMap.needsUpdate = true; for (const mc of (M.builder && M.builder.mechs) || []) if ('cullT' in mc) { mc.cullT = 0; mc.render(0); } }; // (v68o Apex: its streaming culls by the camera's distance) // (the sun's shadow box follows the camera: here, not the player)
    const shots = []; let calls = 0;
    for (const v of views) { look(v); for (let i = 0; i < 3; i++) post.render(0, true); shots.push(R.domElement.toDataURL('image/png')); }
    const t = [], tc = [], pv = []; R.info.autoReset = false;
    for (const v of views) { look(v); for (let i = 0; i < 3; i++) { post.render(0, true); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
      for (let i = 0; i < 20; i++) { R.info.reset(); const a = performance.now(); post.render(0, true); const c = performance.now(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); t.push(performance.now() - a); tc.push(c - a); calls += R.info.render.calls; }
      const tv = t.slice(-20).sort((a, b) => a - b); pv.push(+tv[10].toFixed(2)); }
    R.info.autoReset = true; t.sort((a, b) => a - b); tc.sort((a, b) => a - b);
    const at = (def._s2 && def._s2.atlas) || (window.__triMap && window.__triMap.atlas && { stats: window.__triMap.atlas }), avg = (a) => a.length ? +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2) : 0, ne = Math.min(4, pv.length);
    let mats = new Set(), meshes = 0; M.scene.traverse((o) => { if (o.isMesh && (/ ×\d+/.test(o.name) || o.isInstancedMesh || o.isBatchedMesh || (def._tri && o.parent === M.scene && !o.isSkinnedMesh))) { meshes++; for (const x of [].concat(o.material)) mats.add(x); } });
    return { size: R.domElement.width + 'x' + R.domElement.height + '@' + R.getPixelRatio().toFixed(3) + ' s' + app.post.scale, shots, ms: +t[t.length >> 1].toFixed(2), eye: avg(pv.slice(0, ne)), over: avg(pv.slice(ne)), pv, cpu: +tc[tc.length >> 1].toFixed(2), calls: Math.round(calls / t.length), meshes, mats: mats.size, atlas: at ? at.stats : null, heap: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : 0 };
  }, [map, defx]);
  await b.close(); return { ...r, errs };
}
for (const map of MAPS.split(',')) {
  const A = await grab(process.env.OLD ? '__a.html' : 'index.html', map), B = await grab('__b.html', map, process.env.DEF ? JSON.parse(process.env.DEF) : null);
  // the difference, in a page: per view mean / p99 / max per channel, share of pixels off by > 8
  const b = await chromium.launch({ channel: 'chrome' }), pg = await b.newPage({ viewport: { width: 1920, height: 360 * A.shots.length } });
  const html = `<body style="margin:0;background:#000">${A.shots.map((a, i) => `<div style="display:flex"><img src="${a}" width="640" height="360"><img src="${B.shots[i]}" width="640" height="360"><canvas id="d${i}" width="640" height="360"></canvas></div>`).join('')}</body>`;
  await pg.setContent(html); await pg.waitForTimeout(500);
  const diff = await pg.evaluate(async (n) => {
    const out = [];
    for (let i = 0; i < n; i++) {
      const imgs = document.querySelectorAll('div')[i].querySelectorAll('img'), c = document.createElement('canvas'); c.width = 1280; c.height = 720; const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(imgs[0], 0, 0); const a = g.getImageData(0, 0, 1280, 720).data; g.drawImage(imgs[1], 0, 0); const bb = g.getImageData(0, 0, 1280, 720).data;
      const hist = new Uint32Array(256), d = new ImageData(1280, 720); let sum = 0, mx = 0, off = 0;
      for (let k = 0; k < a.length; k += 4) { let m = 0; for (let ch = 0; ch < 3; ch++) { const e = Math.abs(a[k + ch] - bb[k + ch]); sum += e; m = Math.max(m, e); d.data[k + ch] = Math.min(255, e * 8); } d.data[k + 3] = 255; hist[m]++; mx = Math.max(mx, m); if (m > 8) off++; }
      let acc = 0, p99 = 0; const N = a.length / 4; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= N * 0.99) { p99 = v; break; } }
      const dc = document.getElementById('d' + i), dg = dc.getContext('2d'), tmp = document.createElement('canvas'); tmp.width = 1280; tmp.height = 720; tmp.getContext('2d').putImageData(d, 0, 0); dg.drawImage(tmp, 0, 0, 640, 360);
      out.push({ mean: +(sum / (N * 3)).toFixed(2), p99, max: mx, offPct: +(100 * off / N).toFixed(2) });
    }
    return out;
  }, A.shots.length);
  await pg.screenshot({ path: `tools/out/atlasshot_${map}.png` }); await b.close();
  delete A.shots; delete B.shots;
  console.log(map, JSON.stringify({ A, B, diff }));
}
srv.close();
