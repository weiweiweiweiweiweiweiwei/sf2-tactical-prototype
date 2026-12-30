// v73a one fight, the same in every build (user 12-29: the detailed maps stutter — avg and spikes, before / after). Math.random is
// re-seeded before every simulation step and every frame is exactly 1/60 s of game time, so frame i shows the same soldiers from the
// same camera in two builds and their costs can be compared frame by frame (tools/_mapperf.mjs plays by the clock: a slower build
// sees another fight). The player cannot die; he walks the map's roam points and shoots whoever he sees; everybody else fights, dies
// and respawns as usual. Per frame: tick (sim + AI + effects + HUD) and render (three.js submit) CPU ms, GPU ms (timer query), the
// interval to the next frame, draw calls, JS heap, texture / buffer uploads, new shader programs, kills, respawns, path searches.
//   node tools/_replay.mjs [maps=apex_skulltown] [nvidia|intel] [frames=2400] [allies=8] [enemies=8]
//   env  FILES=old=tools/out/base.html,new=index.html  builds, taken in turns · RUNS=3 · SEED=3 · QUALITY=high · VW VH DPR (1920 1080 1)
//        WARM=30 (s of the fight played ahead, not drawn: the teams have met) · VSYNC=1 (60 Hz, as played) · LIVE=1 (the game's own loop: real clock, GpuPacer, dynamic resolution — not the same fight)
//        CPU=4 (the page's CPU slowed ×4: a weaker computer) · PROFILE=1 (V8 sampling profile: top functions, and those of the slow frames) · TRACE=1 (GC pauses from a Chrome trace; TRACE=gpu: what every process did in the slow frames)
//        PERSIST=name (a browser profile kept between runs, with Chrome's compiled shaders: a returning player; without it every run is a first visit)
//        HUB=120 (as a player does: stay in the lobby first, up to so many s, until its background work — the armory's gun cards — is done)
//        OUT=name (raw frames in tools/out/hc/<name>_<map>_<build>_<run>.json)
import fs from 'node:fs'; import path from 'node:path';
import { chromium } from 'playwright';
import { cdnCache, gpuArgs, ownIds, serveRoot } from './pw.mjs';
const [MAPS = 'apex_skulltown', GPU = 'nvidia', FRAMES = '2400', AL = '8', EN = '8'] = process.argv.slice(2), E = process.env;
const FILES = (E.FILES || 'new=index.html').split(',').map((s) => { const i = s.indexOf('='); return i < 0 ? [path.basename(s, '.html'), s] : [s.slice(0, i), s.slice(i + 1)]; });
const RUNS = +(E.RUNS || 1), SEED = +(E.SEED || 3), DIR = 'tools/out/hc'; fs.mkdirSync(DIR, { recursive: true });
const srv = await serveRoot(), luid = await gpuArgs(GPU); if (!luid) { console.log('GPU not found'); process.exit(1); }
const args = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--enable-precise-memory-info', ...(E.VSYNC || E.LIVE ? [] : ['--disable-gpu-vsync', '--disable-frame-rate-limit']), ...luid];
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; }, q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0; }, avg = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);

