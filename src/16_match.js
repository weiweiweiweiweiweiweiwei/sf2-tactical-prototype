import { playMode, roomBots, activeLoadouts, activeQuality, APEX, apexShield, BOT_POOLS, calcDamage, CANNON, CFG, clamp, FrameProfiler, FREEZE_TIME, gunSetOf, isApexGun, lerp, LOADOUT_KEYS, loadoutDefs, MODES, nextFrame, PART_MULT, pick, POINTS, rand, RoomEnvironment, RULES, setGunSet, Settings, Sky, THREE, TMP_V1, TMP_V2, TMP_V3, WEAPON_DATABASE, WEAPON_DEFS, wrapAngle } from './01_core.js';
import { CAO } from './03_textures.js';
import { CharacterMotor, CollisionWorld, PEN, PEN_BODY, PEN_MAX, PEN_PANEL, PEN_PART } from './04_collision.js';
import { Effects, PhysicsWorld } from './05_physics_fx.js';
import { MapBuilder } from './06_mapbuilder.js';
import { MAPS } from './07_maps.js';
import { NavGraph } from './08_nav_input.js';
import { TEAM_PALETTE, ensureGunModels, gunModelReady } from './09_models.js';
import { BTN } from './12b_cmd.js';
import { NET_WEAPONS, netV3 } from './12c_netutil.js';
import { WeaponSystem } from './11_weaponsystem.js';
import { Player } from './12_player.js';
import { Bot, TeamHQ, TeamIntel, soldierCorpse } from './13_bots.js';
import { AIDebug } from './14c_aidebug.js';
import { createRule } from './15b_rules.js';
/* =====================================================================
   MATCH — one game session: world, lighting/IBL, teams, combat,
   scoring, grenades, freeze time. All mode-specific logic lives in
   the Rule state machine (TDM / Elimination / Relic / Domination).
   ===================================================================== */
// v73b a team's respawn ground (Match.makeRespawns), as shares of the way between the bases: `way` on foot, `D` as the crow flies.
// A map's def.respawn overrides single values; its keep(p) can rule places out (Sky City: its trams, the edge)
const RESPAWN = {
  side: 0.46,   // own half: the walk home is at most this share of the walk home + the walk to the enemy's base
  reach: 0.45,  // round the base: at most this × way from it …
  fwd: 0.2,     // … or round a forward zone: within this × D of it
  foe: 0.5,     // never within this × D of the enemy's base
  detour: 1.7,  // no far corners: base → point → enemy's base at most this × way
  base: 0.08,   // clear of the base itself, which has its own spawn points: this × D
};
class Match {
  constructor(app, config) {
    this.app = app; this.config = config; this.def = MAPS[config.map]; this.mode = config.mode; this.rule = config.rule;
    this.audio = app.audio; this.time = 0; this.running = false; this.phase = 'loading';
    this.rules = createRule(config.rule, this);
    const rc = (config.ruleCfg && config.ruleCfg[config.rule]) || RULES[config.rule].def;
    this.target = rc.target; this.roundTime = RULES[config.rule].timeUnit === 'sec' ? rc.time : 0;
    this.timeLeft = RULES[config.rule].timeUnit === 'sec' ? rc.time : rc.time ? rc.time * 60 : Infinity; // v45: score modes have no time limit
    this.opts = Object.assign({ pickup: true, killcam: true, ff: false, dmg: 'sf2' }, config.opts); // room 設置: weapon pickup, killcam, friendly fire, damage model
    this.gunSet = gunSetOf(this.opts); setGunSet(this.gunSet); // v67h 槍枝: SF2 or Apex guns this match (independent of 扣血)
    this.apex = this.opts.dmg === 'apex'; // v58 扣血機制: SF2 (helmet) or Apex (Evo shield) — APEX in 01_core.js
    this.score = { alpha: 0, bravo: 0 }; this.roundWins = { alpha: 0, bravo: 0 }; this.round = 0;
    this.stats = { shots: 0, hits: 0 }; this.firstBlood = true; this.acc = 0; this.spotT = 0; this.freezeT = 0; this.roundEndT = 0;
    this.grenades = []; this.combatants = []; this.bots = []; this.timers = [];
    this.rec = { frames: [], shots: [], last: -9 }; this.kc = null; // v13 killcam
    this.loadoutIndex = clamp(config.loadout | 0, 0, LOADOUT_KEYS.length - 1); this.nextSpawnLoadoutIndex = null; this.lastHitSnd = 0;
    this.intel = { alpha: new TeamIntel(this.def.bounds), bravo: new TeamIntel(this.def.bounds) };
    this.drops = []; this.dropSeq = 0; this.pickTarget = null;
    this.net = null; this.humans = []; this.netSeq = 0; // v25: NetHost / NetClient session, remote humans (host)
  }
  get isClient() { return !!this.net && this.net.role === 'client'; }

  // Game-time scheduler (pauses with the game, unlike setTimeout).
  schedule(delay, fn) { this.timers.push({ t: this.time + delay, fn }); }
  runTimers() { if (!this.timers.length) return; const due = this.timers.filter((x) => x.t <= this.time); if (!due.length) return; this.timers = this.timers.filter((x) => x.t > this.time); for (const x of due) x.fn(); }

  canMove() { return this.phase === 'live' || this.phase === 'roundEnd'; }
  canAct() { return this.phase === 'live'; }
  aliveCount(team) { let n = 0; for (const c of this.combatants) if (c.team === team && c.alive) n++; return n; }
  // Team points go through the rule (Domination lock-out: no points at all while the enemy holds every zone).
  addTeam(team, pts) { if (!this.rules.canScore(team)) return false; this.score[team] += pts; return true; }

  async build(progress) {
    const app = this.app, def = this.def;
    progress(0.04, '生成 PBR 材質');
    await nextFrame();
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(Settings.data.fov, innerWidth / innerHeight, 0.05, 600); this.camera.rotation.order = 'YXZ';
    this.collision = new CollisionWorld(); this.physics = new PhysicsWorld(this.scene, this.audio);
    this.physics.segClear = (a, b) => this.collision.segmentClear(a, b); // (v68l a propped corpse is laid away from the wall it leans on)
    // v68i SF2 bCheckSoundOcclusion: shots behind a wall are muffled. A barrel poking past a crate edge is not "behind" it: the
    // point 0.35 m above the muzzle (the shooter's eyes) counts too.
    const col = this.collision, cam = this.camera, up = new THREE.Vector3();
    this.audio.occluder = (p) => !col.segmentClear(cam.position, p) && !col.segmentClear(cam.position, up.set(p.x, p.y + 0.35, p.z));
    this.builder = new MapBuilder(this, def);
    progress(0.12, '建構地圖幾何'); await nextFrame();
    // v44: maps with Blender visuals (GLB) load them before building the colliders. v62t one shared load per map (def._preloadP): the
    // room starts it in the background (App.warm) — a match that begins meanwhile waits for that one instead of starting another
    if (def.preload) {
      if (def._preloadP) await def._preloadP;
      if (!def._preloadP) def._preloadP = def.preload().catch((e) => { def._preloadP = null; throw e; });
      await def._preloadP;
    }
    const tb = performance.now(); def.build(this.builder); const tf = performance.now(); this.builder.flush(); this.builder.bakeContactAO();
    if (window.__loadT) Object.assign(window.__loadT, { 'def.build': Math.round(tf - tb), 'flush + contact AO': Math.round(performance.now() - tf) }); // v62t (tools/_loadprof.mjs)
    progress(0.38, '載入 HDRI 環境光'); await nextFrame();
    this.setupLighting();
    await this.setupEnvironment();
    // v62t the level is complete and lit: its shaders start compiling now (KHR_parallel_shader_compile — off the main thread) while
    // the nav graph, soldiers and guns load; the compile stage below then waits only for what is left (soldiers, viewmodel, effects)
    this.effects = new Effects(this.scene, app.tex, this.audio); this.effects.camera = this.camera; // (v62t before the compile: its muzzle / blast lights count in every lit shader) (v68k the camera: particle sort, smoke veil, LOD)
    app.post.applyWorld(this, activeQuality());
    const tc = performance.now(); this._precompile = app.renderer.compileAsync ? app.post.compileAsync(this.scene, this.camera, null, activeQuality()).then(() => { if (window.__loadT) window.__loadT['world shaders (background)'] = Math.round(performance.now() - tc); }).catch(() => {}) : null;
    progress(0.56, '計算 Bot 導航網格'); await nextFrame();
    this.nav = new NavGraph(this.collision, this.builder, def);
    for (const mc of this.builder.mechs) if (mc.initNav) mc.initNav(this.nav);
    // v5 patrol network: designer waypoints snapped onto reachable nav nodes (bots patrol these until they see / hear something)
    this.patrol = this.builder.waypoints.map((p) => this.nav.snap(p, 8)).filter((p) => { const n = this.nav.nearest(p, false); return n && n.p.distanceTo(p) < 3; });
    progress(0.7, '部署部隊'); await nextFrame();
    this.player = new Player(this);
    if (this.isClient) this.player.team = this.net.team === 'bravo' ? 'bravo' : 'alpha'; // a client plays on his room team, with no bots of its own
    const tg = performance.now(); await ensureGunModels(activeLoadouts(this.gunSet).flatMap((l) => loadoutDefs(this.mode, l))); try { app.makeIcons(); } catch (e) { console.warn('weapon icons', e); } // (v68k their icons, now that their models are in) // v65j only the guns of your three loadouts (F1–F3) if (window.__loadT) window.__loadT['gun models'] = Math.round(performance.now() - tg); // v45 Blender gun models (GLB) must be parsed before the viewmodels are built
    this.weapons = new WeaponSystem(this, loadoutDefs(this.mode, activeLoadouts(this.gunSet)[this.loadoutIndex])); this.weapons.setEnvironment(this.vmEnv || this.scene.environment);
    this.combatants.push(this.player);
    if (!this.isClient && roomBots(this.config)) { // v68x every mode brings bots unless the room turned AI off (v68p: only 虛擬對戰)
      for (let i = 0; i < this.config.allies - 1; i++) this.bots.push(new Bot(this, 'alpha', i, this.botWeapon()));
      for (let i = 0; i < this.config.enemies; i++) this.bots.push(new Bot(this, 'bravo', i, this.botWeapon()));
    }
    this.combatants.push(...this.bots);
    for (const b of this.bots) this.wantGun(b.def); // v67l the guns in play: their models load during the countdown (Match._gunQueue)
    this.combatants.forEach((c, i) => { c.netId = i + 1; this.refit(c); }); this.netSeq = this.combatants.length; // v25: stable ids (network snapshots, seeded spread)
    this.spawns = { alpha: this.makeSpawns('alpha'), bravo: this.makeSpawns('bravo') }; this.pruneSpawnLOS();
    this.respawnPts = this.makeRespawns(); // v68p SF2's random respawn points, v73b a list per team
    this.roamPts = this.makeRoamPoints(); this.hq = { alpha: new TeamHQ(this, 'alpha'), bravo: new TeamHQ(this, 'bravo') }; // v68p the bots' team HQs (SF2 SFHeadQuarters)
    this.spawnLOS = this.checkSpawnLOS(); window.__debug = Object.assign(window.__debug || {}, { map: def.id, spawnLOS: this.spawnLOS.visible > 0, spawnLOSPairs: this.spawnLOS });
    this.playerModel = app.soldiers.create(this.player.team, 'm4'); this.playerModel.root.scale.setScalar(this.def.traversal ? 1 : CFG.player.bodyScale); this.playerModel.root.visible = false; this.scene.add(this.playerModel.root); // third-person you, for killcams
    this.rules.init();
    const proxy = new THREE.Mesh(new THREE.CapsuleGeometry(0.26, 0.9, 4, 10), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
    proxy.castShadow = true; proxy.userData.noAO = true; this.scene.add(proxy); this.shadowProxy = proxy;
    this.applyEnvIntensity();
    progress(0.84, '編譯著色器'); await nextFrame();
    app.post.configure(this, activeQuality());
    if (this.isClient) { this.round = 1; this.rules.startRound(); } else this.startRound(); // v27: a client attaches once the host's match takes him in (App.startMatch)
    this.player.updateCamera(1); this.weapons.update(0, app.input, { x: 0, y: 0 });
    if (app.renderer.compileAsync) { const tw = performance.now(); await this._precompile; if (window.__loadT) window.__loadT['waited for world shaders'] = Math.round(performance.now() - tw); await app.post.compileAsync(this.scene, this.camera); await app.post.compileAsync(this.weapons.scene, this.weapons.camera); await app.post.compileAsync(this._warmGroup(), this.camera, this.scene); }
    else { app.renderer.compile(this.scene, this.camera); app.renderer.compile(this.weapons.scene, this.weapons.camera); }
    // v67l the warm frame also draws what a fight adds later (Match._warmGroup), once, under the loading screen: their shadow-depth
    // programs exist only after a first shadow pass (a body is the first skinned shadow caster — 150 ms at the first kill)
    const wg = this._warm; if (wg) { wg.position.copy(this.player.motor.pos); wg.traverse((o) => { o.frustumCulled = false; }); this.scene.add(wg); app.renderer.shadowMap.needsUpdate = true; }
    this._drawHidden(() => app.post.render(0.016, true));
    if (wg) this.scene.remove(wg);
    progress(1, '準備完成');
    this.running = true;
  }

  botWeapon() {
    if (this.gunSet === 'apex') { // v67h bots carry the match's gun set too: the Apex primaries this mode allows
      const F = MODES[this.mode] && MODES[this.mode].primaryFilter, pool = Object.keys(WEAPON_DEFS).filter((k) => isApexGun(k) && WEAPON_DEFS[k].slot === 'primary' && (!F || F.includes(WEAPON_DEFS[k].kind)));
      if (pool.length) return pick(pool);
    }
    return pick(BOT_POOLS[this.mode] || BOT_POOLS.general);
  }

  setupLighting() {
    const def = this.def, B = def.bounds, cx = (B.minX + B.maxX) / 2, cz = (B.minZ + B.maxZ) / 2;
    this.hemi = new THREE.HemisphereLight(def.hemi[0], def.hemi[1], def.hemi[2]); this.scene.add(this.hemi);
    const sun = this.sun = new THREE.DirectionalLight(def.sun.color, def.sun.intensity);
    sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.035;
    this.sunCenter = new THREE.Vector3(cx, 0, cz);
    this.setSunDir(new THREE.Vector3(...def.sun.pos).normalize());
    this.scene.add(sun, sun.target);
    this.scene.fog = new THREE.Fog(def.fog.color, def.fog.near, def.fog.far);
    this.app.renderer.toneMappingExposure = def.exposure;
  }

  setSunDir(dir) {
    const B = this.def.bounds, R = this.def.shadowFollow || Math.hypot(B.maxX - B.minX, B.maxZ - B.minZ) / 2 + 4, sun = this.sun;
    if (dir.y < 0.25) { dir.y = 0.25; dir.normalize(); }
    sun.position.copy(this.sunCenter).addScaledVector(dir, 140); sun.target.position.copy(this.sunCenter); sun.target.updateMatrixWorld();
    const sc = sun.shadow.camera; sc.left = -R; sc.right = R; sc.top = R; sc.bottom = -R; sc.near = 20; sc.far = 300; sc.updateProjectionMatrix();
    this.sunDir = dir.clone(); this.shadowR = R;
  }
  // Big maps: the shadow frustum follows the camera, snapped to shadow texels in light space (no shimmering).
  followShadow() {
    if (!this.def.shadowFollow) return;
    const d = this.sunDir, right = TMP_V1.set(0, 1, 0).cross(d).normalize(), up = TMP_V2.crossVectors(d, right).normalize(), c = this.camera.position;
    const texel = (2 * this.shadowR) / this.sun.shadow.mapSize.x, r = Math.round(c.dot(right) / texel) * texel, u = Math.round(c.dot(up) / texel) * texel;
    const center = TMP_V3.copy(right).multiplyScalar(r).addScaledVector(up, u).addScaledVector(d, c.dot(d));
    this.sun.position.copy(center).addScaledVector(d, 140); this.sun.target.position.copy(center); this.sun.target.updateMatrixWorld();
  }

  async setupEnvironment() {
    const app = this.app, def = this.def;
    let hdr = null;
    if (Settings.data.hdri && def.hdri) hdr = await app.loadHDR(def.hdri);
    if (hdr) {
      this.scene.environment = hdr.env; this.vmEnv = hdr.vmEnv;
      if (def.hdriBackground) { this.scene.background = hdr.tex; this.scene.backgroundIntensity = def.bgIntensity ?? 1; }
      if (def.sun.auto && hdr.sunDir) this.setSunDir(hdr.sunDir.clone());
    } else if (!def.indoor) {
      const sky = new Sky(); sky.scale.setScalar(4000);
      const u = sky.material.uniforms, s = def.sky || {};
      u.turbidity.value = s.turbidity ?? 6; u.rayleigh.value = s.rayleigh ?? 1.5; u.mieCoefficient.value = 0.005; u.mieDirectionalG.value = 0.8;
      const phi = THREE.MathUtils.degToRad(90 - (s.elevation ?? 40)), th = THREE.MathUtils.degToRad(s.azimuth ?? 180), sd = new THREE.Vector3().setFromSphericalCoords(1, phi, th);
      u.sunPosition.value.copy(sd); this.scene.add(sky); this.sky = sky;
      const skyScene = new THREE.Scene(), sky2 = new Sky(); sky2.scale.setScalar(4000); sky2.material.uniforms.sunPosition.value.copy(sd);
      for (const k of ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG']) sky2.material.uniforms[k].value = u[k].value;
      skyScene.add(sky2); this.envRT = app.pmrem.fromScene(skyScene, 0, 0.1, 5000); this.scene.environment = this.envRT.texture;
      if (def.sun.auto) this.setSunDir(sd.clone());
    } else {
      this.envRT = app.pmrem.fromScene(new RoomEnvironment(), 0.04); this.scene.environment = this.envRT.texture;
    }
    if (!this.scene.background) this.scene.background = new THREE.Color(def.background ?? 0x15181b);
    this.envTex = this.scene.environment; // kept so the low preset can drop world IBL and restore it later
    this.envK = hdr ? def.envIntensity : Math.max(0.6, def.envIntensity);
  }

  // Point every material (world, soldiers, viewmodel) lit by the scene's IBL at it as its OWN envMap — re-pointed, or cleared when a preset
  // drops the IBL, on every call (v62q, three r170: a material lit by scene.environment has its envMapIntensity replaced by
  // scene.environmentIntensity). v68r (user 12-05 1A): the per-material strength (envMapIntensity × the map's envIntensity, the gun's
  // ×0.6–2.2 normalisation) has had no effect since v65z (its line sat inside a comment) and is gone — the maps keep the look they have
  // had since; the map's envIntensity (envK) still sizes the low preset's ambient fill (15_postfx).
  applyEnvIntensity() {
    const seen = new Set();
    const set = (m, env) => {
      if (!m || seen.has(m) || !('envMapIntensity' in m)) return; seen.add(m);
      if (!m.envMap || m.userData.sceneEnv) { m.envMap = env || null; m.userData.sceneEnv = true; }
    };
    this.scene.traverse((o) => { const ms = Array.isArray(o.material) ? o.material : [o.material]; ms.forEach((m) => set(m, this.scene.environment)); });
    if (this.weapons) this.weapons.scene.traverse((o) => { const ms = Array.isArray(o.material) ? o.material : [o.material]; ms.forEach((m) => set(m, this.weapons.scene.environment)); }); // (v62t applyWorld runs it before the weapons exist)
  }

  _zonePoints(z) {
    const pts = [];
    for (let x = z.x0 + 0.6; x <= z.x1 - 0.6; x += 1.15) for (let zz = z.z0 + 0.6; zz <= z.z1 - 0.6; zz += 1.15) {
      const base = this.collision.terrain ? this.collision.terrain.heightAt(x, zz) : 0, g = this.collision.groundBelow(x, base + 1.5, zz, 0.3, 3, 0);
      if (g && g.y < base + 0.5 && !g.steep && this.collision.fits(x, g.y + 0.05, zz, 0.42, CFG.player.height)) { const p = new THREE.Vector3(x, g.y, zz); p.spawnYaw = z.yaw; pts.push(p); }
    }
    return pts;
  }
  makeSpawns(team) {
    if (this.def.spawnPoints) return this.def.spawnPoints(team, this);
    const fz = (this.builder.fwdZones && this.builder.fwdZones[team]) || [];
    this.fwdSpawns = this.fwdSpawns || {};
    this.fwdSpawns[team] = fz.map((z) => ({ pts: this._zonePoints(z), c: new THREE.Vector3((z.x0 + z.x1) / 2, 0, (z.z0 + z.z1) / 2), yaw: z.yaw })).filter((f) => f.pts.length);
    for (const f of this.fwdSpawns[team]) f.c.y = f.pts[0].y;
    const z = this.builder.zones[team], pts = [];
    for (let x = z.x0 + 0.6; x <= z.x1 - 0.6; x += 1.15) for (let zz = z.z0 + 0.6; zz <= z.z1 - 0.6; zz += 1.15) {
      const base = this.collision.terrain ? this.collision.terrain.heightAt(x, zz) : 0, g = this.collision.groundBelow(x, base + 1.5, zz, 0.3, 3, 0);
      if (g && g.y < base + 0.5 && !g.steep && this.collision.fits(x, g.y + 0.05, zz, 0.42, CFG.player.height)) pts.push(new THREE.Vector3(x, g.y, zz));
    }
    for (let i = pts.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pts[i], pts[j]] = [pts[j], pts[i]]; }
    return { pts, yaw: z.yaw };
  }

  // v63c a spawn point that sees any enemy spawn point (eye to eye) is dropped, keeping at least half of each side — Hangar's long
  // centre line had 10 such pairs ~90 m apart (z ≈ 3–4) that the sampled check caught 1 time in 3
  pruneSpawnLOS() {
    const A = this.spawns.alpha.pts, B = this.spawns.bravo.pts;
    if (!A.length || !B.length || A.length * B.length > 40000) return;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), seeA = new Set(), seeB = new Set();
    for (const p of A) for (const q of B) {
      a.set(p.x, p.y + CFG.player.eye, p.z); b.set(q.x, q.y + CFG.player.eye, q.z);
      if (this.collision.segmentClear(a, b)) { seeA.add(p); seeB.add(q); }
    }
    if (seeA.size && seeA.size <= A.length / 2) this.spawns.alpha.pts = A.filter((p) => !seeA.has(p));
    if (seeB.size && seeB.size <= B.length / 2) this.spawns.bravo.pts = B.filter((p) => !seeB.has(p));
  }

