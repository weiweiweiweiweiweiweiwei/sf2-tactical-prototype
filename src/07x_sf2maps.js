import { b64bytes, THREE } from './01_core.js';
import { TRI_SURFACES, TriSoup } from './04_collision.js';
import { MAPS } from './07_maps.js';
import { apexGLTF, sharedRenderer } from './07u_apex.js';
import { TriGround } from './07w_skulltown.js';
/* =====================================================================
   v65o SPECIAL FORCE 2'S OWN MAPS (user 10-29: every regular SF2 map) — built from the user's install by tools/sf2_map_build.mjs:
   the level's static meshes at their own matrices plus its BSP floors / walls in one GLB, and a meta (player starts, ladders),
   shipped as assets/maps/sf2-<map>/map.js (window.SF2_MAPS[id]). The collision is the GLB's own triangles (the sky dome and other
   meshes bigger than 300 m left out), spawns ring each team's SF2 player start, bots sample the floors at run time (navLevels).
   ===================================================================== */
// v68c the collision triangles' fingerprint (FNV-1a over their bytes) and the baked nav's arrays (base64 in nav.js)
function soupHash(P, I) { let h = 0x811c9dc5; for (const A of [P, I]) { const u = new Uint32Array(A.buffer, A.byteOffset, A.byteLength >> 2); for (let i = 0; i < u.length; i++) h = Math.imul(h ^ u[i], 0x01000193) >>> 0; h = Math.imul(h ^ u.length, 0x01000193) >>> 0; } return h.toString(36); }
function sf2NavDecode(N) { const buf = (k, T) => { const b = b64bytes(N[k]); return new T(b.buffer, b.byteOffset, b.byteLength / T.BYTES_PER_ELEMENT); };
  return N._dec || (N._dec = { key: N.key, pos: buf('pos', Float32Array), flags: b64bytes(N.flags), start: buf('start', Uint32Array), to: buf('to', Uint32Array), cost: buf('cost', Float32Array) }); }
const sf2MapScript = (src) => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.async = true; s.onload = res; s.onerror = () => rej(new Error('missing ' + src)); document.head.appendChild(s); });

// v65u user 10-29: Alcatraz and Dust City taken off the map list ("almost unplayable"); the builder and their files stay for
// the 1:1 Desert Camp attempt. true lists them again.
const SF2_LISTED = false;

// v65y side walls for an SF2 step mesh that has none (user 10-29, Desert Camp: dc_stair_003 open on both sides): the steps' top
// outline along the rise axis (the horizontal axis the height follows), stepped, filled down to the mesh's foot at both lateral ends
function stairSides(g, mat) {
  const P = g.attributes.position; if (!P) return null;
  g.computeBoundingBox(); const bb = g.boundingBox, lo = [bb.min.x, bb.min.z], hi = [bb.max.x, bb.max.z], y0 = bb.min.y, NB = 16;
  const prof = (ax) => { const t = new Array(NB).fill(-Infinity); for (let i = 0; i < P.count; i++) { const a = ax ? P.getZ(i) : P.getX(i), k = Math.min(NB - 1, Math.floor((a - lo[ax]) / (hi[ax] - lo[ax] + 1e-6) * NB)); t[k] = Math.max(t[k], P.getY(i)); } return t; };
  const spread = (t) => { const f = t.filter(Number.isFinite); return Math.max(...f) - Math.min(...f); };
  const px = prof(0), pz = prof(1), ax = spread(px) >= spread(pz) ? 0 : 1, top = ax ? pz : px, lat = 1 - ax;
  for (let k = 1; k < NB; k++) if (!Number.isFinite(top[k])) top[k] = top[k - 1]; // (an empty bin keeps its neighbour's height)
  const pos = [], uv = [], at = (a, y, l) => (ax === 0 ? [a, y, l] : [l, y, a]);
  for (const l of [lo[lat], hi[lat]]) for (let k = 0; k < NB; k++) {
    const h = top[k]; if (!Number.isFinite(h) || h <= y0 + 0.02) continue;
    const a0 = lo[ax] + (hi[ax] - lo[ax]) * k / NB, a1 = lo[ax] + (hi[ax] - lo[ax]) * (k + 1) / NB, q = [at(a0, y0, l), at(a1, y0, l), at(a1, h, l), at(a0, h, l)];
    for (const j of [0, 1, 2, 0, 2, 3]) { pos.push(...q[j]); uv.push((j === 1 || j === 2 ? a1 : a0) * 0.5, (j >= 2 ? h : y0) * 0.5); }
  }
  if (!pos.length) return null;
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); sg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); sg.computeVertexNormals();
  return new THREE.Mesh(sg, mat);
}

// v65y an SF2 ladder mesh made climbable (user 10-29, Desert Camp: DC_ladder_001 / S_ladder_004 were scenery): the thin horizontal
// axis of its box is the climb direction, the side that is blocked at mid height is the wall, the floor found on top of the wall
// is the platform; a climb volume and a nav link as MapBuilder.ladder() makes them, without its own rungs
// v66e (user 10-31, Cannon: its two long ladders broke halfway) a long SF2 ladder is several pieces stacked — climbed as one: the
// pieces in one column (same thin axis, centres within 0.3 m, heights touching) become one box, its top the floor found above the last
const _lb = new THREE.Box3(), _lc = new THREE.Vector3();
function sf2Ladders(b, meshes, nav) {
  const boxes = meshes.map((m) => { m.updateMatrixWorld(true); return new THREE.Box3().setFromObject(m); });
  const thin = (q) => q.max.x - q.min.x < q.max.z - q.min.z, cx = (q) => (q.min.x + q.max.x) / 2, cz = (q) => (q.min.z + q.max.z) / 2;
  boxes.sort((p, q) => p.min.y - q.min.y);
  const cols = [];
  for (const q of boxes) {
    const c = cols.find((k) => thin(k) === thin(q) && Math.abs(cx(k) - cx(q)) < 0.3 && Math.abs(cz(k) - cz(q)) < 0.3 && q.min.y <= k.max.y + 0.5);
    if (c) c.union(q); else cols.push(q.clone());
  }
  for (const q of cols) sf2Ladder(b, q, nav);
}
function sf2Ladder(b, box, nav = true) {
  _lb.copy(box); _lb.getCenter(_lc); const sx = _lb.max.x - _lb.min.x, sz = _lb.max.z - _lb.min.z, col = b.col;
  const y0 = _lb.min.y, hw = Math.max(sx, sz) / 2;
  // (the platform lies behind the ladder, −normal: the side whose floor, looked for from above the ladder's top, is the higher one —
  // the triangle collision has no inside, so a 'blocked' test says nothing)
  const top = (nx, nz) => { const g = col.groundBelow(_lc.x - nx * 0.8, _lb.max.y + 1.5, _lc.z - nz * 0.8, 0.15, _lb.max.y - y0 + 2, 0); return g ? g.y : -Infinity; };
  const cand = sx < sz ? [[1, 0], [-1, 0]] : [[0, 1], [0, -1]], [nx, nz] = top(...cand[0]) >= top(...cand[1]) ? cand[0] : cand[1];
  // v66g …but the floor it lets off on is no higher than its own head + 0.6 m (Cannon's watchtowers: 6.0 m ladders up through the
  // hatch of a 5.28 m cabin floor, the cabin's 7.15 m roof behind them taken for the platform — climbers pressed their heads to it);
  // (a floor in front counts too: a climber come up through a hatch stands on it — CharacterMotor._climb)
  const lim = _lb.max.y + 0.6, at = (s) => { const q = col.groundBelow(_lc.x - nx * 0.8 * s, lim, _lc.z - nz * 0.8 * s, 0.15, lim - y0, 0); return q && q.y > y0 + 1 ? q.y : null; };
  const y1 = at(1) ?? at(-1) ?? _lb.max.y - 0.2, x = _lc.x - nx * 0.15, z = _lc.z - nz * 0.15, tx = -nz, tz = nx;
  const P = (a, y, d) => new THREE.Vector3(x + tx * a + nx * d, y, z + tz * a + nz * d);
  const chain = [P(0, y0, 0.95), P(0, y1, -0.95)]; chain.ladder = true; chain.cost = 1.8; if (nav !== false) b.navChains.push(chain); // (v65z def.ladderNav false: players climb, bots take the stairs)
  b.ladders.push({ x, z, y0, y1, nx, nz });
  const vx0 = Math.min(x + nx * 0.8, x - nx * 0.15), vx1 = Math.max(x + nx * 0.8, x - nx * 0.15), vz0 = Math.min(z + nz * 0.8, z - nz * 0.15), vz1 = Math.max(z + nz * 0.8, z - nz * 0.15);
  col.addLadder({ minX: nx ? vx0 : x - hw, maxX: nx ? vx1 : x + hw, minZ: nz ? vz0 : z - hw, maxZ: nz ? vz1 : z + hw, y0: y0 - 0.1, y1: y1 + 0.35, top: y1, nx, nz });
}

// v65z SF2's baked light on one drawn primitive (tools/sf2_map_build.mjs extras), directional: a BSP primitive's NormalizedAverageColor /
// DirectionalMax sheets (uv1 already in them), a placement's rect on its sheets (uv1 × cs + cb), or its per-vertex sample pairs
// (8 bytes a vertex, BGRA twice, the primitives' vertices one after another) — each with the pair's ScaleVectors
function sf2LightOf(src) {
  const gl = src.geometry.userData.lm; if (gl) return { tex: gl.nac, max: gl.max, ns: gl.ns, ms: gl.ms };
  const node = src.userData.lm || src.userData.lmr ? src : src.parent, ud = (node && node.userData) || {};
  if (ud.lm) return { tex: ud.lm.nac, max: ud.lm.max, ns: ud.lm.ns, ms: ud.lm.ms, cs: ud.lm.cs, cb: ud.lm.cb };
  if (!ud.lmr) return {};
  const v = ud._lmr || (ud._lmr = b64bytes(ud.lmr.raw));
  let off = 0; if (node !== src) for (const c of node.children) { if (c === src) break; if (c.isMesh) off += c.geometry.attributes.position.count; }
  return { v, off, ns: ud.lmr.ns, ms: ud.lmr.ms };
}
const SF2_BLACK = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); SF2_BLACK.needsUpdate = true;
const SF2_WHITE = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); SF2_WHITE.needsUpdate = true;
// v68m SF2's maps take their light from the bake (SF2_LMD), so a diffuse-only Lambert draws the same picture as PBR (GGX highlights, the
// sky probe, normal maps) for 27–35 % less GPU on an Intel iGPU (user 12-04 1A, tools/_maplite.mjs: Desert Camp 40 → 26 ms a frame)
const SF2_LITE_KEEP = ['map', 'alphaMap', 'aoMap', 'aoMapIntensity', 'emissive', 'emissiveMap', 'emissiveIntensity', 'side', 'transparent', 'opacity', 'alphaTest', 'alphaHash', 'depthWrite', 'depthTest',
  'blending', 'blendSrc', 'blendDst', 'blendEquation', 'polygonOffset', 'polygonOffsetFactor', 'polygonOffsetUnits', 'name', 'visible', 'fog', 'premultipliedAlpha', 'toneMapped'];
