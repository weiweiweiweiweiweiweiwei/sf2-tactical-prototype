// v68j grenade / smoke / flash FPS (user 12-03: desert, most players, everyone throwing HE + flash + smoke at once → 40 FPS or less).
// Part 1, live: a solo match, the player kept alive shooting the nearest enemy, an enemy grenade lands every EVERY s within
// 4–12 m in front of the player (HE → smoke → flash …). Per second: FPS, worst frame, draw calls, visible sprites / tracers,
// smoke clouds, the frame's CPU split, resolution scale, GPU queue, and the sound's health (clock, silent output, bus resets).
// Part 2, frozen: a fixed heavy scene (4 smoke clouds — one on the player — 3 explosions, 2 flashes, 40 tracers) rendered N
// times with a 1-pixel readPixels after each (waits for the GPU), then one effect group switched off at a time → its GPU ms.
//   node tools/_fxstress.mjs [map=desert] [seconds=30] [intel|nvidia] [allies=12] [enemies=12] [quality=auto]
//   env: AIM=1 (aim at the nearest enemy; default: a fixed view at the landing zone) · EVERY=0.5 (s between grenades) · LOCK=1 (resolution fixed at 1, no dynamic scaling) · VAR=notracer,nosmoke,nopuff,…
//        FILE=tools/out/old.html (another build) · HEADED=1 · NOFROZEN=1 · VSYNC=1 (frame rate capped like the game) · GC=1 (gc() every 5 s) · PROFILE=1 (JS profile of every long frame) · TRACE=1 (Chrome trace: what each process did in a long frame)
import { chromium } from 'playwright'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const ROOT = process.cwd(), T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript' };
const srv = http.createServer((q, s) => { let u = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (u === '/__cmp.html' && process.env.FILE) u = '/' + process.env.FILE;
  const p = path.join(ROOT, u); if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { s.writeHead(404); s.end(); return; }
  s.writeHead(200, { 'Content-Type': T[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(s); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const [MAP = 'desert', SEC = '30', GPU = 'nvidia', AL = '12', EN = '12', Q = 'auto'] = process.argv.slice(2);
let m = null;
for (let k = 0; k < 4 && !m; k++) {
  const pr = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] }), pg = await pr.newPage();
  await pg.goto('chrome://gpu').catch(() => {}); await pg.waitForTimeout(2500 + k * 1500);
  const txt = await pg.evaluate(() => { const iv = document.querySelector('info-view'); return iv && iv.shadowRoot ? iv.shadowRoot.textContent : ''; }); await pr.close();
  m = new RegExp(String.raw`VENDOR= 0x${GPU === 'intel' ? '8086' : '10de'}[^\n]*?LUID=\{(\d+),(\d+)\}`).exec(txt);
}
if (!m) { console.log('GPU not found'); process.exit(1); }
const OPT = { channel: 'chrome', headless: !process.env.HEADED, ignoreDefaultArgs: ['--mute-audio'],
  args: ['--use-angle=d3d11', '--enable-gpu', ...(process.env.VSYNC ? [] : ['--disable-gpu-vsync', '--disable-frame-rate-limit']), ...(process.env.GC ? ['--js-flags=--expose-gc'] : []), '--autoplay-policy=no-user-gesture-required', `--use-adapter-luid=${m[1]},${m[2]}`] };
// PERSIST=dir: a browser profile kept between runs, with Chrome's on-disk GPU caches (compiled shaders / pipelines) — like a player's own
// browser; without it every run starts from an empty profile and Chrome compiles everything again
const pctx = process.env.PERSIST ? await chromium.launchPersistentContext(process.env.PERSIST, { ...OPT, viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 }) : null;
const b = pctx ? { close: () => pctx.close(), startTracing: () => { throw new Error('TRACE needs a normal launch'); } } : await chromium.launch(OPT);
const page = pctx ? (pctx.pages()[0] || await pctx.newPage()) : await b.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 200)));
await page.goto(`http://127.0.0.1:${srv.address().port}/${process.env.FILE ? '__cmp.html' : 'index.html'}`); await page.waitForFunction(() => window.app && window.SF2);
await page.evaluate(async ([map, q, al, en]) => { const S = SF2.Settings.data; S.quality = q; Object.assign(S.lobby, { map: isNaN(+map) ? SF2.MAPS.findIndex((x) => x.id === map) : +map, rule: 'tdm', allies: +al, enemies: +en });
  app.audio.init(); await new Promise((ok) => setTimeout(ok, 1500)); window.__started = app.startMatch(); await window.__started; }, [MAP, Q, AL, EN]);
