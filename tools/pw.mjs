// Shared Playwright helpers for the check tools (v62u): a browser that works on the user's laptop (Chrome / Edge) and on the cloud
// box (Playwright's Chromium, or the preinstalled /opt/pw-browsers/chromium / PW_CHROMIUM), and the jsDelivr CDN served from a
// matching node_modules copy when the network blocks it (npm install --no-save three@0.170.0 cannon-es@0.20.0).
import { chromium } from 'playwright'; import fs from 'node:fs'; import http from 'node:http'; import path from 'node:path';

const CHROMIUM = process.env.PW_CHROMIUM || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);

export async function launchBrowser(opts = {}) {
  for (const o of [{ channel: 'chrome' }, { channel: 'msedge' }, {}, ...(CHROMIUM ? [{ executablePath: CHROMIUM }] : [])]) {
    try { return await chromium.launch({ ...opts, ...o }); } catch (e) { /* try next */ }
  }
  return null;
}

export function routeCdn(page, root = process.cwd()) {
  return page.route('https://cdn.jsdelivr.net/npm/**', (route) => {
    const m = /\/npm\/((?:@[^/]+\/)?[^@/]+)@([^/]+)\/(.*)$/.exec(new URL(route.request().url()).pathname), dir = m && path.join(root, 'node_modules', m[1]);
    const ok = dir && fs.existsSync(dir + '/package.json') && JSON.parse(fs.readFileSync(dir + '/package.json', 'utf8')).version === m[2] && fs.existsSync(path.join(dir, m[3]));
    return ok ? route.fulfill({ path: path.join(dir, m[3]), contentType: /\.m?js$/.test(m[3]) ? 'text/javascript' : 'application/octet-stream' }) : route.continue();
  });
}

// v73a shared by the new tools (_replay, _respawnmap, _respawntest): the project over http — url(file) serves another build from the
// root, so its relative assets load; isolated headers (performance.now in 5 µs steps instead of 100)
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.wasm': 'application/wasm' };
export async function serveRoot(root = process.cwd()) {
  const srv = http.createServer((q, s) => {
    let u = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (u.startsWith('/__b~')) u = '/' + u.slice(5).replace(/~/g, '/');
    const p = path.join(root, u); if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { s.writeHead(404); s.end(); return; }
    s.writeHead(200, { 'Content-Type': TYPES[path.extname(p).toLowerCase()] || 'application/octet-stream', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' }); fs.createReadStream(p).pipe(s);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${srv.address().port}/`;
  return { base, url: (file = 'index.html') => base + (/[\\/]/.test(file) ? '__b~' + file.replace(/[\\/]/g, '~') : file), close: () => srv.close() };
}

// the CDN files a page loads, kept in tools/out/cdn after the first run: every later launch (a fresh profile) reads them from disk
export function cdnCache(page, dir = 'tools/out/cdn') {
  return page.route('https://cdn.jsdelivr.net/**', async (route) => {
    const u = new URL(route.request().url()), f = path.join(dir, u.pathname.replace(/[^\w.@/-]/g, '_')), type = TYPES[path.extname(f)] || 'application/octet-stream', headers = { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' };
    if (!fs.existsSync(f)) { const r = await route.fetch(); if (!r.ok()) return route.fulfill({ response: r }); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, await r.body()); }
    return route.fulfill({ path: f, contentType: type, headers });
  });
}

// three.js draws four of the page's random numbers for the id of every object it makes, so with a seeded Math.random two builds that load their models
// in another order play different games. After this (and after cdnCache) its ids come from window.__idRandom instead: set that before the page loads
export function ownIds(page, dir = 'tools/out/cdn') {
  return page.route('https://cdn.jsdelivr.net/npm/three@*/build/three.module.js', async (route) => {
    const f = path.join(dir, new URL(route.request().url()).pathname.replace(/[^\w.@/-]/g, '_')); if (!fs.existsSync(f)) return route.fallback();
    const t = fs.readFileSync(f, 'utf8'), i = t.indexOf('function generateUUID()'), j = t.indexOf('return', i);
    return route.fulfill({ body: t.slice(0, i) + t.slice(i, j).replaceAll('Math.random()', '__idRandom()') + t.slice(j), contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin' } });
  });
}

// the launch switch that pins Chrome to one adapter of a hybrid laptop (its LUID changes per boot: read from chrome://gpu)
export async function gpuArgs(gpu = 'nvidia') {
  for (let k = 0; k < 4; k++) {
    const b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu'] }).catch(() => null); if (!b) return null;
    const pg = await b.newPage(); await pg.goto('chrome://gpu').catch(() => {}); await pg.waitForTimeout(2500 + k * 1500);
    const txt = await pg.evaluate(() => { const iv = document.querySelector('info-view'); return iv && iv.shadowRoot ? iv.shadowRoot.textContent : ''; }); await b.close();
    const m = new RegExp(String.raw`VENDOR= 0x${gpu === 'intel' ? '8086' : '10de'}[^\n]*?LUID=\{(\d+),(\d+)\}`).exec(txt); if (m) return [`--use-adapter-luid=${m[1]},${m[2]}`];
  }
  return null;
}