function sf2Lite(mt) {
  if (!mt || !mt.isMeshStandardMaterial) return mt;
  const L = new THREE.MeshLambertMaterial({ color: mt.color.clone() });
  for (const k of SF2_LITE_KEEP) if (mt[k] !== undefined) L[k] = mt[k] && mt[k].isColor ? mt[k].clone() : mt[k];
  L.userData = Object.assign({}, mt.userData); return L;
}
const SF2_SZ = new THREE.Vector3(), SF2_SC = new THREE.Vector3();
// v65z one draw for a material on one light-sheet pair: the placements in world space, plus what the material reads — lmUv (the sheets'
// uv), lmN / lmM (NormalizedAverageColor and DirectionalMax: the ScaleVectors, × the sheets when lmT is 1; the per-vertex samples
// when 0) — lit as UE3 does its directional bake: NormalizedAverageColor × Σ DirectionalMax_i · max(0, n·B_i)² over the HL2 basis B_i,
// n the normal map's tangent-space normal (UE's DirectX green), × 1.2 (= the SimpleLightmap at a flat normal, measured), × π (UE
// multiplies it straight into the albedo, three divides by π); the map's sun stays the dynamic dominant light it is in SF2
const SF2_LMD = `#include <lights_fragment_maps>
	vec3 sf2n = vec3( 0.0, 0.0, 1.0 );
	#ifdef USE_NORMALMAP_TANGENTSPACE
		sf2n = normalize( vec3( mapN.x, - mapN.y, mapN.z ) );
	#endif
	vec3 sf2nac = vLmN, sf2mx = vLmM;
	if ( vLmT > 0.5 ) { sf2nac *= texture2D( sf2Nac, vLmUv ).rgb; sf2mx *= texture2D( sf2Max, vLmUv ).rgb; }
	vec3 sf2d = max( vec3( dot( sf2n, vec3( -0.408248, 0.707107, 0.577350 ) ), dot( sf2n, vec3( -0.408248, -0.707107, 0.577350 ) ), dot( sf2n, vec3( 0.816497, 0.0, 0.577350 ) ) ), 0.0 );
	vec3 sf2L = sf2nac * dot( sf2mx, sf2d * sf2d ) * sf2LmK;
	if ( sf2Cap > 0.0 ) sf2L /= 1.0 + sf2L / sf2Cap; // v66e def.lmCap: a bake far above the rest rolls off (Cannon's capture room, scale 7-10)
	irradiance += sf2L;`;
