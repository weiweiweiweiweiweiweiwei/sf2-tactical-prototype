/* =====================================================================
   MODELS — procedural high-detail weapons (side-profile extrusions,
   bevels, picatinny teeth, holo sight, engraved suppressor, translucent
   magazine), gloved hands/arms, third-person guns and soldiers.
   Gun space: forward = -Z, up = +Y, bore axis on y = 0.
   Profile coordinates (u, v): u = distance forward, v = up.
   ===================================================================== */
import { APEX_OPTICS, b64bytes, DRACOLoader, GLTFLoader, mergeGeometries, RoundedBoxGeometry, SkeletonUtils, THREE, WEAPON_DATABASE } from './01_core.js';
import { SF2Camo, SF2Flash, SF2Rig } from './09c_sf2rig.js';
class GunMats {
  constructor(tf) {
    const wear = tf.surface('gunWear'), fab = tf.surface('fabric');
    const P = (o) => { const m = new THREE.MeshPhysicalMaterial(o); m.userData.keep = true; return m; };
    const metal = (color, rough = 0.25, metalness = 0.85, cc = 0.1) => P({ color, metalness, roughness: rough, clearcoat: cc, clearcoatRoughness: 0.3, roughnessMap: wear.roughnessMap, normalMap: wear.normalMap, normalScale: new THREE.Vector2(0.35, 0.35) });
    this.black = metal(0x4a4f57, 0.36, 0.74, 0.1); // hard-anodised aluminium: dark, satin metal (PBR 0.7–0.95 metalness)
    this.steel = metal(0x575c63, 0.3, 0.9, 0.05);
    this.bright = metal(0x9ea3a9, 0.22, 1, 0.05);
    this.gold = metal(0xe2b24c, 0.2, 1, 0.3);
    this.goldDark = metal(0xa77d2c, 0.32, 1, 0.2);
    this.goldSatin = metal(0xf0c25a, 0.38, 1, 0.35); this.goldSatin.normalScale.set(0.1, 0.1); // v45 Blender G36C: big flat faces need a satin finish or they mirror the dark room
    this.blade = metal(0xd2d8dd, 0.16, 1, 0.2);
    this.polymer = P({ color: 0x262628, metalness: 0.1, roughness: 0.7, roughnessMap: wear.roughnessMap, normalMap: wear.normalMap, normalScale: new THREE.Vector2(0.5, 0.5) });
    this.rubber = P({ color: 0x131313, metalness: 0, roughness: 0.92 });
    this.tan = P({ color: 0x8a7654, metalness: 0.1, roughness: 0.65, roughnessMap: wear.roughnessMap, normalMap: wear.normalMap, normalScale: new THREE.Vector2(0.4, 0.4) });
    this.magClear = P({ color: 0x241f1a, metalness: 0.1, roughness: 0.25, transparent: true, opacity: 0.78, clearcoat: 0.6 });
    this.lens = P({ color: 0x7fb4c8, metalness: 0, roughness: 0.02, transparent: true, opacity: 0.12, envMapIntensity: 2, depthWrite: false });
    this.lensDark = P({ color: 0x0b2a3a, metalness: 1, roughness: 0.05, emissive: 0x061a26, emissiveIntensity: 1 });
    this.glove = P({ color: 0x2b2a26, metalness: 0, roughness: 0.95, map: fab.map, normalMap: fab.normalMap });
    this.sleeve = P({ color: 0x3b4430, metalness: 0, roughness: 0.95, map: fab.map, normalMap: fab.normalMap });
    this.dotW = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 1, 1).multiplyScalar(1.6) }); this.dotW.userData.keep = true;
    this.dotG = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.4, 1, 0.5).multiplyScalar(2.5) }); this.dotG.userData.keep = true;
    const st = tf.suppressorText(); st.repeat.set(1, 1);
    this.suppressor = P({ color: 0x1a1a1a, metalness: 0.6, roughness: 0.45, map: st, clearcoat: 0.2 });
    this.greenPaint = P({ color: 0x3e4a2c, metalness: 0.3, roughness: 0.6 });
    const woodS = tf.surface('wood');
    this.wood = P({ color: 0x8a5a36, metalness: 0, roughness: 0.5, map: woodS.map, normalMap: woodS.normalMap, clearcoat: 0.35, clearcoatRoughness: 0.35 });
    this.woodDark = P({ color: 0x3a2414, metalness: 0, roughness: 0.7 });
    this.redShell = P({ color: 0x9a1c14, metalness: 0.05, roughness: 0.45, clearcoat: 0.4 });
    this.polymerDS = P({ color: 0x1e1e20, metalness: 0.2, roughness: 0.55, side: THREE.DoubleSide });
    this.dotTex = tf.dot();
    this.steelBlue = metal(0x4b4f57, 0.32, 0.9, 0.12); // blued steel
    this.parkerized = metal(0x575b52, 0.48, 0.72, 0.05);
    this.odGreen = P({ color: 0x4a5236, metalness: 0.1, roughness: 0.62, roughnessMap: wear.roughnessMap, normalMap: wear.normalMap, normalScale: new THREE.Vector2(0.45, 0.45) });
    this.bakelite = P({ color: 0x6e2f1c, metalness: 0.05, roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.35 });
    this.grayPaint = P({ color: 0x6b6f72, metalness: 0.4, roughness: 0.5 });
    this.magBlack = P({ color: 0x1b1b1d, metalness: 0.15, roughness: 0.55, roughnessMap: wear.roughnessMap, normalMap: wear.normalMap, normalScale: new THREE.Vector2(0.45, 0.45) });
    this.brass = metal(0xc8963e, 0.3, 1, 0.1);
    this.dotR = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.2, 0.15).multiplyScalar(1.4) }); this.dotR.userData.keep = true;
    this.reticle = tf.reticle(); this.tf = tf; this.apexRet = {}; // (v67c apexRet: the Apex optics' reticles, made on first use)
    this.flashTex = tf.flash();
  }
}

/* v45 Blender gun models: assets/guns/guns.js sets window.GUN_GLB[id] = base64 GLB (file:// friendly). Meshes are named
   '<node>__<material>' in gun space; empties SIGHT / MUZZLE / MUZZLE_S mark the sight axis and the two muzzle ends. */
const GUN_MODELS = {}, GUN_RIGS = {}; // v62 GUN_RIGS: animated first-person rigs (<id>_sf2_rig.glb, see SF2Rig)
const RIG_EYE = { m16a3: 0.055, qbz97: 0.06, g36c_eo: 0.15, m14ebr: 0.15, hk417_rs: 0.15, scarl_eo: 0.15, famas_acog: 0.47, p90_od: 0.15, p90: 0.15, m4a1_eo: 0.15, mg4_od: 0.15 }; // v62z rigs whose eye sits this far behind their SIGHT / DOT mark (WeaponModels._rigOpts; others: as deep as the head bone). v64 the optic rigs: 15 cm — the user's SF2 HK417 Reflex hip shot (10-28: the sight 205 px of 2000 wide at the hip lens), one camera for hip and ADS as in SF2
// v64 an optic's SF2 reticle: [the ring's share of the screen's width when aimed, the ring's diameter in px of its 256 px texture, measured on the diagonal clear of the ticks] — the user's SF2 ADS shots (HK417 Reflex 6 %; G36C EOTech 16.5 % of the height)
// v64g a scoped SF2 gun's model position at the hip (camera space, m): solved so the scope's eyepiece sits where the user's SF2 hip shot
// has it (K14, 10-28: centre 83.5 % / 67.6 % of the screen, radius 6.25 % of its width)
const RIG_HIP = { k14: [0.0217, -1.2026, -0.0378] }; // (projected with the game's own viewmodel camera, tools/out/_k14fit2.mjs: the EYEPIECE end — the lens facing the camera in SF2's shot)
const RIG_RETICLE = { g36c_eo: [0.093, 82], m14ebr: [0.093, 82], hk417_rs: [0.06, 32], scarl_eo: [0.093, 82], m4a1_eo: [0.093, 82], fnf2000: [0.06, 71], famas_acog: [0.006, 64], p90_od: [0.006, 64], p90: [0.006, 64], mg4_od: [0.006, 64] }; // (v66h DotDot: its dot 64 px of 256). The ACOG's ZoomCrosshair stands 32 cm ahead of its mount (the reticle plane far out): its eye 47 cm behind it, 15 behind the eyepiece
// v53 reload pose of the Blender guns: cant the other way (bottom toward the middle of the screen), swing in and lift, so the
// magazine well and the left hand working it stay in view (the procedural guns keep RELOAD_POSE, which rolls them away)
const GLB_RELOAD_POSE = { roll: -0.5, pitch: 0.32, drop: -0.09, shift: 0.08 };
// v65j per-gun loading (guns.js had grown to 60 MB, all parsed at start): tools/guns/pack.mjs writes assets/guns/g/<glb id>.js each
// and assets/guns/index.js (window.GUN_INDEX: the glb ids). loadGunModels() reads the index (+ SF2 flash / camo textures);
// ensureGunModels(defs) fetches and parses only those guns' GLBs (a rig, a Blender model or both); gunModelReady(def) says if done.
const GUN_LOAD = { parsed: new Set(), pending: new Map() }, GUN_OVL = {}; // v65k GUN_OVL: variant overlays (<id>_sf2_ovl, see sf2Variant)
const gunScript = (src) => new Promise((res) => { const s = document.createElement('script'); s.src = src; s.async = true; s.onload = res; s.onerror = res; document.head.appendChild(s); });
function loadGunModels() {
  if (loadGunModels.p) return loadGunModels.p;
  return (loadGunModels.p = Promise.all([window.GUN_INDEX ? null : gunScript('assets/guns/index.js'), window.SF2_FX ? null : gunScript('assets/fx_sf2.js'), window.SF2_CAMO ? null : gunScript('assets/camo_sf2.js')]).then(() => {})); // (v64o SF2's weapon camos, v62m its muzzle-flash textures)
}
// v73a the armory's cards and the line icons, drawn once by tools/_gunpics.mjs (window.GUN_PICS = { cards, icons }: id → data URL); {} when the file is missing
const loadGunPics = () => (window.GUN_PICS ? Promise.resolve() : gunScript('assets/guns/pics.js')).then(() => window.GUN_PICS || {});
const gunGlbIds = (def) => { const I = window.GUN_INDEX || []; return [def.sf2Rig && def.sf2Rig + '_sf2_rig', def.sf2Rig && def.sf2Rig + '_sf2_ovl', def.model, def.id, def.id + '_sf2_rig', def.model + '_sf2_rig', def.model && def.model.replace(/_sf2$/, '') + '_sf2_rig', def.optic && 'apexopt_' + def.optic].filter((k, i, a) => k && a.indexOf(k) === i && I.includes(k)); };
function gunModelReady(def) { return !!def && gunGlbIds(def).every((k) => GUN_LOAD.parsed.has(k)); }
async function parseGunGlb(id) {
  const L = parseGunGlb.L || (parseGunGlb.L = (() => { const L = new GLTFLoader(), D = new DRACOLoader(); D.setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/draco/gltf/'); L.setDRACOLoader(D); return L; })()); // (v49 gunlib GLBs are Draco)
  const b64 = window.GUN_GLB && window.GUN_GLB[id]; if (!b64) return;
  const bin = b64bytes(b64).buffer, gltf = await L.parseAsync(bin, ''), parts = [], marks = {};
  delete window.GUN_GLB[id]; // (the base64 is not needed once parsed)
  if (gltf.animations.length) { GUN_RIGS[id] = gltf; return; }
  if (id.endsWith('_sf2_ovl')) { GUN_OVL[id] = gltf; const b = gltf.scene.userData.sf2Overlay; if (b && b.base) await loadGunGlb(b.base + '_sf2_rig'); return; } // (its base rig too)
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => {
    if (o.isMesh) { const g = o.geometry.clone(); g.applyMatrix4(o.matrixWorld); const nm = o.name.split('__'); parts.push({ node: nm[0], mat: ((o.material && o.material.name) || '').replace('gun:', '') || (nm[1] || '').replace(/_\d+$/, ''), geo: g, material: o.material }); }
    else if (/^(SIGHT|HOOD|MUZZLE|MUZZLE_S|SUPPORT|GRIP|MAGPIV|CHARGEPIV|BOLTPIV|LEVERPIV|EYE|OPT_[a-z_]+)$/.test(o.name)) marks[o.name] = o.getWorldPosition(new THREE.Vector3());
  });
  GUN_MODELS[id] = { parts, marks };
}
async function ensureGunModels(defs) {
  await loadGunModels();
  const ids = [...new Set(defs.filter(Boolean).flatMap(gunGlbIds))].filter((k) => !GUN_LOAD.parsed.has(k));
  await Promise.all(ids.map(loadGunGlb));
}
function loadGunGlb(k) {
  if (!GUN_LOAD.pending.has(k)) GUN_LOAD.pending.set(k, (async () => {
    if (!(window.GUN_GLB && window.GUN_GLB[k])) await gunScript(`assets/guns/g/${k}.js`);
    try { await parseGunGlb(k); } catch (e) { console.warn('gun GLB unavailable, procedural fallback:', k, e && e.message); }
    GUN_LOAD.parsed.add(k);
  })());
  return GUN_LOAD.pending.get(k);
}
// v65k a variant = its base gun's rig + the overlay's attachments (skinned to the same bones, by name) and marks, minus the parts it
// drops (its iron sights); built once and kept in GUN_RIGS like any rig (SF2Rig clones it)
function sf2Variant(rigId) {
  const ov = GUN_OVL[rigId.replace(/_sf2_rig$/, '_sf2_ovl')], info = ov && ov.scene.userData.sf2Overlay, base = info && GUN_RIGS[info.base + '_sf2_rig'];
  if (!base) return null;
  const sc = SkeletonUtils.clone(base.scene), bones = {};
  sc.traverse((o) => { if (o.isBone) bones[o.name] = o; });
  for (const n of info.hide || []) { const o = sc.getObjectByName(n); if (o && o.parent) o.parent.remove(o); }
  ov.scene.updateMatrixWorld(true);
  const rigid = [];
  ov.scene.traverse((o) => {
    if (o.isMesh && !o.isSkinnedMesh) { rigid.push(o); return; } // (v65z a part held by one bone — the optic's reticle quad: skipping it lost SF2's red dot / ring)
    if (!o.isSkinnedMesh) return;
    const m = new THREE.SkinnedMesh(o.geometry, o.material); m.name = o.parent && o.parent !== ov.scene && !o.parent.isScene && !o.parent.isBone ? o.parent.name : o.name; sc.add(m); // (v65z a mesh straight under the glTF's root Group keeps its own name — the reticle quad had become '')
    m.bind(new THREE.Skeleton(o.skeleton.bones.map((b) => bones[b.name]), o.skeleton.boneInverses), o.bindMatrix);
  });
  for (const o of rigid) { const p = o.parent, t = (p && (bones[p.name] || sc.getObjectByName(p.name))) || sc, c = o.clone(); c.name = o.name; t.add(c); } // (same local transform, under the base rig's bone of that name)
  const wr = sc.getObjectByName('weapon_root'), owr = ov.scene.getObjectByName('weapon_root');
  for (const c of owr ? owr.children : []) {
    if (c.isBone) continue;
    let t = wr.children.find((x) => x.name === c.name && !x.isBone); if (!t) { t = new THREE.Object3D(); t.name = c.name; wr.add(t); }
    t.position.copy(c.position);
  }
  return (GUN_RIGS[rigId] = { scene: sc, animations: base.animations });
}

class GunBuilder {
  constructor(M) { this.M = M; this.nodes = { body: { pivot: new THREE.Vector3(), parts: new Map() } }; this.extra = []; }
  node(name, pivot) { this.nodes[name] = { pivot: pivot.clone(), parts: new Map() }; return this; }
  add(geo, mat, node = 'body') {
    let g = geo.index ? geo.toNonIndexed() : geo;
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    g.clearGroups();
    const n = this.nodes[node];
    if (n.pivot.lengthSq() > 0) g.translate(-n.pivot.x, -n.pivot.y, -n.pivot.z);
    if (!n.parts.has(mat)) n.parts.set(mat, []);
    n.parts.get(mat).push(g);
    return g;
  }
  _place(g, x, y, z, rx = 0, ry = 0, rz = 0) { if (rx || ry || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz))); g.translate(x, y, z); return g; }
  box(w, h, d, x, y, z, mat, node, r = 0, rx, ry, rz) {
    const mn = Math.min(w, h, d), ch = r > 0 ? Math.min(r, w / 2, h / 2, d / 2) * 0.999 : mn >= 0.005 ? Math.min(mn * 0.16, 0.0022) : 0;
    const g = ch > 0 ? new RoundedBoxGeometry(w, h, d, r > 0 ? 2 : 1, ch) : new THREE.BoxGeometry(w, h, d);
    return this.add(this._place(g, x, y, z, rx, ry, rz), mat, node);
  }
  // cylinder along Z: r0 at rear (+z), r1 at front (-z); u = forward centre
  cyl(r0, r1, len, x, y, u, mat, node, seg = 18, open = false) {
    const g = new THREE.CylinderGeometry(r1, r0, len, seg, 1, open); g.rotateX(-Math.PI / 2); g.translate(x, y, -u); return this.add(g, mat, node);
  }
  cylAxis(r, len, x, y, u, axis, mat, node, seg = 14) {
    const g = new THREE.CylinderGeometry(r, r, len, seg); if (axis === 'x') g.rotateZ(Math.PI / 2); g.translate(x, y, -u); return this.add(g, mat, node);
  }
  lathe(pts, x, y, mat, node, seg = 22) {
    const g = new THREE.LatheGeometry(pts.map(([r, u]) => new THREE.Vector2(r, u)), seg); g.rotateX(-Math.PI / 2); g.translate(x, y, 0); return this.add(g, mat, node);
  }
  torus(R, r, x, y, u, axis, mat, node) {
    const g = new THREE.TorusGeometry(R, r, 8, 20); if (axis === 'x') g.rotateY(Math.PI / 2); else if (axis === 'y') g.rotateX(Math.PI / 2); g.translate(x, y, -u); return this.add(g, mat, node);
  }
  // Side profile (u forward, v up) extruded across the width, with optional holes.
  prof(pts, width, mat, node, o = {}) {
    const sh = new THREE.Shape(); sh.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) sh.lineTo(pts[i][0], pts[i][1]); sh.closePath();
    for (const hole of o.holes || []) { const hp = new THREE.Path(); hp.moveTo(hole[0][0], hole[0][1]); for (let i = 1; i < hole.length; i++) hp.lineTo(hole[i][0], hole[i][1]); hp.closePath(); sh.holes.push(hp); }
    const bev = o.bevel ?? Math.min(0.002, width * 0.2), depth = Math.max(0.0005, width - bev * 2);
    const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: bev > 0, bevelThickness: bev, bevelSize: bev * 0.8, bevelSegments: 2, curveSegments: 8 });
    const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 8, uv.getY(i) * 8);
    g.rotateY(Math.PI / 2); g.translate(-depth / 2 + (o.x || 0), o.y || 0, 0);
    return this.add(g, mat, node);
  }
  rail(u0, u1, y, mat, node, w = 0.021) {
    const len = u1 - u0; this.box(w, 0.006, len, 0, y + 0.003, -(u0 + len / 2), mat, node);
    for (let u = u0 + 0.004; u < u1 - 0.003; u += 0.01) this.box(w + 0.001, 0.004, 0.0052, 0, y + 0.008, -u, mat, node);
  }
  // Holographic sight on a rail; returns the sight-axis height.
  holo(u0, railY, mat, node = 'body') {
    const M = this.M, base = railY + 0.01, wc = base + 0.0165, ww = 0.03, wh = 0.024, L = 0.045, t = 0.0018;
    this.box(0.036, 0.01, 0.1, 0, railY + 0.005, -(u0 + 0.05), mat, node, 0.002);
    this.box(0.03, 0.0035, 0.05, 0, base + 0.0017, -(u0 + 0.075), mat, node, 0.001);
    this.box(ww + t * 2, t, L, 0, wc + wh / 2 + t / 2, -(u0 + 0.025), mat, node, 0.001);
    for (const sx of [-1, 1]) this.box(t, wh + t, L, sx * (ww / 2 + t / 2), wc, -(u0 + 0.025), mat, node, 0.001);
    this.box(0.004, 0.006, 0.01, 0.019, base - 0.001, -(u0 + 0.07), M.rubber, node);
    this.box(0.004, 0.006, 0.01, 0.019, base - 0.001, -(u0 + 0.086), M.rubber, node);
    const glass = new THREE.PlaneGeometry(ww, wh); glass.translate(0, wc, -(u0 + 0.045)); this.extra.push({ geo: glass, mat: M.lens, node, noAO: true, order: 3 });
    return wc;
  }
  // Tube red-dot sight (open tube, rendered double-sided so the inner wall reads when aiming through it).
  redDot(u0, baseY, mat, node = 'body') {
    const M = this.M, r = 0.0135, L = 0.05, y = baseY + 0.008 + r;
    this.box(0.022, 0.008, 0.036, 0, baseY + 0.004, -(u0 + L / 2), mat, node, 0.002);
    this.cyl(r, r, L, 0, y, u0 + L / 2, M.polymerDS, node, 22, true);
    this.torus(r, 0.0024, 0, y, u0, 'z', mat, node); this.torus(r, 0.0024, 0, y, u0 + L, 'z', mat, node);
    this.box(0.006, 0.007, 0.012, r + 0.003, y, -(u0 + L * 0.45), mat, node, 0.001);
    const glass = new THREE.CircleGeometry(r * 0.94, 22); glass.translate(0, y, -(u0 + L * 0.75)); this.extra.push({ geo: glass, mat: M.lens, node, noAO: true, order: 3 });
    return y;
  }
  build() {
    const group = new THREE.Group(), out = { group, nodes: {} };
    for (const [name, n] of Object.entries(this.nodes)) {
      const obj = name === 'body' ? group : new THREE.Group();
      if (name !== 'body') { obj.position.copy(n.pivot); group.add(obj); }
      for (const [mat, geos] of n.parts) { const m = new THREE.Mesh(mergeGeometries(geos, false), mat); m.castShadow = false; m.receiveShadow = true; obj.add(m); geos.forEach((g) => g.dispose()); }
      out.nodes[name] = obj;
    }
    for (const e of this.extra) {
      const n = this.nodes[e.node]; if (n.pivot.lengthSq() > 0) e.geo.translate(-n.pivot.x, -n.pivot.y, -n.pivot.z);
      const m = new THREE.Mesh(e.geo, e.mat); m.renderOrder = e.order || 0; m.receiveShadow = true; out.nodes[e.node].add(m);
    }
    return out;
  }
}

