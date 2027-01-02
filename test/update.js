// A whole update, against a pretend GitHub and a pretend SurfStick that only writes a file. Nothing opens a window.
const M = require('module'), fs = require('fs'), L = M._load; M._load = function (n, ...a) { return n === 'original-fs' ? fs : L.call(this, n, ...a); };
const os = require('os'), path = require('path'), http = require('http'), crypto = require('crypto'), { spawn, spawnSync } = require('child_process');
const make = require('../updater.js'), root = fs.mkdtempSync(path.join(os.tmpdir(), 'surfstick-')), at = (...p) => path.join(root, ...p), wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log(ok ? 'PASS' : 'FAIL', n, ok ? '' : x); };
const read = (...p) => { try { return fs.readFileSync(path.join(...p), 'utf8'); } catch { return null; } };
const tar = path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ps = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
let zip, sha, release = {}, slow = false, hits = 0;
const server = http.createServer((q, r) => {
  if (q.url === '/latest') return r.end(JSON.stringify(release));
  hits++; r.writeHead(200, { 'Content-Length': zip.length });
  if (!slow) return r.end(zip);
  let n = 0; const t = setInterval(() => { r.write(zip.subarray(n, n += 200)); if (n >= zip.length) { clearInterval(t); r.end(); } }, 50); r.on('close', () => clearInterval(t));
});
function pretend(dir, tag) {
  fs.mkdirSync(path.join(dir, 'resources'), { recursive: true }); fs.copyFileSync(at('fake.exe'), path.join(dir, 'SurfStick.exe'));
  fs.writeFileSync(path.join(dir, 'resources', 'app.asar'), tag); fs.writeFileSync(path.join(dir, 'a.dll'), tag);
}
const dirs = (name) => { const folder = at(name, "Kid's [app] é"), data = at(name, 'data'); pretend(folder, 'old'); fs.writeFileSync(path.join(folder, 'my notes.txt'), 'mine'); fs.mkdirSync(data); return { folder, data }; };
const until = async (f, ms = 40000) => { const end = Date.now() + ms; while (!f() && Date.now() < end) await wait(100); return !!f(); };
const sleeper = (ms) => spawn(process.execPath, ['-e', `setTimeout(()=>{},${ms})`], { stdio: 'ignore', windowsHide: true });
(async () => {
  const code = `Add-Type -OutputType WindowsApplication -OutputAssembly '${at('fake.exe')}' -TypeDefinition 'class P { static void Main() { System.IO.File.AppendAllText(System.IO.Path.Combine(System.AppDomain.CurrentDomain.BaseDirectory, "started.txt"), "x"); } }'`;
  spawnSync(ps, ['-NoProfile', '-NonInteractive', '-Command', code], { windowsHide: true, stdio: 'ignore' }); if (!fs.existsSync(at('fake.exe'))) throw new Error('no pretend app');
  pretend(at('SurfStick-win32-x64'), 'new'); fs.writeFileSync(at('SurfStick-win32-x64', 'extra.txt'), 'new'); spawnSync(tar, ['-a', '-cf', 'u.zip', 'SurfStick-win32-x64'], { cwd: root, windowsHide: true });
  zip = fs.readFileSync(at('u.zip')); sha = crypto.createHash('sha256').update(zip).digest('hex');
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${server.address().port}/`;
  const asset = { name: 'SurfStick-v1.10.0-windows-x64.zip', state: 'uploaded', size: zip.length, digest: `sha256:${sha}`, browser_download_url: base + 'dl/u.zip' };
  const good = { tag_name: 'v1.10.0', draft: false, prerelease: false, assets: [asset] };
  const up = (d, more = {}) => make({ version: '1.9.0', ...d, api: base + 'latest', from: base + 'dl/', ...more });
  const stageOf = (d) => path.join(d.folder, 'surfstick-update'), fails = (p) => p.then(() => '', (e) => e.message);
  const a = dirs('a'), told = [];
  release = good; let c = await up(a).check(); check('finds a newer version', c?.version === '1.10.0' && c.size === zip.length && !c.ready, JSON.stringify(c));
  const none = []; for (const r of [{ ...good, tag_name: 'v1.9.0' }, { ...good, tag_name: 'v1.8.9' }, { ...good, prerelease: true }, { ...good, tag_name: 'nightly' }, { ...good, assets: [] }, { ...good, assets: [{ ...asset, digest: null }] }, { ...good, assets: [{ ...asset, browser_download_url: 'http://elsewhere.test/u.zip' }] }]) { release = r; none.push(await up(a).check()); }
  check('ignores old, unfinished, unsigned-for and foreign files', none.every((x) => x === null), JSON.stringify(none)); release = good; check('source copies never update', await up(a, { enabled: false }).check() === null);
  release = { ...good, assets: [{ ...asset, digest: `sha256:${'0'.repeat(64)}` }] }; let u = up(a); await u.check(); let e = await fails(u.download()); check('a damaged download is thrown away', /damaged/.test(e) && !fs.existsSync(stageOf(a)) && !await u.swap(true) && read(a.folder, 'a.dll') === 'old', e);
  release = good; slow = true; u = up(a); await u.check(); const p = u.download(); await wait(200); u.cancel(); check('can be cancelled', await p === null && !fs.existsSync(stageOf(a))); slow = false;
  // the real swap, a blocked one that must go back, and one for when SurfStick is closed
  const go = async (name, restart, during) => {
    const d = dirs(name), x = up(d, { send: (_c, m) => told.push(m) }); await x.check(); const got = await x.download(); if (got !== '1.10.0') throw new Error('not downloaded ' + got);
    const open = sleeper(1500), held = during ? fs.openSync(path.join(d.folder, 'resources', 'app.asar'), 'r') : null, t = Date.now(); await x.swap(restart, open.pid); await wait(700); const early = read(d.folder, 'a.dll');
    const ended = await until(() => fs.existsSync(path.join(d.data, 'update.json'))); await wait(300); if (held) fs.closeSync(held); return { d, early, ended, ms: Date.now() - t };
  };
  const [one, two, three] = await Promise.all([go('b', true), go('c', false, true), go('d', false)]);
  const state = (x) => `${fs.readdirSync(x.d.folder)} ${read(x.d.data, 'update.json')}`;
  check('waits until SurfStick has closed', one.early === 'old' && one.ended); check('puts the new version in place', read(one.d.folder, 'a.dll') === 'new' && read(one.d.folder, 'resources', 'app.asar') === 'new' && read(one.d.folder, 'extra.txt') === 'new', state(one));
  check('leaves other files alone', read(one.d.folder, 'my notes.txt') === 'mine'); check('opens SurfStick again once', await until(() => read(one.d.folder, 'started.txt'), 8000) && read(one.d.folder, 'started.txt') === 'x');
  const after = make({ version: '1.10.0', ...one.d, api: base + 'latest', from: base + 'dl/' }), o = await after.outcome(); check('says it worked, once, and cleans up', o.ok && o.version === '1.10.0' && !fs.existsSync(stageOf(one.d)) && await after.outcome() === null && await after.check() === null, JSON.stringify(o));
  const back = await up(two.d).outcome(); check('a blocked update puts everything back', back?.ok === false && read(two.d.folder, 'a.dll') === 'old' && read(two.d.folder, 'resources', 'app.asar') === 'old' && fs.existsSync(path.join(two.d.folder, 'SurfStick.exe')) && !fs.existsSync(path.join(two.d.folder, 'extra.txt')), JSON.stringify(back) + fs.readdirSync(two.d.folder));
  check('updating on close does not reopen it', read(three.d.folder, 'a.dll') === 'new' && read(three.d.folder, 'started.txt') === null, state(three)); check('reports progress', told.some((m) => m.got === zip.length && m.unpacking));
  // leftovers that hold the only copy of something are never deleted
  const k = dirs('k'); fs.mkdirSync(path.join(stageOf(k), 'old'), { recursive: true }); fs.writeFileSync(path.join(stageOf(k), 'old', 'only.dll'), 'x'); u = up(k); await u.outcome(); await u.check(); e = await fails(u.download()); check('never deletes files it could not put back', /earlier update/.test(e) && read(stageOf(k), 'old', 'only.dll') === 'x', e);
  server.close(); await wait(500); fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