  // CLAUDE.md §4.8: eye-to-eye rays between enemy main spawn zones (standing eye height). Any clear pair = error for tools/check.mjs.
  // v63c every pair when there are not too many (was 16 sampled points a side)
  checkSpawnLOS() {
    const all = this.spawns.alpha.pts.length * this.spawns.bravo.pts.length <= 40000;
    const pick = (pts) => all ? pts : pts.filter((_, i) => i % Math.max(1, Math.floor(pts.length / 16)) === 0).slice(0, 16), A = pick(this.spawns.alpha.pts), B = pick(this.spawns.bravo.pts);
    const a = new THREE.Vector3(), b = new THREE.Vector3(); let visible = 0, minDist = Infinity;
    for (const p of A) for (const q of B) {
      a.set(p.x, p.y + CFG.player.eye, p.z); b.set(q.x, q.y + CFG.player.eye, q.z); minDist = Math.min(minDist, a.distanceTo(b));
      if (this.collision.segmentClear(a, b)) visible++;
    }
    return { visible, pairs: A.length * B.length, minDist: Math.round(minDist) };
  }

  /* v73b where a team comes back (user 12-29: people turned up in odd places — v68p spread one list over the whole map, far corners and
     roofs first, and both teams drew from it). Every team has its own points: on its own half (walked, not as the crow flies), round its base
     and its forward zones, clear of the enemy's base — all in proportion to the way between the bases (RESPAWN; a map's def.respawn overrides).
     SF2's maps keep SF2's own points where they are (tools/sf2_respawn.py), only shared out between the teams; on the other maps they are
     spread over the team's floor, on good ground only (_goodGround). → { alpha: [{ p, er, spare }], bravo: [...] }; null: this map respawns at its
     bases (SF2's Cannon has no respawn points). tools/_respawnmap.mjs draws them, tools/_respawntest.mjs tests them. */
  makeRespawns() {
    const def = this.def, nav = this.nav, A = this.spawns.alpha.pts, B = this.spawns.bravo.pts, own = def.respawnPoints ? def.respawnPoints(this) : undefined;
    if (own === null || !nav || !nav.valid.length || !A.length || !B.length) return null;
    const Q = { ...RESPAWN, ...def.respawn }, flat = (p, q) => Math.hypot(p.x - q.x, p.z - q.z), cen = (P) => P.reduce((t, p) => t.add(p), new THREE.Vector3()).divideScalar(P.length);
    const base = { alpha: cen(A), bravo: cen(B) }, D = flat(base.alpha, base.bravo), way = { alpha: this._walkTo(A[0]), bravo: this._walkTo(B[0]) }, out = {};
    const AB = way.bravo[nav.nearest(A[0], false).id]; // (Infinity: no floor joins the bases — Sky City's towers: each team has the whole of its own)
    for (const [team, foe] of [['alpha', 'bravo'], ['bravo', 'alpha']]) {
      const me = way[team], him = way[foe], F = ((this.fwdSpawns && this.fwdSpawns[team]) || []).map((z) => z.c);
      const mine = (p, i) => me[i] < Infinity && me[i] <= Q.side * (me[i] + him[i]) && me[i] + him[i] <= Q.detour * AB && flat(p, base[foe]) >= Q.foe * D && (!Q.keep || Q.keep(p));
      const near = (p, i) => (me[i] <= Q.reach * AB || F.some((c) => flat(p, c) <= Q.fwd * D)) && flat(p, base[team]) > Q.base * D;
      if (own) out[team] = own.filter((r) => { const n = nav.nearest(r.p, false); return n && mine(r.p, n.id); });
      else out[team] = this._spreadPoints(nav.valid.filter((n) => mine(n.p, n.id) && near(n.p, n.id)), base);
    }
    return out.alpha.length >= 4 && out.bravo.length >= 4 ? out : null;
  }
  // how far every nav node is from p on foot (m; Infinity: no way). Links go both ways, except on the baked Apex graphs (a drop)
  _walkTo(p) {
    const N = this.nav.nodes, d = new Float64Array(N.length).fill(Infinity), s = this.nav.nearest(p, false); if (!s) return d;
    let into = null; if (this.builder.navBaked) { into = N.map(() => []); for (const n of N) for (const e of n.edges) into[e.to].push({ to: n.id, cost: e.cost }); }
    const B = [[s.id]]; d[s.id] = 0; // (a bucket per metre)
    for (let k = 0; k < B.length; k++) for (const i of B[k] || []) {
      const c = d[i]; if (c < k) continue; // (reached by a shorter way since)
      for (const e of into ? into[i] : N[i].edges) { const v = c + e.cost; if (v < d[e.to] && N[e.to].ok) { d[e.to] = v; (B[v | 0] || (B[v | 0] = [])).push(e.to); } }
    }
    return d;
  }
  // a point for every 5 walkable 4 m squares of the pool (10–40), each as far from the others as can be (farthest-point sampling); then 40–120
  // spare spots between them (the more, the smaller the ground), corridors and corners too, for when the enemy is all over the team's half and
  // only a place he cannot see will do
  _spreadPoints(pool, base) {
    const nav = this.nav, out = [], L = pool.length; if (!L) return out;
    const open = (n) => { let c = 0; nav.near(n.p, 3.2, (m) => { if (m.ok && Math.abs(m.p.y - n.p.y) < 0.5 && Math.hypot(m.p.x - n.p.x, m.p.z - n.p.z) < 3.2) c++; }); return c; };
    const oc = []; for (let i = 0; i < L; i += Math.max(1, Math.floor(L / 200))) oc.push(open(pool[i])); oc.sort((a, b) => a - b);
    const thr = Math.max(2, Math.floor(oc[oc.length >> 1] * 0.75)); // (open ground: as many neighbours as most of this floor has — the graphs' spacing differs)
    const K = clamp(Math.round(new Set(pool.map((n) => Math.floor(n.p.x / 4) + ',' + Math.floor(n.p.z / 4))).size / 5), 10, 40), MAX = K + clamp(160 - 3 * K, 40, 120);
    const X = Float32Array.from(pool, (n) => n.p.x), Y = Float32Array.from(pool, (n) => n.p.y * 2), Z = Float32Array.from(pool, (n) => n.p.z), left = new Float32Array(L).fill(1e9); // (height counts double)
    // left: squared distance to the nearest point so far; −1 = done with. after(i, …): node i has become a point (or was bad ground) → the next one
    const after = (c, r2, ok) => { const x = X[c], y = Y[c], z = Z[c]; let far = 0, next = -1; for (let i = 0; i < L; i++) { let q = left[i]; if (q < 0) continue; const d = (X[i] - x) * (X[i] - x) + (Y[i] - y) * (Y[i] - y) + (Z[i] - z) * (Z[i] - z); if (d < r2) { left[i] = -1; continue; } if (ok && d < q) left[i] = q = d; if (q > far) { far = q; next = i; } } return next; };
    const mx = (base.alpha.x + base.bravo.x) / 2, mz = (base.alpha.z + base.bravo.z) / 2, at = [];
    let cur = 0; for (let i = 1; i < L; i++) if ((X[i] - mx) ** 2 + (Z[i] - mz) ** 2 < (X[cur] - mx) ** 2 + (Z[cur] - mz) ** 2) cur = i; // (the first one nearest to the front line)
    for (const spare of [false, true]) {
      if (spare) { left.fill(1e9); cur = at.length ? -1 : cur; for (const i of at) cur = after(i, 4, true); }
      for (let guard = spare ? 3 * (MAX - K) : 500; guard > 0 && cur >= 0 && out.length < (spare ? MAX : K); guard--) {
        const n = pool[cur], ok = open(n) >= (spare ? thr / 2 : thr) && this._goodGround(n, spare);
        if (ok) { const p = n.p.clone(); p.spawnYaw = null; out.push({ p, er: 15.24, spare }); at.push(cur); } // (null: _openYaw when somebody comes back there)
        cur = after(cur, ok ? 4 : 1, ok); // (no two points within 2 m)
      }
    }
    return out;
  }
  // fit to come back on: room to stand up, level, at least half of the ways round open (a spare spot: two, a corridor), not up on something
  // (roof, ledge, rock: the floor falls away on several sides, or most of the floor round about lies lower), and neither a crevice nor a dead end
  _goodGround(n, spare = false) {
    const nav = this.nav, N = nav.nodes, col = this.collision, T = col.terrain, p = n.p, H = this.player.motor.standHeight; if (!col.fits(p.x, p.y + 0.05, p.z, 0.42, H + 0.25)) return false;
    let ways = 0, drops = 0;
    for (let k = 0; k < 8; k++) {
      const dx = Math.sin(k * Math.PI / 4), dz = Math.cos(k * Math.PI / 4); let y = p.y, s = 0.7;
      for (; s < 3; s += 0.7) {
        const x = p.x + dx * s, z = p.z + dz * s, g = col.groundBelow(x, y + 0.6, z, 0.05, 1.8);
        if (!g) { if (T && T.heightAt(x, z) > y) { if (s < 1) return false; } else { const d = col.groundBelow(x, y + 0.3, z, 0.05, 60); if (!d || y - d.y > 1.5) drops++; } break; } // (the hillside, or an edge)
        if (s < 1 && Math.abs(g.y - y) > 0.4 * s) return false;
        if (!col.fits(x, g.y + 0.35, z, 0.25, H - 0.4)) break; y = g.y;
      }
      if (s >= 3) ways++;
    }
    if (ways < (spare ? 2 : 4) || drops > 1) return false;
    const low = new Map(), sq = (q) => Math.floor(q.x / 2) + ',' + Math.floor(q.z / 2); nav.near(p, 10, (m) => { if (m.ok && !(low.get(sq(m.p)) <= m.p.y)) low.set(sq(m.p), m.p.y); });
    const ys = [...low.values()].sort((a, b) => a - b); if (p.y - ys[ys.length >> 1] > 1.6 && !col.raycast(TMP_V1.set(p.x, p.y + H, p.z), TMP_V2.set(0, 1, 0), 40, false)) return false; // (an upper floor under a roof is fine)
    // the floor within an 8 m walk, and where the next 3 m lead: ≥ 12 squares of 2 m (spare: 10) with ways out in clearly different directions, or ≥ 22
    const c = new Map([[n.id, 0]]), Q = [n.id], floor = new Set(), out = [];
    for (const i of Q) for (const e of N[i].edges) { const v = c.get(i) + e.cost; if (v > 11 || !N[e.to].ok || c.get(e.to) <= v) continue; c.set(e.to, v); Q.push(e.to); }
    for (const [i, v] of c) if (v <= 8) floor.add(sq(N[i].p)); else out.push(Math.atan2(N[i].p.x - p.x, N[i].p.z - p.z));
    if (floor.size < (spare ? 10 : 12) || !out.length) return false;
    out.sort((a, b) => a - b); let gap = out[0] + 2 * Math.PI - out[out.length - 1]; for (let i = 1; i < out.length; i++) gap = Math.max(gap, out[i] - out[i - 1]);
    return floor.size >= 22 || 2 * Math.PI - gap >= 1.2;
  }
  // v68p the bots' roam points (TeamHQ): the reachable floor sampled evenly (farthest-point, ~1 per 6 walkable 4 m cells, 16–120),
  // the map's own patrol waypoints included
  makeRoamPoints() {
    const nav = this.nav, A = this.spawns.alpha.pts; if (!nav || !A.length) return [];
    const s0 = nav.nearest(A[0], false); if (!s0) return [];
    const seen = new Uint8Array(nav.nodes.length), stack = [s0.id]; seen[s0.id] = 1;
    while (stack.length) { const id = stack.pop(); for (const e of nav.nodes[id].edges) if (!seen[e.to] && nav.nodes[e.to].ok) { seen[e.to] = 1; stack.push(e.to); } }
    let pool = nav.valid.filter((n) => seen[n.id]); if (pool.length > 24000) { const k = Math.ceil(pool.length / 24000); pool = pool.filter((_, i) => i % k === 0); }
    if (!pool.length) return [];
    const cells = new Set(pool.map((n) => Math.floor(n.p.x / 4) + ',' + Math.floor(n.p.z / 4))).size, K = clamp(Math.round(cells / 6), 16, 120);
    const out = (this.patrol || []).map((p) => p.clone()), dmin = new Float32Array(pool.length).fill(1e9);
    const mark = (q) => { for (let i = 0; i < pool.length; i++) { const p = pool[i].p, d = (p.x - q.x) ** 2 + (p.z - q.z) ** 2 + ((p.y - q.y) * 4) ** 2; if (d < dmin[i]) dmin[i] = d; } };
    for (const q of out) mark(q);
    if (!out.length) { out.push(pool[0].p.clone()); mark(pool[0].p); }
    while (out.length < K) { let bi = -1, bd = 4; for (let i = 0; i < pool.length; i++) if (dmin[i] > bd) { bd = dmin[i]; bi = i; } if (bi < 0) break; out.push(pool[bi].p.clone()); mark(pool[bi].p); }
    return out;
  }
  // the most open of 8 ways to face at p (alike: the one nearest to yaw)
  _openYaw(p, yaw) {
    const eye = TMP_V1.set(p.x, p.y + (this.player.pace || CFG.player).eye, p.z), to = TMP_V2; let best = yaw, bl = -1;
    for (const k of [0, 1, -1, 2, -2, 3, -3, 4]) {
      const a = yaw + k * Math.PI / 4, dx = -Math.sin(a), dz = -Math.cos(a); let len = 0;
      for (const L of [3, 7, 13]) { if (!this.collision.segmentClear(eye, to.set(eye.x + dx * L, eye.y, eye.z + dz * L))) break; len = L; }
      if (len > bl) { bl = len; best = a; }
    }
    return best;
  }
  // nobody stands there (0.95 m: nobody comes back inside another soldier)
  _spotFree(p) { for (const c of this.combatants) if (c.alive && !c.removed && c.motor.pos.distanceToSquared(p) < 0.95 * 0.95) return false; return true; }
  // an enemy within 80 m would have a soldier who comes back at p in sight (head or chest)
  _spotSeen(p, foes) {
    const eye = TMP_V1, at = TMP_V2, col = this.collision, h = (this.player.pace || CFG.player).eye;
    for (const f of foes) { if (f.motor.pos.distanceToSquared(p) > 6400) continue; f.eyePos(eye); if (col.segmentClear(eye, at.set(p.x, p.y + h, p.z)) || col.segmentClear(eye, at.set(p.x, p.y + h * 0.65, p.z))) return true; }
    return false;
  }
  /* v73b where `who` comes back (the host decides; a client gets the place with the snapshot, NetClient._self). A spot is safe when no enemy
     is within its radius or would see him there, nobody stands on it and the team has not used it in the last 1.5 s. In this order:
     1 SF2's rule on the team's own points (SFRandomRespawn.GetPlayerStartByDefault, docs/research/sf2/respawn-and-roaming.md): the points
       within 20 m of a live teammate (height counts ×8); teammates with 4+ teammates within 30 m are left out when the team has more than 4
       (no spawning into a crowd); best = closest to the teammate / furthest from the enemies (friendD²/R² − (enemyD²/r² − 1))
     2 any other of the team's own points   3 its forward zones, the one furthest from the enemies first   4 its base
     5 nothing is safe: of all these and the spare spots a free one no enemy sees, far from them rather than near; if they see every one of
       them, the furthest. Never the map at large */
  _respawnSpot(team, who = null) {
    const now = this.time, all = (this.respawnPts && this.respawnPts[team]) || [], R = all.filter((r) => !r.spare), FR2 = 20 * 20, foes = this.combatants.filter((c) => c.alive && c.team !== team && !c.removed), dist = new Map(), seen = new Map();
    const foe2 = (p) => { let d = dist.get(p); if (d === undefined) { d = Infinity; for (const f of foes) d = Math.min(d, f.motor.pos.distanceToSquared(p)); dist.set(p, d); } return d; };
    const sight = (p) => { let v = seen.get(p); if (v === undefined) seen.set(p, v = this._spotSeen(p, foes)); return v; };
    const fresh = (p) => now - (p.usedT ?? -9) >= 1.5, safe = (p, er) => fresh(p) && foe2(p) > er * er && this._spotFree(p) && !sight(p), use = (p) => { p.usedT = now; if (p.spawnYaw === null) p.spawnYaw = this._openYaw(p, this.spawns[team].yaw); return p; };
    const some = (l, n = l.length) => { l = l.slice(); for (let i = l.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [l[i], l[j]] = [l[j], l[i]]; } return l.slice(0, n); };
    const members = this.combatants.filter((c) => c.team === team && !c.removed); let mates = members.filter((c) => c.alive && c !== who);
    if (members.length > 4) mates = mates.filter((m) => { let n = 0; for (const o of mates) if (o !== m && o.motor.pos.distanceToSquared(m.motor.pos) < 30 * 30) n++; return n < 4; });
    const by = new Map();
    for (const m of mates) for (const r of R) {
      const q = m.motor.pos, dx = r.p.x - q.x, dz = r.p.z - q.z, dy = (r.p.y - q.y) * 8, d2 = dx * dx + dz * dz + dy * dy, er2 = r.er * r.er; if (d2 >= FR2 || foe2(r.p) <= er2) continue;
      const v = d2 / FR2 - (Math.min(foe2(r.p), 1e6) / er2 - 1); if (!(by.get(r) <= v)) by.set(r, v);
    }
    for (const [r] of [...by].sort((a, b) => a[1] - b[1])) if (safe(r.p, r.er)) return use(r.p);
    for (const r of some(R)) if (!by.has(r) && safe(r.p, r.er)) return use(r.p);
    const F = ((this.fwdSpawns && this.fwdSpawns[team]) || []).slice().sort((a, b) => foe2(b.c) - foe2(a.c)).flatMap((z) => { const l = some(z.pts, 8); for (const p of l) p.spawnYaw ??= z.yaw; return l; });
    for (const p of F) if (safe(p, 15.24)) return use(p);
    const home = some(this.spawns[team].pts, 16); for (const p of home) if (safe(p, 8)) return use(p);
    const last = [...all.map((r) => r.p), ...F, ...home].filter((p) => this._spotFree(p)).map((p) => [p, (fresh(p) ? 1e3 : 0) + Math.sqrt(foe2(p)) * (0.75 + Math.random() / 2)]).sort((a, b) => b[1] - a[1]);
    const best = last.find(([p]) => !sight(p)) || last[0]; return best ? use(best[0]) : null;
  }
  pickSpawn(team, taken = [], forward = true, who = null) {
    if (forward && this.rules.respawns && this.phase === 'live') { const p = this._respawnSpot(team, who); if (p) return p; }
    const S = this.spawns[team]; // the first spawn, a round's start: the base
    let best = S.pts[0], bestScore = -Infinity;
    for (const p of S.pts) {
      let enemy = 99, mate = 99;
      for (const c of this.combatants) { if (!c.alive) continue; const d = c.motor.pos.distanceTo(p); if (c.team !== team) enemy = Math.min(enemy, d); else mate = Math.min(mate, d); }
      for (const t of taken) mate = Math.min(mate, t.distanceTo(p));
      const score = Math.min(enemy, 40) + (mate < 0.95 ? -100 : 0) + Math.random() * 2;
      if (score > bestScore) { bestScore = score; best = p; }
    }
    return best;
  }