class WeaponModels {
  constructor(tf) { this.M = new GunMats(tf); this.tpCache = new Map(); this.gltf = new Map(); this.previews = new Map(); }

  // Build the first-person model for a weapon definition: procedural first, then (optionally) an external GLTF/GLB swapped in.
  build(def) {
    const key = def.model || def.id;
    const vm = (key === 'he' || key === 'flash' || key === 'smoke') ? this.grenade(key) : (def.sf2Rig && this.fromRig(def.sf2Rig + '_sf2_rig', this._rigOpts(def))) || (key.startsWith('apex_') ? this.apexGun(def) : this[key](def)); // v62i def.sf2Rig: SF2's own rig, the old model until it is parsed
    if (def.kind !== 'grenade' && def.kind !== 'knife' && !vm.rig) this._fitAds(vm, def); // (a rig's camera is SF2's own)
    if (def.modelUrl) this.attachGLTF(vm, def.modelUrl);
    return vm;
  }
  // v64d a dropped gun (user 10-28: what lies on the floor must be recognisable — it is picked up by sight): the first-person model
  // without arms, frozen into plain meshes once per gun (a skinned rig is baked at its pose; geometry shared by every drop),
  // centred, muzzle toward −Z, real size. Cheap to clone: a drop is a few static meshes, no skeleton.
  dropModel(def) {
    const key = (def.sf2Rig || def.model || def.id) + (def.camo ? ':' + def.camo : ''), c = (this.dropCache || (this.dropCache = new Map())).get(key);
    if (c) return c.clone();
    const vm = this.build(def), g = vm.group, out = new THREE.Group(), v = new THREE.Vector3(), inv = new THREE.Matrix4();
    g.position.set(0, 0, 0); g.rotation.set(0, 0, 0); g.updateMatrixWorld(true); inv.copy(g.matrixWorld).invert();
    g.traverse((o) => {
      if (!o.isMesh || !o.visible || this.isArm(o) || !o.geometry.attributes.position) return;
      const src = o.geometry, geo = new THREE.BufferGeometry(), P = src.attributes.position, pos = new Float32Array(P.count * 3), M = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
      for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i); if (o.isSkinnedMesh) o.applyBoneTransform(i, v); v.applyMatrix4(M); pos.set([v.x, v.y, v.z], i * 3); }
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); if (src.index) geo.setIndex(src.index);
      for (const k of ['uv', 'tangent']) if (src.attributes[k]) geo.setAttribute(k, src.attributes[k]);
      for (const gr of src.groups) geo.addGroup(gr.start, gr.count, gr.materialIndex);
      geo.computeVertexNormals();
      const m = new THREE.Mesh(geo, o.material); m.castShadow = true; out.add(m);
    });
    const box = new THREE.Box3().setFromObject(out), ctr = box.getCenter(new THREE.Vector3());
    for (const m of out.children) m.geometry.translate(-ctr.x, -ctr.y, -ctr.z);
    this.dropCache.set(key, out);
    if (vm.rig && vm.rig.mixer) vm.rig.mixer.stopAllAction();
    return out.clone();
  }

  // v16 ADS eye relief: push the ADS pose forward until nothing that lands in the middle of the view is closer than
  // 13 cm (iron sights), 9 cm (red dot / holo) or 30 cm (pistols, held at arm's length). Otherwise the receiver or
  // the slide sits a few cm from the eye and fills the screen as a black block. The sight line stays on the axis.
  _fitAds(vm, def) {
    if (!this.adsFit) this.adsFit = new Map();
    const fk = def.id + (def.optic ? '@' + def.optic : ''); // (v67b an optic aims elsewhere: its own fit)
    if (this.adsFit.has(fk)) { vm.adsPos.z += this.adsFit.get(fk); return; }
    const minD = vm.eyeRelief || (def.kind === 'pistol' ? 0.3 : vm.reticle ? 0.09 : def.adsType === '2d_scope_overlay' ? 0.07 : 0.13);
    const cam = this._adsCam || (this._adsCam = new THREE.PerspectiveCamera(48, 1.6, 0.01, 10)); cam.updateMatrixWorld();
    const g = vm.group, v = new THREE.Vector3(), p = new THREE.Vector3(), z0 = vm.adsPos.z;
    for (let it = 0; it < 3; it++) {
      g.position.copy(vm.adsPos); g.rotation.copy(vm.adsRot); g.updateMatrixWorld(true);
      let near = Infinity;
      g.traverse((o) => {
        if (!o.isMesh || !o.visible || this.isArm(o)) return;
        const pa = o.geometry.attributes.position;
        for (let i = 0; i < pa.count; i++) { v.fromBufferAttribute(pa, i).applyMatrix4(o.matrixWorld); if (v.z > -0.01) continue; p.copy(v).project(cam); if (Math.abs(p.x) < 0.6 && p.y > -0.6 && p.y < 0.95 && -v.z < near) near = -v.z; }
      });
      if (near >= minD - 0.002) break;
      vm.adsPos.z -= minD - near;
    }
    g.position.copy(vm.hipPos); g.rotation.copy(vm.hipRot); g.updateMatrixWorld(true);
    this.adsFit.set(fk, vm.adsPos.z - z0);
  }
  isArm(o) { return o.material === this.M.glove || o.material === this.M.sleeve || !!o.userData.arm; }
  // GLTF support: the loaded mesh is fitted to the procedural gun's bounds; hands/arms stay procedural. Any failure keeps the fallback mesh.
  async attachGLTF(vm, url) {
    try {
      if (!this.gltf.has(url)) this.gltf.set(url, new GLTFLoader().loadAsync(url));
      const gltf = await this.gltf.get(url), model = gltf.scene.clone(true);
      const g = vm.group, saveP = g.position.clone(), saveR = g.rotation.clone();
      g.position.set(0, 0, 0); g.rotation.set(0, 0, 0); g.updateMatrixWorld(true);
      const ref = new THREE.Box3(); g.traverse((o) => { if (o.isMesh && !this.isArm(o) && o.visible) ref.expandByObject(o); });
      const mb = new THREE.Box3().setFromObject(model), rs = ref.getSize(new THREE.Vector3()), ms = mb.getSize(new THREE.Vector3());
      const k = rs.z / Math.max(1e-4, ms.z); model.scale.setScalar(k);
      const mc = mb.getCenter(new THREE.Vector3()).multiplyScalar(k), rc = ref.getCenter(new THREE.Vector3());
      model.position.copy(rc).sub(mc);
      model.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = true; } });
      g.traverse((o) => { if (o.isMesh && !this.isArm(o)) o.visible = false; });
      g.add(model); vm.gltf = model; g.position.copy(saveP); g.rotation.copy(saveR);
    } catch (e) { console.warn('GLTF model unavailable, using procedural fallback:', url, e && e.message); }
  }
  // Warehouse turntable model (no arms), cached per weapon.
  preview(def) {
    const key = def.id;
    if (this.previews.has(key)) return this.previews.get(key);
    const vm = this.build(def), g = vm.group;
    g.traverse((o) => { if (o.isMesh && this.isArm(o)) o.visible = false; if (o.isSprite) o.visible = false; });
    const inner = new THREE.Group(), holder = new THREE.Group(); inner.add(g); holder.add(inner); inner.rotation.set(0, -Math.PI / 2, 0); holder.updateMatrixWorld(true);
    const box = new THREE.Box3(); g.traverse((o) => { if (o.isMesh && o.visible) box.expandByObject(o); });
    const c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3()), k = 2.3 / Math.max(size.x, size.y * 2.4, 0.2);
    inner.position.copy(c).multiplyScalar(-1); const pivot = new THREE.Group(); pivot.add(holder); holder.scale.setScalar(k);
    this.previews.set(key, pivot);
    return pivot;
  }

  _flash(parent, x, y, u, size) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.M.flashTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, color: new THREE.Color(1, 0.85, 0.6).multiplyScalar(3) }));
    s.position.set(x, y, -u); s.scale.set(size, size, 1); s.visible = false; s.renderOrder = 10; s.userData.baseScale = size; parent.add(s);
    return s;
  }
  // v67c an Apex optic's reticle: its own drawing (TextureFactory.apexReticle), size = its share of the screen's height when aimed (the
  // viewmodel camera's 48° aimed lens), Apex's default red
  _apexReticle(parent, y, key, size) {
    const tex = this.M.apexRet[key] || (this.M.apexRet[key] = this.M.tf.apexReticle(key));
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, blending: THREE.NormalBlending, depthWrite: false, depthTest: true, transparent: true, toneMapped: false, color: new THREE.Color(1, 0.07, 0.04).multiplyScalar(1.25), opacity: 0 }));
    const k = size * 6 * Math.tan((24 * Math.PI) / 180); s.position.set(0, y, -3); s.scale.set(k, k, 1); s.renderOrder = 4; parent.add(s);
    return s;
  }
  _reticle(parent, y, dot = false, scale = 1, rgb = [1, 0.22, 0.16]) { // (v61 rgb: the green tritium dot of an iron front post)
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot ? this.M.dotTex : this.M.reticle, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: true, transparent: true, color: new THREE.Color(...rgb).multiplyScalar(dot ? 3.2 : 2.2), opacity: 0 }));
    s.position.set(0, y, -3); const k = (dot ? 0.075 : 0.32) * scale; s.scale.set(k, k, 1); s.renderOrder = 4; parent.add(s);
    return s;
  }

  // Forearm from wrist to an off-screen elbow + glove cuff.
  arm(gb, wrist, elbow, r = 0.037, node = 'body') {
    const a = new THREE.Vector3(...wrist), b = new THREE.Vector3(...elbow), d = new THREE.Vector3().subVectors(b, a), len = d.length();
    const g = new THREE.CapsuleGeometry(r, len, 4, 12); g.translate(0, len / 2, 0);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize())); g.translate(a.x, a.y, a.z);
    gb.add(g, this.M.sleeve, node);
    const c = new THREE.CylinderGeometry(r + 0.004, r + 0.002, 0.05, 12); c.translate(0, 0.02, 0);
    c.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize())); c.translate(a.x, a.y, a.z);
    gb.add(c, this.M.glove, node);
  }
  // Gloved hand wrapped around a vertical grip (pistol grip).
  gripHand(gb, x, y, u, tilt, trigger = true, node = 'body') {
    const M = this.M;
    gb.box(0.05, 0.075, 0.07, x + 0.004, y, -u, M.glove, node, 0.018, tilt, 0, 0);
    for (let i = 0; i < 3; i++) gb.box(0.056, 0.017, 0.028, x, y - 0.024 + i * 0.019, -(u + 0.036), M.glove, node, 0.007, tilt, 0, 0);
    gb.box(0.018, 0.018, 0.05, x - 0.022, y + 0.03, -(u + 0.012), M.glove, node, 0.008, 0.3, 0.25, 0);
    if (trigger) gb.box(0.014, 0.014, 0.045, x - 0.004, y + 0.04, -(u + 0.05), M.glove, node, 0.006, 0.15, 0, 0);
  }
  // Support hand under a handguard, fingers wrapping the left side.
  supportHand(gb, x, y, u, w = 0.046, node = 'body') {
    const M = this.M;
    gb.box(0.058, 0.024, 0.085, x, y - w / 2 - 0.01, -u, M.glove, node, 0.01);
    for (let i = 0; i < 4; i++) gb.box(0.016, 0.042, 0.018, x - w / 2 - 0.006, y - 0.004, -(u - 0.03 + i * 0.02), M.glove, node, 0.007, 0, 0, 0.25);
    gb.box(0.016, 0.03, 0.05, x + w / 2 + 0.004, y - 0.004, -(u + 0.01), M.glove, node, 0.007, 0, 0, -0.2);
  }

  // v49 any Blender gun built with tools/blender/gunlib.py: '<node>__<material>' parts, hands on GRIP / SUPPORT, sight axis at
  // SIGHT, eye relief from HOOD, mag / charge / bolt pivots at MAGPIV / CHARGEPIV / BOLTPIV. o: skip(node) drops a variant
  // node, muzzle ('MUZZLE_S' …), hip, eye, flash, reticle (false for scopes), reticleScale, eyeRelief, supportW (handguard
  // width the left hand wraps), supportGrip (left hand on a vertical front grip instead of under a handguard), magMove /
  // magRot (reload path of the mag node), reloadPose / boltPose, chargePiv (when the GLB has no CHARGEPIV), magGrip /
  // chargeGrip (where the left hand takes hold, relative to those pivots). Returns null until the GLB has loaded.
  fromGLB(id, o = {}) {
    const G = GUN_MODELS[id]; if (!G || !G.marks.SIGHT) return null;
    const M = this.M, gb = new GunBuilder(M), K = o.marks ? Object.assign({}, G.marks, o.marks) : G.marks; // (v67b o.marks: an optic's sight line)
    const V = THREE.Vector3, magPiv = K.MAGPIV || new V(0, -0.035, -0.03), chPiv = o.chargePiv ? new V(...o.chargePiv) : K.CHARGEPIV || new V(0, 0.024, 0.13);
    gb.node('mag', magPiv).node('charge', chPiv);
    if (K.BOLTPIV) gb.node('bolt', K.BOLTPIV); // v50 bolt action: rolls up around the bore and slides back (SniperRifle.animate)
    // v67j the Apex guns' moving parts (tools/blender/apex_gun_build.py MOVE): slide / cycle / pump slide straight back, the lever swings on LEVERPIV
    const NODES = new Set(G.parts.map((p) => p.node)), MV = ['slide', 'cycle', 'pump', 'lever'].filter((n) => NODES.has(n));
    for (const n of MV) gb.node(n, n === 'lever' && K.LEVERPIV ? K.LEVERPIV : new V());
    const MOVING = new Set(['mag', 'charge', ...(K.BOLTPIV ? ['bolt'] : []), ...MV]);
    const MAT = { tan: M.tan, magClear: M.magClear, gold: M.goldSatin, goldDark: M.goldDark, polymer: M.polymer, rubber: M.rubber, steel: M.steel, black: M.black, bright: M.bright, magBlack: M.magBlack, brass: M.brass, suppressor: M.suppressor, dotW: M.dotW, dotR: M.dotR };
    for (const p of o.extra ? [...G.parts, ...o.extra] : G.parts) { // (v67b o.extra: an optic's parts)
      if (p.mat === 'lens' || (o.skip && o.skip(p.node))) continue;
      if (p.mat.startsWith('tex_') && p.material) p.material.side = THREE.DoubleSide; // (SF2 parts: some come out inside-out)
      const bm = p.node === 'barrel' && (M.apexBarrel || (M.apexBarrel = Object.assign((MAT[p.mat] || M.black).clone(), { name: 'apexbarrel' }))); // (v67i the stabilizer apart: the workshop animates it)
      gb.add(p.geo.clone(), bm || (p.mat.startsWith('tex_') && p.material) || MAT[p.mat] || M.black, MOVING.has(p.node) ? p.node : 'body'); // v61 'tex_*': the GLB's own textured material (SF2 originals)
    }
    const sightY = K.SIGHT.y, mz = K[o.muzzle || 'MUZZLE'] || K.MUZZLE, gu = K.GRIP ? -K.GRIP.z : 0.078, su = K.SUPPORT ? -K.SUPPORT.z : 0.3, sv = K.SUPPORT ? K.SUPPORT.y : -0.028;
    this.arm(gb, [0.02, -0.115, gu + 0.03], [0.19, -0.3, gu + 0.36]); this.gripHand(gb, 0.001, -0.082, -gu, -0.36);
    gb.node('lhand', new V(0, sv, -su)); // v53 left hand + forearm on their own node: reloads move them (Weapon.animate)
    if (o.supportGrip) { this.arm(gb, [-0.036, sv - 0.035, -su + 0.03], [-0.3, -0.32, -su + 0.3], 0.033, 'lhand'); this.gripHand(gb, -0.004, sv, su, -0.08, false, 'lhand'); }
    else { this.arm(gb, [-0.038, sv - 0.032, -su], [-0.3, -0.3, -su + 0.3], 0.033, 'lhand'); this.supportHand(gb, 0, sv + 0.028, su, o.supportW || 0.046, 'lhand'); }
    const b = gb.build(), hoodU = K.HOOD ? -K.HOOD.z : -K.SIGHT.z - 0.025;
    const vm = this._finish(b, { muzzleU: -mz.z, sightY, hipPos: o.hip || [0.14, -0.175, -0.36], adsPos: [0, -sightY, hoodU - (o.eye ?? 0.08)], flash: o.flash ?? 0.2, reticle: o.reticle ?? true, reticleScale: o.reticleScale ?? 0.75, reticleTex: o.reticleTex, reticleSize: o.reticleSize, magMove: o.magMove, magRot: o.magRot });
    if (o.eyeRelief) vm.eyeRelief = o.eyeRelief;
    vm.reloadPose = o.reloadPose || GLB_RELOAD_POSE;
    if (o.boltPose) vm.boltPose = o.boltPose;
    vm.lhand = b.nodes.lhand || null;
    const mg = o.magGrip || [0, -0.1, 0], cg = o.chargeGrip || [-0.035, 0, 0];
    vm.lhandMag = new V(magPiv.x + mg[0], magPiv.y + mg[1], magPiv.z + mg[2]);
    vm.lhandCharge = b.nodes.charge && b.nodes.charge.children.length ? new V(chPiv.x + cg[0], chPiv.y + cg[1], chPiv.z + cg[2]) : null; // no handle: the hand goes straight back
    return vm;
  }

  // v66w an Apex gun (tools/blender/apex_gun_build.py): marks from its own bones — the eye on ja_ads_attachment (eye 0); until the GLB
  // is parsed, a stand-in of its class
  apexGun(def) {
    const stand = { assault: 'm4', smg: 'mp5', lmg: 'm249', sniper: 'm200', shotgun: 'm870', pistol: 'p226' }[def.type] || 'm4';
    // v67b an Apex optic (def.optic, src/01_core.js apexOptic): its model on the gun's OPT_<key> mark, the eye on its sight line (EYE)
    // 6 cm behind its rear, its reticle; the iron sights fold away. A scope (2D overlay) still shows on the gun when not aimed.
    const O = def.optic && GUN_MODELS['apexopt_' + def.optic], G = GUN_MODELS[def.model], at = O && G && G.marks['OPT_' + def.optic];
    if (at && O.marks.EYE) {
      const OD = APEX_OPTICS[def.optic], extra = O.parts.filter((p) => p.mat !== 'lens').map((p) => Object.assign({}, p, { node: 'body', geo: p.geo.clone().translate(at.x, at.y, at.z) }));
      let rear = -Infinity; for (const p of extra) { p.geo.computeBoundingBox(); rear = Math.max(rear, p.geo.boundingBox.max.z); }
      const eye = at.clone().add(O.marks.EYE), V = THREE.Vector3;
      return this.fromGLB(def.model, { extra, marks: { SIGHT: eye, HOOD: new V(0, eye.y, rear) }, skip: (n) => n === 'irons' || (n === 'barrel' && !def.barrelLv), eye: OD.scope ? 0.04 : 0.06, flash: 0.2,
        hip: def.apexHip || (def.type === 'pistol' ? [0.12, -0.15, -0.3] : [0.14, -0.175, -0.36]), reticle: false, reticleTex: OD.scope ? null : def.optic, reticleSize: OD.size }) || this[stand](def);
    }
    return this.fromGLB(def.model, { skip: (n) => n === 'barrel' && !def.barrelLv, eye: 0, flash: 0.2, hip: def.apexHip || (def.type === 'pistol' ? [0.12, -0.15, -0.3] : [0.14, -0.175, -0.36]), reticle: false }) /* (v67a user 11-05 B: Apex iron sights only — no ring of ours on them) */ || this[stand](def); // (v67l the comment had swallowed the stand-in)
  }

  // v62 SF2's own first-person rig (SF2Rig): arms and gun animated by the original clips. The group sits at the eye like any
  // viewmodel but never moves to an ADS pose — Zoom does that — and has no mag / charge / left-hand nodes for Weapon.animate.
  // The muzzle flash rides the MUZZLE mark on weapon_root; the green tritium dot sits on the sight line (x = y = 0).
  // reloadSounds: when SF2's Reload clip pulls the mag (frame 5 of 75), seats it (27) and works the charging handle (55).
  fromRig(id, o = {}) {
    const G = GUN_RIGS[id] || sf2Variant(id); if (!G) return null;
    const rig = new SF2Rig(G, Object.assign({}, o, { reloadSounds: o.reloadSounds || [[0.07, 'magout'], [0.36, 'magin'], [0.73, 'charge']] })), g = new THREE.Group(); g.add(rig.model);
    const V = THREE.Vector3, out = { group: g, nodes: {}, rig, mag: null, bolt: null, slide: null, charge: null, pin: null, nade: null, pump: null, cover: null, lhand: null };
    out.hipPos = new V(); out.adsPos = new V(); out.hipRot = new THREE.Euler(); out.adsRot = new THREE.Euler(); out.magMove = new V(); out.magRot = 0;
    out.muzzle = rig.model.getObjectByName('MUZZLE');
    const sf = new SF2Flash(out.muzzle, o.flashScale ?? 0.4); if (sf.ok) out.sf2flash = sf; else out.flash = this._flash(out.muzzle, 0, 0, 0, o.flash ?? 0.2); // v62m SF2's own flash
    if (o.reticle) out.reticle = this._reticle(g, 0, true, o.reticleScale || 1, [0.25, 1, 0.3]);
    const rm = rig.model.getObjectByName('reticle'), dot = rig.model.getObjectByName('DOT');
    if (rm && rm.material && rm.material.map && dot) { // v64 an optic's own SF2 reticle (EOTech ring / Reflex dot): its quad's texture on the sight line
      // as SF2 draws it (the user's G36C EOTech ADS shot, 10-28 — a 4:3 frame stretched to 16:9, the ring an ellipse: only heights
      // compare): solid red, the ring o.reticle[0] of the screen's width at the aimed lens o.adsHFov (RIG_RETICLE)
      // (the ring is 96 of the texture's 256 px)
      rm.visible = false;
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: rm.material.map, blending: THREE.NormalBlending, depthWrite: false, depthTest: true, transparent: true, toneMapped: false, color: new THREE.Color(1.8, 0.07, 0.05), opacity: 0 }));
      const [rw, rpx] = o.sf2Reticle || [0.097, 96], k = 2 * 3 * rw * Math.tan(((o.adsHFov || 40) * Math.PI) / 360) / (rpx / 256); s.position.set(0, 0, -3); s.scale.set(k, k, 1); s.renderOrder = 4; g.add(s); out.reticle = s;
    }
    if (o.camo) { const c = new SF2Camo(rig.model, o.camo, (x) => this.isArm(x)); if (c.ok) rig.camo = c; } // v64o SF2's weapon camo (魔術迴路)
    out.reloadSounds = rig.reloadSounds;
    return out;
  }

  /* ------------------------------------------------------------------ */
  // v49 M4A1 from Blender (tools/blender/m4a1_build.py); the procedural one below stays as the fallback
  // v62h SF2's own AK-103 / black G36C (tools/sf2_rig_build.mjs ak103 / g36c); the AK-47 / gold G36C stand in until the pack is parsed
  ak103(def) { return this.fromRig('ak103_sf2_rig', this._rigOpts(def)) || this.ak47(def); }
  mp5k(def) { return this.fromRig('mp5k_sf2_rig', this._rigOpts(def)) || this.mp5(def); } // v62z (loop H3) SF2's own MP5K; the MP5 until the pack is parsed
  g36c_sf2(def) { return this.fromRig('g36c_sf2_rig', this._rigOpts(def)) || this.g36c(def); }
  // v64 the attachment builds and the K14 (def.sf2Rig): these stand in until the pack is parsed
  g36c_eo(def) { return this.g36c(def); }
  hk417_rs() { return this.hk417(); }
  scarl_eo() { return this.scarl(); }
  k14() { return this.m40a1(); }
  // v62z the eye behind a fitted peep (SIGHT mark) where the head bone is not right: the M16A3 carries the M4A1's handle (5.5 cm, see m4())
  _rigOpts(def) { return def ? { equipTime: def.equipTime, zoomIn: def.sf2ZoomIn, zoomOut: def.sf2ZoomOut, reloadSounds: def.sf2ReloadSounds || undefined, eyeRelief: RIG_EYE[def.sf2Rig], adsHFov: def.vmAdsHFov, sf2Reticle: RIG_RETICLE[def.sf2Rig], hipPos: RIG_HIP[def.sf2Rig], camo: def.camo } : {}; }
  m4(def) { return this.fromRig('m4a1_sf2_rig', Object.assign(this._rigOpts(def), { reloadSounds: undefined, eyeRelief: 0.055 })) || this.fromGLB('m4a1_sf2', { eye: 0.03, eyeRelief: 0.025, reticle: 'tritium', reticleScale: 0.22 }) || this.fromGLB('m4a1', { eye: 0.2, eyeRelief: 0.03 }) || this.m4Proc(); } // v61 SF2's own M4A1 first (tools/blender/sf2_gun_build.py): like SF2's ADS, the eye right at the carry handle's peep and a green dot on the front post // eye 20 cm behind the hood: the holo frame fills about a quarter of the view
  m4Proc() {
    const M = this.M, gb = new GunBuilder(M);
    gb.node('mag', new THREE.Vector3(0, -0.035, -0.03)).node('charge', new THREE.Vector3(0, 0.024, 0.13));
    gb.prof([[-0.13, -0.012], [0.12, -0.012], [0.12, 0.026], [0.1, 0.029], [-0.11, 0.029], [-0.13, 0.024]], 0.03, M.black);
    gb.rail(-0.12, 0.11, 0.029, M.black);
    gb.box(0.002, 0.014, 0.05, 0.0155, 0.006, 0.02, M.black, 'body');
    gb.cylAxis(0.006, 0.012, 0.018, 0.012, -0.1, 'x', M.black);
    gb.prof([[-0.12, -0.012], [0.07, -0.012], [0.07, -0.05], [0.0, -0.05], [-0.02, -0.035], [-0.12, -0.035]], 0.026, M.black);
    gb.prof([[0.0, -0.048], [0.066, -0.048], [0.066, -0.075], [0.0, -0.075]], 0.028, M.black);
    gb.prof([[-0.075, -0.035], [0.012, -0.035], [0.012, -0.041], [-0.07, -0.041], [-0.09, -0.052], [-0.098, -0.052], [-0.095, -0.035]], 0.02, M.black, 'body', { bevel: 0.0015 });
    gb.box(0.004, 0.016, 0.004, 0, -0.043, 0.012, M.bright);
    gb.prof([[-0.085, -0.037], [-0.045, -0.037], [-0.07, -0.13], [-0.098, -0.132], [-0.106, -0.12]], 0.028, M.polymer, 'body', { bevel: 0.004 });
    gb.prof([[0.004, -0.02], [0.058, -0.02], [0.074, -0.12], [0.07, -0.21], [0.052, -0.215], [0.036, -0.215], [0.042, -0.12], [0.02, -0.02]], 0.023, M.black, 'mag', { bevel: 0.002 });
    gb.box(0.026, 0.008, 0.042, 0, -0.216, -0.046, M.polymer, 'mag', 0.002, 0.18);
    gb.box(0.016, 0.006, 0.02, 0, 0.028, 0.14, M.black, 'charge', 0.002); gb.box(0.03, 0.004, 0.01, 0, 0.028, 0.152, M.black, 'charge', 0.002);
    gb.cyl(0.0155, 0.0155, 0.24, 0, -0.005, -0.25, M.black, 'body', 20);
    gb.prof([[-0.3, 0.02], [-0.25, 0.022], [-0.25, -0.03], [-0.32, -0.05], [-0.395, -0.058], [-0.395, 0.032], [-0.32, 0.03]], 0.036, M.polymer, 'body', { bevel: 0.004 });
    gb.box(0.036, 0.1, 0.012, 0, -0.012, 0.4, M.rubber, 'body', 0.003);
    gb.box(0.044, 0.046, 0.25, 0, 0.004, -0.245, M.black, 'body', 0.005);
    for (let i = 0; i < 7; i++) { const u = 0.15 + i * 0.03; for (const sx of [-1, 1]) gb.box(0.002, 0.012, 0.018, sx * 0.0225, 0.004, -u, M.polymer); }
    gb.rail(0.125, 0.365, 0.027, M.black);
    for (const sx of [-1, 1]) { const g = gb.box(0.006, 0.02, 0.12, sx * 0.026, 0.004, -0.3, M.black); void g; }
    gb.cyl(0.0086, 0.0086, 0.15, 0, 0, 0.44, M.steel, 'body', 16);
    gb.box(0.026, 0.028, 0.03, 0, -0.002, -0.4, M.black, 'body', 0.003);
    gb.lathe([[0, 0.51], [0.011, 0.508], [0.011, 0.462], [0.009, 0.458], [0, 0.458]], 0, 0, M.black);
    for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; gb.box(0.003, 0.003, 0.034, Math.cos(a) * 0.0105, Math.sin(a) * 0.0105, -0.487, M.rubber); }
    const sightY = gb.holo(-0.03, 0.029, M.black);
    this.arm(gb, [0.02, -0.12, 0.1], [0.19, -0.3, 0.42], 0.034); this.gripHand(gb, 0.001, -0.085, -0.078, -0.36);
    this.arm(gb, [-0.036, -0.05, -0.22], [-0.3, -0.3, 0.06], 0.033); this.supportHand(gb, 0, 0.004, 0.24);
    const b = gb.build();
    return this._finish(b, { muzzleU: 0.515, sightY, hipPos: [0.13, -0.135, -0.33], adsPos: [0, -sightY, -0.2], flash: 0.2, reticle: true });
  }

  // Gold G36C — built from its iconic parts so it reads instantly: tall arched CARRY HANDLE running along the whole
  // receiver (with the rail + red dot on top), vented handguard with oval ports, longer exposed barrel + gas block,
  // big integrated trigger guard, side-folding skeleton stock, translucent magazine with coupling lugs.
  // v45 Gold G36C from Blender (tools/blender/g36c_build.py): flat-top rail + gold EOTech 552, vented handguard,
  // skeleton side-folder, black magazine; def.suppressed picks the engraved can or the four-prong flash hider.
  g36c(def) {
    const sup = !def || def.suppressed !== false; // def.suppressed picks the engraved can or the four-prong flash hider
    return this.fromGLB('g36c', { skip: (n) => (n === 'supp' && !sup) || (n === 'hider' && sup), muzzle: sup ? 'MUZZLE_S' : 'MUZZLE', eye: 0.08, flash: sup ? 0.08 : 0.2,
      eyeRelief: 0.03, chargePiv: [0, 0.045, -0.07] }) || this.g36cProc(def); // SF2 EOTech ADS: the eye sits 8 cm behind the hood so its gold rim frames the view
  }
  g36cProc() {
    const M = this.M, gb = new GunBuilder(M);
    const oval = (u, v, a, b, n = 10) => { const p = []; for (let i = 0; i < n; i++) { const t = (i / n) * Math.PI * 2; p.push([u + Math.cos(t) * a, v + Math.sin(t) * b]); } return p; };
    gb.node('mag', new THREE.Vector3(0, -0.035, -0.03)).node('charge', new THREE.Vector3(0, 0.045, -0.07));
    // receiver (rounded rear, flat top, magwell step)
    gb.prof([[-0.13, -0.028], [-0.02, -0.034], [0.07, -0.034], [0.1, -0.03], [0.1, 0.038], [-0.108, 0.038], [-0.13, 0.028]], 0.042, M.gold, 'body', { bevel: 0.005 });
    for (let i = 0; i < 6; i++) for (const sx of [-1, 1]) gb.box(0.002, 0.018, 0.01, sx * 0.0215, 0.006, -(-0.08 + i * 0.022), M.goldDark);
    gb.box(0.03, 0.008, 0.02, 0.02, 0.012, 0.06, M.goldDark, 'body', 0.002); // selector
    // vented handguard with four oval cooling ports per side
    gb.prof([[0.1, -0.03], [0.265, -0.027], [0.282, -0.014], [0.282, 0.024], [0.268, 0.034], [0.1, 0.034]], 0.048, M.gold, 'body', {
      bevel: 0.004, holes: [oval(0.13, 0.003, 0.012, 0.01), oval(0.17, 0.003, 0.012, 0.01), oval(0.21, 0.003, 0.012, 0.01), oval(0.248, 0.003, 0.011, 0.009)] });
    gb.rail(0.12, 0.27, -0.032, M.goldDark, 'body', 0.02); // bottom rail (flipped under the handguard)
    gb.cyl(0.0105, 0.0105, 0.19, 0, 0.004, 0.19, M.steel, 'body', 14); // barrel visible through the ports
    // CARRY HANDLE: an arch over the receiver with the big grab opening
    gb.prof([[-0.1, 0.038], [0.18, 0.038], [0.18, 0.058], [0.152, 0.098], [0.13, 0.106], [-0.068, 0.106], [-0.09, 0.1], [-0.1, 0.082]], 0.03, M.gold, 'body', {
      bevel: 0.004, holes: [[[-0.07, 0.052], [0.125, 0.052], [0.14, 0.06], [0.118, 0.09], [-0.054, 0.09], [-0.07, 0.078]]] });
    gb.rail(-0.06, 0.12, 0.106, M.goldDark, 'body', 0.022);
    gb.box(0.034, 0.006, 0.19, 0, 0.1045, -0.03, M.goldDark, 'body', 0.002);
    gb.box(0.01, 0.014, 0.03, 0, 0.046, 0.07, M.polymer, 'charge', 0.003); gb.box(0.034, 0.008, 0.012, 0, 0.05, 0.057, M.polymer, 'charge', 0.003); // charging handle under the arch
    // longer exposed barrel, gas block, then the suppressor (it is the suppressed "G36C 黃金")
    gb.cyl(0.0095, 0.0095, 0.11, 0, 0.004, 0.335, M.steel, 'body', 16);
    gb.box(0.026, 0.028, 0.03, 0, -0.004, -0.3, M.goldDark, 'body', 0.004); gb.cyl(0.0075, 0.0075, 0.07, 0, -0.018, 0.33, M.steel, 'body', 10);
    gb.cyl(0.017, 0.017, 0.17, 0, 0.004, 0.475, M.suppressor, 'body', 26);
    gb.lathe([[0.0, 0.392], [0.0165, 0.39], [0.0185, 0.386], [0.0185, 0.384], [0.0, 0.384]], 0, 0.004, M.polymer);
    gb.lathe([[0, 0.566], [0.006, 0.566], [0.006, 0.562], [0.015, 0.562], [0.0185, 0.558], [0.0185, 0.556], [0, 0.556]], 0, 0.004, M.polymer);
    // integrated pistol grip + the big G36 trigger guard
    gb.prof([[-0.078, -0.03], [-0.036, -0.03], [-0.06, -0.128], [-0.09, -0.131], [-0.1, -0.118]], 0.032, M.polymer, 'body', { bevel: 0.005 });
    gb.prof([[-0.04, -0.03], [0.03, -0.03], [0.03, -0.042], [0.012, -0.07], [-0.03, -0.074], [-0.046, -0.06]], 0.024, M.gold, 'body', { bevel: 0.002, holes: [[[-0.03, -0.036], [0.018, -0.036], [0.006, -0.062], [-0.026, -0.064]]] });
    gb.box(0.004, 0.018, 0.005, 0, -0.045, 0.0, M.bright);
    // translucent magazine with the side coupling lugs
    gb.prof([[0.012, -0.02], [0.066, -0.02], [0.086, -0.1], [0.096, -0.188], [0.076, -0.195], [0.058, -0.195], [0.052, -0.105], [0.028, -0.02]], 0.026, M.magClear, 'mag', { bevel: 0.002 });
    for (const sx of [-1, 1]) for (const v of [-0.07, -0.14]) gb.box(0.006, 0.012, 0.012, sx * 0.015, v, -(0.05 + (v + 0.07) * -0.25), M.polymer, 'mag', 0.002);
    gb.box(0.029, 0.01, 0.044, 0, -0.197, -0.066, M.polymer, 'mag', 0.003, 0.2);
    // side-folding skeleton stock + butt pad
    gb.prof([[-0.13, 0.026], [-0.36, 0.022], [-0.4, 0.01], [-0.405, -0.075], [-0.385, -0.085], [-0.32, -0.03], [-0.13, -0.022]], 0.03, M.gold, 'body', {
      bevel: 0.004, holes: [[[-0.16, 0.012], [-0.34, 0.01], [-0.37, -0.005], [-0.36, -0.02], [-0.33, -0.02], [-0.18, -0.012]], [[-0.385, 0.0], [-0.393, 0.0], [-0.395, -0.06], [-0.387, -0.066], [-0.36, -0.035]]] });
    gb.box(0.03, 0.095, 0.012, 0, -0.03, 0.41, M.rubber, 'body', 0.004);
    gb.cylAxis(0.008, 0.046, 0, 0.018, 0.13, 'x', M.goldDark); // stock hinge
    const sightY = gb.redDot(-0.03, 0.112, M.polymer);
    this.arm(gb, [0.02, -0.115, 0.1], [0.19, -0.3, 0.42]); this.gripHand(gb, 0.001, -0.08, -0.068, -0.36);
    this.arm(gb, [-0.038, -0.06, -0.2], [-0.3, -0.3, 0.08], 0.033); this.supportHand(gb, 0, 0.0, 0.2, 0.048);
    const b = gb.build();
    return this._finish(b, { muzzleU: 0.566, sightY, hipPos: [0.13, -0.16, -0.33], adsPos: [0, -sightY, -0.2], flash: 0.08, reticle: 'dot' });
  }

  mp5() {
    const M = this.M, gb = new GunBuilder(M);
    gb.node('mag', new THREE.Vector3(0, -0.03, -0.02)).node('charge', new THREE.Vector3(-0.024, 0.02, -0.2));
    gb.cyl(0.02, 0.02, 0.27, 0, 0.004, 0.035, M.black, 'body', 20);
    gb.prof([[-0.1, 0.0], [0.17, 0.0], [0.17, 0.03], [-0.1, 0.03]], 0.026, M.black, 'body', { bevel: 0.003 });
    gb.prof([[-0.1, -0.02], [0.02, -0.02], [0.02, -0.042], [-0.02, -0.052], [-0.1, -0.05]], 0.03, M.polymer, 'body', { bevel: 0.004 });
    gb.prof([[-0.08, -0.045], [-0.045, -0.045], [-0.068, -0.13], [-0.094, -0.132], [-0.1, -0.12]], 0.03, M.polymer, 'body', { bevel: 0.005 });
    gb.prof([[-0.05, -0.045], [0.0, -0.045], [0.0, -0.05], [-0.045, -0.058], [-0.05, -0.052]], 0.016, M.polymer);
    gb.prof([[0.0, -0.01], [0.042, -0.01], [0.09, -0.1], [0.13, -0.17], [0.11, -0.18], [0.07, -0.13], [0.02, -0.07], [-0.005, -0.012]], 0.022, M.black, 'mag', { bevel: 0.002 });
    gb.cyl(0.024, 0.022, 0.15, 0, 0.0, 0.24, M.polymer, 'body', 22);
    for (let i = 0; i < 6; i++) gb.torus(0.0232, 0.0022, 0, 0, 0.18 + i * 0.02, 'z', M.rubber);
    gb.cyl(0.0075, 0.0075, 0.06, 0, 0.004, 0.34, M.steel, 'body', 14); gb.cyl(0.011, 0.011, 0.02, 0, 0.004, 0.36, M.steel, 'body', 14);
    gb.cyl(0.006, 0.006, 0.14, -0.022, 0.022, 0.18, M.black, 'body', 10);
    gb.box(0.006, 0.02, 0.01, -0.03, 0.022, 0.2, M.black, 'charge', 0.002);
    gb.box(0.012, 0.02, 0.012, 0, 0.034, -0.3, M.black, 'body', 0.002);
    gb.torus(0.011, 0.0022, 0, 0.045, 0.3, 'z', M.black); gb.box(0.0022, 0.012, 0.003, 0, 0.041, -0.3, M.black); gb.box(0.003, 0.003, 0.003, 0, 0.0465, -0.3, M.dotW);
    gb.cylAxis(0.013, 0.022, 0, 0.045, -0.075, 'x', M.black, 'body', 16); gb.box(0.012, 0.012, 0.03, 0, 0.034, 0.075, M.black);
    gb.torus(0.0035, 0.0012, 0, 0.045, -0.065, 'z', M.bright);
    for (const sx of [-1, 1]) gb.cyl(0.004, 0.004, 0.24, sx * 0.018, -0.005, -0.22, M.steel, 'body', 8);
    gb.box(0.05, 0.11, 0.014, 0, -0.03, 0.35, M.rubber, 'body', 0.005);
    this.arm(gb, [0.02, -0.12, 0.1], [0.19, -0.3, 0.42]); this.gripHand(gb, 0.001, -0.085, -0.075, -0.33);
    this.arm(gb, [-0.036, -0.05, -0.21], [-0.3, -0.3, 0.06], 0.033); this.supportHand(gb, 0, 0.0, 0.23, 0.048);
    const b = gb.build();
    return this._finish(b, { muzzleU: 0.37, sightY: 0.045, hipPos: [0.125, -0.13, -0.32], adsPos: [0, -0.045, -0.13], flash: 0.17 });
  }

  // v50 CheyTac M200 from Blender (tools/blender/m200_build.py): bolt node with its own pivot; procedural one kept as fallback
  m200() { return this.fromGLB('m200', { hip: [0.14, -0.15, -0.36], eye: 0.06, flash: 0.32, reticle: false, supportW: 0.056, boltPose: { roll: 0.34, drop: 0.004, shift: 0.07 } }) || this.m200Proc(); }
  m200Proc() {
    const M = this.M, gb = new GunBuilder(M);
    gb.node('mag', new THREE.Vector3(0, -0.04, -0.02)).node('bolt', new THREE.Vector3(0.03, 0.02, 0.11));
    gb.prof([[-0.15, -0.035], [0.2, -0.035], [0.2, 0.03], [-0.15, 0.03]], 0.05, M.black, 'body', { bevel: 0.005 });
    gb.rail(-0.13, 0.19, 0.03, M.black, 'body', 0.024);
    gb.cyl(0.028, 0.026, 0.36, 0, 0.0, 0.38, M.black, 'body', 8);
    for (const a of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) gb.box(0.004, 0.004, 0.3, Math.cos(a) * 0.028, Math.sin(a) * 0.028, -0.37, M.polymer);
    gb.cyl(0.012, 0.011, 0.5, 0, 0.0, 0.8, M.steel, 'body', 16);
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; gb.box(0.002, 0.002, 0.3, Math.cos(a) * 0.0115, Math.sin(a) * 0.0115, -0.7, M.polymer); }
    gb.box(0.036, 0.03, 0.08, 0, 0.0, -1.08, M.black, 'body', 0.004);
    for (const sx of [-1, 1]) gb.box(0.003, 0.018, 0.05, sx * 0.019, 0.0, -1.08, M.rubber);
    for (const sx of [-1, 1]) gb.box(0.008, 0.012, 0.22, sx * 0.018, -0.042, -0.42, M.black, 'body', 0.003);
    gb.cyl(0.019, 0.019, 0.26, 0, 0.078, 0.0, M.black, 'body', 24);
    gb.lathe([[0, 0.23], [0.03, 0.23], [0.03, 0.2], [0.019, 0.12], [0, 0.12]], 0, 0.078, M.black);
    gb.lathe([[0, -0.12], [0.019, -0.12], [0.026, -0.17], [0.026, -0.2], [0, -0.2]], 0, 0.078, M.black);
    const lens = new THREE.CircleGeometry(0.027, 24); lens.translate(0, 0.078, -0.2305); gb.add(lens, M.lensDark);
    gb.cylAxis(0.012, 0.03, 0, 0.1, -0.01, 'y', M.black); gb.cylAxis(0.012, 0.03, 0.022, 0.078, -0.01, 'x', M.black);
    for (const u of [-0.06, 0.08]) { gb.torus(0.021, 0.004, 0, 0.078, u, 'z', M.black); gb.box(0.022, 0.03, 0.018, 0, 0.048, -u, M.black); }
    gb.cylAxis(0.006, 0.055, 0.057, 0.0, -0.11, 'x', M.bright, 'bolt'); void 0;
    const knob = new THREE.SphereGeometry(0.013, 12, 10); knob.translate(0.087, 0.0, 0.11); gb.add(knob, M.polymer, 'bolt');
    gb.prof([[-0.15, 0.03], [-0.42, 0.034], [-0.46, 0.02], [-0.47, -0.1], [-0.44, -0.11], [-0.25, -0.06], [-0.16, -0.035]], 0.042, M.polymer, 'body', {
      bevel: 0.005, holes: [[[-0.19, 0.015], [-0.4, 0.018], [-0.42, 0.0], [-0.4, -0.02], [-0.22, -0.03]], [[-0.3, -0.06], [-0.43, -0.03], [-0.44, -0.085], [-0.41, -0.09]]] });
    gb.box(0.03, 0.028, 0.12, 0, 0.05, 0.3, M.polymer, 'body', 0.006);
    gb.box(0.042, 0.13, 0.014, 0, -0.04, 0.475, M.rubber, 'body', 0.005);
    gb.prof([[-0.09, -0.035], [-0.055, -0.035], [-0.08, -0.13], [-0.105, -0.13], [-0.11, -0.12]], 0.03, M.polymer, 'body', { bevel: 0.005 });
    gb.prof([[-0.085, -0.035], [0.0, -0.035], [0.0, -0.041], [-0.07, -0.041], [-0.09, -0.05]], 0.02, M.black);
    gb.prof([[0.02, -0.025], [0.12, -0.025], [0.12, -0.1], [0.02, -0.1]], 0.04, M.black, 'mag', { bevel: 0.003 });
    this.arm(gb, [0.02, -0.12, 0.13], [0.19, -0.3, 0.44]); this.gripHand(gb, 0.001, -0.09, -0.09, -0.3);
    this.arm(gb, [-0.04, -0.06, -0.34], [-0.32, -0.3, 0.0], 0.033); this.supportHand(gb, 0, 0.0, 0.36, 0.056);
    const b = gb.build();
    return this._finish(b, { muzzleU: 1.12, sightY: 0.078, hipPos: [0.14, -0.15, -0.36], adsPos: [0, -0.078, -0.12], flash: 0.32, bolt: true });
  }

  p226() {
    const M = this.M, gb = new GunBuilder(M);
    gb.node('slide', new THREE.Vector3(0, 0, 0)).node('mag', new THREE.Vector3(0, -0.1, 0.06));
    gb.prof([[-0.085, 0.004], [0.1, 0.004], [0.105, 0.012], [0.105, 0.026], [0.098, 0.031], [-0.08, 0.031], [-0.088, 0.024]], 0.03, M.black, 'slide', { bevel: 0.003 });
    for (let i = 0; i < 7; i++) gb.box(0.032, 0.02, 0.0025, 0, 0.018, 0.075 - i * 0.006, M.polymer, 'slide');
    gb.box(0.002, 0.012, 0.035, 0.0155, 0.02, -0.01, M.polymer, 'slide');
    for (const sx of [-1, 1]) gb.box(0.008, 0.007, 0.008, sx * 0.007, 0.0345, 0.078, M.black, 'slide');
    gb.box(0.0035, 0.007, 0.008, 0, 0.0345, -0.098, M.black, 'slide');
    const d1 = new THREE.SphereGeometry(0.0018, 8, 6); d1.translate(0, 0.036, -0.102); gb.add(d1, M.dotG, 'slide');
    for (const sx of [-1, 1]) { const d = new THREE.SphereGeometry(0.0016, 8, 6); d.translate(sx * 0.0075, 0.035, 0.0735); gb.add(d, M.dotG, 'slide'); }
    gb.cyl(0.0075, 0.0075, 0.012, 0, 0.018, 0.106, M.steel, 'slide', 12);
    gb.prof([[-0.075, -0.018], [0.1, -0.018], [0.1, 0.004], [-0.075, 0.004]], 0.027, M.black, 'body', { bevel: 0.002 });
    gb.prof([[-0.01, -0.018], [0.045, -0.018], [0.05, -0.028], [0.04, -0.045], [-0.005, -0.048], [-0.02, -0.03]], 0.02, M.black, 'body', { bevel: 0.002, holes: [[[0.0, -0.022], [0.038, -0.022], [0.034, -0.038], [0.002, -0.04]]] });
    gb.box(0.004, 0.018, 0.005, 0, -0.03, -0.018, M.bright);
    gb.prof([[-0.075, -0.018], [-0.02, -0.018], [-0.04, -0.105], [-0.075, -0.11], [-0.088, -0.095], [-0.085, -0.03]], 0.03, M.rubber, 'body', { bevel: 0.005 });
    gb.box(0.008, 0.012, 0.012, 0, 0.03, 0.086, M.black);
    gb.prof([[-0.073, -0.105], [-0.042, -0.105], [-0.041, -0.112], [-0.076, -0.114]], 0.026, M.black, 'mag', { bevel: 0.002 });
    gb.box(0.05, 0.07, 0.078, 0.006, -0.058, 0.057, M.glove, 'body', 0.02, -0.28);
    gb.box(0.04, 0.066, 0.078, -0.028, -0.064, 0.045, M.glove, 'body', 0.02, -0.28, 0.2);
    this.arm(gb, [0.012, -0.1, 0.1], [0.14, -0.24, 0.42], 0.036); this.arm(gb, [-0.03, -0.1, 0.09], [-0.16, -0.25, 0.4], 0.036);
    const b = gb.build();
    return this._finish(b, { muzzleU: 0.11, sightY: 0.0365, hipPos: [0.095, -0.1, -0.27], adsPos: [0, -0.0365, -0.25], flash: 0.13, slide: true });
  }

  // v51 FN P90 from Blender (tools/blender/p90_build.py). Top magazine: pivot at its FRONT end, the rear lifts first and the
  // mag slides back off (magRot < 0 raises the rear); the gun tips its muzzle up so the top stays in view while reloading.
  p90() {
    return this.fromGLB('p90', { hip: [0.125, -0.13, -0.3], eye: 0.11, flash: 0.14, reticle: 'dot', supportGrip: true, magMove: [0, 0.06, 0.08], magRot: -0.28, magGrip: [0, 0.035, 0.11],
      reloadPose: { roll: 0.12, pitch: 0.42, drop: -0.015, shift: 0.05 } }) || this.p90Proc();
  }
  p90Proc() { // bullpup PDW: tan shell, thumbhole grips, translucent 50-round top magazine, integrated reflex sight
    const M = this.M, gb = new GunBuilder(M);
    gb.node('mag', new THREE.Vector3(0, 0.056, 0.05)).node('charge', new THREE.Vector3(0.03, 0.02, -0.13));
    gb.prof([[-0.26, -0.05], [-0.26, 0.028], [-0.2, 0.042], [0.12, 0.042], [0.168, 0.022], [0.178, -0.02], [0.16, -0.05]], 0.056, M.tan, 'body', { bevel: 0.007 });
    gb.prof([[-0.268, -0.1], [-0.26, -0.05], [0.16, -0.05], [0.15, -0.078], [0.104, -0.142], [0.062, -0.152], [0.035, -0.14], [-0.02, -0.15], [-0.08, -0.13], [-0.16, -0.142], [-0.24, -0.14]], 0.05, M.polymer, 'body', {
      bevel: 0.006, holes: [[[0.078, -0.07], [0.128, -0.07], [0.1, -0.124], [0.07, -0.128]], [[-0.052, -0.068], [0.02, -0.068], [0.012, -0.124], [-0.04, -0.128]]] });
    gb.box(0.06, 0.012, 0.3, 0, -0.046, 0.06, M.polymer, 'body', 0.004);
    for (let i = 0; i < 6; i++) for (const sx of [-1, 1]) gb.box(0.002, 0.03, 0.012, sx * 0.0285, -0.012, -(-0.2 + i * 0.03), M.polymer);
    gb.box(0.05, 0.028, 0.34, 0, 0.056, 0.05, M.magClear, 'mag', 0.004);
    for (let i = 0; i < 16; i++) { const g = new THREE.CylinderGeometry(0.0035, 0.0035, 0.034, 6); g.rotateZ(Math.PI / 2); g.translate(0, 0.056 + (i % 2 ? 0.004 : -0.004), -(-0.2 + i * 0.02)); gb.add(g, M.gold, 'mag'); }
    gb.box(0.052, 0.01, 0.03, 0, 0.056, 0.205, M.polymer, 'mag', 0.003);
    gb.box(0.034, 0.012, 0.1, 0, 0.076, -0.075, M.polymer, 'body', 0.003);
    const sightY = gb.redDot(0.035, 0.082, M.polymer);
    for (const sx of [-1, 1]) gb.box(0.01, 0.01, 0.018, sx * 0.032, 0.022, -0.13, M.polymer, 'charge', 0.003);
    gb.cyl(0.009, 0.009, 0.1, 0, -0.004, 0.22, M.steel, 'body', 14);
    gb.cyl(0.0125, 0.012, 0.035, 0, -0.004, 0.265, M.black, 'body', 16);
    this.arm(gb, [0.022, -0.14, 0.02], [0.19, -0.33, 0.36], 0.034); this.gripHand(gb, 0.001, -0.108, -0.012, -0.12);
    this.arm(gb, [-0.036, -0.1, -0.14], [-0.3, -0.32, 0.1], 0.033); this.gripHand(gb, -0.004, -0.108, 0.1, -0.08, false);
    const b = gb.build();
    return this._finish(b, { muzzleU: 0.285, sightY, hipPos: [0.125, -0.12, -0.3], adsPos: [0, -sightY, -0.19], flash: 0.14, reticle: 'dot', magMove: [0, 0.1, 0.2], magRot: -0.25 });
  }

  m870() { // pump-action 12 gauge: walnut stock & forend, side-saddle shells, bead sight
    const M = this.M, gb = new GunBuilder(M);
    gb.node('pump', new THREE.Vector3(0, -0.016, -0.3));
    gb.prof([[-0.11, -0.032], [0.13, -0.032], [0.13, 0.026], [0.1, 0.032], [-0.09, 0.032], [-0.11, 0.024]], 0.038, M.black, 'body', { bevel: 0.004 });
    gb.box(0.003, 0.02, 0.07, 0.0195, 0.006, -0.03, M.polymer);
    gb.box(0.03, 0.006, 0.16, 0, 0.034, -0.01, M.black, 'body', 0.002);
    gb.cyl(0.013, 0.013, 0.5, 0, 0.012, 0.38, M.steel, 'body', 18);
    gb.cyl(0.012, 0.012, 0.42, 0, -0.018, 0.33, M.black, 'body', 16);
    gb.cyl(0.0135, 0.0135, 0.02, 0, -0.018, 0.545, M.steel, 'body', 16);
    const bead = new THREE.SphereGeometry(0.0028, 10, 8); bead.translate(0, 0.0275, -0.61); gb.add(bead, M.bright);
    gb.box(0.046, 0.05, 0.17, 0, -0.016, -0.3, M.wood, 'pump', 0.012);
    for (let i = 0; i < 7; i++) gb.box(0.048, 0.004, 0.006, 0, -0.04, -(0.235 + i * 0.022), M.woodDark, 'pump');
    gb.box(0.02, 0.012, 0.19, 0.012, -0.016, -0.15, M.black, 'pump');
    gb.prof([[-0.11, 0.026], [-0.43, 0.012], [-0.46, 0.0], [-0.47, -0.105], [-0.43, -0.115], [-0.22, -0.066], [-0.14, -0.05], [-0.1, -0.1], [-0.068, -0.11], [-0.06, -0.034], [-0.11, -0.03]], 0.04, M.wood, 'body', { bevel: 0.006 });
    gb.box(0.042, 0.125, 0.016, 0, -0.05, 0.47, M.rubber, 'body', 0.005);
    gb.prof([[-0.06, -0.032], [0.02, -0.032], [0.02, -0.038], [-0.045, -0.038], [-0.062, -0.052], [-0.07, -0.05]], 0.02, M.black);
    for (let i = 0; i < 4; i++) { gb.cylAxis(0.0095, 0.05, -0.024, 0.0, -(0.0 + i * 0.024), 'y', M.redShell); gb.cylAxis(0.0098, 0.012, -0.024, -0.026, -(0.0 + i * 0.024), 'y', M.gold); }
    gb.box(0.004, 0.036, 0.11, -0.021, -0.006, -0.036, M.black);
    this.arm(gb, [0.02, -0.115, 0.13], [0.19, -0.3, 0.46], 0.034); this.gripHand(gb, 0.001, -0.08, -0.1, -0.42);
    this.arm(gb, [-0.036, -0.066, -0.3], [-0.3, -0.32, 0.02], 0.033, 'pump'); this.supportHand(gb, 0, -0.016, 0.3, 0.05, 'pump');
    const b = gb.build();
    return this._finish(b, { muzzleU: 0.63, sightY: 0.0275, hipPos: [0.13, -0.14, -0.34], adsPos: [0, -0.034, -0.17], flash: 0.3, pump: true });
  }

  m249() { // belt-fed LMG: feed cover, carry handle, box magazine, folded bipod, heat shield
    const M = this.M, gb = new GunBuilder(M);
    gb.node('mag', new THREE.Vector3(-0.045, -0.1, -0.06)).node('cover', new THREE.Vector3(0, 0.046, 0.1)).node('charge', new THREE.Vector3(0.036, 0.0, -0.1));
    gb.prof([[-0.13, -0.05], [0.2, -0.05], [0.2, 0.046], [-0.11, 0.046], [-0.13, 0.03]], 0.062, M.black, 'body', { bevel: 0.005 });
    gb.prof([[-0.1, 0.046], [0.12, 0.046], [0.12, 0.058], [0.09, 0.07], [-0.08, 0.07], [-0.1, 0.06]], 0.058, M.black, 'cover', { bevel: 0.004 });
    gb.rail(-0.07, 0.1, 0.07, M.black, 'cover', 0.022);
    gb.box(0.02, 0.012, 0.012, 0, 0.083, 0.07, M.black, 'cover', 0.002); gb.box(0.006, 0.006, 0.006, 0, 0.086, 0.07, M.dotW, 'cover');
    for (let i = 0; i < 5; i++) gb.box(0.064, 0.004, 0.006, 0, 0.02 - i * 0.012, -(0.13 + i * 0.012), M.polymer);
    gb.cyl(0.013, 0.013, 0.55, 0, 0.0, 0.47, M.steel, 'body', 16);
    gb.cyl(0.0095, 0.0095, 0.36, 0, -0.03, 0.38, M.black, 'body', 12);
    gb.box(0.064, 0.062, 0.17, 0, -0.012, -0.29, M.polymer, 'body', 0.008);
    for (let i = 0; i < 4; i++) for (const sx of [-1, 1]) gb.box(0.002, 0.016, 0.02, sx * 0.0325, -0.01, -(0.23 + i * 0.035), M.black);
    gb.box(0.048, 0.03, 0.2, 0, 0.03, -0.46, M.black, 'body', 0.004);
    for (let i = 0; i < 6; i++) gb.box(0.05, 0.006, 0.012, 0, 0.046, -(0.38 + i * 0.03), M.polymer);
    gb.box(0.012, 0.03, 0.12, 0, 0.078, -0.33, M.black, 'body', 0.005); for (const u of [0.28, 0.38]) gb.box(0.012, 0.03, 0.012, 0, 0.058, -u, M.black);
    gb.box(0.006, 0.034, 0.008, 0, 0.058, -0.66, M.black); gb.box(0.004, 0.006, 0.004, 0, 0.076, -0.66, M.dotW);
    gb.cyl(0.0145, 0.014, 0.05, 0, 0.0, 0.755, M.black, 'body', 14);
    for (const sx of [-1, 1]) gb.cyl(0.004, 0.004, 0.22, sx * 0.012, -0.03, 0.53, M.steel, 'body', 8);
    gb.box(0.03, 0.012, 0.03, 0, -0.03, -0.64, M.black, 'body', 0.003);
    gb.prof([[-0.13, 0.03], [-0.42, 0.024], [-0.46, 0.012], [-0.47, -0.09], [-0.44, -0.1], [-0.3, -0.05], [-0.13, -0.045]], 0.044, M.polymer, 'body', {
      bevel: 0.005, holes: [[[-0.17, 0.012], [-0.39, 0.01], [-0.41, -0.01], [-0.4, -0.03], [-0.2, -0.03]]] });
    gb.box(0.046, 0.12, 0.014, 0, -0.03, 0.47, M.rubber, 'body', 0.005);
    gb.prof([[-0.08, -0.05], [-0.042, -0.05], [-0.066, -0.14], [-0.092, -0.142], [-0.1, -0.13]], 0.032, M.polymer, 'body', { bevel: 0.005 });
    gb.prof([[-0.07, -0.05], [0.01, -0.05], [0.01, -0.056], [-0.055, -0.056], [-0.075, -0.066], [-0.082, -0.064]], 0.02, M.black);
    gb.box(0.07, 0.1, 0.11, -0.045, -0.1, 0.06, M.greenPaint, 'mag', 0.008);
    gb.box(0.074, 0.012, 0.114, -0.045, -0.05, 0.06, M.black, 'mag', 0.003);
    for (let i = 0; i < 5; i++) gb.box(0.014, 0.01, 0.006, -0.018, -0.04 + i * 0.012, 0.055 - i * 0.004, M.gold, 'mag');
    gb.box(0.012, 0.016, 0.02, 0.04, 0.0, 0.1, M.black, 'charge', 0.003);
    this.arm(gb, [0.02, -0.13, 0.1], [0.19, -0.31, 0.42], 0.034); this.gripHand(gb, 0.001, -0.095, -0.075, -0.36);
    this.arm(gb, [-0.036, -0.075, -0.3], [-0.3, -0.32, 0.04], 0.033); this.supportHand(gb, 0, -0.012, 0.3, 0.064);
    const b = gb.build();
    return this._finish(b, { muzzleU: 0.78, sightY: 0.086, hipPos: [0.135, -0.15, -0.35], adsPos: [0, -0.086, -0.28], flash: 0.28, cover: true, magMove: [-0.04, -0.26, 0.02], magRot: 0.15 });
  }

  deagle() { // .50 AE: brushed-steel slide with the triangular bore, heavy frame, rubber grip
    const M = this.M, gb = new GunBuilder(M);
    gb.node('slide', new THREE.Vector3(0, 0, 0)).node('mag', new THREE.Vector3(0, -0.11, 0.07));
    gb.prof([[-0.1, 0.004], [0.122, 0.004], [0.128, 0.014], [0.126, 0.03], [0.118, 0.038], [-0.094, 0.038], [-0.1, 0.03]], 0.035, M.bright, 'slide', { bevel: 0.003 });
    for (let i = 0; i < 8; i++) gb.box(0.037, 0.024, 0.0028, 0, 0.022, 0.085 - i * 0.0065, M.steel, 'slide');
    gb.box(0.004, 0.006, 0.12, 0, 0.041, -0.01, M.steel, 'slide');
    gb.box(0.012, 0.008, 0.01, 0, 0.042, 0.088, M.black, 'slide'); gb.box(0.004, 0.009, 0.01, 0, 0.0425, -0.112, M.black, 'slide');
    const d1 = new THREE.SphereGeometry(0.0017, 8, 6); d1.translate(0, 0.045, -0.116); gb.add(d1, M.dotW, 'slide');
    gb.cyl(0.0085, 0.0085, 0.01, 0, 0.02, 0.126, M.black, 'slide', 3);
    gb.prof([[-0.09, -0.02], [0.115, -0.02], [0.115, 0.004], [-0.09, 0.004]], 0.032, M.steel, 'body', { bevel: 0.002 });
    gb.prof([[-0.012, -0.02], [0.05, -0.02], [0.056, -0.03], [0.046, -0.05], [-0.006, -0.054], [-0.022, -0.034]], 0.022, M.steel, 'body', { bevel: 0.002, holes: [[[0.0, -0.024], [0.042, -0.024], [0.038, -0.042], [0.002, -0.045]]] });
    gb.box(0.004, 0.02, 0.005, 0, -0.033, -0.02, M.bright);
    gb.prof([[-0.09, -0.02], [-0.024, -0.02], [-0.044, -0.122], [-0.088, -0.128], [-0.101, -0.112], [-0.099, -0.032]], 0.036, M.rubber, 'body', { bevel: 0.006 });
    gb.box(0.01, 0.014, 0.014, 0, 0.036, 0.098, M.steel);
    gb.prof([[-0.088, -0.122], [-0.045, -0.122], [-0.044, -0.13], [-0.09, -0.132]], 0.03, M.steel, 'mag', { bevel: 0.002 });
    gb.box(0.052, 0.072, 0.08, 0.006, -0.064, 0.062, M.glove, 'body', 0.02, -0.28);
    gb.box(0.042, 0.068, 0.08, -0.03, -0.07, 0.05, M.glove, 'body', 0.02, -0.28, 0.2);
    this.arm(gb, [0.012, -0.105, 0.105], [0.14, -0.24, 0.42], 0.036); this.arm(gb, [-0.03, -0.105, 0.095], [-0.16, -0.25, 0.4], 0.036);
    const b = gb.build();
    return this._finish(b, { muzzleU: 0.13, sightY: 0.0455, hipPos: [0.1, -0.105, -0.28], adsPos: [0, -0.0455, -0.27], flash: 0.2, slide: true });
  }

  knife() {
    const M = this.M, gb = new GunBuilder(M);
    gb.prof([[0, -0.016], [0.16, -0.014], [0.195, -0.004], [0.205, 0.006], [0.17, 0.014], [0.12, 0.016], [0, 0.016]], 0.005, M.blade, 'body', { bevel: 0.0012 });
    gb.prof([[0.01, 0.004], [0.13, 0.006], [0.13, 0.01], [0.01, 0.01]], 0.0056, M.steel, 'body', { bevel: 0.0005 });
    gb.box(0.02, 0.058, 0.012, 0, 0, 0.004, M.black, 'body', 0.003);
    gb.box(0.026, 0.034, 0.11, 0, -0.001, 0.066, M.rubber, 'body', 0.008);
    for (let i = 0; i < 4; i++) gb.box(0.028, 0.036, 0.005, 0, -0.001, 0.03 + i * 0.024, M.polymer);
    gb.box(0.028, 0.038, 0.016, 0, -0.001, 0.126, M.steel, 'body', 0.004);
    gb.box(0.055, 0.058, 0.09, 0.004, -0.004, 0.07, M.glove, 'body', 0.02);
    for (let i = 0; i < 3; i++) gb.box(0.02, 0.014, 0.022, -0.02, 0.012 - i * 0.014, 0.05 + i * 0.022, M.glove, 'body', 0.006);
    this.arm(gb, [0.01, -0.01, 0.12], [0.08, -0.06, 0.45], 0.037);
    const b = gb.build();
    return this._finish(b, { knife: true, hipPos: [0.16, -0.15, -0.3], hipRot: [0.474, 0.584, 2.159] });
  }

  grenade(type) {
    const M = this.M, gb = new GunBuilder(M);
    gb.node('pin', new THREE.Vector3(0.028, 0.04, -0.01)).node('nade', new THREE.Vector3(0, 0, 0));
    if (type === 'he') {
      const s = new THREE.SphereGeometry(0.033, 18, 14); s.scale(1, 1.12, 1); gb.add(s, M.greenPaint, 'nade');
      gb.cyl(0.012, 0.012, 0.016, 0, 0.04, 0, M.bright, 'nade', 12);
    } else if (type === 'smoke') { // v45: models swapped — the glowing white band reads as a flashbang, so it went to the flash
      gb.add(new THREE.CylinderGeometry(0.022, 0.022, 0.1, 16), M.grayPaint, 'nade');
      for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; gb.box(0.006, 0.02, 0.006, Math.cos(a) * 0.022, 0.01, Math.sin(a) * 0.022, M.rubber, 'nade'); }
      gb.cyl(0.012, 0.012, 0.016, 0, 0.056, 0, M.bright, 'nade', 12);
    } else {
      gb.add(new THREE.CylinderGeometry(0.026, 0.026, 0.12, 18), M.greenPaint, 'nade');
      gb.cyl(0.027, 0.027, 0.02, 0, 0.05, 0, M.dotW, 'nade', 18);
      gb.cyl(0.012, 0.012, 0.016, 0, 0.066, 0, M.bright, 'nade', 12);
    }
    gb.box(0.01, 0.06, 0.012, 0.018, 0.02, 0, M.bright, 'nade', 0.003, 0, 0, -0.35);
    gb.torus(0.012, 0.0018, 0.028, 0.045, 0.01, 'x', M.bright, 'pin');
    gb.box(0.056, 0.07, 0.07, 0.004, -0.028, 0.02, M.glove, 'body', 0.022);
    for (let i = 0; i < 3; i++) gb.box(0.02, 0.016, 0.03, -0.03, -0.01 + i * 0.018, 0.0, M.glove, 'body', 0.007);
    this.arm(gb, [0.01, -0.06, 0.07], [0.12, -0.24, 0.42], 0.037);
    const b = gb.build();
    return this._finish(b, { grenade: true, hipPos: [0.13, -0.12, -0.3], hipRot: [0.15, 0.2, 0.1] });
  }

  // Left arm used for the F-grab (hand at local origin, forearm trailing back/down).
  leftArm() {
    const M = this.M, gb = new GunBuilder(M);
    gb.box(0.07, 0.024, 0.085, 0, 0, 0, M.glove, 'body', 0.011);
    for (let i = 0; i < 4; i++) gb.box(0.014, 0.012, 0.055, -0.025 + i * 0.017, 0.002, -0.06, M.glove, 'body', 0.005, 0.25, 0, 0);
    gb.box(0.016, 0.014, 0.045, 0.042, 0.004, -0.01, M.glove, 'body', 0.006, 0, 0.6, 0);
    this.arm(gb, [0, -0.005, 0.05], [0.05, -0.1, 0.42], 0.035);
    const b = gb.build();
    return { group: b.group };
  }

  _finish(b, o) {
    const g = b.group, out = { group: g, nodes: b.nodes, mag: b.nodes.mag || null, bolt: b.nodes.bolt || null, slide: b.nodes.slide || null, charge: b.nodes.charge || null,
      pin: b.nodes.pin || null, nade: b.nodes.nade || null, pump: b.nodes.pump || null, cover: b.nodes.cover || null, cycle: b.nodes.cycle || null, lever: b.nodes.lever || null };
    out.magMove = new THREE.Vector3(...(o.magMove || [0, -0.3, 0.05])); out.magRot = o.magRot ?? 0.3;
    out.hipPos = new THREE.Vector3(...o.hipPos); out.hipRot = new THREE.Euler(...(o.hipRot || [0, 0.035, 0]));
    out.adsPos = o.adsPos ? new THREE.Vector3(...o.adsPos) : out.hipPos.clone(); out.adsRot = o.adsPos ? new THREE.Euler(0, 0, 0) : out.hipRot.clone();
    if (o.muzzleU) { out.muzzle = new THREE.Object3D(); out.muzzle.position.set(0, 0, -o.muzzleU); g.add(out.muzzle); out.flash = this._flash(g, 0, 0, o.muzzleU + 0.03, o.flash); }
    if (o.reticleTex) out.reticle = this._apexReticle(g, o.sightY, o.reticleTex, o.reticleSize || 0.1);
    else if (o.reticle) out.reticle = this._reticle(g, o.sightY, o.reticle === 'dot' || o.reticle === 'tritium', o.reticleScale || 1, o.reticle === 'tritium' ? [0.25, 1, 0.3] : undefined);
    return out;
  }

  /* ---------------------- third-person (low detail) ---------------------- */
  tp(id) {
    if (id === 'g36c_gold') id = 'g36c';
    if (this.tpCache.has(id)) return this.tpCache.get(id);
    const spec = WEAPON_DATABASE[id] && WEAPON_DATABASE[id].tp;
    if (spec) { const g = this.tpGeneric(spec); this.tpCache.set(id, g); return g; }
    const list = [], C = (hex) => new THREE.Color(hex);
    const bx = (w, h, d, x, y, z, col) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); list.push([g, col]); };
    const cy = (r, len, x, y, z, col) => { const g = new THREE.CylinderGeometry(r, r, len, 8); g.rotateX(Math.PI / 2); g.translate(x, y, z); list.push([g, col]); };
    const dark = C(0x1c1d1f), gold = C(0xd9a441), poly = C(0x151515);
    if (id === 'm4' || id === 'g36c' || id === 'mp5') {
      const body = id === 'g36c' ? gold : dark;
      bx(0.045, 0.07, 0.36, 0, 0, -0.08, body); bx(0.03, 0.12, 0.04, 0, -0.07, 0.02, poly); bx(0.035, 0.13, 0.05, 0, -0.09, -0.07, id === 'g36c' ? C(0x2a2520) : dark);
      bx(0.04, 0.06, 0.2, 0, 0, 0.18, id === 'g36c' ? gold : poly); cy(0.009, 0.16, 0, 0.01, -0.33, dark);
      if (id === 'g36c') { cy(0.018, 0.17, 0, 0.01, -0.46, poly); bx(0.03, 0.06, 0.26, 0, 0.07, -0.08, gold); bx(0.028, 0.02, 0.06, 0, 0.11, -0.08, poly); }
      else bx(0.03, 0.03, 0.06, 0, 0.055, -0.06, dark);
    } else if (id === 'm200') {
      bx(0.05, 0.07, 0.4, 0, 0, -0.05, dark); cy(0.012, 0.6, 0, 0.01, -0.55, dark); cy(0.022, 0.3, 0, 0.07, -0.05, dark); bx(0.04, 0.1, 0.25, 0, -0.02, 0.28, poly); bx(0.03, 0.12, 0.04, 0, -0.08, 0.05, poly);
    } else if (id === 'p226') {
      bx(0.03, 0.04, 0.19, 0, 0, -0.02, dark); bx(0.03, 0.11, 0.045, 0, -0.07, 0.05, poly);
    } else if (id === 'deagle') {
      bx(0.034, 0.045, 0.24, 0, 0, -0.03, C(0x9ea3a9)); bx(0.034, 0.12, 0.05, 0, -0.075, 0.05, poly);
    } else if (id === 'p90') {
      bx(0.05, 0.09, 0.44, 0, -0.01, 0.0, C(0x8a7654)); bx(0.04, 0.025, 0.3, 0, 0.05, -0.02, C(0x2a2520)); cy(0.009, 0.1, 0, 0, -0.26, dark); bx(0.03, 0.035, 0.08, 0, 0.075, -0.1, poly);
    } else if (id === 'm870') {
      bx(0.04, 0.06, 0.22, 0, 0, -0.02, dark); cy(0.012, 0.5, 0, 0.012, -0.36, dark); cy(0.012, 0.4, 0, -0.018, -0.3, dark);
      bx(0.046, 0.05, 0.16, 0, -0.016, -0.3, C(0x6b4428)); bx(0.036, 0.09, 0.3, 0, -0.03, 0.26, C(0x6b4428));
    } else if (id === 'm249') {
      bx(0.062, 0.095, 0.34, 0, 0, -0.03, dark); cy(0.013, 0.56, 0, 0, -0.46, dark); bx(0.07, 0.1, 0.11, -0.045, -0.1, -0.06, C(0x3e4a2c));
      bx(0.044, 0.1, 0.3, 0, -0.02, 0.28, poly); bx(0.012, 0.03, 0.12, 0, 0.075, -0.33, dark);
    } else if (id === 'knife') {
      bx(0.006, 0.03, 0.2, 0, 0, -0.1, C(0xb8bec4)); bx(0.025, 0.03, 0.11, 0, 0, 0.05, poly);
    } else if (id === 'smoke' || id === 'flash') { // v61 (user): thrown smoke / flash looked like the frag — same shapes as in hand (grenade())
      const can = new THREE.CylinderGeometry(id === 'smoke' ? 0.022 : 0.026, id === 'smoke' ? 0.022 : 0.026, id === 'smoke' ? 0.1 : 0.12, 12); list.push([can, id === 'smoke' ? C(0x6f7275) : C(0x3e4a2c)]);
      if (id === 'flash') { const band = new THREE.CylinderGeometry(0.027, 0.027, 0.02, 12); band.translate(0, 0.05, 0); list.push([band, C(0xe8e8e2)]); }
      const cap = new THREE.CylinderGeometry(0.012, 0.012, 0.016, 8); cap.translate(0, id === 'smoke' ? 0.056 : 0.066, 0); list.push([cap, C(0xb8bec4)]);
    } else { // the frag ('he'): olive egg and its fuse cap
      const s = new THREE.SphereGeometry(0.033, 12, 10); s.scale(1, 1.12, 1); list.push([s, C(0x3e4a2c)]);
      const cap = new THREE.CylinderGeometry(0.012, 0.012, 0.016, 8); cap.translate(0, 0.04, 0); list.push([cap, C(0xb8bec4)]);
    }
    const geos = list.map(([g, col]) => { const ng = g.index ? g.toNonIndexed() : g; const n = ng.attributes.position.count, c = new Float32Array(n * 3); for (let i = 0; i < n; i++) { c[i * 3] = col.r; c[i * 3 + 1] = col.g; c[i * 3 + 2] = col.b; } ng.setAttribute('color', new THREE.BufferAttribute(c, 3)); ng.deleteAttribute('uv'); return ng; });
    const geo = mergeGeometries(geos, false);
    this.tpCache.set(id, geo);
    return geo;
  }
}

