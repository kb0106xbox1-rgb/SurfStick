const { app, BrowserWindow, ipcMain, nativeImage, shell, session, utilityProcess, webContents } = require('electron');
const { ElectronBlocker } = require('@ghostery/adblocker-electron');
const path = require('path');
const { pathToFileURL } = require('url');
// original-fs treats .asar archives as ordinary files, which a file manager needs.
const fs = require('original-fs');
const fsp = fs.promises;

// The app used to be called PadPilot, then Thumbstick: bring the latest one's bookmarks, history and sign-ins along once.
const profile = app.getPath('userData');
const savedAt = (dir) => { try { return fs.statSync(path.join(dir, 'settings.json')).mtimeMs; } catch { return 0; } };
const oldProfile = ['Thumbstick', 'PadPilot'].map((n) => path.join(app.getPath('appData'), n)).sort((a, b) => savedAt(b) - savedAt(a))[0];
if (path.dirname(profile) === app.getPath('appData') && !savedAt(profile) && savedAt(oldProfile)) {
  // File by file, so anything the old app still has open is skipped without losing the rest.
  for (const name of ['settings.json', 'adblock.bin', 'Local State', 'Partitions']) {
    try { fs.cpSync(path.join(oldProfile, name), path.join(profile, name), { recursive: true, filter: (p) => !/Cache$/i.test(p) }); } catch { /* in use or missing */ }
  }
}

// An error box would sit behind a full-screen app and block it from closing, so note errors in a file instead.
process.on('uncaughtException', (e) => {
  try { fs.appendFileSync(path.join(app.getPath('userData'), 'errors.log'), `${new Date().toISOString()} ${e.stack}\n`); } catch { /* nothing more to do */ }
});

let win;
const isWeb = (u) => /^(https?:|about:blank)/i.test(u);
const send = (channel, data) => { if (win && !win.isDestroyed()) win.webContents.send(channel, data); };

// ---------- file operations ----------
const exists = (p) => fsp.lstat(p).then(() => true, (e) => { if (e.code === 'ENOENT') return false; throw e; });
const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

async function freeName(dir, name) {
  const { name: stem, ext } = path.parse(name);
  let candidate = path.join(dir, name);
  for (let i = 1; await exists(candidate); i++) {
    candidate = path.join(dir, `${stem} (${i})${ext}`);
  }
  return candidate;
}

function checkName(name) {
  if (!name || !name.trim()) throw new Error('The name is empty.');
  if (/[<>:"/\\|?*\x00-\x1f]/.test(name)) throw new Error('Names can\'t contain < > : " / \\ | ? *');
  if (/[. ]$/.test(name)) throw new Error('Names can\'t end with a dot or a space.');
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) throw new Error('Windows reserves that name.');
}

function checkNotInside(src, dir) {
  const rel = path.relative(path.resolve(src), path.resolve(dir));
  if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
    throw new Error(`"${path.basename(src)}" can't be placed inside itself.`);
  }
}

async function forEachPath(paths, fn, nameOf = (p) => p) {
  const failed = [], out = [];
  for (const p of paths) {
    try { out.push({ from: p, to: await fn(p) }); } catch (e) { failed.push(`${path.basename(nameOf(p))}: ${friendly(e)}`); }
  }
  return { done: out.length, failed, out };
}

function friendly(e) {
  const known = {
    EPERM: 'Windows denied access', EACCES: 'Windows denied access', EBUSY: 'it is in use by another app',
    ENOENT: 'it no longer exists', ENOSPC: 'the drive is full', ENOTEMPTY: 'the folder is not empty'
  };
  return known[e.code] || e.message;
}

