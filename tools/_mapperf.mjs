// v68l why the detailed maps lag (user 12-04 item 5): the same solo TDM on each map, one GPU, vsync off, resolution fixed at 1.
// Part 1, live (SEC s, everyone kept alive, the player shooting the nearest enemy): frames DRAWN a second (v68o; raf = animation
// frames, which a busy GPU skips up to 3 in 4 of — before v68o the FPS here was those), drawn frame ms p50 / p95 / p99, over 33 ms,
// the CPU split per frame (tick = sim + ai + fx + hud, render = three.js submit), draw calls and triangles.
// Part 2, frozen: from 6 soldiers' eyes, one frame rendered N times with a 1-pixel readPixels after each (waits for the GPU):
// cpu = the render() call itself, all = render + GPU finish. Then the map (everything def.build put in the scene) is changed:
//   nomap   map hidden (only soldiers, sky, effects) — the most any simplification could win
//   flat    map kept, every map material swapped for one plain MeshLambertMaterial (no textures, no PBR) — shading vs geometry
//   noshad  map casts no sun shadow (the shadow map is redrawn every frame)
//   half    every second map mesh hidden — half the draw calls / triangles
//   lam     every map material a MeshLambertMaterial with only its colour texture · nonorm  the real materials minus normal / roughness / AO maps
//   node tools/_mapperf.mjs [maps=warehouse,ryokan,skycity,sf2_desertcamp,…] [nvidia|intel] [seconds=20] [allies=8] [enemies=8]      FILE=tools/out/x.html (another build)  SEED=n (Math.random seeded: the same spawns for both)  DEF='{"atlasCell":128}' (def fields)  NOPACE=1 (GpuPacer off)  QUALITY=low
import { chromium } from 'playwright'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const ROOT = process.cwd(), T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.json': 'application/json', '.ktx2': 'application/octet-stream', '.wasm': 'application/wasm' };
const srv = http.createServer((q, s) => { let u = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (u === '/__cmp.html' && process.env.FILE) u = '/' + process.env.FILE; const p = path.join(ROOT, u); if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': T[path.extname(p).toLowerCase()] || 'application/octet-stream' }); fs.createReadStream(p).pipe(s); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const [MAPS = 'warehouse,ryokan,skycity,sf2_desertcamp,sf2_tower,apex_skulltown,apex_full,apex_thunderdome', GPU = 'nvidia', SEC = '20', AL = '8', EN = '8'] = process.argv.slice(2);
let m = null;
for (let k = 0; k < 4 && !m; k++) {
  const pr = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] }), pg = await pr.newPage();
  await pg.goto('chrome://gpu').catch(() => {}); await pg.waitForTimeout(2500 + k * 1500);
  const txt = await pg.evaluate(() => { const iv = document.querySelector('info-view'); return iv && iv.shadowRoot ? iv.shadowRoot.textContent : ''; }); await pr.close();
  m = new RegExp(String.raw`VENDOR= 0x${GPU === 'intel' ? '8086' : '10de'}[^\n]*?LUID=\{(\d+),(\d+)\}`).exec(txt);
}
if (!m) { console.log('GPU not found'); process.exit(1); }
const OPT = { channel: 'chrome', headless: !process.env.HEADED, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit', '--autoplay-policy=no-user-gesture-required', `--use-adapter-luid=${m[1]},${m[2]}`] };
const rows = [];
for (const map of MAPS.split(',')) {
  const b = await chromium.launch(OPT), page = await b.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  if (process.env.NOPACE) await page.addInitScript(() => { window.__noPace = true; }); // (v68o uncapped, the GpuPacer's skips are an artefact: no vsync makes the GPU 'behind' at any FPS — NOPACE=1 measures what the GPU can draw)
  if (process.env.SEED) await page.addInitScript((seed) => { let a = seed >>> 0; Math.random = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }, +process.env.SEED); // (v68m the same spawns / fight for two builds)
  page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 160)));
  await page.goto(`http://127.0.0.1:${srv.address().port}/${process.env.FILE ? '__cmp.html' : 'index.html'}`); await page.waitForFunction(() => window.app && window.SF2);
  const r = await page.evaluate(async ([map, sec, al, en, DEFX, QQ]) => {
    const S = SF2.Settings.data, THREE = SF2.THREE; S.quality = QQ || 'high'; // (QUALITY=low: the preset an integrated GPU starts on)
    const idx = SF2.MAPS.findIndex((x) => x.id === map); if (idx < 0) return { err: 'no map ' + map };
    Object.assign(S.lobby, { map: idx, rule: 'tdm', allies: +al, enemies: +en });
    // tag what the map build puts in the scene: from def.build until the lighting (the first HemisphereLight) is added
    const def = SF2.MAPS[idx], ob = def.build, mapRoots = new Set(); let on = false; if (DEFX) Object.assign(def, DEFX);
    def.build = function (...x) { on = true; return ob.apply(this, x); };
    const oadd = THREE.Object3D.prototype.add;
    THREE.Object3D.prototype.add = function (...objs) { if (this.isScene && on) for (const o of objs) { if (o.isHemisphereLight) on = false; else mapRoots.add(o); } return oadd.apply(this, objs); };
    const tl0 = performance.now(); await app.startMatch(); const load = Math.round(performance.now() - tl0);
    def.build = ob; THREE.Object3D.prototype.add = oadd;
    const M = app.match, P = M.player, R = app.post.r, E = new THREE.Vector3(), VV = new THREE.Vector3();
    while (/count|pre|wait|freeze|load/i.test(String(M.phase))) await new Promise((ok) => setTimeout(ok, 200));
    app.state = 'playing'; app.post.scale = 0; app.post.setScale(1); app.post.setScale = () => {}; // (scale 0 first: setScale skips a change under 0.02)
    // CPU split: every FrameProfiler.add summed per frame
    const sum = {}; const PR = M.prof; if (PR) { const oa = PR.add.bind(PR); PR.add = (k, ms) => { sum[k] = (sum[k] || 0) + ms; return oa(k, ms); }; }
    const dts = []; let calls = 0, tris = 0, n = 0; R.info.autoReset = false;
    // v68o frames DRAWN, not animation frames: a busy GPU makes the app skip up to 3 refreshes in 4 (17_app GpuPacer) — Intel's 'FPS' was
    // up to 4× the frames it drew (and its draw calls a frame diluted as much)
    const pr0 = app.post.render, ddt = []; let drawn = 0, lastD = 0; app.post.render = function (...a) { const t = performance.now(); if (lastD) ddt.push(t - lastD); lastD = t; drawn++; return pr0.apply(this, a); };
    await new Promise((ok) => setTimeout(ok, 1500)); // let the first second's compiles pass
    const t0 = performance.now(); let last = t0; for (const k in sum) delete sum[k];
    await new Promise((ok) => { const f = (now) => { const dt = now - last; last = now; dts.push(dt); n++;
      calls += R.info.render.calls; tris += R.info.render.triangles; R.info.reset();
      for (const c of M.combatants) if (c.alive) c.hp = 1000;
      if (P.alive) { P.eyePos(E); let best = null, bd = 1e9; for (const c of M.combatants) if (c !== P && c.alive && c.team !== P.team) { const d = c.motor.pos.distanceTo(E); if (d < bd) { bd = d; best = c; } }
        if (best) { VV.copy(best.motor.pos); VV.y += 1.2; VV.sub(E); P.yaw = Math.atan2(-VV.x, -VV.z); P.pitch = Math.atan2(VV.y, Math.hypot(VV.x, VV.z)); } app.input.buttons[0] = true; }
      if (now - t0 < sec * 1000) requestAnimationFrame(f); else ok(); }; requestAnimationFrame(f); });
    app.input.buttons[0] = false; R.info.autoReset = true; app.post.render = pr0;
    const sd = [...ddt].sort((a, b) => a - b), q = (p) => +sd[Math.min(sd.length - 1, Math.floor(sd.length * p))].toFixed(1);
    const cpu = {}; for (const [k, v] of Object.entries(sum)) if (k !== 'steps') cpu[k] = +(v / Math.max(1, drawn)).toFixed(2); // (per drawn frame: a skipped one runs no tick)
    const live = { fps: Math.round(drawn / sec), raf: Math.round(n / sec), p50: q(0.5), p95: q(0.95), p99: q(0.99), max: +sd[sd.length - 1].toFixed(0), over33: ddt.filter((d) => d > 33.4).length, calls: Math.round(calls / Math.max(1, drawn)), ktris: Math.round(tris / Math.max(1, drawn) / 1000), cpu };
    // ---- part 2: frozen, 6 soldier viewpoints ----
    app.state = 'paused'; await new Promise((ok) => setTimeout(ok, 300));
    const post = app.post, gl = R.getContext(), px = new Uint8Array(4), cam = M.camera;
    const mapMeshes = []; for (const o of mapRoots) o.traverse((x) => { if ((x.isMesh || x.isInstancedMesh) && x.visible) mapMeshes.push(x); });
    let mtris = 0; for (const x of mapMeshes) { const g = x.geometry; mtris += (g.index ? g.index.count : g.attributes.position.count) / 3 * (x.isInstancedMesh ? x.count : 1); }
    const views = M.combatants.filter((c) => c.alive && c !== P).slice(0, 6).map((c) => ({ p: c.motor.pos.clone(), yaw: c.yaw || 0 }));
    const time = (nn = 24) => { const cpuT = [], allT = [];
      for (const v of views) { cam.position.set(v.p.x, v.p.y + 1.5, v.p.z); cam.rotation.set(-0.05, v.yaw, 0); cam.updateMatrixWorld(true);
        for (let i = 0; i < 3; i++) { post.render(0, true); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
        for (let i = 0; i < nn; i++) { const a = performance.now(); post.render(0, true); const bb = performance.now(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); const c = performance.now(); cpuT.push(bb - a); allT.push(c - a); } }
      const med = (t) => { t.sort((x, y) => x - y); return +t[t.length >> 1].toFixed(2); };
      R.info.autoReset = false; let dc = 0, tr = 0; for (const v of views) { cam.position.set(v.p.x, v.p.y + 1.5, v.p.z); cam.rotation.set(-0.05, v.yaw, 0); cam.updateMatrixWorld(true); R.info.reset(); post.render(0, true); dc += R.info.render.calls; tr += R.info.render.triangles; } R.info.autoReset = true;
      return { cpu: med(cpuT), all: med(allT), calls: Math.round(dc / views.length), ktris: Math.round(tr / views.length / 1000) }; };
    const frozen = { base: time() };
    mapMeshes.forEach((x) => (x.visible = false)); frozen.nomap = time(); mapMeshes.forEach((x) => (x.visible = true));
    const flat = new THREE.MeshLambertMaterial({ color: 0x9a9080 }), saved = mapMeshes.map((x) => x.material);
    mapMeshes.forEach((x) => (x.material = Array.isArray(x.material) ? x.material.map(() => flat) : flat)); frozen.flat = time(); mapMeshes.forEach((x, i) => (x.material = saved[i]));
    const cs = mapMeshes.map((x) => x.castShadow); mapMeshes.forEach((x) => (x.castShadow = false)); frozen.noshad = time(); mapMeshes.forEach((x, i) => (x.castShadow = cs[i]));
    mapMeshes.forEach((x, i) => { if (i % 2) x.visible = false; }); frozen.half = time(); mapMeshes.forEach((x) => (x.visible = true));
    // lam: every map material as a MeshLambertMaterial with only its colour texture (no normal / roughness maps, no PBR, no bake) —
    // what a cheap 'textured blockout' shades like; nonorm: the real materials without normal / roughness / metalness / AO maps
    const mats0 = new Set(mapMeshes.flatMap((x) => [].concat(x.material)).filter(Boolean)), kinds = {}; for (const mt of mats0) kinds[mt.type] = (kinds[mt.type] || 0) + 1;
    const lamOf = new Map(), toLam = (mt) => { if (!mt) return mt; if (!lamOf.has(mt)) lamOf.set(mt, new THREE.MeshLambertMaterial({ map: mt.map || null, color: mt.color ? mt.color.clone() : 0xffffff, side: mt.side, transparent: mt.transparent, alphaTest: mt.alphaTest || 0, opacity: mt.opacity ?? 1 })); return lamOf.get(mt); };
    mapMeshes.forEach((x) => (x.material = Array.isArray(x.material) ? x.material.map(toLam) : toLam(x.material))); frozen.lam = time(); mapMeshes.forEach((x, i) => (x.material = saved[i]));
    const kill = ['normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'bumpMap'], keep = [];
    for (const mt of mats0) { const o = {}; for (const k of kill) if (mt[k]) { o[k] = mt[k]; mt[k] = null; } if (Object.keys(o).length) { keep.push([mt, o]); mt.needsUpdate = true; } }
    frozen.nonorm = time(); frozen.nonormN = keep.length; for (const [mt, o] of keep) { Object.assign(mt, o); mt.needsUpdate = true; }
    frozen.base2 = time();
    const geos = new Set(mapMeshes.map((x) => x.geometry));
    return { map, load, live, frozen, mapMeshes: mapMeshes.length, mapKtris: Math.round(mtris / 1000), geos: geos.size, mats: mats0.size, kinds, preset: S.quality, gpu: app.gpuShort };
  }, [map, +SEC, AL, EN, process.env.DEF ? JSON.parse(process.env.DEF) : null, process.env.QUALITY || null]).catch((e) => ({ map, err: String(e).slice(0, 200) }));
  console.log(JSON.stringify(r)); rows.push(r); await b.close();
}
console.log('\nmap               load s | live fps (raf) p50 p95 p99 >33ms calls ktri | cpu tick ai sim render | frozen cpu/all ms: base   nomap   flat   noshad  half    lam     nonorm  base2 | map meshes ktri mats');
for (const r of rows) { if (r.err) { console.log(r.map, r.err); continue; } const L = r.live, F = r.frozen, c = L.cpu, f = (x) => `${x.cpu}/${x.all}`.padEnd(11);
  console.log(`${r.map.padEnd(17)} ${(r.load / 1000).toFixed(1).padStart(5)} | ${String(L.fps).padStart(4)} (${String(L.raf).padStart(3)}) ${String(L.p50).padStart(5)} ${String(L.p95).padStart(5)} ${String(L.p99).padStart(5)} ${String(L.over33).padStart(4)} ${String(L.calls).padStart(5)} ${String(L.ktris).padStart(5)} | ${[c.tick, c.ai, c.sim, c.render].map((x) => String(x ?? '-').padStart(5)).join(' ')} | ${f(F.base)}${f(F.nomap)}${f(F.flat)}${f(F.noshad)}${f(F.half)}${f(F.lam)}${f(F.nonorm)}${f(F.base2)}| ${r.mapMeshes} ${r.mapKtris} ${r.mats}  calls ${F.base.calls}→${F.nomap.calls}`); }
srv.close();
