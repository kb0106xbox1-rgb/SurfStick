// Adds up what's using the space on a drive or folder, in a helper process so a big scan never slows the app.
const fs = require('fs'), path = require('path');
const fsp = fs.promises;
process.noAsar = true; // .asar files are ordinary files here

function scanner(news = () => {}) {
  let nodes = [], root = '', run = 0, done = false, denied = 0, when = 0, big = [], linked = new Set();
  const where = (n) => n.parent ? path.join(where(n.parent), n.name) : root;
  const add = (n, size, files) => { for (; n; n = n.parent) { n.size += size; n.files += files; } };
  const node = (name, parent) => { const n = { id: nodes.length, name, parent, size: 0, files: 0, dirs: [] }; nodes.push(n); parent?.dirs.push(n); return n; };
  // Space really taken on the disk: online-only cloud files take none, and a file with two names counts once.
  async function weigh(p) {
    const s = await fsp.lstat(p);
    if (s.isSymbolicLink()) return null; // it lives somewhere else
    if (s.isDirectory()) return 'dir';
    const taken = s.blocks * 512;
    // Windows reports nonsense for a few of its own compressed files, so never believe much more than the file's length.
    return { size: taken >= 0 && taken <= s.size + 4e6 ? taken : s.size, shared: s.nlink > 1 };
  }
  async function read(n, mine, queue) {
    const dir = where(n);
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch (e) { if (mine === run && e.code !== 'ENOENT') denied++; return; }
    const rest = [];
    for (const e of entries) if (e.isDirectory()) queue.push(node(e.name, n)); else rest.push(e.name);
    let size = 0, count = 0;
    for (let i = 0; i < rest.length && mine === run; i += 16) {
      await Promise.all(rest.slice(i, i + 16).map(async (name) => {
        const full = path.join(dir, name), w = await weigh(full).catch(() => null);
        if (!w || mine !== run) return;
        if (w === 'dir') { queue.push(node(name, n)); return; }
        if (w.shared) {
          const s = await fsp.lstat(full, { bigint: true }).catch(() => null), key = s && `${s.dev}:${s.ino}`;
          if (mine !== run || linked.has(key)) return;
          linked.add(key);
        }
        size += w.size; count++;
        if (w.size >= 1e6) big.push({ name, path: full, size: w.size });
      }));
    }
    if (mine !== run) return;
    add(n, size, count);
    if (big.length > 2000) big = big.sort((a, b) => b.size - a.size).slice(0, 200);
  }
  async function scan(start) {
    const mine = ++run;
    nodes = []; big = []; linked = new Set(); denied = 0; done = false; when = Date.now(); root = start;
    const queue = [node(start, null)];
    const tell = () => news({ done, files: nodes[0].files, size: nodes[0].size });
    const timer = setInterval(tell, 700);
    await new Promise((end) => {
      let active = 0;
      const pump = () => {
        while (mine === run && active < 48 && queue.length) { active++; read(queue.pop(), mine, queue).finally(() => { active--; pump(); }); }
        if (!active) end();
      };
      pump();
    });
    clearInterval(timer);
    if (mine !== run) return;
    done = true; linked = new Set();
    tell();
  }
  function find(p) {
    const rel = path.relative(root, p);
    if (!nodes.length || rel.startsWith('..') || path.isAbsolute(rel)) return null;
    let n = nodes[0];
    for (const part of rel.split('\\').filter(Boolean)) if (!(n = n.dirs.find((d) => d.name.toLowerCase() === part.toLowerCase()))) return null;
    return n;
  }
  return {
    // Uses the last finished scan when it covers this folder.
    open(p, fresh) {
      const n = !fresh && done && find(p);
      if (n) return n.id;
      scan(p);
      return 0;
    },
    stop() { if (!done) { run++; nodes = []; } },
    async view(id, biggest) {
      const n = nodes[id] || nodes[0];
      if (!n) return null;
      const base = { id: n.id, path: where(n), size: n.size, files: n.files, up: n.parent?.id ?? null, root, done, denied, when, biggest: !!biggest };
      let items;
      if (biggest) items = [...big].sort((a, b) => b.size - a.size).slice(0, 100);
      else {
        const names = (await fsp.readdir(base.path, { withFileTypes: true }).catch(() => [])).filter((e) => !e.isDirectory()).map((e) => e.name);
        const files = [];
        for (let i = 0; i < names.length; i += 32) {
          files.push(...await Promise.all(names.slice(i, i + 32).map(async (name) => {
            const full = path.join(base.path, name), w = await weigh(full).catch(() => null);
            return w && w !== 'dir' ? { name, path: full, size: w.size } : null;
          })));
        }
        items = [...n.dirs.map((d) => ({ id: d.id, name: d.name, path: path.join(base.path, d.name), size: d.size, files: d.files })), ...files.filter(Boolean)].sort((a, b) => b.size - a.size);
      }
      const rest = items.slice(150);
      return { ...base, items: items.slice(0, 150), more: rest.length, moreSize: rest.reduce((a, x) => a + x.size, 0) };
    }
  };
}
module.exports = scanner;

if (process.parentPort) {
  const s = scanner((news) => process.parentPort.postMessage({ news }));
  process.parentPort.on('message', async ({ data: { id, op, args } }) => {
    try { process.parentPort.postMessage({ id, value: await s[op](...args) }); } catch (e) { process.parentPort.postMessage({ id, error: e.message }); }
  });
}
