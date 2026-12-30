// v73b respawns online (user 12-29: the host picks the place, the client must agree). Two tabs, host and friend, over the loopback transport
// with lag / jitter / loss; the friend's soldier is killed again and again on the host. For every life: where the host put him, where the
// friend's own game put him the moment he came back, and what way each faces 0.3 s later (he does not touch the mouse). Also counted: places off his team's half, and how often the
// client asked its own Match.pickSpawn (must be never).
//   node tools/_respawnnet.mjs [maps=warehouse,apex_skulltown,sf2_desertcamp,skycity] [deaths=10] [lag=60] [jitter=15] [loss=0.02]   FILE=…
// Ends with RESPAWNNET_OK / RESPAWNNET_FAILED: every life seen by both, within 5 cm and 1°, on the own side, no pick on the client.
import { chromium } from 'playwright';
import { cdnCache, serveRoot } from './pw.mjs';
import { install } from './_respawnlib.mjs';
const [MAPS = 'warehouse,apex_skulltown,sf2_desertcamp,skycity', N = '10', lag = '60', jitter = '15', loss = '0.02'] = process.argv.slice(2), FILE = process.env.FILE || 'index.html';
const srv = await serveRoot(), quiet = ['--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'];
const b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', ...quiet] });
let bad = 0;
for (const map of MAPS.split(',')) {
  const ctx = await b.newContext({ viewport: { width: 640, height: 360 } }), H = await ctx.newPage(), C = await ctx.newPage(), errs = []; for (const p of [H, C]) { await cdnCache(p); p.on('pageerror', (e) => errs.push(e.message.slice(0, 140))); }
  const net = `&lag=${lag}&jitter=${jitter}&loss=${loss}`, url = srv.url(FILE), q = url.includes('?') ? '&' : '?';
  await H.goto(url + q + 'host=t1' + net); await H.waitForFunction(() => window.app && window.SF2);
  await H.evaluate(async (map) => { const S = SF2.Settings.data; S.nick = 'Host'; S.quality = 'low'; Object.assign(S.lobby, { map: SF2.MAPS.findIndex((m) => m.id === map), rule: 'tdm', mode: 'general', allies: 4, enemies: 4, loadout: 0 }); S.lobby.ruleCfg.tdm.target = 1e9; await app.startMatch(); app.state = 'playing'; app.input.locked = true; }, map);
  await C.goto(url + q + 'join=t1&name=Friend&team=bravo' + net); await C.waitForFunction(() => window.app && app.state === 'playing' && app.match && app.match.net && app.match.net.ready, null, { timeout: 90000 });
  await H.waitForFunction(() => app.match.phase === 'live' && app.match.humans.length, null, { timeout: 60000 });
  await H.evaluate(`(${install})()`);
  await H.evaluate(() => { const m = app.match, f = m.humans[0], put = f.respawn; window.__put = []; m.player.hp = 1e6; f.respawn = function (p, yaw) { const r = put.call(this, p, yaw), q = this.motor.pos; window.__put.push({ life: this.life, x: q.x, y: q.y, z: q.z, yaw, side: LAB.side(p, 'bravo') }); return r; }; });
  await C.evaluate(() => { const m = app.match, p = m.player, back = p.respawn, pick = m.pickSpawn; window.__got = []; window.__picks = 0; m.pickSpawn = function (...a) { window.__picks++; return pick.apply(this, a); }; p.respawn = function (q, yaw) { const r = back.call(this, q, yaw); const g = { x: this.motor.pos.x, y: this.motor.pos.y, z: this.motor.pos.z, yaw: this.yaw }; window.__got.push(g); setTimeout(() => { g.yaw = this.yaw; }, 300); return r; }; });
  for (let i = 0; i < +N; i++) {
    await H.evaluate(() => { const m = app.match, f = m.humans[0]; f.spawnProtect = 0; m.applyDamage(f, 999, 'legs', f, SF2.WEAPON_DEFS.fall, null, null, { fall: true }); f.respawnT = 0.5; });
    await H.waitForFunction((n) => window.__put.length > n, i, { timeout: 20000 }); await C.waitForFunction((n) => window.__got.length > n, i, { timeout: 20000 }).catch(() => {}); await C.waitForTimeout(500);
  }
  const put = await H.evaluate(() => window.__put), { got, picks } = await C.evaluate(() => ({ got: window.__got, picks: window.__picks })); let dm = 0, ym = 0, foe = 0;
  put.forEach((h, i) => { const c = got[i]; if (!c) return; dm = Math.max(dm, Math.hypot(h.x - c.x, h.y - c.y, h.z - c.z)); ym = Math.max(ym, Math.abs(Math.atan2(Math.sin(h.yaw - c.yaw), Math.cos(h.yaw - c.yaw))) * 57.3); if (h.side > 0.5) foe++; });
  const ok = put.length === +N && got.length === +N && dm < 0.05 && ym < 1 && !foe && !picks && !errs.length; if (!ok) bad++;
  console.log(`${map.padEnd(16)} deaths ${N} · host placed ${put.length}, friend came back ${got.length} · apart at most ${(dm * 100).toFixed(1)} cm, ${ym.toFixed(2)}° · places ${new Set(put.map((h) => h.x.toFixed(1) + h.z.toFixed(1))).size}, on the enemy's half ${foe} · picks on the client ${picks} ${ok ? 'OK' : 'BAD ' + errs.slice(0, 2).join(' | ')}`);
  await ctx.close();
}
console.log(bad ? 'RESPAWNNET_FAILED' : 'RESPAWNNET_OK'); await b.close(); srv.close(); process.exit(bad ? 1 : 0);
