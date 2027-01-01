'use strict';
// Recycle Bin, duplicate finder and network folders, as full-screen pages.
const count = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const dayFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }); // making one per row is slow
const day = (ms) => dayFormat.format(ms);
const parentOf = (p) => p.slice(0, p.lastIndexOf('\\')).replace(/^(.:)$/, '$1\\');
async function showInFiles(path) {
  while (App.layers.length) App.layers.at(-1).close ? App.layers.at(-1).close() : App.pop(App.layers.at(-1));
  App.switchTo('files');
  await Files.go(parentOf(path), path);
}

const Bin = (() => {
  let page = null, list = null, filter = '', big = false, working = false;
  const MOST = 300;
  const shown = () => (list || []).filter((x) => filter.toLowerCase().split(/\s+/).every((w) => x.name.toLowerCase().includes(w))).sort((a, b) => big ? b.size - a.size : b.when - a.when);
  const total = () => list.reduce((n, x) => n + x.size, 0);
  function head() { $('#page header p').textContent = !list ? 'Looking…' : `${count(list.length, 'item')}, ${bytes(total())}${filter ? `. Showing "${filter}"` : ''}`; }
  async function load() {
    try { list = await pc.call('bin'); } catch (e) { list = []; toast(e.message); }
    if (page) { head(); page.draw(); App.refresh(); }
  }
  async function act(name, ids, say, wait) {
    if (working) return toast('Still working on the last one.');
    working = true; toast(wait, 60000);
    try {
      const r = await pc.call(name, ids);
      toast(r.failed.length ? `${say(r)}, ${r.failed.length} failed\n${r.failed.slice(0, 3).join('\n')}` : say(r), r.failed.length ? 8000 : 4000);
    } catch (e) { toast(e.message, 6000); }
    working = false;
    await load();
  }
  const restore = (x) => act('binRestore', [x.id], (r) => r.done ? `${x.name} is back in ${x.folder}` : 'Nothing restored', 'Restoring…');
  const forGood = (items, title) => openMenu(title, [{ label: 'Keep' }, { label: 'Delete for good', bad: true, run: () => act('binDelete', items.map((x) => x.id), (r) => `${count(r.done, 'item')} deleted for good`, 'Deleting…') }],
    `This frees ${bytes(items.reduce((n, x) => n + x.size, 0))}. It can't be undone.`);
  const driveOf = (x) => x.folder.slice(0, 2).toUpperCase();
  function menu(x) {
    const drives = [...new Set((list || []).map(driveOf))].sort();
    openMenu(x?.name || 'Recycle Bin', [
      ...(x ? [{ label: 'Restore', run: () => restore(x) }, { label: 'Delete for good', bad: true, run: () => forGood([x], `Delete "${x.name}" for good?`) }] : []),
      ...(drives.length > 1 ? drives.map((d) => { const some = list.filter((y) => driveOf(y) === d); return { label: `Empty only drive ${d} (${bytes(some.reduce((n, y) => n + y.size, 0))})`, bad: true, run: () => forGood(some, `Empty the Recycle Bin on drive ${d}?`) }; }) : []),
      ...(list?.length ? [{ label: `Empty Recycle Bin (${count(list.length, 'item')})`, bad: true, run: () => forGood(list, 'Empty the Recycle Bin?') }] : [])
    , { label: 'Close this menu' }], x ? `From ${x.folder}\nDeleted ${new Date(x.when).toLocaleString()}\n${bytes(x.size)}` : '');
  }
  function open() {
    list = null; filter = '';
    page = openPage({
      title: 'Recycle Bin', note: 'Looking…', empty: 'Nothing here.',
      rows: () => {
        const all = shown();
        return [...all.slice(0, MOST).map((x) => ({
          id: x.id, x,
          draw(b) {
            b.classList.add('download');
            const name = el('span', x.isDir ? 'folder' : '', x.name);
            name.append(el('small', '', x.folder));
            b.append(name, el('span', 'dim', `${bytes(x.size)}, ${day(x.when)}`));
          },
          press(a) { if (a === 'a') restore(x); if (a === 'x') menu(x); }
        })), ...(all.length > MOST ? [{ id: 'more', draw: (b) => b.append(el('span', 'dim', `${count(all.length - MOST, 'more item')}. Press R3 to find one by name.`)), press() {} }] : [])];
      },
      back() { if (!filter) return false; filter = ''; head(); page.draw(); return true; },
      closed: () => { page = null; },
      press(a) {
        if (a === 'y') { big = !big; page.to(shown()[0]?.id); return true; }
        if (a === 'rs') { Keyboard.open({ label: 'Find in Recycle Bin', value: filter, selectAll: true, enter: 'Find', done: (v) => { filter = v.trim(); if (page) { page.to(shown()[0]?.id); head(); page.draw(); } } }); return true; }
        return false;
      },
      hints: (r) => [...(r?.x ? [['A', 'Restore'], ['X', 'Actions']] : []), ['Y', big ? 'Newest first' : 'Largest first'], ['R3', 'Find'], ['B', filter ? 'Show all' : 'Close']]
    });
    return load();
  }
  return { open, get state() { return { list, shown: shown(), working, open: !!page }; } };
})();

