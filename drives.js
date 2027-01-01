// Looks at drives in a helper process of its own. A faulty USB stick can leave a request stuck inside Windows for
// minutes, and enough of those would stop the app from reading any other drive.
const { execFile } = require('child_process');
const fs = require('fs');

// Which drive letters exist. Windows answers this from memory, without touching the drives themselves.
const windowsLetters = () => new Promise((done, fail) => execFile('fsutil.exe', ['fsinfo', 'drives'], { windowsHide: true, timeout: 3000 },
  (e, out) => { const found = String(out).match(/[A-Z](?=:\\)/g); found ? done(found) : fail(e || new Error('No drives listed')); }));

function watcher({ letters = windowsLetters, statfs = fs.promises.statfs, patience = 1000, giveUp = 40000, changed = () => {} } = {}) {
  const drives = new Map(); // letter -> { state: 'ok' | 'bad' | 'starting' | 'stuck', free, total, asking }
  let last = ['C'];
  function ask(letter) {
    const d = drives.get(letter);
    if (d.asking) return d.asking; // never pile up requests on a drive that isn't answering
    d.late = false;
    // A big USB stick can need 10 seconds or more after it's plugged in, so only call it stuck after much longer.
    d.stuck = false;
    const tooLong = setTimeout(() => { d.stuck = true; if (drives.get(letter) === d) changed(); }, giveUp);
    return d.asking = statfs(`${letter}:\\`).then(
      (s) => { Object.assign(d, { state: 'ok', free: s.bavail * s.bsize, total: s.blocks * s.bsize }); },
      () => { d.state = 'bad'; }
    ).then(() => { clearTimeout(tooLong); d.asking = null; if (d.late && drives.get(letter) === d) changed(); });
  }
  return async () => {
    last = await letters().catch(() => last);
    for (const l of drives.keys()) if (!last.includes(l)) drives.delete(l);
    for (const l of last) if (!drives.has(l)) drives.set(l, { state: 'starting' });
    const mine = last.map((l) => [l, drives.get(l)]);
    let timer;
    await Promise.race([Promise.all(last.map(ask)), new Promise((r) => { timer = setTimeout(r, patience); })]);
    clearTimeout(timer);
    return mine.map(([letter, d]) => {
      if (d.asking) { d.late = true; d.state = d.stuck ? 'stuck' : 'starting'; }
      return { letter, state: d.state, free: d.free, total: d.total };
    });
  };
}
module.exports = watcher;

if (process.parentPort) {
  const look = watcher({ changed: () => process.parentPort.postMessage({ changed: true }) });
  process.parentPort.on('message', async ({ data: id }) => process.parentPort.postMessage({ id, drives: await look() }));
}