// v68n the bake's hook on a map material: the light sheets (or an atlas page) and the per-vertex light, SF2_LMD in place of three's own
// light maps; arr: the material's colour comes from a CompressedArrayTexture layer (atUv = uv + layer) in place of map
function sf2LmdHook(mat, sN, sM, def, arr = null) {
  const k = (def.lmK ?? Math.PI) * 1.2;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.sf2Nac = { value: sN }; sh.uniforms.sf2Max = { value: sM }; sh.uniforms.sf2LmK = { value: k }; sh.uniforms.sf2Cap = { value: def.lmCap || 0 }; if (arr) sh.uniforms.sf2Arr = { value: arr };
    sh.vertexShader = 'attribute vec2 lmUv;\nattribute vec3 lmN;\nattribute vec3 lmM;\nattribute float lmT;\nvarying vec2 vLmUv;\nvarying vec3 vLmN;\nvarying vec3 vLmM;\nvarying float vLmT;\n' + (arr ? SF2_AT_V : '')
      + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvLmUv = lmUv; vLmN = lmN; vLmM = lmM; vLmT = lmT;' + (arr ? ' vAtUv = atUv;' : ''));
    sh.fragmentShader = 'uniform sampler2D sf2Nac;\nuniform sampler2D sf2Max;\nuniform float sf2LmK;\nuniform float sf2Cap;\nvarying vec2 vLmUv;\nvarying vec3 vLmN;\nvarying vec3 vLmM;\nvarying float vLmT;\n' + (arr ? SF2_AT_F : '')
      + sh.fragmentShader.replace('#include <lights_fragment_maps>', SF2_LMD).replace('#include <map_fragment>', arr ? SF2_AT_MAP : '#include <map_fragment>');
  };
  mat.customProgramCacheKey = () => (arr ? 'sf2lmdA' : 'sf2lmd');
}
const SF2_AT_V = 'attribute vec3 atUv;\nvarying vec3 vAtUv;\n', SF2_AT_F = 'uniform sampler2DArray sf2Arr;\nvarying vec3 vAtUv;\n', SF2_AT_MAP = 'diffuseColor *= texture( sf2Arr, vAtUv );';
// v68n a placement's size corner to corner, and its centre (world)
function sf2Big(m, src) { const g = src.geometry; if (!g.boundingBox) g.computeBoundingBox(); return g.boundingBox.getSize(SF2_SZ).multiply(SF2_SC.set(Math.abs(m.scale.x), Math.abs(m.scale.y), Math.abs(m.scale.z))).length(); }
// A (v68n): the map's atlas — list is one group of sf2AtlasGroups (one array, alpha cut, shadow, page, square), mats(e) its material
function sf2Merge(list, sheets, def, A = null, mats = null) {
  const lit = Object.keys(sheets).length > 0, m0 = list[0].m, tex = list[0].L.tex, tmax = list[0].L.max;
  let nv = 0, ni = 0; for (const { src } of list) { const g = src.geometry; nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
  const P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), U = new Float32Array(nv * (A ? 3 : 2)), LU = new Float32Array(nv * 2), LN = new Float32Array(nv * 3), LM = new Float32Array(nv * 3), LT = new Float32Array(nv), I = new Uint32Array(ni);
  const C = A ? new Uint16Array(nv * 3) : null; // (v68n the material's colour, linear, a vertex colour: one material for every map of an array)
  const v = new THREE.Vector3(), nm = new THREE.Matrix3(), fb = def.lmFallback || [0.25, 0.25, 0.25];
  let vo = 0, io = 0;
  for (const { m, src, L, at, lr } of list) {
    const g = src.geometry, gp = g.attributes.position, gn = g.attributes.normal, gu = g.attributes.uv, g1 = g.attributes.uv1, n = gp.count, flip = m.matrix.determinant() < 0;
    const tc = C && m.material.color, tr = tc && Math.round(Math.min(1, tc.r) * 65535), tg = tc && Math.round(Math.min(1, tc.g) * 65535), tb = tc && Math.round(Math.min(1, tc.b) * 65535);
    nm.getNormalMatrix(m.matrix);
    for (let i = 0; i < n; i++) {
      const j = vo + i;
      v.fromBufferAttribute(gp, i).applyMatrix4(m.matrix); P[j * 3] = v.x; P[j * 3 + 1] = v.y; P[j * 3 + 2] = v.z;
      if (gn) { v.fromBufferAttribute(gn, i).applyMatrix3(nm).normalize(); N[j * 3] = v.x; N[j * 3 + 1] = v.y; N[j * 3 + 2] = v.z; }
      if (A) { if (gu) { U[j * 3] = gu.getX(i); U[j * 3 + 1] = gu.getY(i); } U[j * 3 + 2] = at.layer; C[j * 3] = tr; C[j * 3 + 1] = tg; C[j * 3 + 2] = tb; }
      else if (gu) { U[j * 2] = gu.getX(i); U[j * 2 + 1] = gu.getY(i); }
      if (L.tex && g1 && A && !lr) for (let c = 0; c < 3; c++) { LN[j * 3 + c] = L.ns[c]; LM[j * 3 + c] = L.ms[c]; } // (its sheets not loaded: the white SF2_WHITE gave)
      else if (L.tex && g1) {
        let x = g1.getX(i), y = g1.getY(i); if (L.cs) { x = x * L.cs[0] + L.cb[0]; y = y * L.cs[1] + L.cb[1]; }
        if (lr) { x = lr.x + x * lr.w; y = lr.y + y * lr.h; } // (v68n its sheets' rect on the atlas page)
        LU[j * 2] = x; LU[j * 2 + 1] = y; LT[j] = 1;
        for (let c = 0; c < 3; c++) { LN[j * 3 + c] = L.ns[c]; LM[j * 3 + c] = L.ms[c]; }
      } else if (L.v) { const q = (L.off + i) * 8, V = L.v; // (B, G, R, A ×2)
        LN[j * 3] = V[q + 2] / 255 * L.ns[0]; LN[j * 3 + 1] = V[q + 1] / 255 * L.ns[1]; LN[j * 3 + 2] = V[q] / 255 * L.ns[2];
        LM[j * 3] = V[q + 6] / 255 * L.ms[0]; LM[j * 3 + 1] = V[q + 5] / 255 * L.ms[1]; LM[j * 3 + 2] = V[q + 4] / 255 * L.ms[2];
      } else for (let c = 0; c < 3; c++) { LN[j * 3 + c] = fb[c]; LM[j * 3 + c] = 1; } // (no bake: a flat mean light)
    }
    const gi = g.index, cnt = gi ? gi.count : n, ix = (k) => vo + (gi ? gi.getX(k) : k);
    for (let k = 0; k + 2 < cnt; k += 3) { I[io++] = ix(k); I[io++] = ix(flip ? k + 2 : k + 1); I[io++] = ix(flip ? k + 1 : k + 2); } // (a mirrored placement wound back, so its faces front the right way)
    vo += n;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  if (A) { geo.setAttribute('atUv', new THREE.BufferAttribute(U, 3)); geo.setAttribute('color', new THREE.BufferAttribute(C, 3, true)); } else geo.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  geo.setAttribute('lmUv', new THREE.BufferAttribute(LU, 2)); geo.setAttribute('lmN', new THREE.BufferAttribute(LN, 3)); geo.setAttribute('lmM', new THREE.BufferAttribute(LM, 3)); geo.setAttribute('lmT', new THREE.BufferAttribute(LT, 1));
  geo.setIndex(new THREE.BufferAttribute(I, 1)); geo.computeBoundingSphere(); geo.computeBoundingBox();
  let mat = m0.material;
  if (A) mat = mats(list[0]);
  else if (lit) {
    mat = sf2Lite(mat); // (v68m Lambert: no normal map — v65z flipped UE3's DirectX-style ones — no sky probe)
    sf2LmdHook(mat, (tex && sheets[tex]) || SF2_WHITE, (tmax && sheets[tmax]) || SF2_WHITE, def);
  }
  const out = new THREE.Mesh(geo, mat); out.name = A ? mat.name + ' ' + list[0].cell + ' ×' + list.length : m0.name.replace(/_\d+$/, '') + ' ×' + list.length + (tex ? ' @' + tex.split('/')[1] : '');
  // v68m small props (grass, sandbags, lamps, boxes under 1.6 m corner to corner) cast no live sun shadow: the bake has theirs, and the
  // shadow pass drew every merged mesh a second time (Desert Camp: 541 → 332 draws a frame without map shadows)
  let big = 0; for (const { m, src } of list) big = Math.max(big, sf2Big(m, src));
  out.castShadow = A ? !!list[0].cast : big > 1.6; out.receiveShadow = true; out.matrixAutoUpdate = false; out.userData.sf2Big = big; // (v68n an atlas group: its materials' rule, sf2 build)
  if (A && out.castShadow && mat.alphaTest > 0) out.customDepthMaterial = mats(list[0], true); // (v68n a cut-out's shadow: its own array's alpha)
  return out;
}

// v68n the map's colour maps in texture arrays and its light sheets on atlas pages (user 12-04 3B): Desert Camp drew 261 merged meshes
// with 261 materials (141 colour maps × 20 light-sheet pairs), and three.js binds a material's textures and uniforms anew each time
// the next draw has another (frozen frame: the map's CPU 5.7 ms, 3.2 ms with one material for all). A KTX2 colour map (v68b: BC7 on
// a desktop) of one size and format is a layer of one CompressedArrayTexture — still compressed, its own mipmaps, a tiling uv still
// tiles — a material's colour a vertex colour; every sheet pair has its rect on one NormalizedAverageColor and one DirectionalMax
// page, 8 texels of its own edge around it (the mipmaps don't bleed into the next). A draw: one array × cut-out or not × shadow or not
// × page × square of the map; one material for every draw of an array. Built once a page load (the map's preload is kept).
const SF2_ARR_BYTES = 96e6, SF2_LM_G = 8; // (one texture at most 96 MB: D3D11 promises 128 MB a resource on any GPU)
function sf2AtOk(mt) {
  const t = mt && mt.map;
  return !!t && t.isCompressedTexture && !t.isCompressedArrayTexture && !!t.mipmaps && t.mipmaps.length > 0 && t.mipmaps.every((q) => q && q.data && q.data.byteLength) && (t.channel || 0) === 0
    && t.wrapS === THREE.RepeatWrapping && t.wrapT === THREE.RepeatWrapping && !t.offset.x && !t.offset.y && t.repeat.x === 1 && t.repeat.y === 1 && !t.rotation
    && !mt.transparent && mt.opacity === 1 && !mt.alphaMap && !mt.aoMap && !mt.emissiveMap && !mt.alphaHash && !mt.polygonOffset && mt.depthWrite && mt.depthTest
    && mt.blending === THREE.NormalBlending && !(mt.emissive && mt.emissive.getHex()) && mt.side === THREE.DoubleSide;
}
let sf2Blit = null;
function sf2BlitTo(R, rt, src, x, y, w, h, r) { // (src's uv r.xy + uv·r.zw into rt's rect x, y, w, h — exact texels at 1:1, its wrap beyond)
  if (!sf2Blit) {
    const mat = new THREE.ShaderMaterial({ uniforms: { t: { value: null }, r: { value: new THREE.Vector4() } }, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      vertexShader: 'uniform vec4 r;\nvarying vec2 vUv;\nvoid main() { vUv = r.xy + uv * r.zw; gl_Position = vec4( position.xy, 0.0, 1.0 ); }',
      fragmentShader: 'uniform sampler2D t;\nvarying vec2 vUv;\nvoid main() { gl_FragColor = texture2D( t, vUv ); }' });
    const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat); q.frustumCulled = false;
    sf2Blit = { mat, scene: new THREE.Scene().add(q), empty: new THREE.Scene(), cam: new THREE.Camera() };
  }
  sf2Blit.mat.uniforms.t.value = src; sf2Blit.mat.uniforms.r.value.set(r[0], r[1], r[2], r[3]);
  rt.viewport.set(x, y, w, h); R.setRenderTarget(rt); R.render(sf2Blit.scene, sf2Blit.cam);
}
// v68n skyline bottom-left packing: each slot (p.sw × p.sh) where its top ends lowest, then leftmost; a new page when one would pass
// hMax → pages [{ items, h }], each item's place for this width in p.at[w]
function sf2Skyline(items, w, hMax) {
  const pages = []; let pg = null, sky = null;
  for (const p of items) {
    for (;;) {
      if (!pg) { pg = { items: [], h: 0 }; pages.push(pg); sky = [{ x: 0, w, y: 0 }]; }
      let at = null;
      for (let i = 0; i < sky.length; i++) {
        const x = sky[i].x; if (x + p.sw > w) break; let y = 0, rem = p.sw;
        for (let j = i; j < sky.length && rem > 0; j++) { y = Math.max(y, sky[j].y); rem -= sky[j].w; }
        if (y + p.sh <= hMax && (!at || y + p.sh < at.top)) at = { x, y, top: y + p.sh };
      }
      if (!at) { if (!pg.items.length) throw new Error('light sheet larger than a page'); pg = null; continue; }
      (p.at || (p.at = {}))[w] = { x: at.x, y: at.y }; pg.items.push(p); pg.h = Math.max(pg.h, at.top);
      const x1 = at.x + p.sw, nx = [];
      for (const s of sky) { const e = s.x + s.w; if (e <= at.x || s.x >= x1) { nx.push(s); continue; } if (s.x < at.x) nx.push({ x: s.x, w: at.x - s.x, y: s.y }); if (e > x1) nx.push({ x: x1, w: e - x1, y: s.y }); }
      nx.push({ x: at.x, w: p.sw, y: at.top }); nx.sort((a, b) => a.x - b.x);
      sky = []; for (const s of nx) { const l = sky[sky.length - 1]; if (l && l.y === s.y && l.x + l.w === s.x) l.w += s.w; else sky.push({ ...s }); }
      break;
    }
  }
  return pages;
}
// → { layer: texture uuid → { chunk, layer }, arrs, rect: 'nac|max' → { page, x, y, w, h } (0–1 on the page), pages: [{ nac, max }] }
function sf2AtlasBuild(R, ents, sheets) {
  const gl = R.getContext(), maxL = gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS), maxT = R.capabilities.maxTextureSize;
  const layer = new Map(), chunks = [], open = new Map();
  for (const { m } of ents) {
    const mt = m.material, t = mt && mt.map; if (!t || layer.has(t.uuid) || !sf2AtOk(mt)) continue;
    const mm = t.mipmaps, bytes = mm.reduce((a, q) => a + q.data.byteLength, 0), k = [mm[0].width, mm[0].height, t.format, t.type, t.colorSpace, mm.length].join('|');
    let ch = open.get(k);
    if (ch && ch.tex[0].mipmaps.some((q, i) => q.data.byteLength !== mm[i].data.byteLength)) continue; // (not one layer's bytes: drawn the old way)
    if (!ch || ch.bytes + bytes > SF2_ARR_BYTES || ch.tex.length >= maxL) { ch = { i: chunks.length, tex: [], bytes: 0 }; chunks.push(ch); open.set(k, ch); }
    layer.set(t.uuid, { chunk: ch.i, layer: ch.tex.length }); ch.tex.push(t); ch.bytes += bytes;
  }
  if (!layer.size) return null;
  const arrs = chunks.map((ch) => {
    const t0 = ch.tex[0], n = ch.tex.length;
    const mips = t0.mipmaps.map((q, i) => { const L = q.data.byteLength, d = new Uint8Array(L * n); ch.tex.forEach((t, j) => { const s = t.mipmaps[i].data; d.set(new Uint8Array(s.buffer, s.byteOffset, L), j * L); }); return { data: d, width: q.width, height: q.height }; });
    const a = new THREE.CompressedArrayTexture(mips, mips[0].width, mips[0].height, n, t0.format, t0.type);
    a.colorSpace = t0.colorSpace; a.wrapS = a.wrapT = THREE.RepeatWrapping; a.minFilter = t0.minFilter; a.magFilter = t0.magFilter; a.anisotropy = 4; a.generateMipmaps = false; a.needsUpdate = true;
    R.initTexture(a); for (const q of a.mipmaps) q.data = null; return a; // (on the GPU now: its JS copy dropped — nothing uploads it again)
  });
  // the light sheets, pair by pair (one rect on both pages), tallest first
  const pairs = new Map(); for (const { L } of ents) if (L.tex && sheets[L.tex] && !pairs.has(L.tex + '|' + L.max)) pairs.set(L.tex + '|' + L.max, { tn: sheets[L.tex], tm: sheets[L.max] || SF2_WHITE });
  const G = SF2_LM_G, al = (q) => Math.ceil(q / 16) * 16, list = [...pairs].map(([k, p]) => ({ k, ...p, w: p.tn.image.width, h: p.tn.image.height })).sort((a, b) => b.h - a.h || b.w - a.w);
  for (const p of list) { p.sw = al(p.w + 2 * G); p.sh = al(p.h + 2 * G); }
  // (the page width with the least area: n of the widest sheet across, each page under SF2_ARR_BYTES)
  const wMax = Math.max(16, ...list.map((p) => p.sw)); let W = 0, pgs = list.length ? null : [], best = Infinity;
  for (let n = 1; n <= 8 && n * wMax <= maxT && list.length; n++) {
    const w = n * wMax, hMax = Math.min(maxT, Math.floor(SF2_ARR_BYTES / (w * 4 * 4 / 3))); if (hMax < Math.max(...list.map((p) => p.sh))) break;
    const ps = sf2Skyline(list, w, hMax), area = ps.reduce((a, q) => a + w * q.h, 0); if (area < best) { best = area; W = w; pgs = ps; }
  }
  if (!pgs) throw new Error('light sheets do not fit a page');
  for (const pg of pgs) for (const p of pg.items) Object.assign(p, p.at[W]);
  const rect = new Map(), pages = [], prev = R.getRenderTarget(), ac = R.autoClear; R.autoClear = false;
  try {
    pgs.forEach((pg, pi) => {
      const out = {};
      for (const f of ['tn', 'tm']) {
        const rt = new THREE.WebGLRenderTarget(W, pg.h, { depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, colorSpace: THREE.NoColorSpace, anisotropy: 4 });
        for (const p of pg.items) sf2BlitTo(R, rt, p[f], p.x, p.y, p.sw, p.sh, [-G / p.w, -G / p.h, p.sw / p.w, p.sh / p.h]); // (the gutter: the sheet's own clamped edge)
        rt.texture.generateMipmaps = true; R.setRenderTarget(rt); rt.viewport.set(0, 0, W, pg.h); R.render(sf2Blit.empty, sf2Blit.cam); rt.texture.generateMipmaps = false; // (mipmaps once, all rects in)
        out[f === 'tn' ? 'nac' : 'max'] = rt.texture;
      }
      pages.push(out);
      for (const p of pg.items) rect.set(p.k, { page: pi, x: (p.x + G) / W, y: (p.y + G) / pg.h, w: p.w / W, h: p.h / pg.h });
    });
  } finally { R.setRenderTarget(prev); R.autoClear = ac; }
  for (const p of list) { p.tn.dispose(); if (p.tm !== SF2_WHITE) p.tm.dispose(); } // (their GPU copies: the pages have them now)
  return { layer, arrs, rect, pages, stats: { arrays: arrs.length, layers: layer.size, pages: pages.length, pageSize: W + '×' + pgs.map((q) => q.h).join('/') } };
}
// v68n one build's materials on the atlas: one Lambert per array × cut-out × page (vertex colours: the tints), a depth material per
// array for cut-outs' shadows
function sf2AtlasMats(A, def) {
  const cache = new Map();
  return (e, depth = false) => {
    const at = e.m.material.alphaTest || 0, pg = e.lr ? e.lr.page : 0, k = depth ? 'd' + e.at.chunk : e.at.chunk + '|' + at + '|' + pg;
    let mt = cache.get(k); if (mt) return mt;
    const arr = A.arrs[e.at.chunk];
    if (depth) {
      mt = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
      mt.onBeforeCompile = (sh) => { sh.uniforms.sf2Arr = { value: arr }; sh.vertexShader = SF2_AT_V + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvAtUv = atUv;'); sh.fragmentShader = SF2_AT_F + sh.fragmentShader.replace('#include <map_fragment>', SF2_AT_MAP); };
      mt.customProgramCacheKey = () => 'sf2atD';
    } else {
      const P = A.pages[pg]; mt = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, alphaTest: at }); mt.name = 'sf2 atlas ' + e.at.chunk + (at ? ' cut' : '') + (pg ? ' p' + pg : '');
      sf2LmdHook(mt, P ? P.nac : SF2_WHITE, P ? P.max : SF2_WHITE, def, arr);
    }
    cache.set(k, mt); return mt;
  };
}

