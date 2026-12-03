/* =====================================================================
   AUDIO ENGINE — v33: real CC0 recordings (assets/sfx.js: gunshots near + far, footsteps per surface, cloth / gear
   foley, impacts, ambience loops — built by tools/sfx_build.py) played through the same 3D chain below; every sound
   falls back to its procedural version until the pack is decoded (or when it is missing / undecodable).
   Procedural part:
   Gunshots/explosions are pre-rendered with OfflineAudioContext into
   layered stereo banks (supersonic crack · driven blast body · sub
   thump · mechanical action · baked early reflections · room tail),
   then played with HRTF panning, distance low-pass, speed-of-sound
   delay, per-map convolution reverb and outdoor slap-back echo.
   ===================================================================== */
import { Settings, THREE, clamp, mulberry32, pick, rand } from './01_core.js';
// v34 per-gun weight of the live sub kick (0 = none: suppressed guns)
// v38 hit-sound audition list (ESC → 設定 → 命中音效): s = [sample group, gain] layers, synth = procedural layer
const HIT_SOUNDS = {
  sf2:        { label: 'SF2 原版', sf2: true }, // v64e (user 10-28) SF2's own: HitNormal_cue on a hit, HitDead_cue + the kill sound on the kill
  flesh:      { label: '真實子彈入肉', s: [['hit_flesh', 1.25]], headS: 'hit_head' },
  fleshgore:  { label: '子彈入肉＋血肉聲', s: [['hit_flesh', 1.15], ['hit_gore', 0.6]], headS: 'hit_head' },
  gore:       { label: '血肉撕裂（中頻）', s: [['hit_gore', 1.2]] },
  gore2:      { label: '血肉撕裂（高頻）', s: [['hs_gore2', 1.2]] },
  stab:       { label: '刀刺悶響', s: [['hs_stab', 1.0]] },
  bullethit:  { label: '子彈命中（遊戲式）', s: [['hs_bullethit', 1.1]] },
  splathit:   { label: '噴濺命中', s: [['hs_splathit', 1.1]] },
  splurt:     { label: '噴汁', s: [['hs_splurt', 1.1]] },
  crush:      { label: '壓碎', s: [['hs_crush', 1.1]] },
  playerhit:  { label: '受擊悶響', s: [['hs_playerhit', 1.1]] },
  spear:      { label: '刺穿', s: [['hs_spear', 1.0]] },
  punch:      { label: '拳擊', s: [['punch', 1.2]] },
  punchheavy: { label: '重拳', s: [['hs_punchheavy', 1.2]] },
  soft:       { label: '沙包軟擊', s: [['hitsoft', 1.2]] },
  softheavy:  { label: '沙包重擊', s: [['hs_softheavy', 1.2]] },
  squish:     { label: '濕潤擠壓（v37）', s: [['hit_wet', 1.1]], killS: 'hit_splat' },
  splat:      { label: '大噴濺', s: [['hit_splat', 1.0]] },
  fleshtick:  { label: '子彈入肉＋清脆咔', s: [['hit_flesh', 1.1]], synth: 'cod', headS: 'hit_head' },
  punchtick:  { label: '重拳＋清脆咔', s: [['hs_punchheavy', 1.0]], synth: 'cod' },
  juice:      { label: '合成多汁（v36）', synth: 'juice' },
  cod:        { label: '清脆咔（COD 式，v35）', synth: 'cod' },
  thud:       { label: '合成悶擊', synth: 'thud' },
  ping:       { label: '金屬叮', synth: 'ping' },
  bell:       { label: '鐵鐘重擊', s: [['hs_bell', 0.7]] },
  none:       { label: '無聲', synth: 'none' },
};
for (const [k, v] of Object.entries(HIT_SOUNDS)) v.key = k;
const AMB_LEVEL = 0.55; // v34 master level of the recorded ambience (user: too loud)
const GUN_KICK = { m4: 0.7, scar: 0.75, ak: 0.85, mp5: 0.5, ump: 0.55, vector: 0.45, mp7: 0.4, p90: 0.45, m249: 0.85, pkm: 0.95, mg42: 0.8,
  g36: 0.65, famas: 0.6, m40: 1.1, cz700: 1.0,
  m870: 1.15, saiga: 1.05, awp: 1.2, m200: 1.25, barrett: 1.4, kar98: 1.1, svd: 1.0, p226: 0.5, m1911: 0.6, deagle: 0.85 };