async function run(file, map, tag) {
  const vp = { viewport: { width: +(E.VW || 1920), height: +(E.VH || 1080) }, deviceScaleFactor: +(E.DPR || 1) }, opt = { channel: 'chrome', headless: !E.HEADED, args };
  const b = E.PERSIST ? await chromium.launchPersistentContext(path.resolve('tools/out/hc/profile_' + E.PERSIST + '_' + tag.replace(/_\d+$/, '')), { ...opt, ...vp }) : await chromium.launch(opt), page = E.PERSIST ? b.pages()[0] || await b.newPage() : await b.newPage(vp), errs = [];
  page.on('pageerror', (e) => errs.push(e.message.slice(0, 200))); page.on('console', (c) => { if (c.type() === 'error' && !/Failed to load resource/.test(c.text())) errs.push(c.text().slice(0, 200)); });
  await cdnCache(page); await ownIds(page);
  await page.addInitScript((seed) => { // mulberry32; __reseed(i): the state every simulation step starts from
    const own = Math.random; window.__idRandom = () => own.call(Math); let a = seed >>> 0; Math.random = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    window.__reseed = (i) => { a = Math.imul(seed + 1, 0x9e3779b1) ^ Math.imul(i + 1, 0x85ebca6b); };
  }, SEED);
  await page.goto(srv.url(file)); await page.waitForFunction(() => window.app && window.SF2, null, { timeout: 60000 });
  if (E.HUB) { await page.waitForTimeout(3000); await page.waitForFunction(() => !(app.thumbQ && app.thumbQ.length), null, { timeout: +E.HUB * 1000 }).catch(() => {}); await page.waitForTimeout(2000); }
  await page.evaluate(async ([map, al, en, ql, live]) => {
    const S = SF2.Settings.data; S.quality = ql; S.showFps = false;
    Object.assign(S.lobby, { map: SF2.MAPS.findIndex((x) => x.id === map), rule: 'tdm', pm: 'ai_tdm', mode: 'general', allies: +al, enemies: +en, difficulty: 1 }); S.lobby.ruleCfg.tdm.target = 1e9; S.lobby.ruleCfg.tdm.time = 0;
    // the random numbers start again right before the bots get their guns and right before they are put on the field: what is loaded on the way, and in
    // which order, must not arm or place them differently
    let loading = true; for (const [o, k, n] of [[app, 'makeIcons', -2], [app.post, 'configure', -3]]) { const g = o[k]; o[k] = function (...x) { const r = g.apply(this, x); if (loading) window.__reseed(n); return r; }; }
    // the sounds draw their pitch and their take from numbers of their own: how many they draw depends on which recordings have been decoded by then
    { const P = Object.getPrototypeOf(app.audio); for (const k of Object.getOwnPropertyNames(P)) { const D = Object.getOwnPropertyDescriptor(P, k); if (k === 'constructor' || typeof D.value !== 'function') continue; P[k] = function (...x) { const r = Math.random; Math.random = window.__idRandom; try { return D.value.apply(this, x); } finally { Math.random = r; } }; } }
    app.audio.init(); window.__reseed(-1); const t0 = performance.now(); await app.startMatch(); window.__loadMs = Math.round(performance.now() - t0); loading = false;
    if (!live) { app.loop = () => {}; app.state = 'paused'; } // (at once: a frame or two of the game's own loop here, and every run was another fight)
  }, [map, AL, EN, E.QUALITY || 'high', !!E.LIVE]);
  const cdp = E.PROFILE ? await page.context().newCDPSession(page) : null; let anchor = 0, tAnchor = 0;
  // the countdown, held until the guns in play have loaded (Match._gunQueue), so the measured part streams nothing in
  await page.evaluate(async ([live]) => {
    const m = app.match, P = m.player, R = app.post.r, gl = R.getContext();
    if (!live) { app.post.scale = 0; app.post.setScale(1); app.post.setScale = () => {}; }
    const L = window.__lab = { f: [], ev: [], up: { n: 0, ms: 0, kb: 0 }, on: false };
    for (const k of ['texImage2D', 'texSubImage2D', 'texSubImage3D', 'compressedTexImage2D', 'compressedTexSubImage2D', 'compressedTexSubImage3D', 'bufferData', 'bufferSubData', 'generateMipmap']) { const o = gl[k].bind(gl); gl[k] = (...x) => { const t = performance.now(), r = o(...x), d = performance.now() - t; L.up.ms += d; L.up.n++; let kb = 0; for (const y of x) if (y && y.byteLength) { kb = y.byteLength / 1024; break; } else if (y && y.width && y.height) { kb = y.width * y.height * 4 / 1024; break; } L.up.kb += kb;
      if ((kb > 150 || d > 1.5) && L.cur) (L.cur.big || (L.cur.big = [])).push(`${k} ${kb.toFixed(0)}KB ${d.toFixed(1)}ms ${L.obj || ''}`); return r; }; }
    { const seen = new Set(); let pr = null, fb = null; for (const [k, f] of [['useProgram', (x) => { pr = x; }], ['bindFramebuffer', (t, x) => { fb = x; }]]) { const o = gl[k].bind(gl); gl[k] = (...x) => { f(...x); return o(...x); }; }
      const id = new Map(), n = (x) => { if (!x) return 0; let i = id.get(x); if (!i) id.set(x, i = id.size + 1); return i; };
      for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) { const o = gl[k].bind(gl); gl[k] = (...x) => { const key = n(pr) * 1e4 + n(fb); if (!seen.has(key)) { seen.add(key); if (L.cur) (L.cur.first || (L.cur.first = [])).push(L.obj || '?'); } return o(...x); }; }
      const md = gl.getExtension('WEBGL_multi_draw'); if (md) { const o = md.multiDrawElementsWEBGL.bind(md); md.multiDrawElementsWEBGL = (...x) => { const key = n(pr) * 1e4 + n(fb); if (!seen.has(key)) { seen.add(key); if (L.cur) (L.cur.first || (L.cur.first = [])).push(L.obj || '?'); } return o(...x); }; } }
    { const rb = R.renderBufferDirect; R.renderBufferDirect = function (cam, sc, geo, mat, obj, grp) { L.obj = (obj.name || obj.type) + '/' + (mat.name || mat.type); return rb.call(this, cam, sc, geo, mat, obj, grp); }; } // (what was being drawn when something big went to the GPU)
    const wrap = (o, k, lb) => { const f = o[k]; if (typeof f !== 'function') return; o[k] = function (...x) { const t = performance.now(), r = f.apply(this, x), d = performance.now() - t, c = L.cur; if (c) { c[lb] = (c[lb] || 0) + d; c[lb + 'N'] = (c[lb + 'N'] || 0) + 1; } return r; }; };
    const pr = Object.getPrototypeOf; wrap(pr(m.nav), 'findPath', 'path'); wrap(pr(m), 'pickSpawn', 'spawn'); wrap(pr(m), 'onKill', 'kill'); wrap(pr(m), 'fireBullet', 'bullet'); wrap(pr(m), 'dropWeapon', 'drop'); wrap(pr(m.physics), 'spawnCorpse', 'corpse'); wrap(pr(m.physics), 'fixedStep', 'phys'); if (m.hq) wrap(pr(m.hq.alpha), 'propose', 'hq'); wrap(pr(m.bots[0].ai), 'perceive', 'see'); wrap(pr(app.hud), 'update', 'hud');
    for (const [o, k, lb] of [[pr(m), '_warmGunTextures', 'gunTex'], [app, 'makeIcons', 'icons'], [pr(m), '_startKillcam', 'kcam'], [pr(m.player), 'respawn', 'meResp'], [app.post, 'compileAsync', 'compile'], [app.post, 'setScale', 'scale'], [app.post, 'configure', 'preset'], [app.models, 'build', 'gunBuild']]) wrap(o, k, lb);
    if (live) return;
    for (let i = 0; i < 1800 && (m._gunBusy || (m._gunQ && m._gunQ.length)); i++) { m._gunQueue(); await new Promise((ok) => setTimeout(ok, 20)); } // (no ticks: how many would depend on the loading)
    await new Promise((ok) => setTimeout(ok, 1500)); // (what is still being compiled for the last gun: the countdown has the time)
    for (let i = 0; i < 5; i++) { app.post.render(1 / 60, true); await new Promise((ok) => requestAnimationFrame(ok)); }
  }, [!!E.LIVE]);
  if (cdp) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: +(E.PROFILE === '1' ? 200 : E.PROFILE) }); await cdp.send('Profiler.start'); anchor = await page.evaluate(() => { const f = function __spinAnchor() { const t = performance.now(); while (performance.now() - t < 25); return t; }; return f(); }); }
  if (E.CPU) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: +E.CPU });
  if (E.TRACE) { await b.startTracing(page, { categories: E.TRACE === 'gpu' ? ['toplevel', 'blink.user_timing', 'gpu', 'gpu.angle', 'viz', 'cc', 'skia', 'disabled-by-default-skia.gpu', 'v8.execute', 'devtools.timeline', 'disabled-by-default-v8.gc'] : ['blink.user_timing', 'v8', 'devtools.timeline', 'disabled-by-default-v8.gc'] }); tAnchor = await page.evaluate(() => { performance.mark('sf2anchor'); return performance.now(); }); }
  const r = await page.evaluate(async ([frames, live, warm]) => {
    const m = app.match, P = m.player, post = app.post, R = post.r, gl = R.getContext(), L = window.__lab, V = SF2.THREE.Vector3, tq = gl.getExtension('EXT_disjoint_timer_query_webgl2'), inp = app.input;
    R.info.autoReset = false; const eye = new V(), tgt = new V(), pend = []; let path = [], pi = 0, tar = null, look = 0, stuck = 0, last = new V(), yaw = P.yaw, pitch = 0;
    const kills = () => m.combatants.reduce((s, c) => s + c.kills, 0), lives = () => m.combatants.reduce((s, c) => s + (c.life || 0), 0);
    // the player: to the next roam point; an enemy in the open within 60 m → turn to him and shoot
    const drive = (i) => {
      P.hp = 100; P.spawnProtect = 0; inp.locked = true; if (!P.alive) return; P.eyePos(eye);
      if (i % 6 === 0) { tar = null; let bd = 60; for (const c of m.combatants) if (c.alive && c.team !== P.team) { const d = c.motor.pos.distanceTo(P.motor.pos); if (d < bd && m.collision.segmentClear(eye, tgt.set(c.motor.pos.x, c.motor.pos.y + 1.2, c.motor.pos.z))) { bd = d; tar = c; } } }
      if (pi >= path.length || stuck > 90) { const G = m.roamPts; for (let k = 0; k < 6; k++) { const g = G[Math.floor(Math.random() * G.length)]; path = m.nav.findPath(P.motor.pos, g, 0); pi = 0; stuck = 0; if (path.length > 3) break; } }
      while (pi < path.length && Math.hypot(path[pi].x - P.motor.pos.x, path[pi].z - P.motor.pos.z) < 0.7) pi++;
      let wy = yaw, wp = 0; const n = path[pi];
      if (tar && tar.alive) { tgt.set(tar.motor.pos.x, tar.motor.pos.y + 1.2, tar.motor.pos.z).sub(eye); wy = Math.atan2(-tgt.x, -tgt.z); wp = Math.atan2(tgt.y, Math.hypot(tgt.x, tgt.z)); } else if (n) wy = Math.atan2(-(n.x - P.motor.pos.x), -(n.z - P.motor.pos.z));
      let d = wy - yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); const mx = 0.09; yaw += Math.max(-mx, Math.min(mx, d)); pitch += Math.max(-0.05, Math.min(0.05, wp - pitch)); P.yaw = yaw; P.pitch = pitch;
      inp.keys.delete('KeyW'); if (n && !(tar && tar.alive)) inp.keys.add('KeyW'); inp.buttons[0] = !!(tar && tar.alive && Math.abs(d) < 0.2);
      if (P.motor.pos.distanceTo(last) < 0.02 && !(tar && tar.alive)) stuck++; else stuck = 0; last.copy(P.motor.pos);
    };
    const poll = () => { while (pend.length && gl.getQueryParameter(pend[0].q, gl.QUERY_RESULT_AVAILABLE)) { const p = pend.shift(); p.rec.gpu = gl.getParameter(tq.GPU_DISJOINT_EXT) ? null : gl.getQueryParameter(p.q, gl.QUERY_RESULT) / 1e6; gl.deleteQuery(p.q); } };
    const begin = () => { const c = L.cur = {}; L.up.n = L.up.ms = L.up.kb = 0; R.info.reset(); return c; };
    const showVM = () => P.alive && (m.weapons.current.vm.group.visible || m.weapons.scopeTube.visible);
    const F = L.f; let k0 = 0, l0 = 0, g0 = 0;
    const close = (c, t0) => { c.t = t0; c.calls = R.info.render.calls; c.tris = R.info.render.triangles; c.prog = R.info.programs.length; c.heap = performance.memory.usedJSHeapSize; c.upN = L.up.n; c.upMs = L.up.ms; c.upKB = L.up.kb; const k = kills(), l = lives(); c.kills = k - k0; c.resp = l - l0; k0 = k; l0 = l; F.push(c); L.cur = null; };
    k0 = kills(); l0 = lives();
    if (live) { // the game's own loop, only watched
      app.state = 'playing'; while (m.phase !== 'live') await new Promise((ok) => setTimeout(ok, 50));
      const otick = m.tick.bind(m), oren = post.render.bind(post); let c = null, i = 0; k0 = kills(); l0 = lives();
      return await new Promise((ok) => {
        m.tick = (dt, mouse) => { if (c) close(c, c.t0); c = begin(); c.t0 = performance.now(); drive(i++); const a = performance.now(); const r = otick(dt, mouse); c.tick = performance.now() - a; return r; };
        post.render = (dt, vm) => { const a = performance.now(); poll(); const x = tq && c && pend.length < 8 ? gl.createQuery() : null; if (x) gl.beginQuery(tq.TIME_ELAPSED_EXT, x); oren(dt, vm); if (x) { gl.endQuery(tq.TIME_ELAPSED_EXT); pend.push({ q: x, rec: c }); } if (c) { c.render = performance.now() - a; c.scale = post.scale; }
          if (F.length >= frames) { m.tick = otick; post.render = oren; app.state = 'paused'; inp.buttons[0] = false; inp.keys.clear(); ok({ n: F.length }); } };
      });
    }
    for (let z = 0; m.phase !== 'live'; z++) { window.__reseed(2e6 + z); m.tick(1 / 60, { x: 0, y: 0 }); }
    for (let i = 0; i < warm * 60; i++) { window.__reseed(i + 1e6); drive(i); m.score.alpha = m.score.bravo = 0; m.tick(1 / 60, { x: 0, y: 0 }); if (i % 120 === 0) await new Promise((ok) => setTimeout(ok)); }
    k0 = kills(); l0 = lives();
    // at most 2 frames on their way to the GPU, as the game's own GpuPacer has it. Without that a map the CPU is quicker with than the GPU fills the
    // browser's command buffer frame by frame, and every few hundred frames the page stands still for 0.2 s until it has drained: nobody playing sees that
    const fen = [], busy = () => { while (fen.length) { const r = gl.clientWaitSync(fen[0], 0, 0); if (r === gl.TIMEOUT_EXPIRED) break; gl.deleteSync(fen.shift()); } return fen.length >= 2; };
    await new Promise((ok) => { let i = -60; const f = () => { // (60 frames to settle first)
      if (busy()) { requestAnimationFrame(f); return; }
      const c = begin(), t0 = performance.now(); window.__reseed(i + 100); drive(i + 60);
      const a = performance.now(); m.score.alpha = m.score.bravo = 0; m.tick(1 / 60, { x: 0, y: 0 }); const t1 = performance.now(); poll();
      const x = tq && pend.length < 8 ? gl.createQuery() : null; if (x) gl.beginQuery(tq.TIME_ELAPSED_EXT, x); post.render(1 / 60, showVM()); if (x) { gl.endQuery(tq.TIME_ELAPSED_EXT); pend.push({ q: x, rec: c }); }
      fen.push(gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)); gl.flush();
      c.tick = t1 - a; c.render = performance.now() - t1; c.i = i; close(c, t0); if (i === -1) F.length = 0;
      if (++i < frames) requestAnimationFrame(f); else ok(); }; requestAnimationFrame(f); });
    for (let k = 0; k < 60 && pend.length; k++) { await new Promise((ok) => setTimeout(ok, 10)); poll(); }
    inp.buttons[0] = false; inp.keys.clear(); return { n: F.length };
  }, [+FRAMES, !!E.LIVE, +(E.WARM || 30)]);
  let prof = null, gc = null;
  if (cdp) { prof = (await cdp.send('Profiler.stop')).profile; const id = prof.nodes.find((x) => x.callFrame.functionName === '__spinAnchor'); let ts = prof.startTime; for (let i = 0; i < prof.samples.length; i++) { ts += prof.timeDeltas[i]; if (id && prof.samples[i] === id.id) { anchor -= (ts - prof.startTime) / 1000; break; } } } // (page time of the profile's start: the spin's first sample)
  let why = null;
  if (E.TRACE) { const buf = await b.stopTracing(), raw = []; for (let st = 0; st < buf.length;) { let en = buf.indexOf(10, st); if (en < 0) en = buf.length; const l = buf.toString('utf8', st, en).trim().replace(/^\{"traceEvents":\[/, '').replace(/^,|,$/g, '').replace(/\]\}?$/, ''); st = en + 1; if (l[0] === '{') try { raw.push(JSON.parse(l)); } catch { /* the tail */ } }
    const mk = raw.find((e) => e.name === 'sf2anchor'), pageMs = (ts) => tAnchor + (ts - mk.ts) / 1000; if (!mk) console.log('trace: no anchor');
    gc = raw.filter((e) => mk && e.pid === mk.pid && e.tid === mk.tid && e.ph === 'X' && /^(MinorGC|MajorGC)$/.test(e.name)).map((e) => ({ n: e.name, at: pageMs(e.ts), ms: e.dur / 1000 }));
    const names = new Map(); for (const e of raw) if (e.ph === 'M' && /^(thread|process)_name$/.test(e.name)) names.set(e.name[0] + e.pid + (e.name[0] === 't' ? ':' + e.tid : ''), e.args.name);
    const X = raw.filter((e) => e.ph === 'X' && e.dur > 4000), arg = (e) => { const d = e.args && (e.args.data || e.args), v = d && (d.functionName || d.url || d.type || d.src_func || d.name || d.label); return v ? ' [' + String(v).slice(0, 60) + ']' : ''; };
    why = (from, to) => X.filter((e) => pageMs(e.ts) < to && pageMs(e.ts) + e.dur / 1000 > from).sort((x, y) => y.dur - x.dur).slice(0, 16).map((e) => `\n      ${(names.get('p' + e.pid) || e.pid)}/${names.get('t' + e.pid + ':' + e.tid) || e.tid}: ${e.name}${arg(e)} ${(e.dur / 1000).toFixed(1)} ms${pageMs(e.ts) < from ? ` (began ${(from - pageMs(e.ts)).toFixed(0)} ms before)` : ''}`).join(''); }
  const info = await page.evaluate(() => ({ f: window.__lab.f, load: window.__loadMs, gpu: app.gpuShort, size: app.renderer.domElement.width + 'x' + app.renderer.domElement.height, mem: app.renderer.info.memory, sum: [...app.match.combatants].map((c) => [c.kills, +c.motor.pos.x.toFixed(2), +c.motor.pos.z.toFixed(2)]) }));
  await b.close();
  const f = info.f; for (let i = 0; i + 1 < f.length; i++) f[i].dt = f[i + 1].t - f[i].t; f.pop();
  if (gc) for (const g of gc) { const x = f.find((c) => g.at >= c.t && g.at < c.t + c.dt); if (x) x.gc = (x.gc || 0) + g.ms; }
  const out = { map, tag, n: r.n, ...info, errs };
  if (E.OUT) fs.writeFileSync(`${DIR}/${E.OUT}_${map}_${tag}.json`, JSON.stringify(out));
  return { ...out, prof, anchor, why };
}

