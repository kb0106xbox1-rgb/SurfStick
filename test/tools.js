// The Recycle Bin, zip, duplicate and network parts on their own, in a throwaway folder with a made-up Recycle Bin.
const M = require('module'), fs = require('fs'), L = M._load; M._load = function (n, ...a) { return n === 'original-fs' ? fs : L.call(this, n, ...a); };
const os = require('os'), path = require('path'), crypto = require('crypto'), cp = require('child_process'), fsp = fs.promises;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'surfstick-')), at = (...p) => path.join(root, ...p);
let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log(ok ? 'PASS' : 'FAIL', n, ok ? '' : x); };
const freeName = async (dir, name) => { const { name: s, ext } = path.parse(name); let c = path.join(dir, name); for (let i = 1; fs.existsSync(c); i++) c = path.join(dir, `${s} (${i})${ext}`); return c; };
const forEach = async (ids, fn) => { const out = [], failed = []; for (const p of ids) try { out.push({ from: p, to: await fn(p) }); } catch (e) { failed.push(e.message); } return { done: out.length, failed, out }; };
async function bin() {
  const mod = require('../recycle.js'), b = at('$Recycle.Bin', 'S-1-5-test'); fs.mkdirSync(b, { recursive: true }); mod.roots = () => [root];
  const put = (id, from, when, dir) => { const n = Buffer.from(from + '\0', 'utf16le'), i = Buffer.alloc(28); i.writeBigInt64LE(2n); i.writeBigInt64LE(5n, 8); i.writeBigInt64LE(BigInt(when + 11644473600000) * 10000n, 16); i.writeUInt32LE(n.length / 2, 24); fs.writeFileSync(path.join(b, '$I' + id), Buffer.concat([i, n])); if (dir) { fs.mkdirSync(path.join(b, '$R' + id)); fs.writeFileSync(path.join(b, '$R' + id, 'in.txt'), 'in'); fs.chmodSync(path.join(b, '$R' + id, 'in.txt'), 0o444); } else if (dir !== null) fs.writeFileSync(path.join(b, '$R' + id), 'hello'); };
  const keep = at('outside'); fs.mkdirSync(keep); fs.writeFileSync(path.join(keep, 'safe.txt'), 'safe');
  put('AAA.txt', at('docs', 'é one.txt'), 1000, false); put('BBB', at('folder'), 3000, true); put('CCC.txt', at('c.txt'), 2000, false); put('DDD.txt', at('ghost.txt'), 4000, null); fs.writeFileSync(path.join(b, '$Ibad'), 'junk'); fs.writeFileSync(path.join(b, 'desktop.ini'), '');
  fs.symlinkSync(keep, path.join(b, '$RBBB', 'link'), 'junction');
  const r = mod({ freeName, drives: () => [], forEach }), list = await r.api.bin();
  check('bin lists newest first', list.map((x) => x.name).join() === 'folder,c.txt,é one.txt' && list[0].isDir && list[1].size === 5, JSON.stringify(list));
  fs.writeFileSync(at('c.txt'), 'newer'); const back = await r.api.binRestore([list[1].id, list[2].id]); check('restores, even into a missing folder', back.done === 2 && fs.readFileSync(at('docs', 'é one.txt'), 'utf8') === 'hello'); check('restoring keeps a newer file', fs.readFileSync(at('c.txt'), 'utf8') === 'newer' && fs.existsSync(at('c (1).txt')));
  const odd = await r.api.binDelete([at('c.txt')]); check('only listed items can be deleted', odd.done === 0 && fs.existsSync(at('c.txt')));
  const d = await r.api.binDelete([list[0].id]); check('deletes for good, with read-only files', d.done === 1 && !fs.existsSync(path.join(b, '$RBBB')) && !fs.existsSync(path.join(b, '$IBBB')), JSON.stringify(d)); check('but never follows links out', fs.existsSync(path.join(keep, 'safe.txt'))); check('and is empty then', (await r.api.bin()).length === 0);
}
async function zips() {
  const yauzl = require('yauzl'), makeZip = require('../zip.js'), d = at('zip'); fs.mkdirSync(d); const text = 'words and more words. '.repeat(200000), noise = crypto.randomBytes(5e6);
  fs.writeFileSync(path.join(d, 'a.txt'), text); fs.writeFileSync(path.join(d, 'n.bin'), noise); fs.writeFileSync(path.join(d, 'none'), ''); fs.writeFileSync(path.join(d, 'p.jpg'), noise.subarray(0, 9000));
  const items = [{ name: 'dir', isDir: true, mtime: Date.now() }, ...[['a.txt', 'dir/été 😀.txt'], ['n.bin', 'dir/n.bin'], ['gone', 'dir/gone'], ['none', 'none'], ['p.jpg', 'p.jpg']].map(([f, name]) => ({ file: path.join(d, f), name, size: fs.existsSync(path.join(d, f)) ? fs.statSync(path.join(d, f)).size : 5, mtime: new Date(2020, 5, 6, 7, 8, 10).getTime() }))];
  items[2].size = 0xf0000001; // pretend it's huge, to use the big-file layout
  let got = 0; const z = path.join(d, 'out.zip'), r = await makeZip(items, z, { check() {}, moved: (n) => { got += n; }, naming() {} });
  check('zip reports a missing file and goes on', r.skipped.length === 1 && r.count === 5); check('zip makes text smaller', fs.statSync(z).size < noise.length + 200000, fs.statSync(z).size); check('progress adds up', got === text.length + noise.length + 9000, got);
  const read = await new Promise((ok, no) => yauzl.open(z, { lazyEntries: true }, (e, f) => { if (e) return no(e); const out = {}; f.on('entry', (en) => { if (en.fileName.endsWith('/')) { out[en.fileName] = 1; return f.readEntry(); } f.openReadStream(en, (er, s) => { if (er) return no(er); const c = []; s.on('data', (x) => c.push(x)).on('end', () => { out[en.fileName] = Buffer.concat(c); out.when = en.getLastModDate(); f.readEntry(); }); }); }); f.on('end', () => ok(out)); f.on('error', no); f.readEntry(); }));
  check('everything reads back the same', read['dir/'] === 1 && read['dir/été 😀.txt'].toString() === text && read['dir/n.bin'].equals(noise) && read.none.length === 0 && read['p.jpg'].length === 9000, Object.keys(read).join()); check('dates are kept', +read.when === +new Date(2020, 5, 6, 7, 8, 10), read.when);
  const out = path.join(d, 'win'); fs.mkdirSync(out); const ps = cp.spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Add-Type -A System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory($env:Z,$env:O)'], { env: { ...process.env, Z: z, O: out }, encoding: 'utf8' }); check('Windows opens it too', ps.status === 0 && fs.readFileSync(path.join(out, 'dir', 'été 😀.txt'), 'utf8') === text && fs.readFileSync(path.join(out, 'dir', 'n.bin')).equals(noise), ps.stderr);
}
async function dupes() {
  const d = at('dup'), w = (p, b) => { fs.mkdirSync(path.dirname(path.join(d, p)), { recursive: true }); fs.writeFileSync(path.join(d, p), b); }, A = crypto.randomBytes(900000), B = Buffer.from(A), C = crypto.randomBytes(120000); B[450000] ^= 1;
  w('a1.bin', A); w('sub/a2.bin', A); w('sub/deep/a3.bin', A); w('b.bin', B); w('c1.bin', C); w('c2.bin', C); w('small1', 'x'); w('small2', 'x'); w('AppData/a4.bin', A); w('steamapps/a5.bin', A); w('.git/a6.bin', A); fs.linkSync(path.join(d, 'c1.bin'), path.join(d, 'c-link.bin')); fs.symlinkSync(path.join(d, 'sub'), path.join(d, 'loop'), 'junction');
  const f = require('../dupes.js')(); f.open(d); let v; for (let i = 0; i < 100 && !(v = f.view()).done; i++) await new Promise((r) => setTimeout(r, 50));
  const g = v.groups.map((x) => x.files.map((y) => path.relative(d, y.path)).sort().join()); check('finds exact copies only', v.done && g.length === 2 && g[0] === 'a1.bin,sub\\a2.bin,sub\\deep\\a3.bin', JSON.stringify(g)); check('a second name for a file is no copy', v.groups[1]?.files.length === 2, JSON.stringify(g)); check('adds up the space', v.spare === 1800000 + 120000, v.spare);
  f.forget([path.join(d, 'c1.bin'), path.join(d, 'c-link.bin'), path.join(d, 'a1.bin')]); check('forgets deleted ones', f.view().count === 1 && f.view().groups[0].files.length === 2);
}
async function network() {
  const n = require('../network.js'), t = Date.now(), say = (p) => p.then(() => 'ok', (e) => e.message); const off = await say(n.awake('\\\\surfstick-none.invalid\\x')); check('a computer that is off is noticed quickly', /isn't answering/.test(off) && Date.now() - t < 8000, off);
  check('odd names are refused', /isn't a computer/.test(await say(n.api.shares('a b; calc'))) && /isn't right/.test(await say(n.api.signIn({ path: '\\\\.\\C:', user: 'x' }))));
  const { powershell } = require('../eject.js'), j = await powershell(`${n.types}$n = New-Object 'Collections.Generic.List[string]'; $r=[Lan]::Shares('localhost',$n); "$r $($n.Count) " + [Lan]::Join('\\\\surfstick-none.invalid\\x','nobody','x')`, 50000).catch((e) => e.message); check('Windows calls work', /^\d+ \d+ (53|67|1203)$/.test(j), j.slice(0, 600)); console.log('INFO', j.slice(0, 40));
}
Promise.all([bin, zips, dupes, network].map((f) => f().catch((e) => check(f.name + ' crashed', false, e.stack)))).then(() => { fs.rmSync(root, { recursive: true, force: true }); console.log(`${bad} failed.`); process.exit(bad ? 1 : 0); });
