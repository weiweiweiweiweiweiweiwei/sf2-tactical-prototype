import { activeLoadouts, APEX_STEP, CFG, clamp, damp, lerp, LOADOUT_KEYS, loadoutDefs, rand, Settings, sf2Load, sf2Speed, THREE, TMP_V1, WEAPON_DEFS, wrapAngle } from './01_core.js';
import { CharacterMotor } from './04_collision.js';
import { BTN } from './12b_cmd.js';
// v66u SF2's fall damage (user 11-05 A; SFPawn.TakeFallingDamage, docs/research/sf2/fall-damage.md): damage = 100 × (V − MaxFallSpeed) / MaxFallSpeed
// on SF2's landing speed V — MaxFallSpeed 1250 UU/s, SF2's gravity 970 UU/s² — so from an 8.05 m drop, 100 (death) at 32.2 m. Our gravity
// differs (20), so the drop's height is carried over: V = √(2 × 9.7 × h). Landing on someone (SFPawn.Landed): no damage to you, theirs × 5.
const RELOAD_MOVE = 0.8, FALL_V0 = 12.5, SF2_G = 9.7, FALL_SAFE = FALL_V0 * FALL_V0 / (2 * SF2_G), STOMP_PCT = 5;
// v68l SF2 M67 CameraShake (SFGameContent: RotOscillation pitch 300 / yaw 100 / roll 200 rotator units at 90 / 40 / 75 rad/s, 1 s; flashbang none)
const SHAKE = { p: 300 / 65536 * Math.PI * 2, pf: 90, y: 100 / 65536 * Math.PI * 2, yf: 40, r: 200 / 65536 * Math.PI * 2, rf: 75 };

/* =====================================================================
   COMBATANT — shared by the player and every bot: motor, 6-zone
   hitboxes (head / chest / stomach / thigh / shin / foot), stats,
   damage log for assists, spawn protection.
   ===================================================================== */
class Combatant {
  // v66u SF2 fall damage (FALL_* above), on landing; v66v also the bots (user 11-05 B)
  landDamage() {
    const g = this.game, m = this.motor;
    if (m.landSpeed > Math.sqrt(-2 * m.gravity * FALL_SAFE) && this.alive && !g.apex) { const hgt = m.landSpeed * m.landSpeed / (-2 * m.gravity), dmg = Math.floor(100 * (Math.sqrt(2 * SF2_G * hgt) - FALL_V0) / FALL_V0); // (v66u SF2's, FloatToInt)
      if (dmg > 0) {
        // v66u landed on someone (bodies only push apart sideways here, so: a living soldier the feet came down onto, within the two radii)
        let under = null; for (const c of g.combatants) { if (c === this || !c.alive) continue; const o = c.motor, dx = o.pos.x - m.pos.x, dz = o.pos.z - m.pos.z, rr = o.radius + m.radius;
          if (dx * dx + dz * dz < rr * rr && m.pos.y >= o.pos.y - 0.2 && m.pos.y <= o.pos.y + o.height + 0.3) { under = c; break; } }
        if (under) g.applyDamage(under, dmg * STOMP_PCT, 'chest', this, WEAPON_DEFS.fall, null, null, { fall: true }); // (SFDmgType_CrashStep; friendly only with friendly fire — applyDamage)
        else g.applyDamage(this, dmg, 'legs', this, WEAPON_DEFS.fall, null, null, { fall: true });
        if (this.isPlayer) g.audio.land(null, m.surface, 1.4);
      } }
  }

