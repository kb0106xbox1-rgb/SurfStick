// Moving and copying on their own, when files with the same name are already there. Throwaway folder, pretend Recycle Bin.
const M = require('module'), fs = require('fs'), L = M._load; M._load = function (n, ...a) { return n === 'original-fs' ? fs : L.call(this, n, ...a); };
const os = require('os'), path = require('path');
let bad = 0; const check = (n, ok, x = '') => { if (!ok) bad++; console.log(ok ? 'PASS' : 'FAIL', n, ok ? '' : x); };
const roots = [fs.mkdtempSync(path.join(os.tmpdir(), 'surfstick-'))];
if (process.env.SURFSTICK_OTHER_DRIVE) roots.push(fs.mkdtempSync(path.join(process.env.SURFSTICK_OTHER_DRIVE, 'surfstick-')));
const freeName = async (dir, name) => { const { name: s, ext } = path.parse(name); let c = path.join(dir, name); for (let i = 1; fs.existsSync(c); i++) c = path.join(dir, `${s} (${i})${ext}`); return c; };
const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
let bin = {}, stuck = false;
const jobs = require('../jobs.js')({ send() {}, freeName, samePath, checkNotInside() {}, friendly: (e) => e.message,
  trash: async (p) => { if (stuck) throw new Error('no bin'); bin[p] = fs.readFileSync(p, 'utf8'); fs.unlinkSync(p); } });
const read = (...p) => { try { return fs.readFileSync(path.join(...p), 'utf8'); } catch { return null; } };
async function round(where, a, b) {
  const fill = (dir, files) => { fs.rmSync(dir, { recursive: true, force: true }); for (const [n, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, n)), { recursive: true }); fs.writeFileSync(path.join(dir, n), t); } };
  const reset = () => { bin = {}; stuck = false; fill(a, { 'x.txt': 'new', 'y.txt': 'y', 'd/in.txt': 'new in', 'two/x.txt': 'second' }); fill(b, { 'x.txt': 'old', 'd/in.txt': 'old in' }); };
  const all = ['x.txt', 'y.txt', 'd'].map((n) => path.join(a, n)), say = (n) => `${where}: ${n}`;
  reset(); const c = await jobs.clashes(all, b); check(say('finds same names'), JSON.stringify(c) === '[{"name":"x.txt","file":true},{"name":"d","file":false}]', JSON.stringify(c));
  for (const op of ['copy', 'move']) {
    const left = (n) => (read(a, n) !== null) === (op === 'copy');
    reset(); let r = await jobs[op](all, b); check(say(`${op} keeps both`), r.done === 3 && read(b, 'x.txt') === 'old' && read(b, 'x (1).txt') === 'new' && read(b, 'd (1)', 'in.txt') === 'new in' && left('x.txt'), JSON.stringify(r));
    reset(); r = await jobs[op](all, b, 'skip'); check(say(`${op} skips`), r.done === 1 && r.skipped === 2 && read(b, 'x.txt') === 'old' && read(a, 'x.txt') === 'new' && read(b, 'y.txt') === 'y' && read(a, 'd/in.txt') === 'new in', JSON.stringify(r));
    reset(); r = await jobs[op](all, b, 'replace'); check(say(`${op} replaces the file, never the folder`), r.done === 3 && read(b, 'x.txt') === 'new' && !fs.existsSync(path.join(b, 'x (1).txt')) && bin[path.join(b, 'x.txt')] === 'old' && read(b, 'd', 'in.txt') === 'old in' && read(b, 'd (1)', 'in.txt') === 'new in' && left('x.txt') && r.replaced.length === 1 && r.out[0].to === path.join(b, 'x.txt'), JSON.stringify(r));
    reset(); stuck = true; r = await jobs[op]([all[0]], b, 'replace'); check(say(`${op} loses nothing without a Recycle Bin`), r.failed.length === 1 && read(b, 'x.txt') === 'old' && read(b, 'x (1).txt') === 'new', JSON.stringify(r));
    reset(); r = await jobs[op]([all[0], path.join(a, 'two', 'x.txt')], b, 'replace'); check(say(`${op} of two with one name keeps both`), r.done === 2 && read(b, 'x.txt') === 'new' && read(b, 'x (1).txt') === 'second' && Object.keys(bin).length === 1, JSON.stringify(r));
  }
  reset(); const r = await jobs.copy([all[0]], a, 'replace'); check(say('copy beside itself keeps the original'), read(a, 'x.txt') === 'new' && read(a, 'x (1).txt') === 'new' && !Object.keys(bin).length, JSON.stringify(r));
}
(async () => {
  await round('same drive', path.join(roots[0], 'a'), path.join(roots[0], 'b'));
  if (roots[1]) await round('other drive', path.join(roots[0], 'a'), path.join(roots[1], 'b'));
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