// ---------- ad blocking ----------
const PRIVATE = 'private'; // without "persist:" it only ever lives in memory
let hiddenScript = null;
let blocker = null, blocking = false, blockQueue = Promise.resolve();
async function setBlocking(on) {
  if (on && !blocker) {
    const cache = path.join(app.getPath('userData'), 'adblock.bin');
    const age = await fsp.stat(cache).then((x) => Date.now() - x.mtimeMs, () => Infinity);
    const fresh = async () => {
      const b = await ElectronBlocker.fromPrebuiltAdsAndTracking(fetch);
      await fsp.writeFile(cache, b.serialize());
      return b;
    };
    const cached = async () => ElectronBlocker.deserialize(new Uint8Array(await fsp.readFile(cache)));
    // Lists older than three days are refreshed, but old lists still beat none.
    blocker = age < 3 * 864e5 ? await cached().catch(fresh) : await fresh().catch(cached);
  }
  if (on !== blocking) {
    const s = session.fromPartition('persist:web'), hidden = session.fromPartition(PRIVATE);
    if (on) {
      blocker.enableBlockingInSession(s);
      // The blocker only handles one session itself, so private tabs are connected to it here.
      hidden.webRequest.onHeadersReceived({ urls: ['<all_urls>'] }, (d, done) => blocker.onHeadersReceived(d, done));
      hidden.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (d, done) => blocker.onBeforeRequest(d, done));
      hiddenScript = hidden.registerPreloadScript({ type: 'frame', filePath: require.resolve('@ghostery/adblocker-electron-preload') });
    } else {
      blocker.disableBlockingInSession(s);
      hidden.webRequest.onHeadersReceived(null);
      hidden.webRequest.onBeforeRequest(null);
      if (hiddenScript) hidden.unregisterPreloadScript(hiddenScript);
      hiddenScript = null;
    }
    blocking = on;
  }
}

// ---------- talking to the script inside web pages (page.js) ----------
const asked = new Map();
let askId = 0;
ipcMain.on('pad-reply', (e, id, value) => {
  const q = asked.get(id);
  if (q && q.wc === e.sender) { asked.delete(id); q.done(value); }
});

function askFrame(wc, target, method, arg, ms = 600) {
  return new Promise((done) => {
    const id = ++askId;
    asked.set(id, { wc, done });
    setTimeout(() => { if (asked.delete(id)) done(null); }, ms); // a stuck page must not freeze the controller
    try { target.send('pad', id, method, arg); } catch { asked.delete(id); done(null); }
  });
}

let saving = Promise.resolve();
const downloads = new Map(); // id -> DownloadItem, while it can still be paused or cancelled
let downloadId = 0;
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');

// The drive helper (drives.js). If it ever stops, the next look starts a new one.
let driveHelper = null, driveAsk = 0, drivesSeen = [];
const driveReplies = new Map();
function lookAtDrives() {
  if (!driveHelper) {
    const h = driveHelper = utilityProcess.fork(path.join(__dirname, 'drives.js'), [], { env: { ...process.env, UV_THREADPOOL_SIZE: '32' }, stdio: 'ignore' });
    h.on('message', (m) => { if (m.changed) send('drives'); else driveReplies.get(m.id)?.(m.drives); });
    h.on('exit', () => { if (driveHelper === h) driveHelper = null; });
  }
  const id = ++driveAsk;
  return new Promise((done) => {
    const end = (list) => { clearTimeout(timer); driveReplies.delete(id); if (list) drivesSeen = list; done(drivesSeen); };
    const timer = setTimeout(end, 6000, null);
    driveReplies.set(id, end);
    driveHelper.postMessage(id);
  });
}

// Which drives can be ejected. Asking Windows takes a second, so it's done afterwards and only when the drives change.
const { usbLetters, eject, powershell } = require('./eject.js');
let usb = [], usbFor = '';
function noteUsb(drives) {
  const now = drives.map((d) => d.letter).join('');
  if (now === usbFor) return;
  usbFor = now;
  setTimeout(() => usbLetters().then((found) => { if (usbFor === now) { usb = found; send('drives'); } }, () => { if (usbFor === now) usbFor = ''; }), 1500);
}

// Long scans run in helper processes of their own. Each keeps its last result for as long as the app is open.
function helper(file, channel, ops) {
  let child = null, asks = 0;
  const replies = new Map();
  return (op, ...args) => {
    if (!ops.includes(op)) throw new Error('Unknown request');
    if (!child) {
      if (op !== 'open') return null;
      const h = child = utilityProcess.fork(path.join(__dirname, file), [], { env: { ...process.env, UV_THREADPOOL_SIZE: '32' }, stdio: 'ignore' });
      h.on('message', (m) => { if (m.news) return send(channel, m.news); const r = replies.get(m.id); replies.delete(m.id); if (m.error) r?.fail(new Error(m.error)); else r?.done(m.value); });
      h.on('exit', () => { if (child === h) child = null; for (const r of replies.values()) r.fail(new Error('The scan stopped. Try again.')); replies.clear(); });
    }
    const id = ++asks;
    return new Promise((done, fail) => { replies.set(id, { done, fail }); child.postMessage({ id, op, args }); });
  };
}
const askSpace = helper('space.js', 'space', ['open', 'view', 'stop']);
const askDupes = helper('dupes.js', 'dupes', ['open', 'view', 'stop', 'forget']);

