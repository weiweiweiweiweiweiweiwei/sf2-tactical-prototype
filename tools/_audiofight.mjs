// v68h what the sound does in a big firefight (user 12-03: shots stack up → harsh / crackling, then every sound goes silent
// for a long time). A 15-soldier match, the player shooting too; per second: sounds started (by kind), live voices, panners
// (HRTF / cheap), the level before the final limiter (v68g and older: after the compressor) and after it (peak, dBFS), the share
// of frames the limiter works (pre > −1 dB), voices refused / given way (v68i), bus rebuilds, the audio thread's
// underruns (Chrome playoutStats, if present) and whether the output is silent while sound goes in.
//   node tools/_audiofight.mjs [map=warehouse] [seconds=40] [allies=7] [enemies=8]   (FILE=tools/out/old.html to compare builds,
//   QUIET=1 the player holds fire, KINDS=1 also lists the sounds started per second)
import { chromium } from 'playwright'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const ROOT = process.cwd(), T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript' };
const srv = http.createServer((q, s) => { let u = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (u === '/__cmp.html') u = '/' + process.env.FILE; const p = path.join(ROOT, u); if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': T[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(s); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const [MAP = 'warehouse', SEC = '40', AL = '7', EN = '8'] = process.argv.slice(2);
const b = await chromium.launch({ channel: 'chrome', headless: !process.env.HEADED, ignoreDefaultArgs: ['--mute-audio'], args: ['--use-angle=d3d11', '--enable-gpu', '--autoplay-policy=no-user-gesture-required', '--enable-blink-features=AudioContextPlayoutStats,AudioContextRenderCapacity', '--enable-experimental-web-platform-features'] });
const page = await b.newPage({ viewport: { width: 1280, height: 720 } });
page.on('console', (m) => { if (/audio/i.test(m.text())) console.log('console:', m.text().slice(0, 160)); });
await page.goto(`http://127.0.0.1:${srv.address().port}/${process.env.FILE ? '__cmp.html' : 'index.html'}?check=1`); await page.waitForFunction(() => window.app && window.SF2);
await page.evaluate(async ([map, al, en]) => { const S = SF2.Settings.data; Object.assign(S.lobby, { map: isNaN(+map) ? SF2.MAPS.findIndex((x) => x.id === map) : +map, rule: 'tdm', allies: +al, enemies: +en });
  app.audio.init(); await new Promise((ok) => setTimeout(ok, 2500)); window.__started = app.startMatch(); await window.__started; }, [MAP, AL, EN]);
const r = await page.evaluate(async ([sec, quiet]) => {
  const M = app.match, P = M.player, A = app.audio, ctx = A.ctx; if (!ctx) return { err: 'no audio context' };
  await ctx.resume().catch(() => {});
  // taps: after the compressor (the game's own probe) and after the limiter (what reaches the speakers)
  const tapLim = () => { const an = ctx.createAnalyser(); an.fftSize = 2048; A.lim.connect(an); return an; }; let anL = tapLim(), curLim = A.lim; const buf = new Float32Array(2048);
  const pk = (an) => { an.getFloatTimeDomainData(buf); let m = 0, bad = false; for (const v of buf) { if (!Number.isFinite(v)) bad = true; else if (Math.abs(v) > m) m = Math.abs(v); } return bad ? NaN : m; };
  // count what starts: wrap the public sound calls
  const kinds = {}; for (const k of ['gunshot', 'playBank', 'impact', 'footstep', 'casing', 'hit', 'kill', 'bulletWhiz', 'ricochet', 'explosion', 'mech', 'reload']) if (typeof A[k] === 'function') { const o = A[k].bind(A); A[k] = (...a) => { kinds[k] = (kinds[k] || 0) + 1; return o(...a); }; }
  let hrtf = 0, eq = 0; const cp = ctx.createPanner.bind(ctx); ctx.createPanner = () => { const p = cp(); const d = Object.getOwnPropertyDescriptor(PannerNode.prototype, 'panningModel'); return new Proxy(p, {}) && p; }; // (counted below from the voice list)
  const V = new SF2.THREE.Vector3(), E = new SF2.THREE.Vector3(), t0 = performance.now(), secs = []; let cur = null, n0 = A.nodesMade, r0 = A.busResets;
  const ps = () => (ctx.playoutStats ? { u: ctx.playoutStats.underrunEvents ?? ctx.playoutStats.fallbackFramesEvents, d: ctx.playoutStats.underrunDuration ?? ctx.playoutStats.fallbackFramesDuration } : null);
  let ps0 = ps(), peakC = 0, peakL = 0, nanL = 0, silentL = 0, frames = 0, limOn = 0, d0 = A.dropped || 0, k0 = A.sfxSkipped || 0, grS = 0, grM = 0;
  const occ = { yes: 0, no: 0 }; if (A.occluder) { const of = A.occluder; A.occluder = (q) => { const r2 = of(q); occ[r2 ? 'yes' : 'no']++; return r2; }; }
  app.state = 'playing';
  await new Promise((ok) => { const f = (now) => {
    const t = (now - t0) / 1000, s = Math.floor(t);
    if (curLim !== A.lim) { anL = tapLim(); curLim = A.lim; } // the bus was rebuilt: tap the new limiter
    const c = A._peak ? A._peak(A.probe) : 0, l = pk(anL); peakC = Math.max(peakC, c); if (Number.isNaN(l)) nanL++; else peakL = Math.max(peakL, l); if (l < 1e-5 && A._peak(A.probeIn) > 0.02) silentL++; if (c > 0.89) limOn++; frames++; const gr = -(A.lim.reduction || 0); grS += gr; if (gr > grM) grM = gr;
    if (!cur || cur.s !== s) { if (cur) { const p1 = ps(); secs.push({ s: cur.s, kinds: { ...kinds }, voices: A._voices(), nodes: A.nodesMade - n0, resets: A.busResets - r0, comp: peakC, lim: peakL, nanL, silentPct: Math.round(100 * silentL / Math.max(1, frames)), limPct: Math.round(100 * limOn / Math.max(1, frames)), grAvg: grS / Math.max(1, frames), grMax: grM, dropped: (A.dropped || 0) - d0, skipped: (A.sfxSkipped || 0) - k0, state: ctx.state, under: p1 && ps0 ? (p1.u - ps0.u) : null, kills: M.combatants.reduce((a, c2) => a + (c2.kills || 0), 0) }); ps0 = p1; }
      for (const k in kinds) kinds[k] = 0; n0 = A.nodesMade; r0 = A.busResets; peakC = peakL = 0; nanL = 0; silentL = 0; frames = 0; limOn = 0; grS = 0; grM = 0; d0 = A.dropped || 0; k0 = A.sfxSkipped || 0; cur = { s }; }
    if (P.alive) { P.hp = 100; P.eyePos(E); let best = null, bd = 1e9; for (const c2 of M.combatants) if (c2 !== P && c2.alive && c2.team !== P.team) { const d = c2.motor.pos.distanceTo(E); if (d < bd) { bd = d; best = c2; } }
      if (best) { V.copy(best.motor.pos); V.y += 1.2; V.sub(E); P.yaw = Math.atan2(-V.x, -V.z); P.pitch = Math.atan2(V.y, Math.hypot(V.x, V.z)); } app.input.buttons[0] = !quiet; }
    if (t < sec) requestAnimationFrame(f); else ok(); }; requestAnimationFrame(f); });
  app.input.buttons[0] = false;
  const wd = M.weapons && M.weapons.current ? M.weapons.current.def : null; return { occ, hrtfMax: A.hrtfEnds ? A.hrtfEnds.length : null, gun: wd ? `${wd.id} sound=${wd.sound} sf2=${wd.sf2Shot ?? wd.sf2}` : '?', sr: ctx.sampleRate, base: ctx.baseLatency, playout: !!ctx.playoutStats, secs, restarts: A.restarts || 0, diag: A.diag || [] };
}, [+SEC, !!process.env.QUIET]);
if (r.err) { console.log(r.err); process.exit(1); }
const db = (x) => (x > 0 ? (20 * Math.log10(x)).toFixed(1) : '-inf');
console.log(`occluded shots ${JSON.stringify(r.occ)} · gun ${r.gun} · sampleRate ${r.sr} · restarts ${r.restarts} · log ${JSON.stringify(r.diag.slice(-5))}`);
console.log(' s  shots other  voices nodes/s resets   pre dB  out dB  NaN silent% lim% drop skip kills  GR avg/max dB');
for (const c of r.secs) { const sh = c.kinds.gunshot || 0, other = Object.entries(c.kinds).filter(([k]) => k !== 'gunshot').reduce((a, [, v]) => a + v, 0);
  console.log(`${String(c.s).padStart(2)} ${String(sh).padStart(5)} ${String(other).padStart(5)}  ${String(c.voices).padStart(6)} ${String(c.nodes).padStart(7)} ${String(c.resets).padStart(6)}  ${db(c.comp).padStart(7)} ${db(c.lim).padStart(7)} ${String(c.nanL).padStart(4)} ${String(c.silentPct).padStart(7)} ${String(c.limPct).padStart(4)} ${String(c.dropped).padStart(4)} ${String(c.skipped).padStart(4)} ${String(c.kills).padStart(5)}  ${c.grAvg.toFixed(1)}/${c.grMax.toFixed(1)} ${c.state === 'running' ? '' : c.state}`); }
if (process.env.KINDS) for (const c of r.secs) console.log(c.s, JSON.stringify(c.kinds));
await b.close(); srv.close();