// v65z a flight of narrow steps as the ramp SF2 collides with (its static meshes carry a simple collision UModel does not export): the
// treads are the up-facing faces with the most area at each point along the rise axis; a line fitted through them, as wide as they
// are, gives two triangles in place of the mesh's own (Cannon's ms_stair001: 0.2 m treads, narrower than a body — every step blocked)
function sf2StairRamp(o) {
  const g = o.geometry, P = g.attributes.position, I = g.index, n3 = I ? I.count : P.count, at = (k) => (I ? I.getX(k) : k);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), nrm = new THREE.Vector3(), up = [];
  for (let k = 0; k + 2 < n3; k += 3) {
    a.fromBufferAttribute(P, at(k)); b.fromBufferAttribute(P, at(k + 1)); c.fromBufferAttribute(P, at(k + 2));
    nrm.subVectors(b, a).cross(c.clone().sub(a)); const area = nrm.length() / 2; if (area < 1e-5) continue; nrm.normalize();
    if (Math.abs(nrm.y) > 0.8) up.push({ x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3, z: (a.z + b.z + c.z) / 3, area });
  }
  if (up.length < 4) return null;
  // (the railings' caps face up too, along both sides: keep the middle 60 % across — the narrower of the two horizontal spans)
  const ext = (k) => [Math.min(...up.map((f) => f[k])), Math.max(...up.map((f) => f[k]))], ex = ext('x'), ez = ext('z'), latK = ex[1] - ex[0] < ez[1] - ez[0] ? 'x' : 'z', le = latK === 'x' ? ex : ez;
  const mid = up.filter((f) => f[latK] > le[0] + 0.2 * (le[1] - le[0]) && f[latK] < le[1] - 0.2 * (le[1] - le[0]));
  if (mid.length >= 4) up.splice(0, up.length, ...mid);
  const sx = Math.max(...up.map((f) => f.x)) - Math.min(...up.map((f) => f.x)), sz = Math.max(...up.map((f) => f.z)) - Math.min(...up.map((f) => f.z));
  const fit = (ax) => { // least squares y = p + q·t over area-weighted tread centres, t along ax
    let W = 0, T = 0, Y = 0, TT = 0, TY = 0; for (const f of up) { const t = f[ax], w = f.area; W += w; T += w * t; Y += w * f.y; TT += w * t * t; TY += w * t * f.y; }
    const q = (W * TY - T * Y) / (W * TT - T * T || 1), p = (Y - q * T) / W; let err = 0; for (const f of up) err += f.area * Math.abs(f.y - (p + q * f[ax])); return { p, q, err };
  };
  const fx = fit('x'), fz = fit('z'), ax = Math.abs(fx.q) * sx > Math.abs(fz.q) * sz ? 'x' : 'z', L = ax === 'x' ? fx : fz, lat = ax === 'x' ? 'z' : 'x';
  const on = up.filter((f) => Math.abs(f.y - (L.p + L.q * f[ax])) < 0.3); if (on.length < 3) return null;
  const t0 = Math.min(...on.map((f) => f[ax])) - 0.12, t1 = Math.max(...on.map((f) => f[ax])) + 0.12, l0 = (lat === latK ? le[0] : Math.min(...on.map((f) => f[lat]))) + 0.05, l1 = (lat === latK ? le[1] : Math.max(...on.map((f) => f[lat]))) - 0.05;
  // (the ends: the lowest and the highest tread — a least-squares line through all of them overshoots where a landing adjoins)
  on.sort((f, g2) => f.y - g2.y); const lo = on[0], hi = on[on.length - 1], q2 = (hi.y - lo.y) / ((hi[ax] - lo[ax]) || 1), y = (t) => lo.y + q2 * (t - lo[ax]);
  const ta = lo[ax] - Math.sign(hi[ax] - lo[ax]) * 0.15, tb = hi[ax] + Math.sign(hi[ax] - lo[ax]) * 0.15;
  const pt = (t, l) => { const v = new THREE.Vector3(); v[ax] = t; v[lat] = l; v.y = y(t) + 0.03; return v.applyMatrix4(o.matrixWorld); };
  return t0 < t1 ? [pt(ta, l0), pt(ta, l1), pt(tb, l0), pt(tb, l1)] : null;
}

