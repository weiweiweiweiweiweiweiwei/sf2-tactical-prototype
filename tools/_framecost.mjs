// v68o where an Intel frame goes (user 12-04 A: 不畫地圖也要 42–45 ms): the same TDM, one GPU, vsync off, 1920×1080, resolution
// fixed; after 1.5 s of play the frame is frozen and seen from 6 soldiers' eyes, each one rendered 15 times with a 1-pixel
// readPixels after it (waits for the GPU) — the median is the frame's full cost. Then one thing at a time is taken out:
//   nomap    the map (everything def.build added)          nosold   soldiers (skinned) and their guns
//   noshad   sun shadow (castShadow off: no shadow map)     nosky    sky dome / background
//   noplight point lights (lamps, muzzle flashes)          novm     the first-person gun
//   nobloom / nosmaa / nosan (both NaN scrubs) / nograde (vignette, grain, flash) / nolevels (map look + LUT) — composer passes
//   nopost   no composer at all (straight to the canvas)   res75 / res50  render resolution × 0.75 / × 0.5
//   node tools/_framecost.mjs [maps=warehouse,sf2_desertcamp,apex_skulltown] [intel|nvidia] [presets=high,medium,low]   FILE= another build   ONLY=nomap,... only those
import { chromium } from 'playwright'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const ROOT = process.cwd(), T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.json': 'application/json', '.ktx2': 'application/octet-stream', '.wasm': 'application/wasm' };
const srv = http.createServer((q, s) => { let u = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (u === '/__cmp.html' && process.env.FILE) u = '/' + process.env.FILE; const p = path.join(ROOT, u); if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': T[path.extname(p).toLowerCase()] || 'application/octet-stream' }); fs.createReadStream(p).pipe(s); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const [MAPS = 'warehouse,sf2_desertcamp,apex_skulltown', GPU = 'intel', PRESETS = 'high,medium,low'] = process.argv.slice(2);
let m = null;
for (let k = 0; k < 4 && !m; k++) {
  const pr = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] }), pg = await pr.newPage();
  await pg.goto('chrome://gpu').catch(() => {}); await pg.waitForTimeout(2500 + k * 1500);
  const txt = await pg.evaluate(() => { const iv = document.querySelector('info-view'); return iv && iv.shadowRoot ? iv.shadowRoot.textContent : ''; }); await pr.close();
  m = new RegExp(String.raw`VENDOR= 0x${GPU === 'intel' ? '8086' : '10de'}[^\n]*?LUID=\{(\d+),(\d+)\}`).exec(txt);
}
if (!m) { console.log('GPU not found'); process.exit(1); }
const OPT = { channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit', `--use-adapter-luid=${m[1]},${m[2]}`] };
const out = [];
for (const map of MAPS.split(',')) for (const preset of PRESETS.split(',')) {
  const b = await chromium.launch(OPT), page = await b.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  await page.addInitScript(() => { let a = 7; Math.random = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; });
  page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 160)));
  await page.goto(`http://127.0.0.1:${srv.address().port}/${process.env.FILE ? '__cmp.html' : 'index.html'}`); await page.waitForFunction(() => window.app && window.SF2);
  const r = await page.evaluate(async ([map, preset, only]) => {
    const S = SF2.Settings.data, THREE = SF2.THREE; S.quality = preset;
    const idx = SF2.MAPS.findIndex((x) => x.id === map); if (idx < 0) return { err: 'no map ' + map };
    Object.assign(S.lobby, { map: idx, rule: 'tdm', allies: 8, enemies: 8 });
    const def = SF2.MAPS[idx], ob = def.build, mapRoots = new Set(); let on = false;
    def.build = function (...x) { on = true; return ob.apply(this, x); };
    const oadd = THREE.Object3D.prototype.add;
    THREE.Object3D.prototype.add = function (...objs) { if (this.isScene && on) for (const o of objs) { if (o.isHemisphereLight) on = false; else mapRoots.add(o); } return oadd.apply(this, objs); };
    await app.startMatch(); def.build = ob; THREE.Object3D.prototype.add = oadd;
    const M = app.match, P = M.player, post = app.post, R = post.r, gl = R.getContext(), px = new Uint8Array(4), cam = M.camera;
    while (/count|pre|wait|freeze|load/i.test(String(M.phase))) await new Promise((ok) => setTimeout(ok, 200));
    app.state = 'playing'; post.scale = 0; post.setScale(1); post.setScale = () => {};
    await new Promise((ok) => setTimeout(ok, 1500)); app.state = 'paused'; await new Promise((ok) => setTimeout(ok, 300));
    const views = M.combatants.filter((c) => c.alive && c !== P).slice(0, 6).map((c) => ({ p: c.motor.pos.clone(), yaw: c.yaw || 0 }));
    let vm = true;
    const time = () => { const all = [];
      for (const v of views) { cam.position.set(v.p.x, v.p.y + 1.5, v.p.z); cam.rotation.set(-0.05, v.yaw, 0); cam.updateMatrixWorld(true); if (M.followShadow) M.followShadow();
        for (let i = 0; i < 3; i++) { post.render(0, vm); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
        for (let i = 0; i < 15; i++) { const a = performance.now(); post.render(0, vm); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); all.push(performance.now() - a); } }
      all.sort((x, y) => x - y); return +all[all.length >> 1].toFixed(1); };
    const info = () => { R.info.autoReset = false; R.info.reset(); post.render(0, vm); const o = { calls: R.info.render.calls, ktris: Math.round(R.info.render.triangles / 1000) }; R.info.autoReset = true; return o; };
    const res = { size: R.domElement.width + 'x' + R.domElement.height, base: time(), ...info() };
    const hide = (list) => { const v = list.map((o) => o.visible); list.forEach((o) => (o.visible = false)); return () => list.forEach((o, i) => (o.visible = v[i])); };
    const mapObjs = [...mapRoots];
    const sold = M.scene.children.filter((o) => { let s = false; o.traverse((x) => { if (x.isSkinnedMesh) s = true; }); return s; });
    const sky = []; M.scene.traverse((o) => { if (o.isMesh && o.material && o.material.uniforms && (o.material.uniforms.sunPosition || o.material.uniforms.turbidity)) sky.push(o); });
    const plights = []; M.scene.traverse((o) => { if (o.isPointLight && o.visible) plights.push(o); });
    const run = (name, on, off) => { if (only && !only.includes(name)) return; on(); res[name] = time(); off(); }; // (ONLY=nomap,nosold: just those)
    let u; run('nomap', () => (u = hide(mapObjs)), () => u());
    run('nosold', () => (u = hide(sold)), () => u());
    const sun = M.sun; if (sun && sun.castShadow) run('noshad', () => (sun.castShadow = false), () => (sun.castShadow = true));
    const bg = M.scene.background; run('nosky', () => { u = hide(sky); M.scene.background = null; }, () => { u(); M.scene.background = bg; });
    if (plights.length) run('noplight', () => (u = hide(plights)), () => u()); res.plights = plights.length;
    run('novm', () => (vm = false), () => (vm = true));
    const C = post.composer;
    if (C) {
      const P = C.passes, pass = (p, name) => { if (p) run(name, () => (p.enabled = false), () => (p.enabled = true)); };
      pass(post.bloom, 'nobloom'); pass(P.find((p) => p.constructor.name.includes('SMAA') || (p.edgesRT && p.weightsRT)), 'nosmaa');
      const san = P.filter((p) => p.mat && /isnan/.test(p.mat.fragmentShader)); run('nosan', () => san.forEach((p) => (p.enabled = false)), () => san.forEach((p) => (p.enabled = true)));
      pass(post.grade, 'nograde'); pass(post.film, 'nolevels');
      run('nopost', () => (post.composer = null), () => (post.composer = C));
      res.passes = P.filter((p) => p.enabled).map((p) => p.constructor.name).join(' ');
    }
    const pr0 = R.getPixelRatio(), setPr = (k) => { R.setPixelRatio(pr0 * k); R.setSize(innerWidth, innerHeight); if (C) { C.setPixelRatio(R.getPixelRatio()); C.setSize(innerWidth, innerHeight); } };
    run('res75', () => setPr(0.75), () => setPr(1)); run('res50', () => setPr(0.5), () => setPr(1));
    res.base2 = time();
    return { map, preset, gpu: app.gpuShort, ...res };
  }, [map, preset, process.env.ONLY ? process.env.ONLY.split(',') : null]).catch((e) => ({ map, preset, err: String(e).slice(0, 200) }));
  console.log(JSON.stringify(r)); out.push(r); await b.close();
}
const keys = ['base', 'nomap', 'nosold', 'noshad', 'nosky', 'noplight', 'novm', 'nobloom', 'nosmaa', 'nosan', 'nograde', 'nolevels', 'nopost', 'res75', 'res50', 'base2'];
console.log('\nmap              preset size       calls ktri | ' + keys.map((k) => k.padStart(8)).join(''));
for (const r of out) if (!r.err) console.log(r.map.padEnd(16), r.preset.padEnd(6), String(r.size).padEnd(10), String(r.calls).padStart(5), String(r.ktris).padStart(5), '|', keys.map((k) => String(r[k] ?? '-').padStart(8)).join(''));
srv.close();
