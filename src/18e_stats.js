import { DIFFICULTY, Settings } from './01_core.js';
/* =====================================================================
   v68t PLAY STATISTICS (user 12-05 1A; 2B: players are not told) — who opens the game, how long it stays open, who is on now,
   every match (map, mode, solo / host / guest, how long, kills / deaths, finished or quit). Written to the Supabase project
   sf2-tactical (Tokyo, free) through four functions (stats_open / stats_beat / stats_match_start / stats_match_end); the
   tables are not readable with this public key — read them in the Supabase dashboard (views stats_online / stats_daily /
   stats_people) or ask Claude to query them.
   - Only on the published game (GitHub Pages, the desktop app loads the same page), never from automated browsers
     (navigator.webdriver: our test tools) or local copies. window.__statsForce = test rows (test = true, left out of the views).
   - Who: the nickname, the friend code if any, and an anonymous id kept in this browser (the same computer = the same person).
     No IP addresses, no real names.
   - Time open: one beat a minute (last_seen); a beat that finds no open session (the tab slept for hours) opens a new one.
   - A match closed with the tab keeps ended_at empty: its length is then the session's last beat.
   ===================================================================== */
const STATS_URL = 'https://xdacaaxopfntdwpvrdky.supabase.co/rest/v1/rpc/', STATS_KEY = 'sb_publishable_MSc9txrWU-lZSOvIFpcyXw_gJns4kXO';
const STATS_HOST = 'weiweiweiweiweiweiweiwei.github.io', CID_KEY = 'sf2stats.cid';

class PlayStats {
  constructor(app) {
    this.app = app; this.test = !!window.__statsForce;
    this.on = this.test || (location.hostname === STATS_HOST && !navigator.webdriver);
    this.sid = null; this.mp = null; this.mt0 = 0;
    if (!this.on) return;
    this.cid = this._cid(); this.open();
    setInterval(() => this.beat(), 60e3);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.beat(); });
    addEventListener('pagehide', () => { this.matchEnd(this.app.match, false, true); this.beat(true); });
  }
  _cid() {
    try { let c = localStorage.getItem(CID_KEY); if (!c) { c = crypto.randomUUID(); localStorage.setItem(CID_KEY, c); } return c; } catch (e) { return 'nostore-' + Math.random().toString(36).slice(2, 10); }
  }
  _post(fn, p, keep = false) {
    return fetch(STATS_URL + fn, { method: 'POST', headers: { apikey: STATS_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ p }), keepalive: keep })
      .then((r) => (r.ok && r.status !== 204 ? r.json() : null)).catch(() => null);
  }
  _who() { const F = this.app.friends; return { nick: Settings.data.nick || null, friend: (F && F.me && F.me.code) || null }; }
  open() {
    const a = this.app, ua = navigator.userAgent, q = new URLSearchParams(location.search);
    let ref = q.get('room') ? 'invite' : '';
    if (!ref) try { ref = document.referrer ? new URL(document.referrer).hostname : ''; } catch (e) { /* */ }
    const br = /Electron\//.test(ua) ? 'Desktop' : /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'other';
    const ver = (ua.match(/(?:Edg|OPR|Firefox|Chrome|Version)\/(\d+)/) || [])[1];
    const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : 'other';
    let build = ''; try { build = new Date(document.lastModified).toISOString().slice(0, 16); } catch (e) { /* */ }
    let tz = ''; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { /* */ }
    this.sid = crypto.randomUUID(); this.mp = null;
    return this._post('stats_open', { sid: this.sid, cid: this.cid, ...this._who(), ref, entry: q.get('room') ? 'room' : 'home', desktop: /Electron\//.test(ua),
      browser: br + (ver && br !== 'Desktop' ? ' ' + ver : ''), os, gpu: a.gpuName || '', igpu: !!a.gpuIntegrated, quality: Settings.data.quality,
      screen: `${screen.width}x${screen.height}@${Math.round(devicePixelRatio * 100) / 100}`, lang: navigator.language, tz, build, test: this.test });
  }
  _state() { const a = this.app; return a.match ? a.state : a.room ? 'room' : 'hub'; }
  async beat(keep = false) {
    if (!this.on || !this.sid) return;
    const a = this.app, ok = await this._post('stats_beat', { sid: this.sid, st: this._state(), map: a.match && a.match.def ? a.match.def.id : null, ...this._who() }, keep);
    if (ok === false && !keep) this.open(); // the session was closed (the tab slept for hours): a new one
  }
  // Match: after the loading screen, when the player can move (App.startMatch)
  matchStart(m, net) {
    if (!this.on || !this.sid) return;
    this.matchEnd(null, false);
    const a = this.app, r = a.room, humans = r && r.members ? r.members.length : 1, c = m.config || {};
    this.mt0 = performance.now(); this.msid = this.sid;
    this.had = this._tally(m.player); // v74c a friend who comes back into a match has his score back (v74a), and a row of its own for each time: this one counts from here
    this.mp = this._post('stats_match_start', { sid: this.sid, map: m.def.id, pm: c.pm || '', rule: m.rule, net: net ? 'guest' : humans > 1 ? 'host' : 'solo',
      humans, bots: m.combatants.filter((x) => x.isBot).length, diff: DIFFICULTY[c.difficulty] ? DIFFICULTY[c.difficulty].name : String(c.difficulty ?? '') });
  }
  _tally(p) { return [p.kills, p.deaths, p.assists, p.score]; }
  // finished = the result screen (App.onMatchEnd); otherwise left early (App._teardownMatch, the tab closed)
  matchEnd(m, finished, keep = false) {
    if (!this.on || !this.mp) return;
    const mp = this.mp, sid = this.msid, p = m && m.player, [k, d, a, score] = p ? this._tally(p).map((x, i) => x - this.had[i]) : [null, null, null, null]; this.mp = null;
    const result = !finished ? 'quit' : !m.winner ? 'draw' : m.winner === p.team ? 'win' : 'lose';
    const body = { sid, finished, result, dur: Math.round((performance.now() - this.mt0) / 1000), k, d, a, score };
    mp.then((mid) => { if (mid) this._post('stats_match_end', { ...body, mid }, keep); });
  }
}