// v47 own-voice guns without a far-perspective recording borrow the nearest one's
const GUN_FAR = { g36: 'm4', famas: 'm4', m40: 'kar98', cz700: 'kar98' };
// v54 recorded mechanics (assets/sfx_mech.js, tools/sfx_mech.mjs): mech type → [sample bank, gain, playback rate]. A type
// without its bank loaded falls back to the synthesized clicks in AudioEngine.mech; '_p' = the pistol variant.
const MECH_REC = {
  magout: ['mech_magout', 0.5, 1], magin: ['mech_magin', 0.75, 1], charge: ['mech_charge', 0.7, 1],
  magout_p: ['mech_magout_p', 0.5, 1.05], magin_p: ['mech_magin_p', 0.7, 1.05], slide: ['mech_slide', 0.65, 1],
  boltback: ['mech_boltback', 0.65, 1], boltfwd: ['mech_boltfwd', 0.75, 1], pump: ['mech_pump', 0.8, 1], shell: ['mech_shell', 0.55, 1],
  dry: ['mech_dry', 0.45, 1.1], draw_rifle: ['mech_draw', 0.35, 1], draw_pistol: ['mech_draw', 0.3, 1.2],
  pin: ['nade_pin', 0.8, 1], throw: ['nade_throw', 0.8, 1], draw_grenade: ['nade_equip', 0.7, 1], // v64e SF2's own Grenade_Pin / _Throw / _Equip
};
const GUN_PROFILES = {
  m4:   { dur: 1.0, crack: { g: 1.0, hp: 2200, tau: 0.004 }, body: { g: 1.0, f: 950, q: 0.7, tau: 0.05, drive: 3.5 },
          low: { g: 1.0, f0: 150, f1: 48, sweep: 0.08, tau: 0.085, drive: 2.2 }, punch: { g: 0.55, f0: 600, f1: 170, tau: 0.028 },
          mech: { g: 0.22, t: 0.02, f: [3400, 2100], q: 9 }, refl: 1.0, tail: { g: 0.35, lp: 700, tau: 0.22 } },
  g36s: { dur: 0.7, crack: { g: 0.07, hp: 3000, tau: 0.002 }, body: { g: 0.38, f: 650, q: 0.9, tau: 0.028, drive: 1.5 },
          low: { g: 0.45, f0: 110, f1: 50, sweep: 0.05, tau: 0.05, drive: 1.2 }, punch: { g: 0.3, f0: 380, f1: 150, tau: 0.02 },
          pfft: { g: 0.75, lp: 1400, tau: 0.026 }, mech: { g: 0.6, t: 0.012, f: [3000, 1800, 4200], q: 10 }, refl: 0.35, tail: { g: 0.12, lp: 500, tau: 0.12 } },
  mp5:  { dur: 0.9, crack: { g: 0.85, hp: 2800, tau: 0.003 }, body: { g: 0.85, f: 1250, q: 0.8, tau: 0.035, drive: 3 },
          low: { g: 0.75, f0: 170, f1: 60, sweep: 0.06, tau: 0.06, drive: 2 }, punch: { g: 0.45, f0: 700, f1: 220, tau: 0.022 },
          mech: { g: 0.3, t: 0.016, f: [3800, 2400], q: 9 }, refl: 0.8, tail: { g: 0.28, lp: 800, tau: 0.16 } },
  m200: { dur: 1.8, crack: { g: 1.75, hp: 2600, tau: 0.0045 }, body: { g: 1.35, f: 650, q: 0.6, tau: 0.1, drive: 4.5 },
          low: { g: 1.7, f0: 120, f1: 30, sweep: 0.22, tau: 0.22, drive: 3 }, punch: { g: 0.8, f0: 420, f1: 110, tau: 0.05 },
          mech: { g: 0.15, t: 0.03, f: [2600], q: 6 }, refl: 1.4, tail: { g: 0.7, lp: 420, tau: 0.6 } },
  p226: { dur: 0.8, crack: { g: 1.0, hp: 3200, tau: 0.003 }, body: { g: 0.8, f: 1500, q: 0.8, tau: 0.03, drive: 2.6 },
          low: { g: 0.65, f0: 200, f1: 70, sweep: 0.05, tau: 0.05, drive: 1.8 }, punch: { g: 0.5, f0: 800, f1: 260, tau: 0.018 },
          mech: { g: 0.34, t: 0.022, f: [4200, 2600], q: 10 }, refl: 0.8, tail: { g: 0.22, lp: 900, tau: 0.14 } },
  // high-pitched rapid SMG snap
  p90:  { dur: 0.7, crack: { g: 0.9, hp: 3600, tau: 0.0025 }, body: { g: 0.75, f: 1700, q: 0.9, tau: 0.026, drive: 2.8 },
          low: { g: 0.5, f0: 230, f1: 85, sweep: 0.04, tau: 0.04, drive: 1.6 }, punch: { g: 0.4, f0: 900, f1: 300, tau: 0.016 },
          mech: { g: 0.34, t: 0.012, f: [4600, 3000], q: 11 }, refl: 0.7, tail: { g: 0.2, lp: 1000, tau: 0.11 } },
  // heavy 12-gauge boom: wide low body, long sub thump, big room tail
  m870: { dur: 1.7, crack: { g: 0.8, hp: 1300, tau: 0.007 }, body: { g: 1.6, f: 480, q: 0.45, tau: 0.1, drive: 5.5 },
          low: { g: 2.1, f0: 100, f1: 28, sweep: 0.2, tau: 0.18, drive: 3.6 }, punch: { g: 1.05, f0: 320, f1: 70, tau: 0.065 },
          refl: 1.5, tail: { g: 0.8, lp: 360, tau: 0.55 } },
  // belt-fed 5.56: rifle crack with a heavier, longer body
  m249: { dur: 1.1, crack: { g: 1.05, hp: 2000, tau: 0.004 }, body: { g: 1.15, f: 820, q: 0.65, tau: 0.06, drive: 4 },
          low: { g: 1.2, f0: 140, f1: 44, sweep: 0.09, tau: 0.1, drive: 2.6 }, punch: { g: 0.65, f0: 520, f1: 150, tau: 0.032 },
          mech: { g: 0.28, t: 0.018, f: [2600, 1700, 3600], q: 8 }, refl: 1.1, tail: { g: 0.42, lp: 620, tau: 0.28 } },
  // .50 AE hand cannon
  deagle: { dur: 1.2, crack: { g: 1.25, hp: 2500, tau: 0.004 }, body: { g: 1.15, f: 980, q: 0.7, tau: 0.05, drive: 3.8 },
          low: { g: 1.25, f0: 150, f1: 42, sweep: 0.1, tau: 0.1, drive: 2.6 }, punch: { g: 0.75, f0: 620, f1: 160, tau: 0.03 },
          mech: { g: 0.3, t: 0.024, f: [3600, 2200], q: 10 }, refl: 1.1, tail: { g: 0.36, lp: 700, tau: 0.26 } },
  // ---- v5 arsenal ----
  ak:   { dur: 1.1, crack: { g: 1.05, hp: 1900, tau: 0.004 }, body: { g: 1.15, f: 780, q: 0.6, tau: 0.06, drive: 4.2 },
          low: { g: 1.3, f0: 125, f1: 40, sweep: 0.1, tau: 0.1, drive: 2.8 }, punch: { g: 0.7, f0: 480, f1: 130, tau: 0.035 },
          mech: { g: 0.34, t: 0.022, f: [2500, 1500, 3300], q: 6 }, refl: 1.0, tail: { g: 0.4, lp: 600, tau: 0.26 } }, // v47 loose, rattly 7.62 action
  // v47 G36C: 5.56 from a 9" barrel — louder, sharper blast; hollow polymer clack instead of a metal ring
  g36:  { dur: 0.95, crack: { g: 1.15, hp: 2700, tau: 0.0035 }, body: { g: 1.05, f: 1180, q: 0.75, tau: 0.042, drive: 3.8 },
          low: { g: 0.85, f0: 165, f1: 55, sweep: 0.07, tau: 0.07, drive: 2.0 }, punch: { g: 0.5, f0: 680, f1: 200, tau: 0.024 },
          mech: { g: 0.3, t: 0.016, f: [1900, 3000], q: 5 }, refl: 0.95, tail: { g: 0.3, lp: 760, tau: 0.18 } },
  // v47 FAMAS: bullpup bark (muzzle by the cheek), tight 1000 RPM — short body, high steel ping from the lever-delayed bolt
  famas:{ dur: 0.85, crack: { g: 1.05, hp: 2500, tau: 0.003 }, body: { g: 1.0, f: 1050, q: 0.95, tau: 0.034, drive: 3.4 },
          low: { g: 0.8, f0: 160, f1: 58, sweep: 0.05, tau: 0.055, drive: 2.0 }, punch: { g: 0.55, f0: 720, f1: 230, tau: 0.02 },
          mech: { g: 0.3, t: 0.011, f: [4300, 2700], q: 13 }, ring: { g: 0.05, f: 5200, tau: 0.05 }, refl: 0.9, tail: { g: 0.26, lp: 820, tau: 0.15 } },
  scar: { dur: 1.0, crack: { g: 1.0, hp: 2100, tau: 0.004 }, body: { g: 1.05, f: 880, q: 0.7, tau: 0.05, drive: 3.6 },
          low: { g: 1.05, f0: 140, f1: 46, sweep: 0.08, tau: 0.085, drive: 2.3 }, punch: { g: 0.6, f0: 560, f1: 150, tau: 0.03 },
          mech: { g: 0.24, t: 0.018, f: [3200, 2000], q: 9 }, refl: 1.0, tail: { g: 0.35, lp: 680, tau: 0.22 } },
  ump:  { dur: 0.9, crack: { g: 0.7, hp: 2300, tau: 0.003 }, body: { g: 0.95, f: 900, q: 0.7, tau: 0.045, drive: 3.2 },
          low: { g: 0.95, f0: 150, f1: 50, sweep: 0.07, tau: 0.075, drive: 2.2 }, punch: { g: 0.55, f0: 600, f1: 180, tau: 0.026 },
          mech: { g: 0.3, t: 0.016, f: [3300, 2100], q: 9 }, refl: 0.8, tail: { g: 0.28, lp: 750, tau: 0.16 } },
  vector: { dur: 0.7, crack: { g: 0.75, hp: 2600, tau: 0.0025 }, body: { g: 0.8, f: 1100, q: 0.8, tau: 0.03, drive: 2.8 },
          low: { g: 0.7, f0: 170, f1: 60, sweep: 0.05, tau: 0.05, drive: 1.8 }, punch: { g: 0.45, f0: 700, f1: 220, tau: 0.02 },
          mech: { g: 0.38, t: 0.012, f: [3900, 2500, 5000], q: 11 }, refl: 0.7, tail: { g: 0.22, lp: 900, tau: 0.12 } },
  mp7:  { dur: 0.65, crack: { g: 1.0, hp: 3800, tau: 0.0022 }, body: { g: 0.7, f: 1900, q: 0.9, tau: 0.024, drive: 2.6 },
          low: { g: 0.45, f0: 240, f1: 90, sweep: 0.035, tau: 0.035, drive: 1.5 }, punch: { g: 0.35, f0: 950, f1: 320, tau: 0.014 },
          mech: { g: 0.34, t: 0.01, f: [5000, 3200], q: 12 }, refl: 0.6, tail: { g: 0.18, lp: 1100, tau: 0.1 } },
  pkm:  { dur: 1.3, crack: { g: 1.2, hp: 1800, tau: 0.005 }, body: { g: 1.3, f: 700, q: 0.6, tau: 0.07, drive: 4.6 },
          low: { g: 1.5, f0: 115, f1: 36, sweep: 0.12, tau: 0.12, drive: 3 }, punch: { g: 0.8, f0: 440, f1: 120, tau: 0.04 },
          mech: { g: 0.24, t: 0.02, f: [2400, 1500, 3200], q: 8 }, refl: 1.2, tail: { g: 0.5, lp: 540, tau: 0.32 } },
  mg42: { dur: 0.8, crack: { g: 1.1, hp: 2000, tau: 0.003 }, body: { g: 1.2, f: 850, q: 0.55, tau: 0.035, drive: 4.8 },
          low: { g: 1.1, f0: 130, f1: 50, sweep: 0.05, tau: 0.06, drive: 3 }, punch: { g: 0.6, f0: 520, f1: 170, tau: 0.02 },
          mech: { g: 0.2, t: 0.012, f: [2600], q: 7 }, refl: 0.9, tail: { g: 0.3, lp: 600, tau: 0.14 } },
  saiga: { dur: 1.4, crack: { g: 0.8, hp: 1500, tau: 0.006 }, body: { g: 1.45, f: 560, q: 0.5, tau: 0.085, drive: 5.2 },
          low: { g: 1.8, f0: 110, f1: 32, sweep: 0.16, tau: 0.14, drive: 3.4 }, punch: { g: 0.95, f0: 360, f1: 80, tau: 0.055 },
          mech: { g: 0.22, t: 0.02, f: [2400, 1500], q: 7 }, refl: 1.3, tail: { g: 0.65, lp: 400, tau: 0.42 } },
  awp:  { dur: 1.9, crack: { g: 1.8, hp: 2300, tau: 0.005 }, body: { g: 1.4, f: 620, q: 0.55, tau: 0.11, drive: 4.8 },
          low: { g: 1.8, f0: 115, f1: 28, sweep: 0.24, tau: 0.24, drive: 3.2 }, punch: { g: 0.85, f0: 400, f1: 100, tau: 0.055 },
          mech: { g: 0.12, t: 0.03, f: [2400], q: 6 }, refl: 1.5, tail: { g: 0.75, lp: 400, tau: 0.65 } },
  barrett: { dur: 2.4, crack: { g: 2.0, hp: 1500, tau: 0.008 }, body: { g: 1.8, f: 420, q: 0.45, tau: 0.16, drive: 6 },
          low: { g: 2.4, f0: 90, f1: 22, sweep: 0.35, tau: 0.35, drive: 4 }, punch: { g: 1.1, f0: 300, f1: 60, tau: 0.08 }, refl: 1.7, tail: { g: 1.0, lp: 320, tau: 0.9 } },
  // v47 Kar98k 8 mm Mauser: warm, woody boom — softer crack, low round body, long rolling tail
  kar98: { dur: 1.7, crack: { g: 1.3, hp: 1900, tau: 0.006 }, body: { g: 1.3, f: 600, q: 0.55, tau: 0.1, drive: 4 },
          low: { g: 1.55, f0: 120, f1: 32, sweep: 0.22, tau: 0.22, drive: 2.8 }, punch: { g: 0.85, f0: 400, f1: 100, tau: 0.055 },
          mech: { g: 0.14, t: 0.03, f: [1400], q: 4 }, refl: 1.4, tail: { g: 0.72, lp: 400, tau: 0.6 } },
  // v47 M40A1 .308 heavy barrel: hard, tight whip-crack, punchy mid body, medium tail
  m40:  { dur: 1.6, crack: { g: 1.7, hp: 2600, tau: 0.0042 }, body: { g: 1.25, f: 760, q: 0.65, tau: 0.08, drive: 4.4 },
          low: { g: 1.5, f0: 130, f1: 34, sweep: 0.18, tau: 0.18, drive: 3 }, punch: { g: 0.85, f0: 480, f1: 120, tau: 0.045 },
          mech: { g: 0.12, t: 0.028, f: [2700], q: 7 }, refl: 1.35, tail: { g: 0.6, lp: 470, tau: 0.5 } },
  // v47 CZ 700 .308 shorter sporter barrel: brighter, drier, sharper than the M40
  cz700:{ dur: 1.4, crack: { g: 1.6, hp: 2900, tau: 0.0038 }, body: { g: 1.15, f: 880, q: 0.7, tau: 0.07, drive: 4 },
          low: { g: 1.3, f0: 140, f1: 38, sweep: 0.15, tau: 0.15, drive: 2.8 }, punch: { g: 0.75, f0: 540, f1: 140, tau: 0.04 },
          mech: { g: 0.16, t: 0.024, f: [3100, 2000], q: 8 }, refl: 1.25, tail: { g: 0.5, lp: 520, tau: 0.42 } },
  svd:  { dur: 1.4, crack: { g: 1.5, hp: 2400, tau: 0.004 }, body: { g: 1.15, f: 760, q: 0.6, tau: 0.075, drive: 4 },
          low: { g: 1.3, f0: 130, f1: 38, sweep: 0.14, tau: 0.14, drive: 2.8 }, punch: { g: 0.7, f0: 480, f1: 130, tau: 0.04 },
          mech: { g: 0.2, t: 0.02, f: [2800, 1800], q: 8 }, refl: 1.3, tail: { g: 0.55, lp: 480, tau: 0.45 } },
  usp:  { dur: 0.5, crack: { g: 0.05, hp: 3200, tau: 0.002 }, body: { g: 0.35, f: 800, q: 0.9, tau: 0.02, drive: 1.4 },
          low: { g: 0.4, f0: 150, f1: 60, sweep: 0.04, tau: 0.04, drive: 1.2 }, punch: { g: 0.28, f0: 450, f1: 170, tau: 0.016 },
          pfft: { g: 0.8, lp: 1600, tau: 0.022 }, mech: { g: 0.7, t: 0.01, f: [3400, 2100, 4600], q: 11 }, refl: 0.3, tail: { g: 0.1, lp: 500, tau: 0.1 } },
  m1911: { dur: 1.0, crack: { g: 1.1, hp: 2700, tau: 0.0035 }, body: { g: 1.0, f: 1100, q: 0.75, tau: 0.045, drive: 3.2 },
          low: { g: 1.0, f0: 160, f1: 48, sweep: 0.08, tau: 0.08, drive: 2.2 }, punch: { g: 0.62, f0: 640, f1: 180, tau: 0.028 },
          mech: { g: 0.32, t: 0.022, f: [3800, 2400], q: 10 }, refl: 1.0, tail: { g: 0.3, lp: 760, tau: 0.2 } },
  he:   { dur: 3.0, crack: { g: 1.5, hp: 900, tau: 0.01 }, body: { g: 1.6, f: 380, q: 0.5, tau: 0.28, drive: 6 },
          low: { g: 2.2, f0: 95, f1: 22, sweep: 0.5, tau: 0.6, drive: 4 }, punch: { g: 1.0, f0: 260, f1: 60, tau: 0.12 },
          debris: { g: 0.35, n: 26, t0: 0.08, t1: 1.6 }, refl: 1.6, tail: { g: 0.9, lp: 300, tau: 1.2 } },
  flash:{ dur: 2.2, crack: { g: 1.8, hp: 1400, tau: 0.012 }, body: { g: 1.3, f: 1800, q: 0.6, tau: 0.1, drive: 6 },
          low: { g: 1.2, f0: 160, f1: 40, sweep: 0.2, tau: 0.2, drive: 3 }, ring: { g: 0.3, f: 4100, tau: 0.5 }, refl: 1.4, tail: { g: 0.6, lp: 500, tau: 0.7 } },
};

const ACOUSTICS = {
  warehouse: { reverb: 1.6, decay: 3.6, wet: 0.17, echo: 0, echoDelay: [0.2, 0.45] },
  office:    { reverb: 0.8, decay: 3.0, wet: 0.11, echo: 0, echoDelay: [0.2, 0.45] },
  outdoor:   { reverb: 0.9, decay: 4.8, wet: 0.06, echo: 0.12, echoDelay: [0.19, 0.47] },
  canyon:    { reverb: 1.2, decay: 4.4, wet: 0.07, echo: 0.16, echoDelay: [0.27, 0.62] },
};

// v67m SF2's volumes on our scale: an M4's Cue_WeaponFire (0.81 × modulator 1.4 = 1.13) is our close shot (0.95)
const SF2_FB_K = 0.95 / 1.13;
// v68i SF2 (UE3) style mixing (user 12-03: in a big firefight the stacked shots turned harsh, then everything went silent;
// docs/research/sf2/sound-design.md). SF2 does not play every shot: other players' shots fade out logarithmically and are silent
// past 40 m (M4 Cue_WeaponFire third-person SoundNodeAttenuation: RadiusMin 200, RadiusMax 4000 UU, low-pass 2800–4000), the
// device only plays the loudest channels, sounds behind walls are muffled (bCheckSoundOcclusion), and there is no master
// compressor — the mix keeps its own headroom. Ours had a −14 dB / 6:1 compressor plus a −1 dB limiter pinned for 20 s
// (tools/_audiofight.mjs), 40 sample voices always full (the oldest cut every time) and HRTF on every voice within 14 m.
const MIX = {
  voices: 32,  // sample voices at once (UE3's usual MaxChannels): when full the QUIETEST one gives way, or the new one is not played
  sfx: 24,     // short synthesized one-shots (impacts, casings, kicks, steps…) at once; past that the new one is skipped
  hrtf: 6,     // HRTF panners at once (each is a convolution on the audio thread); the rest pan cheaply
  chain: 2,    // your own automatic fire: only the last 2 shots ring on, older tails fade out (0.8 s M4 tails × 13 shots/s stacked to +3…+7 dBFS)
};
const SHOT_ATT = { min: 2, max: 40, lpMin: 28, lpMax: 40 }; // metres
// UE logarithmic distance curve: full volume near, then −0.5·ln of the distance fraction (the UE3 formula itself is native
// code in sf2.exe; this is the engine family's Logarithmic shape): 1 to ~7 m, −9 dB at 20 m, −17 dB at 30 m, 0 at 40 m.
const attLog = (d, a) => (d <= a.min ? 1 : d >= a.max ? 0 : clamp(-0.5 * Math.log((d - a.min) / (a.max - a.min)), 0, 1));
// SF2: your own shot is the Cue × 1.4 (first-person branch), everybody else's the Cue alone; × 1.2 because your own comes out of
// its own compressor ~1.6 dB hotter than the plain path (tools/_audiomix.mjs: a bot at 5 m now sits 2.9 dB under your shot)
const SHOT_OTHER = 1.2 / 1.4;
// tools/_audiomix.mjs (old v68g vs this): steps, impacts, reloads come out as loud as under the old compressor (its make-up gain
// lifted them ~6 dB), your own M4 peaks at −3 dBFS alone (it sat at −1.4, squeezed) so a fight has headroom before the limiter,
// and the procedural banks (no SF2 recording) keep their old balance against the recordings (BANK_K).
const OWN_K = 0.93, MIX_TRIM = 1.6, GUN_TRIM = 0.39, BANK_K = 1.15, BLAST_K = 0.85; // BLAST_K: explosions sat at the limiter
// SF2's reload cues (ClipIn / ClipOut / Slide: 0.75 × modulator 1.4 = 1.05) sit just under its fire cue (1.13); our 0.8 had them
// 7 dB over that once the compressor stopped squeezing them (an M4 reload peaked at +2.8 dBFS in tools/_audiofight.mjs)
const MECH_K = GUN_TRIM * 1.05 / 1.13 / 0.8;
// v68j a finished sound unplugs itself. Chrome keeps a finished sound's nodes wired into the shared buses until the next JS
// garbage collection, and its audio thread still walks every one of them each 128-sample block: after a minute of grenade
// fight thousands had piled up and the audio clock fell to half real time (crackling, then near silence) until a GC came
// (tools/_fxstress.mjs: a forced GC every 5 s kept the clock at 1.0×). unplug: when the source ends; AudioEngine._drop: after a time.
const unplug = (src, ...nodes) => src.addEventListener('ended', () => { src.disconnect(); for (const n of nodes) if (n) n.disconnect(); }, { once: true });
class AudioEngine {
  static banks = {};
  static banksReady = false;
  static samples = {}; static sampleRate = {}; static samplesReady = false; static onSamples = null;

