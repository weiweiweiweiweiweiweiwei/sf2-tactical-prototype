// v73b every map's respawn points seen from above, the odd ones marked with the reason (user 12-29). The judging is
// tools/_respawnlib.mjs (its own rules, not the game's). Writes <out>/<map>.png and <out>/points.json, prints the list.
//   node tools/_respawnmap.mjs [maps=all] [out=tools/out/respawn]      FILE=tools/out/base.html (another build)  LIST=1 (every odd point)
// The picture: the map from straight above (rooms cut open at 3 m on the indoor maps); dots = the floor bots can walk, blue nearer
// Alpha's base, red nearer Bravo's (by walking); yellow = a point both teams use (v68p), blue / red = one team's; ✕ = odd, with its letters.
import fs from 'node:fs'; import path from 'node:path';
import { chromium } from 'playwright';
import { cdnCache, gpuArgs, serveRoot } from './pw.mjs';
import { REASON, install } from './_respawnlib.mjs';
const [LIST = 'all', OUT = 'tools/out/respawn'] = process.argv.slice(2), FILE = process.env.FILE || 'index.html'; fs.mkdirSync(OUT, { recursive: true });
const srv = await serveRoot(), luid = (await gpuArgs('nvidia')) || [];
const b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', ...luid] });
const open = async () => { const p = await b.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 }); await cdnCache(p); await p.addInitScript(() => { let a = 7; Math.random = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; });
  await p.goto(srv.url(FILE)); await p.waitForFunction(() => window.app && window.SF2, null, { timeout: 60000 }); return p; };