  constructor(game, team, name, isPlayer) {
    this.game = game; this.team = team; this.name = name; this.isPlayer = isPlayer;
    // v24: bots accelerate / brake at ~60 % of the player's rate — with the player's instant stops their A-D strafes and dodges looked like teleports
    const L = game.def.traversal ? CFG.player.legacy : null; this.pace = L; // (v66j SF2's pawn; the Apex traversal maps the old one)
    this.motor = new CharacterMotor(game.collision, { radius: game.def.bodyRadius ?? CFG.player.radius, // (v65v def.bodyRadius: SF2's maps are built round its 0.25 m pawn — CollisionRadiusForPawn 25)
       height: L ? L.height : CFG.player.height, crouchHeight: L ? L.crouchHeight : CFG.player.crouchHeight, accelK: isPlayer ? 1 : 0.6, frictionK: isPlayer ? 1 : 0.6,
      stepHeight: game.def.traversal ? APEX_STEP : undefined, gravity: L ? L.gravity : undefined, jumpVel: L ? L.jumpVel : undefined, climbSpeed: L ? L.climbSpeed : undefined });
    this.alive = true; this.hp = 100; this.spawnProtect = 0; this.respawnT = 0; this.yaw = 0;
    this.helmet = true; this.shield = 0; this.maxShield = 0; this.evo = 0; this.hurtT = -99; // v58 damage models (Match.refit)
    this.spottedT = -10; // (v74a only bots had one: online the radar showed every enemy nobody had seen yet, through walls — and again whenever somebody came in)
    this.kills = 0; this.deaths = 0; this.assists = 0; this.score = 0; this.headshots = 0;
    this.damageLog = new Map(); this.lastPart = 'chest'; this.holdE = false; this.carrying = false;
    this.hitboxes = ['head', 'chest', 'stomach', 'thigh', 'shin', 'foot'].map((part) => ({ part, min: new THREE.Vector3(), max: new THREE.Vector3() }));
  }
  get enemyTeam() { return this.team === 'alpha' ? 'bravo' : 'alpha'; }
  forward(out) { return out.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)); }
  eyeHeight() { const P = this.pace || CFG.player; return this.motor.crouching ? P.crouchEye : P.eye; }
  modelEye() { const k = this.pace ? 1 : CFG.player.bodyScale; return (this.motor.crouching ? 1.06 : 1.64) * k; } // v66j the soldier model's own eyes (the hitboxes; SF2's camera sits lower, at 1.23)
  eyePos(out) { return out.set(this.motor.pos.x, this.motor.pos.y + this.eyeHeight(), this.motor.pos.z); }
  chestPos(out) { const k = this.pace ? 1 : CFG.player.bodyScale; return out.set(this.motor.pos.x, this.motor.pos.y + (this.motor.crouching ? 0.8 : 1.25) * k, this.motor.pos.z); }
  onAttack() { this.spawnProtect = 0; this.lastAttackT = this.game.time; }
  resetStats() { this.kills = 0; this.deaths = 0; this.assists = 0; this.score = 0; this.headshots = 0; this.damageLog.clear(); }

  updateHitboxes() {
    // v66j on the soldier model (bodyScale: SF2's 1.56 m soldier), not the camera's eye
    const k = this.pace ? 1 : CFG.player.bodyScale, p = this.motor.pos, H = (this.motor.crouching ? 1.2 / 1.8 : 1) * k, eye = this.modelEye();
    const set = (hb, r, y0, y1, fwd = 0) => {
      const fx = -Math.sin(this.yaw) * fwd, fz = -Math.cos(this.yaw) * fwd;
      hb.min.set(p.x - r + Math.min(0, fx), p.y + y0, p.z - r + Math.min(0, fz)); hb.max.set(p.x + r + Math.max(0, fx), p.y + y1, p.z + r + Math.max(0, fz));
    };
    const [hd, ch, st, th, sh, ft] = this.hitboxes;
    set(hd, 0.14 * k, eye - 0.13 * k, eye + 0.16 * k);
    set(ch, 0.26 * k, 1.12 * H, eye - 0.13 * k);
    set(st, 0.24 * k, 0.86 * H, 1.12 * H);
    set(th, 0.21 * k, 0.47 * H, 0.86 * H);
    set(sh, 0.18 * k, 0.11 * H, 0.47 * H);
    set(ft, 0.17 * k, 0, 0.11 * H, 0.1 * k);
  }
}