// one run in numbers: medians and tails of every frame's costs
const sum = (o) => { const f = o.f, g = f.filter((c) => c.gpu != null).map((c) => c.gpu), cpu = f.map((c) => c.tick + c.render), dts = f.map((c) => c.dt);
  return { fps: 1000 / avg(dts), p50: q(dts, 0.5), p95: q(dts, 0.95), p99: q(dts, 0.99), max: Math.max(...dts), o33: dts.filter((d) => d > 33.4).length, tick: avg(f.map((c) => c.tick)), t99: q(f.map((c) => c.tick), 0.99), tmax: Math.max(...f.map((c) => c.tick)), ren: avg(f.map((c) => c.render)), r99: q(f.map((c) => c.render), 0.99),
    cpu99: q(cpu, 0.99), gpu: avg(g), g95: q(g, 0.95), g99: q(g, 0.99), calls: avg(f.map((c) => c.calls)), ktri: avg(f.map((c) => c.tris)) / 1000, upKB: avg(f.map((c) => c.upKB)), upN: avg(f.map((c) => c.upN)), path: f.reduce((a, c) => a + (c.path || 0), 0) / f.length, pathMax: Math.max(...f.map((c) => c.path || 0)), kills: f.reduce((a, c) => a + c.kills, 0), alloc: f.reduce((a, c, i) => a + (i && c.heap > f[i - 1].heap ? c.heap - f[i - 1].heap : 0), 0) / f.length / 1024, gcN: f.filter((c, i) => i && c.heap < f[i - 1].heap - 1e6).length, gcMs: f.reduce((a, c) => a + (c.gc || 0), 0), gcMax: Math.max(...f.map((c) => c.gc || 0)), load: o.load }; };
