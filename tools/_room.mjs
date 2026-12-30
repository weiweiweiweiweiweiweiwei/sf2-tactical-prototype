// v27 rooms, end to end over real Supabase + WebRTC: two browser profiles (= two computers).
// hub → create room → friend joins by code → team switch / settings sync → both start together → back to the room
// → second match → host leaves mid-match → drop-in → host leaves the room (friend takes it over) → the room goes public
// → old host rejoins it from the hub's list
// v68p: 建立房間 opens the mode select (SF2's create-room screen) first; every room is listed; the new host switches to 團隊死鬥 and the
// AI off (v68x: no bots, empty slots), locks the room with 1234 → listed with 🔒, a wrong password is refused, the right one lets
// the old host in on the smaller team; a match there has no bots; unlock
// node tools/_room.mjs [shots]   (shots → screenshots in tools/out/room_*.png)   SERVER=http://127.0.0.1:8787: another match server (server/, npm start) than the live one
import { chromium } from 'playwright'; import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const ROOT = process.cwd(), T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript' }, SHOTS = process.argv[2] === 'shots';
const srv = http.createServer((q, s) => { const p = path.join(ROOT, decodeURIComponent(new URL(q.url, 'http://x').pathname)); if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': T[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(s); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}/index.html` + (process.env.SERVER ? '?server=' + encodeURIComponent(process.env.SERVER) : ''), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--autoplay-policy=no-user-gesture-required', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'] });
const mk = async () => (await b.newContext({ viewport: { width: 1440, height: 860 } })).newPage();
const H = await mk(), C = await mk(), errs = [];
for (const [p, k] of [[H, 'H'], [C, 'C']]) { p.on('pageerror', (e) => errs.push(k + ' ' + e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(k + ' ' + m.text()); }); }
let fails = 0; const ok = (cond, what, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${what}${extra ? '  · ' + extra : ''}`); if (!cond) fails++; };
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `tools/out/room_${name}.png` }); };
const wait = (p, fn, arg, ms = 30000) => p.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
const st = (p) => p.evaluate(() => ({ state: app.state, role: app.room && app.room.role, code: app.room && app.room.code, online: !!(app.room && app.room.online), phase: app.room && app.room.phase, members: app.room ? app.room.members.map((m) => `${m.name}/${m.team}/${m.st}${m.host ? '/H' : ''}`) : [] }));

for (const [p, nick] of [[H, 'Wei'], [C, 'Ming']]) {
  await p.goto(base); await p.waitForFunction(() => window.app && window.SF2 && app.dir);
  await p.evaluate((nick) => { const S = SF2.Settings.data; S.nick = nick; S.quality = 'low'; S.hdri = false; document.getElementById('hubNick').value = nick; Object.assign(S.lobby, { map: 0, rule: 'tdm', mode: 'general', allies: 3, enemies: 3 }); }, nick);
}
ok(await H.evaluate(() => app.state === 'hub' && document.getElementById('hub').classList.contains('on')), 'starts in the hub (大廳)');
await shot(H, 'hub');

// 1. create a room: 建立房間 → the mode select (4 tabs, AI 模式 → 虛擬對戰) → 建立房間; it has a 6-digit code before any match
await H.click('#hubCreate');
ok(await wait(H, () => document.getElementById('hubModeModal').classList.contains('on'), null, 5000), 'create opens the mode select (選擇模式)');
ok(await H.evaluate(() => document.querySelectorAll('#hmTabs button').length === 4 && [...document.querySelectorAll('#hmTabs button')].map((b) => b.textContent).join().includes('AI')), 'mode select: 經典 / 休閒 / AI / 所有 tabs');
await H.evaluate(() => { [...document.querySelectorAll('#hmTabs button')].find((b) => b.dataset.t === 'classic').click(); }); await sleep(200);
ok(await H.evaluate(() => { const l = [...document.querySelectorAll('#hmList button')]; return l.length > 1 && l.every((b) => b.querySelector('em.ai')); }), 'classic tab: its modes, each with 可加 AI (v68x)');
await H.evaluate(() => { [...document.querySelectorAll('#hmTabs button')].find((b) => b.dataset.t === 'ai').click(); }); await sleep(200);
await H.evaluate(() => { document.querySelector('#hmList button[data-k="ai_tdm"]').click(); }); await sleep(200);
ok(await H.evaluate(() => document.getElementById('hmName').textContent === '虛擬對戰' && /可玩地圖 \d+ 張/.test(document.getElementById('hmMaps').textContent)), 'AI tab: 虛擬對戰 picked, its maps listed');
await shot(H, 'mode_select');
await H.click('#hmCreate');
const created = await wait(H, () => app.room && app.room.online, null, 20000);
const code = await H.evaluate(() => app.room.code);
ok(created && /^\d{6}$/.test(code), 'room created with a 6-digit code', code);
await H.click('#lbInvite'); await sleep(300);
ok(await H.evaluate(() => document.getElementById('lbInvPop').classList.contains('on') && document.getElementById('lbInvLinkTxt').value.endsWith('?room=' + app.room.code)), 'invite pop-up: link + code');
await shot(H, 'host_invite');
await H.mouse.click(300, 600); await sleep(200);
ok(await H.evaluate(() => !document.getElementById('lbInvPop').classList.contains('on')), 'pop-up closes on an outside click');

// 2. friend joins by typing the code in the hub
await C.click('#hubJoinOpen'); await sleep(300);
await C.type('#hubCode', code.slice(0, 3) + code.slice(3), { delay: 30 });
ok(await C.evaluate(() => document.getElementById('hubCode').value), 'code box formats as you type', await C.evaluate(() => document.getElementById('hubCode').value));
await shot(C, 'hub_join');
const t0 = Date.now(); await C.click('#hubJoinGo');
const inRoom = await wait(C, () => app.state === 'lobby' && app.room && app.room.entered, null, 30000);
ok(inRoom, 'friend is in the room', `${Date.now() - t0} ms`);
await sleep(500);
const h1 = await st(H), c1 = await st(C);
ok(h1.members.length === 2 && c1.members.length === 2, 'both see 2 members', JSON.stringify(h1.members));
ok(await H.evaluate(() => [...document.querySelectorAll('#lbListA li.human .nm, #lbListB li.human .nm')].map((e) => e.textContent).join(',').includes('Ming')), "host's team list shows the friend");
await shot(H, 'host_with_friend'); await shot(C, 'guest_room');

// 3. team switch (guest) + settings sync (host)
await C.click('#lbJoinB'); await sleep(800);
ok((await st(H)).members.some((m) => m.startsWith('Ming/bravo')), 'friend switched to bravo (host sees it)');
await H.evaluate(() => { document.querySelectorAll('#lbMaps button')[1].click(); }); await sleep(600);
const syncMap = await C.evaluate(() => app.roomCfg().map); ok(syncMap === 1, 'host picks map 2 → friend sees it', String(syncMap));
await H.evaluate(() => { document.querySelectorAll('#lbMaps button')[0].click(); }); await sleep(400);
ok(await C.evaluate(() => document.getElementById('lobby').classList.contains('guest') && document.getElementById('lbStart').textContent.includes('準備')), "friend: settings read-only, the button is 準備 (F5)");

// 3b. v64c SF2's ready check: not ready → the host's start leaves the friend in the room (he can join it); the armory is 備戰中
await C.click('#lbWarehouse'); await sleep(700);
ok(await H.evaluate(() => [...document.querySelectorAll('#lbListB li.human .st')].some((e) => e.textContent === '備戰中')), "friend in the armory: the host's list says 備戰中");
await C.click('#whClose'); await sleep(700);
await H.click('#lbStart');
ok(await wait(H, () => app.state === 'playing' && app.match && app.match.net, null, 60000), 'host started alone');
await sleep(1500);
ok(await C.evaluate(() => app.state === 'lobby' && document.getElementById('lbStart').textContent.includes('加入對戰')), 'friend (not ready) stayed in the room, offered 加入對戰');
await H.evaluate(() => app.returnToLobby()); await wait(H, () => app.state === 'lobby', null, 10000); await sleep(800);
await C.click('#lbStart'); await sleep(700); // 準備
ok(await H.evaluate(() => [...document.querySelectorAll('#lbListB li.human .st')].some((e) => e.textContent === '已準備')), "friend pressed 準備: the host's list says 已準備");
ok(await C.evaluate(() => document.getElementById('lbStart').textContent.includes('取消準備')), "friend's button turns 取消準備");

// 4. match 1: host presses GO → countdown on both → both play
await H.click('#lbStart'); await sleep(700);
ok(await C.evaluate(() => app.state === 'countdown' && document.getElementById('lbCount').classList.contains('on')), 'friend sees the countdown too');
const t1 = Date.now();
const both = (await wait(H, () => app.state === 'playing' && app.match && app.match.net, null, 60000)) && (await wait(C, () => app.state === 'playing' && app.match && app.match.net && app.match.net.ready, null, 60000));
ok(both, 'match 1: both in the match', `${Date.now() - t1} ms after the countdown`);
await sleep(1500);
const m1 = { h: await H.evaluate(() => ({ humans: app.match.humans.map((x) => x.name + '/' + x.team), bots: app.match.bots.length })), c: await C.evaluate(() => ({ team: app.match.player.team, ghosts: app.match.net.ghosts.size })) };
ok(m1.h.humans.length === 1 && m1.c.team === 'bravo', 'host runs the friend (bravo) in the match', JSON.stringify(m1));
ok(m1.h.bots > 0, '虛擬對戰 has AI bots', String(m1.h.bots));
await shot(C, 'guest_match');

// 5. match ends → both back in the same room
await H.evaluate(() => app.match.endMatch('alpha'));
ok(await wait(C, () => app.state === 'ended', null, 8000), 'friend gets the end screen');
await H.click('#endBack'); await C.click('#endBack');
const back = (await wait(H, () => app.state === 'lobby', null, 10000)) && (await wait(C, () => app.state === 'lobby', null, 10000));
await sleep(600);
const h2 = await st(H), c2 = await st(C);
ok(back && h2.phase === 'room' && h2.members.length === 2 && h2.members.every((m) => m.includes('/room') || m.endsWith('/H')), 'both back in the same room', JSON.stringify(h2.members));

// 6. match 2 on the same connection; the host leaves it mid-way → everyone back in the room
await C.click('#lbStart'); await sleep(700); // 準備 again (back from a match = not ready)
await H.click('#lbStart');
const both2 = (await wait(H, () => app.state === 'playing' && app.match && app.match.humans.length === 1, null, 60000)) && (await wait(C, () => app.state === 'playing' && app.match && app.match.net && app.match.net.ready, null, 60000));
ok(both2, 'match 2 on the same room connection');
await H.evaluate(() => app.returnToLobby());
ok(await wait(C, () => app.state === 'ended', null, 8000), 'host left the match → it ends for the friend');
await C.click('#endBack');
ok((await wait(H, () => app.state === 'lobby', null, 10000)) && (await wait(C, () => app.state === 'lobby', null, 10000)), 'both back in the room again');

// 7. friend drops into a running match (leaves it, then 加入對戰)
await C.click('#lbStart'); await sleep(700);
await H.click('#lbStart');
await wait(C, () => app.state === 'playing' && app.match && app.match.net && app.match.net.ready, null, 60000);
await C.evaluate(() => app.returnToLobby()); await wait(C, () => app.state === 'lobby', null, 10000); await sleep(500);
ok(await C.evaluate(() => document.getElementById('lbStart').textContent.includes('加入對戰')), 'friend left the match: room offers 加入對戰');
await C.click('#lbStart');
ok(await wait(C, () => app.state === 'playing' && app.match && app.match.net && app.match.net.ready, null, 60000), 'friend dropped back into the running match');
await H.evaluate(() => app.returnToLobby()); await wait(C, () => app.state === 'ended', null, 8000); await C.click('#endBack');
await wait(H, () => app.state === 'lobby', null, 10000); await wait(C, () => app.state === 'lobby', null, 10000); await sleep(500);

// 8. host leaves the room → the friend takes it over (same code)
await H.click('#lbLeave');
ok(await H.evaluate(() => app.state === 'hub' && !app.room), 'host is back in the hub');
const took = await wait(C, () => app.room && app.room.role === 'host' && app.room.online, null, 30000);
const c3 = await st(C);
ok(took && c3.code === code, 'friend became the host of the same room', JSON.stringify(c3));
await shot(C, 'guest_took_over');

// 9. v68p every room is listed without making it public; the new host switches to 團隊死鬥 (people only) and locks it with 1234
const listed = await wait(H, (code) => !!document.querySelector(`#hubRooms button[data-code="${code}"]`), code, 20000);
ok(listed, 'the room shows in the hub list (public by default)');
await C.evaluate(() => document.querySelector('#ddRule .ddl button[data-v="tdm"]').click()); await sleep(500);
await C.evaluate(() => document.querySelector('#ddDiff .ddl button[data-v="-1"]').click()); await sleep(500); // (v68x the AI switch: off = people only)
ok(await C.evaluate(() => app.roomCfg().pm === 'tdm' && document.getElementById('lobby').classList.contains('pvp') && document.querySelectorAll('#lbListA li.empty, #lbListB li.empty').length > 0), 'host switched to 團隊死鬥 and the AI off: no bots, empty slots (空位)');
await C.click('#lbLock'); await sleep(200); await C.fill('#lbPwIn', '1234'); await C.click('#lbPwSet'); await sleep(300);
ok(await C.evaluate(() => app.room.pw === '1234' && document.getElementById('lbLock').textContent.includes('已上鎖')), 'host locked the room (🔒 已上鎖)');
const lockedRow = await wait(H, (code) => { const b = document.querySelector(`#hubRooms button[data-code="${code}"]`); const row = b && b.closest('.room'); return !!(row && row.querySelector('.lock') && !row.querySelector('i.ai')); }, code, 20000);
ok(lockedRow, 'locked room still listed, with 🔒 and no AI tag');
await shot(H, 'hub_locked');
await H.click(`#hubRooms button[data-code="${code}"]`);
ok(await wait(H, () => document.getElementById('hubPwModal').classList.contains('on'), null, 5000), 'joining a locked room asks for the password');
await H.fill('#hpIn', '0000'); await H.click('#hpGo');
ok(await wait(H, () => document.getElementById('hubPwModal').classList.contains('on') && document.getElementById('hpMsg').textContent.includes('密碼'), null, 30000), 'wrong password refused', await H.evaluate(() => document.getElementById('hpMsg').textContent));
await shot(H, 'hub_pw_wrong');
await H.fill('#hpIn', '1234'); await H.click('#hpGo');
ok(await wait(H, () => app.state === 'lobby' && app.room && app.room.entered && app.room.role === 'guest', null, 30000), 'right password: the old host rejoins as a guest');
await sleep(600); const c4 = await st(C); ok(c4.members.length === 2, 'new host sees 2 members', JSON.stringify(c4.members));
const tms = c4.members.map((m) => m.split('/')[1]); ok(tms[0] !== tms[1], 'people-only room: the joiner goes to the smaller team', JSON.stringify(c4.members));

// 10. a 團隊死鬥 match: people only
await H.click('#lbStart'); await sleep(700); await C.click('#lbStart');
const pvp = (await wait(C, () => app.state === 'playing' && app.match && app.match.humans.length === 1, null, 60000)) && (await wait(H, () => app.state === 'playing' && app.match && app.match.net && app.match.net.ready, null, 60000));
ok(pvp && (await C.evaluate(() => app.match.bots.length)) === 0, '團隊死鬥 match: no bots, 2 people');
await C.evaluate(() => app.returnToLobby()); await wait(H, () => app.state === 'ended', null, 8000); await H.click('#endBack');
await wait(C, () => app.state === 'lobby', null, 10000); await sleep(500);
await C.click('#lbLock'); await sleep(200); await C.click('#lbPwOff'); await sleep(300);
ok(await C.evaluate(() => !app.room.pw && document.getElementById('lbLock').textContent.includes('公開')), 'host unlocked the room (🔓 公開)');

if (errs.length) console.log('ERRORS', errs.slice(0, 10));
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
await b.close(); srv.close();
