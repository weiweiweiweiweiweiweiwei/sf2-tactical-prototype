// v73a the armory's gun cards and the line icons (HUD, kill feed), drawn once and shipped. The game itself draws them (App._makeThumbs: the gun's own
// model, 360 × 150 webp; App.makeIcons: 384 × 128 line art); this opens it without the file, lets it draw every gun and the three grenades and writes assets/guns/pics.js.
// Drawn in the lobby of every visit, as from v20 on, they loaded all 122 gun models and kept them (2.5 GB of memory, 1.8 GB on the graphics card).
// Run it again after adding or changing a gun's model (tools/guns/pack.mjs); tools/check.mjs says when a gun has no picture.
//   node tools/_gunpics.mjs
import fs from 'node:fs'; import { chromium } from 'playwright';
import { cdnCache, gpuArgs, serveRoot } from './pw.mjs';
const OUT = 'assets/guns/pics.js', srv = await serveRoot(), luid = (await gpuArgs('nvidia')) || [], b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', ...luid] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 }), errs = []; p.on('pageerror', (e) => errs.push(e.message)); await cdnCache(p); await p.route('**/assets/guns/pics.js', (r) => r.abort());
await p.goto(srv.url('index.html')); await p.waitForFunction(() => window.app && window.SF2 && app.thumbQ); const n = await p.evaluate(() => app.thumbQ.length); console.log(n, 'cards to draw');
await p.waitForFunction(() => !app.thumbQ.length, null, { timeout: 300e3 });
const r = await p.evaluate(async () => { app._makeThumbs(['he', 'smoke', 'flash']); app.makeIcons(); const D = SF2.WEAPON_DATABASE, cards = { ...app.thumbs }, icons = { ...SF2.WEAPON_ICONS }; return { cards, icons, noIcon: Object.keys(D).filter((id) => !icons[id]) }; });
fs.writeFileSync(OUT, `/* the armory's gun cards and line icons — tools/_gunpics.mjs */\nwindow.GUN_PICS = ${JSON.stringify({ cards: r.cards, icons: r.icons })};\n`);
console.log(Object.keys(r.cards).length + ' cards, ' + Object.keys(r.icons).length + ' icons → ' + OUT + ' ' + (fs.statSync(OUT).size / 1e6).toFixed(2) + ' MB', r.noIcon.length ? 'no icon: ' + r.noIcon.join(' ') : '', errs.slice(0, 3).join(' | ') || ''); console.log(errs.length ? 'GUNPICS_ERRORS' : 'GUNPICS_OK');
await b.close(); srv.close(); process.exit(errs.length ? 1 : 0);
