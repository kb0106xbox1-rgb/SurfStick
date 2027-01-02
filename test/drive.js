// Drives the real app with a simulated controller, in throwaway folders and against a local web page.
// Usage: electron test/drive.js files | web | web2 | tabs | extras | jobs | look | space, or a file in test/parts
const { app, BrowserWindow, webContents, shell } = require('electron');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'surfstick-'));
// Never really eject anything: the 'space' part answers in Windows' place.
const cp = require('child_process'), fake = { usb: '', say: 'EJECTED', asked: 0 }, execFile = cp.execFile;
// Never start real games or apps either.
const started = [], spawn = cp.spawn;
cp.spawn = (file, args, ...rest) => { if (!/explorer\.exe$/i.test(file)) return spawn(file, args, ...rest); started.push(args.join(' ')); return { on() { return this; }, unref() {} }; };
cp.execFile = (file, args, ...rest) => {
  if (/reg\.exe$/i.test(file)) return void setTimeout(() => rest.at(-1)(null, fake.steam ? `    SteamPath    REG_SZ    ${fake.steam}\r\n` : '', ''), 20);
  if (!/powershell/i.test(file)) return execFile(file, args, ...rest);
  const code = Buffer.from(args.at(-1), 'base64').toString('utf16le'), ejects = code.includes('EjectW'), said = fake.answer?.(code); if (ejects) fake.asked++;
  if (said !== undefined) return void setTimeout(() => rest.at(-1)(null, said, ''), 100);
  setTimeout(() => { if (ejects && fake.say === 'EJECTED') fake.unplug?.(); rest.at(-1)(null, (ejects ? fake.say : fake.usb) + '\r\n', ''); }, 200);
};
const box = path.join(root, 'files'), dl = path.join(root, 'downloads'), shots = path.join(root, 'shots');
for (const d of [box, dl, shots, path.join(box, 'alpha'), path.join(box, 'beta')]) fs.mkdirSync(d);
app.setPath('userData', path.join(root, 'user'));
// Most parts count rows, so they use the list; 'look' checks the tiles.
fs.mkdirSync(path.join(root, 'user')); fs.writeFileSync(path.join(root, 'user', 'settings.json'), process.argv.includes('look') ? '{"startIn":"files"}' : process.argv.includes('home') ? '{}' : '{"fileView":"list","startIn":"files"}'); app.setPath('downloads', dl);
fs.writeFileSync(path.join(box, 'note.txt'), 'hello pad'); fs.writeFileSync(path.join(box, 'alpha', 'note.txt'), 'original');
for (let i = 0; i < 30; i++) fs.writeFileSync(path.join(box, `item ${i}.bin`), 'x'.repeat(i * 99));
fs.copyFileSync(path.join(__dirname, '..', 'icon.png'), path.join(box, 'pic.png'));
// A tiny zip writer (stored, UTF-8 names), to test names that real tools won't produce.
function zip(file, entries) {
  const { crc32 } = require('zlib'), parts = [], dir = []; let at = 0;
  for (const [name, text] of Object.entries(entries)) {
    const n = Buffer.from(name), d = Buffer.from(text), h = Buffer.alloc(30), c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(0x21, 12); h.writeUInt32LE(crc32(d), 14); h.writeUInt32LE(d.length, 18); h.writeUInt32LE(d.length, 22); h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50); c.writeUInt16LE(20, 4); h.copy(c, 6, 4, 30); c.writeUInt32LE(at, 42);
    parts.push(h, n, d); dir.push(c, n); at += 30 + n.length + d.length;
  }
  const cd = Buffer.concat(dir), end = Buffer.alloc(22), k = Object.keys(entries).length;
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(k, 8); end.writeUInt16LE(k, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(at, 16);
  fs.writeFileSync(file, Buffer.concat([...parts, cd, end]));
}
const page = `<title>Test page</title><body style="margin:0;height:3000px;font:24px sans-serif"><input id=i style="position:absolute;left:100px;top:100px;width:300px;height:50px">
<select id=s style="position:absolute;left:100px;top:200px;width:300px;height:50px"><option>One<option>Two<option>Three</select>
<a id=l href="/two" style="position:absolute;left:100px;top:300px;width:300px;height:50px">second page</a>
<a href="/two" target=_blank style="position:absolute;left:100px;top:400px;width:300px;height:50px">new tab</a>
<a href="/file" style="position:absolute;left:100px;top:500px;width:300px;height:50px">download</a>`;
const hooks = {};
const server = http.createServer((q, r) => {
  if (hooks.serve?.(q, r)) return;
  if (q.url.startsWith('/slow')) {
    r.writeHead(200, { 'Content-Length': 4000000, 'Content-Disposition': 'attachment; filename="big game.zip"' });
    let n = 0; const t = setInterval(() => { r.write(Buffer.alloc(100000)); if (++n === 40) { clearInterval(t); r.end(); } }, 100); r.on('close', () => clearInterval(t));
  } else if (q.url === '/file') r.writeHead(200, { 'Content-Disposition': 'attachment; filename="got.bin"' }).end('data');
  else r.writeHead(200, { 'Content-Type': 'text/html' }).end(q.url === '/two' ? '<title>Second</title>two' : page);
});
// Stay out of the way: small window, never focused, never opens other apps.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
const part = process.argv.at(-1), opened = [];
shell.openExternal = async (u) => { started.push(u); };
shell.openPath = async (p) => { opened.push(p); return ''; };
BrowserWindow.prototype.place = function () { this.setBounds({ x: { files: 0, web: 80, web2: 160, tabs: 240, extras: 320, jobs: 400, look: 480, space: 560 }[part] ?? 600, y: 0, width: 1280, height: 720 }); };
// The window opens before the page loads, and leaving full screen that early can undo the size, so it's placed again later.
BrowserWindow.prototype.show = function () { this.setFullScreen(false); this.place(); this.showInactive(); };
BrowserWindow.prototype.focus = () => {};
if (fs.existsSync(path.join(__dirname, 'parts', part + '.js'))) require(path.join(__dirname, 'parts', part + '.js')).before?.({ root, box, fake });
require(process.env.SURFSTICK_MAIN || '../main.js'); // set SURFSTICK_MAIN to test a packaged build
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0;
const check = (name, ok, extra = '') => { if (!ok) bad++; console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : extra); };
app.whenReady().then(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  await wait(2500);
  const w = BrowserWindow.getAllWindows()[0]; w.webContents.setAudioMuted(true); const early = w.getContentSize().join('x'); w.place(); await wait(300); console.log('size after opening', early, 'then', w.getContentSize().join('x')); const js = (c) => w.webContents.executeJavaScript(c);
  w.webContents.on('console-message', (e) => { if (/error/i.test(e.level)) console.log('CONSOLE', e.message); });
  const shot = async (n) => fs.writeFileSync(path.join(shots, n + '.png'), (await w.capturePage()).toPNG());
  const order = ['a','b','x','y','lb','rb','lt','rt','view','menu','ls','rs','up','down','left','right'];
  await js(`window.__p={connected:true,axes:[0,0,0,0],buttons:Array.from({length:17},()=>({pressed:false,value:0}))};navigator.getGamepads=()=>[__p];0`);
  w.removeAllListeners('blur'); w.webContents.send('focus', true); await wait(200);
  const tap = async (...bs) => { for (const b of bs) { const i = order.indexOf(b);
    await js(`(async()=>{const f=()=>new Promise(r=>setTimeout(r,14));__p.buttons[${i}].pressed=true;await f();await f();await f();__p.buttons[${i}].pressed=false;await f();await f();await f()})()`); } await wait(120); };
  const st = () => js(`(()=>{const s=Files.state;return{path:s.path,at:s.at,side:s.side,n:s.entries.length,name:s.entries[s.at]?.name,picked:s.picked.size,layers:App.layers.length,mode:App.mode}})()`);
  const go = (p) => js(`Files.go(${JSON.stringify(p)})`);
  const focus = (n) => js(`(()=>{const i=Files.state.entries.findIndex(e=>e.name===${JSON.stringify(n)});return i})()`).then(async (i) => { if (i < 0) throw new Error('missing ' + n); const total = (await st()).n, up = i > total / 2;
    await tap(up ? 'rt' : 'lt', ...Array(up ? total - 1 - i : i).fill(up ? 'up' : 'down')); });
  const choose = async (label) => { const i = await js(`[...document.querySelectorAll('#menu button')].findIndex(b=>b.textContent.startsWith(${JSON.stringify(label)}))`);
    if (i < 0) throw new Error('no menu item ' + label); const on = Math.max(0, await js("[...document.querySelectorAll('#menu button')].findIndex(b=>b.classList.contains('focus'))")); await tap(...Array(Math.abs(i - on)).fill(i > on ? 'down' : 'up'), 'a'); await wait(300); };
  try {
    const extra = path.join(__dirname, 'parts', part + '.js');
    if (fs.existsSync(extra)) await (require(extra).run || require(extra))({ js, tap, st, go, focus, choose, check, shot, wait, box, root, base, w, fake, hooks, started, opened });
    else if (part === 'space') {
    const side = () => js("[...document.querySelectorAll('#places button span')].map(b=>b.textContent)"), menuHas = (t) => js(`[...document.querySelectorAll('#menu button')].some(b=>b.textContent===${JSON.stringify(t)})`);
    const toastText = () => js("document.querySelector('#toast').textContent"), saved = () => JSON.parse(fs.readFileSync(path.join(root, 'user', 'settings.json'), 'utf8')).favorites;
    const toSide = async (label) => { if (!(await st()).side) { await tap('lt'); for (let k = 0; k < 9 && !(await st()).side; k++) await tap('left'); } await tap(...Array(20).fill('up')); const i = (await side()).indexOf(label); if (i < 0) throw new Error('not in sidebar: ' + label); await tap(...Array(i).fill('down')); };
    // favorites
    await go(box); await focus('alpha'); await tap('x'); await choose('Add to favorites'); await focus('beta'); await tap('x'); await choose('Add to favorites'); await wait(200);
    let names = await side(); check('favorites sit above the drives', names.indexOf('alpha') > 0 && names.indexOf('beta') === names.indexOf('alpha') + 1 && names.indexOf('beta') < names.findIndex((n) => n.startsWith('Drive')), names.join()); check('favorites are saved', saved()?.length === 2, JSON.stringify(saved())); await shot('favorites');
    await tap('x'); check('favorite offers removal', await menuHas('Remove from favorites') && !await menuHas('Add to favorites')); await tap('b');
    await toSide('beta'); await tap('x'); await choose('Move up'); names = await side(); check('favorite moves up', names.indexOf('beta') === names.indexOf('alpha') - 1, names.join());
    await tap('a'); await wait(200); check('favorite opens', (await st()).path === path.join(box, 'beta'));
    await go(box); await focus('beta'); await tap('x'); await choose('Rename'); await tap('a', 'menu'); await wait(500); names = await side(); check('favorite follows a rename', names.includes('betaq') && !names.includes('beta') && saved().some((f) => f.endsWith('betaq')), names.join());
    await toSide('betaq'); await tap('x'); await choose('Remove from favorites'); await wait(200); names = await side(); check('favorite can be removed', !names.includes('betaq') && names.includes('alpha') && fs.existsSync(path.join(box, 'betaq'))); await tap('b');
    // what's using space
    for (const [n, mb] of [['alpha/deep/huge.bin', 6], ['alpha/some.bin', 2], ['loose.bin', 3]]) { const p = path.join(box, n); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, Buffer.alloc(mb * 1048576, 1)); }
    const sp = () => js("(()=>{const v=Space.state.view;return v&&{path:v.path,done:v.done,big:v.biggest,names:v.items.map(x=>x.name),open:Space.state.open}})()"), scanned = async () => { for (let k = 0; k < 60 && !(await sp())?.done; k++) await wait(100); return sp(); };
    await go(root); await focus('files'); await tap('x'); await choose("What's using space"); let v = await scanned(); check('scan shows biggest first', v?.names[0] === 'alpha' && v.names[1] === 'loose.bin', JSON.stringify(v)); await wait(200); await shot('space');
    await tap('a'); await wait(300); v = await sp(); check('A looks inside', v.path.endsWith('alpha') && v.names[0] === 'deep', JSON.stringify(v));
    await tap('b'); await wait(300); v = await sp(); check('B goes back up', v?.path === box, JSON.stringify(v)); check('keeps its place', await js("document.querySelector('#pageRows .focus span').textContent.startsWith('alpha')"));
    await tap('y'); await wait(300); v = await sp(); check('Y lists biggest files', v.big && v.names.slice(0, 3).join() === 'huge.bin,loose.bin,some.bin', JSON.stringify(v)); await shot('biggest');
    await tap('a'); await choose('Show in Files'); await wait(300); let s1 = await st(); check('shows a file in its folder', s1.path === path.join(box, 'alpha', 'deep') && s1.name === 'huge.bin' && s1.layers === 0, JSON.stringify(s1));
    await tap('menu'); await choose("What's using space"); check('app menu offers drives', await menuHas(await js("[...document.querySelectorAll('#menu button')][0].textContent"))); await shot('pick'); await tap('b');
    // A big scan is usable while it runs, and stops when closed.
    await js("Space.open('C:\\\\');0"); await wait(2500); v = await sp(); check('shows results while scanning', v && !v.done && v.names.length > 2, JSON.stringify(v)); await shot('scanning'); const t1 = Date.now(); await js('1'); check('app stays quick during a scan', Date.now() - t1 < 150, Date.now() - t1);
    await js("Space.state.view.done=true;App.target.draw();0"); check('unreadable space is shown', await js("document.querySelector('#pageRows').textContent.includes('Protected by Windows')")); await tap('b'); await wait(300); check('B closes the page', !(await js('Space.state.open')) && (await st()).layers === 0);
    // eject, with a stand-in drive
    const letter = [...'QRSTUVWXYZ'].find((l) => !fs.existsSync(l + ':\\')), subst = (...a) => cp.execFileSync('subst', [letter + ':', ...a]), D = 'Drive ' + letter + ':'; let on = true;
    fake.usb = letter; fake.unplug = () => { if (on) { on = false; subst('/D'); } };
    const ready = async () => { for (let k = 0; k < 60 && !(await js(`Files.state.places.some(p=>p.usb&&p.path[0]==='${letter}')`)); k++) await wait(100); };
    try {
      subst(path.join(box, 'alpha')); await ready(); await go(letter + ':\\'); await toSide('Drive C:'); await tap('x'); check('normal drive has no eject', !await menuHas('Eject safely') && await menuHas("What's using space")); await tap('b');
      await toSide(D); await tap('x'); await wait(200); check('USB drive offers eject', await menuHas('Eject safely')); await shot('eject');
      fake.say = 'INUSE'; await choose('Eject safely'); await wait(900); check('says when it is in use', /still using drive/.test(await toastText()) && /Don't unplug/.test(await toastText()), await toastText()); check('left the drive first', !(await st()).path.startsWith(letter)); check('drive is still listed', (await side()).includes(D));
      await wait(3100); fake.say = 'EJECTED'; await toSide(D); await tap('x'); await choose('Eject safely'); await wait(1500); check('says it is safe to unplug', /You can unplug Drive/.test(await toastText()), await toastText()); check('ejected drive leaves the list', !(await side()).includes(D)); check('asked Windows once each time', fake.asked === 2, fake.asked); await shot('ejected');
    } finally { if (on) subst('/D'); }
    } else if (part === 'look') {
    fs.copyFileSync(path.join(__dirname, '..', 'icon.png'), path.join(box, 'alpha', 'wave.png')); fs.copyFileSync('C:\\Windows\\notepad.exe', path.join(box, 'alpha', 'tool.exe')); fs.writeFileSync(path.join(box, 'alpha', 'pack.zip'), 'x');
    fs.mkdirSync(path.join(box, 'alpha', 'Game saves'));
    await go(box); await shot('tiles'); const c = await js("+getComputedStyle(document.querySelector('#rows')).getPropertyValue('--cols')"); check('tiles by default', c >= 3, c);
    await tap('right'); check('right moves one tile', (await st()).at === 1); await tap('down'); check('down moves one row', (await st()).at === 1 + c, (await st()).at); await tap('up', 'left'); let s2 = await st(); check('left moves back', s2.at === 0 && !s2.side); await tap('left'); check('left edge opens sidebar', (await st()).side); await tap('right');
    await tap('rt'); await wait(150); const fit = await js("(()=>{const f=document.querySelector('#rows .focus').getBoundingClientRect(),r=document.querySelector('#rows').getBoundingClientRect();return f.bottom<=r.bottom+1&&f.top>=r.top-1})()"); const gap = await js("(()=>{const r=document.querySelector('#rows').getBoundingClientRect(),b=document.querySelector('#rows .row').getBoundingClientRect();return [b.height,r.height]})()"); check('tiles keep a sensible height', gap[0] > 150 && gap[0] < 400, gap.join()); check('last tile fully visible', fit && (await st()).at === 33); await shot('tiles-end');
    await go(path.join(box, 'alpha')); await wait(1500); await tap('right', 'y'); await shot('previews'); const pics = await js("document.querySelectorAll('#rows .art img').length"); check('picture and app previews', pics >= 2, pics);
    await tap('b'); await tap('x'); await wait(250); await shot('guide'); await tap('b');
    // A temporary drive letter stands in for a USB stick: Windows announces both the same way.
    const letter = [...'QRSTUVWXYZ'].find((l) => !fs.existsSync(l + ':\\')), subst = (...a) => require('child_process').execFileSync('subst', [letter + ':', ...a]);
    const listed = () => js(`[...document.querySelectorAll('#places button')].some(b=>b.textContent.startsWith('Drive ${letter}:'))`);
    const until = async (want) => { for (let k = 0; k < 50 && (await listed()) !== want; k++) await wait(100); return (await listed()) === want; };
    try {
      subst(path.join(box, 'alpha')); check('plugged-in drive appears', await until(true)); await shot('drive');
      await go(letter + ':\\'); check('new drive opens', (await st()).path === letter + ':\\' && (await st()).n === 5, JSON.stringify(await st()));
    } finally { subst('/D'); }
    check('removed drive disappears', await until(false)); await wait(300); check('leaves a removed drive', (await st()).path === app.getPath('home'), (await st()).path);
    // A letter that points nowhere is like a USB stick Windows can't read.
    const names = () => js("[...document.querySelectorAll('#places button')].filter(b=>b.textContent.startsWith('Drive')).map(b=>b.textContent)");
    const good = (await names()).map((t) => t.slice(0, 8)), dud = path.join(root, 'dud'); fs.mkdirSync(dud);
    try {
      subst(dud); fs.rmdirSync(dud); await until(true); await wait(800); await js("pc.call('places');0");
      for (let k = 0; k < 50 && !(await names()).some((t) => t.includes("Can't be read")); k++) await wait(100);
      const now = await names(); check('unreadable drive is labelled', now.some((t) => t.startsWith('Drive ' + letter) && t.includes("Can't be read")), now.join(' | '));
      check('other drives stay', good.every((g) => now.some((t) => t.startsWith(g) && t.includes('free of'))), now.join(' | ')); await shot('dud');
      const before = (await st()).path; await go(letter + ':\\'); check('unreadable drive does not open', (await st()).path === before);
    } finally { subst('/D'); }
    await until(false);
    // Four stuck disk requests used to make every drive vanish.
    let stuck = 4; const ends = [], pipe = '\\\\.\\pipe\\surfstick-' + process.pid; // reads that wait without using any CPU
    const silent = require('net').createServer((c) => { ends.push(c); c.on('error', () => {}); }); await new Promise((r) => silent.listen(pipe, r));
    const fds = []; for (let k = 0; k < 4; k++) { fds.push(fs.openSync(pipe, 'r')); await wait(50); }
    for (const fd of fds) fs.read(fd, Buffer.alloc(1), 0, 1, null, () => { stuck--; fs.closeSync(fd); });
    const blocked = await Promise.race([fs.promises.stat(box).then(() => false), wait(700).then(() => true)]); check('test really blocks the app\'s own disk access', blocked);
    const t0 = Date.now(), busyList = (await js("pc.call('places')")).filter((p) => p.drive);
    check('drives survive stuck requests', stuck === 4 && busyList.length === good.length && busyList.every((d) => d.state === 'ok'), `stuck ${stuck}, ${Date.now() - t0} ms, ${JSON.stringify(busyList)}`);
    for (const c of ends) c.end('x'); for (let k = 0; stuck && k < 50; k++) await wait(100); silent.close();
    // A stick that needs a few seconds after being plugged in: the real helper, with one letter's first answer held back.
    const slowHelper = path.join(root, 'slow.js');
    fs.writeFileSync(slowHelper, `const fs=require('fs'),real=fs.promises.statfs;let n=0;fs.promises.statfs=(p)=>p[0]==='${letter}'&&!n++?new Promise(r=>setTimeout(r,3500)).then(()=>real(p)):real(p);require(${JSON.stringify(path.join(path.dirname(process.env.SURFSTICK_MAIN || path.join(__dirname, '..', 'main.js')), 'drives.js'))});`);
    const { utilityProcess } = require('electron'), fork = utilityProcess.fork; utilityProcess.fork = (_f, ...rest) => fork(slowHelper, ...rest);
    for (const m of app.getAppMetrics()) if (m.type === 'Utility' && m.serviceName === 'node.mojom.NodeService') process.kill(m.pid);
    await wait(300);
    try {
      subst(path.join(box, 'alpha')); await until(true);
      const label = (await names()).find((t) => t.startsWith('Drive ' + letter)); check('slow drive says it is getting ready', /Getting ready/.test(label), label); await shot('starting');
      const was = (await st()).path; js(`Files.go('${letter}:\\\\')`); await wait(200); check('waits instead of failing', (await st()).path === was);
      for (let k = 0; k < 60 && (await st()).path === was; k++) await wait(100); check('slow drive opens by itself', (await st()).path === letter + ':\\', (await st()).path);
    } finally { subst('/D'); utilityProcess.fork = fork; }
    await until(false); await wait(300);
    await js("App.settings.fileView='list';Files.resort();0"); check('list view still available', await js("!document.querySelector('#rows').classList.contains('grid')")); await wait(150); await shot('list');
    await tap('view'); await shot('home'); await tap('y'); await shot('osk'); await tap('b'); await js('openSettings();0'); await wait(400); await shot('settings');
    w.setBounds({ x: 0, y: 0, width: 1920, height: 1080 }); await wait(500); await tap('b'); await js("App.settings.fileView='tiles';App.switchTo('files');0"); await go(box); await wait(300); await shot('big');
    } else if (part === 'jobs') {
    const ends = () => wait(60).then(async () => { for (let k = 0; k < 150 && await js('!!Files.state.busy'); k++) await wait(100); await wait(200); });
    const J = path.join(root, 'jobs'), put = (n, t) => { fs.mkdirSync(path.dirname(path.join(J, n)), { recursive: true }); fs.writeFileSync(path.join(J, n), t); };
    put('out/keep.txt', 'k'); put('big/sub/tiny.txt', 'tiny'); put('big/movie.bin', Buffer.alloc(300e6, 7));
    fs.writeFileSync(path.join(J, 'big', 'movie.bin:Zone.Identifier'), '[ZoneTransfer]\r\nZoneId=3\r\n');
    fs.utimesSync(path.join(J, 'big', 'movie.bin'), 1e9, 1e9);
    await js("window.__j=[];pc.on('job',j=>__j.push(j&&{...j}));0");
    await go(J); await focus('big'); await tap('x'); await choose('Copy'); await focus('out'); await tap('a', 'x'); await choose('Paste'); await ends();
    fs.mkdirSync(path.join(J, 'many')); await js(`__j=[];window.__m=pc.call('copy',Array(6).fill(${JSON.stringify(path.join(J, 'big', 'movie.bin'))}),${JSON.stringify(path.join(J, 'many'))});0`); await wait(350); await shot('copying'); await js('__m.then(()=>0)'); fs.rmSync(path.join(J, 'many'), { recursive: true });
    const seen = await js('__j.filter(j=>j&&j.got>0&&j.got<j.total).length'); check('copy reports progress', seen > 0, seen);
    const o = path.join(J, 'out', 'big'), same = (a, b) => fs.readFileSync(a).equals(fs.readFileSync(b));
    check('copy is identical', same(path.join(J, 'big/movie.bin'), path.join(o, 'movie.bin')) && fs.existsSync(path.join(o, 'sub/tiny.txt')) && fs.statSync(path.join(o, 'movie.bin')).mtimeMs === 1e12);
    check('copy keeps internet mark', fs.readFileSync(path.join(o, 'movie.bin:Zone.Identifier'), 'utf8').includes('ZoneId=3'));
    await js(`pc.call('copy',[${JSON.stringify(path.join(J, 'big'))}],${JSON.stringify(path.join(J, 'out'))}).then(r=>window.__r=r);0`); await wait(60); await js("pc.call('cancelJob')"); await wait(600);
    check('cancel removes the partial copy', (await js('__r.cancelled')) && !fs.existsSync(path.join(J, 'out', 'big (1)')) && fs.existsSync(path.join(J, 'big', 'movie.bin')), JSON.stringify(await js('__r')) + fs.readdirSync(path.join(J, 'out')));
    const far = process.env.SURFSTICK_OTHER_DRIVE && fs.mkdtempSync(path.join(process.env.SURFSTICK_OTHER_DRIVE, 'surfstick-test-'));
    if (far) {
      const r = await js(`pc.call('move',[${JSON.stringify(o)}],${JSON.stringify(far)})`);
      check('move to another drive', r.done === 1 && !fs.existsSync(o) && same(path.join(J, 'big/movie.bin'), path.join(far, 'big/movie.bin')), JSON.stringify(r)); fs.rmSync(far, { recursive: true });
    } else console.log('SKIP move to another drive (set SURFSTICK_OTHER_DRIVE)');
    zip(path.join(J, 'Pack.zip'), { 'a.txt': 'one', 'déjà/日本.txt': 'two', 'run.exe': 'MZ' }); fs.writeFileSync(path.join(J, 'Pack.zip:Zone.Identifier'), '[ZoneTransfer]\r\nZoneId=3\r\n');
    zip(path.join(J, 'one.zip'), { 'Game/start.txt': 'go' }); zip(path.join(J, 'evil.zip'), { '../../escaped.txt': 'bad', 'ok.txt': 'x' }); fs.writeFileSync(path.join(J, 'broken.zip'), 'not a zip'); fs.mkdirSync(path.join(J, 'Pack'));
    await go(J); await focus('Pack.zip'); await tap('a'); await shot('archive'); await choose('Extract'); await ends();
    const P = path.join(J, 'Pack (1)'); check('extracts beside existing folder', fs.existsSync(path.join(P, 'a.txt')) && !fs.readdirSync(path.join(J, 'Pack')).length, fs.readdirSync(J).join()); check('foreign names survive', fs.existsSync(path.join(P, 'déjà', '日本.txt')), fs.existsSync(P) && fs.readdirSync(P).join());
    check('extracted exe keeps internet mark', fs.existsSync(path.join(P, 'run.exe:Zone.Identifier'))); check('new folder is highlighted', (await st()).name === 'Pack (1)', (await st()).name);
    await js(`Files.extract(${JSON.stringify(path.join(J, 'one.zip'))})`); check('no doubled folder', fs.existsSync(path.join(J, 'Game', 'start.txt')) && !fs.existsSync(path.join(J, 'one')));
    const tarExe = path.join(process.env.SystemRoot, 'System32', 'tar.exe'), cp = require('child_process');
    for (const [n, f] of [['seven.7z', '7zip'], ['ball.tar.gz', null]]) cp.execFileSync(tarExe, ['-a', '-cf', n, ...(f ? ['--format', f] : []), '-C', 'big/sub', 'tiny.txt'], { cwd: J });
    fs.renameSync(path.join(J, 'ball.tar.gz'), path.join(J, 'bäll 球.tar.gz'));
    for (const n of ['seven.7z', 'bäll 球.tar.gz']) await js(`Files.extract(${JSON.stringify(path.join(J, n))})`);
    check('7z extracts', fs.existsSync(path.join(J, 'seven', 'tiny.txt'))); check('tar.gz with foreign name extracts', fs.existsSync(path.join(J, 'bäll 球', 'tiny.txt')) && !fs.readdirSync(J).some((n) => n.endsWith('.tmp')), fs.readdirSync(J).join());
    for (const n of ['seven', 'bäll 球']) fs.rmSync(path.join(J, n), { recursive: true });
    zip(path.join(J, 'odd.zip'), { 'con.txt': '1', 'ab:c.txt': '2', 'Same.txt': '3', 'same.txt': '4' }); await js(`Files.extract(${JSON.stringify(path.join(J, 'odd.zip'))})`); const odd = fs.existsSync(path.join(J, 'odd')) ? fs.readdirSync(path.join(J, 'odd')).sort().join() : 'none'; check('odd names made safe', odd === 'Same.txt,_con.txt,ab_c.txt,same (1).txt', odd);
    for (const n of ['evil', 'broken']) await js(`Files.extract(${JSON.stringify(path.join(J, n + '.zip'))})`);
    check('zip cannot write outside', !fs.existsSync(path.join(root, 'escaped.txt')) && !fs.existsSync(path.join(J, 'escaped.txt'))); check('failed extract leaves nothing', !fs.readdirSync(J).some((n) => /extracting|broken$/.test(n)), fs.readdirSync(J).join()); await shot('failed');
    await tap('rs'); check('R3 opens search', (await st()).layers === 1); await tap('b');
    await js("Files.search('TINY txt')"); await wait(500); let f = await st(); check('search finds nested file', f.n === 1 && f.name === 'tiny.txt', JSON.stringify(f)); await shot('search');
    await tap('x'); await choose('Open its folder'); check('open containing folder', (await st()).path === path.join(J, 'big', 'sub'), (await st()).path);
    await go(J); await js("Files.search('zzz')"); await wait(400); check('no results handled', (await st()).n === 0 && await js('Files.state.find.done')); await tap('b'); f = await st(); check('B closes search', f.path === J && f.n > 3, JSON.stringify(f));
    fs.rmSync(J, { recursive: true });
    } else if (part === 'files') {
    await shot('home'); await go(box); let s = await st();
    check('lists folder', s.n === 34 && s.name === 'alpha', JSON.stringify(s));
    await tap('a'); s = await st(); check('A opens folder', s.path.endsWith('alpha'), JSON.stringify(s));
    await tap('b'); s = await st(); check('B goes up, keeps place', s.path === box && s.name === 'alpha', JSON.stringify(s));
    await tap('rt'); s = await st(); check('RT jumps to end', s.at === 33); await shot('files');
    await focus('note.txt'); await tap('x'); await shot('menu'); await choose('Copy'); await focus('alpha'); await tap('a'); await tap('x'); await choose('Paste'); await choose('Keep both');
    check('paste never overwrites', fs.readFileSync(path.join(box, 'alpha', 'note.txt'), 'utf8') === 'original' && fs.existsSync(path.join(box, 'alpha', 'note (1).txt')), fs.readdirSync(path.join(box, 'alpha')).join());
    await go(box); await focus('beta'); await tap('x'); await choose('Cut'); await focus('alpha'); await tap('a', 'x'); await choose('Paste');
    check('cut and paste moves', fs.existsSync(path.join(box, 'alpha', 'beta')) && !fs.existsSync(path.join(box, 'beta')));
    await go(box); await focus('alpha'); await tap('x'); await choose('Copy'); await tap('a', 'x'); await choose('Paste');
    check('refuses copy into itself', !fs.existsSync(path.join(box, 'alpha', 'alpha')));
    await tap('x'); await choose('New folder'); await shot('keyboard'); await tap('x', 'menu'); await wait(300);
    check('new folder by keyboard', fs.existsSync(path.join(box, 'alpha', 'New folde')), fs.readdirSync(path.join(box, 'alpha')).join());
    await go(box); await focus('note.txt'); await tap('x'); await choose('Rename'); await tap('a', 'menu'); await wait(300);
    check('rename keeps extension', fs.existsSync(path.join(box, 'noteq.txt')), fs.readdirSync(box).join());
    await focus('noteq.txt'); await tap('x'); await choose('Delete'); await tap('b'); check('cancel delete', fs.existsSync(path.join(box, 'noteq.txt')));
    await tap('x'); await choose('Delete'); await choose('Move to'); await wait(1200); check('delete to Recycle Bin', !fs.existsSync(path.join(box, 'noteq.txt')));
    await tap('lt', 'y', 'y'); s = await st(); check('multi-select', s.picked === 2); await tap('b');
    await focus('pic.png'); await tap('a'); await wait(300); check('image viewer', await js(`document.querySelector('#viewer img')?.naturalWidth>0`)); await shot('viewer'); await tap('b');
    await focus('item 3.bin'); await tap('a'); check('other files use default app', opened.join() === path.join(box, 'item 3.bin'), opened.join());
    } else {
    await tap('view'); await shot('start'); check('View switches to browser', (await st()).mode === 'web');
    await js(`Web.load('${base}/')`); await wait(1500);
    const at = async (x, y) => { await js(`Web.state.cur.x=${x};Web.state.cur.y=${y};App.modes.web.moveCursor(0,0);0`); await wait(50); };
    const guest = () => webContents.getAllWebContents().find((c) => c.getType() === 'webview' && c.getURL() === base + '/');
    const g = (c) => guest().executeJavaScript(c);
    if (part === 'web') {
    const x0 = await js('Web.state.cur.x'); await js('__p.axes[0]=1;0'); await wait(200); await js('__p.axes[0]=0;0'); check('stick moves cursor', await js('Web.state.cur.x') > x0 + 50);
    await js('__p.axes[3]=1;0'); await wait(500); await js('__p.axes[3]=0;0'); await wait(300); check('stick scrolls page', await g('scrollY') > 50, await g('scrollY')); await g('scrollTo(0,0)');
    await at(200, 120); await tap('a'); await wait(600); check('text box opens keyboard', (await st()).layers === 1); await shot('webtype');
    await tap('a', 'right', 'a', 'x', 'y', 'a'); await wait(200); check('types into page', await g('i.value') === 'q w', JSON.stringify(await g('i.value'))); await tap('b');
    await at(200, 220); await tap('a'); await wait(300); await shot('select'); await tap('down', 'down', 'a'); await wait(200); check('drop-down works', await g('s.value') === 'Three', await g('s.value'));
    await at(150, 510); await tap('a'); await wait(900); check('download lands in Downloads', fs.existsSync(path.join(dl, 'got.bin')));
    await at(150, 410); await tap('a'); await wait(1200); check('new-tab link', await js('Web.state.tabs.length===2&&Web.state.tabs[1].title==="Second"')); await tap('lb');
    await at(150, 310); await tap('a'); await wait(900); check('link click', await js('Web.state.tabs[0].title') === 'Second'); await tap('b'); await wait(900); check('B goes back', await js('Web.state.tabs[0].title') === 'Test page');
    await js(`App.settings.webZoom=1.5;Web.view.setZoomFactor(1.5);0`); await wait(300); await at(200, 190); await tap('a'); await wait(600); check('clicks line up when zoomed', (await st()).layers === 1); await tap('b');
    const isolated = await g(`typeof pc+typeof require+typeof __joy`); check('pages cannot reach files', isolated === 'undefinedundefinedundefined', isolated);
    w.webContents.send('focus', false); await wait(100); await tap('view'); check('ignores pad when unfocused', (await st()).mode === 'web'); w.webContents.send('focus', true); await wait(100);
    check('address parsing', await js(`Web.toUrl('example.com')==='https://example.com'&&Web.toUrl('cats and dogs').includes('search?q=cats%20and')`));
    await js(`Web.load('https://example.com/')`); await wait(3500); await shot('example'); check('real https site', await js('Web.state.tabs[0].title') === 'Example Domain', await js('Web.state.tabs[0].title'));
    } else if (part === 'extras') {
    const saved = () => JSON.parse(fs.readFileSync(path.join(root, 'user', 'settings.json'), 'utf8'));
    const row = () => js("document.querySelector('#pageRows .focus')?.textContent");
    await tap('menu'); await choose('Settings'); await shot('settings'); check('settings page opens', (await row()).startsWith('Cursor speed'), await row());
    await tap('right', 'right'); await wait(200); check('setting changes and saves', saved().cursorSpeed === 1.9, JSON.stringify(saved().cursorSpeed));
    const to = async (label) => { await tap(...Array(25).fill('up')); for (let k = 0; k < 25 && !(await row()).startsWith(label); k++) await tap('down'); };
    await to('Text and button size'); await tap('right'); await wait(200); check('text size applies', await js("document.documentElement.style.getPropertyValue('--s')") === '1.15'); await tap('left');
    await to('Search engine'); await tap('right'); await wait(200); check('search engine applies', (await js("Web.toUrl('two words')")).startsWith('https://www.bing.com/search?q=two%20words'));
    await js('App.settings.webZoom=1.1;0'); await tap('down', 'right'); check('odd zoom steps to next choice', await js('App.settings.webZoom') === 1.25, await js('App.settings.webZoom'));
    await tap(...Array(25).fill('down')); await shot('settings2'); check('last setting reachable', (await row()).startsWith('Reset'), await row()); await choose0();
    async function choose0() { await tap('a'); await wait(150); await choose('Reset'); }
    await wait(200); check('reset clears settings', saved().cursorSpeed === undefined && saved().search === undefined, JSON.stringify(saved())); await tap('b'); check('B closes settings', (await st()).layers === 0);
    await js(`Web.load('${base}/slow?1')`); await wait(1500);
    const d = (i = 0) => js(`(()=>{const d=Downloads.list[${i}];return d&&{...d}})()`);
    const err = await js('Web.state.tabs[0].error'); check('download is not shown as a page error', err === '', err); await shot('topbar');
    const top = await js("document.querySelector('#download .bar i')?.style.width"); check('progress bar at top', parseFloat(top) > 0 && parseFloat(top) < 100, top);
    await tap('menu'); await choose('Downloads'); await shot('downloads'); const w1 = await js("parseFloat(document.querySelector('#pageRows .bar i').style.width)"); await wait(700);
    const w2 = await js("parseFloat(document.querySelector('#pageRows .bar i').style.width)"); check('progress bar moves', w2 > w1, w1 + ' ' + w2);
    await tap('a'); await wait(300); const p1 = await d(); await wait(900); const p2 = await d(); check('pause stops it', p1.paused && p2.got === p1.got, JSON.stringify([p1, p2])); await shot('paused');
    await tap('a'); await js(`Web.view.loadURL('${base}/slow?2').catch(()=>{});0`); await wait(900); check('second download listed', await js('Downloads.list.length') === 2);
    await tap('up', 'x'); await choose('Cancel'); await wait(400); check('cancel works', (await d(0)).state === 'cancelled', JSON.stringify(await d(0)));
    for (let k = 0; k < 20 && (await d(1)).state !== 'completed'; k++) await wait(300);
    check('resumed download completes', (await d(1)).state === 'completed' && fs.statSync(path.join(dl, 'big game.zip')).size === 4000000, JSON.stringify(await d(1))); await shot('done');
    check('no leftovers from cancel', fs.readdirSync(dl).length === 1, fs.readdirSync(dl).join());
    await tap('y'); await wait(400); check('Y opens Downloads folder', (await st()).path === dl && (await st()).layers === 0, JSON.stringify(await st()));
    } else if (part === 'tabs') {
    const kb = () => js("document.querySelector('#oskText div').textContent"), url = () => js('Web.state.tabs[Web.state.on].url');
    await tap('y'); await wait(150); await shot('edit'); check('Y shows current address', await kb() === base + '/', await kb());
    await tap('rb', 'a', 'x', 'a', 'menu'); await wait(900); check('address can be edited', await url() === base + '/q', await url());
    await tap('y', 'a'); check('typing replaces address', await kb() === 'q', await kb()); await tap('b');
    await js(`Web.newTab('${base}/two')`); await wait(900); await js(`Web.newTab('${base}/')`); await wait(900);
    await tap('ls'); await shot('tabbar'); check('L3 opens tab bar', await js('Web.state.bar') === 'tabs');
    await tap('left'); check('D-pad picks tab', await js('Web.state.on') === 1); await tap('x'); await wait(200);
    check('X closes that tab only', await js("Web.state.tabs.map(t=>t.title).join()") === 'Test page,Test page', await js("Web.state.tabs.map(t=>t.title).join()"));
    await tap('b'); check('B returns to page', await js('Web.state.bar') === null);
    await tap('x'); await wait(700); await choose('Reopen'); await wait(900); check('reopen closed tab', await url() === base + '/two', await url());
    await js("document.querySelector('#tabs i').click()"); check('mouse X closes tab', await js('Web.state.tabs.length') === 2);
    await js('Web.newTab()'); await js(`Web.load('${base}/')`); await wait(900); await tap('up'); await wait(300); check('up at page top reaches address', await js('Web.state.bar') === 'address', await js('Web.state.bar'));
    await tap('up', 'x', 'x', 'x'); await wait(200); check('closing last tab leaves a new one', await js("Web.state.tabs.length===1&&!Web.state.tabs[0].view")); await shot('last');
    await tap('ls', 'right', 'a'); await wait(200); check('plus opens tab', await js('Web.state.tabs.length') === 2);
    } else {
    await at(600, 60); await g('scrollTo(0,0)');
    await js('App.settings.webZoom=1;Web.view.setZoomFactor(1);0'); await wait(200);
    await tap('down'); await tap('down'); await tap('down'); const foc = await g('document.activeElement.textContent'); check('D-pad jumps to links', foc === 'second page', foc); await shot('jump');
    await tap('a'); await wait(900); check('A opens jumped link', await js('Web.state.tabs[0].title') === 'Second'); await tap('b'); await wait(900);
    await js('Web.state.cur.x=600;Web.state.cur.y=60;0'); await tap('down'); await tap('a'); await wait(600); check('A on jumped text box opens keyboard', (await st()).layers === 1); await tap('b');
    const sug = await js("Web.suggest('secon').map(s=>s.label).join()"); check('history suggestions', sug === 'Second', sug);
    await tap('y'); await wait(200); await shot('suggest'); check('suggestion row shown', await js("document.querySelectorAll('.sug').length>0")); await tap('b');
    await guest().executeJavaScript('document.documentElement.requestFullscreen().then(()=>1)', true); await wait(900); check('page full screen', await js("document.body.classList.contains('wide')")); await tap('b'); await wait(900); check('B leaves full screen', !(await g('!!document.fullscreenElement')));
    const ad = () => g(`Promise.all(['https://static.criteo.net/js/ld/publishertag.js','https://cdn.taboola.com/libtrc/loader.js','https://widgets.outbrain.com/outbrain.js','https://c.amazon-adsystem.com/aax2/apstag.js','https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js'].map(u=>new Promise(r=>{const s=document.createElement('script');s.onload=()=>r(1);s.onerror=()=>r(0);s.src=u+'?'+Math.random();document.head.append(s);setTimeout(()=>r(0),5000)}))).then(a=>a.reduce((x,y)=>x+y))`);
    await js('Web.setAdblock(true)'); const on1 = await js("pc.call('adblock',true).then(()=>'ok',e=>e.message)"); check('ad lists load', on1 === 'ok', on1);
    const withBlock = await ad(); await js('Web.setAdblock(false)'); const without = await ad(); await js('Web.setAdblock(true)');
    check('ad blocking blocks ads', without >= 2 && withBlock < without, `loaded ${withBlock} with, ${without} without`); console.log(`INFO ad scripts loaded: ${withBlock} of 5 with blocking, ${without} of 5 without`);
    await js(`Web.newTab('${base}/two',true)`); await wait(1000); const pv = (c) => js(`Web.view.executeJavaScript(${JSON.stringify(c)})`), src = (ad.toString().match(/`([\s\S]*)`/)[1]);
    const inPrivate = await pv(src); await js('Web.setAdblock(false)'); const inPrivateOff = await pv(src); await js('Web.setAdblock(true)'); check('ads are blocked in private tabs too', inPrivateOff >= 2 && inPrivate < inPrivateOff, `${inPrivate} with, ${inPrivateOff} without`);
    }
    }
  } catch (e) { bad++; console.log('FAIL crashed', e.stack); await shot('crash'); }
  console.log(`${bad} failed. Screenshots: ${shots}`); server.close(); app.exit(bad ? 1 : 0);
});