/* =====================================================================
   v25 HUMAN — a soldier steered by UserCmds: sprint, crouch (v59: holding it guards ledges), mantle, ladders, footsteps.
   The local Player and a remote NetPlayer (simulated on the host) both run this exact code.
   ===================================================================== */
class Human extends Combatant {
  constructor(game, team, name, isPlayer) {
    super(game, team, name, isPlayer);
    this.pitch = 0;
    this.slideT = 0; this.slideCd = 0; this.slideK = 0; this.slideV0 = 0; this.slideDir = new THREE.Vector3(); this.crouchHeld = false; // v14 tactical slide
    this.mantleT = 0; this.mantleK = 0; this.mFrom = new THREE.Vector3(); this.mTo = new THREE.Vector3(); // v15 mantle
    this.punch = 0; this.punchV = 0; this.fovPunch = 0;
    this.stepDist = 0; this.sprinting = false; this.sprintBlock = 0;
    this.eyeH = this.eyeHeight(); // the eyes over the feet, where his shots start
  }
  // v74a the height his shots start at (Weapon.aimRay) follows a crouch in about 0.15 s — on the fixed clock, so the host has a friend's at every command
  // exactly where his own game has it. (The local player's shots started at his camera, always the SF2 soldier's 1.42 m; the host took eyeHeight() as it
  // is: a friend's bullets left up to 26 cm off for a moment after a crouch, and 22 cm too high on the Apex maps, whose soldiers are 1.8 m tall. The
  // camera stands at their eyes there now, 1.64 m, as v67n did for the SF2 soldiers.)
  fixedUpdate(h, cmd) { this._move(h, cmd); this.eyeH = damp(this.eyeH, this.eyeHeight(), 16, h); }
  gear() { return this.game.weapons; } // the arsenal whose current weapon sets the move speed (NetPlayer: its own)
  _sfx(kind, surface, loud, dash = false) { const a = this.game.audio; if (kind === 'step') a.footstep(null, surface, loud, { dash }); else a.land(null, surface, loud); }

