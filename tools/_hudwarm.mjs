// v73a the first time a HUD element shows (user 12-29: the game stops for a moment). Chrome paints the HUD with Skia, and the first use of
// every effect (a medal's drop shadow and flash, a blurred panel, a gradient ring …) builds a GPU pipeline while the page waits: up to
// 0.3 s at the first kill of a player's first visit (Chrome trace: RasterDecoder EndRaster → graphite addRenderPass). A fresh browser
// profile each run, a quiet match, then the HUD's elements one after another: the longest gap between two frames in the 0.7 s after each.
//   node tools/_hudwarm.mjs [runs=2] [nvidia|intel]      FILE=tools/out/base.html (another build)  MAP=warehouse  QUALITY=high  VIEW=1920x1080
import fs from 'node:fs';
import { chromium } from 'playwright';
import { cdnCache, gpuArgs, serveRoot } from './pw.mjs';
const [RUNS = '2', GPU = 'nvidia'] = process.argv.slice(2), srv = await serveRoot(), luid = (await gpuArgs(GPU)) || [], all = [];
const [VW, VH] = (process.env.VIEW || '1920x1080').split('x').map(Number);
const MEDALS = [...fs.readFileSync(new URL('../src/14b_emblems.js', import.meta.url), 'utf8').matchAll(/^  (\w+): +\{ name/gm)].map((m) => m[1]).filter((id) => !['kill', 'first', 'specialforce'].includes(id)); // (every other medal, each after the one before)
for (let k = 0; k < +RUNS; k++) {
  const b = await chromium.launch({ channel: 'chrome', headless: !process.env.HEADED, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', ...luid] });
  const p = await b.newPage({ viewport: { width: VW, height: VH }, deviceScaleFactor: 1 }); p.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 160))); await cdnCache(p);
  await p.goto(srv.url(process.env.FILE || 'index.html')); await p.waitForFunction(() => window.app && window.SF2, null, { timeout: 60000 });
  const r = await p.evaluate(async ([map, q, medals]) => {
    const S = SF2.Settings.data; S.quality = q; Object.assign(S.lobby, { map: SF2.MAPS.findIndex((x) => x.id === map), rule: 'tdm', pm: 'ai_tdm', mode: 'general', allies: 1, enemies: 1 }); app.audio.init();
    let last = performance.now(), gap = 0; const g = []; const raf = (t) => { const n = performance.now(); gap = Math.max(gap, n - last); last = n; requestAnimationFrame(raf); }; requestAnimationFrame(raf);
    const t0 = performance.now(); await app.startMatch(); const load = performance.now() - t0, m = app.match, H = app.hud, D = SF2.WEAPON_DEFS, wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
    for (const b of m.bots) { b.ai.update = () => {}; b.ai.perceive = () => {}; } // (nobody fights)
    while (m.phase !== 'live') await wait(100); await wait(3000); m.player.hp = 100;
    const step = async (name, f) => { gap = 0; last = performance.now(); f(); await wait(700); g.push([name, Math.round(gap)]); };
    await step('(nothing)', () => {}); await step('hit marker', () => H.hitmarker('body')); await step('hit marker, head', () => H.hitmarker('head')); await step('hit marker, kill', () => H.hitmarker('kill'));
    await step('points', () => H.points('+100  擊殺')); await step('kill feed', () => H.killfeed('玩家', 'alpha', D.m4a1, 'Viper', 'bravo', true, true)); await step('medal (flash)', () => H.emblem('kill')); await wait(1300);
    await step('medal (slam)', () => H.emblem('first')); await wait(1300); await step('medal, gold', () => H.emblem('specialforce')); await wait(1300); for (const id of medals) { await step('medal: ' + id, () => H.emblem(id)); await wait(1300); } await step('kill note', () => H.killNote('Viper', 'headshot')); await step('announcement', () => H.announce('KILLING SPREE', '連殺')); await step('lucky', () => H.lucky(100));
    await step('hurt: red edge, direction', () => H.damage(30, 0.6)); await step('low health', () => { m.player.hp = 12; }); m.player.hp = 100; await step('reload bar', () => H.setReload(0.5)); H.setReload(-1); await step('spawn shield', () => { m.player.spawnProtect = 0.6; });
    await step('hint, toast, prompt', () => { H.hint('按 R 換彈'); H.toast('拾取 M4A1'); H.interact('[E] 拾取 M4A1'); }); await step('scoreboard', () => app.input.keys.add('Tab')); app.input.keys.delete('Tab'); await step('you died', () => H.showDeath(true, 'Viper', 'M4A1', true)); H.showDeath(false); await step('killcam bars', () => H.killcam(true, 'Viper', D.m4a1)); H.killcam(false); H.el.root.classList.remove('kcHide');
    await step('scope', () => H.setScope(true, 1, 'bender')); H.setScope(false, 0); await step('loadout cards', () => app.showLoadoutPicker(1, 0)); await step('grenade warning', () => { H.nadeWarnings = ((o) => (l) => o.call(H, [{ angle: 1 }]))(H.nadeWarnings); }); delete H.nadeWarnings;
    return { load: Math.round(load), g, gpu: app.gpuShort };
  }, [process.env.MAP || 'warehouse', process.env.QUALITY || 'high', MEDALS]);
  all.push(r); await b.close();
}
console.log(`${process.env.FILE || 'index.html'} · ${all[0].gpu} · load ${all.map((r) => r.load).join(' / ')} ms · longest frame gap (ms) in the 0.7 s after each element first shows, ${RUNS} fresh profiles`);
for (let i = 0; i < all[0].g.length; i++) console.log('  ' + all[0].g[i][0].padEnd(28) + all.map((r) => String(r.g[i][1]).padStart(6)).join(''));
console.log('  ' + 'over 33 ms, together'.padEnd(28) + all.map((r) => String(r.g.reduce((s, [, v]) => s + (v > 33.4 ? v : 0), 0)).padStart(6)).join(''));
srv.close(); process.exit(0);
