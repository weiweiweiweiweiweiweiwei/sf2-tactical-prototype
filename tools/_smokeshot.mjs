// v68k does the new smoke (12 big particles in one draw + a veil inside it) still hide what the old one (30 sprites) hid?
// A frozen desert scene, one enemy standing behind a smoke cloud. For each case the frame is drawn with the enemy shown and
// hidden: the pixels that change = how much of him shows through (as a share of what shows with no smoke at all). Also the
// draw calls and GPU ms of the frame, and a JPEG of each case (tools/out/_smoke_<tag>_<case>.jpg) to look at.
//   node tools/_smokeshot.mjs [tag=new] [nvidia|intel]   env: FILE=tools/out/old.html (another build) · ROUNDS=3 (smoke clouds per case)
import { chromium } from 'playwright'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const ROOT = process.cwd(), T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript' };
const srv = http.createServer((q, s) => { let u = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (u === '/__cmp.html' && process.env.FILE) u = '/' + process.env.FILE;
  const p = path.join(ROOT, u); if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { s.writeHead(404); s.end(); return; }
  s.writeHead(200, { 'Content-Type': T[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(s); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const [TAG = 'new', GPU = 'nvidia'] = process.argv.slice(2);
let m = null;
for (let k = 0; k < 4 && !m; k++) {
  const pr = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] }), pg = await pr.newPage();
  await pg.goto('chrome://gpu').catch(() => {}); await pg.waitForTimeout(2500 + k * 1500);
  const txt = await pg.evaluate(() => { const iv = document.querySelector('info-view'); return iv && iv.shadowRoot ? iv.shadowRoot.textContent : ''; }); await pr.close();
  m = new RegExp(String.raw`VENDOR= 0x${GPU === 'intel' ? '8086' : '10de'}[^\n]*?LUID=\{(\d+),(\d+)\}`).exec(txt);
}
if (!m) { console.log('GPU not found'); process.exit(1); }
const b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--disable-gpu-vsync', '--disable-frame-rate-limit', `--use-adapter-luid=${m[1]},${m[2]}`] });
const page = await b.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 200)));
page.on('console', (c) => { if (c.type() === 'error' || c.type() === 'warning') console.log('console', c.type(), c.text().slice(0, 200)); });
await page.goto(`http://127.0.0.1:${srv.address().port}/${process.env.FILE ? '__cmp.html' : 'index.html'}`); await page.waitForFunction(() => window.app && window.SF2);
await page.evaluate(async () => { const S = SF2.Settings.data; S.quality = 'high'; Object.assign(S.lobby, { map: SF2.MAPS.findIndex((x) => x.id === 'desert'), rule: 'tdm', allies: 1, enemies: 1 }); await app.startMatch(); });
await page.waitForTimeout(6000);
const r = await page.evaluate(async ([rounds]) => {
  const M = app.match, P = M.player, post = app.post, R = post.r, gl = R.getContext(), FX = M.effects, THREE = SF2.THREE;
  app.state = 'paused'; await new Promise((ok) => setTimeout(ok, 400)); post.setScale && post.setScale(1);
  const W = R.domElement.width, H = R.domElement.height, a = new Uint8Array(W * H * 4), c = new Uint8Array(W * H * 4);
  const E = P.eyePos(new THREE.Vector3()), col = M.collision;
  // a direction where the enemy shows at 14 m and at 30 m with no smoke (the spawn has walls): tried by drawing him, 24 headings
  const at = (yw, d, side, y) => new THREE.Vector3(E.x - Math.sin(yw) * d + Math.cos(yw) * side, y, E.z - Math.cos(yw) * d - Math.sin(yw) * side);
  const flr = (x, z) => { const g = col.groundBelow(x, E.y + 2, z, 0, 8); return g ? g.y : null; };
  const foe = M.combatants.find((x) => x !== P && x.team !== P.team), root = foe.model.root;
  let yaw = P.yaw;
  const fwd = (d, side = 0) => { const v = at(yaw, d, side, P.motor.pos.y), g = flr(v.x, v.z); if (g !== null) v.y = g; return v; };
  const aim = (yw) => { yaw = yw; P.yaw = yw; P.pitch = -0.03; P.updateCamera(1); M.camera.updateMatrixWorld(true); };
  const frame = (buf) => { post.render(0, true); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, buf); };
  const shows = () => { root.visible = true; frame(a); root.visible = false; frame(c); root.visible = true; let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - c[i]) + Math.abs(a[i + 1] - c[i + 1]) + Math.abs(a[i + 2] - c[i + 2]) > 30) n++; return n; };
  const place = (d, side) => { const p = fwd(d, side); foe.motor.pos.copy(p); root.position.copy(p); M.scene.updateMatrixWorld(true); };
  { const y0 = P.yaw; let best = -1, by = y0; for (let k = 0; k < 24; k++) { aim(y0 + k * Math.PI / 12); place(14, 0); const n14 = shows(); place(30, 0); const n30 = shows(); const sc = Math.min(n14, n30 * 3); if (sc > best) { best = sc; by = yaw; } } aim(by); }
  const clear = () => { for (const s of FX.smokes) s.dispose(); FX.smokes.length = 0; FX.update(0.016); };
  const calls = () => { R.info.autoReset = false; R.info.reset(); post.render(0, true); const n = R.info.render.calls; R.info.autoReset = true; return n; };
  const gpuMs = () => { for (let i = 0; i < 3; i++) frame(c); const t = []; for (let i = 0; i < 12; i++) { const s = performance.now(); post.render(0, true); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, c); t.push(performance.now() - s); } t.sort((x, y) => x - y); return +t[6].toFixed(2); };
  // [case, foe distance, foe side offset, smoke centre distance, smoke side]
  const cases = [['front 9m', 14, 0, 9, 0], ['edge 9m', 14, 2.2, 9, 0], ['far 25m', 30, 0, 25, 0], ['inside', 5, 0, 0.3, 0], ['inside edge', 6, 0, -2.8, 0], ['walking in', 9, 0, 4.2, 0]];
  const out = {};
  for (const [name, fd, fs, sd, ss] of cases) {
    place(fd, fs); clear(); const base = shows(), callsNo = calls(), gpuNo = gpuMs();
    let vis = 0, cl = 0, gp = 0, shot = null;
    for (let k = 0; k < rounds; k++) {
      clear(); FX.spawnSmoke(fwd(sd, ss), 17); for (let i = 0; i < 80; i++) FX.update(0.05); // 4 s: fully grown
      vis += shows() / Math.max(1, base); cl += calls(); gp += gpuMs();
      if (!k) { post.render(0, true); shot = R.domElement.toDataURL('image/jpeg', 0.8); }
    }
    out[name] = { base, visiblePct: +(100 * vis / rounds).toFixed(1), calls: Math.round(cl / rounds), callsNoSmoke: callsNo, gpu: +(gp / rounds).toFixed(2), gpuNoSmoke: gpuNo, shot };
  }
  clear();
  return { res: `${W}×${H}`, gpu: app.gpuShort, out };
}, [+(process.env.ROUNDS || 3)]);
console.log(`${TAG} · ${r.gpu} · ${r.res} · desert, one enemy behind one smoke cloud (grown, 4 s)`);
console.log('case          enemy visible  draw calls (no smoke)  frame ms (no smoke)');
for (const [k, v] of Object.entries(r.out)) {
  console.log(`  ${k.padEnd(12)} ${String(v.visiblePct).padStart(8)} %   ${String(v.calls).padStart(5)} (${v.callsNoSmoke})   ${String(v.gpu).padStart(6)} (${v.gpuNoSmoke})   [enemy ${v.base} px]`);
  fs.mkdirSync('tools/out', { recursive: true }); fs.writeFileSync(`tools/out/_smoke_${TAG}_${k.replace(/\s+/g, '_')}.jpg`, Buffer.from(v.shot.split(',')[1], 'base64'));
}
await b.close(); srv.close();
