// Checks the drive watcher with pretend drives: stuck, unreadable, recovering and unplugged.
const watcher = require('../drives.js');
let bad = 0; const check = (name, ok, more = '') => { console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : more); if (!ok) bad++; };
(async () => {
  const asked = {}; let letters = ['C', 'D', 'E', 'F', 'O'], free, changes = 0;
  const statfs = (p) => { const l = p[0]; asked[l] = (asked[l] || 0) + 1;
    if (l === 'E') return new Promise((r) => { free = () => r({ bavail: 1, blocks: 2, bsize: 10 }); });
    return l === 'F' ? Promise.reject(new Error('unreadable')) : Promise.resolve({ bavail: 5, blocks: 9, bsize: 10 }); };
  const look = watcher({ letters: async () => { if (!letters) throw new Error('no answer'); return letters; }, statfs, patience: 50, giveUp: 3000, changed: () => changes++ });
  const change = async () => { for (let i = 0; i < 1000 && !changes; i++) await new Promise((r) => setTimeout(r, 10)); }; // computers' timers differ, so wait for the news itself
  const states = async () => (await look()).map((d) => d.letter + ':' + d.state).join(' ');
  const want = 'C:ok D:ok E:starting F:bad O:ok';
  let s = await states(); check('one stuck and one unreadable drive leave the rest alone', s === want, s);
  for (let i = 0; i < 20; i++) s = await states();
  check('still true after 20 more looks', s === want, s); check('a stuck drive is only asked once', asked.E === 1, asked.E);
  const list = letters; letters = null; s = await states(); check('keeps the list if Windows gives no answer', s === want, s); letters = list;
  await change(); s = await states(); check('a drive that never answers is called stuck', s === want.replace('starting', 'stuck') && changes === 1, s + changes); changes = 0;
  free(); await change(); check('reports a drive that recovers', changes === 1, changes);
  letters = ['C', 'D', 'O']; s = await states(); check('unplugged drives go', s === 'C:ok D:ok O:ok', s);
  const real = (await watcher()()).map((d) => d.letter + ':' + d.state).join(' '); check('sees the real drives', /C:ok/.test(real), real); console.log('real drives:', real);
  process.exit(bad ? 1 : 0);
})();