/* =====================================================================
   SOLDIER FACTORY — vertex-coloured capsule/rounded-box soldiers.
   v22: one rigidly skinned mesh per character (each part weighted 100 % to its bone)
   + the gun = 2 draw calls (was 8). Bones keep the old part names/hierarchy, so
   walk / crouch / flinch / killcam / death-limp code drives them unchanged.
   ===================================================================== */
const TEAM_PALETTE = {
  alpha: { uniform: 0x8a7d5a, pants: 0x7a6e4e, vest: 0x5a5a40, pouch: 0x666448, helmet: 0x7a7258, glove: 0x2a2a26, boot: 0x3a3228, skin: 0xc49a78, band: 0x2f7fe0, face: 0xc49a78, goggle: 0x111111,
    camo: [0x5e5238, 0x8d7d58, 0xb4a27a, 0x6f6a4c] }, // desert: brown / sand / light khaki / olive drab
  bravo: { uniform: 0x52603a, pants: 0x4a5634, vest: 0x34362f, pouch: 0x3c3f33, helmet: 0x4d5636, glove: 0x5a5a3c, boot: 0x232220, skin: 0xb48868, band: 0xd8382c, face: 0xb48868, goggle: 0x1c1c1c,
    camo: [0x2c3520, 0x4f6034, 0x7d8a52, 0x5c4a30] }, // woodland: dark green / mid green / light green / brown (SF2 Polish-style camo)
};
// v34 CAMOUFLAGE: parts tagged camo = 1 (uniform, trousers, helmet) get a 4-colour blotch pattern computed in the shader from the
// bind-pose position, so it sticks to the body through animation and costs no texture. Works on clones (corpses) via userData.camo.
const CAMO_GLSL = `
float cH(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float cN(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(cH(i), cH(i + vec3(1,0,0)), f.x), mix(cH(i + vec3(0,1,0)), cH(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(cH(i + vec3(0,0,1)), cH(i + vec3(1,0,1)), f.x), mix(cH(i + vec3(0,1,1)), cH(i + vec3(1,1,1)), f.x), f.y), f.z); }
float cF(vec3 p){ return cN(p) * 0.65 + cN(p * 2.3 + 7.1) * 0.35; }`;
function camoMat(mat) {
  const pal = mat.userData.camo; if (!pal) return mat;
  const cols = pal.map((h) => new THREE.Color(h));
  mat.onBeforeCompile = (sh) => {
    cols.forEach((c, i) => { sh.uniforms['camo' + i] = { value: c }; });
    sh.vertexShader = 'attribute float camo; varying float vCamo; varying vec3 vCamoP;\n' +
      sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvCamo = camo; vCamoP = position;');
    sh.fragmentShader = 'uniform vec3 camo0; uniform vec3 camo1; uniform vec3 camo2; uniform vec3 camo3; varying float vCamo; varying vec3 vCamoP;\n' + CAMO_GLSL + '\n' +
      sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      if (vCamo > 0.5) { vec3 q = vCamoP * 9.0; float a = cF(q), b = cF(q * 1.3 + 31.0);
        vec3 c = camo1; if (a > 0.56) c = camo0; if (b > 0.6) c = camo2; if (a < 0.36 && b < 0.5) c = camo3;
        diffuseColor.rgb = diffuseColor.rgb / max(vColor.rgb, vec3(0.02)) * c; }`) // keep the fabric weave from the map
      // v37 VISIBILITY (user: soldiers vanish against dark walls): a steady cool rim on the silhouette edge + a small self-light
      // lift so the shadow side never goes black. Constant — no blinking.
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      { float fr = 1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
        totalEmissiveRadiance += vec3(0.62, 0.68, 0.72) * pow(fr, 2.6) * 0.55 + diffuseColor.rgb * 0.2; }`);
  };
  mat.customProgramCacheKey = () => 'camo2' + pal.join(',');
  return mat;
}
// v24: three r160 draws every shadow caster with ONE shared depth material, so skinned soldiers interleaved with static meshes
// flipped its shader program ~46× per frame (each getProgram allocates a parameter object + key string → GC stutter).
// One depth material for all skinned meshes keeps both programs stable; on the prototype so SkeletonUtils corpse clones get it too.
THREE.SkinnedMesh.prototype.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });

