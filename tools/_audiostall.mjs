// v68i probe: a context whose clock stops (the device / audio thread died while Chrome still says running) is replaced by the watchdog, and sound comes back.
import { chromium } from 'playwright'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const ROOT = process.cwd(), T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript' };
const srv = http.createServer((q, s) => { const p = path.join(ROOT, decodeURIComponent(new URL(q.url, 'http://x').pathname)); if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': T[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(s); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const b = await chromium.launch({ channel: 'chrome', args: ['--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage(); p.on('console', (m) => { if (/audio/.test(m.text())) console.log('console:', m.text()); });
await p.goto(`http://127.0.0.1:${srv.address().port}/index.html`); await p.waitForFunction(() => window.app && window.SF2);
const r = await p.evaluate(async () => {
  const A = app.audio; A.init(); await A.ctx.resume(); A.setAmbience('warehouse'); const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const beep = () => { const c = A.ctx, o = c.createOscillator(), g = c.createGain(); g.gain.value = 0.3; o.connect(g); g.connect(A.dry); o.start(); o.stop(c.currentTime + 0.4); };
  await sleep(600); beep(); await sleep(150); const before = A._peak(A.probeOut);
  const old = A.ctx, frozen = old.currentTime; Object.defineProperty(old, 'currentTime', { get: () => frozen, configurable: true }); // the clock stops
  const t0 = performance.now(); while (A.ctx === old && performance.now() - t0 < 5000) await sleep(100);
  const took = Math.round(performance.now() - t0), replaced = A.ctx !== old;
  await A.ctx.resume(); await sleep(300); beep(); let after = 0; for (let i = 0; i < 6; i++) { await sleep(60); after = Math.max(after, A._peak(A.probeOut)); }
  return { before: +before.toFixed(3), replaced, tookMs: took, oldState: old.state, newState: A.ctx.state, after: +after.toFixed(3), amb: A.ambNodes.length, restarts: A.restarts, log: A.diag.map((e) => `${e.k}:${e.why}`).join(' | '), stored: !!localStorage.getItem('sf2.audioLog') };
});
console.log(JSON.stringify(r));
await b.close(); srv.close();