const readyDrives = () => drivesSeen.filter((d) => d.state === 'ok').map((d) => `${d.letter}:\\`);
const games = require('./apps.js')({ folder: app.getPath('userData'), shell, roots: readyDrives, changed: (list) => send('apps', list) });

const recycle = require('./recycle.js')({ freeName, drives: readyDrives, forEach: forEachPath });
const network = require('./network.js');

// Only the finished app can replace itself, never a copy run from the source code.
const updater = require('./updater.js')({ version: app.getVersion(), folder: path.dirname(process.execPath), data: app.getPath('userData'), enabled: app.isPackaged, send });
let updateOnClose = false;

const api = {
  ...games,
  ...recycle.api,
  ...network.api,
  dupes: askDupes,
  // Whether files are still exactly as they were when they were compared.
  async unchanged(files) {
    for (const f of files) { const s = await fsp.stat(f.path).catch(() => null); if (!s || s.size !== f.size || s.mtimeMs !== f.mtime) return false; }
    return true;
  },
  // What's left of a list of files, skipping drives that aren't ready and computers that are off.
  async there(paths) {
    if (!drivesSeen.length) await lookAtDrives(); // just started
    const ready = readyDrives().map((d) => d.toLowerCase());
    return Promise.all(paths.map(async (p) => {
      if (p.startsWith('\\\\') ? !await network.awake(p).then(() => true, () => false) : !ready.some((d) => p.toLowerCase().startsWith(d))) return null;
      const s = await fsp.stat(p).catch(() => null);
      return s && { name: path.basename(p), path: p, isDir: s.isDirectory(), size: s.size, mtime: s.mtimeMs };
    }));
  },
  // A copy is kept, so the background survives the original being moved or unplugged.
  async background(file) {
    const folder = app.getPath('userData');
    let picture = null;
    if (file) {
      let img = nativeImage.createFromPath(file);
      if (img.isEmpty()) img = await nativeImage.createThumbnailFromPath(file, { width: 2560, height: 1440 }).catch(() => img);
      if (img.isEmpty()) throw new Error('SurfStick can\'t read that picture.');
      const { width, height } = img.getSize(), small = Math.min(1, 2560 / width, 2560 / height);
      if (small < 1) img = img.resize({ width: Math.round(width * small), quality: 'best' });
      picture = path.join(folder, `background-${Date.now()}.jpg`);
      await fsp.writeFile(picture, img.toJPEG(88));
    }
    for (const n of await fsp.readdir(folder)) if (/^background-\d+\.jpg$/.test(n) && path.join(folder, n) !== picture) await fsp.unlink(path.join(folder, n)).catch(() => {});
    return picture && pathToFileURL(picture).href;
  },
  // Windows' own voice typing, opened the way Windows+H does. It types into whichever box has the focus.
  voice: () => powershell(`$k = Add-Type -PassThru -Name Keys -Namespace Surf -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, System.UIntPtr extra);'
$z = [UIntPtr]::Zero; $k::keybd_event(0x5B,0,0,$z); $k::keybd_event(0x48,0,0,$z); $k::keybd_event(0x48,0,2,$z); $k::keybd_event(0x5B,0,2,$z)`, 15000).then(() => true),
  space: askSpace,
  eject: (letter) => eject(String(letter)),
  async places() {
    const places = [['Home', 'home'], ['Desktop', 'desktop'], ['Documents', 'documents'], ['Downloads', 'downloads'],
      ['Pictures', 'pictures'], ['Music', 'music'], ['Videos', 'videos']]
      .map(([label, key]) => { try { return { label, path: app.getPath(key) }; } catch { return null; } }).filter(Boolean);
    const seen = await lookAtDrives();
    noteUsb(seen);
    const drives = seen.map((d) => ({ usb: usb.includes(d.letter), label: `Drive ${d.letter}:`, path: `${d.letter}:\\`, drive: true, state: d.state, free: d.free, total: d.total }));
    return [...places, ...drives];
  },
  async list(dir) {
    if (/^\\\\[^\\]+\\[^\\]+$/.test(dir)) dir += '\\'; // the top of a network folder
    await network.awake(dir);
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    const out = new Array(entries.length);
    let next = 0;
    const worker = async () => {
      while (next < entries.length) {
        const i = next++;
        const full = path.join(dir, entries[i].name);
        let isDir = entries[i].isDirectory(), size = 0, mtime = 0;
        try { const s = await fsp.stat(full); isDir = s.isDirectory(); size = s.size; mtime = s.mtimeMs; } catch { /* locked or broken link */ }
        out[i] = { name: entries[i].name, path: full, isDir, size, mtime };
      }
    };
    await Promise.all(Array.from({ length: 32 }, worker));
    const parent = path.dirname(dir);
    return { path: dir, parent: parent === dir ? null : parent, entries: out };
  },
  async open(p) { const err = await shell.openPath(p); if (err) throw new Error(err); },
  reveal(p) { shell.showItemInFolder(p); },
  fileUrl(p) { return pathToFileURL(p).href; },
  // The same previews File Explorer shows: pictures, video frames and app icons.
  async thumb(p) {
    try { return (await nativeImage.createThumbnailFromPath(p, { width: 320, height: 240 })).toDataURL(); } catch { /* no preview */ }
    try { return /\.(exe|lnk|msi)$/i.test(p) ? (await app.getFileIcon(p, { size: 'large' })).toDataURL() : null; } catch { return null; }
  },
  async readText(p) {
    const limit = 512 * 1024;
    const h = await fsp.open(p, 'r');
    try {
      const { bytesRead, buffer } = await h.read(Buffer.alloc(limit), 0, limit, 0);
      const { size } = await h.stat();
      const data = buffer.subarray(0, bytesRead);
      const utf16 = data[0] === 0xff && data[1] === 0xfe;
      return { text: data.toString(utf16 ? 'utf16le' : 'utf8').replace(/^\ufeff/, ''), truncated: size > limit };
    } finally { await h.close(); }
  },
  ...require('./jobs.js')({ send, freeName, samePath, checkNotInside, friendly, trash: (p) => shell.trashItem(p) }),
  // Network folders have no Recycle Bin, so this is only for them.
  deleteForGood: (paths) => forEachPath(paths, (p) => { if (!p.startsWith('\\\\')) throw new Error('only for network folders'); return fsp.rm(p, { recursive: true }); }),
  trash: (paths) => forEachPath(paths, (p) => shell.trashItem(p)),
  restore: (paths, since) => forEachPath(paths, (p) => recycle.restoreItem(p, since)),
  async rename(p, name) {
    checkName(name);
    const dest = path.join(path.dirname(p), name);
    if (!samePath(p, dest) && await exists(dest)) throw new Error(`"${name}" already exists here.`);
    await fsp.rename(p, dest);
    return dest;
  },
  async mkdir(dir, name) {
    checkName(name);
    const dest = path.join(dir, name);
    if (await exists(dest)) throw new Error(`"${name}" already exists here.`);
    await fsp.mkdir(dest);
    return dest;
  },
  async newFile(dir, name) {
    checkName(name);
    const dest = path.join(dir, name);
    if (await exists(dest)) throw new Error(`"${name}" already exists here.`);
    await fsp.writeFile(dest, '', { flag: 'wx' });
    return dest;
  },
  // Gives a restored file its own name back, if that name is free again.
  async settle(pairs) { for (const p of pairs) if (!samePath(p.from, p.to) && !await exists(p.from)) await fsp.rename(p.to, p.from); },
  async loadSettings() { try { return JSON.parse(await fsp.readFile(settingsFile(), 'utf8')); } catch { return {}; } },
  // One write at a time, swapped into place, so a crash can't leave half a file.
  saveSettings(data) {
    const write = async () => {
      await fsp.writeFile(settingsFile() + '.new', JSON.stringify(data, null, 2));
      await fsp.rename(settingsFile() + '.new', settingsFile());
    };
    saving = saving.then(write, write);
    return saving;
  },
  download(id, action) {
    const item = downloads.get(id);
    if (!item) throw new Error('That download has already ended.');
    if (!['pause', 'resume', 'cancel'].includes(action)) throw new Error('Unknown action');
    item[action]();
    item.report?.();
  },
  adblock(on) {
    const run = () => setBlocking(!!on);
    blockQueue = blockQueue.then(run, run);
    return blockQueue;
  },
  page(guestId, method, arg) {
    const wc = webContents.fromId(guestId);
    if (!wc || wc.getType() !== 'webview') return null;
    return askFrame(wc, wc, method, arg);
  },
  // Play, skip, volume and so on, sent to whichever part of the page holds the main video.
  async media(guestId, cmd, arg) {
    const wc = webContents.fromId(guestId);
    if (!wc || wc.getType() !== 'webview') return null;
    const found = (await Promise.all(wc.mainFrame.framesInSubtree.slice(0, 40).map(async (frame) => ({ frame, info: await askFrame(wc, frame, 'mediaInfo', null, 300) })))).filter((x) => x.info);
    const best = found.sort((a, b) => b.info.score - a.info.score)[0];
    if (!best) return null;
    if (cmd === 'info') return best.info;
    // Browsers only allow full screen right after the person presses something, which they just did.
    if (cmd === 'fullscreen') await best.frame.executeJavaScript('0', true).catch(() => {});
    return askFrame(wc, best.frame, 'media', { cmd, arg }, 1500);
  },
  // Subtitle files named like the video.
  async subtitles(file) {
    const dir = path.dirname(file), stem = path.parse(file).name.toLowerCase(), out = [];
    for (const name of await fsp.readdir(dir)) {
      if (!/\.(srt|vtt)$/i.test(name) || !name.toLowerCase().startsWith(stem) || out.length >= 12) continue;
      const data = await fsp.readFile(path.join(dir, name)).catch(() => null);
      if (!data || data.length > 4e6) continue;
      let text = new TextDecoder(data[0] === 0xff && data[1] === 0xfe ? 'utf-16le' : 'utf-8').decode(data);
      if (text.includes('\ufffd')) text = new TextDecoder('windows-1252').decode(data);
      out.push({ name: path.parse(name).name.slice(stem.length).replace(/^[ ._-]+/, '') || 'On', text });
    }
    return out;
  },
  async clearBrowsing() {
    for (const s of [session.fromPartition('persist:web'), session.fromPartition(PRIVATE)]) { await s.clearStorageData(); await s.clearCache(); }
  },
  async clearPrivate() {
    const s = session.fromPartition(PRIVATE);
    await s.clearStorageData(); await s.clearCache(); await s.clearAuthCache();
  },
  updateCheck: () => updater.check(),
  updateDownload: () => updater.download(),
  updateCancel: () => updater.cancel(),
  updateOutcome: async () => ({ version: app.getVersion(), last: await updater.outcome() }),
  async updateInstall(now) {
    if (!updater.ready) throw new Error('The update isn\'t ready yet.');
    if (!now) { updateOnClose = true; return; }
    await updater.swap(true);
    updateOnClose = false;
    app.quit();
  },
  quit() { app.quit(); },
  minimize() { win.minimize(); }
};