  // v15 MANTLE: is there a ledge right in front whose top is `lo..hi` above the feet, with room to stand on it?
  _ledge(lo, hi) {
    const m = this.motor, w = this.game.collision, fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw), r = m.radius;
    if (w.fits(m.pos.x + fx * 0.45, m.pos.y + lo * 0.6, m.pos.z + fz * 0.45, r * 0.8, 0.3)) return null; // nothing in front at knee/hip height
    for (const d of [0.62, 0.85]) {
      const x = m.pos.x + fx * d, z = m.pos.z + fz * d, g = w.groundBelow(x, m.pos.y + hi + 0.05, z, r * 0.7, hi - lo + 0.1, 0.02);
      if (!g || g.steep) continue;
      const rise = g.y - m.pos.y;
      if (rise < lo || rise > hi) continue;
      if (!w.fits(x, g.y + 0.03, z, r, m.standHeight) || !w.fits(m.pos.x, g.y + 0.03, m.pos.z, r * 0.9, 0.9)) continue; // stand on top + head room over the lip
      let clear = true;
      for (let i=1;i<=8;i++) {
        const t=i/8;
        if (!w.fits(m.pos.x, lerp(m.pos.y+.03,g.y+.03,t), m.pos.z,r,m.standHeight) ||
            !w.fits(lerp(m.pos.x,x,t),g.y+.03,lerp(m.pos.z,z,t),r,m.standHeight)) { clear=false;break; }
      }
      if (!clear) continue;
      return new THREE.Vector3(x, g.y + 0.02, z);
    }
    return null;
  }
  _startMantle(to) {
    this.mantleT = 0.32; this.mFrom.copy(this.motor.pos); this.mTo.copy(to); this.sprinting = false; this.slideT = 0;
    this.motor.vel.set(0, 0, 0); this.motor.jumpBufferT = 0; this.punchV -= 0.35;
    this._sfx('land', 'concrete', 0.45); this.game.emitNoise(this.motor.pos, 10, this.team);
  }

  _move(h, cmd) {
    const m = this.motor, P = CFG.player, g = this.game;
    if (!this.alive) { m.step(h, 0, 0, 0); this.holdE = false; return; }
    const frozen = !g.canMove(), btn = frozen ? 0 : cmd.btn;
    this.holdE = g.canAct() && !!(btn & BTN.USE);
    const traversal = !!g.def.traversal;
    if (m.grounded || m.climbing) this.airJumpUsed = false;
    if (btn & BTN.JUMP) {
      if (g.apex && !m.grounded && !m.climbing && !this.airJumpUsed && this.mantleT <= 0) { // (v65y the double jump comes with the Apex damage mode, on any map — not with the Apex maps: user 10-30)
        m.vel.y = m.jumpVel; m.jumpBufferT = 0; this.airJumpUsed = true;
        this.slideT = 0;
      } else m.requestJump();
    }
    if (this.mantleT > 0) { // up first, then over the lip
      m.prevPos.copy(m.pos); this.mantleT -= h;
      const k = 1 - Math.max(0, this.mantleT) / 0.32, ky = 1 - Math.pow(1 - Math.min(1, k * 1.7), 2), kx = Math.max(0, (k - 0.3) / 0.7);
      m.pos.set(lerp(this.mFrom.x, this.mTo.x, kx * kx * (3 - 2 * kx)), lerp(this.mFrom.y, this.mTo.y + 0.04, ky), lerp(this.mFrom.z, this.mTo.z, kx * kx * (3 - 2 * kx)));
      m.grounded = false; m.vel.set(0, 0, 0);
      if (this.mantleT <= 0) { m.pos.copy(this.mTo); m.grounded = true; m.vel.set(-Math.sin(this.yaw) * 1.6, 0, -Math.cos(this.yaw) * 1.6); }
      return;
    }
    const fwdHeld = !frozen && cmd.f > 0;
    if (!frozen && fwdHeld && !m.climbing && !m.crouching) {
      if (m.grounded && m.jumpBufferT > 0) { const t = this._ledge(0.5, traversal ? 2.3 : 1.45); if (t) { this._startMantle(t); return; } }
      else if (!m.grounded && m.vel.y < 3.5) { const t = this._ledge(0.25, traversal ? 1.8 : 1.15); if (t) { this._startMantle(t); return; } }
    }
    const f = frozen ? 0 : cmd.f, r = frozen ? 0 : cmd.r;
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    let wx = -s * f + c * r, wz = -c * f - s * r; const len = Math.hypot(wx, wz);
    if (len > 0) { wx /= len; wz /= len; }
    // ladders: W/S drive the vertical axis (facing away from the ladder inverts W, so walking off the top climbs down)
    const lad = g.collision.ladders.length ? g.collision.ladderAt(m.pos.x, m.pos.y, m.pos.z, m.radius) : null;
    if (lad) { const facing = -s * -lad.nx + -c * -lad.nz; m.climbInput = f * (facing < -0.3 ? -1 : 1); } else m.climbInput = 0;
    const crouchKey = !!(btn & BTN.CROUCH);
    // v59: no slide (user: SF2 has none) — crouch is crouch, also while sprinting
    m.setCrouch(crouchKey);
    const shift = !!(btn & BTN.SPRINT);
    const ws = this.gear(), w = ws.current;
    if (this.sprintBlock > 0) this.sprintBlock -= h;
    const intent = shift && f > 0; if (!intent) this.adsSprintLock = false;
    const canSprint = intent && !this.adsSprintLock && !m.crouching && !w.reloading && this.sprintBlock <= 0 && !(w.kind === 'grenade' && w.state !== 'idle'); // v45: W+Shift while aimed drops the sight and sprints (any gun)
    // v63f SF2: SFPawn.IsSprintPossible needs Physics == PHYS_Walking — a jump (PHYS_Falling) ends the sprint, the weapon leaves its
    // run pose (SetWeaponSprinting false) and the air spread is the jump's; landing with W+Shift held sprints again. The run's pace
    // is kept through the air (sprintAir: sprinting at take-off), so the jump carries as far as before
    if (m.grounded) this.sprintAir = canSprint;
    this.sprinting = canSprint && m.grounded;
    m.edgeGuard = crouchKey && m.grounded; // v59 SF2: holding crouch (Ctrl / C) at a ledge keeps you on it; Shift only sprints
    const load = sf2Load(w, ws.weapons); // v64r SF2: the load in hand (and the other slot put away) sets the pace
    const Q = this.pace; // (v66j the Apex traversal maps: the old pace)
    let speed = (load != null ? sf2Speed(load) : w.moveSpeed) * (this.carrying ? 0.88 : 1) * (Q ? Q.speedK : 1);
    if (m.crouching) speed *= Q ? Q.crouchMult : P.crouchMult; else if (this.sprinting || (canSprint && this.sprintAir)) speed *= Q ? Q.sprintMult : P.sprintMult;
    if (!Q && (f || r)) speed *= f > 0 ? 1 : f < 0 ? (r ? P.dirPct[3] : P.dirPct[1]) : P.dirPct[2]; // v66j SF2's SpeedDirPct: back 0.6, sideways 0.8, back-diagonal 0.7
    if (ws.ads) speed *= w.adsMove ?? (this.pace ? 1 : 0.5); // v66j SF2 (user 11-01 3A): aimed is walking — SFPlayerController.HandleWalking sets it while bZoomWalking, at Pawn.WalkingPct 0.5 (the knife's adsMove 1 keeps its stab pace)
    if (w.reloading) speed *= RELOAD_MOVE; // v34: reloading = slower walk, no sprint
    m.step(h, wx, wz, len > 0 ? speed : 0);
    if (m.climbing) { if (m.climbDist > 0.45) { // (v65y SF2: two metal footsteps a climb cycle)
      m.climbDist = 0; this._sfx('step', 'ladder', 0.6); g.emitNoise(m.pos, 9, this.team); } return; }
    const hs = m.horizontalSpeed();
    this.sprintTime = this.sprinting ? (this.sprintTime || 0) + h : 0; // (v66o SF2's SprintingTime, for the breathing)
    if (m.grounded && hs > 3.0 && !m.crouching) {
      this.stepDist += hs * h;
      // v66o SF2's slower pace (v66j): the stride shortened with it (2.1 / 2.5 m at 6.4 m/s → × 3.9 / 6.43), the cadence as before
      const sk = 1; // (v66q the old pace: the old stride)
      if (this.stepDist > (this.sprinting ? 2.5 : 2.1) * sk) { this.stepDist = 0; this._sfx('step', m.surface, this.sprinting ? 0.7 : 0.55, this.sprinting);
        // v66o SF2's breathing (SFPawnFX.PlayFootStepSound): from 3 s of sprint, volume (t − 3) / 5 × speed / 2 m/s, the local player only
        if (this.isPlayer && this.sprinting && this.sprintTime > 3) g.audio.breath(clamp((this.sprintTime - 3) / 5, 0, 1) * clamp(hs / 2, 0, 1)); g.emitNoise(m.pos, this.sprinting ? 17 : 11, this.team); }
    } else if (!m.grounded) this.stepDist = 1.4;
    if (m.landSpeed > 3.5) { this._sfx('land', m.surface, m.landSpeed / 9); this.punchV += Math.min(m.landSpeed, 14) * -0.012; g.emitNoise(m.pos, 14, this.team); }
    // v34 fall damage (Source / UE-style, fixed HP): drop height h = v² / 2g; safe up to FALL_SAFE m, lethal at FALL_LETHAL m — none in Apex mode (v60; falling out of the map still kills)
    this.landDamage(); // (v66u SF2 fall damage; v66v shared with the bots)
  }
}

