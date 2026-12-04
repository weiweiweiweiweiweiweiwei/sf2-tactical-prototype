// v68j what a grenade fight costs per frame, effect group by effect group (user 12-03: desert, most players, mass HE / flash /
// smoke → under 40 FPS). A frozen scene: the crowd stood 5–20 m in front of the player, N smoke clouds (one on the camera),
// 3 HE explosions, 2 flashbangs, 30 tracers in the air. Each group is switched off and on again (A/B/A, 5 rounds):
//   gpu = GPU ms of one frame (EXT_disjoint_timer_query_webgl2 when Chrome exposes it, else render + 1-pixel readPixels)
//   cpu = ms the page spends in post.render (three.js culling, sorting, state changes, draw-call submission)
//   node tools/_fxcost.mjs [map=desert] [nvidia|intel] [quality=auto] [smokes=6] [allies=12] [enemies=12]
//   env: VW / VH / DPR = window size and devicePixelRatio (the user's 4K screen at 175 %: VW=2194 VH=1234 DPR=1.75) · FILE=another build
import { chromium } from 'playwright'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const ROOT = process.cwd(), T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript' };
const srv = http.createServer((q, s) => { let u = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (u === '/__cmp.html' && process.env.FILE) u = '/' + process.env.FILE;
  const p = path.join(ROOT, u); if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { s.writeHead(404); s.end(); return; }
  s.writeHead(200, { 'Content-Type': T[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(s); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const [MAP = 'desert', GPU = 'nvidia', Q = 'auto', NS = '6', AL = '12', EN = '12'] = process.argv.slice(2);
let m = null;
for (let k = 0; k < 4 && !m; k++) {
  const pr = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] }), pg = await pr.newPage();
  await pg.goto('chrome://gpu').catch(() => {}); await pg.waitForTimeout(2500 + k * 1500);
  const txt = await pg.evaluate(() => { const iv = document.querySelector('info-view'); return iv && iv.shadowRoot ? iv.shadowRoot.textContent : ''; }); await pr.close();
  m = new RegExp(String.raw`VENDOR= 0x${GPU === 'intel' ? '8086' : '10de'}[^\n]*?LUID=\{(\d+),(\d+)\}`).exec(txt);
}
if (!m) { console.log('GPU not found'); process.exit(1); }
const b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--disable-gpu-vsync', '--disable-frame-rate-limit', `--use-adapter-luid=${m[1]},${m[2]}`] });
const page = await b.newPage({ viewport: { width: +(process.env.VW || 1920), height: +(process.env.VH || 1080) }, deviceScaleFactor: +(process.env.DPR || 1) });
page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 200)));
await page.goto(`http://127.0.0.1:${srv.address().port}/${process.env.FILE ? '__cmp.html' : 'index.html'}`); await page.waitForFunction(() => window.app && window.SF2);
await page.evaluate(async ([map, q, al, en]) => { const S = SF2.Settings.data; S.quality = q; Object.assign(S.lobby, { map: SF2.MAPS.findIndex((x) => x.id === map), rule: 'tdm', allies: +al, enemies: +en });
  await app.startMatch(); }, [MAP, Q, AL, EN]);
