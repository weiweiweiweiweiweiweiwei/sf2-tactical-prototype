// v68f where an Intel iGPU's frame goes (user 12-03 2A): per-feature GPU cost of one frame, measured by rendering the same
// frozen view N times with a 1-pixel readPixels after each (waits for the GPU), then switching one feature off at a time.
//   node tools/_gpucost.mjs [warehouse,desert,harbor] [low|medium|high] [intel|nvidia]   (1920×1080, devicePixelRatio 1)
import { chromium } from 'playwright'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const ROOT = process.cwd(), T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript' };
const srv = http.createServer((q, s) => { const p = path.join(ROOT, decodeURIComponent(new URL(q.url, 'http://x').pathname)); if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': T[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(s); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const maps = (process.argv[2] || 'warehouse,desert,harbor').split(','), qName = process.argv[3] || 'low', gpu = process.argv[4] || 'intel';
// pin the GPU by its LUID (chrome://gpu lists both adapters)
let m = null;
for (let k = 0; k < 4 && !m; k++) {
  const probe = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] }), pg = await probe.newPage();
  await pg.goto('chrome://gpu').catch(() => {}); await pg.waitForTimeout(2500 + k * 1500);
  const txt = await pg.evaluate(() => { const iv = document.querySelector('info-view'); return iv && iv.shadowRoot ? iv.shadowRoot.textContent : ''; }); await probe.close();
  m = new RegExp(String.raw`VENDOR= 0x${gpu === 'intel' ? '8086' : '10de'}[^\n]*?LUID=\{(\d+),(\d+)\}`).exec(txt);
}
if (!m) { console.log('could not find the', gpu, 'adapter in chrome://gpu'); process.exit(1); }
const b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--disable-gpu-vsync', '--disable-frame-rate-limit', ...(m ? [`--use-adapter-luid=${m[1]},${m[2]}`] : [])] });
const rows = [];
for (const id of maps) {
  const p = await b.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  await p.goto(`http://127.0.0.1:${srv.address().port}/index.html`); await p.waitForFunction(() => window.app && window.SF2);
  await p.evaluate(async ([id, qName]) => {
    const S = SF2.Settings.data; S.quality = qName; Object.assign(S.lobby, { map: SF2.MAPS.findIndex((m) => m.id === id), rule: 'tdm', allies: 3, enemies: 4 });
    await app.startMatch();
  }, [id, qName]);
  await p.waitForTimeout(7000); // countdown over, shaders warm, bots placed
  const r = await p.evaluate(async () => {
    const m = app.match, post = app.post, R = post.r, gl = R.getContext(), px = new Uint8Array(4);
    app.state = 'paused'; await new Promise((ok) => setTimeout(ok, 300)); // the app loop only idles now; we draw
    post.setScale(1); // dynamic resolution off: measure at the preset's own resolution
    const time = (n = 24) => { for (let i = 0; i < 4; i++) { post.render(0.016, true); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
      const t = []; for (let i = 0; i < n; i++) { const t0 = performance.now(); post.render(0.016, true); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); t.push(performance.now() - t0); }
      t.sort((a, b) => a - b); return +t[n >> 1].toFixed(2); };
    const relink = () => m.scene.traverse((o) => { const ms = o.material ? [].concat(o.material) : []; for (const x of ms) x.needsUpdate = true; });
    const out = { gpu: app.gpuShort, res: `${R.domElement.width}×${R.domElement.height}`, calls: 0 };
    out.base = time(); R.info.autoReset = false; R.info.reset(); post.render(0.016, true); out.calls = R.info.render.calls; out.tris = Math.round(R.info.render.triangles / 1000) + 'k'; R.info.autoReset = true;
    // each line: switch one thing off, measure, put it back
    const lights = []; m.scene.traverse((o) => { if (o.isPointLight || o.isSpotLight) if (o.visible) lights.push(o); });
    out.nLights = lights.length;
    if (lights.length) { lights.forEach((l) => (l.visible = false)); time(4); out.noLights = time(); lights.forEach((l) => (l.visible = true)); time(4); }
    R.shadowMap.enabled = false; relink(); time(4); out.noShadow = time(); R.shadowMap.enabled = true; relink(); time(4);
    const env = m.scene.environment; if (env) { m.scene.environment = null; relink(); time(4); out.noEnv = time(); m.scene.environment = env; relink(); time(4); }
    const fog = m.scene.fog; if (fog) { m.scene.fog = null; relink(); time(4); out.noFog = time(); m.scene.fog = fog; relink(); time(4); }
    // geometry-only: every mesh drawn with one flat material (what is left is vertex work + draw calls)
    const flat = new SF2.THREE.MeshBasicMaterial({ color: 0x808080 }); m.scene.overrideMaterial = flat; time(4); out.flatMat = time(); m.scene.overrideMaterial = null; time(4);
    // the gun / arms
    const vm = m.weapons.scene.visible; m.weapons.scene.visible = false; time(4); out.noGun = time(); m.weapons.scene.visible = vm;
    // resolution: half the pixels
    const pr = R.getPixelRatio(); R.setPixelRatio(pr * 0.7071); if (post.composer) { post.composer.setPixelRatio(R.getPixelRatio()); post.composer.setSize(innerWidth, innerHeight); } time(4); out.halfPx = time();
    R.setPixelRatio(pr); if (post.composer) { post.composer.setPixelRatio(pr); post.composer.setSize(innerWidth, innerHeight); }
    // post chain passes (presets with post)
    if (post.composer) for (const ps of post.composer.passes) { const n = ps.constructor.name; if (/RenderPass|OutputPass/.test(n) || !ps.enabled) continue; ps.enabled = false; time(4); out['no' + n] = time(); ps.enabled = true; }
    // material features: switch one off on every world material, measure, put it back
    const all = []; m.scene.traverse((o) => { if (o.isMesh) for (const x of [].concat(o.material)) if (x && all.indexOf(x) < 0) all.push(x); });
    const feat = (name, keys, val) => { const saved = all.map((x) => keys.map((k) => x[k])); let n = 0;
      all.forEach((x) => keys.forEach((k) => { if (k in x && x[k] && x[k] !== val) { x[k] = val; n++; x.needsUpdate = true; } }));
      if (!n) return; time(4); out[name] = time(); all.forEach((x, i) => keys.forEach((k, j) => { if (k in x) { x[k] = saved[i][j]; x.needsUpdate = true; } })); time(4); };
    feat('noNormalMap', ['normalMap'], null); feat('noRoughMetalMap', ['roughnessMap', 'metalnessMap'], null); feat('noAoMap', ['aoMap'], null);
    feat('noLightMap', ['lightMap'], null); feat('noMatEnv', ['envMap'], null); feat('noClearcoat', ['clearcoat'], 0); feat('noSheen', ['sheen'], 0);
    feat('noSpecInt', ['specularIntensityMap', 'specularColorMap'], null); feat('noTransmission', ['transmission'], 0); feat('noIridescence', ['iridescence'], 0);
    // Physical → Standard (same maps)
    const swaps = []; m.scene.traverse((o) => { if (o.isMesh && o.material && o.material.isMeshPhysicalMaterial) { const ph = o.material, st = new SF2.THREE.MeshStandardMaterial();
      SF2.THREE.MeshStandardMaterial.prototype.copy.call(st, ph); st.type = 'MeshStandardMaterial'; st.defines = { STANDARD: '' }; swaps.push([o, ph]); o.material = st; } });
    if (swaps.length) { time(4); out.physToStd = time(); swaps.forEach(([o, ph]) => (o.material = ph)); time(4); }
    // Lambert everywhere (cheapest lit material: what a mobile-style look would cost)
    const lam = []; m.scene.traverse((o) => { if (o.isMesh && o.material && (o.material.isMeshStandardMaterial)) { const x = o.material; lam.push([o, x]);
      o.material = new SF2.THREE.MeshLambertMaterial({ map: x.map, color: x.color, lightMap: x.lightMap, lightMapIntensity: x.lightMapIntensity, aoMap: x.aoMap, emissive: x.emissive, emissiveMap: x.emissiveMap, transparent: x.transparent, opacity: x.opacity, alphaTest: x.alphaTest, side: x.side, vertexColors: x.vertexColors }); } });
    if (lam.length) { time(4); out.lambert = time(); lam.forEach(([o, x]) => (o.material = x)); time(4); }
    // which physical features are in use
    const used = {}; for (const x of all) if (x.isMeshPhysicalMaterial) for (const k of ['clearcoat', 'sheen', 'transmission', 'iridescence', 'anisotropy', 'dispersion']) if (x[k] > 0) used[k] = (used[k] || 0) + 1;
    out.physUsed = used;
    // materials in view by kind
    const kinds = {}; m.scene.traverse((o) => { if (o.isMesh && o.visible) for (const x of [].concat(o.material)) kinds[x.type] = (kinds[x.type] || 0) + 1; }); out.mats = kinds;
    return out;
  });
  rows.push({ map: id, q: qName, ...r }); console.log(JSON.stringify(rows[rows.length - 1])); await p.close();
}
await b.close(); srv.close(); console.log('GPUCOST_OK');