/* =====================================================================
   PLAYER — the local human: mouse look, view punch & camera recoil, death camera, round-mode spectating.
   ===================================================================== */
class Player extends Human {
  constructor(game) {
    super(game, 'alpha', 'YOU', true);
    this.recoilPitch = 0; this.recoilYaw = 0; this.recoilHold = 0; this.recoilTP = 0; this.recoilTY = 0; this.recoilDecT = 0; this.shakes = [];
    this.camH = this.eyeH; // the camera's height over the feet: the same, but eased with every drawn frame
    this.streak = 0; this.multi = 0; this.lastKillT = -10; this.killer = null; this.spectating = null; this.deathT = 0;
    this.renderPos = new THREE.Vector3();
    this._euler = new THREE.Euler(0, 0, 0, 'YXZ');
  }

  look(dx, dy) {
    if (!this.alive) return;
    const ws = this.game.weapons, cam = this.game.camera;
    let k = Settings.data.sens * 0.022 * THREE.MathUtils.DEG2RAD;
    // v67q SF2 (PlayerInput.PlayerInput: FOVScale = FOV / FOVScalingBasis 90, linear in the HORIZONTAL fov; SFPlayerInput.AdjustMouseSensitivity
    // × MouseSensitivityinZoom when zoomed — our zoomSens): aimed / scoped turns at hip × zoom hfov / 90 (was a tan ratio against our vertical
    // 75°, ≈ 38–45 % slower than SF2 through a sniper scope — user 11-18 "scoped side to side feels off")
    // (snipers only for now: the rifles' aimed speed would rise ≈ 60 % too — the user's call, docs/TODO.md)
    if (ws.ads && ws.current.scoped) { const hf = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * cam.aspect); k *= Math.min(1, THREE.MathUtils.radToDeg(hf) / 90) * Settings.data.zoomSens; }
    else if (ws.ads) k *= Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) / Math.tan(THREE.MathUtils.degToRad(ws.baseFov / 2)) * Settings.data.zoomSens;
    // SPRAY CONTROL: pulling the mouse against the recoil first cancels the recoil offset (so the view does not
    // sink below your target when the recoil recovers after you let go); any extra movement aims normally.
    let dp = -dy * k, dyaw = -dx * k;
    if (dp < 0 && this.recoilTP > 0) { const use = Math.min(this.recoilTP, -dp); this.recoilTP -= use; this.recoilPitch -= use; dp += use; }
    if (this.recoilTY !== 0 && Math.sign(dyaw) === -Math.sign(this.recoilTY)) { const use = Math.min(Math.abs(this.recoilTY), Math.abs(dyaw)) * Math.sign(this.recoilTY); this.recoilTY -= use; this.recoilYaw -= use; dyaw += use; }
    this.yaw += dyaw; this.pitch = clamp(this.pitch + dp, -1.54, 1.54);
    if (this.yaw > Math.PI) this.yaw -= Math.PI * 2; else if (this.yaw < -Math.PI) this.yaw += Math.PI * 2;
  }

  applyView() {
    const cam = this.game.camera;
    let sp = 0, sy = 0, sr = 0; // v68l SF2's grenade CameraShake (SFProj_FragGrenade M67): sine oscillators, 1 s, 0.1 s blend in / out
    for (const s of this.shakes) { const b = s.k * Math.min(1, s.t / 0.1, (1 - s.t) / 0.1); sp += b * SHAKE.p * Math.sin(SHAKE.pf * s.t + s.ph[0]); sy += b * SHAKE.y * Math.sin(SHAKE.yf * s.t + s.ph[1]); sr += b * SHAKE.r * Math.sin(SHAKE.rf * s.t + s.ph[2]); }
    this._euler.set(this.pitch + this.recoilPitch + this.punch + sp, this.yaw + this.recoilYaw + sy, this.slideK * 0.075 + sr, 'YXZ');
    cam.quaternion.setFromEuler(this._euler); cam.updateMatrixWorld();
  }

  // v68l a grenade's camera shake at this scale (0–1, Match: SF2's 4 m inner / 7 m outer radius, falloff²); several add up like UE3's
  addShake(k) { if (!(k > 0)) return; if (this.shakes.length >= 4) this.shakes.shift(); this.shakes.push({ t: 0, k, ph: [rand(0, 6.283), rand(0, 6.283), rand(0, 6.283)] }); }

  // TRUE CAMERA RECOIL: every shot rotates the CAMERA (pitch/yaw offset) — the crosshair never leaves the screen
  // centre, the whole world kicks up. The camera snaps to the kick in ~25 ms; while the trigger is held nothing
  // recovers (you must pull down = spray control); after you stop, the un-compensated rest settles back smoothly.
  addRecoil(p, y) { this.recoilTP += p; this.recoilTY += y; this.recoilHold = 0.12; }
  resetRecoil() { this.recoilPitch = 0; this.recoilYaw = 0; this.recoilTP = 0; this.recoilTY = 0; this.recoilHold = 0; this.recoilDecT = 0; }

  update(dt) {
    const w = this.game.weapons.current, rec = (w && w.def.recoilRecovery) || 8, sf = w && w.def.sf2Recoil, D2R = THREE.MathUtils.DEG2RAD;
    const firing = this.recoilHold > 0 || (this.game.weapons.trigger && this.game.weapons.current.auto && this.game.weapons.current.ammo > 0);
    this.recoilHold = Math.max(0, this.recoilHold - dt);
    if (firing) this.recoilDecT = 0;
    else if (sf) { // v62e SF2 (Weapon.sf2Kick): back at vertDec °/s, speeding up by crossDecreasInc °/s²
      this.recoilDecT += dt; const l = Math.hypot(this.recoilTP, this.recoilTY);
      if (l > 0) { const k = Math.max(0, l - (sf.vertDec + sf.crossDecreasInc * this.recoilDecT) * D2R * dt) / l; this.recoilTP *= k; this.recoilTY *= k; }
    } else { const lam = rec * 0.8; this.recoilTP = damp(this.recoilTP, 0, lam, dt); this.recoilTY = damp(this.recoilTY, 0, lam, dt); }
    if (sf) { const st = sf.vertInc / 182.04 * D2R * dt; this.recoilPitch += clamp(this.recoilTP - this.recoilPitch, -st, st); this.recoilYaw += clamp(this.recoilTY - this.recoilYaw, -st, st); } // the view swings to the kick at vertInc (rotator units/s)
    else { this.recoilPitch = damp(this.recoilPitch, this.recoilTP, 42, dt); this.recoilYaw = damp(this.recoilYaw, this.recoilTY, 42, dt); }
    this.punchV += (-this.punch * 160 - this.punchV * 16) * dt; this.punch += this.punchV * dt;
    this.fovPunch = damp(this.fovPunch, 0, 10, dt);
    for (let i = this.shakes.length - 1; i >= 0; i--) if ((this.shakes[i].t += dt) >= 1) this.shakes.splice(i, 1);
    if (this.alive) this.camH = damp(this.camH, this.eyeHeight(), 16, dt); // (v74a a dead soldier's camera only falls: it rose first, he "stands up" when he dies)
    this.slideK = damp(this.slideK, this.slideT > 0 ? 1 : 0, 10, dt);
    this.mantleK = damp(this.mantleK, this.mantleT > 0 ? 1 : 0, 18, dt);
    if (!this.alive) this.deathT += dt;
  }

  updateCamera(alpha) {
    const m = this.motor, cam = this.game.camera;
    this.renderPos.lerpVectors(m.prevPos, m.pos, alpha);
    if (this.alive) {
      cam.position.set(this.renderPos.x, this.renderPos.y + this.camH + m.stepOffset, this.renderPos.z);
      this.applyView(); return;
    }
    const spec = this.spectating;
    if (spec && spec.alive) { // round mode: first-person spectate of a living teammate
      const pt = spec.aimPitch || 0, fwd = 0.32 * Math.cos(pt);
      spec.eyePos(cam.position); // camera pushed ahead of his face (his head mesh is hidden) so his own model never blocks the view
      cam.position.x += -Math.sin(spec.yaw) * fwd; cam.position.z += -Math.cos(spec.yaw) * fwd; cam.position.y += 0.03 + Math.sin(pt) * 0.32;
      this._euler.set(pt, spec.yaw, 0, 'YXZ'); cam.quaternion.setFromEuler(this._euler); cam.updateMatrixWorld();
      return;
    }
    const k = clamp(this.deathT / 0.6, 0, 1);
    cam.position.set(this.renderPos.x, this.renderPos.y + lerp(this.camH, 0.4, k), this.renderPos.z);
    if (this.killer && this.killer.alive) {
      const kp = this.killer.eyePos(TMP_V1), dx = kp.x - cam.position.x, dy = kp.y - cam.position.y, dz = kp.z - cam.position.z;
      const ty = Math.atan2(-dx, -dz), tp = Math.atan2(dy, Math.hypot(dx, dz));
      this.yaw += wrapAngle(ty - this.yaw) * Math.min(1, 0.08 * k); this.pitch = lerp(this.pitch, tp, 0.08 * k);
    }
    this._euler.set(this.pitch, this.yaw, lerp(0, 0.5, k), 'YXZ'); cam.quaternion.setFromEuler(this._euler); cam.updateMatrixWorld();
  }

  onDamaged(amount, attacker, fromPos) {
    const dx = fromPos.x - this.motor.pos.x, dz = fromPos.z - this.motor.pos.z, s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    this.game.app.hud.damage(amount, Math.atan2(dx * c + dz * -s, dx * -s + dz * -c));
    this.game.audio.hurt(); this.punchV += 0.9 + amount * 0.02; this.fovPunch = -1.5;
  }

  // Spectating a teammate hides his head/helmet mesh; the previous target gets it back.
  setSpectate(bot) {
    if (this.spectating && this.spectating.model) { this.spectating.model.head.visible = true; if (this.spectating.tag) this.spectating.tag.userData.hide = false; }
    this.spectating = bot || null;
    if (bot && bot.model) { bot.model.head.visible = false; if (bot.tag) bot.tag.userData.hide = true; }
  }

  die(attacker) {
    this.alive = false; this.hp = 0; this.killer = attacker; this.deathT = 0; this.sprinting = false; this.holdE = false;
    this.respawnT = CFG.respawn; this.motor.setCrouch(false); this.motor.climbInput = 0;
    this.game.weapons.exitADS(); this.game.weapons.trigger = false; this.game.audio.death();
  }

  respawn(point, yaw) {
    const g = this.game;
    const queued = g.nextSpawnLoadoutIndex !== null && g.nextSpawnLoadoutIndex !== g.loadoutIndex; // F1–F3 queue: the new kit is issued only now
    if (queued) g.loadoutIndex = g.nextSpawnLoadoutIndex;
    const kit = loadoutDefs(g.mode, activeLoadouts(g.gunSet)[g.loadoutIndex]);
    // v45: always respawn with the set's own guns — a weapon picked up from the floor does not carry over
    if (queued || kit.map((d) => d.id).join() !== g.weapons.weapons.map((w) => w.def.id).join()) g.weapons.rebuild(kit);
    if (queued) g.app.hud.toast(`已換上配裝 ${LOADOUT_KEYS[g.loadoutIndex]}`);
    g.nextSpawnLoadoutIndex = null;
    this.setSpectate(null);
    this.motor.teleport(point); this.life = (this.life || 0) + 1;
    this.yaw = yaw; this.pitch = 0; this.resetRecoil(); this.punch = 0; this.punchV = 0; this.shakes.length = 0; this.slideT = 0; this.slideK = 0; this.mantleT = 0; this.mantleK = 0;
    this.hp = 100; this.alive = true; this.spawnProtect = CFG.spawnProtect; this.eyeH = this.camH = this.eyeHeight(); this.killer = null; this.carrying = false;
    this.damageLog.clear(); g.refit(this);
    this.game.weapons.resetLoadout(); this.game.app.hud.setWeapon(this.game.weapons);
  }
}

export { Combatant, Human, Player };