// v65z an SF2 UE3 Terrain (tools/sf2_map_build.mjs meta.terrain, game metres, already in the mirrored-back frame): the height grid
// less its holes, as positions + indices for the triangle soup and a mesh whose material blends the four layers by their painted
// weights (layer 0 underneath, each next one mixed over it by its alpha), tiled every MappingScale quads, turned by MappingRotation
function sf2TerrainGeo(T) {
  const nx = T.nx, ny = T.ny, H = new Float32Array(b64bytes(T.h).buffer), W = b64bytes(T.w);
  const P = new Float32Array(nx * ny * 3), G = new Float32Array(nx * ny * 2), hole = new Set(T.holes || []), I = [];
  const c = Math.cos(T.yaw || 0), sn = Math.sin(T.yaw || 0); // (v65z the actor's yaw about its Location, UE x / y = game x / z here)
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const k = i + j * nx, u = i * T.dx, w = j * T.dz; P[k * 3] = T.x0 + u * c - w * sn; P[k * 3 + 1] = H[k]; P[k * 3 + 2] = T.z0 + u * sn + w * c; G[k * 2] = i; G[k * 2 + 1] = j; }
  for (let j = 0; j + 1 < ny; j++) for (let i = 0; i + 1 < nx; i++) {
    const a = i + j * nx, b = a + nx, c = a + 1, d = b + 1;
    if (hole.has(a)) continue; // (v66g UE3 hides the quad whose first corner is marked: any marked corner widened every hole by a quad — user 10-31, Cannon's 0.64 m crack at a bunker's foot, fallen through)
    I.push(a, b, c, c, b, d); // (normals up: x east, z south)
  }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setAttribute('tgrid', new THREE.BufferAttribute(G, 2));
  geo.setAttribute('tw', new THREE.BufferAttribute(W, 4, true)); geo.setIndex(I); geo.computeVertexNormals(); geo.computeBoundingSphere(); geo.computeBoundingBox();
  return geo;
}
async function sf2TerrainMesh(T, geo, def) {
  const tex = await Promise.all(T.layers.map((L) => (L.tex ? new THREE.TextureLoader().loadAsync(L.tex) : null)));
  for (const t of tex) if (t) { t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; }
  const black = SF2_BLACK, L = T.layers, mat = new THREE.MeshLambertMaterial({ map: tex[0] || black }); // (v68m was Standard, roughness 0.95: the same diffuse look)
  const fb = def.lmFallback || [0.3, 0.3, 0.3], k = def.lmK ?? Math.PI;
  mat.onBeforeCompile = (sh) => {
    for (let i = 1; i < 4; i++) sh.uniforms['tL' + i] = { value: tex[i] || black };
    sh.uniforms.tS = { value: new THREE.Vector4(...[0, 1, 2, 3].map((i) => (L[i] ? L[i].scale : 4))) };
    sh.uniforms.tR = { value: new THREE.Vector4(...[0, 1, 2, 3].map((i) => (L[i] && Math.abs(L[i].rot - 90) < 1 ? 1 : 0))) };
    sh.uniforms.sf2Fb = { value: new THREE.Vector3(fb[0] * k, fb[1] * k, fb[2] * k) };
    sh.vertexShader = 'attribute vec2 tgrid;\nattribute vec4 tw;\nvarying vec2 vTg;\nvarying vec4 vTw;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvTg = tgrid; vTw = tw;');
    sh.fragmentShader = 'uniform sampler2D tL1;\nuniform sampler2D tL2;\nuniform sampler2D tL3;\nuniform vec4 tS;\nuniform vec4 tR;\nuniform vec3 sf2Fb;\nvarying vec2 vTg;\nvarying vec4 vTw;\nvec2 tuv(float s, float r) { vec2 u = vTg / s; return r > 0.5 ? vec2(u.y, -u.x) : u; }\n'
      + sh.fragmentShader.replace('#include <map_fragment>', `vec4 tc = texture2D( map, tuv( tS.x, tR.x ) );
	tc = mix( tc, texture2D( tL1, tuv( tS.y, tR.y ) ), vTw.y );
	tc = mix( tc, texture2D( tL2, tuv( tS.z, tR.z ) ), vTw.z );
	tc = mix( tc, texture2D( tL3, tuv( tS.w, tR.w ) ), vTw.w );
	diffuseColor *= tc;`).replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\n\tirradiance += sf2Fb;');
  };
  mat.customProgramCacheKey = () => 'sf2terrain';
  const mesh = new THREE.Mesh(geo, mat); mesh.name = 'terrain'; mesh.receiveShadow = true; mesh.castShadow = true; mesh.matrixAutoUpdate = false;
  return mesh;
}

// v66a SF2's projected decals (DecalActor, 139 on Desert Camp: stains, posters, sand patches) as quads on the plane they were cast on
// (the component's stored hit: point, normal, tangent along the width, binormal along the height), 1.5 cm off it; one mesh per sheet and
// blend. UE3's BLEND_Modulate multiplies what is behind (its sheet is over white, so its clear part changes nothing); BLEND_Translucent
// blends over it, unlit (MLM_Unlit) or lit by the sun and sky
function sf2Decals(list, dtex) {
  const by = new Map(), out = [];
  for (const q of list) { const k = q.tex + '|' + q.blend + '|' + (q.unlit ? 1 : 0); (by.get(k) || by.set(k, []).get(k)).push(q); }
  for (const [k, qs] of by) {
    const tex = dtex[qs[0].tex]; if (!tex) continue;
    const P = new Float32Array(qs.length * 12), U = new Float32Array(qs.length * 8), I = [], v = new THREE.Vector3();
    qs.forEach((q, i) => {
      const p = new THREE.Vector3(...q.p).addScaledVector(new THREE.Vector3(...q.n), 0.015), t = new THREE.Vector3(...q.t).multiplyScalar(q.w / 2), bn = new THREE.Vector3(...q.b).multiplyScalar(q.h / 2);
      [[-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1], [-1, 1, 0, 1]].forEach(([sx, sy, u, w], j) => { v.copy(p).addScaledVector(t, sx).addScaledVector(bn, sy); P.set([v.x, v.y, v.z], i * 12 + j * 3); U.set([u, w], i * 8 + j * 2); });
      I.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
    });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.BufferAttribute(U, 2)); g.setIndex(I); g.computeVertexNormals();
    const base = { map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };
    const mod = qs[0].blend === 'Modulate', mt = mod ? new THREE.MeshBasicMaterial({ ...base, fog: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor })
      : qs[0].unlit ? new THREE.MeshBasicMaterial(base) : new THREE.MeshLambertMaterial(base); // (v68m was Standard, roughness 1)
    const m = new THREE.Mesh(g, mt); m.name = 'decal_' + k; m.renderOrder = 1; m.receiveShadow = !mod; m.userData.noRay = true; out.push(m);
  }
  return out;
}

/* v67r SF2's Capture-mode console (user 11-18 A, Cannon: "after the 2 minutes the machine in the middle rises"). tower.upk's Kismet:
   LevelLoaded → Delay 119 s → Matinee InterpData_0 moves InterpActor_3 (TW_Satellite_Trigger_001, a 1.28 m block hidden under the
   point's floor) 100 UU up in 1.994 s — keyed from rest to an arrival tangent of 107 UU/s (it comes up with a thump, no ease-out) —
   ending just as the point opens at 120 s. It blocks (bBlockActors): a collision box rises with it and lifts whoever stands there.
   Counted from the start of play like CaptureRule's opening; the host's clock is sent to clients (the 'mech' message). */
class Sf2Riser {
  constructor(b, mesh, R) {
    this.m = b.game; this.col = b.col; this.meshes = [].concat(mesh); this.R = R; this.t = 0; this.y = 0;
    const bb = new THREE.Box3(); for (const ms of this.meshes) { ms.geometry.computeBoundingBox(); bb.union(ms.geometry.boundingBox); }
    this.box = b.col.addBox(bb.min.clone(), bb.max.clone().setY(bb.max.y - 0.04), { material: 'metal', surface: 'metal' });
  }
  _at(t) { // Hermite: rest → dy, the end tangent the Matinee's (×dur)
    const R = this.R, s = Math.min(1, Math.max(0, (t - R.at) / R.dur)), m1 = R.tan * R.dur;
    return R.dy * (3 * s * s - 2 * s * s * s) + m1 * (s * s * s - s * s);
  }
  tick(h) {
    const m = this.m; if (m.phase === 'live' && !m.isClient) this.t += h;
    const y = this._at(this.t), d = y - this.y; if (Math.abs(d) < 1e-5) return;
    this.y = y; for (const ms of this.meshes) { ms.position.y = y; ms.updateMatrix(); } this.col.moveBox(this.box, 0, d, 0); // (sf2Merge's meshes are matrixAutoUpdate false — v67w: it moved in code, not on screen)
    const B = this.box; // whoever stands on its top goes up with it
    for (const c of m.combatants || []) { const p = c.alive && c.motor && c.motor.pos; if (p && p.x > B.min.x - 0.3 && p.x < B.max.x + 0.3 && p.z > B.min.z - 0.3 && p.z < B.max.z + 0.3 && p.y < B.max.y && p.y > B.max.y - 1.3) p.y = B.max.y; }
  }
  render() {}
  interact() { return false; }
  prompt() { return null; }
  netState() { return [+this.t.toFixed(2)]; }
  applyNet(s) { if (s && s.length) this.t = +s[0] || 0; }
}