ipcMain.handle('api', async (event, name, ...args) => {
  // Only SurfStick's own window may touch files. Web pages never can.
  if (!win || event.senderFrame !== win.webContents.mainFrame) throw new Error('Not allowed');
  if (!Object.hasOwn(api, name)) throw new Error('Unknown call');
  try { return { value: await api[name](...args) }; } catch (e) { return { error: friendly(e) }; }
});

// ---------- web pages ----------
const claimed = new Set(); // names taken by downloads that are still running
function setUpWebSession(s) {
  s.setUserAgent(s.getUserAgent().replace(/\s(Electron|SurfStick|surfstick)\/\S+/g, ''));
  const allowed = new Set(['fullscreen', 'clipboard-sanitized-write']);
  s.setPermissionRequestHandler((_wc, permission, done) => {
    if (!allowed.has(permission)) send('blocked-permission', permission);
    done(allowed.has(permission));
  });
  s.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));
  s.registerPreloadScript({ type: 'frame', filePath: path.join(__dirname, 'page.js') });
  s.on('will-download', (_e, item) => {
    const dir = app.getPath('downloads');
    const { name, ext } = path.parse(path.basename(item.getFilename()) || 'download');
    let dest = path.join(dir, name + ext);
    for (let i = 1; fs.existsSync(dest) || claimed.has(dest); i++) dest = path.join(dir, `${name} (${i})${ext}`);
    claimed.add(dest);
    item.setSavePath(dest);
    const id = ++downloadId;
    downloads.set(id, item);
    const report = (state = item.getState()) => send('download', {
      id, name: path.basename(dest), path: dest, state, got: item.getReceivedBytes(), total: item.getTotalBytes(),
      paused: item.isPaused(), canResume: item.canResume(), speed: item.isPaused() ? 0 : item.getCurrentBytesPerSecond()
    });
    item.report = report;
    report();
    item.on('updated', (_ev, state) => report(state));
    item.once('done', (_ev, state) => {
      claimed.delete(dest);
      downloads.delete(id);
      // Nothing can resume it now.
      send('download', { id, name: path.basename(dest), path: dest, state, got: item.getReceivedBytes(), total: item.getTotalBytes(), paused: false, canResume: false, speed: 0 });
    });
  });
}

