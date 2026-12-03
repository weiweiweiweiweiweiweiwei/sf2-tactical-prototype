// v68g FPS while fighting (user 12-03: "shooting / enemies getting hit → 41 FPS, more people → 21 FPS").
// A solo match with many bots; the player is kept alive, aims at the nearest enemy's chest and holds the trigger. Per second:
// FPS, the frame's CPU split (sim / ai / fx / hud / render), draw calls, scene objects, shader programs, GPU queue — so a drop
// can be tied to what grows while shooting. Optional: PEACE=1 (no shooting, the baseline).
//   node tools/_combat.mjs [map=0] [seconds=40] [intel|nvidia] [quality=auto] [allies=7] [enemies=8]
import { chromium } from 'playwright'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const ROOT = process.cwd(), T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript' };
const srv = http.createServer((q, s) => { const p = path.join(ROOT, decodeURIComponent(new URL(q.url, 'http://x').pathname)); if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': T[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(s); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const [MAP = '0', SEC = '40', GPU = 'nvidia', Q = 'auto', AL = '7', EN = '8'] = process.argv.slice(2);
let m = null; for (let k = 0; k < 4 && !m; k++) { const pr = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] }), pg = await pr.newPage(); await pg.goto('chrome://gpu').catch(() => {}); await pg.waitForTimeout(2500 + k * 1500);
  const txt = await pg.evaluate(() => { const iv = document.querySelector('info-view'); return iv && iv.shadowRoot ? iv.shadowRoot.textContent : ''; }); await pr.close(); m = new RegExp('VENDOR= ' + (GPU === 'intel' ? '0x8086' : '0x10de') + String.raw`[^\n]*?LUID=\{(\d+),(\d+)\}`).exec(txt); }
if (!m) { console.log('GPU not found'); process.exit(1); }
const b = await chromium.launch({ channel: 'chrome', headless: !process.env.HEADED, ignoreDefaultArgs: process.env.HEADED ? ['--mute-audio'] : [], args: ['--use-angle=d3d11', '--enable-gpu', '--autoplay-policy=no-user-gesture-required', `--use-adapter-luid=${m[1]},${m[2]}`] });
const page = await b.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 200)));
await page.goto(`http://127.0.0.1:${srv.address().port}/${process.env.FILE || 'index.html'}`); await page.waitForFunction(() => window.app && window.SF2);
// PROFILE=1: Chrome's CPU profiler over the whole run, top functions by self time (where the frame's CPU goes)
const cdp = process.env.PROFILE ? await page.context().newCDPSession(page) : null;
// the match is loaded first (outside the profile and the per-second table: map load is not what we measure here)
await page.evaluate(async ([map, q, al, en]) => { const S = SF2.Settings.data; S.quality = q; Object.assign(S.lobby, { map: isNaN(+map) ? SF2.MAPS.findIndex((x) => x.id === map) : +map, rule: 'tdm', allies: +al, enemies: +en });
  window.__started = app.startMatch(); await window.__started; }, [MAP, Q, AL, EN]);
