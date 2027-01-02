// Long file tasks (copy, move, extract) with progress and cancel, and file search.
const path = require('path');
const { spawn } = require('child_process');
const { pipeline } = require('stream/promises');
const yauzl = require('yauzl');
const makeZip = require('./zip.js');
const fs = require('original-fs');
const fsp = fs.promises;

const CHUNK = 4 * 1024 * 1024;
const cancelled = () => Object.assign(new Error('Cancelled'), { code: 'CANCELLED' });
const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');

module.exports = ({ send, freeName, samePath, checkNotInside, friendly, trash }) => {
  let job = null, search = null;

  async function run(op, items, prepare, each) {
    if (job) throw new Error('Wait for the current task to finish.');
    const j = job = { op, got: 0, total: 0, name: '', cancelled: false, child: null, skipped: 0, replaced: [], made: new Set() };
    const report = () => send('job', { op, got: j.got, total: j.total, name: j.name });
    report();
    const timer = setInterval(report, 150);
    const failed = [];
    const out = []; // where each item ended up, so it can be undone
    let done = 0;
    try {
      await prepare(j);
      for (const item of items) {
        if (j.cancelled) break;
        try { const to = await each(item, j); done++; if (to) out.push({ from: item, to }); } catch (e) {
          if (e.code === 'CANCELLED') break;
          if (e.code === 'SKIPPED') { j.skipped++; continue; }
          failed.push(`${path.basename(item)}: ${friendly(e)}`);
        }
      }
    } catch (e) {
      if (e.code !== 'CANCELLED') throw e;
    } finally {
      clearInterval(timer);
      job = null;
      send('job', null);
    }
    return { done, failed, out, cancelled: j.cancelled, skipped: j.skipped, replaced: j.replaced };
  }
  const check = (j) => { if (j.cancelled) throw cancelled(); };

  async function measure(p, j) {
    check(j);
    const s = await fsp.lstat(p);
    if (s.isSymbolicLink()) return 0;
    if (!s.isDirectory()) return s.size;
    let sum = 0;
    for (const name of await fsp.readdir(p)) sum += await measure(path.join(p, name), j);
    return sum;
  }
  async function checkSpace(dir, need) {
    const s = await fsp.statfs(dir);
    if (need > s.bavail * s.bsize) throw Object.assign(new Error('Not enough space on that drive.'), { code: 'NOSPACE' });
  }

  // `own.made` turns true once the target exists because of us, so clean-up never removes someone else's file.
  async function copyTree(src, dest, j, own) {
    check(j);
    const s = await fsp.lstat(src);
    j.name = path.basename(src);
    if (s.isSymbolicLink()) {
      const isDir = await fsp.stat(src).then((x) => x.isDirectory(), () => false);
      await fsp.symlink(await fsp.readlink(src), dest, isDir ? 'junction' : 'file');
      own.made = true;
    } else if (s.isDirectory()) {
      await fsp.mkdir(dest);
      own.made = true;
      for (const name of await fsp.readdir(src)) await copyTree(path.join(src, name), path.join(dest, name), j, own);
      await fsp.utimes(dest, s.atime, s.mtime);
    } else if (s.size < CHUNK) {
      await fsp.copyFile(src, dest, fs.constants.COPYFILE_EXCL);
      own.made = true;
      j.got += s.size;
    } else await copyBig(src, dest, s, j, own);
  }
  async function copyBig(src, dest, s, j, own) {
    const from = await fsp.open(src, 'r');
    let to;
    try {
      to = await fsp.open(dest, 'wx');
      own.made = true;
      const buf = Buffer.allocUnsafe(CHUNK);
      for (;;) {
        check(j);
        const { bytesRead } = await from.read(buf, 0, CHUNK, null);
        if (!bytesRead) break;
        for (let o = 0; o < bytesRead;) o += (await to.write(buf, o, bytesRead - o, null)).bytesWritten;
        j.got += bytesRead;
      }
    } finally { await to?.close(); await from.close(); }
    await copyMark(src, [dest]);
    await fsp.utimes(dest, s.atime, s.mtime);
    if (!(s.mode & 0o200)) await fsp.chmod(dest, 0o444);
  }
  // Windows notes "this came from the internet" beside a file. Keep the note, so its safety warnings still appear.
  async function copyMark(src, targets) {
    const mark = await fsp.readFile(`${src}:Zone.Identifier`).catch(() => null);
    if (mark) for (const t of targets) await fsp.writeFile(`${t}:Zone.Identifier`, mark).catch(() => {});
  }
  async function copyInto(src, dir, j, name = path.basename(src)) {
    checkNotInside(src, dir);
    const dest = await freeName(dir, name), own = { made: false };
    try { await copyTree(src, dest, j, own); } catch (e) {
      if (own.made) await fsp.rm(dest, { recursive: true, force: true }).catch(() => {});
      throw e;
    }
    return dest;
  }

  // Puts one item in a folder. When a file with its name is already there, `how` decides: 'both', 'skip' or 'replace'.
  // The old file only goes to the Recycle Bin once the new one has safely arrived beside it.
  async function place(src, dir, how, j, carry) {
    const want = path.join(dir, path.basename(src)), key = want.toLowerCase();
    const old = samePath(src, want) || j.made.has(key) ? null : await fsp.lstat(want).catch(() => null);
    if (old && how === 'skip') throw Object.assign(new Error('Skipped'), { code: 'SKIPPED' });
    const swap = old?.isFile() && how === 'replace' && (await fsp.lstat(src)).isFile();
    const dest = await carry();
    j.made.add(dest.toLowerCase());
    if (!swap) return dest;
    try { await trash(want); await fsp.rename(dest, want); } catch (e) { throw new Error(`the old file couldn't be replaced, so the new one is called "${path.basename(dest)}" (${friendly(e)})`); }
    j.made.add(key); j.replaced.push(want);
    return want;
  }

  async function moveAcross(src, dir, j, name) {
    const dest = await copyInto(src, dir, j, name);
    try { await fsp.rm(src, { recursive: true }); } catch (e) { throw new Error(`copied, but the original couldn't be removed (${friendly(e)})`); }
    return dest;
  }

  async function listFiles(dir) {
    const out = [];
    for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) out.push(...await listFiles(p)); else if (e.isFile()) out.push(p);
    }
    return out;
  }

  // ---------- zip ----------
  const NEEDS_PASSWORD = 'it needs a password, which SurfStick can\'t enter';
  function openZip(file) {
    return new Promise((resolve, reject) => {
      yauzl.open(file, { lazyEntries: true, autoClose: false }, (err, zip) => {
        if (err) return reject(new Error('it may be damaged or not a real zip'));
        const entries = [];
        // yauzl stops with an error on names that point outside the target folder.
        zip.on('error', (e) => { zip.close(); reject(new Error(`it isn't safe or may be damaged (${e.message.slice(0, 120)})`)); });
        zip.on('entry', (e) => { entries.push(e); zip.readEntry(); });
        zip.on('end', () => resolve({ zip, entries }));
        zip.readEntry();
      });
    });
  }
  // Names that are fine elsewhere can mean something else on Windows, such as "a:b" or "con".
  const safeName = (n) => {
    const s = n.replace(/[<>:"|?*\\\x00-\x1f]/g, '_').replace(/[. ]+$/, '') || '_';
    return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s) ? `_${s}` : s;
  };
  async function unzip({ zip, entries }, temp, j) {
    for (const e of entries) {
      check(j);
      const parts = e.fileName.split('/').filter((x) => x && x !== '.').map(safeName);
      if (!parts.length) continue;
      const target = path.join(temp, ...parts);
      if (e.fileName.endsWith('/')) { await fsp.mkdir(target, { recursive: true }); continue; }
      await fsp.mkdir(path.dirname(target), { recursive: true });
      j.name = parts.at(-1);
      const from = await new Promise((ok, no) => zip.openReadStream(e, (err, s) => err ? no(err) : ok(s)));
      const out = await freeName(path.dirname(target), path.basename(target)); // two names may differ only in case
      await pipeline(from, async function* (chunks) { for await (const c of chunks) { check(j); j.got += c.length; yield c; } }, fs.createWriteStream(out, { flags: 'wx' }));
      const when = e.getLastModDate();
      if (when.getTime() > 0) await fsp.utimes(out, when, when).catch(() => {});
    }
  }

  // ---------- 7z, rar and tar ----------
  // Windows' own extractor, which refuses entries that point outside the target folder. It can't be given names
  // outside plain ASCII, so folders are passed as its working directory and the archive through a plain link if needed.
  function runTar(args, cwd, j, onOut, onErr) {
    return new Promise((resolve, reject) => {
      const child = j.child = spawn(tar, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      let errors = '';
      const lines = (fn) => { let rest = ''; return (d) => { const a = (rest + d).split(/\r?\n/); rest = a.pop(); a.forEach(fn); }; };
      child.stdout.setEncoding('utf8').on('data', lines(onOut));
      child.stderr.setEncoding('utf8').on('data', lines((l) => { if (/^tar(\.exe)?: /i.test(l)) errors += `${l}\n`; else onErr(l); }));
      child.on('error', reject);
      child.on('close', (code) => {
        j.child = null;
        if (j.cancelled) return reject(cancelled());
        if (code === 0) return resolve();
        if (/passphrase|password|encrypt/i.test(errors)) return reject(new Error(NEEDS_PASSWORD));
        if (/unreadable filename|can't be converted/i.test(errors)) return reject(new Error('Windows can\'t read some of the file names in it'));
        reject(new Error(errors ? `it may be damaged (${errors.split('\n')[0].replace(/^tar(\.exe)?: /i, '').slice(0, 120)})` : 'it may be damaged'));
      });
    });
  }
  async function untar(name, sizes, temp, j) {
    let n = 0, before = 0, now = '';
    const poll = setInterval(() => {
      const p = now;
      if (p) fsp.stat(path.join(temp, p)).then((s) => { if (p === now && s.isFile()) j.got = Math.min(j.total, before + Math.min(s.size, sizes[n - 1] || 0)); }, () => {});
    }, 200);
    try {
      await runTar(['-xvf', `..\\${name}`], temp, j, () => {}, (l) => {
        if (!l.startsWith('x ')) return;
        before += n ? sizes[n - 1] || 0 : 0;
        n++; now = l.slice(2); j.name = path.basename(now); j.got = Math.min(j.total, before);
      });
    } finally { clearInterval(poll); }
  }
  async function extractOne(file, j) {
    const dir = path.dirname(file), isZip = /\.zip$/i.test(file);
    const stem = path.basename(file).replace(/(\.tar)?\.[^.]+$/i, '') || 'Extracted';
    j.name = path.basename(file);
    let zip = null, link = null, temp = null;
    try {
      if (isZip) {
        zip = await openZip(file);
        if (zip.entries.some((e) => e.generalPurposeBitFlag & 1)) throw new Error(NEEDS_PASSWORD);
      }
      // Rare zip compression types go to the Windows tool instead.
      const plain = zip && zip.entries.every((e) => [0, 8].includes(e.compressionMethod));
      let sizes, name = path.basename(file);
      if (plain) sizes = zip.entries.map((e) => e.uncompressedSize);
      else {
        if (/[^\x20-\x7e]/.test(name)) {
          name = `surfstick-${process.pid}-${Date.now()}.tmp`;
          await fsp.link(file, path.join(dir, name)).catch(() => { throw new Error('rename it using plain letters first'); });
          link = path.join(dir, name);
        }
        sizes = [];
        await runTar(['-tvf', `.\\${name}`], dir, j, (l) => { const m = l.match(/^\S+\s+\S+\s+\S+\s+\S+\s+(\d+)\s/); if (m) sizes.push(+m[1]); }, () => {});
      }
      j.total = sizes.reduce((a, b) => a + b, 0);
      await checkSpace(dir, j.total);
      // Unpack into a clearly named folder first, so a half-finished one is never mistaken for the real thing.
      const spot = await freeName(dir, `${stem} (extracting)`);
      await fsp.mkdir(spot);
      temp = spot;
      if (plain) await unzip(zip, temp, j); else await untar(name, sizes, temp, j);
      j.got = j.total;
      if (await fsp.stat(`${file}:Zone.Identifier`).catch(() => null)) await copyMark(file, await listFiles(temp));
      check(j);
      // An archive that already holds a single folder doesn't need another one around it.
      const inside = await fsp.readdir(temp, { withFileTypes: true });
      if (inside.length === 1 && inside[0].isDirectory()) {
        const dest = await freeName(dir, inside[0].name);
        await fsp.rename(path.join(temp, inside[0].name), dest);
        await fsp.rmdir(temp);
        return dest;
      }
      const dest = await freeName(dir, stem);
      await fsp.rename(temp, dest);
      return dest;
    } catch (e) {
      if (temp) await fsp.rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
      throw e;
    } finally {
      zip?.zip.close();
      if (link) await fsp.unlink(link).catch(() => {});
    }
  }

  return {
    // Which items would meet something with the same name.
    async clashes(paths, dir) {
      const out = [];
      for (const p of paths) {
        const want = path.join(dir, path.basename(p));
        const [a, b] = samePath(p, want) ? [] : await Promise.all([p, want].map((x) => fsp.lstat(x).catch(() => null)));
        if (a && b) out.push({ name: path.basename(p), file: a.isFile() && b.isFile() });
      }
      return out;
    },

    copy: (paths, dir, how = 'both') => run('Copying', paths, async (j) => {
      for (const p of paths) j.total += await measure(p, j).catch((e) => { if (e.code === 'CANCELLED') throw e; return 0; });
      await checkSpace(dir, j.total);
    }, (p, j) => place(p, dir, how, j, () => copyInto(p, dir, j))),

    move: (paths, dir, how = 'both') => run('Moving', paths, async (j) => {
      const there = (await fsp.stat(dir)).dev;
      for (const p of paths) {
        const s = await fsp.lstat(p).catch(() => null);
        if (s && s.dev !== there) j.total += await measure(p, j).catch((e) => { if (e.code === 'CANCELLED') throw e; return 0; });
      }
      await checkSpace(dir, j.total);
    }, async (src, j) => {
      if (samePath(path.dirname(src), dir)) return;
      checkNotInside(src, dir);
      return place(src, dir, how, j, async () => {
        const dest = await freeName(dir, path.basename(src));
        try { await fsp.rename(src, dest); return dest; } catch (e) { if (e.code !== 'EXDEV') throw e; }
        // Different drive: the original is removed only after the whole copy succeeded.
        return moveAcross(src, dir, j);
      });
    }),

    // Undoing a move: each item goes back to the exact folder and name it had.
    putBack: (pairs) => {
      const from = new Map(pairs.map((p) => [p.to, p.from]));
      return run('Moving back', [...from.keys()], async (j) => {
        for (const [now, old] of from) {
          if (path.parse(now).root.toLowerCase() !== path.parse(old).root.toLowerCase()) j.total += await measure(now, j).catch((e) => { if (e.code === 'CANCELLED') throw e; return 0; });
        }
      }, async (now, j) => {
        const old = from.get(now), dir = path.dirname(old), dest = await freeName(dir, path.basename(old));
        try { await fsp.rename(now, dest); return dest; } catch (e) { if (e.code !== 'EXDEV') throw e; }
        return moveAcross(now, dir, j, path.basename(old));
      });
    },

    async extract(file) {
      let dest = null;
      const r = await run('Extracting', [file], async () => {}, async (f, j) => { dest = await extractOne(f, j); return dest; });
      return { ...r, dest };
    },

    async zip(paths, dir, name) {
      let dest = null, left = [];
      const r = await run('Zipping', [path.join(dir, name)], async () => {}, async (_z, j) => {
        const items = [], used = new Set();
        const add = async (file, as) => {
          check(j);
          const s = await fsp.lstat(file).catch((e) => { left.push({ file, error: e }); return null; });
          if (!s || s.isSymbolicLink()) return; // links point to things that live elsewhere
          items.push({ file, name: as, isDir: s.isDirectory(), size: s.isDirectory() ? 0 : s.size, mtime: s.mtimeMs });
          if (!s.isDirectory()) { j.total += s.size; return; }
          for (const n of await fsp.readdir(file).catch((e) => { left.push({ file, error: e }); return []; })) await add(path.join(file, n), `${as}/${n}`);
        };
        for (const p of paths) {
          const { name: stem, ext, base } = path.parse(p); let as = base;
          for (let i = 1; used.has(as.toLowerCase()); i++) as = `${stem} (${i})${ext}`; // search results can share a name
          used.add(as.toLowerCase()); await add(p, as);
        }
        // Another name until it's finished, so half a zip is never mistaken for a whole one.
        const part = await freeName(dir, `${name}.part`);
        try {
          const made = await makeZip(items, part, { check: () => check(j), moved: (n) => { j.got += n; }, naming: (n) => { j.name = n; } });
          left.push(...made.skipped);
          if (!made.count) throw new Error('none of it could be read');
          dest = await freeName(dir, name);
          await fsp.rename(part, dest);
        } catch (e) { await fsp.rm(part, { force: true }).catch(() => {}); throw e; }
        return dest;
      });
      return { ...r, dest, failed: [...r.failed, ...left.map((x) => `${path.basename(x.file)} was left out: ${friendly(x.error)}`)] };
    },

    cancelJob() { if (job) { job.cancelled = true; job.child?.kill(); } },

    // Results arrive as 'found' messages, so they show up while the search is still running.
    search(id, root, query, showHidden, hidden) {
      const me = search = { id }, skip = new RegExp(hidden, 'i');
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      (async () => {
        const queue = [root];
        let found = [], count = 0, last = Date.now();
        const flush = (done) => { send('found', { id, entries: found, done, capped: count >= 1000 }); found = []; last = Date.now(); };
        while (queue.length && count < 1000) {
          const dir = queue.shift();
          const list = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []); // folders we may not open are skipped
          if (search !== me) return;
          for (const e of list) {
            if (!showHidden && skip.test(e.name)) continue;
            const p = path.join(dir, e.name), isDir = e.isDirectory(), name = e.name.toLowerCase();
            if (isDir) queue.push(p); // links aren't followed, so loops can't happen
            if (count < 1000 && words.every((w) => name.includes(w))) {
              const s = await fsp.stat(p).catch(() => null);
              found.push({ name: e.name, path: p, isDir: s ? s.isDirectory() : isDir, size: s?.size || 0, mtime: s?.mtimeMs || 0 });
              count++;
            }
          }
          if (found.length && Date.now() - last > 250) flush(false);
        }
        if (search === me) flush(true);
      })();
    },
    stopSearch() { search = null; }
  };
};