function createWindow() {
  win = new BrowserWindow({
    fullscreen: true, frame: false, backgroundColor: '#0c0d0e', show: false, title: 'SurfStick',
    icon: path.join(__dirname, 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'), webviewTag: true, contextIsolation: true, sandbox: true,
      disableHtmlFullscreenWindowResize: true, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required'
    }
  });
  // Show the dark window at once, so a slow disk never looks like nothing happened.
  win.show();
  win.focus();
  // Windows announces drives being plugged in or removed. A drive can take a moment to become readable, so look twice.
  let soon, later;
  win.hookWindowMessage(0x0219, () => {
    clearTimeout(soon); clearTimeout(later);
    soon = setTimeout(() => send('drives'), 400);
    later = setTimeout(() => send('drives'), 3000);
  });
  win.on('focus', () => { send('focus', true); send('drives'); });
  win.on('blur', () => send('focus', false));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-attach-webview', (event, prefs, params) => {
    delete prefs.preload;
    Object.assign(prefs, { nodeIntegration: false, contextIsolation: true, sandbox: true, disableDialogs: true, nodeIntegrationInSubFrames: true, disableHtmlFullscreenWindowResize: true });
    if (!['persist:web', PRIVATE].includes(params.partition) || !isWeb(params.src)) event.preventDefault();
  });
  win.webContents.on('did-attach-webview', (_e, guest) => {
    const guard = (e, url) => { if (!isWeb(e.url || url)) e.preventDefault(); };
    guest.on('will-navigate', guard);
    guest.on('will-redirect', guard);
    guest.on('cursor-changed', (_ev, type) => send('cursor', type));
    guest.on('will-prevent-unload', (e) => e.preventDefault());
    guest.setWindowOpenHandler(({ url }) => {
      if (isWeb(url)) send('new-tab', { url, hidden: guest.session === session.fromPartition(PRIVATE) });
      return { action: 'deny' };
    });
    // Leaving a full-screen video must not take the whole app out of full screen.
    guest.on('leave-html-full-screen', () => setTimeout(() => {
      if (!win.isDestroyed() && !win.isFullScreen()) win.setFullScreen(true);
    }, 100));
  });
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let closing = false, again = false;
  app.on('second-instance', () => {
    if (!closing && win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      return win.focus();
    }
    // Opened again while the last copy was still shutting down: start fresh once it's gone.
    if (closing && !again) { again = true; app.relaunch(); }
  });
  app.on('browser-window-created', (_e, w) => w.on('closed', () => {
    if (w !== win) return;
    closing = true;
    // Whatever else happens, never stay behind without a window.
    setTimeout(() => app.exit(0), updateOnClose ? 15000 : 3000); // starting the update helper can take a moment
  }));
  app.whenReady().then(() => { setUpWebSession(session.fromPartition('persist:web')); setUpWebSession(session.fromPartition(PRIVATE)); createWindow(); });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', (e) => {
    // Let a settings write in progress finish.
    if (saving) { e.preventDefault(); const last = saving; saving = null; last.catch(() => {}).then(() => updateOnClose && updater.swap(false)).catch(() => {}).then(() => app.quit()); }
  });
}
