// v68c bake the bots' nav graph of the SF2 maps (user 12-03 2A: Desert Camp sampled it for 19.6 s at every load).
// Runs the game's own NavGraph in headless Chrome (?navbake: the old nav.js is ignored), stores the finished graph as
// assets/maps/sf2-<map>/nav.js (window.SF2_NAV[id]: its key + base64 typed arrays), then loads the map again to prove it is
// used (fromCache) and identical: same nodes, links, valid / ground / upper counts, the same path between the two spawns.
// The key covers the collision triangles, the nav parameters and the nav + collision source: re-run after changing any of them
// (the game falls back to sampling at run time meanwhile — slower, never wrong).
//   node tools/sf2_navbake.mjs [sf2_desertcamp,sf2_tower]   (default: every SF2 map in the game)
import { chromium } from 'playwright'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const ROOT = process.cwd(), T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript' };
const srv = http.createServer((q, s) => { const p = path.join(ROOT, decodeURIComponent(new URL(q.url, 'http://x').pathname)); if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': T[path.extname(p)] || 'application/octet-stream', 'Cache-Control': 'no-store' }); fs.createReadStream(p).pipe(s); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}/index.html`;
const b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--js-flags=--max-old-space-size=4096'] });
const open = async (q) => { const p = await b.newPage(); await p.goto(base + q); await p.waitForFunction(() => window.app && window.SF2); return p; };
let p = await open('');
const ids = process.argv[2] ? process.argv[2].split(',') : await p.evaluate(() => SF2.MAPS.filter((m) => /^sf2_/.test(m.id)).map((m) => m.id));
await p.close();
// the graph's summary: counts plus one A* path between the team bases (the same graph gives the same path)
const summary = () => { const N = app.match.nav, z = app.match.builder.zones, c = (k) => new SF2.THREE.Vector3((z[k].x0 + z[k].x1) / 2, 0, (z[k].z0 + z[k].z1) / 2);
  const a = N.nearest(c('alpha'), false), d = N.nearest(c('bravo'), false), path = a && d ? N.findPath(a.p, d.p) : [];
  return { nodes: N.nodes.length, links: N.nodes.reduce((s, n) => s + n.edges.length, 0), valid: N.valid.length, ground: N.groundNodes.length, upper: N.upperNodes.length, path: path.length, end: path.length ? [path[path.length - 1].x, path[path.length - 1].z].map((v) => +v.toFixed(2)) : null, fromCache: !!N.fromCache, key: N.key }; };
const start = async (pg, id) => pg.evaluate(async (id) => { const S = SF2.Settings.data; Object.assign(S.lobby, { map: SF2.MAPS.findIndex((m) => m.id === id), rule: 'tdm', allies: 1, enemies: 1 }); const t0 = performance.now(); await app.startMatch(); return Math.round(performance.now() - t0); }, id);
for (const id of ids) {
  p = await open('?navbake=1');
  const t1 = await start(p, id), s1 = await p.evaluate(summary);
  if (!s1.key) { console.log(id, 'no nav key (not an SF2 sampled map?) — skipped'); await p.close(); continue; }
  const data = await p.evaluate(() => { const S = app.match.nav.serialize(), b64 = (a) => { const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
    return { key: S.key, pos: b64(S.pos), flags: b64(S.flags), start: b64(S.start), to: b64(S.to), cost: b64(S.cost) }; });
  await p.close();
  const file = path.join('assets/maps', 'sf2-' + id.slice(4), 'nav.js');
  fs.writeFileSync(file, `/* ${id}: the bots' nav graph, baked by tools/sf2_navbake.mjs (${s1.nodes} nodes, ${s1.links} links) — used while its key matches */\n(window.SF2_NAV || (window.SF2_NAV = {}))[${JSON.stringify(id)}] = ${JSON.stringify(data)};\n`);
  p = await open('');
  const t2 = await start(p, id), s2 = await p.evaluate(summary); await p.close();
  const same = ['nodes', 'links', 'valid', 'ground', 'upper', 'path'].every((k) => s1[k] === s2[k]) && JSON.stringify(s1.end) === JSON.stringify(s2.end);
  console.log(`${id}: ${s1.nodes} nodes ${s1.links} links · ${(fs.statSync(file).size / 1e6).toFixed(1)} MB · load ${t1} → ${t2} ms · fromCache ${s2.fromCache} · identical ${same}`);
  if (!s2.fromCache || !same) { console.log('  sampled', JSON.stringify(s1), '\n  baked  ', JSON.stringify(s2)); process.exitCode = 1; }
}
await b.close(); srv.close(); console.log(process.exitCode ? 'NAVBAKE_FAILED' : 'NAVBAKE_OK');
