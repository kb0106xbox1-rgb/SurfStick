// Checks the space scan against a small folder with known contents.
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const scanner = require('../space.js');
let bad = 0; const check = (name, ok, more = '') => { console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : more); if (!ok) bad++; };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-space-'));
const put = (n, kb) => { const p = path.join(root, n); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, Buffer.alloc(kb * 1024, 1)); return p; };
(async () => {
  try {
    put('games/one/big.bin', 4096); put('games/two/mid.bin', 2048); put('games/Ünïcode 日本/x.bin', 64); put('docs/a.txt', 128); put('top.bin', 1024); put('pack.asar', 256);
    fs.linkSync(path.join(root, 'docs', 'a.txt'), path.join(root, 'docs', 'same file.txt')); // one file, two names
    fs.symlinkSync(root, path.join(root, 'docs', 'loop'), 'junction'); // would never end if followed
    fs.writeFileSync(path.join(root, 'sparse.bin'), 'x'); execFileSync('fsutil', ['sparse', 'setflag', path.join(root, 'sparse.bin')]); fs.truncateSync(path.join(root, 'sparse.bin'), 5e8);
    let end, news = []; const wait = () => new Promise((r) => { end = r; });
    const s = scanner((n) => { news.push(n); if (n.done) end(); });
    let fin = wait(); check('starts at the top', s.open(root) === 0); await fin;
    const KB = 1024, v = await s.view(0), at = (n) => v.items.find((x) => x.name === n);
    const expected = (4096 + 2048 + 64 + 128 + 1024 + 256) * KB;
    check('total is right', Math.abs(v.size - expected) < 200 * KB, `${v.size} vs ${expected}`);
    check('biggest first', v.items[0].name === 'games' && v.items[1].name === 'top.bin', v.items.map((x) => x.name).join());
    check('folder sizes add up', at('games').size === (4096 + 2048 + 64) * KB && at('games').files === 3, JSON.stringify(at('games')));
    check('file with two names counted once', at('docs').size === 128 * KB, at('docs').size);
    check('mostly empty file counts what it uses', !at('sparse.bin') || at('sparse.bin').size < 200 * KB, at('sparse.bin')?.size);
    check('.asar is a file', at('pack.asar')?.id === undefined && at('pack.asar')?.size === 256 * KB);
    const inside = await s.view(at('games').id); check('looks inside a folder', inside.up === 0 && inside.items[0].name === 'one' && inside.items.length === 3);
    const big = await s.view(0, true); check('biggest files', big.items.map((x) => x.name).join() === 'big.bin,mid.bin,top.bin', big.items.map((x) => x.name).join());
    const n = news.length; check('reuses a finished scan', s.open(path.join(root, 'games')) === at('games').id && news.length === n);
    fin = wait(); check('scans again when asked', s.open(root, true) === 0); await fin; check('same answer again', (await s.view(0)).size === v.size);
    s.open(root, true); s.stop(); check('can be stopped', (await s.view(0)) === null);
    fin = wait(); s.open(path.join(root, 'gone')); await fin; check('missing folder is harmless', (await s.view(0)).items.length === 0);
  } finally { fs.rmSync(path.join(root, 'docs', 'loop'), { force: true, recursive: false }); fs.rmSync(root, { recursive: true, force: true }); }
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