  // v33: the recorded sound pack — a <script> (works from file:// too), decoded off the realtime context, then dropped
  static loadSamples() {
    if (AudioEngine.samplesP) return AudioEngine.samplesP;
    return (AudioEngine.samplesP = new Promise((res) => {
      if (window.SF2_SFX) { res(); return; }
      const s = document.createElement('script'); s.src = 'assets/sfx.js'; s.async = true; s.onload = () => res(); s.onerror = () => res();
      document.head.appendChild(s);
    }).then(() => new Promise((res) => { // v54 recorded gun mechanics: a second, small pack merged into the main one
      if (window.SF2_SFX_MECH) { res(); return; }
      const s = document.createElement('script'); s.src = 'assets/sfx_mech.js'; s.async = true; s.onload = () => res(); s.onerror = () => res();
      document.head.appendChild(s);
    })).then(() => new Promise((res) => { // v61 Special Force 2's own gun sounds (tools/sfx_sf2.mjs): a third pack, merged too
      if (window.SF2_SFX_ORIG) { res(); return; }
      const s = document.createElement('script'); s.src = 'assets/sfx_sf2.js'; s.async = true; s.onload = () => res(); s.onerror = () => res();
      document.head.appendChild(s);
    })).then(() => new Promise((res) => { // v64e SF2's own effect sounds (tools/sfx_sf2_fx.mjs): grenades, hit / kill, weapon switch
      if (window.SF2_SFX_FX) { res(); return; }
      const s = document.createElement('script'); s.src = 'assets/sfx_sf2_fx.js'; s.async = true; s.onload = () => res(); s.onerror = () => res();
      document.head.appendChild(s);
    })).then(() => new Promise((res) => { // v66o SF2's own footsteps and sprint breathing (tools/sfx_sf2_foot.mjs)
      if (window.SF2_SFX_FOOT) { res(); return; }
      const s = document.createElement('script'); s.src = 'assets/sfx_sf2_foot.js'; s.async = true; s.onload = () => res(); s.onerror = () => res();
      document.head.appendChild(s);
    })).then(() => new Promise((res) => { // v66x the Apex guns' own sounds (tools/apex_sfx.py): banks sf2_apex_<gun>_*
      if (window.SF2_SFX_APEX) { res(); return; }
      const s = document.createElement('script'); s.src = 'assets/sfx_apex.js'; s.async = true; s.onload = () => res(); s.onerror = () => res();
      document.head.appendChild(s);
    })).then(async () => {
      const pack = window.SF2_SFX;
      if (pack && window.SF2_SFX_APEX) { Object.assign(pack, window.SF2_SFX_APEX); delete window.SF2_SFX_APEX; }
      if (pack && window.SF2_SFX_FOOT) { Object.assign(pack, window.SF2_SFX_FOOT); delete window.SF2_SFX_FOOT; }
      if (pack && window.SF2_SFX_FX) { Object.assign(pack, window.SF2_SFX_FX); delete window.SF2_SFX_FX; }
      if (pack && window.SF2_SFX_MECH) { Object.assign(pack, window.SF2_SFX_MECH); delete window.SF2_SFX_MECH; }
      if (pack && window.SF2_SFX_ORIG) { Object.assign(pack, window.SF2_SFX_ORIG); delete window.SF2_SFX_ORIG; }
      if (!pack || !window.OfflineAudioContext) { console.warn('[audio] recorded sound pack not available — procedural sounds'); return false; }
      const oc = new OfflineAudioContext(1, 1, 48000), jobs = [];
      AudioEngine.sampleRate = pack._rate || {};
      const bytes = (b64) => { const s = atob(b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u.buffer; };
      for (const [name, list] of Object.entries(pack)) {
        if (name[0] === '_' || !Array.isArray(list)) continue;
        const out = AudioEngine.samples[name] = [];
        for (const b of list) jobs.push(oc.decodeAudioData(bytes(b)).then((buf) => out.push(buf), () => {}));
      }
      await Promise.all(jobs);
      for (const k of Object.keys(AudioEngine.samples)) if (!AudioEngine.samples[k].length) delete AudioEngine.samples[k];
      delete window.SF2_SFX;
      AudioEngine.samplesReady = Object.keys(AudioEngine.samples).length > 0;
      if (AudioEngine.samplesReady && AudioEngine.onSamples) AudioEngine.onSamples();
      return AudioEngine.samplesReady;
    }));
  }

  static tanhCurve(k) {
    const n = 2048, c = new Float32Array(n), d = Math.tanh(k);
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(k * x) / d; }
    return c;
  }