// <sf2-phys> tools/sf2_physmat.py: material name → penetration class (04_collision PEN); anything not listed is concrete
const SF2_PHYS_SRC = {
  decal: 'MP_VolumeLight M_Env_thick_Smoke_02 az_decal_001_Inst b_roaddecal_003_D01_Mat dc_decal_001_Mat decaltuto_d_001_Mat et_dcdecal_010_mat sh_decal_003_Mat tdecal_002_Mat',
  fabric: 'K511_003_INST Kraz_hood_01_INST M_fabric_002_INST M_fabroc_002_INST camouflage_001_Mat dc_window_003_INST dc_window_006_INST e_carpets001_Inse_carpets001 package_d_002_Mat sr_fabric_001_INST st_fabric_001_INST st_scawning_001_INST st_scawning_003_INST st_washing_002_INST st_washing_003_INST',
  glass: 'BHD_window004_M M_oillamp_002 bottle_diffuse_01_INST mantion_window01_D01_Ins msq_window_002_INST st_junkglass004_h_Mat tr_glass_001 ul_window_001_INST',
  grass: 'CoconutPalm_02_mat_INST Grass_01_mat bhd_banner_01_inst coconutpalm005_D01_Ins dc_flowerpot_001_INST deserttreeleap_diffuse_01_Mat grassnew_d_001_Mat_INST grassnew_d_002_Mat_INST newweed_d_001_Mat palmleaf_d_001_INST rf_grass001_D01_Mat st_bmglass_002_Mat_interactive_INST st_bmtree_003_mat',
  metal: 'AntennaSatelite_01_INST Boiler_Diffuse_01_INST Bucket_diffuse_01_INST DC_humvee_001_INST DC_ladder_001_INST Drum_02_INST E_Irongate_001_INST GoldBar_d_001_Mat GoldPack_d_001_inst HUMVEE_d_fire_INST HUMVEE_d_inside_INST HUMVEE_d_insidefire_INST K511_001_INST Kraz_01_INST M_Framenamo_001 M_Shelf_001 M_frame006_INST M_fridge_001 M_lamp_002_INST M_lamp_004_INST M_lamp_005_INST M_lamp_006_INST M_lamp_007 M_lamp_008_INST M_oillamp_001 M_platform_002 M_pokframe_001 M_prison_door_003 M_transmit_003 M_ulamp_001_INST M_washer_001 Mi_ladder001_D01_Ins S_generator_002_Ins Stryker_01_mat TW_Satellite_Antenna_001_MAT TW_Satellite_Trigger_001_MAT TW_Satellite_Trigger_White_MAT TW_Watchtower_001_INST ac_stair_001_INST airconout_d_003_INST airconout_diffuse_01_INST airconout_diffuse_02_INST ammobox002_D01_Ins az_chain_001_Inst bl_metal_002_1_INST bl_metal_002_INST bus_d_01_INST can_diffuse_01_INST can_diffuse_02_INST ceilingfan_Diffuse_01_INST compressor_d_001_INST container_diffuse_01_Mat dc_aircon_002_INST dc_fence_002_Mat dc_handger_001_INST dc_stair_004_1_Mat dc_stair_004_3_INST dcnew_stair_001_INST door_003_INST door_005_Mat drum_01_INST excavator_d_001_Mat fencepole_diffuse_01_INST fencewire_diffuse_02_INST fmradio_d_001_INST fusebox_d_01_INST fuseboxwire_d_001_Mat highframe_004_INST iraqsign_d_007_INST iraqsign_d_008_INST kitbox_01_INST krazfire_diffuse_01_INST lamp011_D01_Ins m_bottompanel001_Ins m_ceilingduct001_Ins m_metalwall001_Mat metalbarrier_d_001_INST metalfloor001_D01_Ins mk1_d_001_INST mk1_d_002_INST mk1rail_d_001_INST mk1wheel_d_001_INST ms_stair001_INST msq_lamp_001_mat newpipe_d_001_Mat p_framedoor001_Mat p_metaldoor001_Mat p_shower001_Ins ph_d_frame001_Mat_01 ph_frame001_Ins pickupfire_d_001_INST plate_d_003_Mat plate_d_004_Mat radar2_d_001_INST rf_door001_D01_Ins sh_bmpipe_006_INST sh_door_004_INST sh_door_009_INST sh_wall_016_Mat sl_brick_003_Mat sl_metal_001_Mat sl_metal_003_Mat st_bmmotor_006_Mat st_can03_INST st_electronic_002_h_INST st_electronic_003_h_INST st_hornspeaker_001_h_INST st_junk_004_h_INST st_lamp_009_h st_locker_001_INST st_locker_002_INST st_locker_003_INST st_machine_002_hINST st_scaffold_001_h_INST st_sctelegraphlight_001_mat st_serachlight_001_mat st_shelf_001_h_INST st_slamp_001_mat st_steelchair_001_h_INST st_telegraph_001_INST st_ventilator_001_INST st_ventilator_001b_mat st_ventilator_001c_mat trashcan_diffuse_01_INST tw_build_001_INST tw_metal_01_INST tw_metal_02_INST vent_diffuse_01_INST vt_ground_006_INST vt_metal_001_Mat_INST vt_metal_003_INST vt_metal_006__INST vt_sigh_003_INST vt_sigh_004_INST waterpipe_d_001_Mat watertank_diffuse_01_Mat',
  metalthin: 'ac_ground_004_Mat br_metal_002_Mat',
  paper: 'M_paperbox_001 M_paperbox_002 M_skydecal_002 st_fruitbox_002_h_INST st_milk_INST st_paperbox_001_h_INST',
  plastic: 'M_detergent_001 bigbottle_d_001_inst handflare_d_001_INST line_d_001_mat plasticdrum_d_01_INST slumwire_d_001_Mat st_fruitbox_001_h_Mat st_fruitbox_001y_mat vt_wire_002_Mat',
  sand: 'HescoBarrier_d_001_INST Sandbag_diffuse_01_INST TW_ground_001_Mat cementbag_d_001_INST dirtcv_01_mat m_landscape002_Mat terrain_001_Mat tire_d_01_INST tirewall_d_001_INST',
  stone: 'E_Flowerbed_001_INST M_fireplace_001 M_pot_001 dc_cliff_001_INST hr_rock_001_1_Mat',
  wire: 'fencewire_diffuse_01_Mat',
  wood: 'CoconutPalm_01_INST M_desk_001 M_furniture_004 M_furniture_005 M_furniture_007 M_ladder_003 Pallat_01_mat WoodBox_01_INST WoodBox_Diffuse_03_INST WoodPlates_d_001_INST aidbox_d_001_INST ammobox_d_001_INST barrel_diffuse_01_INST bh_build_002_INST bhd_wood_fence_01_inst bobranch_d_001_INST coconutpalm003_D01_Ins dc_chair_001_INST dc_s2sign_001_INST dc_s2sign_002_INST dc_sign_001_INST dc_table_001_INST dc_window_001_Mat dc_window_002_INST dc_window_004_INST dc_window_005_INST dc_window_007_1_INST dc_window_011_INST dc_wood_001_INST deserttree_diffuse_01_INST desk_d_001_INST door_001_1_INST door_002_INST dooryk_d_001_INST fencecon_diffuse_01_INST gst_wood_003_INST st_box_INST st_clothespin_001_INST st_dcsign_001_INST st_dcsign_003_INST st_dcsign_004_INST st_dcsign_005_INST st_fruitbox_003_h_Mat st_mop_001_h_INST tutowoodwall_d_001_INST tutowoodwall_d_002_INST ul_door_001_INST ul_door_002_INST',
};
// </sf2-phys>
let SF2_PHYS = null; // name → TRI_SURFACES id
function sf2PhysId(name) {
  if (!SF2_PHYS) { SF2_PHYS = new Map(); for (const [c, l] of Object.entries(SF2_PHYS_SRC)) for (const n of l.split(' ')) SF2_PHYS.set(n, TRI_SURFACES.indexOf(c)); }
  const n = name || ''; return SF2_PHYS.get(n) ?? SF2_PHYS.get(n.replace(/_\d+$/, '')) ?? 0; // (0 concrete)
}

