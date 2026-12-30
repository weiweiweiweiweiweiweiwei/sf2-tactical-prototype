// v74 online, three computers (user 12-30: the health check's online items): a host and up to two friends, three tabs over the loopback transport with
// lag / jitter / loss. Each test plays the situation a player runs into and checks what everybody's own screen says:
//   pickup   a friend picks up a gun, dies, comes back (and a new round): the gun on his screen is the gun the host fires for him
//   eye      a friend's shots start on the host where they start on his own screen (standing, crouching, getting up, on stairs), and what he
//            has on the crosshair is what he hits: heads at 14 m, on an Apex map and on another one
//   stay     Ctrl+W, the browser asks, he stays: still in the match. Not a word from him for 10 s: the host takes him out, he is back in by himself, same
//            team, everybody's score kept on every screen, the guns on the ground too; F2 pressed meanwhile; what he sent while the network was gone arrives
//            after he is back. Really leaving: the host sees him go at once
//   back     the same in rounds: out of it over a change of rounds (no countdown and no banner stays up), and dead (dead he stays, until the next round; at
//            once if nobody is left to end this one)
//   room     between two browsers of their own over a real room (server/ on this computer, WebRTC): his page stopped for 13 s; stopped while the match ends
//            without him (back in the room); a host who does not answer; a match that ends and another that starts while his map loads; left by the menu
//            while he comes in again, then F5 (his guns, the play statistics); closed
//   late     A is still loading when B comes in: A sees B (and not the bot B replaced), the guns on the ground, everybody's score; A shot meanwhile
//   killcam  the host watches his own death again while a friend comes back: the friend is visible after it; killed by one who has just come back
//   relic    the relic's carrier leaves, or a friend takes the place of the bot that carries it: it lies there for all, nobody's game stops
//   round    the last one alive on a team leaves: the round ends; also when nobody is left on that team, but somebody lies dead on the other
//   node tools/_net3.mjs [all | pickup,eye,…]   FILE=tools/out/old.html (another build) LAG=60 JITTER=15 LOSS=0.02
// Ends with NET3_OK / NET3_FAILED.
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { chromium } from 'playwright';
import { cdnCache, serveRoot } from './pw.mjs';
const ALL = ['pickup', 'eye', 'stay', 'back', 'room', 'late', 'killcam', 'relic', 'round'], WANT = (process.argv[2] || 'all') === 'all' ? ALL : process.argv[2].split(',');
const { FILE = 'index.html', LAG = '60', JITTER = '15', LOSS = '0.02' } = process.env, net = `&lag=${LAG}&jitter=${JITTER}&loss=${LOSS}`, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const srv = await serveRoot(), url = srv.url(FILE), q = url.includes('?') ? '&' : '?';
const browser = () => chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'] }), b = await browser();
let fails = 0, n = 0; const ok = (c, what, extra = '') => { n++; if (!c) fails++; console.log(`  ${c ? 'PASS' : 'FAIL'}  ${what}${extra !== '' ? '  · ' + extra : ''}`); return !!c; };
const wait = (p, fn, arg, ms = 15000) => p.waitForFunction(fn, arg, { timeout: ms, polling: 50 }).then(() => true, () => false);

