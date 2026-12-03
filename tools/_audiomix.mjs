// v68i gain staging check: single sounds through the whole output chain (after the limiter), this build vs another
// (FILE=tools/out/old.html, served as /__cmp.html next to the real assets). Peak and loudest-50 ms RMS in dBFS per sound.
//   node tools/_audiomix.mjs            FILE=tools/out/old_v68g.html node tools/_audiomix.mjs
import { chromium } from 'playwright'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const ROOT = process.cwd(), T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript' };
const srv = http.createServer((q, s) => { let u = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (u === '/__cmp.html') u = '/' + process.env.FILE; const p = path.join(ROOT, u); if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': T[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(s); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const b = await chromium.launch({ channel: 'chrome', headless: true, ignoreDefaultArgs: ['--mute-audio'], args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await b.newPage();
await page.goto(`http://127.0.0.1:${srv.address().port}/${process.env.FILE ? '__cmp.html' : 'index.html'}`); await page.waitForFunction(() => window.app && window.SF2);
const r = await page.evaluate(async ([only, gap]) => { window.GAP = gap;
  const A = app.audio, E = A.constructor; A.init(); await A.ctx.resume(); E.loadSamples();
  for (let i = 0; i < 600 && !(E.samplesReady && E.banksReady); i++) await new Promise((ok) => setTimeout(ok, 100));
  const ctx = A.ctx, V = SF2.THREE.Vector3, sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
  A.setListener(new V(0, 1.6, 0), new V(0, 0, -1)); A.setAcoustics(SF2.ACOUSTICS ? SF2.ACOUSTICS.warehouse : A.acoustics);
  let rec = null, recP = null; const sp2 = ctx.createScriptProcessor(1024, 2, 2); sp2.onaudioprocess = (e) => { if (recP) recP.push(new Float32Array(e.inputBuffer.getChannelData(0)), new Float32Array(e.inputBuffer.getChannelData(1))); }; const sp = ctx.createScriptProcessor(1024, 2, 2); sp.onaudioprocess = (e) => { if (rec) for (let c = 0; c < 2; c++) rec[c].push(new Float32Array(e.inputBuffer.getChannelData(c))); };
  const mute = ctx.createGain(); mute.gain.value = 0; sp.connect(mute); sp2.connect(mute); mute.connect(ctx.destination);
  const tap = () => { if (A._tapped !== A.lim) { A.lim.connect(sp); (A.trim || A.comp).connect(sp2); A._tapped = A.lim; } };
  const at = (d) => new V(0, 1.6, -d);
  const cases = [
    ['own M4 (SF2 rec)', () => A.gunshot('m4', null, 1, 'm4a1')],
    ['own AK (bank)', () => A.gunshot('ak', null, 1, null)],
    ['own M4 auto x12', () => { for (let i = 0; i < 12; i++) setTimeout(() => A.gunshot('m4', null, 1, 'm4a1'), i * 75); }, 1600],
    ['own AK auto x12', () => { for (let i = 0; i < 12; i++) setTimeout(() => A.gunshot('ak', null, 1, null), i * 85); }, 1700],
    ['own AWP', () => A.gunshot('awp', null, 1, 'awp')],
    ['bot M4 5 m', () => A.gunshot('m4', at(5), 1, 'm4a1')],
    ['bot M4 15 m', () => A.gunshot('m4', at(15), 1, 'm4a1')],
    ['bot M4 25 m', () => A.gunshot('m4', at(25), 1, 'm4a1')],
    ['bot M4 35 m', () => A.gunshot('m4', at(35), 1, 'm4a1')],
    ['bot M4 60 m', () => A.gunshot('m4', at(60), 1, 'm4a1')],
    ['footstep 4 m', () => A.footstep(at(4), 'concrete', 0.8, { pitch: 1 })],
    ['own footstep', () => A.footstep(null, 'concrete', 0.8, { pitch: 1 })],
    ['impact 3 m', () => A.impact(at(3), 'concrete')],
    ['hit body', () => A.hit('body')],
    ['hit head', () => A.hit('head')],
    ['reload magout', () => A.mech('magout', null, 'm4a1')],
    ['HE 15 m', () => A.explosion('he', at(15)), 1800],
  ];
  const out = [];
  for (const [name, fn, ms = 900] of cases) {
    if (only && !new RegExp(only, 'i').test(name)) continue;
    tap(); await sleep(+(window.GAP || 250)); rec = [[], []]; recP = []; fn(); await sleep(ms); const R = rec, RP = recP; rec = null; recP = null; let pp = 0; for (const a of RP) for (const v of a) pp = Math.max(pp, Math.abs(v));
    let pk = 0, best = 0; const L = [].concat(...R[0].map((a) => [...a])), Rr = [].concat(...R[1].map((a) => [...a])), W = Math.round(ctx.sampleRate * 0.05);
    let acc = 0; for (let i = 0; i < L.length; i++) { const v = Math.max(Math.abs(L[i]), Math.abs(Rr[i])); if (v > pk) pk = v; acc += (L[i] * L[i] + Rr[i] * Rr[i]) / 2; if (i >= W) acc -= (L[i - W] * L[i - W] + Rr[i - W] * Rr[i - W]) / 2; if (i >= W && acc / W > best) best = acc / W; }
    out.push({ name, pre: +(20 * Math.log10(pp + 1e-9)).toFixed(1), peak: +(20 * Math.log10(pk + 1e-9)).toFixed(1), rms50: +(10 * Math.log10(best + 1e-12)).toFixed(1) });
  }
  out.push({ name: `ready samples ${E.samplesReady} banks ${E.banksReady}`, peak: 0, rms50: 0 });
  return out;
}, [process.env.ONLY || '', process.env.GAP || 250]);
for (const o of r) console.log(`${o.name.padEnd(20)} pre ${String(o.pre).padStart(6)}  peak ${String(o.peak).padStart(6)} dB   rms50 ${String(o.rms50).padStart(6)} dB`);
await b.close(); srv.close();