const VAR = (process.env.VAR || '').split(',').filter(Boolean);
// PROFILE=1: Chrome's sampling profiler over the live run; every long frame gets its top functions by self time
const cdp = process.env.PROFILE ? await page.context().newCDPSession(page) : null; let anchor = 0;
if (cdp) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 250 }); await cdp.send('Profiler.start'); anchor = await page.evaluate(() => performance.now()); }
// TRACE=1: a Chrome trace (all processes: the GPU process's ANGLE / driver work, GC, tasks) over the live run; every long frame
// gets the longest trace events that overlap it, per thread — what the GPU process was doing while the page waited
let tAnchor = 0; if (process.env.TRACE) { await b.startTracing(page, { categories: (process.env.TRACE === '1' ? 'toplevel,blink.user_timing,gpu,gpu.angle,disabled-by-default-v8.gc,v8.execute' : process.env.TRACE).split(',') });
  tAnchor = await page.evaluate(() => { performance.mark('sf2anchor'); return performance.now(); }); }
const r = await page.evaluate(async ([sec, every, lock, vars, frozen, aimNear]) => {
  await window.__started; const M = app.match, P = M.player, R = app.post.r, FX = M.effects, A = app.audio, THREE = SF2.THREE, D = SF2.WEAPON_DEFS;
  while (/count|pre|wait|freeze|load/i.test(String(M.phase))) await new Promise((ok) => setTimeout(ok, 200));
  app.state = 'playing'; if (A.ctx) await A.ctx.resume().catch(() => {});
  if (lock) { app.post.setScale(1); app.post.setScale = () => {}; }
  // variants: one effect group off for the whole live run
  const V = new Set(vars);
  if (V.has('notracer') && FX.tracer) FX.tracer = () => {};
  const NEW = !!FX.smokeBatch; // (v68k: particles in two batches, switched by Effects.hide)
  if (NEW) Object.assign(FX.hide, { smoke: V.has('nosmoke'), fires: V.has('nofire'), puffs: V.has('nopuff') });
  if (V.has('nopuff')) FX.puff = () => {};
  const hideFx = () => { if (V.has('nosmoke') && !NEW) for (const s of FX.smokes) for (const p of s.puffs) p.visible = false;
    if (V.has('smoke12') && !NEW) for (const s of FX.smokes) s.puffs.forEach((p, i) => { if (i >= 12) p.visible = false; });
    if (V.has('nofire') && !NEW) for (const f of FX.fires) f.s.visible = false;
    if (V.has('nopoints')) { FX.sparks.points.visible = false; FX.dust.points.visible = false; }
    if (V.has('nolight')) for (const l of [FX.playerLight, ...FX.botLights, FX.boomLight]) l.intensity = 0; };
  // audio health taps
  let ctx = A.ctx; const buf = new Float32Array(2048);
  // live audio sources (buffer / oscillator / constant) and nodes made per second, counted on the context itself
  const AN = { live: 0, made: 0 }; const hook = (c) => { if (!c || c.__hooked) return; c.__hooked = true;
    for (const k of ['createBufferSource', 'createOscillator', 'createConstantSource']) { const o = c[k].bind(c); c[k] = (...x) => { const n = o(...x); AN.live++; AN.made++; n.addEventListener('ended', () => AN.live--); return n; }; }
    for (const k of ['createGain', 'createBiquadFilter', 'createPanner', 'createStereoPanner', 'createDynamicsCompressor', 'createConvolver', 'createDelay', 'createWaveShaper', 'createAnalyser']) { const o = c[k].bind(c); c[k] = (...x) => { AN.made++; return o(...x); }; } };
  hook(ctx);
  const pk = (an) => { if (!an) return 0; an.getFloatTimeDomainData(buf); let mx = 0, bad = false; for (const v of buf) { if (!Number.isFinite(v)) bad = true; else if (Math.abs(v) > mx) mx = Math.abs(v); } return bad ? NaN : mx; };
  // our own taps (any build): after the limiter = what reaches the speakers, and the master bus = what goes in; re-made when
  // the bus is rebuilt or the whole AudioContext replaced (v68i restart)
  let tapLim = null, anOut = null, anIn = null, ctxSwaps = 0;
  const taps = () => { if (A.ctx !== ctx) { ctx = A.ctx; ctxSwaps++; ct0 = ctx ? ctx.currentTime : 0; }
    if (ctx && A.lim && A.lim !== tapLim) { tapLim = A.lim; anOut = ctx.createAnalyser(); anOut.fftSize = 2048; A.lim.connect(anOut); anIn = ctx.createAnalyser(); anIn.fftSize = 2048; A.master.connect(anIn); } };
  const cycle = ['he', 'smoke', 'flash', 'he', 'flash', 'smoke'], E = new THREE.Vector3(), W = new THREE.Vector3(), VV = new THREE.Vector3();
  let thrown = 0, nextT = 2, ct0 = ctx ? ctx.currentTime : 0, r0 = A.busResets || 0;
  const enemies = () => M.combatants.filter((c) => c !== P && c.team !== P.team);
  const throwOne = () => {
    const kind = cycle[thrown++ % cycle.length], def = D[kind], own = enemies()[thrown % Math.max(1, enemies().length)] || { team: 'bravo' };
    P.eyePos(E); const a = P.yaw + (Math.random() - 0.5) * 1.75, d = 4 + Math.random() * 8;
    W.set(E.x - Math.sin(a) * d, P.motor.pos.y + 1.2, E.z - Math.cos(a) * d);
    M.throwGrenade(own, def, W.clone(), VV.set((Math.random() - 0.5) * 2, 1.5, (Math.random() - 0.5) * 2).clone());
  };
  const yaw0 = P.yaw, fixedAim = !aimNear, ev = [], long = [];
  { const od = M.detonate.bind(M); M.detonate = (n) => { const a = performance.now(); od(n); ev.push([performance.now(), 'boom:' + n.def.gtype + ':' + (performance.now() - a).toFixed(1)]); };
    const of = app.post.flash.bind(app.post); app.post.flash = (...x) => { ev.push([performance.now(), 'blind']); return of(...x); };
    // texture uploads (three's first draw of a texture: texStorage2D + texSubImage2D, mipmaps): size and what it came from
    { const g = R.getContext(), desc = (x) => x && (x.currentSrc || x.src || (x.width && (x.constructor && x.constructor.name) + ' ' + x.width + 'x' + x.height)) || '';
      for (const k of ['texSubImage2D', 'texImage2D', 'compressedTexSubImage2D', 'texStorage2D', 'generateMipmap']) { const o = g[k].bind(g); g[k] = (...x) => { const t0 = performance.now(), r = o(...x), d = performance.now() - t0;
        if (d > 2 || k === 'texStorage2D') ev.push([performance.now(), k + ':' + (k === 'texStorage2D' ? x[3] + 'x' + x[4] : String(desc(x.find((y) => y && typeof y === 'object' && 'width' in y))).split('/').pop().slice(0, 40)) + ':' + d.toFixed(1)]); return r; }; } }
    if (app.post.setScale) { const os = app.post.setScale.bind(app.post); app.post.setScale = (v) => { if (Math.abs(v - app.post.scale) > 1e-3) ev.push([performance.now(), 'scale:' + (+v).toFixed(2)]); return os(v); }; } }
  const t0 = performance.now(), secs = []; let last = t0, cur = null, calls = 0, lastProgs = R.info.programs ? R.info.programs.length : 0; R.info.autoReset = false;
  const visCount = () => { let s = NEW ? FX.smokeBatch.drawn + FX.fireBatch.drawn : 0, tr = 0; M.scene.traverse((o) => { if (o.isSprite && o.visible) s++; }); for (const t of FX.tracers || []) if (t.mesh.visible) tr++; return [s, tr]; };
  await new Promise((ok) => { const f = (now) => {
    const dt = now - last; last = now; const t = (now - t0) / 1000, s = Math.floor(t);
    if (!cur || cur.s !== s) { if (cur) { const [sp, tr] = visCount(); Object.assign(cur, { fps: cur.n, p: M.prof ? M.prof.snapshot() : {}, calls: Math.round(calls / Math.max(1, cur.n)), sprites: sp, tracers: tr, smokes: FX.smokes.length,
        nades: M.grenades.length, scale: app.post.scale, busy: app.gpuBusy, clock: ctx ? +(ctx.currentTime - ct0).toFixed(2) : null, state: ctx ? ctx.state : '-', resets: (A.busResets || 0) - r0,
        silentPct: Math.round(100 * cur.sil / Math.max(1, cur.n)), swaps: ctxSwaps, srcLive: AN.live, made: AN.made, voices: A.voiceList ? A.voiceList.length : -1, alive: M.combatants.filter((c) => c.alive).length }); secs.push(cur); }
      cur = { s, n: 0, worst: 0, sil: 0 }; calls = 0; ct0 = ctx ? ctx.currentTime : 0; r0 = A.busResets || 0; }
    calls += R.info.render.calls; R.info.reset(); cur.n++; cur.worst = Math.max(cur.worst, dt);
    const progs = R.info.programs ? R.info.programs.length : 0;
    if (dt > 50 && t > 1) long.push(`@${(now - dt).toFixed(1)}~${now.toFixed(1)}@${t.toFixed(2)}s ${Math.round(dt)}ms programs ${lastProgs}→${progs} [${ev.filter((e) => e[0] > now - dt - 40 && e[0] <= now).map((e) => e[1]).join(' ')}]`);
    lastProgs = progs; hook(A.ctx); taps(); if (ctx) { const o = pk(anOut), i = pk(anIn); if ((Number.isNaN(o) || o < 1e-5) && i > 0.02) cur.sil++; }
    for (const c of M.combatants) if (c.alive) c.hp = 1000; // everyone stays in: the same crowd all run long
    if (P.alive && fixedAim) { P.yaw = yaw0; P.pitch = -0.06; app.input.buttons[0] = true; }
    else if (P.alive) { P.eyePos(E); let best = null, bd = 1e9; for (const c of M.combatants) if (c !== P && c.alive && c.team !== P.team) { const dd = c.motor.pos.distanceTo(E); if (dd < bd) { bd = dd; best = c; } }
      if (best) { VV.copy(best.motor.pos); VV.y += 1.2; VV.sub(E); P.yaw = Math.atan2(-VV.x, -VV.z); P.pitch = Math.atan2(VV.y, Math.hypot(VV.x, VV.z)); }
      app.input.buttons[0] = true; }
    if (t >= nextT) { nextT += every; throwOne(); }
    if (window.gc && s % 5 === 0 && cur.n === 1) window.gc(); // GC=1: a full garbage collection every 5 s (finished audio nodes are freed only by GC)
    hideFx();
    if (t < sec) requestAnimationFrame(f); else ok(); }; requestAnimationFrame(f); });
  app.input.buttons[0] = false; R.info.autoReset = true;
  const out = { gpu: app.gpuShort, secs, thrown, diag: (A.diag || []).slice(-6), long, ctxSwaps };
  if (!frozen) return out;
  // ---- part 2: frozen heavy scene, GPU ms per effect group ----
  app.state = 'paused'; await new Promise((ok) => setTimeout(ok, 300));
  const post = app.post, gl = R.getContext(), px = new Uint8Array(4); post.setScale && post.setScale(1);
  for (const sm of FX.smokes) sm.dispose(); FX.smokes.length = 0;
  P.eyePos(E); const fwd = (d, side = 0) => new THREE.Vector3(E.x - Math.sin(P.yaw) * d + Math.cos(P.yaw) * side, P.motor.pos.y, E.z - Math.cos(P.yaw) * d - Math.sin(P.yaw) * side);
  P.pitch = -0.05;
  const scene = (inside) => { for (const sm of FX.smokes) sm.dispose(); FX.smokes.length = 0;
    FX.spawnSmoke(fwd(7, -3), 17); FX.spawnSmoke(fwd(10, 3), 17); FX.spawnSmoke(fwd(14, 0), 17); if (inside) FX.spawnSmoke(fwd(0.5), 17);
    for (let i = 0; i < 40; i++) FX.update(0.05); // smoke grown (2 s)
    FX.explosion(fwd(6, -2)); FX.explosion(fwd(9, 2.5)); FX.explosion(fwd(12, 0)); FX.flashbang(fwd(5, 1)); FX.flashbang(fwd(8, -3));
    if (FX.tracer) for (let i = 0; i < 40; i++) FX.tracer(fwd(30, (i % 9) - 4).setY(E.y), fwd(2, (i % 5) - 2).setY(E.y - 0.4), 6, 3.5);
    FX.update(0.12); FX.boomT = 1e9; };
  const time = (n = 30) => { for (let i = 0; i < 4; i++) { post.render(0, true); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
    const tt = []; for (let i = 0; i < n; i++) { const a = performance.now(); post.render(0, true); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); tt.push(performance.now() - a); }
    tt.sort((x, y) => x - y); return +tt[n >> 1].toFixed(2); };
  const drawCalls = () => { R.info.autoReset = false; R.info.reset(); post.render(0, true); const c = R.info.render.calls; R.info.autoReset = true; return c; };
  const groups = NEW ? { points: () => [FX.sparks.points, FX.dust.points] } : { // (v68k builds: use tools/_fxcost.mjs for their groups)
    smoke: () => FX.smokes.flatMap((s) => s.puffs),
    smoke12: () => FX.smokes.flatMap((s) => s.puffs.slice(12)),
    puffs: () => FX.puffs.map((f) => f.s), fires: () => FX.fires.map((f) => f.s), flashes: () => FX.flashes.map((f) => f.s),
    points: () => [FX.sparks.points, FX.dust.points], tracers: () => FX.tracers.map((t) => t.mesh),
  };
  const res = {};
  for (const inside of [false, true]) {
    scene(inside); const tag = inside ? 'in' : 'out', row = { base: time(), calls: drawCalls() };
    const aba = (off, on) => { let d = 0; for (let k = 0; k < 3; k++) { const a = time(20); off(); const x = time(20); on(); const c = time(20); d += (a + c) / 2 - x; } return +(d / 3).toFixed(2); };
    for (const [k, g] of Object.entries(groups)) { const objs = g().filter((o) => o.visible); row[k] = aba(() => objs.forEach((o) => (o.visible = false)), () => objs.forEach((o) => (o.visible = true))); row[k + 'N'] = objs.length; }
    const all = Object.values(groups).flatMap((g) => g()).filter((o) => o.visible); row.allFx = aba(() => all.forEach((o) => (o.visible = false)), () => all.forEach((o) => (o.visible = true)));
    all.forEach((o) => (o.visible = false)); row.callsNoFx = drawCalls(); all.forEach((o) => (o.visible = true));
    // the 4 always-on fx point lights (their count is in every lit shader, lit or not)
    const L = [FX.playerLight, ...FX.botLights, FX.boomLight]; L.forEach((l) => (l.visible = false)); time(4); row.lights4 = +(row.base - time()).toFixed(2); L.forEach((l) => (l.visible = true)); time(4);
    // CPU: one Effects.update with this much going on, and spawning one smoke / one explosion
    let a = performance.now(); for (let i = 0; i < 50; i++) FX.update(0.0001); row.updMs = +((performance.now() - a) / 50).toFixed(3);
    a = performance.now(); FX.spawnSmoke(fwd(40), 1); row.smokeSpawnMs = +(performance.now() - a).toFixed(2);
    a = performance.now(); FX.explosion(fwd(40)); row.boomSpawnMs = +(performance.now() - a).toFixed(2);
    res[tag] = row;
  }
  out.frozen = { res: `${R.domElement.width}×${R.domElement.height}`, ...res };
  return out;
}, [+SEC, +(process.env.EVERY || 0.5), !!process.env.LOCK, VAR, !process.env.NOFROZEN, !!process.env.AIM]);
console.log(`GPU ${r.gpu} · map ${MAP} ${AL}v${EN} · grenades thrown ${r.thrown} · VAR ${VAR.join(',') || '-'} · LOCK ${process.env.LOCK ? 1 : 0} · audio log ${JSON.stringify(r.diag)}`);
console.log(' s  fps worst calls sprites tracers smokes nades alive scale busy | sim  ai  fx hud render | clock state resets silent% | src live, nodes/s, voices');
let prevMade = 0; for (const c of r.secs) { const p = c.p, g = (k) => (p[k] ? p[k].avg.toFixed(1) : '-').padStart(4);
  console.log(`${String(c.s).padStart(2)} ${String(c.fps).padStart(4)} ${String(Math.round(c.worst)).padStart(5)} ${String(c.calls).padStart(5)} ${String(c.sprites).padStart(7)} ${String(c.tracers).padStart(7)} ${String(c.smokes).padStart(6)} ${String(c.nades).padStart(5)} ${String(c.alive).padStart(5)} ${String(c.scale && c.scale.toFixed(2)).padStart(5)} ${String(Math.round(100 * (c.busy || 0))).padStart(3)}% |${g('sim')}${g('ai')}${g('fx')}${g('hud')}${g('render')}   | ${String(c.clock).padStart(5)} ${c.state.padEnd(8)} ${String(c.resets).padStart(3)} ${String(c.silentPct).padStart(4)} | ${String(c.srcLive).padStart(5)} ${String(c.made - (prevMade || 0)).padStart(5)} ${String(c.voices).padStart(3)}`); prevMade = c.made; }
