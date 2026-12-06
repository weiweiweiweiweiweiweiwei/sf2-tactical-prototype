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
    this.mp = this._post('stats_match_start', { sid: this.sid, map: m.def.id, pm: c.pm || '', rule: m.rule, net: net ? 'guest' : humans > 1 ? 'host' : 'solo',
      humans, bots: m.combatants.filter((x) => x.isBot).length, diff: DIFFICULTY[c.difficulty] ? DIFFICULTY[c.difficulty].name : String(c.difficulty ?? '') });
  }
  // finished = the result screen (App.onMatchEnd); otherwise left early (App._teardownMatch, the tab closed)
  matchEnd(m, finished, keep = false) {
    if (!this.on || !this.mp) return;
    const mp = this.mp, sid = this.msid, p = m && m.player; this.mp = null;
    const result = !finished ? 'quit' : !m.winner ? 'draw' : m.winner === p.team ? 'win' : 'lose';
    const body = { sid, finished, result, dur: Math.round((performance.now() - this.mt0) / 1000), k: p ? p.kills : null, d: p ? p.deaths : null, a: p ? p.assists : null, score: p ? p.score : null };
    mp.then((mid) => { if (mid) this._post('stats_match_end', { ...body, mid }, keep); });
  }
}

export { PlayStats };