  // Offline render of one gun/explosion variant.
  static async renderProfile(p, seed) {
    const sr = 48000, len = Math.ceil(sr * (p.dur || 1));
    const oc = new OfflineAudioContext(2, len, sr), rnd = mulberry32(seed);
    const nb = oc.createBuffer(2, sr * 2, sr);
    for (let c = 0; c < 2; c++) { const d = nb.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = rnd() * 2 - 1; }
    const sum = oc.createGain(), master = oc.createGain();
    const shaper = oc.createWaveShaper(); shaper.curve = AudioEngine.tanhCurve(1.4); shaper.oversample = '4x';
    sum.connect(shaper); shaper.connect(master); master.connect(oc.destination);
    const t0 = 0.003, v = 0.94 + rnd() * 0.12, DRY = p.dry ?? 0.5; // DRY scales the baked room tail / early reflections
    const noise = (t, dur) => { const s = oc.createBufferSource(); s.buffer = nb; s.start(t, rnd() * 1.5, dur + 0.05); return s; };
    const filt = (type, f, q) => { const b = oc.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };
    const env = (t, peak, a, tau, hold = 0) => {
      const g = oc.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + a);
      if (hold) g.gain.setValueAtTime(peak, t + a + hold); g.gain.setTargetAtTime(0, t + a + hold, tau); return g;
    };
    const drive = (k) => { const w = oc.createWaveShaper(); w.curve = AudioEngine.tanhCurve(k); w.oversample = '2x'; return w; };
    const chain = (...nodes) => { for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]); return nodes[nodes.length - 1]; };
    const dur = p.dur || 1;
    if (p.crack) {
      chain(noise(t0, 0.05), filt('highpass', p.crack.hp * v, 0.7), env(t0, p.crack.g, 0.0003, p.crack.tau), sum);
      const click = oc.createBuffer(1, 64, sr), cd = click.getChannelData(0);
      for (let i = 0; i < 64; i++) cd[i] = (i < 3 ? 1 : 0) * (1 - i / 3) * (rnd() > 0.5 ? 1 : -1);
      const cs = oc.createBufferSource(); cs.buffer = click; const cg = oc.createGain(); cg.gain.value = p.crack.g * 0.8; cs.connect(cg); cg.connect(sum); cs.start(t0);
    }
    if (p.body) chain(noise(t0, dur), filt('bandpass', p.body.f * v, p.body.q), drive(p.body.drive), env(t0, p.body.g, 0.0006, p.body.tau), sum);
    if (p.low) {
      const o = oc.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(p.low.f0 * v, t0); o.frequency.exponentialRampToValueAtTime(p.low.f1 * v, t0 + p.low.sweep);
      chain(o, drive(p.low.drive), env(t0, p.low.g, 0.001, p.low.tau), sum); o.start(t0); o.stop(dur);
      const sub = oc.createOscillator(); sub.type = 'triangle'; sub.frequency.setValueAtTime(p.low.f1 * 0.9, t0);
      chain(sub, env(t0 + 0.004, p.low.g * 0.35, 0.004, p.low.tau * 1.3), sum); sub.start(t0); sub.stop(dur);
    }
    if (p.punch) {
      const o = oc.createOscillator(); o.type = 'triangle';
      o.frequency.setValueAtTime(p.punch.f0 * v, t0); o.frequency.exponentialRampToValueAtTime(p.punch.f1 * v, t0 + p.punch.tau * 2);
      chain(o, env(t0, p.punch.g, 0.0008, p.punch.tau), sum); o.start(t0); o.stop(dur);
    }
    if (p.pfft) chain(noise(t0, 0.3), filt('lowpass', p.pfft.lp, 0.8), env(t0, p.pfft.g, 0.002, p.pfft.tau), sum);
    if (p.mech) p.mech.f.forEach((f, k) => chain(noise(t0 + p.mech.t + k * 0.009, 0.08), filt('bandpass', f * (0.95 + rnd() * 0.1), p.mech.q), env(t0 + p.mech.t + k * 0.009, p.mech.g, 0.0005, 0.012), sum));
    if (p.ring) {
      const o = oc.createOscillator(); o.type = 'sine'; o.frequency.value = p.ring.f;
      chain(o, env(t0 + 0.01, p.ring.g, 0.004, p.ring.tau), sum); o.start(t0); o.stop(dur);
    }
    if (p.debris) for (let i = 0; i < p.debris.n; i++) {
      const t = t0 + p.debris.t0 + Math.pow(rnd(), 1.6) * (p.debris.t1 - p.debris.t0);
      chain(noise(t, 0.06), filt('bandpass', 1500 + rnd() * 4000, 4 + rnd() * 6), env(t, p.debris.g * (0.3 + rnd()), 0.0005, 0.008 + rnd() * 0.02), sum);
    }
    if (p.tail) chain(noise(t0 + 0.008, dur), filt('lowpass', p.tail.lp, 0.6), env(t0 + 0.008, p.tail.g * DRY, 0.012, p.tail.tau * (0.55 + DRY * 0.45)), sum);
    if (p.punch) { const o = oc.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(p.punch.f0 * 0.5 * v, t0); o.frequency.exponentialRampToValueAtTime(p.punch.f1 * 0.45 * v, t0 + p.punch.tau * 2.5); chain(o, drive(2.5), env(t0, p.punch.g * 0.6, 0.0006, p.punch.tau * 1.4), sum); o.start(t0); o.stop(dur); } // chest-thump body
    if (p.refl) [[0.011, 0.5, 5000], [0.019, 0.38, 3500], [0.033, 0.28, 2600], [0.052, 0.2, 1800], [0.078, 0.13, 1200]].forEach(([d, g, f], i) => {
      const dl = oc.createDelay(0.2); dl.delayTime.value = d * (0.9 + rnd() * 0.2);
      const gg = oc.createGain(); gg.gain.value = g * p.refl * DRY;
      const pan = oc.createStereoPanner(); pan.pan.value = i % 2 ? 0.5 : -0.5;
      chain(sum, dl, filt('lowpass', f, 0.5), gg, pan, master);
    });
    const buf = await oc.startRendering();
    let peak = 0;
    for (let c = 0; c < 2; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i])); }
    const k = peak > 0 ? 0.92 / peak : 1;
    for (let c = 0; c < 2; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] *= k; }
    return buf;
  }

  static async prepareBanks() {
    if (AudioEngine.banksReady || !window.OfflineAudioContext) return;
    let seed = 1337;
    for (const [name, p] of Object.entries(GUN_PROFILES)) {
      const n = name === 'he' || name === 'flash' ? 2 : 3;
      AudioEngine.banks[name] = [];
      // v34 (user: heavy, deep, solid — no room echo up close): +45 % low end and a fatter chest thump, baked reflections / tail cut to 15 %
      const q = name === 'he' || name === 'flash' || name === 'g36s' || name === 'usp' ? p : { ...p, dry: 0.15,
        low: p.low && { ...p.low, g: p.low.g * 1.45, tau: p.low.tau * 1.25 }, punch: p.punch && { ...p.punch, g: p.punch.g * 1.3 } };
      for (let i = 0; i < n; i++) AudioEngine.banks[name].push(await AudioEngine.renderProfile(q, seed++));
    }
    AudioEngine.banksReady = true;
  }

  constructor() {
    this.ctx = null; this.volume = Settings.data.volume; this.voiceList = []; this.lastCasing = 0; this.lastBounce = 0; // v24: active bank voices {src, g, end} in start order (voice stealing)
    this.listener = new THREE.Vector3(); this.acoustics = ACOUSTICS.warehouse; this.ambNodes = []; this.ambTimers = []; this.ambKind = 'none';
  }
  _s(name) { const l = AudioEngine.samples[name]; return l && l.length ? l : null; }
  // one recorded clip into a bus (rate also shifts pitch; delay in seconds)
  _one(buf, out, gain, rate = 1, delay = 0) {
    const ctx = this.ctx, s = ctx.createBufferSource(), g = ctx.createGain();
    s.buffer = buf; s.playbackRate.value = rate; g.gain.value = gain; s.connect(g); g.connect(out); s.start(ctx.currentTime + delay); unplug(s, g);
    return s;
  }

  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC({ latencyHint: 'interactive' });
    this.nodesMade = 0; this.busResets = 0;
    if (/[?&]check=/.test(location.search)) // tools/check.mjs --audio: count node churn (every SFX builds a small graph)
      for (const f of ['createGain', 'createBiquadFilter', 'createPanner', 'createOscillator', 'createBufferSource', 'createDelay', 'createWaveShaper', 'createStereoPanner']) { const o = ctx[f].bind(ctx); ctx[f] = (...a) => { this.nodesMade++; return o(...a); }; }
    // v23: never stay silent — resume whenever the browser suspends / interrupts the context (device switch, tab restore)
    ctx.onstatechange = () => { this._log('state', ctx.state); if (ctx === this.ctx && ctx.state !== 'running' && ctx.state !== 'closed') setTimeout(() => ctx.resume().catch(() => {}), 120); };
    ctx.onerror = (e) => { if (ctx === this.ctx) this._restart('device error ' + (e && e.type || '')); }; // v68i Chrome: the output device failed
    if (!this.visHook) { this.visHook = true; document.addEventListener('visibilitychange', () => { const c = this.ctx; if (c && !document.hidden && c.state !== 'running') c.resume().catch(() => {}); }); }
    this.master = ctx.createGain(); this.master.gain.value = this.volume;
    this.noise = this._makeNoise(3);
    this.tinn = ctx.createOscillator(); this.tinn.frequency.value = 3900; this.tinn.start();
    this.sfxEnds = []; this.hrtfEnds = []; this.dropped = 0; this.sfxSkipped = 0;
    this._buildBus();
    this.setAcoustics(this.acoustics);
    clearInterval(this.wdTimer); this.wdTimer = setInterval(() => this._watchdog(), 500); this.wdLast = null;
  }

  // v68i what the audio did, for the next time it goes quiet: the last 40 events (bus rebuilds, context restarts / state
  // changes), also in localStorage 'sf2.audioLog' so it survives a reload.
  _log(k, why = '') {
    const e = { at: new Date().toISOString().slice(11, 19), k, why: String(why), t: this.ctx ? +this.ctx.currentTime.toFixed(1) : 0, voices: this.voiceList.length, dropped: this.dropped || 0 };
    (this.diag ||= []).push(e); if (this.diag.length > 40) this.diag.shift();
    try { localStorage.setItem('sf2.audioLog', JSON.stringify(this.diag)); } catch (er) { /* storage full / blocked */ }
  }
  // v68i a stuck context (its clock stops while the browser calls it running, or the device failed): a new AudioContext.
  // AudioBuffers are not tied to a context, so the banks, recordings and impulse carry over; the ambience is restarted.
  _restart(why) {
    const now = performance.now(); if (this.lastRestart && now - this.lastRestart < 5000) return; this.lastRestart = now;
    const old = this.ctx; this.restarts = (this.restarts || 0) + 1; this._log('restart', why); console.warn(`[audio] context restarted (${why})`);
    if (old) { old.onstatechange = null; old.onerror = null; old.close().catch(() => {}); }
    this.ctx = null; this.upSet = false; this.musicOut = null; this.voiceList = [];
    const busResets = this.busResets, made = this.nodesMade; this.init(); this.busResets = busResets; this.nodesMade = made;
    if (this.ambKind && this.ambKind !== 'none') this.setAmbience(this.ambKind);
  }

  // Shared output stages. The muffle / echo low-passes and the compressor are recursive: ONE non-finite sample (an unstable
  // per-voice filter, a degenerate panner) leaves them outputting NaN forever = the game goes permanently silent. v24: the
  // watchdog rebuilds all of them (and cuts every voice still wired to the old inputs) when the output is ever non-finite.
  _buildBus() {
    const ctx = this.ctx;
    for (const n of [this.master, this.tinn, this.dry, this.reverbIn, this.wet, this.echoIn, this.muffle, this.trim, this.ownOut, this.tinnG, this.fb, this.fbMuffle, this.lim, ...(this.echoTaps || []).map((e) => e.g)])
      if (n) try { n.disconnect(); } catch (e) { /* was not connected */ }
    this.muffle = ctx.createBiquadFilter(); this.muffle.type = 'lowpass'; this.muffle.frequency.value = 22000; this.muffle.Q.value = 0.5;
    // v68i no master compressor (SF2 has none; ours sat at −14 dB / 6:1 through a whole firefight, its auto make-up lifting the
    // quiet sounds ~6 dB): a fixed trim instead, the gunshots themselves brought down (GUN_TRIM) so a fight keeps its headroom.
    this.trim = ctx.createGain(); this.trim.gain.value = MIX_TRIM;
    this.probe = ctx.createAnalyser(); this.probe.fftSize = 2048; this.probeIn = ctx.createAnalyser(); this.probeIn.fftSize = 2048; this.probeOut = ctx.createAnalyser(); this.probeOut.fftSize = 2048; this.probeBuf = new Float32Array(2048);
    // v67m the hit / kill confirmations have their own way out (user 11-10: the hit sound got too quiet to hear). SF2 (UE3) has no
    // master compressor: the hit is simply played louder than the shot (HitNormal_cue 1.5–2.0 against an M4's Cue_WeaponFire
    // 0.81 × 1.4). A peak limiter at the very end keeps the sum from clipping (−1 dB; it only touches peaks, both buses alike).
    this.lim = ctx.createDynamicsCompressor(); this.lim.threshold.value = -1; this.lim.knee.value = 1; this.lim.ratio.value = 20; this.lim.attack.value = 0.002; this.lim.release.value = 0.1;
    this.fbMuffle = ctx.createBiquadFilter(); this.fbMuffle.type = 'lowpass'; this.fbMuffle.frequency.value = 22000; this.fbMuffle.Q.value = 0.5;
    this.fb = ctx.createGain(); this.fb.gain.value = this.volume; this.fb.connect(this.fbMuffle); this.fbMuffle.connect(this.lim);
    this.master.connect(this.muffle); this.muffle.connect(this.trim); this.trim.connect(this.lim); this.lim.connect(ctx.destination);
    this.trim.connect(this.probe); this.master.connect(this.probeIn); this.lim.connect(this.probeOut);
    this.dry = ctx.createGain(); this.dry.connect(this.master);
    // v68i your own gun has its own small compressor (only it): 0.8 s M4 tails at 13 shots/s stacked to +4 dBFS before the
    // limiter, which then ducked the whole world while you fired. Here only the burst's onsets are held down; Chrome adds make-up
    // gain to every DynamicsCompressor, OWN_K takes it back (a single shot comes out as without it).
    this.ownIn = ctx.createGain(); this.ownComp = ctx.createDynamicsCompressor(); this.ownOut = ctx.createGain(); this.ownOut.gain.value = OWN_K;
    this.ownComp.threshold.value = -14; this.ownComp.knee.value = 6; this.ownComp.ratio.value = 4; this.ownComp.attack.value = 0.001; this.ownComp.release.value = 0.15;
    this.ownIn.connect(this.ownComp); this.ownComp.connect(this.ownOut); this.ownOut.connect(this.dry);
    this.reverbIn = ctx.createGain(); this.convolver = ctx.createConvolver(); this.wet = ctx.createGain(); this.wet.gain.value = 1;
    this.reverbIn.connect(this.convolver); this.convolver.connect(this.wet); this.wet.connect(this.master);
    this.echoIn = ctx.createGain(); this.echoIn.gain.value = 1;
    this.echoTaps = [0, 1].map((i) => {
      const d = ctx.createDelay(1.5), lp = ctx.createBiquadFilter(), g = ctx.createGain();
      lp.type = 'lowpass'; lp.frequency.value = i ? 1100 : 1800; g.gain.value = 0;
      this.echoIn.connect(d); d.connect(lp); lp.connect(g); g.connect(this.master);
      return { d, g };
    });
    this.tinnG = ctx.createGain(); this.tinnG.gain.value = 0; this.tinn.connect(this.tinnG); this.tinnG.connect(this.trim);
    this.voiceList = [];
  }

  // Poisoned stages show up either as NaN at the output or (Chrome resets a bad biquad itself, the compressor then stays mute
  // for seconds) as silence while the bus input clearly carries sound — measured with an injected NaN sample in tools/_audiowd.mjs.
  _peak(an) { const a = this.probeBuf; an.getFloatTimeDomainData(a); let pk = 0; for (let i = 0; i < a.length; i++) { const v = a[i]; if (!Number.isFinite(v)) return Infinity; if (v > pk) pk = v; else if (-v > pk) pk = -v; } return pk; }
  // v68i also the very end (after the limiter — the hit-sound bus joins there, and it was never watched), and the clock: if the
  // context says 'running' but its time stops while the page is visible, the analysers keep returning their last block (it looks
  // like sound) — a new context is the only way back.
  _watchdog() {
    const ctx = this.ctx; if (!ctx) return;
    const wall = performance.now(), last = this.wdLast; this.wdLast = { wall, t: ctx.currentTime };
    if (ctx.state !== 'running' || document.hidden) { this.stallTicks = 0; return; }
    if (last && wall - last.wall > 300 && wall - last.wall < 3000) {
      const rate = (ctx.currentTime - last.t) / ((wall - last.wall) / 1000);
      this.stallTicks = rate < 0.04 ? (this.stallTicks || 0) + 1 : 0;
      if (this.stallTicks >= 3) { this.stallTicks = 0; this._restart('clock stopped'); return; }
      // v68j a clock running well under real time (the audio thread can't keep up: crackling, then near silence) — 8 ticks ≈ 4 s
      this.slowTicks = rate < 0.6 ? (this.slowTicks || 0) + 1 : 0;
      if (this.slowTicks >= 8) { this.slowTicks = 0; this._log('slow', rate.toFixed(2)); this._restart('clock slow'); return; }
    }
    const pre = this._peak(this.probe), out = this._peak(this.probeOut), inp = this.master.gain.value > 0.01 ? this._peak(this.probeIn) : 0;
    this.muteTicks = (pre < 1e-5 || out < 1e-5) && inp > 0.02 && Number.isFinite(inp) ? (this.muteTicks || 0) + 1 : 0;
    if (pre === Infinity || out === Infinity || this.muteTicks >= 2) {
      const why = pre === Infinity || out === Infinity ? 'non-finite' : 'mute';
      this.busResets++; this.muteTicks = 0; console.warn(`[audio] output bus ${why} — rebuilt`); this._log('bus', why);
      this._buildBus(); this.setAcoustics(this.acoustics);
    }
  }

  setVolume(v) { this.volume = v; if (this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02); if (this.fb) this.fb.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02); }

  setAcoustics(a) {
    this.acoustics = a;
    if (!this.ctx) return;
    this.convolver.buffer = this._makeImpulse(a.reverb, a.decay);
    const t = this.ctx.currentTime;
    this.echoTaps[0].d.delayTime.setValueAtTime(a.echoDelay[0], t); this.echoTaps[1].d.delayTime.setValueAtTime(a.echoDelay[1], t);
    this.echoTaps[0].g.gain.setValueAtTime(a.echo * 0.55, t); this.echoTaps[1].g.gain.setValueAtTime(a.echo * 0.32, t);
  }

  _makeNoise(sec) {
    const ctx = this.ctx, len = Math.floor(ctx.sampleRate * sec), buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  _makeImpulse(dur, decay) {
    const ctx = this.ctx, rate = ctx.sampleRate, len = Math.floor(rate * dur), buf = ctx.createBuffer(2, len, rate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const n = (Math.random() * 2 - 1) * Math.pow(1 - t, decay) * (i < rate * 0.005 ? 0 : 1);
        lp += (n - lp) * (0.25 + 0.7 * (1 - t)); // darker tail over time
        d[i] = lp;
      }
      for (let k = 0; k < 9; k++) {
        const at = Math.floor(rate * (0.009 + k * 0.013 + Math.random() * 0.008));
        if (at < len) d[at] += (Math.random() > 0.5 ? 1 : -1) * (0.7 - k * 0.06);
      }
    }
    return buf;
  }

  // Active bank voices, from their scheduled end times (does not depend on `onended` ever firing).
  _voices() { const now = this.ctx.currentTime; if (this.voiceList.some((v) => v.end <= now)) this.voiceList = this.voiceList.filter((v) => v.end > now); return this.voiceList.length; }
  // v68i the voice limit works like UE3's channel sort: when MIX.voices sounds already play, the one that is QUIETEST right now
  // (its loudness as started — gain × distance × occlusion — decaying once its first 0.15 s are over, so a tail counts for
  // little) gives way, fading out over 25 ms; if every playing one is louder than the newcomer, the newcomer is not played.
  // (v24 cut the OLDEST with a 10 ms fade — in a big fight 40 voices stayed full and every new sound clicked an old one off.)
  _admit(loud) {
    if (this._voices() < MIX.voices) return true;
    const now = this.ctx.currentTime; let qi = -1, ql = Infinity;
    for (let i = 0; i < this.voiceList.length; i++) { const v = this.voiceList[i], a = now - v.t0, l = a < 0.15 ? v.loud : v.loud * Math.exp(-(a - 0.15) / 0.35); if (l < ql) { ql = l; qi = i; } }
    if (!(loud > ql)) { this.dropped++; return false; }
    const v = this.voiceList.splice(qi, 1)[0];
    try { v.g.gain.cancelScheduledValues(now); v.g.gain.setValueAtTime(v.g.gain.value, now); v.g.gain.linearRampToValueAtTime(0, now + 0.025); v.src.stop(now + 0.04); } catch (e) { /* already stopped */ }
    this.dropped++; return true;
  }
  // v68i short synthesized one-shots (impacts, casings, kicks, steps, landings): not past maxD metres, at most MIX.sfx at once
  _sfx(pos, maxD, dur) {
    if (pos && maxD && this.listener.distanceTo(pos) > maxD) return false;
    const now = this.ctx.currentTime, l = this.sfxEnds;
    if (l.length >= MIX.sfx) { let j = 0; for (let i = 0; i < l.length; i++) if (l[i] > now) l[j++] = l[i]; l.length = j; if (j >= MIX.sfx) { this.sfxSkipped++; return false; } }
    l.push(now + dur); return true;
  }
  // v68i at most MIX.hrtf HRTF panners at once (a convolution each on the audio thread: 40 of them ≈ 15 % of a desktop core)
  _hrtfOk(dur) {
    const now = this.ctx.currentTime, l = this.hrtfEnds; let j = 0; for (let i = 0; i < l.length; i++) if (l[i] > now) l[j++] = l[i]; l.length = j;
    if (j >= MIX.hrtf) return false; l.push(now + dur); return true;
  }

  setListener(pos, fwd) {
    if (!this.ctx || !Number.isFinite(pos.x + pos.y + pos.z + fwd.x + fwd.y + fwd.z)) return; // a NaN reaching the graph silences the compressor for good
    this.listener.copy(pos);
    const l = this.ctx.listener, t = this.ctx.currentTime;
    const turn = Math.abs(fwd.y) < 0.995; // v24: looking straight up / down makes forward ∥ up (orientation undefined) → keep the last one
    if (l.positionX) {
      l.positionX.setValueAtTime(pos.x, t); l.positionY.setValueAtTime(pos.y, t); l.positionZ.setValueAtTime(pos.z, t);
      if (turn) { l.forwardX.setValueAtTime(fwd.x, t); l.forwardY.setValueAtTime(fwd.y, t); l.forwardZ.setValueAtTime(fwd.z, t); }
      if (!this.upSet) { this.upSet = true; l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0; } // constant: once, not 3 automation events per frame
    } else { l.setPosition(pos.x, pos.y, pos.z); if (turn) l.setOrientation(fwd.x, fwd.y, fwd.z, 0, 1, 0); }
  }

  // v23: HRTF (costly convolution per voice) only near the listener or when asked (footsteps); distant sources pan cheaply.
  // v68i and only MIX.hrtf at a time (dur = how long this one holds its slot).
  _panner(pos, ref = 4, roll = 1.1, hrtf = false, dur = 0.5) {
    if (!Number.isFinite(pos.x + pos.y + pos.z)) pos = this.listener;
    const p = this.ctx.createPanner();
    p.panningModel = (hrtf || this.listener.distanceTo(pos) < 14) && this._hrtfOk(dur) ? 'HRTF' : 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = ref; p.rolloffFactor = roll; p.maxDistance = 250;
    if (p.positionX) { p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z; } else p.setPosition(pos.x, pos.y, pos.z);
    return p;
  }

  // Generic output bus for live-synth SFX.
  // (v68j its sounds are all short: the bus unplugs itself after `life` s)
  _bus(pos, send = 0.3, ref = 4, lowpass = 0, roll = 1.1, hrtf = false, life = 6) {
    const g = this.ctx.createGain(), nodes = [g];
    let node = g;
    if (lowpass) { const f = this._filter('lowpass', lowpass, 0.7); node.connect(f); node = f; nodes.push(f); }
    if (pos) { const p = this._panner(pos, ref, roll, hrtf); node.connect(p); node = p; nodes.push(p); }
    node.connect(this.dry);
    if (send > 0) { const s = this.ctx.createGain(); s.gain.value = send * this.acoustics.wet * 2.6; node.connect(s); s.connect(this.reverbIn); nodes.push(s); }
    this._drop(nodes, life);
    return g;
  }
  _drop(nodes, life) { setTimeout(() => { for (const n of nodes) n.disconnect(); }, life * 1000); }

  // Pre-rendered layered bank playback with distance modelling.
  playBank(name, pos = null, o = {}) {
    if (!this.ctx || !AudioEngine.banksReady) return;
    const bank = AudioEngine.banks[name];
    if (bank) this._playBuf(bank, pos, o);
  }
  // o.att = an SF2 attenuation ({min, max, lpMin, lpMax} m: the UE log curve and its low-pass) instead of the panner's inverse
  // distance; o.occl = behind a wall (muffled, quieter); o.prio scales the loudness the voice limit ranks it by.
  _playBuf(bank, pos = null, o = {}) {
    const ctx = this.ctx, t = ctx.currentTime, d = pos ? this.listener.distanceTo(pos) : 0;
    const att = pos && o.att ? attLog(d, o.att) : 1, ref = o.ref || 6, roll = o.att ? 0 : o.roll ?? 1.0;
    const gain = (o.gain ?? 1) * att * (o.occl ? 0.55 : 1); if (gain < 0.002) return;
    const loud = gain * (pos && !o.att ? ref / (ref + roll * Math.max(0, d - ref)) : 1) * (o.prio || 1); if (!this._admit(loud)) return;
    const buf = pick(bank), src = ctx.createBufferSource(); src.buffer = buf; src.playbackRate.value = rand(0.965, 1.035) * (o.rate || 1);
    const g = ctx.createGain(); g.gain.value = gain;
    src.connect(g);
    const chain = [g]; let node = g, delay = 0, send = this.acoustics.wet * (o.send ?? 1), echo = this.acoustics.echo * 0.8 * (o.echo ?? 1);
    const dur = buf.duration / src.playbackRate.value;
    if (pos) {
      let f = o.att ? (d <= o.att.lpMin ? 20000 : 20000 * Math.exp(-2.4 * (d - o.att.lpMin) / (o.att.lpMax - o.att.lpMin))) : clamp(20000 * Math.exp(-d / (o.lpDist || 42)), o.lpMin || 1200, 20000);
      if (o.occl) f = Math.min(f, 1000);
      if (f < 19000) { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = f; node.connect(lp); node = lp; chain.push(lp); }
      const pn = this._panner(pos, ref, roll, false, Math.min(dur, 1.5)); node.connect(pn); node = pn; chain.push(pn);
      send *= 1 + clamp(d / 45, 0, 1.4); echo *= 1 + clamp(d / 60, 0, 1.0);
      if (d > 18) delay = Math.min(d / 343, 0.3);
    }
    node.connect(o.chain ? this.ownIn : this.dry);
    if (send > 0.002) { const s = ctx.createGain(); s.gain.value = send; node.connect(s); s.connect(this.reverbIn); chain.push(s); }
    if (echo > 0.002) { const e = ctx.createGain(); e.gain.value = echo; node.connect(e); e.connect(this.echoIn); chain.push(e); }
    src.start(t + delay); unplug(src, ...chain);
    const v = { src, g, t0: t + delay, end: t + delay + dur, loud }; this.voiceList.push(v);
    if (o.chain) { // v68i a gun's own successive shots: older tails make room (fade 80 ms) once MIX.chain newer ones play
      const c = this.chain ||= []; for (let i = c.length - 1; i >= 0; i--) if (c[i].end <= t) c.splice(i, 1);
      c.push(v); while (c.length > MIX.chain) { const old = c.shift(); try { old.g.gain.cancelScheduledValues(t); old.g.gain.setValueAtTime(old.g.gain.value, t); old.g.gain.linearRampToValueAtTime(0, t + 0.08); old.src.stop(t + 0.1); old.end = t + 0.1; } catch (e) { /* already stopped */ } }
    }
  }

  // v34: near shots (own + within 30 m) = the procedural banks (deep, dry, punchy — the user preferred them to the CC0 recordings,
  // which sounded thin) plus a live sub-bass kick; beyond 30 m the far-perspective recording (its natural echo is the point there).
  // Room reverb / echo scale with distance: up close it is almost dry.
  // v68i SF2's rules for everybody else's shot (pos): the log fade to silence at 40 m with its low-pass from 28 m (SHOT_ATT),
  // 1/1.4 of your own shot's level, muffled through walls (this.occluder, set by the match: true when a wall is in between),
  // and ranked under your own in the voice limit. Your own shot (no pos) always plays.
  gunshot(sound, pos = null, rate = 1, sf2 = null) {
    if (!this.ctx) return;
    const d = pos ? this.listener.distanceTo(pos) : 0; if (pos && d >= SHOT_ATT.max) return;
    const occl = !!(pos && d > 3 && this.occluder && this.occluder(pos)), lv = GUN_TRIM * (pos ? SHOT_OTHER : 1);
    const base = pos ? { att: SHOT_ATT, occl, prio: 1 } : { prio: 4, chain: true };
    // v61 a gun with SF2's own recordings (def.sf2): its fire takes up close, its _T takes past 30 m
    const own = sf2 && AudioEngine.samplesReady && this._s(`sf2_${sf2}_fire`);
    if (own) {
      const far = d > 30 && this._s(`sf2_${sf2}_far`), wet = clamp(d / 30, 0, 1);
      this._playBuf(far || own, pos, far ? { ...base, gain: 1.23 * lv, rate, send: 0.75 } : { ...base, gain: lv, rate, send: 0.08 + wet * 0.5, echo: 0.1 + wet * 0.6 });
      return;
    }
    const fs = this._s('gunfar_' + sound) ? sound : GUN_FAR[sound] || sound; // v47 own-voice guns borrow a far recording
    const far = d > 30 && AudioEngine.samplesReady ? this._s('gunfar_' + fs) : null;
    if (far) { this._playBuf(far, pos, { ...base, gain: 1.23 * lv, rate: (AudioEngine.sampleRate[fs] || 1) * rate, send: 0.75 }); return; }
    const wet = clamp(d / 30, 0, 1);
    this.playBank(sound, pos, { ...base, gain: lv * BANK_K, rate, send: 0.12 + wet * 0.6, echo: 0.15 + wet * 0.7 });
    const k = GUN_KICK[sound], a = pos ? attLog(d, SHOT_ATT) : 1; if (k && a > 0.3 && !occl) this._kick(pos, k * GUN_TRIM * (pos ? 0.7 * a : 1));
  }
  // sub-bass kick under a close shot: felt more than heard (55 → 32 Hz sine, saturated)
  _kick(pos, g) {
    if (!this._sfx(null, 0, 0.45)) return;
    const ctx = this.ctx, t = ctx.currentTime + 0.002, out = pos ? this._bus(pos, 0, 6, 0, 0.9) : this.dry;
    const o = ctx.createOscillator(), e = ctx.createGain(); o.type = 'sine';
    o.frequency.setValueAtTime(72, t); o.frequency.exponentialRampToValueAtTime(34, t + 0.11);
    e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(0.55 * g, t + 0.003); e.gain.setTargetAtTime(0, t + 0.02, 0.05 + g * 0.03);
    o.connect(e); e.connect(out); o.start(t); o.stop(t + 0.45); unplug(o, e);
  }

  // Explosions carry across the whole map: large refDistance + an extra sub-bass rumble that barely attenuates.
  explosion(kind, pos) {
    const o = { gain: (kind === 'flash' ? 1.5 : 2.0) * GUN_TRIM * BLAST_K, ref: kind === 'flash' ? 14 : 26, roll: 0.8, send: 0.9, lpDist: 90, lpMin: 500, prio: 3 }, rec = this.ctx && this._s(kind === 'flash' ? 'sf2_flash' : 'sf2_he');
    if (rec) this._playBuf(rec, pos, Object.assign(o, { gain: (kind === 'flash' ? 1.4 : 1.8) * GUN_TRIM * BLAST_K })); // v64e SF2's own M67 / M84 explosions
    else this.playBank(kind === 'flash' ? 'flash' : 'he', pos, o);
    if (!this.ctx || kind === 'flash') return;
    const d = this.listener.distanceTo(pos), t = this.ctx.currentTime + Math.min(d / 343, 0.4), out = this._bus(pos, 0.2, 60);
    this._osc('sine', t, 62, 26, 1.3, out, 0.9 * GUN_TRIM, 0.004); this._nb(t, out, 'lowpass', 180, 0.7, 0.8 * GUN_TRIM, 0.01, 1.1);
  }

  // Flashbang / blast deafening: tinnitus tone + master low-pass that slowly recovers.
  deafen(strength, dur) {
    if (!this.ctx || strength <= 0.02) return;
    const t = this.ctx.currentTime, g = this.tinnG.gain;
    for (const f of [this.muffle.frequency, this.fbMuffle.frequency]) { f.cancelScheduledValues(t); f.setValueAtTime(Math.max(380, 3000 * (1 - strength)), t); f.setTargetAtTime(22000, t + dur * 0.5, dur * 0.35); }
    g.cancelScheduledValues(t); g.setValueAtTime(0.0001, t); g.linearRampToValueAtTime(0.09 * strength, t + 0.05); g.setTargetAtTime(0, t + dur * 0.4, dur * 0.3);
  }

  _env(param, t, peak, attack, decay) {
    param.setValueAtTime(0.0001, t); param.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + attack);
    param.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }
  _noiseSrc(t, dur, rate = 1) { const s = this.ctx.createBufferSource(); s.buffer = this.noise; s.playbackRate.value = rate; s.start(t, Math.random() * 2, dur + 0.05); return s; }
  _filter(type, freq, q = 0.7) { const f = this.ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; return f; }
  // v67o original match music, synthesized here (user 11-18 A — not SF2's tracks): 'start' (the countdown: a pulse under a rising
  // minor figure), 'win' (a major fanfare), 'lose' (a falling minor line). Played the way SF2 plays its match cues: the end ones
  // fade in over 0.5 s, hold 7 s and fade out over 2 s. One piece at a time.
  music(kind) {
    if (!this.ctx) return;
    if (this.musicOut) { const g = this.musicOut.gain, t0 = this.ctx.currentTime; g.cancelScheduledValues(t0); g.setTargetAtTime(0, t0, 0.15); this._drop([this.musicOut], 1.5); }
    const ctx = this.ctx, t = ctx.currentTime + 0.05, out = this.musicOut = ctx.createGain(), mf = (n) => 440 * Math.pow(2, (n - 69) / 12);
    out.connect(this.dry); out.gain.setValueAtTime(0, t); out.gain.linearRampToValueAtTime(0.32, t + 0.5);
    const len = kind === 'start' ? 8 : 7.5; this._drop([out], len + 1); out.gain.setValueAtTime(0.32, t + len - 2); out.gain.linearRampToValueAtTime(0, t + len);
    const note = (n, at, dur, type = 'triangle', peak = 0.5) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = type; o.frequency.value = mf(n);
      g.gain.setValueAtTime(0, t + at); g.gain.linearRampToValueAtTime(peak, t + at + 0.02); g.gain.setTargetAtTime(0, t + at + dur * 0.6, dur * 0.25); o.connect(g); g.connect(out); o.start(t + at); o.stop(t + at + dur + 0.6); unplug(o, g); };
    const drum = (at, f = 70, peak = 0.9) => this._osc('sine', t + at, f * 1.8, f, 0.18, out, peak, 0.002);
    const pad = (ns, at, dur) => { for (const n of ns) { note(n, at, dur, 'sawtooth', 0.05); note(n + 0.08, at, dur, 'sawtooth', 0.05); } };
    if (kind === 'start') { // D minor, 96 bpm: a steady pulse, the figure climbing, a held chord
      const b = 60 / 96; for (let i = 0; i < 12; i++) drum(i * b, 62, i % 4 === 0 ? 1 : 0.55);
      [[62, 0], [65, 1], [69, 2], [67, 3], [65, 4], [69, 5], [72, 6], [74, 7]].forEach(([n, k]) => note(n, k * b, b * 0.9, 'square', 0.12));
      pad([50, 57, 62], 0, 4 * b); pad([48, 55, 60], 4 * b, 4 * b); pad([50, 57, 62, 65], 8 * b, 5 * b);
    } else if (kind === 'win') { // C major: a rising arpeggio answered by a held tonic chord
      const b = 60 / 120; [[60, 0], [64, 0.5], [67, 1], [72, 1.5], [67, 2.5], [72, 3], [76, 3.5]].forEach(([n, k]) => note(n, k * b, b * 0.8, 'square', 0.14));
      note(79, 4 * b, b * 6, 'square', 0.14); pad([48, 55, 60, 64], 0, 4 * b); pad([53, 57, 60, 65], 2.5 * b, 2 * b); pad([48, 55, 60, 64, 67], 4 * b, 7 * b);
      for (const k of [0, 1, 2, 3, 4]) drum(k * b, 80, 0.8);
    } else { // A minor: a falling line over a slow, low chord
      const b = 60 / 72; [[76, 0], [74, 1], [72, 2], [71, 3], [69, 4]].forEach(([n, k]) => note(n, k * b, b * 0.95, 'triangle', 0.2));
      pad([45, 52, 57, 60], 0, 3 * b); pad([41, 48, 53, 57], 3 * b, 4 * b); drum(0, 55, 0.7); drum(3 * b, 50, 0.7);
    }
  }
  _osc(type, t, f0, f1, dur, out, peak, attack = 0.002) {
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), t + dur);
    this._env(g.gain, t, peak, attack, dur); o.connect(g); g.connect(out); o.start(t); o.stop(t + attack + dur + 0.05); unplug(o, g);
    return o;
  }
  _nb(t, out, type, freq, q, peak, attack, decay, rate = 1) {
    const s = this._noiseSrc(t, attack + decay, rate), f = this._filter(type, freq, q), g = this.ctx.createGain();
    this._env(g.gain, t, peak, attack, decay); s.connect(f); f.connect(g); g.connect(out); unplug(s, f, g);
    return f;
  }

  // COD-style hit confirmation — dry, crisp and WIDE: every layer is doubled into a left and a right voice
  // (slightly detuned and 4 ms apart) so the tick / ding sits across the whole stereo field.
  // v38 hit confirm — the sound is chosen in ESC → 設定 → 命中音效 (temporary audition list, HIT_SOUNDS). The killing hit is the
  // same sound a little louder (no "kill success" jingle); headshots add a short bone crack.
  hit(kind) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime, out = ctx.createGain(); out.gain.value = 0.7; out.connect(this.dry); this._drop([out], 4);
    if (kind === 'shield') { this._osc('sine', t, 1200, 1800, 0.12, out, 0.16); this._osc('sine', t, 2400, 3000, 0.1, out, 0.07); return; }
    // v58 damage models: Apex shield hit (dry plastic tick), shield break (glassy crack), Evo level up; SF2 helmet knocked off (ping)
    if (kind === 'armor') { this._nb(t, out, 'bandpass', 3400, 2, 0.32, 0.0005, 0.02); this._osc('triangle', t, 2200, 1900, 0.035, out, 0.18, 0.0008); return; }
    if (kind === 'break') { this._nb(t, out, 'highpass', 3000, 0.8, 0.5, 0.0005, 0.09); for (let i = 0; i < 4; i++) this._osc('sine', t + i * 0.018, 3200 + i * 700, 2600 + i * 500, 0.06, out, 0.12, 0.0005); this._osc('sine', t, 180, 70, 0.12, out, 0.35, 0.001); return; }
    if (kind === 'evo') { [660, 880, 1320].forEach((f, i) => this._osc('triangle', t + i * 0.07, f, f, 0.16, out, 0.16, 0.004)); return; }
    if (kind === 'helmet') { this._hit_ping(t, out, 1.1); this._osc('sine', t, 260, 120, 0.06, out, 0.25, 0.001); return; }
    const S2 = HIT_SOUNDS[Settings.data.hitSound] && HIT_SOUNDS[Settings.data.hitSound].sf2 && this._s('sf2_hit');
    if (S2) { // v64e SF2: bullet_hit_2d_03 (its cue: volume 1.5–2); the killing hit is HitDead_cue (Bullet_flesh_0x at pitch 0.8) and kill3_New
      // v67m at SF2's own levels against the shot (SF2_FB_K: our close shot 0.95 ≙ an M4's 1.13), on the feedback bus (see _buildBus)
      const fo = this.ctx.createGain(); fo.gain.value = SF2_FB_K; fo.connect(this.fb); this._drop([fo], 4);
      if (kind === 'kill') { const d = this._s('sf2_hitdead'), k = !this._s('kfb_default') && this._s('sf2_kill'); if (d) this._one(pick(d), fo, 1.0, 0.8); if (k) this._one(pick(k), fo, 1.0); } // (the kill's own sound: killFeedback)
      else this._one(this._hitHead(S2[0]), fo, 1.5 + Math.random() * 0.5, 0.98 + Math.random() * 0.04);
      return;
    }
    const H = HIT_SOUNDS[Settings.data.hitSound] || HIT_SOUNDS.flesh, k = (kind === 'kill' ? 1.2 : kind === 'head' ? 1.1 : 1) * (H.gain || 1);
    let played = false;
    for (const [grp, g] of H.s || []) { const l = this._s(grp); if (l) { this._one(pick(l), out, g * k, 0.94 + Math.random() * 0.12); played = true; } }
    if (H.headS && kind === 'head') { const l = this._s(H.headS); if (l) this._one(l[0], out, 1.0, 0.96 + Math.random() * 0.08); }
    if (H.killS && kind === 'kill') { const l = this._s(H.killS); if (l) this._one(pick(l), out, 0.8, 0.95 + Math.random() * 0.1); }
    if (H.synth || (!played && H.s)) this['_hit_' + (H.synth || 'juice')](t, out, k);
    if (kind === 'head' && H.key !== 'none') { this._nb(t, out, 'highpass', 5200, 0.9, 0.24, 0.0003, 0.006); this._osc('triangle', t, 1300, 700, 0.028, out, 0.14, 0.0005); }
  }
  // v64m SF2's kill sound (SFKillMessage.GetKillFeedBackSound): hud_kill_<tier> by the kill's strongest message — default (a plain
  // kill), normal (瞬間秒殺 / 遠射高手 / 同歸於盡), special (爆頭 / 無處可藏 / 背後突襲 / 復仇 / 刀 / 手榴彈), rare (最後一擊 / 首殺 / 捲土重來),
  // continuous (2 連殺 and up). Only with the 'SF2 原版' hit sound, like the hit itself.
  killFeedback(tier) {
    if (!this.ctx || !(HIT_SOUNDS[Settings.data.hitSound] && HIT_SOUNDS[Settings.data.hitSound].sf2)) return;
    const l = this._s('kfb_' + tier) || this._s('kfb_default'); if (!l) return;
    const out = this.ctx.createGain(); out.gain.value = SF2_FB_K; out.connect(this.fb || this.dry); this._one(l[0], out, 1.0); this._drop([out], l[0].duration + 1); // (v67m the feedback bus, SF2's level: the wave as it is)
  }
  // v67n SF2's kill announcer (SFKillVoice: one line per kill, the kill's strongest message — the emblems are in that order) and its
  // UX cues: the in-game challenge pop-up (Cue_Challenge_InGamePopUp, volume 2.0) and the level-up (Cue_HUDLevelUp). On the
  // feedback bus at SF2's levels; the announcer follows the 'SF2 原版' hit sound like the kill sound does.
  announceKill(emblems) {
    if (!this.ctx || Settings.data.announcer === false || !(HIT_SOUNDS[Settings.data.hitSound] && HIT_SOUNDS[Settings.data.hitSound].sf2)) return;
    const V = { double: 'doublekill', multi: 'multikill', specialist: 'specialist', specialforce: 'specialforce', first: 'firstkill', lastshot: 'lastoneshot', welcome: 'welcomeback',
      revenge: 'revenge', headshot: 'headshot', wall: 'wallshot', pierce: 'piercingshot', grenade: 'grenadekill', slash: 'slash', knife: 'knifekill' };
    for (const e of emblems) { const l = V[e] && this._s('annc_' + V[e]); if (l) { this._ux(l[0], 1.0, 0.12); return; } }
  }
  uxCue(k) { const l = this._s(k === 'challenge' ? 'ui_challenge' : 'ui_levelup'); if (l) this._ux(l[0], k === 'challenge' ? 2.0 : 1.0); }
  _ux(buf, vol, delay = 0) { const o = this.ctx.createGain(); o.gain.value = SF2_FB_K; o.connect(this.fb || this.dry); this._one(buf, o, vol, 1, delay); this._drop([o], buf.duration + delay + 1); }
  // v64g bullet_hit_2d_03 carries a second sound after the hit (user 10-28: a man's odd laugh, from 0.40 s): only its first 0.37 s,
  // faded out over the last 25 ms (its RMS: the hit 0.04–0.36 s, down to −36 dB at 0.38, the other sound rising again at 0.40)
  _hitHead(buf) {
    if (this._hitCut && this._hitCut.src === buf) return this._hitCut.buf;
    const n = Math.min(buf.length, Math.round(buf.sampleRate * 0.37)), f = Math.round(buf.sampleRate * 0.025), out = this.ctx.createBuffer(buf.numberOfChannels, n, buf.sampleRate);
    for (let c = 0; c < buf.numberOfChannels; c++) { const a = buf.getChannelData(c), b = out.getChannelData(c); for (let i = 0; i < n; i++) b[i] = a[i] * Math.min(1, (n - i) / f); }
    this._hitCut = { src: buf, buf: out }; return out;
  }
  _hit_juice(t, out, k) { // v36 synthesized wet hit
    this._osc('sine', t, 170, 55, 0.08, out, 0.5 * k, 0.001);
    const sp = this._nb(t, out, 'bandpass', 1900, 1.3, 0.42 * k, 0.001, 0.055); sp.frequency.setValueAtTime(2100, t); sp.frequency.exponentialRampToValueAtTime(520, t + 0.07);
    for (let i = 0; i < 3; i++) this._nb(t + 0.014 + i * 0.012, out, 'bandpass', 650 + Math.random() * 1100, 7, 0.18 * k, 0.0008, 0.014);
    this._nb(t, out, 'highpass', 2800, 0.7, 0.22, 0.0004, 0.007);
  }
  _hit_cod(t, out, k) { // v8–v35 crisp tick
    this._nb(t, out, 'highpass', 4200, 0.7, 0.3 * k, 0.0005, 0.012); this._osc('triangle', t, 1850, 1500, 0.045, out, 0.26 * k, 0.001);
  }
  _hit_thud(t, out, k) { // dull body thump
    this._osc('sine', t, 120, 45, 0.11, out, 0.75 * k, 0.001); this._nb(t, out, 'lowpass', 700, 0.8, 0.45 * k, 0.001, 0.04);
  }
  _hit_ping(t, out, k) { // helmet-style metallic ping
    [[2650, 0.3, 0.26], [3980, 0.16, 0.18], [5310, 0.07, 0.1]].forEach(([f, pk, d]) => this._osc('sine', t, f, f * 0.99, d, out, pk * k, 0.001));
  }
  _hit_none() {}






  // v38 EMBLEM WHOOSH (user: like a YouTube edit transition — whoosh / caption slide / scene swipe, not a medal): filtered noise
  // swept up then down while it pans across the stereo field, with a soft low body; multi-kill tiers are longer and brighter,
  // 5 = a short high caption swipe (lucky bonus)
  emblem(tier = 0) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + 0.005, dur = tier === 5 ? 0.18 : 0.26 + tier * 0.03, out = ctx.createGain(); out.gain.value = 0.5; out.connect(this.dry); this._drop([out], 2);
    const layer = (f0, f1, f2, q, peak, panFrom, panTo, len) => {
      const src = this._noiseSrc(t, len), bp = ctx.createBiquadFilter(), g = ctx.createGain(), pn = ctx.createStereoPanner();
      bp.type = 'bandpass'; bp.Q.value = q;
      bp.frequency.setValueAtTime(f0, t); bp.frequency.exponentialRampToValueAtTime(f1, t + len * 0.6); bp.frequency.exponentialRampToValueAtTime(f2, t + len);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + len * 0.55); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      pn.pan.setValueAtTime(panFrom, t); pn.pan.linearRampToValueAtTime(panTo, t + len);
      src.connect(bp); bp.connect(g); g.connect(pn); pn.connect(out); unplug(src, bp, g, pn);
    };
    const bright = 1 + tier * 0.12;
    if (tier === 5) { layer(1800, 6500, 3000, 2.2, 0.5, -0.7, 0.7, dur); return; } // caption swipe
    layer(350, 2600 * bright, 900, 1.4, 0.55, -0.8, 0.8, dur);   // main whoosh
    layer(2000, 7000 * bright, 3500, 3, 0.18, -0.5, 0.6, dur * 0.85); // air on top
    const o = ctx.createOscillator(), og = ctx.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(90, t + dur * 0.4); o.frequency.exponentialRampToValueAtTime(45, t + dur + 0.15);
    og.gain.setValueAtTime(0, t + dur * 0.4); og.gain.linearRampToValueAtTime(0.25 + tier * 0.04, t + dur * 0.55); og.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.2);
    o.connect(og); og.connect(out); o.start(t + dur * 0.4); o.stop(t + dur + 0.25); unplug(o, og); // soft low "landing" under the whoosh
  }


  // Footsteps: dry, strictly positional (HRTF + inverse distance); o.pitch = per-soldier timbre, o.occluded = heard through a wall.
  footstep(pos, surface = 'concrete', loud = 1, o = {}) {
    if (!this.ctx || !this._sfx(pos, 45, 0.3)) return;
    const t = this.ctx.currentTime, k = o.pitch || 1, out = this._bus(pos, 0.03, 3, o.occluded ? 720 : 0, 1.1, true);
    if (o.occluded) loud *= 0.6;
    // v66o SF2's own steps (user 11-01): per surface the walk / run step (Cue_Run_*) or, sprinting, the dash step (Cue_Dash_*) — o.dash;
    // the cloth / gear rustle stays (SF2 plays its rustle with every step too). The ladder keeps its own.
    const sf2 = surface !== 'ladder' && (this._s('sf2step_' + surface + (o.dash ? '_dash' : '')) || this._s('sf2step_concrete' + (o.dash ? '_dash' : '')));
    const rec = sf2 || this._s('step_' + surface) || this._s('step_concrete');
    if (rec) { // v33: recorded step + cloth rustle on every step, the gear rattles when running (within earshot only)
      this._one(pick(rec), out, 0.85 * loud, k * (0.94 + Math.random() * 0.12));
      if (!pos || this.listener.distanceTo(pos) < 12) {
        const c = this._s('cloth'), g = this._s('gear'), run = o.dash ?? loud > 0.65;
        if (c) this._one(pick(c), out, (run ? 0.3 : 0.18) * loud, 0.9 + Math.random() * 0.25, 0.01);
        if (g && run && Math.random() < 0.45) this._one(pick(g), out, 0.16 * loud, 0.9 + Math.random() * 0.2, 0.02 + Math.random() * 0.06);
      }
      return;
    }
    const rand = (a, b) => (a + Math.random() * (b - a)) * k;
    switch (surface) {
      case 'metal': this._nb(t, out, 'bandpass', rand(1800, 2400), 5, 0.35 * loud, 0.002, 0.09); this._osc('triangle', t, rand(420, 520), 300, 0.12, out, 0.12 * loud); break;
      case 'wood': this._nb(t, out, 'bandpass', rand(500, 700), 2, 0.4 * loud, 0.002, 0.06); this._osc('sine', t, 180, 110, 0.06, out, 0.25 * loud); break;
      case 'sand': this._nb(t, out, 'bandpass', rand(1400, 2200), 0.8, 0.3 * loud, 0.01, 0.08); break;
      case 'snow': this._nb(t, out, 'bandpass', rand(900, 1500), 1.1, 0.34 * loud, 0.015, 0.1); this._nb(t + 0.03, out, 'highpass', 3000, 0.7, 0.08 * loud, 0.01, 0.05); break;
      case 'carpet': this._nb(t, out, 'lowpass', 500, 0.7, 0.3 * loud, 0.006, 0.05); break;
      case 'grass': this._nb(t, out, 'bandpass', rand(1600, 2600), 0.6, 0.22 * loud, 0.012, 0.09); this._nb(t, out, 'lowpass', 380, 0.7, 0.25 * loud, 0.004, 0.05); break;
      case 'ladder': this._nb(t, out, 'bandpass', rand(1100, 1500), 6, 0.4 * loud, 0.001, 0.07); this._osc('triangle', t, rand(300, 360), 240, 0.16, out, 0.16 * loud); break;
      default: this._nb(t, out, 'bandpass', rand(700, 1100), 1.4, 0.38 * loud, 0.003, 0.05); this._osc('sine', t, 120, 70, 0.05, out, 0.22 * loud);
    }
  }

  // v66o SF2's sprint breathing (SFPawnFX.PlayFootStepSound): the local player's own, unspatialised, at a step once sprinting > 3 s
  breath(vol) {
    if (!this.ctx || vol <= 0.01) return;
    const b = this._s('sf2_breath'); if (!b) return;
    const buf = pick(b); this._one(buf, this._bus(null, 0, 1, 0, 1.1, false, buf.duration + 1), 0.55 * vol, 0.97 + Math.random() * 0.06);
  }

  land(pos, surface, strength) {
    if (!this.ctx || !this._sfx(pos, 45, 0.3)) return;
    const t = this.ctx.currentTime, out = this._bus(pos, 0.15, 3), s = clamp(strength, 0.3, 1.4);
    const sl = this._s('sf2land_' + surface) || this._s('sf2land_concrete'); // v66o SF2's own landing (Cue_Land_*)
    const rec = this._s('step_' + surface) || this._s('step_concrete'), c = this._s('cloth');
    if (sl) { this._one(pick(sl), out, 0.95 * s, 1); if (c) this._one(pick(c), out, 0.3 * s, 0.85); }
    else if (rec) { this._one(pick(rec), out, 0.9 * s, 0.8); this._one(pick(rec), out, 0.5 * s, 0.9, 0.035); if (c) this._one(pick(c), out, 0.3 * s, 0.85); }
    this._nb(t, out, 'lowpass', surface === 'metal' ? 1500 : 700, 0.8, 0.5 * s, 0.003, 0.12);
    this._osc('sine', t, 110, 50, 0.12, out, 0.5 * s);
    if (surface === 'metal') this._nb(t, out, 'bandpass', 2200, 6, 0.3 * s, 0.002, 0.25);
  }

  mech(type, pos = null, sf2 = null) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, out = this._bus(pos, 0.06, 2);
    const own = sf2 && this._s(`sf2_${sf2}_${type.replace(/_p$|_rifle$|_pistol$/, '')}`); // v61 the gun's own SF2 recording (magout / magin / charge / draw)
    if (own) { this._one(pick(own), out, 0.8 * MECH_K, 0.98 + Math.random() * 0.04); return; }
    const R = MECH_REC[type], rec = R && this._s(R[0]);
    if (rec) { this._one(pick(rec), out, R[1] * MECH_K, R[2] * (0.96 + Math.random() * 0.08)); return; } // v54 real recording first
    if (type.endsWith('_p')) type = type.slice(0, -2);
    const click = (dt, f, q, pk, dec) => this._nb(t + dt, out, 'bandpass', f, q, pk, 0.001, dec);
    switch (type) {
      case 'magout': // release button → magazine slides out of the well
        click(0, 3400, 9, 0.28, 0.012); this._nb(t + 0.025, out, 'bandpass', 1500, 1.6, 0.26, 0.004, 0.07); click(0.1, 800, 2, 0.3, 0.05); break;
      case 'magin': // scrape into the well → hard seat
        this._nb(t, out, 'bandpass', 2000, 2, 0.24, 0.004, 0.05); click(0.07, 1150, 3, 0.75, 0.03); click(0.075, 3000, 6, 0.3, 0.015); this._osc('sine', t + 0.07, 250, 130, 0.06, out, 0.32); break;
      case 'charge': // pull the handle back (spring) → let it slam home
        click(0, 2300, 5, 0.45, 0.025); this._nb(t + 0.01, out, 'bandpass', 3400, 9, 0.14, 0.01, 0.07); click(0.12, 1500, 3, 0.8, 0.03); this._osc('sine', t + 0.12, 210, 105, 0.07, out, 0.3); break;
      case 'slide': click(0, 2900, 6, 0.45, 0.02); this._nb(t + 0.01, out, 'bandpass', 3600, 8, 0.12, 0.01, 0.05); click(0.08, 1900, 4, 0.7, 0.025); this._osc('sine', t + 0.08, 260, 150, 0.05, out, 0.22); break;
      case 'boltback': click(0, 1300, 3, 0.45, 0.04); click(0.05, 2400, 6, 0.3, 0.03); break;
      case 'boltfwd': click(0, 2100, 4, 0.5, 0.03); click(0.06, 1500, 5, 0.45, 0.035); break;
      case 'dry': this._osc('square', t, 3200, 2800, 0.015, out, 0.12); click(0, 3500, 8, 0.3, 0.02); break;
      case 'draw': { this._nb(t, out, 'bandpass', 1200, 1, 0.12, 0.02, 0.08); click(0.06, 2400, 6, 0.2, 0.02); const c = this._s('cloth'); if (c) this._one(pick(c), out, 0.22, 1.05); break; }
      // v34: each kind of item has its own switch sound (mouse wheel / number keys)
      case 'draw_rifle': click(0, 1100, 2, 0.4, 0.04); click(0.05, 2600, 6, 0.35, 0.02); this._osc('sine', t + 0.05, 230, 120, 0.06, out, 0.25); click(0.14, 1700, 4, 0.45, 0.03); break;
      case 'draw_pistol': this._nb(t, out, 'bandpass', 900, 1.2, 0.18, 0.02, 0.07); click(0.08, 3200, 8, 0.35, 0.015); break;
      case 'draw_knife': { const f = this._nb(t, out, 'bandpass', 3000, 6, 0.3, 0.01, 0.16); f.frequency.setValueAtTime(2500, t); f.frequency.exponentialRampToValueAtTime(7000, t + 0.16); this._osc('sine', t + 0.02, 6200, 6100, 0.3, out, 0.05); break; }
      case 'draw_grenade': click(0, 3800, 9, 0.25, 0.015); this._osc('sine', t + 0.01, 4700, 4600, 0.18, out, 0.07); click(0.07, 2900, 7, 0.2, 0.015); break;
      case 'zoom': { // v33: raising the gun to the eye — sleeve rustle + the stock touching the shoulder
        const c = this._s('cloth'), m = this._s('metalclick');
        if (c) { this._one(pick(c), out, 0.2, 1.15 + Math.random() * 0.15); if (m) this._one(m[0], out, 0.07, 1.5, 0.05); } else click(0, 3000, 6, 0.12, 0.02);
        break;
      }
      case 'pin': click(0, 3600, 7, 0.35, 0.02); this._osc('sine', t + 0.02, 5200, 4800, 0.12, out, 0.08); click(0.12, 2500, 5, 0.25, 0.03); break;
      case 'pump': click(0, 900, 2, 0.5, 0.05); this._nb(t + 0.02, out, 'bandpass', 1800, 1.5, 0.25, 0.01, 0.08); click(0.17, 1300, 3, 0.65, 0.04); this._osc('sine', t + 0.17, 220, 120, 0.07, out, 0.3); break;
      case 'shell': click(0, 2400, 5, 0.3, 0.02); click(0.05, 700, 2, 0.45, 0.04); this._osc('sine', t + 0.05, 180, 110, 0.05, out, 0.25); break;
      case 'boxopen': click(0, 1900, 4, 0.4, 0.03); click(0.06, 1200, 3, 0.35, 0.05); break;
      case 'boxclose': click(0, 1500, 4, 0.55, 0.03); this._osc('sine', t, 260, 140, 0.06, out, 0.25); break;
      case 'queue': this._osc('sine', t, 1300, 1300, 0.05, out, 0.1); this._osc('sine', t + 0.06, 1750, 1750, 0.07, out, 0.1); break;
      case 'throw': { const f = this._nb(t, out, 'bandpass', 500, 1.2, 0.35, 0.03, 0.2); f.frequency.setValueAtTime(350, t); f.frequency.exponentialRampToValueAtTime(1800, t + 0.2); break; }
    }
  }

  // Objective cues: capture / lost / pickup / drop / extract / tick.
  objective(kind) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, out = this._bus(null, 0.15), tone = (dt, f, d, pk, type = 'sine') => this._osc(type, t + dt, f, f, d, out, pk, 0.006);
    switch (kind) {
      case 'capture': this._radio(t, [[0.05, 1250, 0.075], [0.16, 1250, 0.075], [0.27, 1680, 0.2]]); break; // tactical radio: squelch · beep-beep · confirm
      case 'lost': this._radio(t, [[0.05, 1180, 0.11], [0.2, 880, 0.11], [0.35, 620, 0.24]]); break;
      case 'pickup': tone(0, 523, 0.1, 0.16); tone(0.08, 784, 0.1, 0.16); tone(0.16, 1046, 0.35, 0.2); tone(0.16, 1568, 0.35, 0.06); break;
      case 'drop': tone(0, 700, 0.12, 0.16, 'square'); tone(0.13, 470, 0.25, 0.14, 'square'); break;
      case 'extract': [523, 659, 784, 1046].forEach((f, i) => tone(i * 0.1, f, 0.3, 0.16)); break;
      case 'tick': this._radio(t, [[0, 1900, 0.03]], 0.35, false); break;
    }
  }
  // Military radio voice-band chain (band-pass 350 Hz–3.2 kHz + light saturation) with squelch clicks and square beeps.
  _radio(t, beeps, gain = 1, squelch = true) {
    const ctx = this.ctx, hp = this._filter('highpass', 350, 0.7), lp = this._filter('lowpass', 3200, 0.9), sh = ctx.createWaveShaper(), g = ctx.createGain();
    sh.curve = AudioEngine.tanhCurve(2.2); g.gain.value = 0.55 * gain;
    hp.connect(lp); lp.connect(sh); sh.connect(g); g.connect(this._bus(null, 0.04)); this._drop([hp, lp, sh, g], 6);
    if (squelch) { this._nb(t, hp, 'bandpass', 2200, 0.6, 0.5, 0.002, 0.045); const end = beeps[beeps.length - 1]; this._nb(t + end[0] + end[2] + 0.02, hp, 'bandpass', 1800, 0.6, 0.35, 0.002, 0.07); }
    for (const [dt, f, d] of beeps) { this._osc('square', t + dt, f, f, d, hp, 0.28, 0.003); this._osc('sine', t + dt, f * 2, f * 2, d * 0.8, hp, 0.06, 0.003); }
  }

  nadeBounce(pos, strength) {
    if (!this.ctx || !this._sfx(pos, 45, 0.1)) return;
    const now = this.ctx.currentTime; if (now - this.lastBounce < 0.05) return; this.lastBounce = now;
    const out = this._bus(pos, 0.1, 2), s = clamp(strength, 0.2, 1);
    this._nb(now, out, 'bandpass', rand(2600, 3600), 8, 0.45 * s, 0.001, 0.05);
    this._osc('triangle', now, rand(900, 1300), 700, 0.08, out, 0.12 * s);
  }

  smokeHiss(pos) {
    if (!this.ctx) return;
    const rec = this._s('sf2_smoke'); if (rec) { this._playBuf(rec, pos, { gain: 1.2, ref: 10, roll: 0.9, send: 0.6, lpDist: 60, lpMin: 600 }); return; } // v64e SF2's own M18 (pop + hiss)
    const t = this.ctx.currentTime, out = this._bus(pos, 0.1, 3);
    const s = this._noiseSrc(t, 3.5), f = this._filter('bandpass', 2600, 0.6), g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.35, t + 0.15); g.gain.setTargetAtTime(0, t + 1.2, 0.8);
    s.connect(f); f.connect(g); g.connect(out); unplug(s, f, g);
    this._nb(t, out, 'lowpass', 400, 0.8, 0.5, 0.002, 0.1);
  }

  knifeSwing(pos = null) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, out = this._bus(pos, 0.08);
    const f = this._nb(t, out, 'bandpass', 500, 1.5, 0.45, 0.03, 0.16);
    f.frequency.setValueAtTime(400, t); f.frequency.exponentialRampToValueAtTime(3000, t + 0.16);
  }
  knifeHit(flesh, pos = null) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, out = this._bus(pos, 0.08);
    const p = this._s('punch'), sft = this._s('hitsoft'), mt = this._s('hitmetal');
    if (flesh && p) { this._one(pick(p), out, 0.45, 0.95 + Math.random() * 0.1); if (sft) this._one(pick(sft), out, 0.3, 1.1); }
    if (!flesh && mt) this._one(pick(mt), out, 0.35, 1.3);
    if (flesh) { this._nb(t, out, 'lowpass', 600, 1, 0.8, 0.002, 0.1); this._osc('sine', t, 160, 60, 0.1, out, 0.6); }
    else { this._nb(t, out, 'bandpass', 3200, 8, 0.5, 0.001, 0.12); this._osc('triangle', t, 2400, 2100, 0.15, out, 0.15); }
  }

  impact(pos, material) {
    if (!this.ctx || !this._sfx(pos, 30, 0.15)) return;
    const t = this.ctx.currentTime, out = this._bus(pos, 0.2, 2);
    const rec = this._s(material === 'metal' ? 'hitmetal' : material === 'wood' ? 'hitwood' : material === 'glass' ? 'hitglass' : '');
    if (rec) this._one(pick(rec), out, material === 'glass' ? 0.32 : 0.24, (material === 'metal' ? 1.35 : 1.15) + Math.random() * 0.25); // recorded layer under the crack
    if (material === 'metal') {
      this._nb(t, out, 'bandpass', rand(2500, 4000), 6, 0.35, 0.001, 0.06);
      if (Math.random() < 0.2) this._osc('sine', t + 0.01, rand(3200, 4200), rand(1200, 1800), 0.35, out, 0.08, 0.01);
    } else if (material === 'wood') this._nb(t, out, 'bandpass', 800, 2, 0.4, 0.001, 0.05);
    else if (material === 'glass') { this._nb(t, out, 'highpass', 5000, 1, 0.3, 0.001, 0.12); this._osc('sine', t, 6200, 5800, 0.12, out, 0.06); }
    else if (material === 'sand' || material === 'snow' || material === 'sandbag' || material === 'grass') this._nb(t, out, 'lowpass', 900, 0.7, 0.35, 0.002, 0.06);
    else this._nb(t, out, 'bandpass', 1500, 1.2, 0.3, 0.001, 0.04);
  }

  flyby(pos) {
    if (!this.ctx || !this._sfx(null, 0, 0.15)) return;
    const t = this.ctx.currentTime, out = this._bus(pos, 0.04, 1.5);
    const f = this._nb(t, out, 'bandpass', 3000, 3, 0.3, 0.01, 0.12);
    f.frequency.setValueAtTime(4500, t); f.frequency.exponentialRampToValueAtTime(1400, t + 0.13);
    this._nb(t, out, 'highpass', 6000, 0.7, 0.12, 0.002, 0.02);
  }

  casing(pos) {
    if (!this.ctx || !this._sfx(pos, 12, 0.08)) return;
    const now = this.ctx.currentTime; if (now - this.lastCasing < 0.03) return; this.lastCasing = now;
    const out = this._bus(pos, 0.05, 1);
    this._osc('sine', now, rand(4200, 5600), rand(4000, 5200), 0.08, out, 0.06);
    this._osc('sine', now, rand(6800, 7600), 6500, 0.05, out, 0.03);
  }

  hurt() { if (!this.ctx) return; const t = this.ctx.currentTime, out = this._bus(null, 0.04); this._osc('sine', t, 140, 55, 0.2, out, 0.7); this._nb(t, out, 'lowpass', 500, 0.7, 0.5, 0.003, 0.12); }
  death() { if (!this.ctx) return; const t = this.ctx.currentTime, out = this._bus(null, 0.3); this._osc('sawtooth', t, 180, 40, 0.9, out, 0.25, 0.01); this._osc('sine', t, 90, 30, 1.2, out, 0.6, 0.01); }
  // v64e SF2's HUD weapon switch tick (hud_switch05), played with every switch of your own weapon
  weaponSwitch() { if (!this.ctx) return; const l = this._s('sf2_switch'); if (l) this._one(l[0], this._bus(null, 0, 4, 0, 1.1, false, l[0].duration + 1), 0.6); }
  uiClick() { if (!this.ctx) return; const t = this.ctx.currentTime, out = this._bus(null, 0); this._osc('square', t, 1400, 1300, 0.03, out, 0.05); }

  setAmbience(kind) {
    this.ambKind = kind;
    if (!this.ctx) return;
    for (const n of this.ambNodes) { try { n.stop(); } catch (e) { /* already stopped */ } }
    for (const id of this.ambTimers) clearTimeout(id);
    this.ambNodes = []; this.ambTimers = [];
    if (kind === 'none') return;
    if (AudioEngine.samplesReady) { this._ambienceRec(kind); return; }
    const ctx = this.ctx;
    const noiseLoop = (type, freq, gain, lfoF, lfoA) => {
      const s = ctx.createBufferSource(); s.buffer = this.noise; s.loop = true;
      const f = this._filter(type, freq, 0.5), g = ctx.createGain(); g.gain.value = gain;
      const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = lfoF; lg.gain.value = lfoA; lfo.connect(lg); lg.connect(g.gain);
      s.connect(f); f.connect(g); g.connect(this.master); s.start(); lfo.start(); this.ambNodes.push(s, lfo);
    };
    const hum = (f, gain) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = f; g.gain.value = gain; o.connect(g); g.connect(this.master); o.start(); this.ambNodes.push(o); };
    if (kind === 'warehouse') { noiseLoop('lowpass', 140, 0.05, 0.07, 0.02); hum(60, 0.006); }
    else if (kind === 'office') { noiseLoop('lowpass', 260, 0.035, 0.05, 0.01); hum(120, 0.004); }
    else if (kind === 'harbor') { noiseLoop('bandpass', 420, 0.06, 0.12, 0.04); noiseLoop('lowpass', 200, 0.05, 0.05, 0.02); }
    else if (kind === 'hill') { noiseLoop('bandpass', 600, 0.045, 0.07, 0.03); noiseLoop('lowpass', 170, 0.045, 0.04, 0.02); noiseLoop('highpass', 5200, 0.006, 0.3, 0.004); }
    else if (kind === 'snow') { noiseLoop('bandpass', 700, 0.05, 0.09, 0.035); noiseLoop('lowpass', 180, 0.05, 0.04, 0.02); }
    else { noiseLoop('bandpass', 900, 0.03, 0.08, 0.02); noiseLoop('lowpass', 160, 0.04, 0.05, 0.02); }
  }

  // v33 recorded ambience: looping beds (stereo, faded in) + one-shots at random times and places
  _ambienceRec(kind) {
    const ctx = this.ctx, bus = ctx.createGain(); bus.gain.value = AMB_LEVEL; bus.connect(this.master); // v34: whole bed quieter
    const bed = (name, gain, lp = 0, rate = 1) => {
      const l = this._s(name); if (!l) return;
      const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = l[0]; s.loop = true; s.playbackRate.value = rate;
      g.gain.setValueAtTime(0, ctx.currentTime); g.gain.setTargetAtTime(gain, ctx.currentTime, 1.5);
      if (lp) { const f = this._filter('lowpass', lp, 0.6); s.connect(f); f.connect(g); } else s.connect(g);
      g.connect(bus); s.start(0, Math.random() * s.buffer.duration); this.ambNodes.push(s);
    };
    const now = (name, gain, rate = 1) => { const l = this._s(name); if (!l) return; const p = ctx.createStereoPanner(); p.pan.value = Math.random() * 1.6 - 0.8; p.connect(bus); this._one(pick(l), p, gain * (0.55 + Math.random() * 0.45), rate * (0.92 + Math.random() * 0.16)); }; // one-shots end by themselves
    const every = (name, min, max, gain, rate = 1) => {
      const tick = () => { if (this.ambKind !== kind) return; now(name, gain, rate); this.ambTimers.push(setTimeout(tick, (min + Math.random() * (max - min)) * 1000)); };
      this.ambTimers.push(setTimeout(tick, (0.3 + Math.random() * 0.7) * min * 1000));
    };
    const hum = (f, gain) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = f; g.gain.value = gain; o.connect(g); g.connect(bus); o.start(); this.ambNodes.push(o); };
    switch (kind) {
      case 'warehouse': hum(60, 0.006); hum(120, 0.002); bed('amb_traffic', 0.14, 420); bed('amb_wind', 0.05, 600); every('creak', 9, 22, 0.12, 0.8); break; // a big shed: mains hum, city through the walls, roof creaks
      case 'office': hum(120, 0.004); bed('amb_traffic', 0.2, 1000); bed('amb_wind', 0.03, 900); break;
      case 'desert': bed('amb_wind', 0.32); every('amb_gust', 7, 16, 0.24); break;
      case 'harbor': bed('amb_wind', 0.13); every('amb_wave', 2.5, 5.5, 0.34); every('amb_gull', 14, 30, 0.12); break;
      case 'snow': bed('amb_wind', 0.46, 0, 0.9); every('amb_gust', 4, 10, 0.34, 0.85); break;
      // v34: the 'morning' bed (rooster / dense birdsong) is gone; the park bed sits low and dulled under the wind
      case 'hill': bed('amb_park', 0.12, 2500); bed('amb_wind', 0.15); every('amb_gust', 10, 20, 0.16); break;
      default: bed('amb_park', 0.08, 2500); bed('amb_wind', 0.16);
    }
    const old = this.ambBus; this.ambBus = bus;
    if (old) setTimeout(() => { try { old.disconnect(); } catch (e) { /* gone */ } }, 100);
  }
}

export { ACOUSTICS, AudioEngine, GUN_PROFILES, HIT_SOUNDS };