// ---------- duplicates ----------
const Dupes = (() => {
  let page = null, view = null, inside = null, asking = false;
  const ask = (...a) => pc.call('dupes', ...a);
  const name = (g) => g.files[0].path.split('\\').pop();
  const sameFiles = (g) => g && view.groups.find((x) => x.files.some((f) => g.files.some((y) => y.path === f.path)));
  function head() {
    const at = !view ? 'Starting…' : view.done ? '' : view.phase === 'looking' ? `Looking… ${view.files.toLocaleString()} files so far. ` : `Comparing… ${view.total ? Math.floor(view.got / view.total * 100) : 0}%. `;
    $('#page h1').textContent = inside ? name(inside) : 'Duplicate files';
    $('#page header p').textContent = inside ? `${count(inside.files.length, 'identical copy', 'identical copies')}, ${bytes(inside.size)} each. Choose the one to keep.`
      : `${at}${view?.count ? `${bytes(view.spare)} could be freed from ${count(view.count, 'file')}` : view?.done ? `Searched ${view.files.toLocaleString()} files in ${view.root}` : ''}`;
  }
  async function load() {
    if (asking) return; asking = true;
    const v = await ask('view').catch((e) => { toast(e.message); return null; });
    asking = false;
    if (!page || !v) return;
    view = v;
    if (inside) { const now = sameFiles(inside); if (!now) { page.to(inside.files[0].path); inside = null; } else inside = now; }
    head(); page.draw(); App.refresh();
  }
  pc.on('dupes', load);
  async function remove(files) {
    const keep = inside.files.find((f) => !files.includes(f));
    // Something may have changed since the search, so look again before anything goes.
    if (!await pc.call('unchanged', [keep, ...files].map((f) => ({ ...f, size: inside.size }))).catch(() => false)) return toast('One of these has changed since the search. Search again first.', 7000);
    const r = await Files.work('Deleting…', 'moved to the Recycle Bin', 'trash', files.map((f) => f.path));
    if (r?.out?.length) { await ask('forget', r.out.map((o) => o.from)); await load(); }
  }
  function actions(f) {
    const others = inside.files.filter((x) => x !== f), sure = (title, list) => openMenu(title, [{ label: 'Cancel' }, { label: 'Move to Recycle Bin', bad: true, run: () => remove(list) }], `${list.map((x) => x.path).slice(0, 6).join('\n')}${list.length > 6 ? `\nand ${list.length - 6} more` : ''}\n\nThe space is freed once you empty the Recycle Bin.`);
    openMenu(f.path.split('\\').pop(), [
      { label: `Keep only this one (delete ${others.length})`, run: () => sure(`Delete ${count(others.length, 'other copy', 'other copies')}?`, others) },
      { label: 'Delete this copy', bad: true, run: () => sure('Delete this copy?', [f]) },
      { label: 'Open', run: () => Files.external(f.path) }, { label: 'Show in Files', run: () => showInFiles(f.path) }
    ], `${parentOf(f.path)}\nChanged ${new Date(f.mtime).toLocaleString()}`);
  }
  const rows = () => inside ? inside.files.map((f, i) => ({
    id: f.path, f, draw(b) { const s = el('span', '', parentOf(f.path)); s.append(el('small', '', f.path.split('\\').pop())); b.append(s, el('span', 'dim', `${i ? '' : 'Oldest, '}${day(f.mtime)}`)); }, press(a) { if (a === 'a' || a === 'x') actions(f); }
  })) : (view?.groups || []).map((g) => ({
    id: g.files[0].path, g,
    draw(b) { const s = el('span', '', name(g)); s.append(el('small', '', parentOf(g.files[0].path))); b.append(s, el('span', 'dim', `${g.files.length} copies, ${bytes(g.size)} each`)); },
    press(a) { if (a === 'a' || a === 'x') { inside = g; page.to(g.files[0].path); head(); } }
  }));
  async function open(path) {
    view = null; inside = null;
    page?.close();
    page = openPage({
      title: 'Duplicate files', note: 'Starting…', empty: 'No duplicates found yet.', rows,
      back() { if (!inside) return false; const id = inside.files[0].path; inside = null; page.to(id); head(); page.draw(); return true; },
      closed: () => { page = null; ask('stop').catch(() => {}); },
      press(a) { if (a === 'y') { Bin.open(); return true; } return false; },
      hints: () => [['A', inside ? 'Actions' : 'See copies'], ...(inside ? [] : [['Y', 'Recycle Bin']]), ['B', inside ? 'Back' : 'Close']]
    });
    try { await ask('open', path); await load(); } catch (e) { toast(e.message); }
  }
  function pick() {
    const home = Files.state.places.filter((p) => ['Home', 'Downloads', 'Pictures', 'Videos'].includes(p.label)), drives = Files.state.places.filter((p) => p.drive && p.state === 'ok');
    openMenu('Find duplicates', [...home.map((p) => ({ label: p.label === 'Home' ? 'All my folders' : p.label, run: () => open(p.path) })), ...drives.map((d) => ({ label: `All of ${d.label.replace(':', '').replace('Drive', 'drive')}`, run: () => open(d.path) }))],
      'Finds identical files over 100 KB. Windows, apps and games are left out. Nothing is deleted unless you choose it.');
  }
  return { open, pick, get state() { return { view, inside, open: !!page }; } };
})();