// a tab loses the mouse when another one opens, and with it goes into the pause menu; a host nobody plays with (his friend is out) stands still there
const NO_PAUSE = () => { app.input.onLockChange = null; if (app.state === 'paused') app.state = 'playing'; };
// a match on H, then friends: join(name, team, { slow: ms the map takes to load on his computer })
async function game(map, rule, size, fn, ai = true) {
  const ctx = await b.newContext({ viewport: { width: 640, height: 360 } }), room = 'n' + Math.random().toString(36).slice(2, 7), errs = [];
  const page = async (who) => { const p = await ctx.newPage(); await cdnCache(p); p.on('pageerror', (e) => errs.push(who + ': ' + e.message.slice(0, 160)));
    await p.addInitScript(() => { const t = setInterval(() => { if (!window.app || !app.soldiers) return; clearInterval(t); const S = app.soldiers, make = S.create; window.__roots = []; S.create = function (...a) { const r = make.apply(this, a); window.__roots.push(r.root); return r; }; }, 2); }); return p; };
  const H = await page('host');
  await H.goto(url + q + 'host=' + room + net); await H.waitForFunction(() => window.app && window.SF2);
  await H.evaluate(NO_PAUSE);
  await H.evaluate(async ([map, rule, size, ai]) => {
    const S = SF2.Settings.data; S.nick = 'Host'; S.quality = 'low'; Object.assign(S.lobby, { map: SF2.MAPS.findIndex((m) => m.id === map), rule, mode: 'general', ai, allies: size[0], enemies: size[1], loadout: 0 }); S.lobby.opts = Object.assign({}, S.lobby.opts, { pickup: true, killcam: true, ff: false, dmg: 'sf2', guns: 'sf2' });
    S.loadouts[0] = { name: 'A', primary: 'm4a1', secondary: 'p226' }; await app.startMatch(); app.state = 'playing'; app.input.locked = true;
    const m = app.match, still = (bt) => { bt.ai.update = () => {}; bt.ai.wishX = bt.ai.wishZ = bt.ai.wishSpeed = 0; }; for (const bt of m.bots) still(bt);
    window.T = { // what the tests do on the host
      np: (name) => m.humans.find((h) => h.name === name), kill: (v, by, part = 'chest') => { v.spawnProtect = 0; m.applyDamage(v, 999, part, by, SF2.WEAPON_DEFS.m4a1, new SF2.THREE.Vector3(0, 0, 1), v.motor.pos.clone()); },
      // an open, level lane L m long: the two ends
      lane: (L) => { const C = m.collision, V = SF2.THREE.Vector3; for (const g of (m.nav.groundNodes || []).length ? m.nav.groundNodes : m.nav.valid) { const a = g.p; for (let k = 0; k < 8; k++) { const an = k * Math.PI / 4, fx = -Math.sin(an), fz = -Math.cos(an); let good = C.fits(a.x, a.y + 0.05, a.z, 0.6, 1.9);
        for (let s = -1.5; good && s <= L + 1; s += 0.5) for (const e of [-1, 0, 1]) { const x = a.x + fx * s - fz * e, z = a.z + fz * s + fx * e, f = C.groundBelow(x, a.y + 0.5, z, 0.2, 1.2); if (!f || Math.abs(f.y - a.y) > 0.02 || !C.fits(x, a.y + 0.05, z, 0.35, 1.9)) { good = false; break; } }
        if (good && C.segmentClear(new V(a.x, a.y + 1.6, a.z), new V(a.x + fx * L, a.y + 1.6, a.z + fz * L))) return { a: [a.x, a.y, a.z], b: [a.x + fx * L, a.y, a.z + fz * L] }; } } return null; } };
  }, [map, rule, size, ai]);
  await H.evaluate(() => { window.__out = 0; const N = app.match.net, d = N._drop; N._drop = function (...a) { if (this.peers.has(a[0])) window.__out++; return d.apply(this, a); }; }); // how many friends he took out
  await H.waitForFunction(() => app.match.phase === 'live', null, { timeout: 60000 });
  const join = async (name, team, o = {}) => {
    const p = await page(name);
    await p.addInitScript(([ms]) => { const t = setInterval(() => { if (!window.SF2) return; clearInterval(t); SF2.Settings.data.quality = 'low'; SF2.Settings.data.loadouts[0] = { name: 'A', primary: 'ak103', secondary: 'deagle' }; SF2.Settings.data.loadouts[1] = { name: 'B', primary: 'mp5k', secondary: 'p226' }; SF2.Settings.data.lobby.loadout = 0; if (ms) for (const d of SF2.MAPS) { const own = d.preload; d._preloadP = null; d.preload = () => new Promise((r) => setTimeout(r, ms)).then(() => own && own.call(d)); } }, 2); }, [o.slow || 0]);
    await p.goto(url + q + `join=${room}&name=${name}&team=${team}` + net);
    p.inGame = () => wait(p, () => window.app && app.state === 'playing' && app.match && app.match.net && app.match.net.ready, null, 90000).then(async (r) => { await p.evaluate(NO_PAUSE); await p.evaluate(() => { app.input.locked = true; }); return r; });
    if (!o.slow) { await p.inGame(); await sleep(400); }
    return p;
  };
  try { await fn({ H, join, errs, ctx }); } catch (e) { ok(false, 'the test itself', e.message.slice(0, 300)); }
  if (errs.length) ok(false, 'no errors on any screen', [...new Set(errs)].slice(0, 3).join(' | ') + (errs.length > 3 ? ` (${errs.length})` : ''));
  await ctx.close();
}
// soldiers standing in the picture who are nobody any more (he left, or a friend took the bot's place)
const statues = (p) => p.evaluate(() => { const m = app.match, own = new Set(m.combatants.map((c) => c.model && c.model.root)).add(m.playerModel.root); return window.__roots.filter((r) => r.parent === m.scene && !own.has(r)).length; });
const guns = (p) => p.evaluate(() => app.match.weapons.weapons.map((w) => w.def.id).join()), gunsOnHost = (H, name) => H.evaluate((name) => T.np(name).arsenal.weapons.map((w) => w.def.id).join(), name);
// everybody's kills / deaths / score, and the guns on the ground, as this screen has them
const board = (p) => p.evaluate(() => app.match.combatants.map((c) => [c.netId, c.kills, c.deaths, c.score].join('/')).sort().join(' ')), ground = (p) => p.evaluate(() => app.match.drops.map((d) => [d.id, d.def.id, d.ammo].join(':')).sort().join(' '));
// nothing comes through between him and the host, either way; what is sent to him waits; go: it all arrives at once. (As if his page had stood still. Really
// stopping it would slow the host's tab down as well, in one browser: the test 'room' does that, in two)
const stop = (p) => p.evaluate(() => { const T = app.match.net.t, h = window.__held = { T, on: T.onMessage, send: T.send, q: [] }; T.onMessage = (...a) => h.q.push(a); T.send = () => {}; });
const go = (p) => p.evaluate(() => { const h = window.__held; h.T.onMessage = h.on; h.T.send = h.send; for (const a of h.q) h.on(...a); });
const silent = (H, name) => H.evaluate((name) => { const N = app.match.net; T.np(name).heardT = app.match.time - 11; N.frame(0.001); return window.__out; }, name); // the host has not heard of him for 10 s
const isBack = async (H, A) => (await wait(H, () => app.match.humans.length === 1, null, 6000)) && (await wait(A, () => app.match.net && app.match.net.ready && app.match.player.netId === app.match.net.welcome.you, null, 6000));
const place = (H, name, at, yaw = 0) => H.evaluate(([name, at]) => { T.np(name).motor.teleport(new SF2.THREE.Vector3(...at)); }, [name, at]);

