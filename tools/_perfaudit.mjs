// Performance audit (12-02, measure only): what each map asks of the GPU, and how much of it a wall hides.
// Per map: scene objects / triangles / unique materials / textures (and their memory), then from up to 10 real
// soldier viewpoints (eye height, their facing): draw calls and triangles of one frame, and how many of the objects
// inside the view cone sit wholly behind walls (every sample of their box blocked by collision geometry) — the share an
// occlusion-culling pass could skip. Large merged meshes (box diagonal > 40 m) can never be culled that way; counted apart.
//   node tools/_perfaudit.mjs [map ids or all]
import { chromium } from 'playwright'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const ROOT = process.cwd(), T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.json': 'application/json', '.cube': 'text/plain' };
const srv = http.createServer((q, s) => { const p = path.join(ROOT, decodeURIComponent(new URL(q.url, 'http://x').pathname)); if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': T[path.extname(p).toLowerCase()] || 'application/octet-stream' }); fs.createReadStream(p).pipe(s); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}/index.html` + (process.env.Q ? '?' + process.env.Q : ''); // e.g. Q=ktx2=map_ktx2
const b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const page = await b.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto(base); await page.waitForFunction(() => window.app && window.SF2);
const all = await page.evaluate(() => SF2.MAPS.map((m, i) => ({ i, id: m.id, name: m.name })));
const want = process.argv[2] && process.argv[2] !== 'all' ? process.argv[2].split(',').map(Number) : all.map((m) => m.i);
const rows = [], tex = [];
for (const i of want) {
  if (i > 0) { await page.goto(base + (base.includes('?') ? '&' : '?') + 'r=' + i); await page.waitForFunction(() => window.app && window.SF2); }
  const r = await page.evaluate(async (map) => {
    const S = SF2.Settings.data; S.quality = 'high'; Object.assign(S.lobby, { map, rule: 'tdm', allies: 5, enemies: 5 });
    await app.startMatch(); app.state = 'playing'; await new Promise((ok) => setTimeout(ok, 3000));
    const T3 = SF2.THREE, m = app.match, cam = m.camera, col = m.collision;
    const meshes = []; const geos = new Set(), mats = new Set(), texs = new Map();
    m.scene.traverseVisible((o) => {
      if (!o.isMesh && !o.isPoints && !o.isLine) return;
      const g = o.geometry, n = g.index ? g.index.count / 3 : (g.attributes.position ? g.attributes.position.count / 3 : 0), inst = o.isInstancedMesh ? o.count : 1;
      meshes.push({ o, tris: n * inst }); geos.add(g);
      for (const mt of [].concat(o.material)) { if (!mt) continue; mats.add(mt); for (const k in mt) { const t = mt[k]; if (t && t.isTexture && !texs.has(t)) texs.set(t, k); } if (mt.uniforms) for (const u of Object.values(mt.uniforms)) if (u && u.value && u.value.isTexture && !texs.has(u.value)) texs.set(u.value, 'uniform'); }
    });
    let texBytes = 0; const big = [];
    for (const [t, slot] of texs) {
      const im = t.image, w = (im && (im.width || (im.data && im.width))) || 0, h = (im && im.height) || 0; if (!w || !h) continue;
      const bpp = t.isCompressedTexture ? 1 : (t.type === T3.HalfFloatType ? 8 : t.type === T3.FloatType ? 16 : 4), depth = (im.depth || 1);
      const bytes = t.isCompressedTexture && t.mipmaps ? t.mipmaps.reduce((s2, mm) => s2 + (mm.data ? mm.data.byteLength : 0), 0) : w * h * depth * bpp * (t.generateMipmaps !== false && !t.isDataTexture ? 4 / 3 : 1); texBytes += bytes;
      big.push({ name: (t.name || (im.src ? im.src.split('/').pop().slice(0, 40) : '') || slot), w, h, mb: +(bytes / 1048576).toFixed(1) });
    }
    big.sort((a, b) => b.mb - a.mb);
    // viewpoints: living soldiers' eyes, facing their yaw
    const views = m.combatants.filter((c) => c.alive !== false).slice(0, 10).map((c) => ({ p: c.motor && c.motor.pos, yaw: c.yaw || 0 })).filter((v) => v.p);
    const fr = new T3.Frustum(), M = new T3.Matrix4(), bx = new T3.Box3(), V = new T3.Vector3(), E = new T3.Vector3(), D = new T3.Vector3();
    const info = app.renderer.info; const per = [];
    for (const v of views) {
      cam.position.set(v.p.x, v.p.y + 1.6, v.p.z); cam.rotation.set(0, v.yaw, 0); cam.updateMatrixWorld(true);
      M.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); fr.setFromProjectionMatrix(M);
      let inObj = 0, inTris = 0, hidObj = 0, hidTris = 0, hugeObj = 0, hugeTris = 0;
      for (const { o, tris } of meshes) {
        if (o.frustumCulled === false) { inObj++; inTris += tris; continue; } // always drawn (fx, skinned soldiers, view model)
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); bx.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
        if (o.isInstancedMesh) { inObj++; inTris += tris; continue; }
        if (!fr.intersectsBox(bx)) continue;
        inObj++; inTris += tris;
        if (bx.getSize(V).length() > 40) { hugeObj++; hugeTris += tris; continue; }
        if (bx.distanceToPoint(cam.position) < 3) continue;
        let seen = false; const lo = bx.min, hi = bx.max;
        const pts = [[.5, .5, .5]]; for (const x of [0.05, 0.95]) for (const y of [0.05, 0.95]) for (const z of [0.05, 0.95]) pts.push([x, y, z]);
        for (const [fx, fy, fz] of pts) {
          E.set(lo.x + (hi.x - lo.x) * fx, lo.y + (hi.y - lo.y) * fy, lo.z + (hi.z - lo.z) * fz);
          D.subVectors(cam.position, E); const d = D.length(); if (d > 0.4) E.addScaledVector(D, 0.35 / d); // pull the sample out of its own surface
          if (col.segmentClear(cam.position, E)) { seen = true; break; }
        }
        if (!seen) { hidObj++; hidTris += tris; }
      }
      info.autoReset = false; info.reset(); app.post.render(0, true); const calls = info.render.calls, ftris = info.render.triangles; info.autoReset = true;
      per.push({ calls, ftris, inObj, inTris, hidObj, hidTris, hugeObj, hugeTris });
    }
    const avg = (k) => per.length ? Math.round(per.reduce((a, x) => a + x[k], 0) / per.length) : 0;
    const totTris = meshes.reduce((a, x) => a + x.tris, 0);
    return { id: m.def.id, meshes: meshes.length, totTris, geos: geos.size, mats: mats.size, texs: texs.size, texMB: +(texBytes / 1048576).toFixed(0), big: big.slice(0, 4),
      views: per.length, calls: avg('calls'), frameTris: avg('ftris'), inObj: avg('inObj'), hidObj: avg('hidObj'), inTris: avg('inTris'), hidTris: avg('hidTris'), hugeObj: avg('hugeObj'), hugeTris: avg('hugeTris') };
  }, i).catch((e) => ({ id: all[i] && all[i].id, err: e.message.slice(0, 160) }));
  if (r.err) { console.log(r.id, 'ERR', r.err); continue; }
  const k = (n) => n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n);
  rows.push({ map: r.id, objects: r.meshes, sceneTris: k(r.totTris), mats: r.mats, texs: r.texs, texMB: r.texMB, drawCalls: r.calls, frameTris: k(r.frameTris),
    'inView obj': r.inObj, 'hidden obj': `${r.hidObj} (${r.inObj ? Math.round(100 * r.hidObj / r.inObj) : 0}%)`, 'hidden tris': `${k(r.hidTris)} (${r.inTris ? Math.round(100 * r.hidTris / r.inTris) : 0}%)`, 'huge merged': `${r.hugeObj} / ${k(r.hugeTris)}` });
  tex.push({ map: r.id, top: r.big.map((t) => `${t.name} ${t.w}x${t.h} ${t.mb}MB`).join(' · ') });
  console.log('done', r.id);
}
console.table(rows); for (const t of tex) console.log(t.map, '|', t.top);
await b.close(); srv.close(); console.log('AUDIT_OK');