/* v68x FEEDBACK (user 12-21): the hub's ⚑ 回報 and the pause menu's 回報問題 open one window; it posts to the Edge Function
   sf2-feedback (stored in sf2_feedback, mailed to the owner when set up; read on admin/index.html). Works on every copy of the
   game (Pages, desktop app, local file), unlike the statistics. */
const FB_URL = 'https://xdacaaxopfntdwpvrdky.supabase.co/functions/v1/sf2-feedback';
const NOTICE_KEY = 'sf2.fbNotice'; // '1' = the player ticked 以後不再通知
class Feedback {
  constructor(app) {
    this.app = app; this.kind = 'bug'; const $ = (id) => document.getElementById(id); this.$ = $;
    $('fbClose').onclick = () => this.close(); $('fbModal').onclick = (e) => { if (e.target === $('fbModal')) this.close(); };
    $('fbModal').addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); this.close(); } else if (e.key === 'Enter' && e.ctrlKey) this.send(); });
    $('fbModal').addEventListener('keyup', (e) => e.stopPropagation());
    $('fbKind').querySelectorAll('button').forEach((b) => { b.onclick = () => { this.kind = b.dataset.v; this.mark(); }; });
    $('fbSend').onclick = () => this.send();
    $('fnX').onclick = $('fnClose').onclick = () => this.closeNotice(); $('fnGo').onclick = () => { this.closeNotice(); this.kind = 'idea'; this.open(); };
    $('fbNotice').addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); this.closeNotice(); } });
    $('fbNotice').addEventListener('keyup', (e) => e.stopPropagation());
    this.notice();
  }
  // v72a (user 12-23): once per visit until 以後不再通知 is ticked. Not for our test tools (navigator.webdriver) unless window.__noticeForce.
  notice() {
    if (navigator.webdriver && !window.__noticeForce) return;
    try { if (localStorage.getItem(NOTICE_KEY) === '1') return; } catch (e) { /* storage off: shown every time */ }
    this.$('fbNotice').classList.add('on'); this.$('fnClose').focus();
  }
  closeNotice() {
    if (this.$('fnNever').checked) try { localStorage.setItem(NOTICE_KEY, '1'); } catch (e) { /* */ }
    this.$('fbNotice').classList.remove('on');
  }
  mark() { this.$('fbKind').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === this.kind)); }
  open() {
    const $ = this.$; if (document.pointerLockElement) document.exitPointerLock();
    $('fbMsg').textContent = ''; $('fbMsg').className = ''; $('fbSend').disabled = false; this.mark();
    $('fbModal').classList.add('on'); setTimeout(() => $('fbBody').focus(), 30);
  }
  close() { this.$('fbModal').classList.remove('on'); }
  get isOpen() { return this.$('fbModal').classList.contains('on'); }
  _ctx() {
    const a = this.app, m = a.match, L = Settings.data.lobby, ua = navigator.userAgent;
    let build = ''; try { build = new Date(document.lastModified).toISOString().slice(0, 16); } catch (e) { /* */ }
    return { build, where: location.protocol === 'file:' ? 'file' : location.hostname, desktop: /Electron\//.test(ua), state: m ? a.state : a.room ? 'room' : 'hub',
      map: m && m.def ? m.def.id : '', mode: (m && m.config && m.config.pm) || L.pm || '', net: a.room ? a.room.role : 'solo', bots: m ? m.bots.length : '',
      ua: ua.slice(0, 200), gpu: a.gpuName || '', quality: Settings.data.quality, screen: `${screen.width}x${screen.height}@${devicePixelRatio}`, lang: navigator.language };
  }
  async send() {
    const $ = this.$, body = $('fbBody').value.trim(), msg = $('fbMsg');
    if (!body) { msg.textContent = '請先寫下想回報的內容'; $('fbBody').focus(); return; }
    $('fbSend').disabled = true; msg.className = ''; msg.textContent = '送出中…';
    const st = this.app.stats; let cid = st && st.cid;
    if (!cid) try { cid = localStorage.getItem(CID_KEY); if (!cid) { cid = crypto.randomUUID(); localStorage.setItem(CID_KEY, cid); } } catch (e) { cid = 'nostore'; }
    try {
      const r = await fetch(FB_URL, { method: 'POST', headers: { apikey: STATS_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: this.kind, body, contact: $('fbContact').value.trim(), nick: Settings.data.nick || '', cid, sid: st && st.sid, ctx: $('fbCtx').checked ? this._ctx() : null }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.message || `HTTP ${r.status}`);
      msg.className = 'ok'; msg.textContent = '已送出，謝謝你的回報！'; $('fbBody').value = '';
      setTimeout(() => { if (msg.className === 'ok') this.close(); }, 1600);
    } catch (e) { msg.textContent = '送出失敗：' + (e.message || e) + '（檢查網路後再試一次）'; }
    $('fbSend').disabled = false;
  }
}

export { PlayStats, Feedback };