const TESTS = {
  async pickup() {
    for (const rule of ['tdm', 'rounds']) await game('warehouse', rule, [2, 2], async ({ H, join }) => {
      const A = await join('Amy', 'bravo');
      const lane = await H.evaluate(() => T.lane(6)); await place(H, 'Amy', lane.a); await sleep(900);
      await H.evaluate((at) => { app.match.dropWeapon(SF2.WEAPON_DEFS.awp, 5, 20, new SF2.THREE.Vector3(at[0], at[1] + 0.3, at[2]), new SF2.THREE.Vector3(0, 0, 0)); }, lane.a);
      await wait(A, () => app.match.pickTarget && app.match.pickTarget.def.id === 'awp', null, 6000); await A.evaluate(() => app.input.onKey('KeyE'));
      ok(await wait(A, () => app.match.weapons.weapons[0].def.id === 'awp', null, 20000), `${rule}: Amy picked up an AWP`);
      const life = await A.evaluate(() => app.match.player.life);
      if (rule === 'tdm') await H.evaluate(() => T.kill(T.np('Amy'), app.match.player)); else await H.evaluate(() => { for (const c of [...app.match.combatants]) if (c.team === 'bravo' && c.alive) T.kill(c, app.match.player); });
      ok(await wait(A, (l) => app.match.player.alive && app.match.player.life !== l && app.match.phase === 'live', life, 30000), `${rule}: she is back (${rule === 'tdm' ? 'respawn' : 'next round'})`);
      const c = await guns(A), h = await gunsOnHost(H, 'Amy'); ok(c === h, `${rule}: the same guns on her screen and on the host`, `${c.split(',')[0]} / ${h.split(',')[0]}`);
      // …and a second of fire: as many rounds gone on both sides
      await sleep(1200); await A.evaluate(async () => { app.input.buttons[0] = true; app.input.onButton(0, true); await new Promise((r) => setTimeout(r, 1000)); app.input.buttons[0] = false; app.input.onButton(0, false); }); await sleep(700);
      const ca = await A.evaluate(() => app.match.weapons.current.ammo), ha = await H.evaluate(() => T.np('Amy').arsenal.current.ammo); ok(ca === ha && ca < 30, `${rule}: as many shots fired on both`, `left in the magazine ${ca} / ${ha}`);
    });
  },
  async eye() {
    for (const map of ['apex_skulltown', 'warehouse']) await game(map, 'tdm', [2, 2], async ({ H, join }) => {
      const A = await join('Amy', 'bravo'), lane = await H.evaluate(() => T.lane(14)); if (!ok(lane, `${map}: a level lane to shoot along`)) return;
      // 1. where each shot starts above the feet, by the command's number, while she runs, stops and crouches at random
      await place(H, 'Amy', lane.a); await sleep(900);
      const spy = (side) => { const m = app.match, fb = m.fireBullet; window.__sh = new Map(); m.fireBullet = function (sh, o, ...r) { if (side === 'c' ? sh === m.player : sh.isNet) window.__sh.set(side === 'c' ? app.cmds.seq : sh.curSeq, [o.y - sh.motor.pos.y, Math.abs(sh.motor.stepOffset) > 0.05 ? 1 : 0, sh.motor.crouching ? 1 : 0]); return fb.call(this, sh, o, ...r); }; };
      const full = () => { const m = app.match, w = m.net.role === 'client' ? m.weapons.current : T.np('Amy').arsenal.current; w.ammo = w.mag = 999; };
      await A.evaluate(spy, 'c'); await H.evaluate(spy, 'h'); await A.evaluate(full); await H.evaluate(full);
      await A.evaluate(async () => { let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647, K = app.input.keys, keys = ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ControlLeft', 'ShiftLeft']; app.match.player.spawnProtect = 9;
        for (let i = 0; i < 70; i++) { for (const k of keys) if (rnd() < (k === 'ControlLeft' ? 0.45 : 0.35)) { if (K.has(k)) K.delete(k); else K.add(k); } app.match.player.yaw += (rnd() - 0.5) * 1.2; app.match.player.pitch = 0;
          app.input.buttons[0] = i % 3 < 2; app.input.onButton(0, i % 3 < 2); await new Promise((r) => setTimeout(r, 110)); }
        for (const k of keys) K.delete(k); app.input.buttons[0] = false; app.input.onButton(0, false); });
      const compare = async (what, enough) => { await sleep(700); const cs = await A.evaluate(() => { const l = [...window.__sh]; window.__sh.clear(); return l; }), hs = new Map(await H.evaluate(() => { const l = [...window.__sh]; window.__sh.clear(); return l; }));
        let both = 0, worst = 0, sum = 0, cr = 0, st = 0; for (const [k, v] of cs) { const h = hs.get(k); if (!h) continue; both++; st += v[1]; cr += v[2]; const d = Math.abs(v[0] - h[0]); sum += d; worst = Math.max(worst, d); }
        ok(enough(both, cr, st) && worst < 0.02, `${map}: ${what}: her shots start at the same height on the host`, `${both} shots (${cr} crouched, ${st} on a step), apart ${(sum / Math.max(1, both) * 100).toFixed(1)} cm on average, ${(worst * 100).toFixed(1)} cm at most`); };
      await compare('running, stopping, crouching', (n, cr) => n > 40 && cr > 10);
      if (map === 'warehouse') { // up its stairs, firing
        await place(H, 'Amy', [-10.2, 0, -16.4]); await sleep(900);
        await A.evaluate(async () => { const p = app.match.player; p.yaw = -Math.PI / 2; p.pitch = 0; app.input.keys.add('KeyW'); app.input.buttons[0] = true; app.input.onButton(0, true); await new Promise((r) => setTimeout(r, 2600)); app.input.keys.delete('KeyW'); app.input.buttons[0] = false; app.input.onButton(0, false); });
        await compare('up the stairs', (n, cr, st) => st > 8);
      }
      // 2. standing still, the crosshair (the middle of her picture) on a bot's head 14 m away: single shots
      const bot = await H.evaluate((lane) => { const m = app.match, V = SF2.THREE.Vector3, bt = m.bots.find((x) => x.team === 'alpha'), f = T.np('Amy'); if (!bt.alive) bt.respawn(new V(...lane.b), 0); bt.motor.teleport(new V(...lane.b)); bt.hp = 1e6; bt.helmet = false; bt.spawnProtect = 0; f.motor.teleport(new V(...lane.a)); f.spawnProtect = 0;
        window.__parts = []; const ad = m.applyDamage; m.applyDamage = function (v, d, part, by, ...r) { if (v === bt && by === f) { window.__parts.push(part); v.hp = 1e6; v.spawnProtect = 0; } return ad.call(this, v, 0.001, part, by, ...r); }; return bt.netId; }, lane);
      await sleep(1300);
      for (const crouch of [false, true]) {
        await H.evaluate(() => { window.__parts = []; });
        const shots = await A.evaluate(async ([id, crouch]) => { const m = app.match, p = m.player, g = m.net.ghosts.get(id), V = SF2.THREE.Vector3; if (crouch) app.input.keys.add('ControlLeft'); let k = 0;
          const aim = () => { g.updateHitboxes(); const hb = g.hitboxes[0], c = new V().addVectors(hb.min, hb.max).multiplyScalar(0.5), e = m.camera.position, dx = c.x - e.x, dy = c.y - e.y, dz = c.z - e.z; p.resetRecoil(); p.punch = 0; p.punchV = 0; p.yaw = Math.atan2(-dx, -dz); p.pitch = Math.atan2(dy, Math.hypot(dx, dz)); };
          for (let i = 0; i < 40; i++) { aim(); await new Promise((r) => setTimeout(r, 25)); }
          for (let i = 0; i < 10; i++) { aim(); await new Promise((r) => requestAnimationFrame(() => r())); aim(); app.input.buttons[0] = true; app.input.onButton(0, true); await new Promise((r) => setTimeout(r, 40)); app.input.buttons[0] = false; app.input.onButton(0, false); k++; for (let j = 0; j < 20; j++) { aim(); await new Promise((r) => setTimeout(r, 25)); } }
          app.input.keys.delete('ControlLeft'); return k; }, [bot, crouch]);
        await sleep(500); const parts = await H.evaluate(() => window.__parts), head = parts.filter((x) => x === 'head').length;
        ok(head >= shots - 1, `${map}: crosshair on the head, ${crouch ? 'crouched' : 'standing'}: head shots on the host`, `${head} of ${shots}${parts.length > head ? ' (others: ' + parts.filter((x) => x !== 'head').join() + ')' : ''}`);
      }
    });
  },
  async stay() {
    await game('warehouse', 'tdm', [3, 3], async ({ H, join, errs }) => {
      const A = await join('Amy', 'bravo'); let stay = true; A.on('dialog', (d) => (stay ? d.dismiss() : d.accept()).catch(() => {}));
      await A.mouse.click(300, 170); await A.evaluate(() => { app.state = 'playing'; app.input.locked = true; }); // (the browser asks only somebody who has touched the page)
      const bots0 = await H.evaluate(() => { const f = T.np('Amy'); f.kills = 7; f.score = 210; f.deaths = 2; return app.match.bots.length; }); await A.evaluate(() => { const p = app.match.player; p.kills = 7; p.score = 210; p.deaths = 2; });
      const lane = await H.evaluate(() => T.lane(6));
      const moves = async () => { if (!(await H.evaluate((at) => { const f = T.np('Amy'); if (f) f.motor.teleport(new SF2.THREE.Vector3(...at)); return !!f; }, lane.a))) return -1; await sleep(700);
        await A.evaluate(({ a, b }) => { app.state = 'playing'; app.input.locked = true; app.match.player.yaw = Math.atan2(-(b[0] - a[0]), -(b[2] - a[2])); app.input.keys.add('KeyW'); }, lane); const z = await H.evaluate(() => { const f = T.np('Amy'); return f ? f.motor.pos.toArray() : null; }); await sleep(900); await A.evaluate(() => { app.input.keys.delete('KeyW'); }); const w = await H.evaluate(() => { const f = T.np('Amy'); return f ? f.motor.pos.toArray() : null; }); return z && w ? Math.hypot(w[0] - z[0], w[2] - z[2]) : -1; };
      await A.close({ runBeforeUnload: true }); await sleep(1500);
      ok(!A.isClosed() && (await H.evaluate(() => app.match.humans.length)) === 1, 'Ctrl+W, "stay": still in the match'); let d = await moves(); ok(d > 1, 'and she can walk (seen by the host)', d.toFixed(1) + ' m');
      // some history first: two guns on the ground, kills that everybody has counted; then out and in again
      await H.evaluate((at) => { const m = app.match, V = SF2.THREE.Vector3, al = m.bots.find((x) => x.team === 'alpha'), br = m.bots.find((x) => x.team === 'bravo'); m.dropWeapon(SF2.WEAPON_DEFS.awp, 3, 20, new V(at[0], at[1] + 0.3, at[2]), new V(0, 0, 0)); T.kill(br, al); T.kill(al, m.player.team === 'alpha' ? T.np('Amy') : m.player); }, lane.b); await sleep(1200);
      ok((await silent(H, 'Amy')) === 1 && (await isBack(H, A)), 'silent for 10 s: taken out by the host, back in by herself');
      await sleep(800); d = await moves(); ok(d > 1, 'and she can walk (seen by the host)', d.toFixed(1) + ' m');
      const c = await A.evaluate(() => ({ team: app.match.player.team, id: app.match.player.netId, ghosts: [...app.match.net.ghosts.keys()].sort((x, y) => x - y).join(), all: app.match.combatants.length, drops: app.match.drops.length, k: app.match.player.kills, tags: app.match.scene.children.filter((o) => o.isSprite).length })), h = await H.evaluate(() => { const m = app.match, f = m.humans[0] || {}; return { team: f.team, id: f.netId, others: m.combatants.filter((x) => x !== f).map((x) => x.netId).sort((x, y) => x - y).join(), all: m.combatants.length, drops: m.drops.length, bots: m.bots.length, k: f.kills, s: f.score, d: f.deaths }; });
      ok(c.team === 'bravo' && h.team === 'bravo' && c.id === h.id && c.ghosts === h.others && c.all === h.all && c.drops === h.drops, 'the same people on both screens', JSON.stringify({ c, h })); ok(h.k === 8 && h.d === 2 && c.k === 8, 'her score is kept');
      const s = [await board(H), await board(A)]; ok(s[0] === s[1], "everybody's score is the same on both screens", s[0] === s[1] ? s[0] : `host ${s[0]} — Amy ${s[1]}`);
      const g = [await ground(H), await ground(A)]; ok(g[0] === g[1] && g[0].split(' ').length >= 3, 'the same guns lie on the ground', g[0] === g[1] ? g[0] : `host ${g[0]} — Amy ${g[1]}`); ok(h.bots === bots0, 'and no bot had to go for it', `${bots0} → ${h.bots}`); ok((await statues(H)) + (await statues(A)) === 0, 'nobody is left standing twice');
      // F2 pressed just while she comes in again: her guns are the same on both sides, now and after the next death
      await A.evaluate(() => { const N = app.match.net, f = N._again; N._again = function () { f.call(this); app.input.onKey('F2'); }; }); await silent(H, 'Amy'); await isBack(H, A); await sleep(900);
      const k1 = [await guns(A), await gunsOnHost(H, 'Amy')]; const life = await A.evaluate(() => app.match.player.life); await H.evaluate(() => T.kill(T.np('Amy'), app.match.player)); await wait(A, (l) => app.match.player.alive && app.match.player.life !== l, life, 12000); await sleep(400);
      const k2 = [await guns(A), await gunsOnHost(H, 'Amy')]; ok(k1[0] === k1[1] && k2[0] === k2[1] && k2[0].startsWith('mp5k'), 'F2 pressed meanwhile: the same guns on both, the new set after the next death', `${k1.map((x) => x.split(',')[0]).join(' / ')} → ${k2.map((x) => x.split(',')[0]).join(' / ')}`);
      // the network is gone while she runs on and takes the knife: what she sends waits in the connection, and arrives right behind her 'join'. Not for the new soldier
      await A.evaluate(() => { const T = app.match.net.t, send = T.send, old = []; window.__old = 0; T.send = function (to, d, rel) { if (d instanceof ArrayBuffer) { old.push([to, d.slice(0), rel]); return; } send.call(T, to, d, rel); if (d && d.k === 'join') { T.send = send; setTimeout(() => { for (const x of old) send.call(T, ...x); window.__old = old.length; }, 20); } }; app.input.keys.add('KeyW'); app.cmds.switchTo(2); });
      await sleep(1500); await A.evaluate(() => app.input.keys.clear()); await silent(H, 'Amy'); await isBack(H, A); await sleep(1500);
      const o = [await A.evaluate(() => ({ at: app.match.player.motor.pos.toArray(), holds: app.match.weapons.current.def.id, old: window.__old })), await H.evaluate(() => { const f = T.np('Amy'); return { at: f.motor.pos.toArray(), holds: f.arsenal.current.def.id }; })], off = Math.hypot(o[0].at[0] - o[1].at[0], o[0].at[2] - o[1].at[2]);
      ok(o[0].old > 50 && off < 0.3 && o[0].holds === o[1].holds, 'the network gone for a while: what she did then is not done by her new soldier', `${o[0].old} old packets, ${off.toFixed(2)} m apart, in the hand ${o[0].holds} / ${o[1].holds}`);
      stay = false; const t0 = Date.now(); await A.goto('about:blank').catch(() => {}); const gone = await wait(H, () => app.match.humans.length === 0, null, 14000); ok(gone && Date.now() - t0 < 3000, 'leaving the page for real: gone from the host at once', `${((Date.now() - t0) / 1000).toFixed(1)} s`);
    });
  },
  async back() {
    await game('warehouse', 'rounds', [2, 2], async ({ H, join }) => {
      const A = await join('Amy', 'bravo'), end = () => H.evaluate(() => { const m = app.match; for (const c of [...m.combatants]) if (c.team === 'alpha' && c.alive) T.kill(c, m.bots.find((x) => x.team === 'bravo')); });
      const over = () => H.evaluate(() => { const m = app.match; m.roundEndT = Math.min(m.roundEndT, 0.3); m.freezeT = Math.min(m.freezeT, 0.3); }); // the rest of the pause is skipped (4 and 5 s; much longer when the browser gives the host's tab few frames)
      const up = () => A.evaluate(() => ({ countdown: document.getElementById('freeze').classList.contains('on'), banner: document.getElementById('roundBanner').classList.contains('on'), phase: app.match.phase, alive: app.match.player.alive, round: app.match.round }));
      for (const [what, out] of [['during the next countdown', 'freeze'], ["before the round's banner went", 'roundEnd']]) {
        const n = await H.evaluate(() => app.match.round), at = (phase) => wait(H, ([p, n]) => app.match.phase === p && app.match.round === n, [phase, n + (phase === 'roundEnd' ? 0 : 1)], 30000);
        await stop(A); await sleep(300); await end(); let seq = await at('roundEnd'); await sleep(800); if (out === 'roundEnd') await silent(H, 'Amy'); await over(); seq = (await at('freeze')) && seq; await sleep(800); if (out === 'freeze') await silent(H, 'Amy'); await over(); seq = (await at('live')) && seq;
        await sleep(500); await go(A); const held = await A.evaluate(() => { const l = window.__held.q.map((a) => a[1]).filter((d) => d && d.k === 'round').map((d) => d.ev); return l.join(); }), r = await isBack(H, A); await sleep(1200); const u = await up(), h = await H.evaluate(() => app.match.phase + ' ' + app.match.round);
        ok(seq && r && h === `live ${n + 1}` && u.phase === 'live' && u.round === n + 1 && u.alive && !u.countdown && !u.banner, `out ${what}, back in the round: nothing is left over her picture`, JSON.stringify({ ...u, host: h, back: r, seq, held }));
      }
      // dead in this round: dead she stays (watching her mate), the next round brings her back
      const round = await H.evaluate(() => { T.kill(T.np('Amy'), app.match.player); return app.match.round; }); await wait(A, () => !app.match.player.alive, null, 4000); await silent(H, 'Amy'); const r = await isBack(H, A); await sleep(900);
      const d = [await H.evaluate(() => { const f = T.np('Amy'); return { alive: f.alive, shown: f.model.root.visible, round: app.match.round, phase: app.match.phase }; }), await A.evaluate(() => ({ alive: app.match.player.alive, watches: app.match.player.spectating ? app.match.player.spectating.name : null }))];
      ok(r && !d[0].alive && !d[0].shown && !d[1].alive && !!d[1].watches && d[0].round === round && d[0].phase === 'live', 'dead when she dropped out: still dead when she is back, watching her mate', JSON.stringify(d));
      await end(); ok((await wait(A, (n) => app.match.round === n + 1 && app.match.player.alive && app.match.phase === 'live', round, 20000)) && (await H.evaluate(() => T.np('Amy').alive && T.np('Amy').model.root.visible)), 'and alive in the next round');
    });
    // people only, the host and Amy against Bob: Amy is shot and drops out, Bob leaves, Amy comes back. Nobody is left who could end this round
    await game('warehouse', 'rounds', [2, 1], async ({ H, join }) => {
      const A = await join('Amy', 'alpha'), B = await join('Bob', 'bravo'); await H.evaluate(() => T.kill(T.np('Amy'), T.np('Bob'))); await sleep(500); await stop(A); await silent(H, 'Amy'); await B.close(); await wait(H, () => app.match.humans.length === 0, null, 15000); await sleep(500);
      const waits = await H.evaluate(() => app.match.phase === 'live' && app.match.round === 1); await go(A); await isBack(H, A);
      ok(waits && (await wait(A, () => app.match.round === 2 && app.match.player.alive && app.match.phase === 'live', null, 25000)), 'dead, out, and the last enemy gone meanwhile: a new round as soon as she is back', JSON.stringify(await H.evaluate(() => ({ round: app.match.round, phase: app.match.phase, left: Math.round(app.match.timeLeft) }))));
    }, false);
  },
  async room() {
    const PORT = 20000 + Math.floor(Math.random() * 20000), DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'sf2-net3-')), back = spawn(process.execPath, ['server/server.mjs'], { env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR: DATA }, stdio: ['ignore', 'pipe', 'inherit'] });
    if (!ok(await Promise.race([new Promise((r) => back.stdout.on('data', (d) => { if (/SF2 backend on/.test(d)) r(true); })), new Promise((r) => back.on('exit', () => r(false))), sleep(9000)]), 'the match server runs (npm ci in server/)')) { back.kill(); return; } const b2 = await browser(), errs = [];
    try {
      const open = async (br, nick) => { const p = await (await br.newContext({ viewport: { width: 640, height: 360 } })).newPage(); await cdnCache(p); p.on('pageerror', (e) => errs.push(nick + ': ' + e.message.slice(0, 160))); await p.goto(url + q + 'server=' + encodeURIComponent(`http://127.0.0.1:${PORT}`)); await p.waitForFunction(() => window.app && window.SF2 && app.dir); await p.evaluate(NO_PAUSE);
        await p.evaluate((nick) => { const S = SF2.Settings.data; S.nick = nick; S.quality = 'low'; S.hdri = false; Object.assign(S.lobby, { map: 0, rule: 'tdm', pm: 'ai_tdm', mode: 'general', ai: true, allies: 3, enemies: 3, loadout: 0 }); S.loadouts[0] = { name: 'A', primary: 'm4a1', secondary: 'p226' }; const pre = {}; window.slow = (ms) => { const d = SF2.MAPS[0]; if (!('own' in pre)) pre.own = d.preload; d._preloadP = null; d.preload = ms ? () => new Promise((r) => setTimeout(r, ms)) : pre.own; }; }, nick); return p; };
      const H = await open(b, 'Host'), A = await open(b2, 'Amy'); let stay = true; A.on('dialog', (d) => (stay ? d.dismiss() : d.accept()).catch(() => {}));
      await H.evaluate(() => app.createRoom()); if (!ok(await wait(H, () => app.room && app.room.online, null, 20000), 'a room')) throw new Error('no room'); await A.evaluate((c) => app.joinRoom(c), await H.evaluate(() => app.room.code)); ok(await wait(A, () => app.room && app.room.entered, null, 20000), 'Amy is in it');
      const play = async () => { await A.evaluate(() => app.room.status('ready')); await sleep(500); await H.evaluate(() => app.beginCountdown()); const r = (await wait(A, () => app.state === 'playing' && app.match && app.match.net && app.match.net.ready, null, 60000)) && (await wait(H, () => app.state === 'playing' && app.match && app.match.humans.length === 1, null, 60000));
        for (const p of [H, A]) await p.evaluate(() => { app.input.locked = true; }); await wait(H, () => app.match.phase === 'live', null, 15000); await H.evaluate(() => { window.T = { np: (name) => app.match.humans.find((h) => h.name === name) }; for (const bt of app.match.bots) { bt.ai.update = () => {}; bt.ai.wishX = bt.ai.wishZ = bt.ai.wishSpeed = 0; } window.__out = 0; const N = app.match.net, d = N._drop; N._drop = function (...a) { if (this.peers.has(a[0])) window.__out++; return d.apply(this, a); }; }); return r; };
      const stop = (ms) => A.evaluate((ms) => { const t = performance.now(); while (performance.now() - t < ms); }, ms), linked = async () => { const s = () => A.evaluate(() => app.match.net.lastTick); const x = await s(); await sleep(700); return (await s()) > x && (await H.evaluate(() => app.match.humans.length === 1 && app.match.humans[0].ackSeq > 0)); };
      ok(await play(), 'both are in the match'); await A.mouse.click(300, 170); await A.evaluate(() => { app.state = 'playing'; app.input.locked = true; }); await A.close({ runBeforeUnload: true }); await sleep(1500); ok(!A.isClosed() && (await linked()), 'Ctrl+W, "stay": still in the match');
      const t0 = await H.evaluate(() => app.match.time); await stop(13000); const t1 = await H.evaluate(() => app.match.time); ok(await wait(A, () => app.match && app.match.net && app.match.net.ready && app.match.player.alive, null, 5000) && (await wait(H, () => window.__out === 1 && app.match.humans.length === 1, null, 5000)) && (await linked()), 'her page stopped for 13 s: taken out by the host, back in by herself', `${(t1 - t0).toFixed(1)} s for the host, taken out ${await H.evaluate(() => window.__out)}`);
      const p = stop(16000); await sleep(12500); const gone = await H.evaluate(() => window.__out); await H.evaluate(() => { app.returnToLobby(); }); await p; ok(gone === 2 && (await wait(A, () => app.state === 'lobby' && !app.match && app.room && app.room.phase === 'room', null, 6000)), 'stopped, and the match ended without her: back in the room', JSON.stringify(await A.evaluate(() => ({ state: app.state, match: !!app.match, toast: document.getElementById('roomToast').textContent, sound: app.audio.ambKind }))));
      ok(await A.evaluate(() => app.audio.ambKind === 'none'), "and the map's sounds have stopped"); await wait(H, () => app.state === 'lobby', null, 10000);
      // her map loads for 30 s: the first match ends meanwhile, the host starts another
      await A.evaluate(() => { window.slow(30000); app.room.status('ready'); }); await sleep(500); const s0 = Date.now(); await H.evaluate(() => app.beginCountdown()); await wait(H, () => app.state === 'playing' && app.match && app.match.humans.length === 1, null, 40000); await sleep(1500); await H.evaluate(() => app.returnToLobby()); await wait(H, () => app.state === 'lobby', null, 10000);
      await H.evaluate(() => app.beginCountdown()); await wait(H, () => app.state === 'playing' && app.match && app.match.phase === 'live', null, 40000); await sleep(3000); const mid = await H.evaluate(() => ({ red: app.match.combatants.filter((c) => c.team === 'bravo').length, blue: app.match.combatants.filter((c) => c.team === 'alpha').length, friends: app.match.humans.length })), still = await A.evaluate(() => app.state);
      const inRoom = await wait(A, () => app.state === 'lobby', null, 60000), took = (Date.now() - s0) / 1000; ok(still === 'loading' && inRoom && took < 50, 'her match ended while its map still loaded, another runs: back in the room as soon as it is built', `${took.toFixed(0)} s after the start (30 s of them her map)`);
      ok(mid.red === 3 && mid.blue === 3 && mid.friends === 0, 'and she took nobody\'s place in the other match', JSON.stringify(mid)); await A.evaluate(() => window.slow(0)); await H.evaluate(() => app.returnToLobby()); await wait(H, () => app.state === 'lobby', null, 10000); await sleep(600);
      // a host who does not answer: back in the room after 15 s
      ok(await play(), 'the next match, both are in it again'); await H.evaluate(() => { const t = app.match.net.t, on = t.onMessage; t.onMessage = (f, d) => { if (!d || d.k !== 'join') on(f, d); }; }); await silent(H, 'Amy');
      const g0 = Date.now(); ok((await wait(A, () => app.state === 'lobby' && !app.match, null, 22000)) && Date.now() - g0 > 13000, 'a host who does not answer: back in the room after 15 s', `${((Date.now() - g0) / 1000).toFixed(0)} s`); await H.evaluate(() => app.returnToLobby()); await wait(H, () => app.state === 'lobby', null, 10000); await sleep(600);
      // out of it by the menu while she is coming in again (the host has a new soldier for her already), then F5: one soldier, with the guns she has on her own screen
      // (the statistics go nowhere here: _post is replaced)
      await A.evaluate(() => { const s = app.stats; let n = 0; window.__rows = []; s.on = true; s.sid = 'test'; s._post = async (fn, p) => { window.__rows.push([fn, p]); return fn === 'stats_match_start' ? ++n : true; }; SF2.Settings.data.loadouts[1] = { name: 'B', primary: 'mp5k', secondary: 'p226' }; });
      ok(await play(), 'one more match'); const kills = (n) => H.evaluate((n) => { const m = app.match, f = T.np('Amy'), l = m.bots.filter((x) => x.team !== f.team && x.alive).slice(0, n); for (const v of l) { v.spawnProtect = 0; m.applyDamage(v, 999, 'chest', f, SF2.WEAPON_DEFS.m4a1, new SF2.THREE.Vector3(0, 0, 1), v.motor.pos.clone()); } return l.length; }, n);
      await A.evaluate(() => app.input.onKey('F2')); await H.evaluate(() => { const m = app.match, v = T.np('Amy'); v.spawnProtect = 0; m.applyDamage(v, 999, 'chest', m.bots.find((x) => x.team !== v.team), SF2.WEAPON_DEFS.m4a1, new SF2.THREE.Vector3(0, 0, 1), v.motor.pos.clone()); }); await wait(A, () => app.match.player.alive && app.match.weapons.weapons[0].def.id === 'mp5k', null, 12000); let made = await kills(2); await sleep(600);
      await H.evaluate(() => { const t = app.match.net.t, send = t.send; t.send = function (to, d, rel) { if (d && d.k === 'welcome') return; send.call(t, to, d, rel); }; window.__open = () => { t.send = send; }; }); await silent(H, 'Amy'); const mid2 = (await wait(A, () => app.match.net && !app.match.net.ready, null, 5000)) && (await wait(H, () => app.match.humans.length === 1, null, 5000));
      await A.evaluate(() => { app.returnToLobby(); }); await wait(A, () => app.state === 'lobby', null, 10000); await H.evaluate(() => window.__open()); await A.evaluate(() => app.beginCountdown());
      const again = await wait(A, () => app.state === 'playing' && app.match && app.match.net && app.match.net.ready, null, 60000); await sleep(600); const gg = [await guns(A), await gunsOnHost(H, 'Amy')]; ok(mid2 && again && gg[0] === gg[1], 'left by the menu while coming in again, then F5: the same guns on both', gg.map((x) => x.split(',')[0]).join(' / '));
      made += await kills(1); await sleep(600); await H.evaluate(() => app.match.endMatch('bravo')); await wait(A, () => app.state === 'ended', null, 8000); await sleep(200); const rows = await A.evaluate(() => window.__rows.filter((r) => r[0] === 'stats_match_end').map((r) => r[1].k)); ok(made === 3 && rows.length === 2 && rows[0] + rows[1] === made, 'the play statistics count each of her kills once', `made ${made}, written ${rows.join(' + ')}`);
      for (const p of [H, A]) await p.evaluate(() => { app.returnToLobby(); }); for (const p of [H, A]) await wait(p, () => app.state === 'lobby', null, 10000); await sleep(600);
      ok(await play(), 'the last match'); await A.mouse.click(300, 170); stay = false; const t2 = Date.now(); await A.goto('about:blank').catch(() => {});
      ok((await wait(H, () => app.match.humans.length === 0 && app.room.members.length === 1, null, 14000)) && Date.now() - t2 < 3000, 'the page closed: gone from the match and the room at once', `${((Date.now() - t2) / 1000).toFixed(1)} s`);
    } catch (e) { ok(false, 'the test itself', e.message.slice(0, 300)); }
    if (errs.length) ok(false, 'no errors on any screen', [...new Set(errs)].slice(0, 3).join(' | ')); await b2.close(); back.kill(); await sleep(200); fs.rmSync(DATA, { recursive: true, force: true });
  },
  async late() {
    await game('warehouse', 'tdm', [3, 3], async ({ H, join }) => {
      const lay = (gun) => H.evaluate((gun) => { const m = app.match, V = SF2.THREE.Vector3, p = m.player.motor.pos; m.dropWeapon(SF2.WEAPON_DEFS[gun], 4, 9, new V(p.x + 1, p.y + 0.4, p.z), new V(0, 0, 0)); const al = m.bots.find((x) => x.team === 'alpha' && x.alive), br = m.bots.find((x) => x.team === 'bravo' && x.alive); if (al && br) T.kill(br, al); }, gun);
      await lay('awp'); const A = await join('Amy', 'bravo', { slow: 14000 }); ok(await wait(H, () => app.match.humans.length === 1, null, 20000), 'Amy is taken in while her map still loads'); await lay('barrett');
      const B = await join('Bob', 'bravo'); ok(await H.evaluate(() => app.match.humans.length === 2), 'Bob comes in meanwhile'); ok(!(await A.evaluate(() => !!(app.match && app.match.net && app.match.net.ready))), '(Amy is still loading)');
      ok(await A.inGame(), 'Amy is in'); await sleep(1200);
      const list = (p) => p.evaluate(() => app.match.combatants.map((c) => c.netId + ':' + (c.isPlayer && app.match.net.role === 'client' ? app.match.net.welcome.name : c.name)).sort().join(' ')); const h = await list(H), a = await list(A), bb = await list(B);
      ok(h === a, 'Amy has the same people as the host', a === h ? h : `Amy: ${a} — host: ${h}`); ok(h === bb, 'so has Bob', bb === h ? '' : bb); ok((await statues(H)) + (await statues(A)) + (await statues(B)) === 0, 'and nobody sees somebody who is not there');
      const seen = (p) => p.evaluate(() => { const m = app.match; return m.combatants.filter((c) => c !== m.player && c.team !== m.player.team && !(m.time - c.spottedT > 1.6)).map((c) => c.name).join(' '); }); ok(!(await seen(A)) && !(await seen(H)), 'no enemy is on the radar whom nobody has seen', `Amy: ${(await seen(A)) || '-'} · host: ${(await seen(H)) || '-'}`);
      const s = [await board(H), await board(A), await board(B)], g = [await ground(H), await ground(A), await ground(B)]; ok(s[0] === s[1] && s[0] === s[2] && /\/[1-9]\d*\/\d+\/\d+/.test(s[0]), "everybody's score is the same on all three", s[0] === s[1] && s[0] === s[2] ? s[0] : s.join(' — ')); ok(g[0] === g[1] && g[0] === g[2] && g[0].split(' ').length >= 2, 'the same guns lie on the ground', g[0] === g[1] && g[0] === g[2] ? g[0] : g.join(' — '));
      const lane = await H.evaluate(() => T.lane(6)); await place(H, 'Bob', lane.b); await place(H, 'Amy', lane.a); await sleep(1200);
      ok(await A.evaluate(() => { const g = [...app.match.net.ghosts.values()].find((x) => x.name === 'Bob'); return !!(g && g.alive && g.model.root.visible && g.motor.pos.distanceTo(app.match.player.motor.pos) < 8); }), 'and sees Bob standing in front of her');
      await H.evaluate(() => { const m = app.match; T.kill(m.bots.find((x) => x.team === 'alpha' && x.alive), T.np('Amy')); }); await sleep(600); await silent(H, 'Amy'); await wait(H, () => app.match.humans.length === 2, null, 6000); await wait(A, () => app.match.net.ready && app.match.player.netId === app.match.net.welcome.you, null, 6000); await sleep(900);
      const t = [await board(H), await board(A), await board(B)]; ok(t[0] === t[1] && t[0] === t[2] && t[0] !== s[0], 'Amy out and in again: her score, and everybody else\'s, is the same on all three', t[0] === t[1] && t[0] === t[2] ? t[0] : t.join(' — '));
    });
    // her soldier waits at the base while her map loads, and is shot there
    await game('warehouse', 'rounds', [2, 2], async ({ H, join }) => {
      const A = await join('Amy', 'bravo', { slow: 9000 }); await wait(H, () => app.match.humans.length === 1, null, 20000); await H.evaluate(() => T.kill(T.np('Amy'), app.match.player)); ok(!(await A.evaluate(() => !!(app.match && app.match.net && app.match.net.ready))), "rounds: Amy's soldier is shot while her map still loads");
      await A.inGame(); await sleep(1200); const u = await A.evaluate(() => { const p = app.match.player; return { alive: p.alive, deaths: p.deaths, watches: p.spectating ? p.spectating.name : null }; }), h = await H.evaluate(() => ({ alive: T.np('Amy').alive, deaths: T.np('Amy').deaths, round: app.match.round, phase: app.match.phase }));
      ok(!h.alive && h.phase === 'live' && !u.alive && u.deaths === 1 && h.deaths === 1 && !!u.watches, 'when it is built she sees that she is out, and watches her mate', JSON.stringify({ u, h }));
      await H.evaluate(() => { const m = app.match; for (const c of [...m.combatants]) if (c.team === 'bravo' && c.alive) T.kill(c, m.player); }); ok(await wait(A, (n) => app.match.round === n + 1 && app.match.player.alive && app.match.phase === 'live', h.round, 25000), 'and the next round brings her back');
    });
  },
  async killcam() {
    await game('warehouse', 'tdm', [3, 3], async ({ H, join }) => {
      const A = await join('Amy', 'bravo'); await sleep(1500);
      await H.evaluate(() => { const m = app.match; m.player.spawnProtect = 0; T.kill(T.np('Amy'), m.player); }); await sleep(500);
      await H.evaluate(() => { const m = app.match; T.kill(m.player, m.bots.find((x) => x.team === 'bravo')); });
      ok(await wait(H, () => app.match.kc && app.match.kc.t !== null, null, 5000), 'the host watches his own death again'); ok(await wait(H, () => T.np('Amy').alive && app.match.kc, null, 6000), 'Amy comes back while it runs');
      await wait(H, () => !app.match.kc, null, 9000); await sleep(200); const v = await H.evaluate(() => { const f = T.np('Amy'); return { alive: f.alive, shown: f.model.root.visible, bots: app.match.bots.every((x) => x.model.root.visible === x.alive) }; });
      ok(v.alive && v.shown, 'after it she is visible to the host', JSON.stringify(v));
      // she drops out, is back, and kills him 2 s later: the record of the time she was not there is no use
      await wait(H, () => app.match.player.alive, null, 9000); await silent(H, 'Amy'); await isBack(H, A); await sleep(2000);
      const n = await H.evaluate(async () => { const m = app.match, c = m.camera, t = performance.now(); let shown = 0, none = 0; m.player.spawnProtect = 0; T.kill(m.player, T.np('Amy')); while (performance.now() - t < 6000 && (performance.now() - t < 1500 || m.kc)) { await new Promise((r) => requestAnimationFrame(r)); if (m.kc && m.kc.t !== null) { shown++; if (![c.position.x, c.position.y, c.quaternion.x].every(Number.isFinite)) none++; } } return { shown, none }; });
      ok(n.shown > 10 && n.none === 0, 'killed by her 2 s after she came back: the replay has a picture all the time', `${n.shown} frames, ${n.none} without`);
    });
  },
  async relic() {
    await game('warehouse', 'relic', [3, 3], async ({ H, join, errs }) => {
      const A = await join('Amy', 'alpha'), B = await join('Bob', 'bravo');
      const lane = await H.evaluate(() => { const m = app.match, r = m.rules; let L = null; const G = m.nav.valid; m.nav.valid = G.filter((g) => Math.hypot(g.p.x - r.extract.x, g.p.z - r.extract.z) > 12); const gn = m.nav.groundNodes; m.nav.groundNodes = []; try { L = T.lane(4); } finally { m.nav.valid = G; m.nav.groundNodes = gn; } return L; });
      const carry = (who) => H.evaluate(([who, at]) => { const m = app.match, f = who ? T.np(who) : m.bots.find((x) => x.team === 'alpha'); f.spawnProtect = 0; f.motor.teleport(new SF2.THREE.Vector3(...at)); m.rules._pickup(f); return (window.__car = f.netId); }, [who, lane.a]);
      await carry('Amy'); ok(await wait(B, () => app.match.rules.state === 'carried' && app.match.rules.carrier && app.match.rules.carrier.name === 'Amy'), 'Amy carries the relic (seen by Bob)');
      const frames = () => B.evaluate(async () => { const m = app.match, t0 = m.time; await new Promise((r) => setTimeout(r, 1000)); return +(m.time - t0).toFixed(2); });
      await A.close(); ok(await wait(H, () => !app.match.humans.some((x) => x.name === 'Amy'), null, 15000), 'Amy leaves'); await sleep(600);
      const h = await H.evaluate(() => ({ st: app.match.rules.state, car: !!app.match.rules.carrier, y: +(app.match.rules.pos.y).toFixed(2) })); ok(h.st === 'dropped' && !h.car, 'the relic lies on the ground', JSON.stringify(h));
      ok(await wait(B, () => app.match.rules.state === 'dropped', null, 3000), "on Bob's screen too"); /* (a tab that closes holds the others up for a moment) */ const run = await frames(); ok(run > 0.5 && !errs.length, "Bob's game goes on", `${run} s of play in a second, ${errs.length} errors`);
      ok(await B.evaluate(() => { const r = app.match.rules, was = r.netState(); r.applyNet({ st: 'carried', car: 999, p: [1, 0, 1], dt: 0 }); const s = r.state; r.hudState(); r.markers([]); r.applyNet(was); return s === 'dropped'; }), 'carried by somebody he does not know (yet): it lies there for him');
      await H.evaluate(() => app.match.rules._return(null)); const id = await carry(null);
      ok(await wait(B, (id) => app.match.rules.carrier && app.match.rules.carrier.netId === id, id, 4000), 'a bot carries it now'); await join('Cat', 'alpha'); await join('Dan', 'alpha'); await sleep(600);
      const g = await H.evaluate(() => ({ st: app.match.rules.state, gone: !app.match.combatants.some((x) => x.netId === window.__car) })); ok(g.gone && g.st === 'dropped', 'friends take the bots\' places, its relic lies on the ground', JSON.stringify(g)); const r2 = await frames(); ok(r2 > 0.5 && !errs.length, "Bob's game goes on", `${r2} s of play in a second, ${errs.length} errors`); ok((await statues(H)) + (await statues(B)) === 0, 'and nobody sees somebody who is not there');
    });
  },
  async round() {
    await game('warehouse', 'rounds', [2, 2], async ({ H, join }) => {
      const A = await join('Amy', 'bravo'), B = await join('Bob', 'bravo'); ok(await H.evaluate(() => app.match.bots.every((x) => x.team === 'alpha')), 'red is Amy and Bob');
      await H.evaluate(() => { T.kill(T.np('Amy'), app.match.player); }); await sleep(500); ok(await H.evaluate(() => app.match.phase === 'live'), 'Amy is dead, the round goes on');
      await B.close(); await wait(H, () => app.match.humans.length === 1, null, 15000); ok(await wait(H, () => app.match.phase === 'roundEnd', null, 2000), 'Bob, the last one, leaves: the round ends', JSON.stringify(await H.evaluate(() => ({ phase: app.match.phase, wins: app.match.roundWins, left: Math.round(app.match.timeLeft) }))));
      ok(await wait(A, () => app.match.player.alive && app.match.round === 2, null, 15000), 'Amy plays on in round 2');
    });
    // people only: the host has been shot, the one enemy leaves. Nobody is left to end the round; the host must not lie there until the time is up
    await game('warehouse', 'rounds', [2, 1], async ({ H, join }) => {
      const A = await join('Amy', 'alpha'), B = await join('Bob', 'bravo'); ok(await H.evaluate(() => app.match.bots.length === 0 && app.match.combatants.length === 3), 'people only: the host and Amy against Bob');
      await H.evaluate(() => T.kill(app.match.player, T.np('Bob'))); await sleep(400); await B.close(); await wait(H, () => app.match.humans.length === 1, null, 15000);
      ok((await wait(H, () => app.match.phase === 'roundEnd', null, 2000)) && (await wait(H, () => app.match.player.alive && app.match.phase === 'live', null, 15000)), 'the host dead, Bob gone: a new round, the host lives', JSON.stringify(await H.evaluate(() => ({ round: app.match.round, wins: app.match.roundWins }))));
      await sleep(2500); ok(await H.evaluate(() => app.match.phase === 'live' && app.match.round === 2), 'and that one waits for somebody to play against'); void A;
    }, false);
  },
};
for (const t of WANT) { console.log(t); await TESTS[t](); }
console.log(fails ? `NET3_FAILED ${fails} of ${n}` : `NET3_OK (${n} checks)`); await b.close(); srv.close(); process.exit(fails ? 1 : 0);
