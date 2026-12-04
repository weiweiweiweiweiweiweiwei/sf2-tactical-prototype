// SF2 Tactical — desktop shell (12-02, user 2A). The game itself is the web page (GitHub Pages): this window only
//  · runs it on the discrete GPU (a hybrid laptop's browser may pick the integrated one: 18.6 → 2.8 ms a frame measured),
//  · has no address bar / tabs, no pointer-lock or fullscreen prompts, F11 = fullscreen,
//  · keeps the downloaded map data in its own cache, and picks up every game update without a reinstall.
// Nothing of the computer is exposed to the page (no Node, sandboxed, isolated); links off the game open in the real browser.
//   npm start                                 (the published game)
//   npm start -- --url http://127.0.0.1:8080/  (a local build)
const { app, BrowserWindow, shell, Menu, dialog } = require('electron');
const path = require('path');

const GAME = 'https://weiweiweiweiweiweiweiwei.github.io/sf2-tactical-prototype/';
const ui = process.argv.indexOf('--url'), URL0 = ui > 0 ? process.argv[ui + 1] : GAME;

app.commandLine.appendSwitch('force_high_performance_gpu'); // DXGI: ask Windows for the high-performance adapter
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required'); // music / menu sounds without a first click
app.commandLine.appendSwitch('disable-renderer-backgrounding');

const sameSite = (u) => { try { const a = new URL(u), b = new URL(URL0); return a.origin === b.origin && a.pathname.startsWith(b.pathname); } catch (e) { return false; } };

function open() {
  Menu.setApplicationMenu(null);
  const win = new BrowserWindow({
    width: 1600, height: 900, minWidth: 960, minHeight: 540, backgroundColor: '#000000', title: 'SF2 Tactical', show: false,
    icon: path.join(__dirname, 'icon.ico'), // the claw mark from the web page's favicon (taskbar / title bar)
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, spellcheck: false },
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!sameSite(url)) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
    else if (input.key === 'F5' || (input.control && input.key.toLowerCase() === 'r')) { if (win.webContents.getURL().startsWith('data:')) win.loadURL(URL0); else win.webContents.reloadIgnoringCache(); e.preventDefault(); }
    else if (input.key === 'F12') { win.webContents.toggleDevTools(); e.preventDefault(); }
  });
  // the page asks before leaving a match (beforeunload); Electron would silently keep the window open — ask in a real dialog
  win.webContents.on('will-prevent-unload', (e) => {
    const r = dialog.showMessageBoxSync(win, { type: 'question', buttons: ['離開', '繼續遊戲'], defaultId: 1, cancelId: 1, title: 'SF2 Tactical', message: '對戰還在進行，確定要離開嗎？' });
    if (r === 0) e.preventDefault(); // (preventDefault here = ignore the page's objection and close)
  });
  win.webContents.on('did-fail-load', (e, code, desc, url, main) => {
    if (!main) return;
    win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<body style="background:#111;color:#ddd;font:16px sans-serif;display:grid;place-items:center;height:100vh;margin:0">
      <div style="text-align:center">連不上遊戲伺服器（${desc}）<br><br>請確認網路，再按 F5 重試。</div></body>`));
  });
  win.loadURL(URL0);
}

app.whenReady().then(open);
app.on('window-all-closed', () => app.quit());