if (cdp) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 }); await cdp.send('Profiler.start'); }
const r = await page.evaluate(async ([map, sec, q, al, en, peace]) => {
  const lt = []; try { new PerformanceObserver((l) => { for (const e of l.getEntries()) lt.push(e.startTime); }).observe({ type: 'longtask' }); } catch (e) { /* */ }
  await window.__started; const M = app.match, P = M.player, R = app.post.r, V = new SF2.THREE.Vector3(), E = new SF2.THREE.Vector3();
  while (M.phase !== 'live' && M.phase !== 'playing' && performance.now() < 0 + 1e12) { await new Promise((ok) => setTimeout(ok, 200)); if (!/count|pre|wait/i.test(String(M.phase))) break; }
  app.state = 'playing'; const t0 = performance.now(), secs = []; let last = t0, cur = null, calls = 0, tris = 0; R.info.autoReset = false;
  const count = () => { let n = 0; M.scene.traverse(() => n++); return n; };
  await new Promise((ok) => { const f = (now) => {
    const dt = now - last; last = now; const t = (now - t0) / 1000, s = Math.floor(t);
    if (!cur || cur.s !== s) { if (cur) { cur.fps = cur.n; cur.p = M.prof ? M.prof.snapshot() : {}; cur.calls = Math.round(calls / Math.max(1, cur.n)); cur.tris = Math.round(tris / Math.max(1, cur.n) / 1000); cur.objs = count(); cur.progs = R.info.programs.length; cur.geo = R.info.memory.geometries; cur.tex = R.info.memory.textures;
        cur.kills = M.combatants.reduce((a, c) => a + (c.kills || 0), 0); cur.alive = M.combatants.filter((c) => c.alive).length; cur.busy = app.gpuBusy; cur.dyn = M.physics.dynamics.filter((d) => !d.removed && d.body && d.body.sleepState !== 2).length + '/' + M.physics.dynamics.length; cur.scale = app.post.scale; secs.push(cur); }
      cur = { s, n: 0, worst: 0 }; calls = 0; tris = 0; }
    calls += R.info.render.calls; tris += R.info.render.triangles; R.info.reset(); cur.n++; cur.worst = Math.max(cur.worst, dt);
    // keep the player alive, aim at the nearest live enemy, hold the trigger
    if (P.alive) { P.hp = 100; if (P.armor !== undefined) P.armor = 100; } else if (M.respawn) { try { M.respawn(P); } catch (e) { /* */ } }
    if (!peace && P.alive) { P.eyePos(E); let best = null, bd = 1e9; for (const c of M.combatants) if (c !== P && c.alive && c.team !== P.team) { const d = c.motor.pos.distanceTo(E); if (d < bd) { bd = d; best = c; } }
      if (best) { V.copy(best.motor.pos); V.y += 1.2; V.sub(E); P.yaw = Math.atan2(-V.x, -V.z); P.pitch = Math.atan2(V.y, Math.hypot(V.x, V.z)); }
      app.input.buttons[0] = true; } else app.input.buttons[0] = false;
    if (t < sec) requestAnimationFrame(f); else ok(); }; requestAnimationFrame(f); });
  app.input.buttons[0] = false; R.info.autoReset = true;
  return { gpu: app.gpuShort, q: SF2.activeQuality ? '' : '', secs, lt: lt.filter((x) => x > t0).map((x) => +((x - t0) / 1000).toFixed(1)) };
}, [MAP, +SEC, Q, AL, EN, !!process.env.PEACE]);
if (cdp) {
  const { profile } = await cdp.send('Profiler.stop'), self = new Map(), byId = new Map(profile.nodes.map((n) => [n.id, n])), dts = profile.timeDeltas; let total = 0;
  profile.samples.forEach((id, i) => { const n = byId.get(id), f = n.callFrame, k = `${f.functionName || '(anon)'} ${(f.url || '').split('/').pop()}:${f.lineNumber + 1}`; const d = dts[i] / 1000; total += d; self.set(k, (self.get(k) || 0) + d); });
  // who calls the hottest functions: self time of each grouped by its 6-deep caller chain
  const parent = new Map(); for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
  const name = (n) => `${n.callFrame.functionName || '(anon)'}:${n.callFrame.lineNumber + 1}`;
  const chains = new Map(); profile.samples.forEach((id, i) => { let n = byId.get(id); if (/^\((idle|program|garbage collector|root)\)/.test(name(n))) return;
    const ch = []; let x = n; for (let k = 0; k < +(process.env.DEPTH || 7) && x; k++) { ch.push(name(x)); x = byId.get(parent.get(x.id)); } const key = ch.join(' < '); chains.set(key, (chains.get(key) || 0) + dts[i] / 1000); });
  console.log('hot chains:'); [...chains].sort((a, b) => b[1] - a[1]).slice(0, 12).forEach(([k, v]) => console.log('  ' + v.toFixed(0).padStart(6) + '  ' + k));
  console.log('CPU profile, self time (ms of', Math.round(total), 'ms):'); [...self].sort((a, b) => b[1] - a[1]).slice(0, 25).forEach(([k, v]) => console.log('  ' + v.toFixed(0).padStart(6) + '  ' + k));
}
console.log('GPU', r.gpu, '· long tasks at', JSON.stringify(r.lt));
console.log('s   fps worst  kills alive  calls/tris(k)  objs progs geo tex  scale busy | sim ai fx hud render (avg ms) | steps me bots phys');
for (const c of r.secs) { const p = c.p, g = (k) => (p[k] ? p[k].avg.toFixed(1) : '-'); console.log(`${String(c.s).padStart(2)}  ${String(c.fps).padStart(3)} ${String(Math.round(c.worst)).padStart(5)}  ${String(c.kills).padStart(5)} ${String(c.alive).padStart(5)}  ${String(c.calls).padStart(5)}/${String(c.tris).padStart(4)} ${String(c.objs).padStart(5)} ${String(c.progs).padStart(5)} ${String(c.geo).padStart(3)} ${String(c.tex).padStart(3)}  ${c.scale.toFixed(2)} ${(c.busy || 0).toFixed(2)} | ${g('sim')} ${g('ai')} ${g('fx')} ${g('hud')} ${g('render')} | ${g('steps')} ${g('s.me')} ${g('s.bots')} ${g('s.phys')} dyn ${c.dyn}`); }
const F = r.secs.filter((c) => c.s >= 6).map((c) => c.fps), sim = r.secs.filter((c) => c.s >= 6).map((c) => (c.p.sim ? c.p.sim.avg : 0));
console.log(`SUMMARY fps avg ${(F.reduce((a, b) => a + b, 0) / F.length).toFixed(1)} min ${Math.min(...F)} · seconds under 50 fps: ${F.filter((x) => x < 50).length}/${F.length} · sim avg ${(sim.reduce((a, b) => a + b, 0) / sim.length).toFixed(1)} max ${Math.max(...sim).toFixed(1)} ms`);
await b.close(); srv.close();
