// v68p the GpuPacer under vsync (user 12-05 7A). The pacer (src/01_core.js GpuPacer, used in App.loop) skips a refresh while 2+ earlier
// frames are still unfinished on the GPU and the GPU has been busy, so the picture never trails the mouse by 3 frames — but each skip
// at 60 Hz is a 33 ms gap. Here: the same live 8v8 (everyone kept alive, the player shooting the nearest enemy), the real game loop with
// vsync (headless Chrome = 60 Hz begin frames; HEADED=1 = the real display), dynamic resolution left on as in play; per run:
//   fps     frames drawn a second (raf = animation frames; the difference is the pacer's skips)
//   p50/p95/p99  time between drawn frames (ms) · g20 / g33  gaps over 20 / 33.4 ms a minute (a missed refresh / two at 60 Hz)
//   lag     GPU queue: submit → fence signalled, median / p95 ms (how far the picture trails the input, GPU side)
//   scale   the dynamic resolution at the end
//   node tools/_pacer.mjs [maps=sf2_tower,apex_skulltown] [nvidia|intel] [seconds=20] [modes=on,off]   QUALITY=high|low  FILE=  HEADED=1
//   modes: on = the current pacer, off = no pacer, or a variant the build reads from window.__pace (see App.loop)
import { chromium } from 'playwright'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const ROOT = process.cwd(), T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.json': 'application/json', '.ktx2': 'application/octet-stream', '.wasm': 'application/wasm' };
const srv = http.createServer((q, s) => { let u = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (u === '/__p.html') u = '/' + (process.env.FILE || 'index.html');
  const p = path.join(ROOT, u); if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': T[path.extname(p).toLowerCase()] || 'application/octet-stream' }); fs.createReadStream(p).pipe(s); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const [MAPS = 'sf2_tower,apex_skulltown', GPU = 'nvidia', SEC = '20', MODES = 'on,off'] = process.argv.slice(2), Q = process.env.QUALITY || 'high';
setTimeout(() => { console.log('timeout'); process.exit(2); }, 3000e3);
let m = null;
for (let k = 0; k < 4 && !m; k++) {
  const pr = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] }), pg = await pr.newPage();
  await pg.goto('chrome://gpu').catch(() => {}); await pg.waitForTimeout(2500 + k * 1500);
  const txt = await pg.evaluate(() => { const iv = document.querySelector('info-view'); return iv && iv.shadowRoot ? iv.shadowRoot.textContent : ''; }); await pr.close();
  m = new RegExp(String.raw`VENDOR= 0x${GPU === 'intel' ? '8086' : '10de'}[^\n]*?LUID=\{(\d+),(\d+)\}`).exec(txt);
}
if (!m) { console.log('GPU not found'); process.exit(1); }
const OPT = { channel: 'chrome', headless: !process.env.HEADED, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', `--use-adapter-luid=${m[1]},${m[2]}`] };
const rows = [];
for (const map of MAPS.split(',')) for (const mode of MODES.split(',')) {
  const b = await chromium.launch(OPT), page = await b.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  await page.addInitScript((mode) => { if (mode === 'off') window.__noPace = true; else if (mode !== 'on') window.__pace = mode; }, mode);
  await page.addInitScript(() => { let a = 11; Math.random = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; });
  page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 160)));
  await page.goto(`http://127.0.0.1:${srv.address().port}/__p.html`); await page.waitForFunction(() => window.app && window.SF2);
  const r = await page.evaluate(async ([map, sec, Q]) => {
    const S = SF2.Settings.data, THREE = SF2.THREE; S.quality = Q;
    const idx = SF2.MAPS.findIndex((x) => x.id === map); if (idx < 0) return { err: 'no map ' + map };
    Object.assign(S.lobby, { map: idx, rule: 'tdm', pm: 'ai_tdm', allies: 8, enemies: 8 });
    await app.startMatch(); const M = app.match, P = M.player, E = new THREE.Vector3(), VV = new THREE.Vector3();
    while (/count|pre|wait|freeze|load/i.test(String(M.phase))) await new Promise((ok) => setTimeout(ok, 200));
    app.state = 'playing';
    // GPU queue latency: each fence's submit time → the rAF that sees it signalled
    const pc = app.pacer, lag = [], om = pc.mark.bind(pc), oi = pc.inFlight.bind(pc);
    pc.mark = () => { om(); const f = pc.fences[pc.fences.length - 1]; if (f) f._t = performance.now(); };
    pc.inFlight = () => { const gl = pc.gl, now = performance.now(); for (const f of pc.fences) { if (f._seen) continue; if (gl.getSyncParameter(f, gl.SYNC_STATUS) === gl.SIGNALED) { f._seen = 1; if (f._t) lag.push(now - f._t); } else break; } return oi(); };
    const pr0 = app.post.render, ddt = []; let drawn = 0, lastD = 0;
    app.post.render = function (...a) { const t = performance.now(); if (lastD) ddt.push(t - lastD); lastD = t; drawn++; return pr0.apply(this, a); };
    await new Promise((ok) => setTimeout(ok, 3000)); // (the first seconds' shader compiles; dynamic resolution settles)
    ddt.length = 0; lag.length = 0; drawn = 0; lastD = 0;
    const t0 = performance.now(); let n = 0;
    await new Promise((ok) => { const f = (now) => { n++;
      for (const c of M.combatants) if (c.alive) c.hp = 1000;
      if (P.alive) { P.eyePos(E); let best = null, bd = 1e9; for (const c of M.combatants) if (c !== P && c.alive && c.team !== P.team) { const d = c.motor.pos.distanceTo(E); if (d < bd) { bd = d; best = c; } }
        if (best) { VV.copy(best.motor.pos); VV.y += 1.2; VV.sub(E); P.yaw = Math.atan2(-VV.x, -VV.z); P.pitch = Math.atan2(VV.y, Math.hypot(VV.x, VV.z)); } app.input.buttons[0] = true; }
      if (now - t0 < sec * 1000) requestAnimationFrame(f); else ok(); }; requestAnimationFrame(f); });
    app.input.buttons[0] = false; app.post.render = pr0;
    const dur = (performance.now() - t0) / 1000, sd = [...ddt].sort((a, b) => a - b), q = (a, p) => +(a[Math.min(a.length - 1, Math.floor(a.length * p))] || 0).toFixed(1);
    const sl = [...lag].sort((a, b) => a - b);
    return { fps: Math.round(drawn / dur), raf: Math.round(n / dur), p50: q(sd, 0.5), p95: q(sd, 0.95), p99: q(sd, 0.99), max: Math.round(sd[sd.length - 1] || 0),
      g20: Math.round(ddt.filter((d) => d > 20).length / dur * 60), g33: Math.round(ddt.filter((d) => d > 33.4).length / dur * 60), lag: [q(sl, 0.5), q(sl, 0.95)], scale: +app.post.scale.toFixed(2), q: SF2.activeQuality ? SF2.activeQuality() : Q };
  }, [map, +SEC, Q]);
  r.map = map; r.mode = mode; console.log(JSON.stringify(r)); rows.push(r); await b.close();
}
console.log(`\n${GPU} ${Q}${process.env.HEADED ? ' headed' : ' headless 60 Hz'}\nmap              pacer   fps (raf)  p50  p95  p99  max | gaps/min >20 >33 | lag ms p50 p95 | scale`);
for (const r of rows) console.log(`${r.map.padEnd(16)} ${r.mode.padEnd(6)} ${String(r.fps).padStart(4)} (${String(r.raf).padStart(3)}) ${String(r.p50).padStart(5)} ${String(r.p95).padStart(5)} ${String(r.p99).padStart(5)} ${String(r.max).padStart(4)} | ${String(r.g20).padStart(8)} ${String(r.g33).padStart(4)} | ${String(r.lag[0]).padStart(10)} ${String(r.lag[1]).padStart(4)} | ${r.scale}`);
await b0(); async function b0() { srv.close(); process.exit(0); }