  startRound() {
    this.round++;
    if (this.round === 1) this.audio.music('start'); // v67o the countdown's music (original)
    for (const n of this.grenades) this.physics.remove(n.dyn);
    this.grenades.length = 0;
    for (const s of this.effects.smokes) s.dispose(); this.effects.smokes.length = 0;
    while (this.drops.length) this.removeDrop(this.drops[0]);
    const taken = [], rb = this.rules.roundBased;
    this.player.setSpectate(null);
    for (const c of this.combatants) c.alive = false;
    for (const c of this.combatants) {
      const p = this.pickSpawn(c.team, taken, false); taken.push(p);
      if (c.isBot && rb) c.setWeapon(this.botWeapon()); // (friends keep their own loadout)
      c.respawn(p, this.spawns[c.team].yaw);
      c.spawnProtect = rb ? 0 : CFG.spawnProtect;
    }
    this.rules.startRound();
    this.phase = 'freeze'; this.freezeT = FREEZE_TIME;
    if (rb) this.timeLeft = this.roundTime;
    const hud = this.app.hud; hud.showDeath(false); hud.spectate(null); hud.roundBanner(null);
    if (this.net && this.net.role === 'host') this.net.onRound('start', this.round);
  }
  // v29 client: the host started round n (it already respawned everyone — our soldier comes back through the snapshot)
  clientRoundStart(n) {
    this.round = n;
    for (const g of this.grenades) this.physics.remove(g.dyn);
    this.grenades.length = 0;
    for (const s of this.effects.smokes) s.dispose(); this.effects.smokes.length = 0;
    while (this.drops.length) this.removeDrop(this.drops[0]);
    this.player.setSpectate(null); this.rules.startRound();
    const hud = this.app.hud; hud.showDeath(false); hud.spectate(null); hud.roundBanner(null);
  }
  clientRoundEnd(winner, reason) { this._roundBanner(winner, reason); }

