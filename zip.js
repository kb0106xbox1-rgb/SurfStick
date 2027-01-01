// Makes zip files. Each file is packed straight from disk to disk, so size doesn't matter.
const path = require('path'), zlib = require('zlib');
const fsp = require('original-fs').promises;
const BIG = 0xffffffff, PART = 1024 * 1024;
// These are compressed already; packing them again only takes time.
const packed = /\.(zip|7z|rar|gz|xz|zst|jpe?g|png|gif|webp|avif|heic|mp4|mkv|mov|webm|m4v|mp3|m4a|aac|ogg|opus|flac|docx|xlsx|pptx|apk|jar)$/i;

function dosTime(ms) {
  const d = new Date(Math.max(ms, new Date(1980, 0, 1).getTime()));
  return ((d.getFullYear() - 1980) << 25 | (d.getMonth() + 1) << 21 | d.getDate() << 16 | d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1) >>> 0;
}
const wide = (...n) => { const b = Buffer.alloc(4 + n.length * 8); b.writeUInt16LE(1, 0); b.writeUInt16LE(n.length * 8, 2); n.forEach((v, i) => b.writeBigUInt64LE(BigInt(v), 4 + i * 8)); return b; };

// items: [{ file, name, isDir, size, mtime }]. Returns the files that couldn't be read.
module.exports = async function makeZip(items, dest, { check, moved, naming }) {
  const out = await fsp.open(dest, 'wx'), index = [], skipped = [];
  let at = 0;
  const put = async (buf, pos) => { for (let o = 0; o < buf.length;) o += (await out.write(buf, o, buf.length - o, pos + o)).bytesWritten; };
  const local = (e) => {
    const name = Buffer.from(e.name), extra = e.zip64 ? wide(e.size, e.small) : Buffer.alloc(0), h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50); h.writeUInt16LE(e.zip64 ? 45 : 20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(e.method, 8); h.writeUInt32LE(e.time, 10); h.writeUInt32LE(e.crc, 14);
    h.writeUInt32LE(e.zip64 ? BIG : e.small, 18); h.writeUInt32LE(e.zip64 ? BIG : e.size, 22); h.writeUInt16LE(name.length, 26); h.writeUInt16LE(extra.length, 28);
    return Buffer.concat([h, name, extra]);
  };
  async function add(item) {
    const e = { name: item.name + (item.isDir ? '/' : ''), isDir: item.isDir, time: dosTime(item.mtime), method: item.isDir || !item.size || packed.test(item.name) ? 0 : 8, crc: 0, size: 0, small: 0, at, zip64: item.size > 0xf0000000 };
    const from = item.isDir ? null : await fsp.open(item.file, 'r'), head = local(e).length;
    let pos = at + head;
    try {
      async function* read() {
        for (;;) {
          check();
          const { bytesRead, buffer } = await from.read(Buffer.allocUnsafe(PART), 0, PART, null);
          if (!bytesRead) return;
          const b = buffer.subarray(0, bytesRead);
          e.crc = zlib.crc32(b, e.crc); e.size += bytesRead; moved(bytesRead);
          yield b;
        }
      }
      if (from) {
        const write = async (b) => { await put(b, pos); pos += b.length; };
        if (e.method) {
          const z = zlib.createDeflateRaw({ level: 6, chunkSize: 256 * 1024 }), feed = (async () => {
            for await (const b of read()) if (!z.write(b)) await new Promise((r) => { const go = () => { z.off('drain', go); z.off('close', go); r(); }; z.on('drain', go); z.on('close', go); });
            z.end();
          })();
          feed.catch((err) => z.destroy(err));
          try { for await (const b of z) await write(b); await feed; } catch (err) { z.destroy(); await feed.catch(() => {}); throw err; }
        } else for await (const b of read()) await write(b);
      }
    } finally { await from?.close(); }
    e.small = pos - at - head;
    if (!e.zip64 && (e.size > BIG || e.small > BIG)) throw new Error('it kept growing while it was being read');
    await put(local(e), at);
    at = pos; index.push(e);
  }
  try {
    for (const item of items) {
      check(); naming(path.basename(item.name));
      try { await add(item); } catch (e) {
        // A file another app has locked is left out and reported. Trouble with the zip itself stops everything.
        if (!item.file || !['EBUSY', 'EPERM', 'EACCES', 'ENOENT', 'UNKNOWN', 'EIO'].includes(e.code) || e.syscall === 'write') throw e;
        skipped.push({ file: item.file, error: e });
      }
    }
    const start = at;
    for (const e of index) {
      const name = Buffer.from(e.name), far = e.at >= BIG, big = [...(e.zip64 ? [e.size, e.small] : []), ...(far ? [e.at] : [])], extra = big.length ? wide(...big) : Buffer.alloc(0), h = Buffer.alloc(46);
      h.writeUInt32LE(0x02014b50); h.writeUInt16LE(45, 4); h.writeUInt16LE(big.length ? 45 : 20, 6); h.writeUInt16LE(0x800, 8); h.writeUInt16LE(e.method, 10); h.writeUInt32LE(e.time, 12); h.writeUInt32LE(e.crc, 16);
      h.writeUInt32LE(e.zip64 ? BIG : e.small, 20); h.writeUInt32LE(e.zip64 ? BIG : e.size, 24); h.writeUInt16LE(name.length, 28); h.writeUInt16LE(extra.length, 30); h.writeUInt32LE(e.isDir ? 0x10 : 0x20, 38); h.writeUInt32LE(far ? BIG : e.at, 42);
      const b = Buffer.concat([h, name, extra]);
      await put(b, at); at += b.length;
    }
    const size = at - start, n = index.length, many = n >= 0xffff || start >= BIG || size >= BIG;
    if (many) {
      const r = Buffer.alloc(76);
      r.writeUInt32LE(0x06064b50); r.writeBigUInt64LE(44n, 4); r.writeUInt16LE(45, 12); r.writeUInt16LE(45, 14); r.writeBigUInt64LE(BigInt(n), 24); r.writeBigUInt64LE(BigInt(n), 32); r.writeBigUInt64LE(BigInt(size), 40); r.writeBigUInt64LE(BigInt(start), 48);
      r.writeUInt32LE(0x07064b50, 56); r.writeBigUInt64LE(BigInt(at), 64); r.writeUInt32LE(1, 72);
      await put(r, at); at += 76;
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50); end.writeUInt16LE(Math.min(n, 0xffff), 8); end.writeUInt16LE(Math.min(n, 0xffff), 10); end.writeUInt32LE(Math.min(size, BIG), 12); end.writeUInt32LE(Math.min(start, BIG), 16);
    await put(end, at);
    await out.truncate(at + 22); // a skipped file may have left something behind
  } finally { await out.close(); }
  return { skipped, count: index.length };
};
