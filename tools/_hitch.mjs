// Where do the long frames come from? (12-03, user 2A) A solo match, normal vsync, one GPU: every frame interval measured by
// requestAnimationFrame, plus the browser's long tasks (>50 ms main-thread blocks). Lists each frame over 33 ms with its time
// into the match and what the game was doing (phase, kills, shots) — start-up, periodic, or on events.
//   node tools/_hitch.mjs [map=0] [seconds=20] [intel|nvidia]
import { chromium } from 'playwright'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const ROOT = process.cwd(), T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript' };
const srv = http.createServer((q, s) => { const p = path.join(ROOT, decodeURIComponent(new URL(q.url, 'http://x').pathname)); if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': T[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(s); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const [MAP = '0', SEC = '20', GPU = 'nvidia'] = process.argv.slice(2);
const probe = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] }), pg = await probe.newPage();
await pg.goto('chrome://gpu').catch(() => {}); await pg.waitForTimeout(2500);
const txt = await pg.evaluate(() => { const iv = document.querySelector('info-view'); return iv && iv.shadowRoot ? iv.shadowRoot.textContent : ''; }); await probe.close();
const m = new RegExp('VENDOR= ' + (GPU === 'intel' ? '0x8086' : '0x10de') + String.raw`[^\n]*?LUID=\{(\d+),(\d+)\}`).exec(txt);
const b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', ...(m ? [`--use-adapter-luid=${m[1]},${m[2]}`] : [])] });
const page = await b.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto(`http://127.0.0.1:${srv.address().port}/index.html`); await page.waitForFunction(() => window.app && window.SF2); if (process.env.PUBLISHED) await page.evaluate(() => { window.__noCheck = 1; });
const r = await page.evaluate(async ([map, sec]) => {
  const S = SF2.Settings.data; S.quality = 'high'; Object.assign(S.lobby, { map: +map, rule: 'tdm', allies: 5, enemies: 5 });
  const lt = []; try { new PerformanceObserver((l) => { for (const e of l.getEntries()) lt.push({ t: e.startTime, d: Math.round(e.duration) }); }).observe({ type: 'longtask', buffered: false }); } catch (e) {}
  if (window.__noCheck) app.renderer.debug.checkShaderErrors = false; // (the published game's setting)
  await app.startMatch(); app.state = 'playing'; const t0 = performance.now(), M = app.match;
  const frames = []; let last = performance.now();
  await new Promise((ok) => { const f = (now) => { const dt = now - last; last = now; const t = (now - t0) / 1000;
    if (dt > 33) frames.push({ t: +t.toFixed(2), dt: Math.round(dt), phase: M.phase, kills: M.combatants.reduce((a, c) => a + c.kills, 0) });
    if (t < sec) requestAnimationFrame(f); else ok(); }; requestAnimationFrame(f); });
  return { gpu: SF2.Settings.data.gpu, frames, longtasks: lt.filter((x) => x.t > t0).map((x) => ({ t: +((x.t - t0) / 1000).toFixed(2), d: x.d })) };
}, [MAP, SEC]);
console.log('GPU', r.gpu, '· frames over 33 ms:', r.frames.length);
for (const f of r.frames) console.log(`  ${f.t}s  ${f.dt} ms  ${f.phase}  kills ${f.kills}`);
console.log('long tasks (main thread > 50 ms):', JSON.stringify(r.longtasks));
await b.close(); srv.close();