let maps = LIST.split(','); if (LIST === 'all') { const p = await open(); maps = await p.evaluate(() => SF2.MAPS.map((x) => x.id)); await p.close(); }
const LET = { out: 'O', stuck: 'K', head: 'H', slope: 'S', roof: 'R', dead: 'D', remote: 'E', back: 'B', enemy: 'N', side: 'X' }, all = {}, rows = [];
for (const map of maps) {
  const p = await open(), errs = []; p.on('pageerror', (e) => errs.push(e.message.slice(0, 160)));
  try {
    await p.evaluate(async (map) => { const S = SF2.Settings.data; S.quality = 'low'; Object.assign(S.lobby, { map: SF2.MAPS.findIndex((x) => x.id === map), rule: 'tdm', pm: 'ai_tdm', allies: 1, enemies: 1 }); await app.startMatch(); app.loop = () => {}; app.state = 'paused'; }, map);
    const info = await p.evaluate(`(${install})()`);
    const r = await p.evaluate(async ([LET, REASON, file]) => {
      const { m, judge, side, base, points, spares, fwd, D } = LAB, THREE = SF2.THREE, def = m.def, R = app.renderer, sc = m.scene;
      // the odd ones: what is wrong wherever it is used, then for the team that would use it (a shared point: for Alpha and for Bravo)
      const pts = points.map((q, i) => { const own = judge(q.p, q.team), s = side(q.p, 'alpha'); return { i, team: q.team, x: +q.p.x.toFixed(1), y: +q.p.y.toFixed(1), z: +q.p.z.toFixed(1), er: q.er, side: +s.toFixed(2), why: own }; });
      const shared = points.length && !points[0].team, foe = shared ? pts.map((q) => (q.side > 0.5 ? 'alpha' : 'bravo')) : []; // (a shared point is on the enemy's half for one of the two teams)
      const near = shared ? points.filter((q) => ['alpha', 'bravo'].some((t) => Math.hypot(q.p.x - base[t].x, q.p.z - base[t].z) < 0.4 * D)).length : 0;
      // the picture
      const N = m.nav.nodes.filter((n) => n.ok), xs = N.map((n) => n.p.x), zs = N.map((n) => n.p.z), ys = N.map((n) => n.p.y), mn = (a) => a.reduce((s, v) => Math.min(s, v), 1e9), mx = (a) => a.reduce((s, v) => Math.max(s, v), -1e9);
      const x0 = mn(xs) - 6, x1 = mx(xs) + 6, z0 = mn(zs) - 6, z1 = mx(zs) + 6, k = Math.min(1500 / (x1 - x0), 1300 / (z1 - z0)), W = Math.round((x1 - x0) * k), Hh = Math.round((z1 - z0) * k);
      const cut = def.indoor ? mn(ys) + 3 : mx(ys) + 60, cam = new THREE.OrthographicCamera((x0 - x1) / 2, (x1 - x0) / 2, (z1 - z0) / 2, (z0 - z1) / 2, 0.05, 400); cam.position.set((x0 + x1) / 2, cut, (z0 + z1) / 2); cam.up.set(0, 0, -1); cam.lookAt((x0 + x1) / 2, cut - 10, (z0 + z1) / 2); cam.updateMatrixWorld(true);
      sc.fog = null; sc.background = new THREE.Color(0x20242a); if (m.sky) m.sky.visible = false; for (const c of m.combatants) if (c.model) c.model.root.visible = false; for (const mc of m.builder.mechs) for (const q of mc.recs || []) q.dv = true; for (const mc of m.builder.mechs) for (const q of mc.meshes || []) q.visible = true;
      R.setPixelRatio(1); R.setSize(W, Hh); R.setRenderTarget(null); R.shadowMap.autoUpdate = true; R.toneMappingExposure = (def.exposure || 1) * 0.9; for (let i = 0; i < 3; i++) { R.clear(); R.render(sc, cam); await new Promise((ok) => setTimeout(ok, 150)); } R.clear(); R.render(sc, cam);
      const cv = document.createElement('canvas'), FT = '"Microsoft JhengHei", sans-serif'; cv.width = W; cv.height = Hh + 118; const g = cv.getContext('2d'); g.fillStyle = '#14171b'; g.fillRect(0, 0, W, cv.height); g.drawImage(R.domElement, 0, 0); g.fillStyle = 'rgba(12,14,18,.28)'; g.fillRect(0, 0, W, Hh);
      const X = (x) => (x - x0) * k, Z = (z) => (z - z0) * k;
      for (const n of N) { const s = side(n.p, 'alpha'); g.fillStyle = s < 0.5 ? 'rgba(90,165,255,.34)' : 'rgba(255,105,90,.34)'; g.fillRect(X(n.p.x) - 1.3, Z(n.p.z) - 1.3, 2.6, 2.6); }
      const C = { alpha: '#4aa3ff', bravo: '#ff5a4d' }, disc = (x, z, r, f, st, w = 2) => { g.beginPath(); g.arc(X(x), Z(z), r, 0, 7); if (f) { g.fillStyle = f; g.fill(); } if (st) { g.strokeStyle = st; g.lineWidth = w; g.stroke(); } }, txt = (s, x, y, c, f = 15, al = 'center') => { g.font = `bold ${f}px ${FT}`; g.textAlign = al; g.lineWidth = 4; g.strokeStyle = 'rgba(0,0,0,.85)'; g.strokeText(s, x, y); g.fillStyle = c; g.fillText(s, x, y); };
      for (const t of ['alpha', 'bravo']) { for (const q of m.spawns[t].pts) disc(q.x, q.z, 3, C[t]); disc(base[t].x, base[t].z, 26, null, C[t], 4); txt(t === 'alpha' ? '藍隊基地' : '紅隊基地', X(base[t].x), Z(base[t].z) - 33, C[t], 17); }
      for (const z of fwd) { for (const q of z.pts) disc(q.x, q.z, 3, '#fff', C[z.team], 1.5); const q = z.pts[0]; txt(z.team === 'alpha' ? '藍前進' : '紅前進', X(q.x), Z(q.z) + 22, C[z.team], 13); }
      for (const q of spares) disc(q.p.x, q.p.z, 3.4, C[q.team], judge(q.p, q.team).length ? '#ffe000' : 'rgba(0,0,0,.75)', judge(q.p, q.team).length ? 3 : 1.5);
      for (const q of pts) { const c = q.team ? C[q.team] : '#ffd23e', bad = q.why.length; disc(q.x, q.z, 8, c, bad ? '#000' : '#fff', 2.5); if (bad) { g.strokeStyle = '#000'; g.lineWidth = 3; g.beginPath(); g.moveTo(X(q.x) - 5, Z(q.z) - 5); g.lineTo(X(q.x) + 5, Z(q.z) + 5); g.moveTo(X(q.x) + 5, Z(q.z) - 5); g.lineTo(X(q.x) - 5, Z(q.z) + 5); g.stroke(); txt(q.why.map((w) => LET[w]).join(''), X(q.x), Z(q.z) - 12, '#fff', 15); } }
      const cnt = {}; for (const q of pts) for (const w of q.why) cnt[w] = (cnt[w] || 0) + 1; const bad = pts.filter((q) => q.why.length).length;
      txt(`${def.name}（${def.id}）　基地間 ${D.toFixed(0)} m`, 12, Hh + 28, '#fff', 21, 'left'); txt(`${file}　復活點 ${pts.length} 個${shared ? '（兩隊共用）' : `（藍 ${pts.filter((q) => q.team === 'alpha').length}、紅 ${pts.filter((q) => q.team === 'bravo').length}）`}　異常 ${bad} 個`, 12, Hh + 56, bad ? '#ffd23e' : '#8fe388', 17, 'left');
      txt(Object.entries(cnt).map(([w, n]) => `${LET[w]} ${REASON[w]} ×${n}`).join('　') || (pts.length ? '沒有異常點' : '這張圖沒有復活點（回基地復活）'), 12, Hh + 82, '#ddd', 15, 'left'); txt('細點：走得到的地面，藍＝離藍隊基地近、紅＝離紅隊基地近　●黃：兩隊共用　●藍／●紅：該隊專用（小的是備用點，沒有安全的點時才用）　✕：異常', 12, Hh + 106, '#9aa4ae', 13, 'left');
      return { pts, cnt, bad, shared, foe: foe.length, near, png: cv.toDataURL('image/png'), base: [base.alpha, base.bravo].map((v) => [v.x, v.y, v.z].map((q) => +q.toFixed(1))) };
    }, [LET, REASON, FILE === 'index.html' ? '目前' : path.basename(FILE, '.html')]);
    fs.writeFileSync(path.join(OUT, map + '.png'), Buffer.from(r.png.split(',')[1], 'base64')); delete r.png; all[map] = { ...info, ...r };
    rows.push({ map, 'bases m': info.D, points: r.pts.length, odd: r.bad, spares: info.spares, 'spares odd': info.sparesOdd, ...Object.fromEntries(Object.keys(REASON).map((w) => [w, r.cnt[w] || 0])), shared: r.shared ? 'both teams' : 'per team', 'near a base (<0.4 D)': r.near });
    if (process.env.LIST) for (const q of r.pts) if (q.why.length) console.log(`  ${map} #${q.i} ${q.team || '-'} (${q.x}, ${q.y}, ${q.z}) side ${q.side}: ${q.why.map((w) => REASON[w]).join('、')}`);
    if (errs.length) console.log(map, 'page errors', errs.slice(0, 3));
  } catch (e) { console.log(map, 'ERR', String(e).slice(0, 400)); }
  await p.close();
}
fs.writeFileSync(path.join(OUT, 'points.json'), JSON.stringify(all, null, 1));
console.table(rows); const tot = rows.reduce((a, r) => [a[0] + r.points, a[1] + r.odd], [0, 0]); console.log(`${FILE}: ${tot[0]} points on ${rows.length} maps, ${tot[1]} odd → ${OUT}`);
await b.close(); srv.close(); process.exit(0);