  /* ------------------------------ combat ------------------------------ */
  // Hitscan through the whole intersection list. v68m SF2's penetration (user 12-04 2A): the round carries the gun's PenetrationPower;
  // every wall, crate or body it goes through takes off its material's ReducePower per cm crossed (04_collision PEN) and one of the
  // gun's MaxPenetrationCount, and what is left scales the damage (remaining ÷ full power). On the triangle maps the soup is asked for
  // the wall's far side (exitAfter) and then for what lies beyond it; a box's thickness is where the ray leaves it.
  fireBullet(shooter, origin, dir, def, opts = {}) {
    const range = def.range || 150, pellet = opts.pellet !== undefined;
    const hits = this.collision.raycastAll(origin, dir, range);
    for (const h of hits) h.type = 'world';
    const rew = shooter.isNet && this.net && this.net.rewind ? this.net.rewind(shooter) : null; // v29: a friend's shot sees what he saw
    for (const c of this.combatants) {
      if (!c.alive || c === shooter || (c.team === shooter.team && !this.opts.ff)) continue;
      const to = TMP_V1.subVectors(c.motor.pos, origin), t = to.dot(dir);
      if (t < 0 || t > range + 2) continue;
      const cx = origin.x + dir.x * t - c.motor.pos.x, cz = origin.z + dir.z * t - c.motor.pos.z;
      if (cx * cx + cz * cz > 4) continue;
      c.updateHitboxes();
      let best = null;
      for (const hb of c.hitboxes) { const r = CollisionWorld.rayBox(origin, dir, hb, range); if (r && (!best || r.t < best.t)) best = { type: 'target', t: r.t, part: hb.part, target: c }; }
      if (best) hits.push(best);
    }
    if (rew) this.net.restore(rew);
    hits.sort((a, b) => a.t - b.t);
    if (shooter.isPlayer && (!pellet || opts.pellet === 0)) this.stats.shots++;
    const full = def.pen ? def.pen[0] : 100, k0 = opts.dmgK || 1, tris = this.collision.tris, terrain = this.collision.terrain;
    let power = full, left = def.pen ? def.pen[1] : 1, endT = range, hitPlayer = false, kills = 0, walls = 0, passed = 0, hollow = 0;
    const cam = this.camera.position, loudShooter = shooter.isPlayer || origin.distanceTo(cam) < 45, fx = !pellet || opts.pellet < 3;
    const next = (i, t0) => { // the triangle map beyond t0, into the sorted list after i
      const p = TMP_V2.copy(origin).addScaledVector(dir, t0), nx = tris.raycast(p, dir, range - t0); if (!nx) return;
      const h = this.collision._triHit(origin, dir, { t: t0 + nx.t, n: nx.n, tri: nx.tri }); h.type = 'world';
      let j = i + 1; while (j < hits.length && hits[j].t < h.t) j++; hits.splice(j, 0, h);
    };
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      if (h.type === 'world') {
        const pc = PEN[h.pen || h.material] || PEN.concrete, near = loudShooter || h.point.distanceTo(cam) < 30;
        if (near && fx && !pc.nofx) this.effects.impact(h, !pellet || opts.pellet === 0);
        if (pc.never || h.collider === terrain || (h.tri === undefined && h.exit === undefined)) { endT = h.t; break; } // (ramps, terrain: stop)
        let thick = 0, tOut = h.t, counts = !pc.always && !pc.free;
        if (pc.always) { /* glass, wire, decals: straight through */ }
        else if (h.tri !== undefined) { // a triangle map: how thick is it here?
          const sg = tris.facing(h.tri, dir);
          if (hollow && sg === -hollow && pc.shell) { thick = PEN_PANEL; counts = false; hollow = 0; } // the far board of the crate it went into
          else {
            const tx = tris.exitAfter(origin, dir, h.t, h.tri, PEN_MAX);
            if (tx >= 0) { thick = tx - h.t; tOut = tx; } else if (pc.shell) { thick = PEN_PANEL; hollow = sg; } else { endT = h.t; break; } // (solid, more than 46 cm)
          }
        } else { // a box: shells (crates, desks, partitions) are two boards at most; a box flagged penetrable is cover meant to be shot through
          const through = h.exit - h.t; thick = pc.shell ? Math.min(through, 2 * PEN_PANEL) : h.penetrable ? Math.min(through, PEN_MAX) : through; tOut = h.exit;
          if (thick > PEN_MAX + 1e-3) { endT = h.t; break; }
        }
        if (counts && left <= 0) { endT = h.t; break; }
        power -= (pc.r || 0) * thick * 100;
        if (power <= 0) { endT = h.t; break; }
        if (counts) left--;
        if (!pc.always) walls++;
        if (tOut > h.t + 0.02 && near && fx && !pc.nofx) this.effects.impact({ point: origin.clone().addScaledVector(dir, tOut), normal: dir, material: h.material }, false); // the exit hole
        if (h.tri !== undefined) next(i, tOut + 0.003);
        continue;
      }
      const point = origin.clone().addScaledVector(dir, h.t);
      if (h.target.spawnProtect > 0) {
        this.effects.shield(point);
        if (shooter.isPlayer) { this.app.hud.hitmarker('shield'); this.audio.hit('shield'); }
        endT = h.t; break;
      }
      const wasAlive = h.target.alive;
      this.applyDamage(h.target, calcDamage(def, h.part, h.t, k0 * power / full, this.apex), h.part, shooter, def, dir, point, { collateral: kills > 0, wall: walls > 0, pierce: passed > 0 });
      if (h.target.isPlayer) hitPlayer = true;
      if (wasAlive && !h.target.alive) kills++;
      power -= PEN_BODY * (PEN_PART[h.part] || 0.25) * 100; // SF2's Body ReducePower 3.8 per cm of the part it went through (a chest: 114)
      if (left > 0 && power > 0) { left--; passed++; continue; } // the round carries on into whoever is behind
      endT = h.t; break;
    }
    if (kills >= 2 && shooter.isPlayer) { this.app.hud.announce('COLLATERAL', '一槍雙殺'); this.app.speak('collateral'); }
    // v8 near-miss suppression: a round cracking past within ~1.4 m alerts the bot / makes it dodge, not only hits
    if (!pellet || opts.pellet === 0) for (const c of this.combatants) {
      if (!c.alive || !c.ai || c.team === shooter.team) continue;
      const cp = TMP_V2.set(c.motor.pos.x, c.motor.pos.y + 1.2, c.motor.pos.z), t = TMP_V3.subVectors(cp, origin).dot(dir);
      if (t < 1 || t > endT + 0.5) continue;
      const d2 = TMP_V3.copy(origin).addScaledVector(dir, t).distanceToSquared(cp);
      if (d2 < 1.96) c.ai.onSuppressed(origin);
    }
    return { end: origin.clone().addScaledVector(dir, endT), dist: endT, hitPlayer, walls, left: Math.max(0, power) / full }; // (walls, left: tools/_pen.mjs)
  }

  // v25: muzzle flash and positional gunshot for a shot fired by anyone but the local player (remote humans) (v68k no tracer)
  thirdPersonShot(shooter, def, from, to, n = 1) {
    if (from.distanceTo(this.camera.position) < 110) {
      if (!def.suppressed) this.effects.worldFlash(from, def.kind === 'sniper' || def.kind === 'shotgun' ? 0.8 : 0.5);
    }
    this.audio.gunshot(def.sound, from, def.soundRate, def.sf2Shot ?? def.sf2);
  }

  meleeTrace(shooter, origin, dir, range) {
    const w = this.collision.raycast(origin, dir, range);
    let best = w ? Object.assign(w, { world: true }) : null;
    const rew = shooter.isNet && this.net && this.net.rewind ? this.net.rewind(shooter) : null;
    for (const c of this.combatants) {
      if (!c.alive || c === shooter || (c.team === shooter.team && !this.opts.ff)) continue;
      if (c.motor.pos.distanceTo(origin) > range + 1.5) continue;
      c.updateHitboxes();
      for (const hb of c.hitboxes) { const h = CollisionWorld.rayBox(origin, dir, hb, range); if (h && (!best || h.t < best.t)) best = { t: h.t, target: c, part: hb.part, point: origin.clone().addScaledVector(dir, h.t) }; }
    }
    if (rew) this.net.restore(rew);
    return best;
  }

  applyDamage(victim, dmg, part, attacker, def, dir, point, opts = {}) {
    if (this.isClient) return false; // v25: the host decides every hit and reports back hit markers / damage
    if (!victim.alive || this.phase !== 'live') return false;
    if (attacker && attacker !== victim && attacker.team === victim.team && !this.opts.ff) return false; // friendly fire (room option, off by default)
    if (victim.spawnProtect > 0) { if (point) this.effects.shield(point); if (attacker && attacker.isPlayer) { this.app.hud.hitmarker('shield'); this.audio.hit('shield'); } if (attacker && this.net) this.net.onHit(attacker, victim, 'shield', point); return false; }
    // v58 damage models. SF2: a headshot that would not kill knocks the helmet off and counts as a body hit. Apex: the shield
    // takes the damage first and the rest of the bullet carries into health; every point dealt to an enemy is Evo.
    let armor = null, absorbed = 0; // armor: 'helmet' | 'armor' (all on the shield) | 'break' (the shield gave out)
    const enemy = attacker && attacker !== victim && attacker.team !== victim.team, gun = def && def.kind !== 'knife' && def.kind !== 'grab' && !opts.blast && !opts.fall;
    if (!this.apex && part === 'head' && victim.helmet && gun && dmg < victim.hp) { dmg /= def.headMult ?? PART_MULT.head; this.helmetOff(victim, dir); armor = 'helmet'; }
    if (this.apex) {
      victim.hurtT = this.time;
      if (victim.shield > 0 && !opts.fall) { absorbed = Math.min(victim.shield, dmg); victim.shield -= absorbed; dmg -= absorbed; armor = victim.shield <= 0 ? 'break' : dmg > 0 ? null : 'armor'; }
      if (enemy) this._evo(attacker, absorbed + Math.min(dmg, Math.max(0, victim.hp)));
    }
    if (attacker && attacker.isPlayer && attacker.team !== victim.team) { const dd = attacker.dmgDone || (attacker.dmgDone = new Map()); dd.set(victim, (dd.get(victim) || 0) + absorbed + Math.min(dmg, Math.max(0, victim.hp))); } // v34 Tab board: damage per enemy
    victim.hp -= dmg; victim.lastPart = part;
    const kind = victim.hp <= 0 ? 'kill' : armor === 'helmet' || armor === 'break' ? armor : part === 'head' ? 'head' : armor || 'body';
    if (attacker && attacker !== victim && this.net) this.net.onHit(attacker, victim, kind, point);
    if (attacker && attacker !== victim) { const rec = victim.damageLog.get(attacker) || { amt: 0, t: 0 }; rec.amt += dmg; rec.t = this.time; victim.damageLog.set(attacker, rec); }
    if (point && dir && (armor === 'armor' || armor === 'break')) this.effects.shield(point); // shield sparks; blood only once health is hit
    if (point && dir && armor !== 'armor') { this.effects.blood(point, dir, part === 'head' ? 18 : 10); if (part === 'head' && def.kind !== 'knife' && def.kind !== 'grab' && point.distanceTo(this.camera.position) < 90) this.effects.helmetSpark(point, dir); }
    if (victim.flinch && dir) victim.flinch(part, dir, dmg);
    if (attacker && attacker.isPlayer && victim !== attacker) {
      this.stats.hits++;
      if (kind !== 'body' || this.time - this.lastHitSnd > 0.04) { this.audio.hit(kind); this.lastHitSnd = this.time; } // pellets: one tick per blast
      this.app.hud.hitmarker(kind);
    }
    if (!victim.isPlayer && victim.team !== this.player.team) victim.spottedT = this.time;
    victim.onDamaged(dmg, attacker, attacker ? attacker.motor.pos : (point || victim.motor.pos));
    if (victim.hp <= 0) this.onKill(victim, attacker, def, part, dir || new THREE.Vector3(0, 0, 1), opts);
    return true;
  }

  /* ------------------------------ v58 damage models ------------------------------ */
  // every (re)spawn: helmet back on (SF2); Apex: the shield of the soldier's Evo level, full (Evo is kept through deaths)
  refit(c) {
    c.helmet = true; c.hurtT = -99; if (c.model) c.model.helmet.visible = true;
    c.maxShield = this.apex ? apexShield(c.evo) : 0; c.shield = c.maxShield;
  }
  // Apex Evo: damage dealt levels the shield up; a new level fills it to the new size (as an Apex Shield Core does)
  _evo(c, amount) {
    if (!(amount > 0)) return;
    c.evo += amount; const max = apexShield(c.evo);
    if (max <= c.maxShield) return;
    c.maxShield = max; if (c.alive) c.shield = max;
    if (c.isPlayer) { this.app.hud.toast(`護盾升級 LV${APEX.shields.indexOf(max) + 1}（${max}）`); this.audio.uxCue('levelup'); } // (v67n SF2's level-up)
  }
  // Apex Mixtape-style recovery: after 4 s without damage, health refills first, then the shield
  _regen(h) {
    for (const c of this.combatants) {
      if (!c.alive || this.time - c.hurtT < APEX.regenDelay) continue;
      if (c.hp < 100) c.hp = Math.min(100, c.hp + APEX.regenHp * h);
      else if (c.shield < c.maxShield) c.shield = Math.min(c.maxShield, c.shield + APEX.regenShield * h);
    }
  }
  // SF2: the helmet flies off the head (host: when the shot lands; client: when a snapshot says it is gone)
  helmetOff(c, dir) {
    c.helmet = false;
    const M = c.model; if (!M || !M.helmet.visible) return;
    M.helmet.visible = false;
    const p = M.head.getWorldPosition(new THREE.Vector3()); p.y += 0.14;
    if (p.distanceTo(this.camera.position) > 80) return;
    const d = dir ? dir.clone().setY(0).normalize() : new THREE.Vector3(rand(-1, 1), 0, rand(-1, 1)).normalize();
    const mesh = this._helmetMesh(c.team);
    this.physics.addDynamic({ mesh, mass: 1.2, shape: new CANNON.Sphere(0.12), position: p, velocity: { x: d.x * 3.2 + rand(-0.6, 0.6), y: rand(2.6, 3.6), z: d.z * 3.2 + rand(-0.6, 0.6) },
      angularVelocity: { x: rand(-12, 12), y: rand(-6, 6), z: rand(-12, 12) }, life: 8, sink: 0.6 });
  }

  _helmetMesh(team) {
    this._helmetGeo = this._helmetGeo || new THREE.SphereGeometry(0.132, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.52);
    const mat = (this._helmetMats = this._helmetMats || {})[team] || (this._helmetMats[team] = new THREE.MeshStandardMaterial({ color: TEAM_PALETTE[team].helmet, roughness: 0.75, side: THREE.DoubleSide }));
    const mesh = new THREE.Mesh(this._helmetGeo, mat); mesh.castShadow = true; return mesh;
  }
  // v67l one of everything a fight ADDS to the scene (it is not there when the level's shaders are compiled at load): a casing, a thrown
  // grenade, a helmet shot off, a body, a dropped gun (its real model, the low-poly stand-in, its glow), a name tag / scope glint
  // as a friend's ghost brings them, a smoke grenade's puffs. The first of each used to compile its shader in the middle of the
  // match — 0.2–1.8 s frozen (tools/out/_hosthitch.mjs), and a host's freeze is everyone's. Never added to the scene: it only
  // keeps those programs alive (three drops a program with its last material).
  _warmGroup() {
    const app = this.app, g = this._warm = new THREE.Group(), add = (o) => { g.add(o); return o; }, tex = app.tex;
    const tryAdd = (f) => { try { const o = f(); if (o) add(o); } catch (e) { /* a model that is not there: nothing to warm */ } };
    for (const id of ['he', 'flash', 'smoke']) tryAdd(() => { const m = new THREE.Mesh(app.models.tp(id), app.soldiers.gunMat); m.castShadow = true; return m; });
    for (const team of ['alpha', 'bravo']) tryAdd(() => this._helmetMesh(team));
    tryAdd(() => { const c = soldierCorpse(this.playerModel, true); c.visible = true; return c; });
    for (const w of this.weapons.weapons) { const def = w.def; if (!Match.isGun(def)) continue;
      tryAdd(() => (gunModelReady(def) ? app.models.dropModel(def) : null));
      tryAdd(() => { const m = new THREE.Mesh(app.models.tp(def.model), app.soldiers.gunMat); m.castShadow = true; return m; }); }
    add(new THREE.Mesh(this.physics.casingGeo, this.physics.brass)); // v68g a spent casing (the first shot's first one froze the game for 370 ms)
    const spr = (o) => add(new THREE.Sprite(new THREE.SpriteMaterial(o)));
    spr({ map: tex.dot(), color: new THREE.Color(0.45, 1, 0.8), transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending }); // a drop's glow
    spr({ map: tex.dot(), depthTest: false, transparent: true, sizeAttenuation: false }); // a name tag
    spr({ map: tex.dot(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, sizeAttenuation: false }); // a scope glint
    for (const m of this.effects.warmMeshes()) add(m); // v68k the particle batches (smoke, puffs, fire, flashes) and the in-smoke veil
    return g;
  }
  // v73a a frame with what waits hidden for its moment in it (scorch marks, bullet holes, the far soldiers' bodies, your other guns). A compiled
  // program is finished by the driver only when something is first drawn with it: 0.35–0.45 s frozen on an Intel GPU at the first explosion or the
  // first dropped gun, although all had been compiled at load (tools/_replay.mjs). Lights stay off: their number is in every shader. (Tried as well:
  // the map outside the view, and one particle in the empty smoke and fire batches. No measurable difference, 3 runs each on NVIDIA and Intel)
  _drawHidden(draw) {
    const hid = [], lit = (o) => { let l = false; o.traverse((c) => { l = l || c.isLight; }); return l; };
    for (const sc of [this.scene, this.weapons.scene]) sc.traverse((o) => {
      if (!o.visible && !lit(o)) hid.push(o);
    });
    for (const o of hid) o.visible = true;
    try { draw(); }
    finally { for (const o of hid) o.visible = false; }
  }
  // v67l a gun whose model is not loaded yet (v65j: only your own loadouts are, at load) used to be fetched and parsed the
  // moment the first one dropped: 50–100 ms of this thread for the GLB, then its textures' upload — a frozen frame in the
  // middle of a fight, on the host for everyone. Now it waits for a moment a hitch costs nothing: outside the fight (the
  // countdown, a round's end), or while you are dead — a host with friends in the match waits for the first two only. One
  // at a time; until then that gun drops as the low-poly one (as before).
  wantGun(def) { if (def && Match.isGun(def) && !gunModelReady(def) && !(this._gunQ || (this._gunQ = [])).some((d) => d.id === def.id)) this._gunQ.push(def); }
  _gunQueue() {
    const Q = this._gunQ; if (!Q || !Q.length || this._gunBusy) return;
    const hosting = !!(this.net && this.net.role === 'host' && this.net.peers.size);
    if (this.phase === 'live' && (hosting || this.player.alive)) return;
    const def = Q.shift(); this._gunBusy = true;
    ensureGunModels([def]).catch(() => {}).then(() => { this._gunBusy = false; this._warmGunTextures(def); this._iconsDue = true; });
  }
  // v73a the same under the loading screen, one after the other for as long as it lasts anyway (App.startMatch): since the lobby no longer loads
  // every gun, these are the guns the bots carry
  async loadGuns(ms) {
    const Q = this._gunQ || [], end = performance.now() + ms; if (this._gunBusy) return; this._gunBusy = true;
    while (Q.length && performance.now() < end) { const def = Q.shift(); await ensureGunModels([def]).catch(() => {}); this._warmGunTextures(def); }
    this._gunBusy = false; this._iconsDue = true;
  }
  // v68g …and its textures (and shaders) go to the GPU right away, still in the calm moment: three uploads a texture at its first draw, which was
  // the first time that gun dropped — mid-fight, 70–300 ms frozen at a kill (tools/out/_newprogs.mjs)
  _warmGunTextures(def) {
    if (!gunModelReady(def) || !this.app.renderer.initTexture) return;
    try { const m = this.app.models.dropModel(def), seen = new Set();
      m.traverse((o) => { for (const mt of o.material ? [].concat(o.material) : []) for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap']) { const t = mt[k]; if (t && !seen.has(t)) { seen.add(t); this.app.renderer.initTexture(t); } } });
      // its shaders too (a scope's glass is a material of its own — 300 ms at its first drop), and v73a drawn once, under the floor (_drawHidden)
      this.app.post.compileAsync(m, this.camera, this.scene).then(() => {
        if (!this.running || this.app.match !== this || (this.phase === 'live' && this.player.alive)) return;
        const p = this.player.motor.pos; m.position.set(p.x, p.y - 3, p.z); m.traverse((o) => { o.frustumCulled = false; }); this.scene.add(m); this.app.post.render(0, this.player.alive); this.scene.remove(m);
      });
    } catch (e) { /* no model: nothing to upload */ }
  }

  /* ------------------------------ v13 KILLCAM ------------------------------ */
  // 20 Hz ring buffer (last 5.5 s) of every soldier's pose + every visible shot.
  _record() {
    const R = this.rec; if (this.time - R.last < 0.05) return; R.last = this.time;
    const f = new Float32Array(this.combatants.length * 7);
    this.combatants.forEach((c, i) => { const p = c.isPlayer ? c.renderPos : c.model.root.position; f[i * 7] = p.x; f[i * 7 + 1] = p.y; f[i * 7 + 2] = p.z; f[i * 7 + 3] = c.yaw; f[i * 7 + 4] = c.isPlayer ? c.pitch : c.aimPitch; f[i * 7 + 5] = c.motor.crouching ? 1 : 0; f[i * 7 + 6] = c.alive ? 1 : 0; });
    R.frames.push({ t: this.time, f }); while (R.frames.length && this.time - R.frames[0].t > 5.5) R.frames.shift();
    while (R.shots.length && this.time - R.shots[0].t > 5.5) R.shots.shift();
  }
  // v74c somebody came in or left (online): the record goes by the soldiers' places in the list. It starts again; a killcam that runs is over
  crowdChanged() { this.rec.frames.length = 0; this.rec.shots.length = 0; }
  recordShot(shooter, from, to, def) { if (this.net && this.net.role === 'host') this.net.onShot(shooter, from, to, def); if (!this.kc || this.kc.t === null) this.rec.shots.push({ t: this.time, i: this.combatants.indexOf(shooter), from: from.clone(), to: to.clone(), def }); }
  _startKillcam(killer, def) {
    if (Settings.data.killcam === false || this.isClient || !killer || killer.isPlayer || !this.combatants.includes(killer) || !this.rules.respawns || this.rec.frames.length < 20) return;
    const t0 = Math.max(this.rec.frames[0].t, this.time - 3.2), t1 = this.time + 0.35;
    this.kc = { killer, ki: this.combatants.indexOf(killer), def, t: null, t0, t1, delay: 0.9, shotIdx: 0, phase: [] };
    const pw = this.weapons.weapons.find((w) => w.def.slot === 'primary') || this.weapons.current;
    try { this.app.soldiers.setWeapon(this.playerModel, pw.def.model || pw.def.id); } catch (e) { /* keep the default rifle */ }
    this.player.respawnT = Math.max(this.player.respawnT, 0.9 + (t1 - t0) + 0.35);
  }
  _killcam(dt) {
    const K = this.kc, p = this.player, cam = this.camera;
    if (p.alive || this.phase !== 'live') { this._endKillcam(false); return; }
    if (K.delay > 0) { K.delay -= dt; return; } // let the death fall play first
    const F = this.rec.frames;
    if (K.t === null) { K.t = K.t0; this.app.hud.killcam(true, K.killer.name, K.def); for (const d of this.physics.dynamics) if (d.corpse && d.mesh) d.mesh.visible = false; }
    K.t += dt;
    if (K.t >= K.t1 || F.length < 2) { this._endKillcam(true); return; }
    let i = 1; while (i < F.length - 1 && F[i].t < K.t) i++;
    const a = F[i - 1], b = F[i], k = clamp((K.t - a.t) / Math.max(1e-3, b.t - a.t), 0, 1);
    this.combatants.forEach((c, ci) => {
      const o = ci * 7, M = c.isPlayer ? this.playerModel : c.model, alive = (k < 0.5 ? a : b).f[o + 6] > 0.5;
      M.root.visible = alive; if (c.tag) c.tag.visible = false; if (c.glint) c.glint.visible = false;
      if (!alive) return;
      const x = lerp(a.f[o], b.f[o], k), y = lerp(a.f[o + 1], b.f[o + 1], k), z = lerp(a.f[o + 2], b.f[o + 2], k), yaw = a.f[o + 3] + wrapAngle(b.f[o + 3] - a.f[o + 3]) * k, pit = lerp(a.f[o + 4], b.f[o + 4], k), cr = b.f[o + 5];
      M.root.position.set(x, y, z); M.root.rotation.y = yaw; M.arms.rotation.x = pit; M.head.rotation.x = pit * 0.6; M.head.visible = true;
      const sp = Math.hypot(b.f[o] - a.f[o], b.f[o + 2] - a.f[o + 2]) / Math.max(1e-3, b.t - a.t), amp = clamp(sp / 4.5, 0, 1);
      K.phase[ci] = (K.phase[ci] || 0) + dt * sp * 2.4; const sw = Math.sin(K.phase[ci]) * amp * 0.7;
      M.legs[0].hip.rotation.x = cr ? 0.12 : sw; M.legs[1].hip.rotation.x = cr ? 1.45 : -sw;
      M.legs[0].knee.rotation.x = cr ? -1.62 : Math.max(0, -Math.sin(K.phase[ci])) * amp * 0.9; M.legs[1].knee.rotation.x = cr ? -1.45 : Math.max(0, Math.sin(K.phase[ci])) * amp * 0.9;
      const hy = cr ? 0.52 : 0.92; M.legs[0].hip.position.y = M.legs[1].hip.position.y = hy; M.torso.position.y = hy; M.torso.rotation.set(0, 0, 0);
    });
    // over the killer's shoulder, looking where he aimed
    const o = K.ki * 7, kx = lerp(a.f[o], b.f[o], k), ky = lerp(a.f[o + 1], b.f[o + 1], k) + (b.f[o + 5] ? CFG.player.crouchEye : CFG.player.eye), kz = lerp(a.f[o + 2], b.f[o + 2], k);
    const yaw = a.f[o + 3] + wrapAngle(b.f[o + 3] - a.f[o + 3]) * k, pit = lerp(a.f[o + 4], b.f[o + 4], k), cp = Math.cos(pit);
    const fx = -Math.sin(yaw) * cp, fy = Math.sin(pit), fz = -Math.cos(yaw) * cp, rx = Math.cos(yaw), rz = -Math.sin(yaw);
    cam.position.set(kx - fx * 1.8 + rx * 0.72, ky - fy * 1.8 + 0.32, kz - fz * 1.8 + rz * 0.72);
    cam.lookAt(kx + fx * 30, ky + fy * 30, kz + fz * 30); cam.updateMatrixWorld();
    const S = this.rec.shots;
    while (K.shotIdx < S.length && S[K.shotIdx].t <= K.t) {
      const s = S[K.shotIdx++]; if (s.t < K.t0) continue;
      this.effects.worldFlash(s.from, 0.6);
      if (s.i === K.ki) this.audio.gunshot(s.def.sound, s.from, s.def.soundRate, s.def.sf2Shot ?? s.def.sf2);
    }
  }
  _endKillcam(skipped) {
    const K = this.kc; if (!K) return; this.kc = null;
    this.app.hud.killcam(false); this.app.hud.el.root.classList.remove('kcHide');
    this.playerModel.root.visible = false;
    for (const c of this.combatants) if (c.model) { c.model.root.visible = c.alive; if (c.alive) c.model.head.visible = true; } // (v74a friends too: one who came back while it ran stayed hidden from the host until his next life)
    for (const d of this.physics.dynamics) if (d.corpse && d.mesh) d.mesh.visible = true;
    const p = this.player;
    if (!p.alive && K.t !== null) p.respawnT = Math.min(p.respawnT, Math.max(0.3, CFG.respawn - p.deathT));
  }

  _killPoints(def, head) { return def.kind === 'knife' || def.kind === 'grab' ? POINTS.knife : def.kind === 'grenade' ? POINTS.grenade : head ? POINTS.head : POINTS.body; }
  _die(victim, killer, def, dir) { if (victim.isPlayer) victim.die(killer); else victim.die(dir, def.kind === 'sniper' ? 5.5 : def.kind === 'grenade' ? 7 : def.kind === 'knife' ? 1.5 : def.kind === 'shotgun' ? 4 : 2.6); }
  // your kill: points popup, multi-kill / streak / headshot announcer
  _killAnnounce(def, head, pts, opts, victim) {
    const hud = this.app.hud, p = this.player, ws = this.weapons;
    p.streak++; p.multi = this.time - p.lastKillT < 4 ? p.multi + 1 : 1; p.lastKillT = this.time; p.lastVictim = victim;
    { const rg = ws.current && ws.current.def === def && ws.current.vm && ws.current.vm.rig; if (rg && rg.camo) rg.camo.kill(); } // v64o a camo's kill flare (魔術迴路)
    let refill = ''; // v64n Apex 扣血 (user 10-28 B, like looting a death box): a kill puts one mag of the gun in hand back in its reserve, up to the full reserve
    if (this.apex && ws.current && ws.current.mag && ws.current.reserveMax) { const w = ws.current, add = Math.min(w.mag, w.reserveMax - w.reserveAmmo); if (add > 0) { w.reserveAmmo += add; refill = ` · 彈藥 +${add}`; } }
    hud.points(`+${pts}  ${def.kind === 'knife' ? '刀殺' : def.kind === 'grab' ? '擒拿擊殺' : def.kind === 'grenade' ? '手榴彈擊殺' : head ? '爆頭' : '擊殺'}${opts.collateral ? ' · 穿透' : ''}${refill}`);
    // v34 SF2 kill emblems — the strongest one first, then the extras
    const E = [], d = victim ? Math.hypot(victim.motor.pos.x - p.motor.pos.x, victim.motor.pos.z - p.motor.pos.z) : 0, gun = def.kind !== 'knife' && def.kind !== 'grab' && def.kind !== 'grenade';
    if (p.multi >= 2) E.push(['double', 'multi', 'specialist', 'specialforce'][Math.min(p.multi - 2, 3)]);
    if (def.kind === 'grenade') E.push('grenade');
    else if (def.kind === 'knife') { const f = victim ? TMP_V1.set(-Math.sin(victim.yaw), 0, -Math.cos(victim.yaw)) : null, b = victim ? TMP_V2.set(p.motor.pos.x - victim.motor.pos.x, 0, p.motor.pos.z - victim.motor.pos.z).normalize() : null; E.push(f && f.dot(b) < -0.707 ? 'slash' : 'knife'); }
    else if (def.kind === 'grab') E.push('grab');
    else E.push(head ? 'headshot' : 'kill');
    if (this.firstBlood) E.push('first');
    if (victim && p.lastKiller === victim) { E.push('revenge'); p.lastKiller = null; }
    if ((p.deathRun || 0) >= 3) E.push('welcome');
    if (gun && ws.current.def === def && ws.current.ammo === 0) E.push('lastshot');
    if (gun && def.kind === 'sniper' && ws.scopedIn && ws.clock - (ws.scopeAt ?? -9) < 0.4) E.push('fastzoom');
    if (gun && d > (def.kind === 'sniper' ? 60 : 40)) E.push('longshot');
    if (opts.wall) E.push('wall');
    if (opts.pierce || opts.collateral) E.push('pierce');
    p.deathRun = 0;
    if (!this.isClient && Math.random() < 0.06) { p.score += 100; setTimeout(() => hud.lucky(100), 900); } // SF2 'Lucky Point': a random bonus on a kill
    for (const id of E.slice(0, 4)) hud.emblem(id);
    const T = { double: 'continuous', multi: 'continuous', specialist: 'continuous', specialforce: 'continuous', lastshot: 'rare', first: 'rare', welcome: 'rare', headshot: 'special', wall: 'special', slash: 'special', revenge: 'special', knife: 'special', grenade: 'special', grab: 'special', pierce: 'special', fastzoom: 'normal', longshot: 'normal' }; // v64m SF2 kill sound tiers
    this.audio.killFeedback(['continuous', 'rare', 'special', 'normal'].find((t) => E.some((x) => T[x] === t)) || 'default');
    if (victim) hud.killNote(victim.name, E.find((x) => x === 'headshot' || x === 'grenade' || x === 'slash' || x === 'knife' || x === 'grab') || 'kill');
    p.emblems = p.emblems || {}; for (const id of E) p.emblems[id] = (p.emblems[id] || 0) + 1;
    const streaks = { 5: 'KILLING SPREE', 8: 'RAMPAGE', 12: 'UNSTOPPABLE', 16: 'GODLIKE' };
    this.audio.announceKill(E); // v67n SF2's kill announcer (its voice instead of the speech synthesiser for these)
    if (streaks[p.streak]) { hud.announce(streaks[p.streak], ''); this.audio.uxCue('challenge'); } // (v67n SF2's challenge pop-up sound on a streak milestone)
    else if (!opts.collateral) { const v = { double: 'DOUBLE KILL', multi: 'TRIPLE KILL', specialist: 'MULTI KILL', specialforce: 'ULTRA KILL', first: 'FIRST BLOOD', headshot: 'HEADSHOT', grenade: 'GRENADE KILL' }; const k = E.find((x) => v[x]); if (k) this.app.speak(v[k]); }
  }
  // the local player died: Revenge / Welcome Back bookkeeping + Love Shot (both died within 0.4 s)
  _playerDied(killer) {
    const p = this.player, hud = this.app.hud;
    p.deathRun = (p.deathRun || 0) + 1;
    if (killer && killer !== p) { if (p.lastVictim === killer && this.time - p.lastKillT < 0.4) hud.emblem('love'); p.lastKiller = killer; }
    p.multi = 0; setTimeout(() => hud.emblemClear(), 1500);
  }
  _killFeed(victim, killer, def, head, valid, opts) {
    this.app.hud.killfeed(valid ? killer.name : killer === victim ? '' : null, killer ? killer.team : 'bravo', killer === victim && def.kind !== 'fall' ? '自爆' : def, victim.name, victim.team, head, (killer && killer.isPlayer) || victim.isPlayer, opts.collateral);
  }

  onKill(victim, killer, def, part, dir, opts) {
    const head = part === 'head' && def.kind !== 'grenade', hud = this.app.hud, p = this.player;
    if (this.net && this.net.role === 'host') this.net.onKill(victim, killer, def, head, dir, opts);
    victim.deaths++;
    if (this.hq && this.hq[victim.team]) this.hq[victim.team].onDeath(victim, killer); // v68p the team HQ hears of it (route avoidance, killer report, camper check)
    this.rules.onDeath(victim);
    this.dropOnDeath(victim, dir);
    this._die(victim, killer, def, dir);
    const valid = killer && killer !== victim && killer.team !== victim.team;
    if (valid) {
      const pts = this._killPoints(def, head);
      killer.kills++; if (head) killer.headshots++; killer.score += pts;
      this.addTeam(killer.team, this.rules.killTeamPoints(pts));
      if (killer.isPlayer) this._killAnnounce(def, head, pts, opts, victim);
      this.firstBlood = false;
    }
    for (const [c, rec] of victim.damageLog) {
      if (c === killer || c.team === victim.team || this.time - rec.t > CFG.assistWindow || rec.amt < 20) continue;
      c.assists++; c.score += POINTS.assist; this.addTeam(c.team, this.rules.killTeamPoints(POINTS.assist) > 5 ? POINTS.assist : 0);
      if (c.isPlayer) { hud.points(`+${POINTS.assist}  助攻`); hud.emblem('assist'); }
    }
    victim.damageLog.clear();
    if (victim.isPlayer) { p.streak = 0; this._playerDied(killer); }
    this._killFeed(victim, killer, def, head, valid, opts);
    if (victim.isPlayer) {
      hud.showDeath(true, valid ? killer.name : '', def.name, head, this.rules.roundBased);
      if (this.rules.roundBased) this.nextSpectate(); else if (valid && this.opts.killcam) this._startKillcam(killer, def);
    }
    this.checkEnd();
  }

  // v25 client: the host reported a kill — the same deaths, kill feed and announcements, none of the game logic (scores arrive in snapshots)
  remoteKill(victim, killer, def, head, dir, opts) {
    const p = this.player, valid = killer && killer !== victim && killer.team !== victim.team;
    victim.deaths++;
    if (victim.alive || victim.isPlayer) this._die(victim, killer, def, dir);
    if (valid) { const pts = this._killPoints(def, head); killer.kills++; if (head) killer.headshots++; killer.score += pts; if (killer.isPlayer) this._killAnnounce(def, head, pts, opts, victim); this.firstBlood = false; }
    if (victim.isPlayer) { p.streak = 0; this._playerDied(killer); }
    this._killFeed(victim, killer, def, head, valid, opts);
    if (victim.isPlayer) { this.app.hud.showDeath(true, valid ? killer.name : '', def.name, head, this.rules.roundBased); if (this.rules.roundBased) this.nextSpectate(); } // v29: round modes — watch a teammate
  }

  nextSpectate() {
    const mates = this.combatants.filter((b) => b !== this.player && b.model && b.team === this.player.team && b.alive); // v29: friends (and on a client, ghosts) too
    if (!mates.length) { this.player.setSpectate(null); return; }
    const i = mates.indexOf(this.player.spectating);
    this.player.setSpectate(mates[(i + 1) % mates.length]);
  }

  checkEnd() { if (this.phase === 'live') this.rules.check(); }
  onTimeUp() { this.rules.timeUp(); }

  endRound(winner, reason) {
    if (this.phase !== 'live') return;
    if (winner) this.roundWins[winner]++;
    this.phase = 'roundEnd'; this.roundEndT = 4.2;
    if (this.net && this.net.role === 'host') this.net.onRound('end', winner, reason);
    this._roundBanner(winner, reason);
  }
  _roundBanner(winner, reason) {
    const mine = winner === this.player.team;
    this.app.hud.roundBanner({ title: winner ? (mine ? '我方贏得本回合' : '敵方贏得本回合') : '本回合平手', color: winner ? (winner === 'alpha' ? '#63b3ff' : '#ff5d52') : '#fff', a: this.roundWins.alpha, b: this.roundWins.bravo, sub: `ROUND ${this.round} · ${reason}` });
    this.app.speak(winner ? (mine ? 'round won' : 'round lost') : 'draw');
  }

  endMatch(winner) {
    if (this.kc) this._endKillcam(false);
    if (this.phase === 'over') return;
    if (this.net && this.net.role === 'host') this.net.onEnd(winner);
    this.phase = 'over'; this.winner = winner;
    this.app.onMatchEnd(this);
  }

  emitNoise(pos, radius, team, kind = 'noise') { for (const b of this.bots) if (b.alive && b.team !== team) b.ai.hear(pos, radius, kind); }

  // v63a F4: the AI debug labels (bots run on this machine only: offline or the host)
  toggleAIDebug() {
    if (this.isClient) return;
    if (!this.aiDebug) this.aiDebug = new AIDebug();
    this.app.hud.toast(this.aiDebug.toggle() ? 'AI 除錯顯示：開（F4 關閉）' : 'AI 除錯顯示：關');
  }

  // F1–F3: queue a loadout for the NEXT respawn (the current kit is not touched); the three sets pop up mid-screen like SF2.
  queueLoadout(i) {
    if (i < 0 || i >= LOADOUT_KEYS.length) return;
    this.nextSpawnLoadoutIndex = i === this.loadoutIndex ? null : i;
    const L = activeLoadouts(this.gunSet)[i];
    if (this.isClient) this.net.queueLoadout(L); // the host builds the same kit for our soldier at the next respawn
    this.audio.mech('queue');
    this.app.showLoadoutPicker(i, this.loadoutIndex);
  }

  /* ------------------------------ weapon drops / pickups ------------------------------ */
  static isGun(def) { return !!def && !!def.mag && def.kind !== 'knife' && def.kind !== 'grenade'; }
  // A dropped gun: physics body (it tumbles and settles), the detailed model (v64d), pulsing ground glow; remembers its ammo.
  dropWeapon(def, ammo, reserve, pos, vel, netId = 0) {
    if (!Match.isGun(def) || !this.opts.pickup) return null; // room option: no weapon drops / pickups
    const holder = new THREE.Group(); let gun; // v64d the detailed first-person model (no arms), real size; the low-poly one if it cannot be built
    this.wantGun(def); // v65j / v67l (later, when a hitch costs nothing: this drop shows the low-poly gun, a later one the real model)
    try { if (!gunModelReady(def)) throw 0; gun = this.app.models.dropModel(def); } catch (e) { gun = new THREE.Mesh(this.app.models.tp(def.model), this.app.soldiers.gunMat); gun.scale.setScalar(1.25); gun.castShadow = true; }
    holder.add(gun);
    // v67l a real model's materials differ from gun to gun (which maps it has), so its shader may be new: compiled in the
    // background first, the gun shown when it is ready (a few frames) — drawn at once, the frame waited for the compiler
    if (gun.isGroup && this.app.renderer.compileAsync) { holder.visible = false; this.app.post.compileAsync(holder, this.camera, this.scene).then(() => { holder.visible = true; }); }
    const len = ((WEAPON_DATABASE[def.id] && WEAPON_DATABASE[def.id].tp && WEAPON_DATABASE[def.id].tp.len) || (def.kind === 'pistol' ? 0.22 : 0.9)) * 0.62;
    const dyn = this.physics.addDynamic({ mesh: holder, mass: 3, shape: new CANNON.Box(new CANNON.Vec3(0.035, 0.06, Math.max(0.08, len / 2))), position: pos, velocity: vel,
      angularVelocity: { x: rand(-2, 2), y: rand(-6, 6), z: rand(-4, 4) }, linearDamping: 0.08, angularDamping: 0.45, life: 999, manual: true });
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.app.tex.dot(), color: new THREE.Color(0.45, 1, 0.8), transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending }));
    glow.scale.set(1.3, 1.3, 1); glow.userData.noAO = true; this.scene.add(glow);
    const d = { def, ammo, reserve, dyn, body: dyn.body, glow, t: 0, id: netId || ++this.dropSeq };
    this.drops.push(d);
    if (!netId && this.net && this.net.role === 'host') this.net.onDrop(d, pos, vel); // v30: friends see it fall the same way
    while (this.drops.length > 18) this.removeDrop(this.drops[0]);
    return d;
  }
  removeDrop(d) {
    const i = this.drops.indexOf(d); if (i < 0) return; this.drops.splice(i, 1);
    this.physics.remove(d.dyn); this.scene.remove(d.glow); d.glow.material.dispose(); if (this.pickTarget === d) this.pickTarget = null;
    if (this.net && this.net.role === 'host') this.net.onUndrop(d);
  }
  // v30 host: a friend pressed E — the relic first, then the gun in front of him (same reach and preference as yours)
  netInteract(np) {
    if (!np.alive || !this.canMove()) return;
    for (const mc of this.builder.mechs) if (mc.interact(np)) return; // v46 GO boxes first
    const st = this.rules.hudState ? this.rules.hudState() : null;
    if (st && st.kind === 'relic') { this.rules.interactPressed(np); }
    if (st && st.kind === 'tower' && this.rules.interactPressed(np)) return; // v67x E at the point takes it
    const ars = np.arsenal, f = np.lookDir(TMP_V1); let best = null, bs = Infinity;
    for (const d of this.drops) {
      const b = d.body, dx = b.position.x - np.motor.pos.x, dz = b.position.z - np.motor.pos.z, dist = Math.hypot(dx, dz), dy = b.position.y - np.motor.pos.y;
      if (dist > 2.0 || dy < -0.8 || dy > 1.8 || ars.slotIndex(d.def.slot) < 0) continue;
      const sc = dist - (f.x * dx + f.z * dz) / (dist || 1) / Math.max(1e-3, Math.hypot(f.x, f.z)) * 0.9;
      if (sc < bs) { bs = sc; best = d; }
    }
    if (!best) { this.rules.interactPressed(np); return; }
    const i = ars.slotIndex(best.def.slot), old = ars.weapons[i], def = best.def, ammo = best.ammo, reserve = best.reserve;
    this.removeDrop(best);
    ars.replaceSlot(i, def, ammo, reserve);
    const eye = np.eyePos(new THREE.Vector3()), fw = np.lookDir(new THREE.Vector3());
    if (Match.isGun(old.def)) this.dropWeapon(old.def, old.ammo, old.reserveAmmo, eye.clone().addScaledVector(fw, 0.6).setY(eye.y - 0.35), fw.clone().multiplyScalar(3.2).setY(1.4));
    this.net.onPickup(np, i, def, ammo, reserve);
  }
  // v30 client: the host's drops (spawned with the host's id, never by ourselves), and what we picked up
  clientDrop(e) {
    const def = WEAPON_DEFS[NET_WEAPONS[e.w | 0]], p = netV3(e.p), v = netV3(e.v);
    if (!Match.isGun(def) || !p || !v || this.drops.some((d) => d.id === (e.id | 0))) return;
    this.dropWeapon(def, clamp(e.a | 0, 0, 999), clamp(e.r | 0, 0, 9999), p, v, e.id | 0);
  }
  clientDropPose(e) {
    const d = this.drops.find((x) => x.id === (e.id | 0)), p = netV3(e.p), v = netV3(e.v), q = e.q;
    if (!d || !p || !v || !Array.isArray(q) || q.length !== 4 || !q.every(Number.isFinite)) return;
    const b = d.body; b.position.set(p.x, p.y, p.z); b.velocity.set(v.x, v.y, v.z); b.quaternion.set(q[0], q[1], q[2], q[3]); b.angularVelocity.scale(0.5, b.angularVelocity);
  }
  clientUndrop(id) { const d = this.drops.find((x) => x.id === id); if (d) this.removeDrop(d); }
  clientGot(e) {
    const def = WEAPON_DEFS[NET_WEAPONS[e.w | 0]], ws = this.weapons, i = e.i | 0;
    if (!Match.isGun(def) || !ws.weapons[i] || ws.weapons[i].def.slot !== def.slot) return;
    if (!gunModelReady(def)) { const life = this.player.life; ensureGunModels([def]).then(() => { if (this.player.alive && this.player.life === life && gunModelReady(def)) this.clientGot(e); }); return; } // (v73a as in pickup)
    ws.replaceSlot(i, def, clamp(e.a | 0, 0, 999), clamp(e.r | 0, 0, 9999));
    this.audio.mech('draw'); this.audio.mech('magin'); this.app.hud.setWeapon(ws);
    this.app.hud.toast(`拾取 ${def.name}（彈藥 ${e.a | 0}/${e.r | 0}）`);
  }
  dropOnDeath(c, dir) {
    const at = new THREE.Vector3(c.motor.pos.x, c.motor.pos.y + 1.1, c.motor.pos.z), v = new THREE.Vector3(dir.x * 2.2 + rand(-0.6, 0.6), 1.6, dir.z * 2.2 + rand(-0.6, 0.6));
    if (c.isPlayer) {
      const ws = this.weapons, w = Match.isGun(ws.current.def) ? ws.current : ws.weapons.find((x) => Match.isGun(x.def));
      if (w) this.dropWeapon(w.def, w.ammo, w.reserveAmmo, at, v);
    } else if (Match.isGun(c.def)) this.dropWeapon(c.def, Math.max(0, c.ammo), c.def.mag * 2, at, v);
  }
  // Nearest pickable gun within 2 m, preferring the one you look at.
  updateDrops(dt) {
    const p = this.player, ws = this.weapons, f = this.camera.getWorldDirection(TMP_V1);
    let best = null, bs = Infinity;
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i], b = d.body; d.t += dt;
      d.glow.position.set(b.position.x, b.position.y + 0.06, b.position.z); d.glow.material.opacity = 0.32 + 0.2 * Math.sin(this.time * 4 + d.id);
      if (d.t > 55 && !this.isClient) { this.removeDrop(d); continue; } // (v74c a client is told, clientUndrop: by its own clock it was too early whenever the host's page had stood still)
      if (!p.alive || !this.canMove()) continue;
      const dx = b.position.x - p.motor.pos.x, dz = b.position.z - p.motor.pos.z, dist = Math.hypot(dx, dz), dy = b.position.y - p.motor.pos.y;
      if (dist > 2.0 || dy < -0.8 || dy > 1.8 || ws.slotIndex(d.def.slot) < 0) continue;
      const facing = (f.x * dx + f.z * dz) / (dist || 1) / Math.max(1e-3, Math.hypot(f.x, f.z)), sc = dist - facing * 0.9;
      if (sc < bs) { bs = sc; best = d; }
    }
    this.pickTarget = best;
    return best ? `[E] 拾取 ${best.def.name} (彈藥: ${best.ammo}/${best.reserve})` : '';
  }
  pickup(d) {
    const ws = this.weapons, i = ws.slotIndex(d.def.slot), p = this.player;
    if (i < 0) return;
    // v73a a gun whose model is still to come is fetched first, then taken (it used to vanish: gone from the floor, and the swap failed)
    if (!gunModelReady(d.def)) { if (!d.coming) { d.coming = true; ensureGunModels([d.def]).then(() => { d.coming = false; if (p.alive && this.drops.includes(d) && gunModelReady(d.def)) this.pickup(d); }); } return; }
    const old = ws.weapons[i], def = d.def, ammo = d.ammo, reserve = d.reserve;
    ws.replaceSlot(i, def, ammo, reserve); this.removeDrop(d);
    const eye = p.eyePos(new THREE.Vector3()), fw = this.camera.getWorldDirection(new THREE.Vector3());
    if (Match.isGun(old.def)) this.dropWeapon(old.def, old.ammo, old.reserveAmmo, eye.clone().addScaledVector(fw, 0.6).setY(eye.y - 0.35), fw.clone().multiplyScalar(3.2).setY(1.4)); // old gun is thrown down in front
    this.audio.mech('draw'); this.audio.mech('magin');
    this.app.hud.toast(`拾取 ${def.name}（彈藥 ${ammo}/${reserve}）`);
  }
  // E key: relic first (Capture the Relic), then a gun under your nose, otherwise the mode's interaction.
  onInteract() {
    if (this.isClient) return; // v29/v30: the host decides pickups — the E press reaches it in our commands (Match.netInteract)
    for (const mc of this.builder.mechs) if (mc.interact(this.player)) return; // v46 GO boxes (bridge / trams)
    const st = this.rules.hudState ? this.rules.hudState() : null;
    if (st && (st.kind === 'relic' || st.kind === 'tower') && st.prompt) { this.rules.interactPressed(this.player); return; } // (v67x the point before a gun on the floor)
    if (this.pickTarget) { this.pickup(this.pickTarget); return; }
    this.rules.interactPressed(this.player);
  }

  /* ------------------------------ grenades ------------------------------ */
  // remote (v30 client): someone else's grenade as the host announced it — it flies here too, but only the host's word
  // (clientBoom) sets it off, where it really landed
  throwGrenade(owner, def, pos, vel, remote = null) {
    const mesh = new THREE.Mesh(this.app.models.tp(def.id), this.app.soldiers.gunMat); mesh.castShadow = true;
    const dyn = this.physics.grenadeBody(mesh, pos, vel);
    dyn.body.linearDamping = 0; // (v67n SF2's grenade: no drag, its own gravity and terminal speed — stepGrenades)
    const n = { def, owner, dyn, body: dyn.body, t: 0, prev: pos.clone(), id: remote ? remote.id : (this.nadeSeq = (this.nadeSeq || 0) + 1), remote: !!remote };
    this.grenades.push(n);
    if (!remote && this.net && this.net.role === 'host') this.net.onNade(n, pos, vel);
  }
  clientNade(e) {
    const def = WEAPON_DEFS[NET_WEAPONS[e.w | 0]], p = netV3(e.p), v = netV3(e.v);
    if (!def || def.kind !== 'grenade' || !p || !v || this.grenades.length > 40) return;
    this.throwGrenade(this.net.byId(e.o | 0) || { team: null }, def, p, v, { id: e.id | 0 });
  }
  clientBoom(e) {
    const def = WEAPON_DEFS[NET_WEAPONS[e.w | 0]], p = netV3(e.p);
    if (!def || def.kind !== 'grenade' || !p || (e.o | 0) === this.player.netId) return; // ours already went off here
    const i = this.grenades.findIndex((g) => g.remote && g.id === (e.id | 0));
    if (i >= 0) { this.physics.remove(this.grenades[i].dyn); this.grenades.splice(i, 1); }
    this.detonate({ def, owner: this.net.byId(e.o | 0) || { team: null }, body: { position: p } });
  }

  stepGrenades(h) { // v62r on the fixed clock, right after the physics step (was every frame): fuse and sweep in step with the bodies
    const o = TMP_V1, d = TMP_V2;
    for (let i = this.grenades.length - 1; i >= 0; i--) {
      const n = this.grenades[i]; n.t += h;
      { const v = n.body.velocity, N = CFG.nade; v.y += (N.gravity - CFG.physGravity) * h; const s = Math.hypot(v.x, v.y, v.z); if (s > N.terminal) { const k = N.terminal / s; v.x *= k; v.y *= k; v.z *= k; } } // v67n SF2's 0.7 g
      // anti-tunnelling: fast grenades are swept against the level every step and bounced off whatever they would pass through
      const b = n.body, cur = TMP_V3.set(b.position.x, b.position.y, b.position.z), seg = d.subVectors(cur, n.prev), len = seg.length();
      const tri = this.collision.tris; // v63m triangle maps: no cannon trimesh tiles (3 grenades = ~200k triangles, 100 ms a step) — every step is swept here
      if (len > (tri ? 0.004 : 0.08)) {
        seg.divideScalar(len);
        const h = this.collision.raycast(o.copy(n.prev), seg, len + 0.05, false);
        if (h) {
          const nrm = h.normal, v = b.velocity, vn = v.x * nrm.x + v.y * nrm.y + v.z * nrm.z;
          b.position.set(h.point.x + nrm.x * 0.07, h.point.y + nrm.y * 0.07, h.point.z + nrm.z * 0.07);
          if (tri && nrm.y > 0.7 && vn > -1.5) { if (vn < 0) { v.x -= vn * nrm.x; v.y -= vn * nrm.y; v.z -= vn * nrm.z; } } // (a slow touch on a floor: it rests, no bounce)
          else {
            if (vn < 0) { v.x -= 1.38 * vn * nrm.x; v.y -= 1.38 * vn * nrm.y; v.z -= 1.38 * vn * nrm.z; v.x *= 0.75; v.y *= 0.75; v.z *= 0.75; }
            this.audio.nadeBounce(b.position, Math.min(1, Math.abs(vn) / 8));
          }
          cur.set(b.position.x, b.position.y, b.position.z);
        }
      }
      if (tri) { // resting / rolling on a triangle floor: held on it, rolling friction
        const g = tri.groundAt(cur.x, cur.y + 0.05, cur.z, 0.03, 0.16), v = b.velocity; // (centre 5 cm above the floor at rest, 7 after a swept bounce)
        if (g !== null && cur.y - 0.05 <= g + 0.03) { // (a swept bounce leaves it 7 cm up: within 3 cm of the radius counts as touching)
          if (cur.y - 0.05 < g) { b.position.y = g + 0.05; cur.y = b.position.y; }
          if (v.y < 0) v.y = v.y < -1.5 ? -v.y * 0.3 : 0;
          const k = Math.max(0, 1 - 3 * h); v.x *= k; v.z *= k; b.angularVelocity.scale(k, b.angularVelocity);
          const ny = tri.nrm[tri.lastTri * 3 + 1] || 1; // (static friction: slow on a gentle floor → stop; a steep one still rolls it down)
          if (ny > 0.9 && v.x * v.x + v.y * v.y + v.z * v.z < 0.6) { v.set(0, 0, 0); b.angularVelocity.set(0, 0, 0); }
        }
      }
      n.prev.copy(cur);
      if (n.remote ? n.t > 12 : n.t >= n.def.fuse) { this.grenades.splice(i, 1); this.physics.remove(n.dyn); if (!n.remote) this.detonate(n); }
    }
  }

  detonate(n) {
    const pos = new THREE.Vector3(n.body.position.x, n.body.position.y, n.body.position.z), def = n.def, p = this.player, cam = this.camera.position;
    const probe = pos.clone(); probe.y += 0.25;
    if (this.net && this.net.role === 'host') this.net.onBoom(n, pos); // v30: friends see it go off right there
    if (def.gtype === 'he') {
      this.effects.explosion(pos); this.audio.explosion('he', pos); this.physics.blast(pos, def.radius + 1, 8);
      for (const c of this.combatants) {
        if (!c.alive) continue;
        if (c !== n.owner && c.team === n.owner.team) continue;
        const chest = c.chestPos(new THREE.Vector3()), d = chest.distanceTo(pos);
        if (d > def.radius) continue;
        if (!this.collision.segmentClear(probe, chest, true) && !this.collision.segmentClear(probe, c.eyePos(new THREE.Vector3()), true)) continue;
        // bigger blast with distance falloff: lethal core, then a smooth curve out to the edge
        const k = d <= def.lethal ? 1 : Math.pow(1 - (d - def.lethal) / (def.radius - def.lethal), 1.6), dmg = def.damage * k;
        if (dmg < 1) continue;
        this.applyDamage(c, dmg, 'chest', n.owner, def, chest.clone().sub(pos).normalize(), chest, { blast: true });
      }
      const dp = cam.distanceTo(pos);
      // v68l SF2's M67 PlayWorldCameraShake: full within 4 m, (1 − (d − 4) / 3)² out to 7 m, nothing beyond (was 26 m, random jitter)
      if (dp < 7 && p.addShake) p.addShake(dp <= 4 ? 1 : Math.pow(1 - (dp - 4) / 3, 2));
      if (dp < 8) this.audio.deafen(0.6 * (1 - dp / 8), 2.5);
      this.emitNoise(pos, 70, null, 'blast');
    } else if (def.gtype === 'flash') {
      this.effects.flashbang(pos); this.audio.explosion('flash', pos);
      for (const c of this.combatants) {
        if (!c.alive) continue;
        const eye = c.eyePos(new THREE.Vector3()), d = eye.distanceTo(pos);
        if (d > def.radius || !this.collision.segmentClear(probe, eye)) continue;
        const toF = pos.clone().sub(eye).normalize(), view = c.isPlayer ? this.camera.getWorldDirection(new THREE.Vector3()) : c.lookDir(new THREE.Vector3());
        const facing = 0.2 + 0.8 * clamp((view.dot(toF) + 0.25) / 1.25, 0, 1), s = clamp((1 - d / def.radius) * facing * 1.25, 0, 1);
        if (c.isPlayer) { if (!this.isClient) { this.app.post.flash(s, 0.6 + 4.2 * s); this.audio.deafen(s * 0.9, 1 + 3 * s); } } // a client is blinded by the host's 'flash' message
        else if (c.ai) c.ai.blind(0.4 + 4.2 * s);
        else if (c.isNet && this.net && this.net.role === 'host') this.net.onFlash(c, s);
      }
    } else {
      this.effects.spawnSmoke(pos, def.duration); this.audio.smokeHiss(pos);
    }
  }

  /* ------------------------------ frame ------------------------------ */
  // v63g one fixed step of the match phase (host / solo): the freeze count, the clock, the pause between rounds; true once over
  _phaseStep(h) {
    const hud = this.app.hud, rb = this.rules.roundBased;
    if (this.phase === 'freeze') {
      this.freezeT -= h;
      if (this.freezeT <= 0) { this.phase = 'live'; hud.freeze(false); hud.announce('FIGHT!', rb ? `ROUND ${this.round} · ${RULES[this.rule].name}` : `${RULES[this.rule].name} · ${MODES[this.mode].name}`); }
    } else if (this.phase === 'live') {
      this.timeLeft -= h; if (this.timeLeft <= 0) { this.timeLeft = 0; this.onTimeUp(); }
    } else if (this.phase === 'roundEnd') {
      this.roundEndT -= h;
      if (this.roundEndT <= 0) {
        if (this.roundWins.alpha >= this.target || this.roundWins.bravo >= this.target) { this.phase = 'live'; this.endMatch(this.roundWins.alpha >= this.target ? 'alpha' : 'bravo'); return true; }
        this.startRound();
      }
    }
    return this.phase === 'over';
  }
  // v63g triangle maps (Apex): a body that got under the floor (user 10-28, the firing range) is put back where it last stood
  // safely. Under the floor = an up-facing floor face straight above the head with nothing between, AND no baked nav node
  // within 2 m at this height (a one-sided upper storey over a real room has nav nodes below it). Each body is checked
  // every 0.25 s; its safe spot is kept while it stands on the ground and passes the check.
  _underFloor(h, client) {
    this._ufT = (this._ufT || 0) - h; if (this._ufT > 0) return; this._ufT = 0.25;
    const tris = this.collision.tris, nav = this.nav, o = TMP_V1, up = TMP_V2.set(0, 1, 0);
    for (const c of this.combatants) {
      if (!c.alive || !c.motor || (client && c !== this.player)) continue;
      const m = c.motor, p = m.pos;
      o.set(p.x, p.y + m.height - 0.05, p.z); const hit = tris.raycast(o, up, 6);
      let under = !!(hit && hit.n[1] > 0.7 && hit.t < (m.grounded ? 1 : 2.5)) && !(this.def.underFloorAirOnly && m.grounded); // (v65y the floor a body went through is close over its head — pressed to it on its feet, within 2.5 m half a second into the fall: Skull Town's hut roofs face up 5.6 m overhead, and a doorway's sill lifts the player off the ground for a few frames, so the huts' doorways bounced the player back — user 10-30) // (v65v SF2 maps: single-sided upper floors face up from below — standing on a floor is never 'under' it; only a body falling in the void)
      if (under && nav) { let near = false; nav.near(p, 2, (n) => { if (!near && n.ok && Math.abs(n.p.y - p.y) < 0.8 && Math.hypot(n.p.x - p.x, n.p.z - p.z) < 2) near = true; }); under = !near; }
      if (!under) { if (m.grounded && !m.climbing) (c._safe || (c._safe = new THREE.Vector3())).copy(p); c._underN = 0; continue; }
      if (++c._underN >= 2 && c._safe) { // (two checks in a row: half a second under the floor)
        console.warn('under the floor', c.name, p.x.toFixed(2), p.y.toFixed(2), p.z.toFixed(2), '→ back to', c._safe.x.toFixed(2), c._safe.y.toFixed(2), c._safe.z.toFixed(2));
        (this._ufLog || (this._ufLog = [])).push({ who: c.name, at: [p.x, p.y, p.z].map((v) => +v.toFixed(2)), to: [c._safe.x, c._safe.y, c._safe.z].map((v) => +v.toFixed(2)) });
        m.teleport(c._safe); c._underN = 0;
      }
    }
  }

  // v63g one fixed step of everyone's life: AI, spawn protection, respawn countdowns, the mode's rules
  _lifeStep(h, client) {
    const p = this.player, respawns = this.rules.respawns, live = respawns && this.phase === 'live';
    for (const b of this.bots) {
      b.simUpdate(h);
      if (!b.alive && live) { b.respawnT -= h; if (b.respawnT <= 0) { const sp = this.pickSpawn(b.team, [], true, b); b.respawn(sp, sp.spawnYaw ?? this.spawns[b.team].yaw); } }
    }
    for (const np of this.humans) {
      np.simUpdate(h);
      if (!np.alive && live) { np.respawnT -= h; if (np.respawnT <= 0) { const sp = this.pickSpawn(np.team, [], true, np); np.respawn(sp, sp.spawnYaw ?? this.spawns[np.team].yaw); } }
    }
    if (p.alive) { if (p.spawnProtect > 0) p.spawnProtect = Math.max(0, p.spawnProtect - h); }
    else if (respawns) {
      p.respawnT -= h;
      if (!client && p.respawnT <= 0 && this.phase === 'live') { const sp = this.pickSpawn(p.team, [], true, p); p.respawn(sp, sp.spawnYaw ?? this.spawns[p.team].yaw); this.app.hud.showDeath(false); }
    }
    if (!client) this.rules.tick(h);
  }

  // v63g ALL of the simulation on one fixed clock, CFG.fixedStep (60 Hz, was 120 Hz for movement / weapons / physics only):
  // the match clock, phase and round timers, scheduled events, the player's / bots' / friends' movement and weapons, the
  // bots' AI, spawn protection, respawns, the mode's rules, falling out of the map. A drawn frame runs as many steps as the
  // time asks for (at most 8 — a stall does not fast-forward) and only draws: soldiers, camera and props interpolated by
  // alpha, effects, HUD. Mouse look and the view's recoil stay per frame (they are the camera, sent with every command).
  tick(dt, mouse) {
    const p = this.player, h = CFG.fixedStep, hud = this.app.hud, input = this.app.input, rb = this.rules.roundBased, PR = this.prof || (this.prof = new FrameProfiler()), t0 = performance.now();
    const client = this.isClient;
    if (this.phase === 'over') return;
    p.look(mouse.x, mouse.y);
    if (input.wheel && p.alive) this.app.cmds.switchTo(this.weapons.wheelTarget(input.wheel));
    this.acc += dt; let steps = 0;
    while (this.acc >= h && steps < 8) {
      this.time += h;
      if (!client && this._phaseStep(h)) return; // the match ended
      this.runTimers();
      // v25: one UserCmd per fixed step drives the local player's movement AND weapons (the host steps remote humans the same way)
      const cmd = this.app.cmds.build(p, this.weapons, !this.app.chatOpen); // v31: typing a chat line → the soldier stands still
      const q0 = performance.now(); // (v68g the sim's parts, for tools/_combat.mjs: player + gun / bots / physics)
      p.fixedUpdate(h, cmd);
      this.weapons.tick(h, cmd);
      if ((cmd.btn & BTN.INTERACT) && p.alive && this.canMove()) this.onInteract();
      if (this.net) { if (client) this.net.afterLocalStep(cmd); else this.net.step(h); }
      const q1 = performance.now(); for (const b of this.bots) b.fixedUpdate(h);
      const q2 = performance.now(), ms = []; for (const c of this.combatants) if (c.alive) ms.push(c.motor);
      for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) CharacterMotor.separate(ms[i], ms[j]);
      for (const mc of this.builder.mechs) mc.tick(h); // v46 trams / drawbridge carry whoever stands on them
      const q3 = performance.now(); this.physics.fixedStep(h); this.stepGrenades(h); // v62r debris, bodies and grenades on the same clock
      const q4 = performance.now(); PR.add('s.me', q1 - q0); PR.add('s.bots', q2 - q1); PR.add('s.phys', q4 - q3);
      if (!client && this.apex) this._regen(h);
      if (!client && this.def.killY !== undefined) for (const c of this.combatants) {
        const p=c.motor.pos,B=this.def.bounds,outside=this.def.killOutside&&(p.x<B.minX-2||p.x>B.maxX+2||p.z<B.minZ-2||p.z>B.maxZ+2);
        if (c.alive && (p.y < this.def.killY || outside)) { c.spawnProtect = 0; this.applyDamage(c, 999, 'legs', c, WEAPON_DEFS.fall, null, null, { fall: true }); }
      }
      if (this.collision.tris) this._underFloor(h, client);
      this._lifeStep(h, client);
      this.acc -= h; steps++;
    }
    if (steps >= 8) this.acc = 0;
    PR.add('steps', steps);
    if (client) { if (this.phase === 'freeze') hud.freeze(true, Math.max(1, Math.ceil(this.freezeT)), '準備開戰', input.locked); } // phase, clock and score come from the host
    else if (this.phase === 'freeze') hud.freeze(true, Math.ceil(this.freezeT), rb ? `ROUND ${this.round}` : '準備開戰', input.locked);
    const t1 = performance.now();
    const alpha = this.acc / h;
    p.update(dt);
    for (const b of this.bots) if (b.alive) b.update(dt, alpha);
    for (const np of this.humans) if (np.alive) np.update(dt, alpha); // v25 host: friends' soldiers
    if (client && this.rules.netTick) this.rules.netTick(dt); // v29: a client only animates the mode; its state comes from the host
    if (this.net) this.net.frame(dt);
    if (this._gunQ && this._gunQ.length) this._gunQueue();
    // v68k the icons of the guns the queue loaded, at a calm moment too (a pass is a WebGL context + an edge filter: ~80 ms)
    if (this._iconsDue && (this.phase !== 'live' || !this.player.alive)) { this._iconsDue = false; try { this.app.makeIcons(); } catch (e) { console.warn('weapon icons', e); } }
    const t2 = performance.now(), respawns = this.rules.respawns;
    if (!p.alive) {
      if (respawns) {
        hud.setDeathTimer(`RESPAWN IN ${Math.max(0, p.respawnT).toFixed(1)}s${this.nextSpawnLoadoutIndex !== null ? `  ·  下次配裝 ${LOADOUT_KEYS[this.nextSpawnLoadoutIndex]}` : ''}`);
      } else {
        if (!p.spectating || !p.spectating.alive) this.nextSpectate(); // (v74a or nobody yet: he came back into a round he is out of)
        if (p.deathT > 1.6) { hud.showDeath(false); hud.spectate(p.spectating ? `觀戰中：${p.spectating.name} · 左鍵切換隊友 · 等待下一回合` : '全隊陣亡 · 等待下一回合'); }
        else hud.setDeathTimer('等待下一回合…');
      }
    } else hud.spectate(null);
    p.updateCamera(alpha);
    if (this.kc) { if (this.kc.t !== null && input.down('Space')) this._endKillcam(true); else this._killcam(dt); }
    else if (this.phase === 'live') this._record();
    this.followShadow();
    this.shadowProxy.visible = p.alive; this.shadowProxy.position.set(p.renderPos.x, p.renderPos.y + (p.motor.crouching ? 0.55 : 0.75), p.renderPos.z);
    this.weapons.update(dt, input, mouse);
    this.physics.sync(dt, alpha);
    this.effects.update(dt);
    const rt = this.time + this.acc; // (the drawn moment between two steps)
    for (const fn of this.builder.animated) fn(dt, rt);
    for (const mc of this.builder.mechs) mc.render(dt, alpha);
    for (const m of this.builder.shafts) m.uniforms.uTime.value = rt;
    this.spotT -= dt; if (this.spotT <= 0) { this.spotT = 0.15; this.updateSpotting(); }
    this.soldierLOD();
    this.audio.setListener(this.camera.position, this.camera.getWorldDirection(TMP_V1));
    const t3 = performance.now();

    const w = this.weapons.current;
    hud.setHealth(p.hp, p); hud.setWeapon(this.weapons); hud.setScore(this);
    hud.protect(p.alive && this.phase === 'live' ? p.spawnProtect : 0);
    let hint = '';
    if (p.alive && w.mag && !w.reloading) {
      if (w.ammo === 0 && w.reserveAmmo === 0) hint = '沒子彈了 · 按數字鍵切換武器';
      else if (w.ammo <= Math.ceil(w.mag * 0.2) && w.reserveAmmo > 0) hint = '按 R 換彈 · RELOAD';
    }
    if (p.alive && p.motor.climbing) hint = '梯子：W 上 · S 下 · SPACE 跳離';
    hud.hint(hint);
    const warns = [];
    if (p.alive) for (const n of this.grenades) {
      if (n.def.gtype !== 'he') continue;
      const dx = n.body.position.x - p.motor.pos.x, dz = n.body.position.z - p.motor.pos.z;
      if (dx * dx + dz * dz > n.def.radius * n.def.radius) continue;
      const s = Math.sin(p.yaw), c = Math.cos(p.yaw);
      warns.push({ angle: Math.atan2(dx * c + dz * -s, dx * -s + dz * -c) });
    }
    hud.nadeWarnings(warns);
    const pickPrompt = this.updateDrops(dt), ost = this.rules.hudState();
    hud.objective(ost, this);
    if (pickPrompt && !(ost && ost.prompt && (ost.kind === 'relic' || ost.kind === 'tower'))) hud.interact(pickPrompt);
    if (p.alive) for (const mc of this.builder.mechs) { const mp = mc.prompt(p); if (mp) hud.interact(mp); }
    hud.markers(this.rules.markers([]), this.camera);
    hud.scoreboard(input.down('Tab') ? this : null);
    hud.update(dt, this);
    if (this.aiDebug) this.aiDebug.update(dt, this, this.camera); // v63a F4
    const t4 = performance.now(); PR.add('sim', t1 - t0); PR.add('ai', t2 - t1); PR.add('fx', t3 - t2); PR.add('hud', t4 - t3);
  }

  // v24: soldiers beyond ~15 m draw the ~8× lighter body (24 full bodies were ~0.5 M triangles a frame with shadows — the
  // main cost on integrated GPUs). Distance is scaled by the scope zoom so an enemy seen through a scope keeps full detail.
  soldierLOD() {
    const cam = this.camera, ws = this.weapons, zoom = Math.tan(cam.fov * 0.00872665) / Math.tan((ws.baseFov || cam.fov) * 0.00872665);
    for (const b of this.combatants) { // (v73a friends too: online, a guest's match has no bots, and he drew everybody in full at any distance)
      if (!b.model) continue;
      const s = b.model, far = s.body.geometry === s.lod[1], d = s.root.position.distanceTo(cam.position) * zoom;
      if (far ? d < 13 : d > 16) s.body.geometry = s.lod[far ? 0 : 1];
    }
  }

  updateSpotting() {
    const cam = this.camera, f = cam.getWorldDirection(new THREE.Vector3());
    for (const b of this.combatants) {
      if (!b.model || !b.alive || b.team === this.player.team) continue;
      const tgt = b.chestPos(new THREE.Vector3()), to = tgt.clone().sub(cam.position), d = to.length();
      if (d > 80 || f.dot(to) / d < 0.55 || this.effects.smokeBlocks(cam.position, tgt)) continue;
      if (this.collision.segmentClear(cam.position, tgt)) b.spottedT = this.time;
    }
  }

  dispose() {
    if (this.aiDebug) this.aiDebug.dispose();
    this.running = false;
    this.rules.dispose();
    for (const b of this.bots) if (b.tag) b.tag.material.map.dispose();
    const texs = new Set();
    this.scene.traverse((o) => {
      if (o.isBatchedMesh) o.dispose(); // (v68o the Apex atlas: its matrix / colour / draw-list textures too)
      if (o.geometry && !o.userData.keepGeo) o.geometry.dispose();
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of mats) { for (const k of ['map', 'normalMap', 'roughnessMap', 'alphaMap', 'emissiveMap']) if (m[k]) texs.add(m[k]); if (!m.userData.keep) m.dispose(); }
    });
    for (const t of texs) t.dispose(); // frees GPU memory; cached canvases re-upload on next use
    for (const vm of this.weapons.vmPool.values()) vm.group.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    if (this.envRT) this.envRT.dispose();
    this.app.post.dispose(); CAO.uCAOOn.value = 0;
  }
}

export { Match };
