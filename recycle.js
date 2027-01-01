// The Recycle Bin. For each deleted item Windows keeps two files: $I… (where it came from, its size and when it was
// deleted) and $R… (the item itself).
const path = require('path');
const fsp = require('original-fs').promises;

function parse(data) {
  if (data.length < 28) return null;
  const version = Number(data.readBigInt64LE(0)), size = Number(data.readBigInt64LE(8)), when = Number(data.readBigInt64LE(16) / 10000n) - 11644473600000;
  const text = version === 2 ? data.subarray(28, 28 + data.readUInt32LE(24) * 2) : version === 1 ? data.subarray(24, 24 + 520) : null;
  return text && { when, size, from: text.toString('utf16le').split('\0')[0] };
}
// Everything deleted on one drive since the given time.
async function look(root, since = -Infinity) {
  const bin = path.join(root, '$Recycle.Bin'), names = [], found = [];
  for (const owner of await fsp.readdir(bin).catch(() => [])) {
    const dir = path.join(bin, owner);
    for (const name of await fsp.readdir(dir).catch(() => [])) if (/^\$I/i.test(name)) names.push([dir, name]); // other people's bins can't be read
  }
  const one = async ([dir, name]) => {
    const info = path.join(dir, name), s = await fsp.stat(info).catch(() => null);
    if (!s || s.size > 70000 || s.mtimeMs < since - 5000) return;
    const x = parse(await fsp.readFile(info).catch(() => Buffer.alloc(0)));
    if (x?.from && x.when >= since - 5000) found.push({ ...x, info, item: path.join(dir, `$R${name.slice(2)}`) });
  };
  for (let i = 0; i < names.length; i += 32) await Promise.all(names.slice(i, i + 32).map(one));
  return found;
}

module.exports = ({ freeName, drives, forEach }) => {
  let known = new Map(); // what the page shows; only these can be restored or deleted
  async function putBack(x) {
    await fsp.mkdir(path.dirname(x.from), { recursive: true });
    const to = await freeName(path.dirname(x.from), path.basename(x.from));
    await fsp.rename(x.item, to);
    await fsp.unlink(x.info).catch(() => {});
    return to;
  }
  const act = (ids, fn) => forEach(ids, async (id) => {
    const x = known.get(id);
    if (!x) throw new Error('it isn\'t in the Recycle Bin any more');
    const r = await fn(x);
    known.delete(id);
    return r;
  }, (id) => known.get(id)?.from || id);
  const gone = async (x) => {
    await fsp.rm(x.item, { recursive: true, maxRetries: 2, retryDelay: 150 }).catch((e) => { if (e.code !== 'ENOENT') throw e; });
    await fsp.unlink(x.info).catch(() => {});
    return x.from;
  };
  return {
    // Undoing a delete: the newest matching item deleted since the given time.
    async restoreItem(original, since) {
      const same = (await look(path.parse(original).root, since)).filter((x) => x.from.toLowerCase() === original.toLowerCase()).sort((a, b) => b.when - a.when)[0];
      if (!same) throw new Error('it isn\'t in the Recycle Bin any more');
      return putBack(same);
    },
    api: {
      async bin() {
        const all = (await Promise.all((module.exports.roots || drives)().map((d) => look(d)))).flat(), out = [];
        known = new Map();
        for (let i = 0; i < all.length; i += 32) {
          await Promise.all(all.slice(i, i + 32).map(async (x) => {
            const s = await fsp.lstat(x.item).catch(() => null);
            if (!s) return; // only the note is left
            known.set(x.info, x);
            out.push({ id: x.info, name: path.basename(x.from), folder: path.dirname(x.from), when: x.when, size: x.size, isDir: s.isDirectory() });
          }));
        }
        return out.sort((a, b) => b.when - a.when);
      },
      binRestore: (ids) => act(ids, putBack),
      binDelete: (ids) => act(ids, gone)
    }
  };
};