await page.waitForTimeout(8000);
const r = await page.evaluate(async ([ns]) => {
  const M = app.match, P = M.player, post = app.post, R = post.r, gl = R.getContext(), FX = M.effects, THREE = SF2.THREE, px = new Uint8Array(4);
  app.state = 'paused'; await new Promise((ok) => setTimeout(ok, 400));
  const scale = post.scale; post.setScale(1);
  const tq = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  // GPU ms of one frame: timer query around the render when available (median of n), else render + readPixels (waits for the GPU)
  const gpu = async (n = 16) => { for (let i = 0; i < 3; i++) { post.render(0, true); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
    const t = [], c = [];
    for (let i = 0; i < n; i++) {
      if (tq) { const q = gl.createQuery(); gl.beginQuery(tq.TIME_ELAPSED_EXT, q); const a = performance.now(); post.render(0, true); c.push(performance.now() - a); gl.endQuery(tq.TIME_ELAPSED_EXT);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); let k = 0; while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE) && k++ < 200) await new Promise((ok) => setTimeout(ok, 1));
        if (!gl.getParameter(tq.GPU_DISJOINT_EXT)) t.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6); gl.deleteQuery(q); }
      else { const a = performance.now(); post.render(0, true); const b0 = performance.now(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); t.push(performance.now() - a); c.push(b0 - a); } }
    const med = (x) => { x.sort((p, q) => p - q); return x[x.length >> 1] || 0; }; return [med(t), med(c)]; };
  const calls = () => { R.info.autoReset = false; R.info.reset(); post.render(0, true); const n = R.info.render.calls; R.info.autoReset = true; return n; };
  const aba = async (off, on, rounds = 5) => { let dg = 0, dc = 0; for (let k = 0; k < rounds; k++) { const a = await gpu(); off(); const x = await gpu(); on(); const c = await gpu(); dg += (a[0] + c[0]) / 2 - x[0]; dc += (a[1] + c[1]) / 2 - x[1]; } return [+(dg / rounds).toFixed(2), +(dc / rounds).toFixed(2)]; };
  // the crowd in front of the player (5–20 m), facing him
  const E = P.eyePos(new THREE.Vector3()), yaw = P.yaw, fwd = (d, side = 0, y = P.motor.pos.y) => new THREE.Vector3(E.x - Math.sin(yaw) * d + Math.cos(yaw) * side, y, E.z - Math.cos(yaw) * d - Math.sin(yaw) * side);
  P.pitch = -0.04;
  const others = M.combatants.filter((c) => c !== P); others.forEach((c, i) => { const p = fwd(5 + (i % 8) * 2, ((i * 7) % 11) - 5); if (c.motor && c.motor.pos) { c.motor.pos.copy(p); if (c.model && c.model.root) c.model.root.position.copy(p); } });
  M.scene.updateMatrixWorld(true);
  const botRoots = others.map((c) => c.model && c.model.root).filter(Boolean);
  const out = { gpu: app.gpuShort, timer: !!tq, quality: (SF2.Settings.data.quality) + '→' + (post.qName || '?'), res: `${R.domElement.width}×${R.domElement.height}`, dynScaleWas: +scale.toFixed(2) };
  out.empty = { calls: calls(), ms: await gpu() };
  // effects
  for (const sm of FX.smokes) sm.dispose(); FX.smokes.length = 0;
  for (let i = 0; i < ns; i++) FX.spawnSmoke(i === 0 ? fwd(0.3) : fwd(4 + i * 3, i % 2 ? 3 : -3), 17);
  for (let i = 0; i < 40; i++) FX.update(0.05);
  FX.explosion(fwd(6, -2)); FX.explosion(fwd(9, 2.5)); FX.explosion(fwd(12, 0)); FX.flashbang(fwd(5, 1)); FX.flashbang(fwd(8, -3));
  if (FX.tracer) for (let i = 0; i < 30; i++) FX.tracer(fwd(30, (i % 9) - 4, E.y), fwd(2, (i % 5) - 2, E.y - 0.4), 6, 3.5);
  FX.update(0.12); FX.boomT = 1e9;
  // a group = { n, off(), on() }: objects hidden (sprites, meshes) or — v68k builds, whose particles are drawn in two batches — an Effects.hide switch
  const NEW = !!FX.smokeBatch, vis = (arr) => arr.filter((o) => o.visible);
  const objs = (list) => { const o = vis(list); return o.length ? { n: o.length, off: () => o.forEach((x) => (x.visible = false)), on: () => o.forEach((x) => (x.visible = true)) } : null; };
  const sw = (k, n) => (n ? { n, off: () => { FX.hide[k] = true; FX.update(0); }, on: () => { FX.hide[k] = false; FX.update(0); } } : null);
  const groups = {
    bots: () => objs(botRoots),
    smokeAll: () => (NEW ? sw('smoke', FX.smokes.length * 12) : objs(FX.smokes.flatMap((s) => s.puffs))),
    smokeOnCamera: () => (NEW ? null : objs(FX.smokes[0] ? FX.smokes[0].puffs : [])),
    smokeTo12: () => (NEW ? null : objs(FX.smokes.flatMap((s) => s.puffs.slice(12)))),
    boomPuffs: () => (NEW ? sw('puffs', FX.puffs.filter((f) => f.on).length) : objs(FX.puffs.map((f) => f.s))),
    fires: () => (NEW ? sw('fires', FX.fires.filter((f) => f.t < f.life).length) : objs(FX.fires.map((f) => f.s))),
    points: () => objs([FX.sparks.points, FX.dust.points]), tracers: () => (FX.tracers ? objs(FX.tracers.map((t) => t.mesh)) : null), scorch: () => objs(FX.scorches),
  };
  out.heavy = { calls: calls(), ms: await gpu(), sprites: NEW ? FX.smokeBatch.drawn + FX.fireBatch.drawn : 0 }; M.scene.traverse((o) => { if (o.isSprite && o.visible) out.heavy.sprites++; });
  out.groups = {};
  for (const [k, g] of Object.entries(groups)) { const G = g(); if (!G) continue; G.off(); const c0 = calls(); G.on();
    const [dg, dc] = await aba(G.off, G.on); out.groups[k] = { n: G.n, gpuSaved: dg, cpuSaved: dc, callsSaved: out.heavy.calls - c0 }; }
  { const all = Object.entries(groups).filter(([k]) => !['bots', 'smokeOnCamera', 'smokeTo12'].includes(k)).map(([, g]) => g()).filter(Boolean), off = () => all.forEach((G) => G.off()), on = () => all.forEach((G) => G.on());
    off(); const c0 = calls(); on(); const [dg, dc] = await aba(off, on); out.groups.allFx = { n: all.reduce((a, G) => a + G.n, 0), gpuSaved: dg, cpuSaved: dc, callsSaved: out.heavy.calls - c0 }; }
  // the 4 always-on effect point lights: part of every lit shader whether lit or not (hidden = shaders without them)
  { const L = [FX.playerLight, ...FX.botLights, FX.boomLight]; L.forEach((l) => (l.visible = false)); await gpu(4); L.forEach((l) => (l.visible = true)); await gpu(4);
    const [dg, dc] = await aba(() => L.forEach((l) => (l.visible = false)), () => L.forEach((l) => (l.visible = true)), 3); out.groups.fxLights4 = { n: 4, gpuSaved: dg, cpuSaved: dc }; }
  return out;
}, [+NS]);
console.log(`GPU ${r.gpu} · timer query ${r.timer} · quality ${r.quality} · ${r.res} (dynamic scale was ${r.dynScaleWas}) · ${MAP} ${AL}v${EN} · smokes ${NS}`);
console.log(`no effects (crowd in view): ${r.empty.calls} calls · GPU ${r.empty.ms[0].toFixed(2)} ms · CPU ${r.empty.ms[1].toFixed(2)} ms`);
console.log(`grenade fight:              ${r.heavy.calls} calls · GPU ${r.heavy.ms[0].toFixed(2)} ms · CPU ${r.heavy.ms[1].toFixed(2)} ms · ${r.heavy.sprites} sprites`);
console.log('switched off           objs  GPU ms saved  CPU ms saved  draw calls saved');
for (const [k, v] of Object.entries(r.groups)) console.log(`  ${k.padEnd(18)} ${String(v.n).padStart(6)} ${String(v.gpuSaved).padStart(12)} ${String(v.cpuSaved).padStart(13)} ${String(v.callsSaved ?? '').padStart(16)}`);
await b.close(); srv.close();
