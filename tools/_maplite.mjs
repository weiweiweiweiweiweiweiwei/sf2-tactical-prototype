// v68l a cheaper look for the detailed maps without rebuilding them (user 12-04 item 5): every map material re-made as a
// MeshLambertMaterial that keeps what draws the picture — colour texture, the bake (SF2's directional lightmap through the same
// onBeforeCompile, Apex's lightMap / aoMap), emissive, alpha — and drops PBR (GGX specular, IBL), normal / roughness / metalness maps.
// Per map, from 4 soldiers' eyes: frame ms (render + 1-pixel readPixels, median) real vs lite, and both pictures side by side
// → tools/out/maplite_<map>.png (left real, right lite).
//   node tools/_maplite.mjs [maps=sf2_desertcamp,sf2_tower,apex_skulltown,apex_full,apex_thunderdome] [nvidia|intel]
import { chromium } from 'playwright'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const ROOT = process.cwd(), T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.json': 'application/json', '.wasm': 'application/wasm' };
const srv = http.createServer((q, s) => { const p = path.join(ROOT, decodeURIComponent(new URL(q.url, 'http://x').pathname)); if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': T[path.extname(p).toLowerCase()] || 'application/octet-stream' }); fs.createReadStream(p).pipe(s); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const [MAPS = 'sf2_desertcamp,sf2_tower,apex_skulltown,apex_full,apex_thunderdome', GPU = 'nvidia'] = process.argv.slice(2);
let m = null;
for (let k = 0; k < 4 && !m; k++) {
  const pr = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] }), pg = await pr.newPage();
  await pg.goto('chrome://gpu').catch(() => {}); await pg.waitForTimeout(2500 + k * 1500);
  const txt = await pg.evaluate(() => { const iv = document.querySelector('info-view'); return iv && iv.shadowRoot ? iv.shadowRoot.textContent : ''; }); await pr.close();
  m = new RegExp(String.raw`VENDOR= 0x${GPU === 'intel' ? '8086' : '10de'}[^\n]*?LUID=\{(\d+),(\d+)\}`).exec(txt);
}
if (!m) { console.log('GPU not found'); process.exit(1); }
const OPT = { channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit', `--use-adapter-luid=${m[1]},${m[2]}`] };
for (const map of MAPS.split(',')) {
  const b = await chromium.launch(OPT), page = await b.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const errs = []; page.on('pageerror', (e) => errs.push(e.message.slice(0, 160))); page.on('console', (c) => { if (c.type() === 'error') errs.push(c.text().slice(0, 200)); });
  await page.goto(`http://127.0.0.1:${srv.address().port}/index.html`); await page.waitForFunction(() => window.app && window.SF2);
  const r = await page.evaluate(async (map) => {
    const S = SF2.Settings.data, THREE = SF2.THREE; S.quality = 'high';
    const idx = SF2.MAPS.findIndex((x) => x.id === map); Object.assign(S.lobby, { map: idx, rule: 'tdm', allies: 4, enemies: 4 });
    const def = SF2.MAPS[idx], ob = def.build, roots = new Set(); let on = false;
    def.build = function (...x) { on = true; return ob.apply(this, x); };
    const oadd = THREE.Object3D.prototype.add;
    THREE.Object3D.prototype.add = function (...objs) { if (this.isScene && on) for (const o of objs) { if (o.isHemisphereLight) on = false; else roots.add(o); } return oadd.apply(this, objs); };
    await app.startMatch(); def.build = ob; THREE.Object3D.prototype.add = oadd;
    const M = app.match; while (/count|pre|wait|freeze|load/i.test(String(M.phase))) await new Promise((ok) => setTimeout(ok, 200));
    app.state = 'playing'; await new Promise((ok) => setTimeout(ok, 1500)); app.state = 'paused'; await new Promise((ok) => setTimeout(ok, 300));
    app.post.setScale && app.post.setScale(1);
    const meshes = []; for (const o of roots) o.traverse((x) => { if ((x.isMesh || x.isInstancedMesh) && x.visible) meshes.push(x); });
    const real = meshes.map((x) => x.material), lite = new Map();
    const KEEP = ['map', 'color', 'side', 'transparent', 'opacity', 'alphaTest', 'alphaMap', 'alphaHash', 'lightMap', 'lightMapIntensity', 'aoMap', 'aoMapIntensity', 'emissive', 'emissiveMap', 'emissiveIntensity',
      'vertexColors', 'fog', 'depthWrite', 'depthTest', 'blending', 'blendSrc', 'blendDst', 'blendEquation', 'polygonOffset', 'polygonOffsetFactor', 'polygonOffsetUnits', 'name', 'visible', 'toneMapped', 'premultipliedAlpha', 'flatShading'];
    const toLite = (mt) => { if (!mt || !(mt.isMeshStandardMaterial || mt.isMeshPhysicalMaterial)) return mt; if (lite.has(mt)) return lite.get(mt);
      const L = new THREE.MeshLambertMaterial(); for (const k of KEEP) if (mt[k] !== undefined && L[k] !== undefined) L[k] = mt[k] && mt[k].isColor ? mt[k].clone() : mt[k];
      L.onBeforeCompile = mt.onBeforeCompile; if (mt.customProgramCacheKey !== THREE.Material.prototype.customProgramCacheKey) { const ck = mt.customProgramCacheKey.bind(mt); L.customProgramCacheKey = () => 'lite:' + ck(); }
      L.defines = Object.assign({}, mt.defines); L.userData = mt.userData; lite.set(mt, L); return L; };
    const set = (lit) => meshes.forEach((x, i) => (x.material = lit ? (Array.isArray(real[i]) ? real[i].map(toLite) : toLite(real[i])) : real[i]));
    const post = app.post, R = post.r, gl = R.getContext(), px = new Uint8Array(4), cam = M.camera;
    const views = M.combatants.filter((c) => c.alive).slice(0, 4).map((c) => ({ p: c.motor.pos.clone(), yaw: c.yaw || 0 }));
    const look = (v) => { cam.position.set(v.p.x, v.p.y + 1.5, v.p.z); cam.rotation.set(-0.05, v.yaw, 0); cam.updateMatrixWorld(true); };
    const time = () => { const t = []; for (const v of views) { look(v); for (let i = 0; i < 3; i++) { post.render(0, true); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
      for (let i = 0; i < 24; i++) { const a = performance.now(); post.render(0, true); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); t.push(performance.now() - a); } }
      t.sort((a, b) => a - b); return +t[t.length >> 1].toFixed(2); };
    const shots = (lit) => { set(lit); const o = []; for (const v of views.slice(0, 2)) { look(v); post.render(0, true); post.render(0, true); o.push(R.domElement.toDataURL('image/jpeg', 0.85)); } return o; };
    const res = { map, materials: real.length, lite: 0 };
    res.realMs = time(); set(true); res.liteMs = time(); res.lite = lite.size; set(false); res.realMs2 = time(); set(true); res.liteMs2 = time(); set(false);
    res.shots = [shots(false), shots(true)]; set(false);
    const kinds = {}; for (const mt of new Set(real.flat())) if (mt) kinds[mt.type] = (kinds[mt.type] || 0) + 1; res.kinds = kinds;
    return res;
  }, map).catch((e) => ({ map, err: String(e).slice(0, 300) }));
  if (r.shots) { // side by side: left real, right lite, one row per view
    const html = `<body style="margin:0;background:#000">${r.shots[0].map((a, i) => `<div style="display:flex"><img src="${a}" width="640"><img src="${r.shots[1][i]}" width="640"></div>`).join('')}</body>`;
    const p2 = await b.newPage({ viewport: { width: 1280, height: 360 * r.shots[0].length } }); await p2.setContent(html); await p2.waitForTimeout(300);
    await p2.screenshot({ path: `tools/out/maplite_${map}.png` }); delete r.shots;
  }
  console.log(JSON.stringify(r), errs.length ? 'errors: ' + errs.slice(0, 3).join(' | ') : '');
  await b.close();
}
srv.close();
