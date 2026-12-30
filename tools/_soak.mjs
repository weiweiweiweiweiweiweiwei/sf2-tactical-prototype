// v73a does anything keep growing? (user 12-29: long play, match after match) One page plays MATCHES matches in a row — each MIN minutes of
// game time, fast-forwarded (Match.tick, a frame drawn every half second of it) with the player walking and shooting — and goes back to the
// lobby as the game does. After every match, and every quarter of one, garbage is collected and what is left is counted: JS heap, GPU
// geometries / textures / programs, scene objects, physics bodies, DOM nodes, event listeners; and what a frame costs (median ms of 120).
//   node tools/_soak.mjs [maps=apex_skulltown] [matches=3] [minutes=5] [nvidia|intel]      FILE=tools/out/base.html
//   maps: a list is played in turn (apex_skulltown,warehouse → every other match)
import { chromium } from 'playwright';
import { cdnCache, gpuArgs, serveRoot } from './pw.mjs';
const [MAPS = 'apex_skulltown', MATCHES = '3', MIN = '5', GPU = 'nvidia'] = process.argv.slice(2), maps = MAPS.split(',');
const srv = await serveRoot(), luid = (await gpuArgs(GPU)) || [];
const b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--enable-precise-memory-info', ...luid] });
const page = await b.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 }); page.setDefaultTimeout(0); page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 200)));
await cdnCache(page); await page.goto(srv.url(process.env.FILE || 'index.html')); await page.waitForFunction(() => window.app && window.SF2, null, { timeout: 60000 });
const cdp = await page.context().newCDPSession(page); await cdp.send('HeapProfiler.enable'); await cdp.send('Performance.enable');
const count = async (tag) => { await cdp.send('HeapProfiler.collectGarbage'); await page.waitForTimeout(300); await cdp.send('HeapProfiler.collectGarbage');
  const M = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value])), r = await page.evaluate(() => { const m = app.match, R = app.renderer.info; let n = 0; if (m && m.scene) m.scene.traverse(() => n++);
    return { geo: R.memory.geometries, tex: R.memory.textures, prog: R.programs.length, objs: n, bodies: m && m.physics ? m.physics.world.bodies.length : 0, dyn: m && m.physics ? m.physics.dynamics.length : 0, timers: m ? m.timers.length : 0, audio: app.audio.voiceList ? app.audio.voiceList.length : 0 }; });
  const row = { at: tag, 'heap MB': +(M.JSHeapUsedSize / 1e6).toFixed(1), geometries: r.geo, textures: r.tex, programs: r.prog, 'scene objects': r.objs, bodies: r.bodies, moving: r.dyn, 'DOM nodes': M.Nodes, listeners: M.JSEventListeners }; return row; };
const rows = [await count('page open')];
for (let k = 0; k < +MATCHES; k++) {
  const map = maps[k % maps.length];
  await page.evaluate(async (map) => { const S = SF2.Settings.data; S.quality = 'high'; Object.assign(S.lobby, { map: SF2.MAPS.findIndex((x) => x.id === map), rule: 'tdm', pm: 'ai_tdm', mode: 'general', allies: 8, enemies: 8 }); S.lobby.ruleCfg.tdm.target = 1e9; S.lobby.ruleCfg.tdm.time = 0; app.audio.init();
    if (!window.__loop) window.__loop = app.loop; app.loop = () => {}; await app.startMatch(); app.state = 'playing'; }, map);
  for (let q = 0; q < 4; q++) {
    const c = await page.evaluate(async (sec) => {
      const m = app.match, P = m.player, V = SF2.THREE.Vector3, e = new V(), t = new V(), inp = app.input; inp.locked = true; let path = [], pi = 0;
      for (let i = 0; i < sec * 60; i++) {
        m.score.alpha = m.score.bravo = 0; if (i % 7) P.hp = Math.max(P.hp, 60); // (he dies now and then: the killcam, his own drop)
        if (P.alive) { P.eyePos(e); if (pi >= path.length) { path = m.nav.findPath(P.motor.pos, m.roamPts[Math.floor(Math.random() * m.roamPts.length)], 0); pi = 0; } while (pi < path.length && Math.hypot(path[pi].x - P.motor.pos.x, path[pi].z - P.motor.pos.z) < 0.8) pi++;
          let tar = null; if (i % 10 === 0) for (const c of m.combatants) if (c.alive && c.team !== P.team && c.motor.pos.distanceTo(e) < 45 && m.collision.segmentClear(e, t.set(c.motor.pos.x, c.motor.pos.y + 1.2, c.motor.pos.z))) { tar = c; break; }
          if (tar) { t.sub(e); P.yaw = Math.atan2(-t.x, -t.z); P.pitch = Math.atan2(t.y, Math.hypot(t.x, t.z)); inp.buttons[0] = true; } else if (i % 10 === 0) { inp.buttons[0] = false; const n = path[pi]; if (n) { P.yaw = Math.atan2(-(n.x - P.motor.pos.x), -(n.z - P.motor.pos.z)); P.pitch = 0; } } inp.keys.add('KeyW'); if (i % 1200 === 600) pi = path.length; }
        m.tick(1 / 60, { x: 0, y: 0 }); if (i % 30 === 0) app.post.render(1 / 60, P.alive); if (i % 120 === 0) await new Promise((ok) => setTimeout(ok));
      }
      inp.keys.clear(); inp.buttons[0] = false;
      const tk = [], rn = [], gl = app.renderer.getContext(), px = new Uint8Array(4); for (let i = 0; i < 120; i++) { const a = performance.now(); m.tick(1 / 60, { x: 0, y: 0 }); const c = performance.now(); app.post.render(1 / 60, P.alive); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); tk.push(c - a); rn.push(performance.now() - c); if (i % 10 === 9) await new Promise((ok) => setTimeout(ok)); }
      const md = (a) => a.sort((x, y) => x - y)[a.length >> 1]; return { tick: md(tk), draw: md(rn), kills: m.combatants.reduce((s, c) => s + c.kills, 0), min: m.time / 60 };
    }, +MIN * 15);
    const row = await count(`#${k + 1} ${map} ${c.min.toFixed(1)} min`); rows.push({ ...row, 'tick ms': +c.tick.toFixed(2), 'frame ms (GPU done)': +c.draw.toFixed(2), kills: c.kills }); console.log(JSON.stringify(rows[rows.length - 1]));
  }
  // back to the lobby the way the pause menu's button does it
  await page.evaluate(async () => { app.loop = window.__loop; const f = ['toLobby', 'quitMatch', 'leaveMatch', 'returnToLobby', 'exitMatch'].find((k) => typeof app[k] === 'function'); window.__leave = f || null; if (f) await app[f](); await new Promise((ok) => setTimeout(ok, 1500)); });
  rows.push(await count(`#${k + 1} left (${await page.evaluate(() => window.__leave + ', match ' + (app.match ? 'kept' : 'gone'))})`)); console.log(JSON.stringify(rows[rows.length - 1]));
}
console.table(rows); await b.close(); srv.close(); process.exit(0);
