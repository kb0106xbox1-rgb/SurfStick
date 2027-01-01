// Finds files with exactly the same contents, in a helper process so a big search never slows the app.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const fsp = fs.promises;
process.noAsar = true;
const SMALLEST = 100 * 1000, END = 64 * 1024;
// Apps, games and Windows keep copies on purpose. Removing those would break things, so they're never offered.
const appsOwn = /^(\$.*|\..*|system volume information|windowsapps|xboxgames|steamapps|node_modules|appdata|recovery|msocache|config\.msi)$/i;
const rootOnly = /^(windows|windows\.old|program files|program files \(x86\)|programdata|perflogs)$/i;

function finder(news = () => {}) {
  let run = 0, s = null;
  async function pool(list, size, mine, fn) {
    let i = 0;
    await Promise.all(Array.from({ length: size }, async () => { while (i < list.length && mine === run) await fn(list[i++]); }));
  }
  async function ends(f) {
    const h = await fsp.open(f.path, 'r');
    try {
      const b = Buffer.alloc(Math.min(f.size, END * 2)), first = Math.min(f.size, END);
      await h.read(b, 0, first, 0);
      if (b.length > first) await h.read(b, first, b.length - first, f.size - (b.length - first));
      return crypto.createHash('sha256').update(b).digest('hex');
    } finally { await h.close(); }
  }
  async function whole(f, mine, state) {
    const h = await fsp.open(f.path, 'r'), hash = crypto.createHash('sha256'), b = Buffer.allocUnsafe(2 * 1024 * 1024);
    try {
      for (;;) {
        if (mine !== run) return null;
        const { bytesRead } = await h.read(b, 0, b.length, null);
        if (!bytesRead) return hash.digest('hex');
        hash.update(b.subarray(0, bytesRead)); state.got += bytesRead;
      }
    } finally { await h.close(); }
  }
  const split = (list, key) => { const m = new Map(); for (const f of list) { const k = key(f); if (k) m.has(k) ? m.get(k).push(f) : m.set(k, [f]); } return [...m.values()].filter((g) => g.length > 1); };
  async function scan(root) {
    const mine = ++run, state = s = { root, phase: 'looking', done: false, files: 0, got: 0, total: 0, groups: [], when: Date.now() };
    const tell = () => news({ phase: state.phase, done: state.done, files: state.files, got: state.got, total: state.total });
    const timer = setInterval(tell, 500);
    try {
      const bySize = new Map(), links = new Set(), queue = [root];
      await new Promise((end) => {
        let active = 0;
        const pump = () => {
          while (mine === run && active < 32 && queue.length) { active++; read(queue.pop()).catch(() => {}).finally(() => { active--; pump(); }); }
          if (!active) end();
        };
        pump();
      });
      async function read(dir) {
        const top = path.parse(dir).root === dir;
        for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
          if (mine !== run) return;
          const p = path.join(dir, e.name);
          if (e.isDirectory()) { if (!appsOwn.test(e.name) && !(top && rootOnly.test(e.name))) queue.push(p); continue; }
          if (!e.isFile()) continue;
          const x = await fsp.lstat(p).catch(() => null);
          if (!x?.isFile()) continue;
          state.files++;
          if (x.size < SMALLEST || !x.blocks) continue; // no blocks: it's only online, and reading it would download it
          if (x.nlink > 1) { // two names for one file take no extra space
            const b = await fsp.lstat(p, { bigint: true }).catch(() => null), key = b && `${b.dev}:${b.ino}`;
            if (!b || links.has(key)) continue;
            links.add(key);
          }
          const f = { path: p, size: x.size, mtime: x.mtimeMs };
          bySize.has(x.size) ? bySize.get(x.size).push(f) : bySize.set(x.size, [f]);
        }
      }
      if (mine !== run) return;
      state.phase = 'comparing';
      const maybe = [...bySize.values()].filter((g) => g.length > 1).flat();
      await pool(maybe, 8, mine, async (f) => { f.ends = await ends(f).catch(() => null); });
      if (mine !== run) return;
      const close = split(maybe, (f) => f.ends && `${f.size}:${f.ends}`).sort((a, b) => b[0].size * (b.length - 1) - a[0].size * (a.length - 1));
      state.total = close.reduce((n, g) => n + (g[0].size > END * 2 ? g[0].size * g.length : 0), 0);
      // Small files mostly wait for the disk, so more of them go at once. Big ones would only get in each other's way.
      const compare = async (g) => {
        if (g[0].size > END * 2) for (const f of g) f.all = await whole(f, mine, state).catch(() => null);
        if (mine !== run) return;
        for (const same of g[0].size > END * 2 ? split(g, (f) => f.all) : [g]) state.groups.push({ size: g[0].size, files: same.map(({ path: p, mtime }) => ({ path: p, mtime })).sort((a, b) => a.mtime - b.mtime) });
      };
      await Promise.all([pool(close.filter((g) => g[0].size >= 16e6), 2, mine, compare), pool(close.filter((g) => g[0].size < 16e6), 8, mine, compare)]);
      if (mine === run) state.done = true;
    } finally { clearInterval(timer); if (mine === run) tell(); }
  }
  return {
    open(root) { scan(root); },
    stop() { if (!s?.done) { run++; s = null; } },
    forget(paths) { const gone = new Set(paths); for (const g of s?.groups || []) g.files = g.files.filter((f) => !gone.has(f.path)); if (s) s.groups = s.groups.filter((g) => g.files.length > 1); },
    view() {
      if (!s) return null;
      const spare = (g) => g.size * (g.files.length - 1), groups = [...s.groups].sort((a, b) => spare(b) - spare(a));
      return { root: s.root, phase: s.phase, done: s.done, files: s.files, got: s.got, total: s.total, count: groups.length, spare: groups.reduce((n, g) => n + spare(g), 0), groups: groups.slice(0, 200) };
    }
  };
}
module.exports = finder;

if (process.parentPort) {
  const f = finder((news) => process.parentPort.postMessage({ news }));
  process.parentPort.on('message', async ({ data: { id, op, args } }) => {
    try { process.parentPort.postMessage({ id, value: await f[op](...args) }); } catch (e) { process.parentPort.postMessage({ id, error: e.message }); }
  });
}