const COL = [['fps', 1], ['p50', 1], ['p95', 1], ['p99', 1], ['max', 0], ['o33', 0], ['tick', 2], ['t99', 1], ['tmax', 1], ['ren', 2], ['r99', 1], ['gpu', 2], ['g95', 1], ['g99', 1], ['calls', 0], ['ktri', 0], ['upN', 0], ['upKB', 0], ['path', 2], ['pathMax', 1], ['alloc', 0], ['gcN', 0], ['gcMs', 0], ['gcMax', 1], ['kills', 0], ['load', 0]];
const topProfile = (p, from, to, n = 22) => { const by = new Map(p.nodes.map((x) => [x.id, x])), par = new Map(), self = new Map(), inc = new Map(); for (const x of p.nodes) for (const c of x.children || []) par.set(c, x.id); let ts = p.startTime, tot = 0;
  const key = (f) => `${f.functionName || '(anon)'} ${(f.url || '').split('/').pop().slice(0, 24)}:${f.lineNumber + 1}`;
  p.samples.forEach((id, i) => { ts += p.timeDeltas[i]; const at = (ts - p.startTime) / 1000; if (at < from || at > to) return; const ms = p.timeDeltas[i] / 1000; tot += ms; const k = key(by.get(id).callFrame); self.set(k, (self.get(k) || 0) + ms); const seen = new Set(); for (let x = id; x !== undefined; x = par.get(x)) { const kk = key(by.get(x).callFrame); if (!seen.has(kk)) { seen.add(kk); inc.set(kk, (inc.get(kk) || 0) + ms); } } });
  const top = (m) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n); return { tot, self: top(self), inc: top(inc) }; };
