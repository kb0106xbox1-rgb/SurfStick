'use strict';
// "What's using space": the biggest folders and files on a drive, as a full-screen page.
const Space = (() => {
  let page = null, view = null, biggest = false, asks = 0, ticking = false, files = 0;
  const notes = {
    '$recycle.bin': 'Recycle Bin: empty it to get this back', 'pagefile.sys': 'Windows needs this', 'hiberfil.sys': 'Windows needs this for sleep',
    'swapfile.sys': 'Windows needs this', windows: 'Windows itself', 'system volume information': 'Restore points', 'program files': 'Installed apps',
    'program files (x86)': 'Installed apps', programdata: 'Shared app data', users: 'Your files and app data'
  };
  const isRoot = () => /^[A-Z]:\\$/i.test(view.path);
  function head() {
    const state = !view.done ? `Scanning… ${files.toLocaleString()} files so far`
      : `Scanned at ${new Date(view.when).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}${view.denied ? '. Some protected folders couldn\'t be read' : ''}`;
    $('#page h1').textContent = view.biggest ? `Biggest files on ${view.root}` : view.path;
    $('#page header p').textContent = `${view.biggest ? '' : `${bytes(view.size)} used. `}${state}`;
  }
  async function load(id, select) {
    const mine = ++asks;
    const v = await pc.call('space', 'view', id, biggest).catch((e) => { toast(e.message); return null; });
    if (!v || mine !== asks || !page) return;
    const top = page.at === 0;
    view = v;
    if (select !== undefined) page.to(select); else if (top) page.to(rows()[0]?.id);
    head(); page.draw(); App.refresh();
  }
  const rows = () => !view ? [] : [...view.items.map((x) => ({
    id: x.path, x,
    draw(b) {
      b.classList.add('download');
      const part = view.size ? x.size / view.size : 0, note = isRoot() && !view.biggest && notes[x.name.toLowerCase()];
      const name = el('span', x.id === undefined ? '' : 'folder', x.name);
      if (note) name.append(el('small', '', note));
      if (view.biggest) name.append(el('small', '', x.path.slice(0, -x.name.length)));
      const bar = el('div', 'bar'), fill = el('i');
      fill.style.width = `${clamp(part, 0, 1) * 100}%`;
      bar.append(fill);
      b.append(name, el('span', 'dim', `${bytes(x.size)}${view.biggest ? '' : `, ${part && part < 0.01 ? 'under 1' : Math.round(part * 100)}%`}`), bar);
    },
    press(a) {
      if (a === 'x') return menu(x);
      if (a === 'a') return x.id === undefined ? menu(x) : void load(x.id, null);
    }
  })), ...(view.more ? [{ id: 'more', draw: (b) => b.append(el('span', 'dim', `${view.more.toLocaleString()} smaller items`), el('span', 'dim', bytes(view.moreSize))), press() {} }] : []),
  ...(unseen() ? [{ id: 'unseen', draw: (b) => b.append(el('span', 'dim', 'Protected by Windows, so it can\'t be looked into'), el('span', 'dim', bytes(unseen()))), press() {} }] : [])];
  async function show(x, inside) {
    page.close();
    App.switchTo('files');
    await Files.go(inside ? x.path : x.path.slice(0, -x.name.length).replace(/(?<!:)\\$/, ''), x.path);
    if (!inside && !Files.state.entries.some((e) => e.path === x.path)) toast(`${x.name} is a hidden item. Press ${btn('X')} and choose "Show hidden items" to see it.`, 6000);
  }
  function menu(x) {
    openMenu(x.name, [
      ...(x.id === undefined ? [] : [{ label: 'Look inside', run: () => load(x.id, null) }, { label: 'Open in Files', run: () => show(x, true) }]),
      { label: 'Show in Files', run: () => show(x) }
    ], `${bytes(x.size)}${x.files ? ` in ${x.files.toLocaleString()} files` : ''}\nTo delete it, show it in Files first.`);
  }
  // What Windows says is used, less what the scan could see: page files, restore points and other accounts.
  function unseen() {
    const d = view.done && !view.biggest && isRoot() && Files.state.places.find((p) => p.path === view.path && p.state === 'ok');
    const gap = d ? d.total - d.free - view.size : 0;
    return gap > 1e9 ? gap : 0;
  }
  pc.on('space', async (news) => {
    files = news.files;
    if (!page || !view || (ticking && !news.done)) return;
    ticking = true;
    await load(view.id);
    ticking = false;
  });
  async function open(path, fresh) {
    biggest = false; files = 0;
    let id;
    try { id = await pc.call('space', 'open', path, !!fresh); } catch (e) { return toast(e.message); }
    view = null;
    page ||= openPage({
      title: path, note: 'Scanning…', empty: 'Nothing found here yet.', rows,
      closed: () => { page = null; view = null; pc.call('space', 'stop').catch(() => {}); },
      back() {
        if (!view) return false;
        if (view.biggest) { biggest = false; load(view.id, null); return true; }
        if (view.up === null) return false;
        load(view.up, view.path);
        return true;
      },
      press(a) {
        if (!view) return true;
        if (a === 'y') { biggest = !biggest; load(view.id, null); return true; }
        if (a === 'rs') { open(view.root, true); return true; }
        return false;
      },
      hints: (r) => [...(r?.x ? [['A', r.x.id === undefined ? 'Actions' : 'Look inside'], ['X', 'Actions']] : []),
        ['Y', biggest ? 'Folders' : 'Biggest files'], ['R3', 'Scan again'], ['B', view && (view.biggest || view.up !== null) ? 'Back' : 'Close']]
    });
    await load(id, null);
  }
  function pick() {
    const drives = Files.state.places.filter((p) => p.drive && p.state === 'ok');
    openMenu("What's using space?", drives.map((d) => ({ label: `${d.label} ${bytes(d.free)} free`, run: () => open(d.path) })), 'Choose a drive to scan. Nothing is changed or deleted.');
  }
  return { open, pick, get state() { return { view, open: !!page }; } };
})();