const F = r.secs.filter((c) => c.s >= 4), avg = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
console.log(`SUMMARY fps avg ${avg(F.map((c) => c.fps)).toFixed(1)} min ${Math.min(...F.map((c) => c.fps))} · worst frame ${Math.max(...F.map((c) => c.worst)).toFixed(0)} ms · calls avg ${avg(F.map((c) => c.calls)).toFixed(0)} · fx avg ${avg(F.map((c) => (c.p.fx ? c.p.fx.avg : 0))).toFixed(2)} ms · render avg ${avg(F.map((c) => (c.p.render ? c.p.render.avg : 0))).toFixed(2)} ms · silent seconds ${F.filter((c) => c.silentPct > 20).length} · clock stalls ${F.filter((c) => c.clock !== null && c.clock < 0.5).length}`);
let prof = null; if (cdp) prof = (await cdp.send('Profiler.stop')).profile;
// self time (the leaf functions) and, second line, inclusive time of the named functions on the stack (what the frame was doing)
const why = (from, to) => { const byId = new Map(prof.nodes.map((n) => [n.id, n])), par = new Map(), self = new Map(), inc = new Map(), sub = new Map(); let ts = prof.startTime;
  for (const n of prof.nodes) for (const c of n.children || []) par.set(c, n.id);
  const key = (f) => `${f.functionName || '(anon)'}:${(f.url || '').split('/').pop()}:${f.lineNumber + 1}`;
  prof.samples.forEach((id, i) => { ts += prof.timeDeltas[i]; const pm = anchor + (ts - prof.startTime) / 1000; if (pm < from || pm > to) return; const ms = prof.timeDeltas[i] / 1000;
    const k = key(byId.get(id).callFrame); self.set(k, (self.get(k) || 0) + ms);
    { const st = []; for (let q = id; q !== undefined; q = par.get(q)) st.push(key(byId.get(q).callFrame)); const j = st.findIndex((x) => x.startsWith('setProgram:'));
      if (j > 0) { const kk = st[j - 1] + ' > ' + st[0]; sub.set(kk, (sub.get(kk) || 0) + ms); } } // what setProgram spent its time on: its callee > the leaf
    const seen = new Set(); for (let q = id; q !== undefined; q = par.get(q)) { const f = byId.get(q).callFrame; if (!f.functionName || f.functionName === '(root)') continue; const kk = key(f); if (!seen.has(kk)) { seen.add(kk); inc.set(kk, (inc.get(kk) || 0) + ms); } } });
  const top = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k} ${v.toFixed(0)}ms`).join(' · ');
  return top(self, 6) + '\n      incl: ' + top(inc, 10) + (sub.size ? '\n      setProgram: ' + top(sub, 6) : ''); };
let trace = null; if (process.env.TRACE) { const raw = await b.stopTracing(), E = []; for (let st = 0; st < raw.length;) { let en = raw.indexOf(10, st); if (en < 0) en = raw.length; const l = raw.toString('utf8', st, en).trim().replace(/^\{"traceEvents":\[/, '').replace(/^,|,$/g, '').replace(/\]\}?$/, ''); st = en + 1; if (l[0] === '{') try { E.push(JSON.parse(l)); } catch {} }
  console.log('trace', (raw.length / 1e6).toFixed(0), 'MB,', E.length, 'events'); const names = new Map(), open = new Map(); trace = [];
  for (const e of E) if (e.ph === 'M' && e.name === 'thread_name') names.set(e.pid + ':' + e.tid, e.args.name); else if (e.ph === 'M' && e.name === 'process_name') names.set(e.pid + ':p', e.args.name);
  for (const e of E) { const k = e.pid + ':' + e.tid; if (e.ph === 'X') trace.push(e); else if (e.ph === 'B') (open.get(k) || open.set(k, []).get(k)).push(e); else if (e.ph === 'E') { const o = (open.get(k) || []).pop(); if (o) trace.push({ ...o, dur: e.ts - o.ts }); } }
  const mk = E.find((e) => e.name === 'sf2anchor'); trace.t0 = mk ? mk.ts : 0; trace.names = names; console.log('trace events', trace.length, mk ? '' : '(no anchor mark)'); }
// the longest events (≥ 4 ms) overlapping the frame, nested ones too, per thread: "process/thread: name [arg] ms"
const traceWhy = (from, to) => { const A = trace.t0 + (from - tAnchor) * 1000, B = trace.t0 + (to - tAnchor) * 1000, N = trace.names;
  const arg = (e) => { const d = e.args && (e.args.data || e.args); const v = d && (d.functionName || d.url || d.type || d.src_func || d.name); return v ? ' [' + String(v).slice(0, 50) + ']' : ''; };
  return trace.filter((e) => e.dur >= 4000 && e.ts < B && e.ts + e.dur > A).sort((x, y) => y.dur - x.dur).slice(0, 18)
    .map((e) => '\n      · ' + (N.get(e.pid + ':p') || e.pid) + '/' + (N.get(e.pid + ':' + e.tid) || e.tid) + ': ' + e.name + arg(e) + ' ' + (e.dur / 1000).toFixed(1) + 'ms' + (e.ts < A ? ' (began ' + ((A - e.ts) / 1000).toFixed(0) + ' ms before)' : '')).join(''); };
console.log('long frames:', r.long.length ? r.long.map((x) => { const [, win, rest] = x.split('@'); const [a, c] = win.split('~').map(Number); return '\n  ' + rest + (prof ? '\n      ' + why(a, c) : '') + (trace ? traceWhy(a, c) : ''); }).join('') : 'none');
if (r.frozen) { console.log('FROZEN', r.frozen.res, '(GPU ms of one frame; each group = ms saved when it is hidden; N = objects hidden)');
  for (const [k, v] of Object.entries(r.frozen)) if (typeof v === 'object') console.log(' ', k === 'in' ? 'camera inside a smoke:' : 'smoke ahead only:     ', JSON.stringify(v)); }
await b.close(); srv.close();