class SoldierFactory {
  constructor(tf, weaponModels) {
    this.wm = weaponModels; this.cache = {};
    const fab = tf.surface('fabric');
    this.baseMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05, map: fab.map, normalMap: fab.normalMap });
    this.gunMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.7 });
    this.baseMat.userData.keep = this.gunMat.userData.keep = true;
  }
  // lod 1 (v24): the same soldier with ~8× fewer triangles for distant bots — plain boxes, low-segment spheres / capsules.
  _geo(team, lod = 0) {
    const ck = team + (lod ? ':lod' : ''); if (this.cache[ck]) return this.cache[ck];
    const P = TEAM_PALETTE[team], parts = {};
    const add = (part, g, hex, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
      g = g.index ? g.toNonIndexed() : g; g.scale(sx, sy, sz);
      if (rx || ry || rz) g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
      g.translate(x, y, z);
      const col = new THREE.Color(hex), n = g.attributes.position.count, c = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { c[i * 3] = col.r; c[i * 3 + 1] = col.g; c[i * 3 + 2] = col.b; }
      g.setAttribute('color', new THREE.BufferAttribute(c, 3));
      g.setAttribute('camo', new THREE.BufferAttribute(new Float32Array(n).fill(hex === P.uniform || hex === P.pants || hex === P.helmet ? 1 : 0), 1));
      for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color', 'camo'].includes(k)) g.deleteAttribute(k);
      (parts[part] = parts[part] || []).push(g);
    };
    const RB = (w, h, d, r) => (lod ? new THREE.BoxGeometry(w, h, d) : new RoundedBoxGeometry(w, h, d, 2, r));
    const cap = (r, l) => (lod ? new THREE.CapsuleGeometry(r, l, 1, 6) : new THREE.CapsuleGeometry(r, l, 4, 10));
    const sph = (r, ws, hs, ...arc) => new THREE.SphereGeometry(r, lod ? Math.max(6, ws >> 1) : ws, lod ? Math.max(4, hs >> 1) : hs, ...arc);
    const tor = (r, t) => new THREE.TorusGeometry(r, t, lod ? 3 : 6, lod ? 8 : 20);
    const limb = (part, a, b, r, hex) => {
      const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = new THREE.Vector3().subVectors(B, A), len = d.length();
      const g = cap(r, Math.max(0.01, len - r)); g.translate(0, len / 2, 0);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())); g.translate(A.x, A.y, A.z);
      add(part, g, hex);
    };
    // legs (pivot at hip / knee)
    add('thigh', cap(0.085, 0.3), P.pants, 0, -0.2, 0);
    add('thigh', RB(0.14, 0.1, 0.1, 0.03), P.pouch, 0.06, -0.16, 0.01);
    add('shin', cap(0.07, 0.3), P.pants, 0, -0.2, 0);
    add('shin', RB(0.1, 0.1, 0.06, 0.03), 0x2a2a2a, 0, -0.03, -0.075);
    add('shin', RB(0.13, 0.11, 0.27, 0.04), P.boot, 0, -0.44, -0.04);
    // torso (pivot at hips)
    add('torso', RB(0.36, 0.2, 0.22, 0.06), P.pants, 0, 0.02, 0);
    add('torso', RB(0.34, 0.24, 0.2, 0.07), P.uniform, 0, 0.2, 0);
    add('torso', RB(0.44, 0.36, 0.29, 0.06), P.vest, 0, 0.42, 0);
    for (const x of [-0.12, 0, 0.12]) add('torso', RB(0.085, 0.11, 0.05, 0.015), P.pouch, x, 0.33, -0.16);
    add('torso', RB(0.3, 0.32, 0.13, 0.04), P.pouch, 0, 0.44, 0.2);
    add('torso', RB(0.06, 0.2, 0.05, 0.02), 0x1e1e1e, 0.1, 0.62, 0.22);
    for (const sx of [-1, 1]) { const s = sph(0.075, 10, 8); add('torso', s, P.uniform, sx * 0.235, 0.53, 0); add('torso', RB(0.05, 0.05, 0.1, 0.02), P.band, sx * 0.25, 0.44, 0); }
    add('torso', new THREE.CylinderGeometry(0.055, 0.06, 0.08, lod ? 6 : 10), P.uniform, 0, 0.62, 0);
    // head (pivot at neck)
    add('head', sph(0.105, 16, 12), P.face, 0, 0.1, 0, 0, 0, 0, 0.95, 1.12, 1);
    add('head', RB(0.08, 0.035, 0.02, 0.008), P.goggle, 0, 0.1, -0.097);
    // v58 the helmet (with its goggles, mount and team band) is its own part: a SF2 headshot knocks it off
    add('helmet', sph(0.132, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.52), P.helmet, 0, 0.12, 0.004);
    add('helmet', tor(0.128, 0.012), P.helmet, 0, 0.125, 0.004, Math.PI / 2);
    add('helmet', RB(0.2, 0.045, 0.04, 0.015), P.goggle, 0, 0.18, -0.115, 0.3);
    add('helmet', RB(0.05, 0.05, 0.04, 0.01), 0x151515, 0, 0.22, -0.12);
    add('helmet', tor(0.133, 0.01), P.band, 0, 0.16, 0.004, Math.PI / 2 - 0.12);
    for (const sx of [-1, 1]) add('head', RB(0.04, 0.07, 0.06, 0.015), 0x252525, sx * 0.11, 0.1, 0);
    // arms (pivot at shoulder line), rifle-ready pose
    limb('arms', [0.23, 0, 0], [0.21, -0.22, -0.1], 0.06, P.uniform);
    limb('arms', [0.21, -0.22, -0.1], [0.08, -0.14, -0.32], 0.052, P.uniform);
    limb('arms', [-0.23, 0, 0], [-0.2, -0.16, -0.18], 0.06, P.uniform);
    limb('arms', [-0.2, -0.16, -0.18], [-0.03, -0.08, -0.5], 0.052, P.uniform);
    add('arms', RB(0.07, 0.07, 0.09, 0.025), P.glove, 0.07, -0.14, -0.34); add('arms', RB(0.07, 0.07, 0.09, 0.025), P.glove, -0.02, -0.07, -0.52);
    const out = {};
    for (const [k, v] of Object.entries(parts)) out[k] = mergeGeometries(v, false);
    this.cache[ck] = out;
    return out;
  }

  create(team, weaponId) {
    const G = this._geo(team), G1 = this._geo(team, 1), mat = this.baseMat.clone(); mat.userData.keep = false; mat.userData.camo = TEAM_PALETTE[team].camo; camoMat(mat);
    const root = new THREE.Group(), legs = [], bones = [], parts = [], parts1 = [];
    const bone = (name, parent, x, y, z) => { const b = new THREE.Bone(); b.name = name; b.position.set(x, y, z); parent.add(b); bones.push(b); return b; };
    [-0.105, 0.105].forEach((sx, i) => { const hip = bone('hip' + i, root, sx, 0.92, 0), knee = bone('knee' + i, hip, 0, -0.42, 0); legs.push({ hip, knee }); parts.push([G.thigh, hip], [G.shin, knee]); parts1.push([G1.thigh, hip], [G1.shin, knee]); });
    const torso = bone('torso', root, 0, 0.92, 0), head = bone('head', torso, 0, 0.66, 0), arms = bone('arms', torso, 0, 0.5, 0), helmet = bone('helmet', head, 0, 0, 0);
    parts.push([G.torso, torso], [G.head, head], [G.arms, arms], [G.helmet, helmet]); parts1.push([G1.torso, torso], [G1.head, head], [G1.arms, arms], [G1.helmet, helmet]);
    root.updateMatrixWorld(true);
    const lod = [this._skinGeo(team, parts, bones), this._skinGeo(team, parts1, bones, 1)]; // same bones / skinIndex layout → swappable per frame
    const body = new THREE.SkinnedMesh(lod[0], mat); body.name = 'body';
    body.castShadow = true; body.receiveShadow = true; body.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.8); // covers crouch / death poses
    root.add(body); body.bind(new THREE.Skeleton(bones));
    // First-person spectating hides the head: a bone's `visible` does not hide skinned vertices, so collapse the bone instead.
    for (const b of [head, helmet]) Object.defineProperty(b, 'visible', { configurable: true, get() { return this._vis !== false; }, set(v) { this._vis = v; this.scale.setScalar(v ? 1 : 1e-4); } });
    const gunHolder = new THREE.Group(); gunHolder.position.set(0.06, -0.1, -0.32); arms.add(gunHolder);
    const muzzle = new THREE.Object3D(); gunHolder.add(muzzle);
    const s = { root, legs, torso, head, helmet, arms, gunHolder, muzzle, mat, gun: null, body, lod }; // lod: NOT in userData (clone() would JSON-copy it)
    this.setWeapon(s, weaponId);
    return s;
  }

  // Bind-pose geometry for one team: every part transformed by its bone's bind matrix, skinIndex = that bone, weight 1.
  _skinGeo(team, parts, bones, lod = 0) {
    const key = team + ':skin' + (lod ? ':lod' : ''); if (this.cache[key]) return this.cache[key];
    const list = parts.map(([geo, b]) => {
      const g = geo.clone().applyMatrix4(b.matrixWorld), n = g.attributes.position.count, bi = bones.indexOf(b);
      const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) { si[i * 4] = bi; sw[i * 4] = 1; }
      g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
      return g;
    });
    const merged = mergeGeometries(list, false); list.forEach((g) => g.dispose());
    return (this.cache[key] = merged);
  }

  setWeapon(s, id) {
    if (s.gun) s.gunHolder.remove(s.gun);
    // (v64d SF2's third-person M4A1 (v63f GUN_3RD, 4 parts = 4 draw calls a soldier, ×2 with shadows) dropped for speed — user 10-28)
    s.gun = new THREE.Mesh(this.wm.tp(id), this.gunMat); s.gun.castShadow = true; s.gunHolder.add(s.gun);
    const spec = WEAPON_DATABASE[id] && WEAPON_DATABASE[id].tp;
    const len = spec ? spec.len * 0.72 : ({ m4: 0.42, g36c: 0.55, mp5: 0.34, m200: 0.85, p226: 0.12, deagle: 0.15, knife: 0.2, p90: 0.3, m870: 0.62, m249: 0.76 }[id] ?? 0.3);
    const small = id === 'p226' || id === 'deagle' || id === 'knife' || !!(spec && spec.pistol);
    s.muzzle.position.set(0, 0.01, -len);
    s.gunHolder.position.set(small ? 0.03 : 0.06, small ? -0.12 : -0.1, small && id !== 'knife' ? -0.42 : -0.32);
  }
}

export { GunBuilder, SoldierFactory, TEAM_PALETTE, WeaponModels, camoMat, ensureGunModels, gunModelReady, loadGunModels, loadGunPics };