const all = {};
for (const map of MAPS.split(',')) for (let k = 0; k < RUNS; k++) for (const [tag, file] of (k % 2 ? [...FILES].reverse() : FILES)) {
  let o; try { o = await run(file, map, `${tag}_${k}`); } catch (e) { console.log(map, tag, 'ERR', String(e).slice(0, 300)); continue; }
  const s = sum(o); (all[map] || (all[map] = {}))[tag] = (all[map][tag] || []).concat([s]);
  console.log(`${map} ${tag} #${k} ${o.gpu} ${o.size} n=${o.f.length}  ` + COL.map(([c, d]) => `${c} ${s[c].toFixed(d)}`).join(' · ') + (o.errs.length ? '  ERRS ' + JSON.stringify(o.errs.slice(0, 3)) : ''));
  // the slowest frames and what was in them
  const slow = o.f.map((c, i) => ({ ...c, i })).sort((a, b) => b.dt - a.dt).slice(0, +(E.SLOW || 6));
  for (const c of slow) console.log(`   frame ${c.i}: dt ${c.dt.toFixed(1)} tick ${c.tick.toFixed(1)} render ${c.render.toFixed(1)} gpu ${c.gpu == null ? '-' : c.gpu.toFixed(1)} | ` + ['path', 'see', 'bullet', 'kill', 'corpse', 'drop', 'spawn', 'hq', 'phys', 'hud', 'gunTex', 'icons', 'kcam', 'meResp', 'compile', 'scale', 'preset', 'gunBuild'].filter((x) => c[x + 'N']).map((x) => `${x} ${c[x].toFixed(1)}/${c[x + 'N']}`).join(' ') + ` | up ${c.upN}× ${c.upKB.toFixed(0)}KB ${c.upMs.toFixed(1)}ms prog ${c.prog}${c.gc ? ` GC ${c.gc.toFixed(1)}ms` : ''}${c.first ? ' first draw: ' + [...new Set(c.first)].slice(0, 5).join(', ') : ''}${c.big ? ' [' + c.big.slice(0, 4).join(' · ') + (c.big.length > 4 ? ` +${c.big.length - 4}` : '') + ']' : ''}${c.i && c.heap < o.f[c.i - 1].heap - 1e6 ? ` heap −${((o.f[c.i - 1].heap - c.heap) / 1e6).toFixed(0)}MB` : ''}${E.TRACE === 'gpu' && o.why ? o.why(c.t, c.t + Math.max(c.dt, c.tick + c.render)) : ''}`);
  if (o.prof) { const T = topProfile(o.prof, 0, 1e12), pr = (h, l) => { console.log('  ' + h); for (const [n, v] of l) console.log(`    ${(v / o.f.length).toFixed(3).padStart(8)} ms/frame  ${(100 * v / T.tot).toFixed(1).padStart(5)}%  ${n}`); };
    pr('self time', T.self); pr('inclusive', T.inc.filter(([n]) => !/^\((root|program)\)/.test(n)));
    for (const c of slow.slice(0, +(E.SLOW || 6))) { const X = topProfile(o.prof, c.t - o.anchor, c.t - o.anchor + Math.max(c.dt, c.tick + c.render), 60); console.log(`   frame ${c.i} (${c.dt.toFixed(1)} ms, at ${((c.t - o.f[0].t) / 1000).toFixed(1)} s): ` + X.self.slice(0, 8).map(([n, v]) => `${n} ${v.toFixed(1)}`).join(' · ') + '\n      in: ' + X.inc.filter(([n, v]) => v > 1.5 && !/^\((root|program|idle)\)|^loop |^\(anon\) :|^f :/.test(n)).slice(0, 12).map(([n, v]) => `${n} ${v.toFixed(1)}`).join(' · ')); } }
}
console.log('\nmedian [min–max] of the runs'); console.log('map'.padEnd(17) + 'build'.padEnd(8) + COL.map(([c]) => c.padStart(15)).join(''));
for (const [map, t] of Object.entries(all)) for (const [tag, l] of Object.entries(t)) console.log(map.padEnd(17) + tag.padEnd(8) + COL.map(([c, d]) => { const v = l.map((s) => s[c]); return (l.length > 1 ? `${med(v).toFixed(d)}[${Math.min(...v).toFixed(d)}–${Math.max(...v).toFixed(d)}]` : v[0].toFixed(d)).padStart(15); }).join(''));
srv.close(); process.exit(0);