// ---------- network folders ----------
const Network = (() => {
  let page = null, found = null, looking = false, shares = null; // shares: {host, name, names, signIn}
  const saved = () => App.settings.network || [];
  const same = (a, b) => a.toLowerCase().replace(/\\$/, '') === b.toLowerCase().replace(/\\$/, '');
  const root = (p) => `\\\\${p.split('\\').slice(2, 4).join('\\')}\\`;
  const label = (p) => { const [host, share] = p.split('\\').slice(2); return `${share} on ${host}`; };
  const store = (list) => { App.settings.network = list; App.save(); Files.rebuild(); };
  const places = () => [...saved().map((path) => ({ label: label(path), path, net: true })), { label: 'Network folders', path: 'network:', run: open }];
  // Accepts \\nas\media, nas/media and smb://nas/media.
  function parse(text) {
    const parts = text.trim().replace(/^(smb|file):/i, '').split(/[\\/]+/).filter(Boolean);
    return parts.length > 1 ? `\\\\${parts.join('\\')}${parts.length === 2 ? '\\' : ''}` : parts[0] ? { host: parts[0] } : null;
  }
  async function visit(path) {
    toast('Connecting…', 30000);
    try { await pc.call('list', path); } catch (e) { return problem(path, e.message); }
    toast('Connected', 1500);
    const top = root(path);
    if (!saved().some((p) => same(p, top))) store([...saved(), top]);
    page?.close();
    App.switchTo('files');
    await Files.go(path);
  }
  function problem(path, why) {
    toast('', 1);
    const off = /isn't answering/.test(why);
    openMenu(off ? 'Can\'t connect' : `Can't open ${label(path)}`, [...(off ? [] : [{ label: 'Sign in', run: () => signIn(path) }]), { label: 'Try again', run: () => visit(path) }, { label: 'Cancel' }], off ? why : `${why}. It may need a name and password.`);
  }
  function signIn(path, then = () => visit(path)) {
    const host = path.split('\\')[2];
    const go = async (user, password, keep) => {
      toast('Signing in…', 60000);
      try { await pc.call('signIn', { path, user, password, keep }); toast('Signed in', 1500); then(); } catch (e) { toast(e.message, 7000); }
    };
    const remember = (user, password) => openMenu('Remember this sign-in?', [{ label: 'Just for now', run: () => go(user, password, false) }, { label: 'Remember it', run: () => go(user, password, true) }],
      'If you remember it, Windows keeps it in its own password store on this PC. SurfStick doesn\'t save it.');
    const askPassword = (user) => Keyboard.open({ label: `Password for ${user}`, secret: true, enter: 'Next', done: (password) => remember(user, password) });
    Keyboard.open({ label: `User name for ${host}`, enter: 'Next', done: (v) => { if (v.trim()) askPassword(v.trim()); } });
  }
  async function look() {
    if (looking) return;
    looking = true; draw();
    try { found = await pc.call('computers'); } catch (e) { found = []; toast(e.message); }
    looking = false; draw();
  }
  async function into(host, name = host) {
    toast(`Connecting to ${name}…`, 45000);
    try { const r = await pc.call('shares', host); toast('', 1); if (r.signIn) return needs(host, name); shares = { host, name, names: r.names }; page?.to(r.names[0]); draw(); } catch (e) { toast(e.message, 7000); }
  }
  const needs = (host, name) => openMenu(`${name} needs a sign-in`, [{ label: 'Sign in', run: () => signIn(`\\\\${host}\\IPC$`, () => into(host, name)) }, { label: 'Cancel' }], 'Use the name and password of an account on that computer.');
  const draw = () => { if (!page) return; $('#page h1').textContent = shares ? shares.name : 'Network folders'; $('#page header p').textContent = shares ? 'Shared folders on this computer' : 'Shared folders on other computers in your home'; page.draw(); App.refresh(); };
  const row = (id, group, text, dim, run, more) => ({ id, group, more, draw(b) { b.append(el('span', '', text), el('span', 'dim', dim)); }, press(a) { if (a === 'a') run(); if (a === 'x') more?.(); } });
  const rows = () => shares ? (shares.names.length ? shares.names.map((n) => row(n, '', n, '', () => visit(`\\\\${shares.host}\\${n}\\`))) : [row('none', '', 'No shared folders here', '', () => {})]) : [
    ...saved().map((p) => row(p, 'My network folders', label(p), p, () => visit(p), () => openMenu(label(p), [{ label: 'Open', run: () => visit(p) }, { label: 'Remove from SurfStick', run: () => { store(saved().filter((x) => x !== p)); draw(); } }], 'Removing it here doesn\'t delete any files.'))),
    ...(found || []).map((c) => row(`pc:${c.host}`, 'Found on your network', c.name, c.name === c.ip ? '' : c.ip, () => into(c.host, c.name))),
    row('look', 'Add one', looking ? 'Looking…' : found ? found.length ? 'Look again' : 'Nothing found. Look again' : 'Look for computers', 'Checks which devices on your network share files', look),
    row('type', 'Add one', 'Type an address', 'Like nas/movies', () => Keyboard.open({ label: 'Address, like nas/movies', enter: 'Connect', done: (v) => { const p = parse(v); if (p) return p.host ? into(p.host) : visit(p); } }))
  ];
  function open() {
    shares = null;
    page = openPage({
      title: 'Network folders', note: 'Shared folders on other computers in your home', rows,
      back() { if (!shares) return false; const id = `pc:${shares.host}`; shares = null; page.to(id); draw(); return true; },
      closed: () => { page = null; },
      hints: (r) => [['A', 'Choose'], ...(r?.more ? [['X', 'Actions']] : []), ['B', shares ? 'Back' : 'Close']]
    });
  }
  return { open, places, problem, visit, parse, is: (p) => p.startsWith('\\\\'), get state() { return { found, looking, shares, saved: saved() }; } };
})();