function sf2TriMap(def) {
  return Object.assign({
    indoor: false, killOutside: false, traversal: false, navClimb: 0.45, navGrid: 1, bodyRadius: 0.25, underFloorAirOnly: true, acoustics: 'indoor', ambience: 'warehouse',
    background: 0x8c9aa6, envIntensity: 0.55, exposure: 1.0, hemi: [0xd8e2ec, 0x5a5048, 0.9],
    sun: { pos: [30, 60, 20], color: 0xfff1de, intensity: 1.6, auto: true }, fog: { color: 0x8c9aa6, near: 80, far: 400 }, shadowFollow: 40,
    async preload() {
      if (this._s2) return;
      const key = this.id, dir = `assets/maps/sf2-${key.slice(4)}/`;
      if (!(window.SF2_MAPS && window.SF2_MAPS[key])) await sf2MapScript(dir + 'map.js');
      if (!(window.SF2_NAV && window.SF2_NAV[key]) && !/[?&]navbake\b/.test(location.search)) await sf2MapScript(dir + 'nav.js').catch(() => {}); // (v68c the baked bot nav, tools/sf2_navbake.mjs — optional)
      const d = window.SF2_MAPS[key], bin = b64bytes(d.glb).buffer; d.glb = null;
      const gltf = await apexGLTF(bin);
      // v65w SF2's world is left-handed: the (x, z, −y) / 100 the builder and UModel share keeps the handedness, so every SF2 map came out
      // mirrored (user 10-29: Desert Camp's hut on the wrong side). One flip of z here mirrors it back — collision winding, starts, ladders follow
      if (this.mirror !== false) gltf.scene.scale.z = -1;
      gltf.scene.updateMatrixWorld(true);
      // collision: every mesh's world triangles (instances share geometry), the sky dome and other huge shells out
      const pos = [], idx = [], tm = [], ramps = [], v = new THREE.Vector3(), box = new THREE.Box3(), size = new THREE.Vector3(), all = new THREE.Box3();
      gltf.scene.traverse((o) => {
        if (!o.isMesh) return;
        const ex = (k) => o.userData[k] || (o.parent && o.parent.userData[k]); // (glTF node extras: on the node, or its group)
        if (ex('colOnly')) o.userData.colOnly = true; else if (ex('nocol')) { o.userData.nocol = true; return; }
        box.setFromObject(o); if (box.getSize(size).length() > 300) { o.userData.sky = true; return; }
        all.union(box);
        if (this.rampStairs && this.rampStairs.test(o.name)) { const q = sf2StairRamp(o); if (q) { // (v65z this stair's ramp, both windings: up whichever way the mesh faces)
          ramps.push(q); const b0 = pos.length / 3; for (const v2 of q) pos.push(v2.x, v2.y, v2.z); idx.push(b0, b0 + 1, b0 + 2, b0 + 2, b0 + 1, b0 + 3, b0, b0 + 2, b0 + 1, b0 + 2, b0 + 3, b0 + 1);
          const sid = sf2PhysId(o.material && o.material.name); tm.push(sid, sid, sid, sid); return; } }
        const g = o.geometry, P = g.attributes.position, base = pos.length / 3, flip = o.matrixWorld.determinant() < 0; // (a mirrored node: its triangles wound the other way round)
        for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld); pos.push(v.x, v.y, v.z); }
        const I = (i) => (g.index ? g.index.getX(i) : i), n3 = g.index ? g.index.count : P.count;
        for (let i = 0; i + 2 < n3; i += 3) if (flip) idx.push(base + I(i), base + I(i + 2), base + I(i + 1)); else idx.push(base + I(i), base + I(i + 1), base + I(i + 2));
        const sid = sf2PhysId(Array.isArray(o.material) ? '' : o.material && o.material.name); for (let i = 0; i + 2 < n3; i += 3) tm.push(sid); // v68m its SF2 physical material (penetration, impacts, footsteps)
      });
      // v65z the map's UE3 Terrain (its ground, tower / Cannon): into the soup and the bounds; drawn in build()
      const TS = d.meta.terrains || (d.meta.terrain ? [d.meta.terrain] : []), tgeos = TS.map(sf2TerrainGeo); // (v65z every Terrain: Desert Camp's two outer dunes)
      for (const tgeo of tgeos) {
        const TP = tgeo.attributes.position, TI = tgeo.index, base = pos.length / 3;
        for (let i = 0; i < TP.count; i++) pos.push(TP.getX(i), TP.getY(i), TP.getZ(i));
        for (let i = 0; i < TI.count; i++) idx.push(base + TI.getX(i));
        const gid = TRI_SURFACES.indexOf('ground'); for (let i = 0; i + 2 < TI.count; i += 3) tm.push(gid); // (SF2's terrain layers are Sand / Soil: sand to the feet, never shot through)
        all.union(tgeo.boundingBox);
      }
      const sP = new Float32Array(pos), sI = new Uint32Array(idx), soup = new TriSoup(sP, sI, 'concrete', new Uint8Array(tm));
      this._navKeyBase = 'sf2|' + (this.mirror !== false) + '|' + soupHash(sP, sI); // (v68c the baked nav's key: these exact triangles)
      if (this.mirror !== false && !d.meta.mirrored) { // (once per page: the starts' z and facing, the ladders' z)
        for (const st of d.meta.starts) { st.pos[2] = -st.pos[2]; st.yaw = Math.PI - st.yaw; }
        for (const l of d.meta.ladders || []) l[2] = -l[2];
        for (const q of (d.meta.decals && d.meta.decals.list) || []) for (const v of [q.p, q.n, q.t, q.b]) v[2] = -v[2]; // (v66a the decals' planes too)
        d.meta.mirrored = true;
      }
      // v65z SF2's baked light (tools/sf2_lightmap.py): its SimpleLightmap sheets, linear, uv as UE stores it (no flip)
      const lm = {};
      await Promise.all(Object.entries(d.meta.lightmaps || {}).map(async ([k, url]) => {
        const t = await new THREE.TextureLoader().loadAsync(url); t.flipY = false; t.colorSpace = THREE.NoColorSpace; t.anisotropy = 4; lm[k] = t;
      }));
      if (d.meta.lut && !this.lutTex) { const t = await new THREE.TextureLoader().loadAsync(d.meta.lut); t.flipY = false; t.colorSpace = THREE.NoColorSpace; t.generateMipmaps = false; t.minFilter = t.magFilter = THREE.LinearFilter; this.lutTex = t; } // (v65z read by the post pass)
      const dtex = {}; // v66a the decal sheets (sRGB colour; tools/sf2_map_build.mjs meta.decals)
      await Promise.all(Object.entries((d.meta.decals && d.meta.decals.tex) || {}).map(async ([k, url]) => { const t = await new THREE.TextureLoader().loadAsync(url); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; dtex[k] = t; }));
      this._s2 = { gltf, soup, ramps, meta: d.meta, lm, dtex, terrains: await Promise.all(TS.map((T, i) => sf2TerrainMesh(T, tgeos[i], this))) };
      this.bounds = { minX: Math.floor(all.min.x) - 2, maxX: Math.ceil(all.max.x) + 2, minZ: Math.floor(all.min.z) - 2, maxZ: Math.ceil(all.max.z) + 2 };
      this.killY = all.min.y - 15;
      const levels = []; for (let y = Math.floor(all.min.y); y <= Math.ceil(all.max.y); y += 0.5) levels.push(y + 0.2); this.navLevels = levels; // v65v slabs every 0.5 m: NavGraph.walkable() takes a floor within ±0.25 m of the slab, so 1 m slabs missed every floor between (SF2's uneven ground: Desert Camp's graph fell into 155 pieces, no path between the bases)
    },
    // v65v every SF2 start of the team (TDM ones, tools/sf2_map_build.mjs) is a spawn point, on the floor and fitting a soldier
    spawnPoints(team, game) {
      // (SF2's TDM starts are spread over the map for respawns; a team's base is its densest cluster — 15 m cells, the starts within 12 m of
      // the densest cell's mean: Desert Camp Alpha 13 at (−15, −30), Bravo 12 at (30, 45) — v65v both teams had spawned in one corner)
      const all = this._s2.meta.starts, mine = all.filter((x) => (x.team === 0 ? 'alpha' : 'bravo') === team), pts = [], col = game.collision, cells = new Map();
      for (const s of mine) { const k = Math.round(s.pos[0] / 15) + ',' + Math.round(s.pos[2] / 15); cells.set(k, (cells.get(k) || []).concat([s])); }
      const best = [...cells.values()].sort((a, c) => c.length - a.length)[0] || [], cx = best.reduce((t, s) => t + s.pos[0], 0) / (best.length || 1), cz = best.reduce((t, s) => t + s.pos[2], 0) / (best.length || 1);
      const base = mine.filter((s) => Math.hypot(s.pos[0] - cx, s.pos[2] - cz) < 12), S = base.length ? base : mine.length ? mine : [all[team === 'alpha' ? 0 : all.length - 1]];
      for (const s of S) {
        const g = col.groundBelow(s.pos[0], s.pos[1] + 1.2, s.pos[2], 0.3, 3, 0);
        if (g && col.fits(s.pos[0], g.y + 0.05, s.pos[2], 0.3, 1.8)) { const p = new THREE.Vector3(s.pos[0], g.y, s.pos[2]); p.spawnYaw = s.yaw; pts.push(p); }
      }
      return { pts: pts.length ? pts : [new THREE.Vector3(...S[0].pos)], yaw: S[0].yaw };
    },
    build(b) {
      b.navKeyBase = this._navKeyBase; const N = window.SF2_NAV && window.SF2_NAV[this.id]; if (N) b.navCache = sf2NavDecode(N); // (v68c)
      const S = this._s2 && this._s2.meta.starts;
      if (S) for (const s of S) { const t = s.team === 0 ? 'alpha' : 'bravo'; b.spawnZone(t, s.pos[0] - 4, s.pos[2] - 4, s.pos[0] + 4, s.pos[2] + 4, s.yaw); }
      if (b.dry) return;
      const { gltf, soup } = this._s2;
      b.col.useTris(soup); b.phys.triGround = new TriGround(soup);
      for (const l of this._s2.meta.ladders || []) b.navExtra.push(new THREE.Vector3(l[0], l[1], l[2])); // (SF2's ladder volumes: climbing is a follow-up)
      // v65z each stair ramp a nav chain foot → head, 1.2 / 1.4 m past its ends (the grid's own links did not climb Cannon's 29° flights)
      for (const q of this._s2.ramps || []) {
        const lo = q[0].clone().add(q[1]).multiplyScalar(0.5), hi = q[2].clone().add(q[3]).multiplyScalar(0.5), [a, c] = lo.y < hi.y ? [lo, hi] : [hi, lo], dir = c.clone().sub(a).setY(0).normalize();
        const foot = a.clone().addScaledVector(dir, -1.2), head = c.clone().addScaledVector(dir, 1.4);
        for (const [e, y0] of [[foot, a.y], [head, c.y]]) { const g = b.col.groundBelow(e.x, y0 + 0.4, e.z, 0.2, 2.2, 0); e.y = g ? g.y : y0; } // (on the floor the flight lands on — Cannon's flights rise 1 m past it)
        const ch = [foot, a.clone().lerp(c, 0.33), a.clone().lerp(c, 0.66), head]; ch.force = true; b.navChains.push(ch);
      }
      // v65z hand-set links (walked by a player first): one starting at a flight's head carries that flight's chain on
      for (const ch of def.navChains || []) {
        const pts = ch.map((q) => new THREE.Vector3(q[0], q[1], q[2])), on = b.navChains.find((c2) => c2[c2.length - 1].distanceTo(pts[0]) < 0.8);
        if (on) on.push(...pts.slice(1)); else b.navChains.push(pts);
      }
      const meshes = []; gltf.scene.traverse((o) => { if (o.isMesh) meshes.push(o); });
      // v65y def.stairMat (user 10-29, Desert Camp: the brick stair dc_stair_002 is the right look): every other stair mesh drawn with it,
      // its iron rails (def.stairKeep materials) left as they are
      const stairMat = def.stairMat && meshes.map((o) => o.material).find((mt) => mt && mt.name === def.stairMat);
      const groups = new Map();
      const ladders = [], riser = [], ents = [];
      for (const src of meshes) {
        if (src.userData.colOnly) continue; // (a blocking volume: in the triangle soup, not drawn)
        // v65y a clone per match (geometry / materials shared): moving the loaded meshes themselves left the map's second match empty
        const m = src.clone(); m.matrixWorld.copy(src.matrixWorld);
        if (stairMat && /^dc_stair_/i.test(m.name) && !Array.isArray(m.material) && !(def.stairKeep || []).includes(m.material.name)) m.material = stairMat;
        m.matrixWorld.decompose(m.position, m.quaternion, m.scale); m.matrixAutoUpdate = false; m.updateMatrix();
        if (def.stairSides && def.stairSides.test(m.name)) { const s = stairSides(src.geometry, m.material); if (s) { s.matrix.copy(m.matrix); b.scene.add(sf2Merge([{ m: s, src: s, L: {} }], this._s2.lm, def)); } } // (v65z lit like the rest: the bake's mean light)
        m.castShadow = !m.userData.sky; m.receiveShadow = true;
        for (const mt of Array.isArray(m.material) ? m.material : [m.material]) { mt.vertexColors = false; mt.side = THREE.DoubleSide; if (mt.map) { mt.map.anisotropy = 4; const c = mt.color; if (Math.abs(c.r - c.g) < 0.02 && Math.abs(c.g - c.b) < 0.02) c.setRGB(1, 1, 1); } } // (v65y UModel gives a plain mesh material a 0.58 grey base colour SF2 does not have — the sand mound by the square came out darker than the BSP sand around it in the same texture; a coloured one is the material's own tint, the hangars' red frames, and stays) // (v65w UModel writes SF2's vertex paint as COLOR_0: multiplied in, it striped crates and benches in rainbow colours)
        if (/ladder/i.test(m.name)) ladders.push(m);
        if (Array.isArray(m.material) || m.userData.sky) { b.scene.add(m); continue; }
        const L = sf2LightOf(src);
        if (def.riser && def.riser.mesh.test(m.name)) { riser.push({ m, src, L }); continue; } // (v67r drawn on its own: it moves)
        ents.push({ m, src, L });
      }
      // v68n the atlas (once a page load: kept with the preload) — then a group is an array × cut-out × shadow × page × map.atlasCell
      // square (64 m: frustum culling still skips what is behind you); a material it can't hold keeps its own draw per sheet pair
      let A = null;
      if (this.atlas !== false && Object.keys(this._s2.lm).length && sharedRenderer()) {
        if (this._s2.atlas === undefined) try { this._s2.atlas = sf2AtlasBuild(sharedRenderer(), ents, this._s2.lm); } catch (e) { console.warn('sf2 atlas', e); this._s2.atlas = null; }
        A = this._s2.atlas;
      }
      const cell = this.atlasCell || 64, bigOf = new Map(); // (shadow or not as before: a material on a sheet pair casts if any of its placements is over 1.6 m)
      if (A) for (const { m, src, L } of ents) { const k = m.material.uuid + '|' + (L.tex || '') + '|' + (L.max || ''); bigOf.set(k, Math.max(bigOf.get(k) || 0, sf2Big(m, src))); }
      for (const e of ents) {
        const { m, src, L } = e, t = A && m.material.map, at = t && sf2AtOk(m.material) && A.layer.get(t.uuid);
        let k;
        if (at) {
          e.at = at; e.lr = L.tex ? A.rect.get(L.tex + '|' + L.max) : null; src.geometry.boundingBox || src.geometry.computeBoundingBox();
          const c = src.geometry.boundingBox.getCenter(SF2_SZ).applyMatrix4(m.matrix); e.cell = Math.floor(c.x / cell) + ',' + Math.floor(c.z / cell);
          e.cast = bigOf.get(m.material.uuid + '|' + (L.tex || '') + '|' + (L.max || '')) > 1.6;
          k = 'A|' + at.chunk + '|' + (m.material.alphaTest || 0) + '|' + (e.cast ? 1 : 0) + '|' + (e.lr ? e.lr.page : 0) + '|' + e.cell;
        } else k = m.material.uuid + '|' + (L.tex || '') + '|' + (L.max || '');
        (groups.get(k) || groups.set(k, []).get(k)).push(e);
      }
      // v65z every placement of one material on one baked-light sheet merged into one mesh carrying SF2's own light (user 10-30: Desert
      // Camp in SF2's look): each placement lights differently, so the v65y instancing gives way to merging — still one draw per
      // material and sheet (nothing raycasts the drawn map: shots and bodies use the triangle soup)
      sf2Ladders(b, ladders, def.ladderNav);
      const mats = A && sf2AtlasMats(A, def);
      for (const list of groups.values()) b.scene.add(list[0].at ? sf2Merge(list, this._s2.lm, def, A, mats) : sf2Merge(list, this._s2.lm, def));
      if (riser.length) { // (v67w one merged mesh per material — the console's body and its screen; all of them rise together)
        const byMat = new Map(); for (const r of riser) (byMat.get(r.m.material.uuid) || byMat.set(r.m.material.uuid, []).get(r.m.material.uuid)).push(r);
        const fb = def.lmFallback || [0.5, 0.5, 0.5], parts = [];
        for (const list of byMat.values()) {
          const rm = sf2Merge(list, this._s2.lm, def), G = rm.geometry; b.scene.add(rm); parts.push(rm);
          // its bake was made down in its pit (black): lit by the map's mean light instead
          for (const [k, v] of [['lmN', fb], ['lmM', [1, 1, 1]]]) { const A = G.getAttribute(k); if (A) { for (let n = 0; n < A.count; n++) A.setXYZ(n, v[0], v[1], v[2]); A.needsUpdate = true; } }
          const T = G.getAttribute('lmT'); if (T) { T.array.fill(0); T.needsUpdate = true; }
        }
        b.mechs.push(new Sf2Riser(b, parts, def.riser));
      }
      for (const t of this._s2.terrains || []) b.scene.add(t);
      if (this._s2.meta.decals) for (const m of sf2Decals(this._s2.meta.decals.list, this._s2.dtex)) b.scene.add(m);
    },
  }, def);
}

// v65o the regular SF2 maps (docs/research/sf2/map-inventory.md), one push each as they are built (docs/loop/SF2_ALL.md M3)
SF2_LISTED && MAPS.push(sf2TriMap({
  id: 'sf2_alcatraz', name: 'SF2 惡魔島', en: 'ALCATRAZ', desc: 'Special Force 2 原版地圖 · 原版模型與擺設 · 三角形碰撞', slogan: '監獄牢房區 · 近距離交戰',
  bounds: { minX: -20, maxX: 20, minZ: -45, maxZ: 45 }, indoor: true, killY: -20,
  shot: { pos: [0, 40, 30], target: [0, 0, 0] }, thumb: { pos: [0, 30, 45], target: [0, 0, 0], fov: 50 },
  objectives: { dom: [[0, 0, -15], [0, 0, 8], [0, 0, 30]], relic: [0, 0, 8], domRadius: 4 },
}));
// v65t 沙漠之都 (user 10-29): SF2's DustCity — the desert town, its BSP streets and walls, 1829 placed meshes; Alpha spawns in the
// north-west corner, Bravo in the south-east (game metres: x −44 … 76, z −38 … 43)
SF2_LISTED && MAPS.push(sf2TriMap({
  id: 'sf2_dustcity', name: 'SF2 沙漠之都', en: 'DUST CITY', desc: 'Special Force 2 原版地圖 · 原版模型與擺設 · 三角形碰撞', slogan: '沙漠城鎮 · 巷戰與屋頂狙擊',
  bounds: { minX: -46, maxX: 78, minZ: -46, maxZ: 46 }, indoor: false, killY: -20,
  shot: { pos: [16, 70, 60], target: [16, 0, 0] }, thumb: { pos: [16, 80, 70], target: [16, 0, 0], fov: 55 },
  objectives: { dom: [[-12, 0, -22], [8, 0, 0], [28, 0, 22]], relic: [8, 0, 0], domRadius: 5 },
}));

export { sf2TriMap };

// v65v Desert Camp (user 10-29: 1:1, the SF2 map to keep) — every placed mesh incl. SFStaticMeshActor / SFKActorNoSync (archetype meshes),
// collision as SF2 sets it (components with CollideActors / BlockActors off left out, its 29 blocking volumes in); Alpha (TDM starts)
// south of the square, Bravo north (game metres, mirrored back v65w: x −36 … 55, z −57 … 30)
MAPS.push(sf2TriMap({
  id: 'sf2_desertcamp', name: 'SF2 沙漠營地', en: 'DESERT CAMP', desc: 'Special Force 2 原版地圖 1:1 · 原版模型、擺設與碰撞', slogan: '沙漠營地 · 中央廣場與兩側巷道',
  bounds: { minX: -53, maxX: 59, minZ: -59, maxZ: 35 }, indoor: false, killY: -20,
  shot: { pos: [10, 60, -70], target: [10, 0, -12] }, thumb: { pos: [10, 70, -80], target: [10, 0, -12], fov: 55 },
  objectives: { dom: [[-4, 0, 12], [3, 0, -7], [9, 0, -26]], relic: [3, 0, -7], domRadius: 5 },
  // v65y SF2's own light: DominantDirectionalLight_0 (Pitch −10016, Yaw −1120992 → 55° up from 322°; LightColor 251/219/199), the
  // fill turned down and warmed (the old blue-grey sky fill washed the sand-white walls out and hid every shadow), a warm haze
  background: 0xcdbb9c, envIntensity: 0, exposure: 0.8, hemi: [0xe6d6bc, 0x6a5440, 0.35], // (v65z a little sky for what the bake does not light: soldiers, dropped guns)
  sun: { pos: [-32, 57, 25], color: 0xfbdbc7, intensity: 2.5, auto: false }, fog: { color: 0xcdbb9c, near: 90, far: 420 },
  lmEnv: 0, lmK: 3.14, stairMat: 'dc_stair_002_INST', stairKeep: ['dcnew_stair_001_INST'], stairSides: /^dc_stair_003/i,
}));

// v65z 邊境要塞 (user 10-30: S.K.I.L.L. Special Force 2's Cannon — its install name `tower`, the anti-satellite base of SF2's
// 佔領模式 / SFCaptureGame): one capture point on the roof of the central building under the satellite antenna (SFCaptureVolume_0,
// UE (−320, 768, 704)); its DominantDirectionalLight 38° up from 43°, brightness 3.5 (Desert Camp's 5 → 2.5 here); Alpha's base south (z −30), Bravo's north (z +43), a watchtower at each (game metres: x −32 … 25, z −33 … 49)
MAPS.push(sf2TriMap({
  id: 'sf2_tower', name: 'SF2 邊境要塞', en: 'CANNON', desc: 'Special Force 2 原版地圖 1:1 · 佔領模式專用 · 原版模型、擺設、碰撞與烘焙光照', slogan: '反衛星基地 · 中央據點爭奪',
  bounds: { minX: -34, maxX: 27, minZ: -35, maxZ: 51 }, indoor: false, killY: -20,
  shot: { pos: [-3, 45, -50], target: [-3, 0, 8] }, thumb: { pos: [-3, 55, -60], target: [-3, 0, 8], fov: 55 },
  objectives: { cap: [-3.2, 6.3, 7.68], capRadius: 2.4, dom: [[-3, 0, -20], [-3.2, 6.3, 7.68], [-6, 0, 36]], relic: [-3.2, 6.3, 7.68], domRadius: 4 },
  background: 0xc9c2b4, envIntensity: 0, exposure: 0.95, hemi: [0xe6dcc8, 0x6a5a48, 0.35], lmFallback: [0.5, 0.48, 0.45], // (v65z brighter: its terrain has no bake, the mean light carries it)
  sun: { pos: [-40, 43, -38], color: 0xfff0d8, intensity: 1.75, auto: false }, fog: { color: 0xc9c2b4, near: 90, far: 420 },
  lmEnv: 0, lmK: 3.14, rampStairs: /^ms_stair/i, lmCap: 4, // (v66e user 10-31: the capture room's bake, scale 7–10 against 3.4 below, burnt white through the map's steep LUT — rolled off)
  ladderNav: false, // (its tower ladders: bots stuck at their heads)
  riser: { mesh: /^TW_Satellite_Trigger_001/, at: 119, dur: 1.994, dy: 1, tan: 1.07 }, // v67r the console under the point (SF2's InterpActor_3, docs/research/sf2/cannon-capture-rise.md)
}));
