'use strict';
// The home screen: shelves of things to carry on with.
const Home = (() => {
  const host = $('#shelves'), thumbs = new Map();
  let shelves = [], line = 0, ids = {}, resume = [], recent = [], asks = 0;
  const hue = (s) => [...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7);
  const go = (fn) => () => { App.switchTo('files'); fn(); };
  const tools = [
    ['Search the web', 'M10 2a8 8 0 1 0 4.900 14.300L20.500 22 22 20.500l-5.700-5.600A8 8 0 0 0 10 2zm0 2.500a5.500 5.500 0 1 1 0 11 5.500 5.500 0 0 1 0-11z', () => Keyboard.open({ label: 'Search or web address', enter: 'Go', done: (v) => { if (v.trim()) Web.visit(Web.toUrl(v.trim())); } })],
    ['Downloads', 'M10 3h4v8h4l-6 6-6-6h4zM4 19h16v2H4z', go(() => Files.go(Files.state.places.find((p) => p.label === 'Downloads')?.path))],
    ['Recycle Bin', 'M9 2h6v2h5v2H4V4h5zM5 8h14l-1.200 14H6.200zm4 3v8h1.500v-8zm4.500 0v8H15v-8z', () => Bin.open()],
    ['Free up space', 'M3 4h18v4H3zm0 6h12v4H3zm0 6h7v4H3z', () => Space.pick()],
    ['Find duplicates', 'M3 2h12v4h-2V4H5v11h2v2H3zm6 6h12v14H9z', () => Dupes.pick()],
    ['Network folders', 'M9 2h6v6h-2v3h7v5h2v6h-6v-6h2v-3H6v3h2v6H2v-6h2v-5h7V8H9z', () => Network.open()],
    ['Settings', 'M10 2h4l.600 3 2.100 1.200 2.900-1 2 3.500L19.300 11v2l2.300 2.300-2 3.500-2.900-1L14.600 19l-.600 3h-4l-.600-3-2.100-1.200-2.900 1-2-3.500L4.700 13v-2L2.400 8.700l2-3.500 2.900 1L9.400 5zM12 8.500a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7z', () => openSettings()]
  ];
  const clock = (s) => s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round(s % 3600 / 60)} min` : `${Math.max(1, Math.round(s / 60))} min`;
  function build() {
    const list = [
      ['Continue', resume.map((r) => ({ id: `r:${r.path}`, kind: 'file', name: r.name.replace(/\.[^.]+$/, ''), note: r.d ? `${clock(r.d - r.t)} left` : `At ${clock(r.t)}`, part: r.d && r.t / r.d, file: r, forget: () => { App.settings.resume = App.settings.resume.filter((x) => x.path !== r.path); } }))],
      ['Recent games', Apps.recent(12).map((a) => ({ id: `g:${a.id}`, kind: 'game', name: a.name, note: a.from || 'App', art: a.art, icon: a.icon, run: () => Apps.open(a) }))],
      ['Recent files', recent.map((f) => ({ id: `f:${f.path}`, kind: 'file', name: f.name, note: parentOf(f.path).split('\\').filter(Boolean).pop(), file: f, forget: () => { App.settings.recentFiles = App.settings.recentFiles.filter((p) => p !== f.path); } }))],
      ['Websites', Web.marks().slice(0, 16).map((m) => { const [title, url] = Array.isArray(m) ? m : [m.title, m.url]; return { id: `w:${url}`, kind: 'site', name: title, note: url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0], url, run: () => Web.visit(url) }; })],
      ['Folders', (App.settings.favorites || []).map((p) => ({ id: `d:${p}`, kind: 'tool', svg: Files.icons.dir, name: p.split('\\').filter(Boolean).pop(), note: p, run: go(() => Files.go(p)) }))],
      ['Tools', tools.map(([name, svg, run]) => ({ id: `t:${name}`, kind: 'tool', svg, name, note: '', run }))]
    ];
    return list.filter(([, items]) => items.length).map(([title, items]) => ({ title, items }));
  }
  function tile(x) {
    const b = el('button', x.kind), art = el('div', 'art');
    art.style.setProperty('--hue', hue(x.name)); art.dataset.mark = x.name[0]?.toUpperCase() || '?';
    if (x.svg || x.file) art.innerHTML = `<svg viewBox="0 0 24 24"><path fill-rule="evenodd" d="${x.svg || Files.icons[Files.kindOf(x.file)]}"/></svg>`;
    const picture = (src) => { const i = el('img', x.icon ? 'icon' : ''); i.alt = ''; i.src = src; i.onerror = () => i.remove(); art.prepend(i); };
    if (x.art) picture(x.art);
    if (x.file && ['image', 'video', 'audio'].includes(Files.kindOf(x.file))) {
      const key = `${x.file.path}|${x.file.mtime}`;
      if (!thumbs.has(key)) thumbs.set(key, pc.call('thumb', x.file.path).catch(() => null));
      thumbs.get(key).then((src) => { if (src) picture(src); });
    }
    if (x.part) { const bar = el('div', 'bar'), i = el('i'); i.style.width = `${clamp(x.part, 0, 1) * 100}%`; bar.append(i); art.append(bar); }
    b.append(art, el('span', '', x.name), el('small', '', x.note || ' '));
    return b;
  }
  const spot = (s) => Math.max(0, s.items.findIndex((x) => x.id === ids[s.title]));
  const current = () => shelves[line]?.items[spot(shelves[line])];
  function draw() {
    const was = shelves[line]?.title, top = host.scrollTop, sides = new Map(shelves.map((s) => [s.title, s.row?.scrollLeft]));
    shelves = build();
    const i = shelves.findIndex((s) => s.title === was);
    line = clamp(i >= 0 && line ? i : line, 0, shelves.length - 1);
    host.replaceChildren(...shelves.flatMap((s, y) => {
      s.row = el('div', 'shelf');
      s.tiles = s.items.map((x) => { const b = tile(x); b.onclick = () => { line = y; ids[s.title] = x.id; focus(); run(x); }; b.oncontextmenu = () => { line = y; ids[s.title] = x.id; focus(); menu(); }; return b; });
      s.row.append(...s.tiles);
      return [el('h2', '', s.title), s.row];
    }));
    host.scrollTop = top;
    for (const s of shelves) s.row.scrollLeft = sides.get(s.title) || 0;
    focus();
  }
  function focus() {
    host.querySelector('.focus')?.classList.remove('focus');
    const s = shelves[line], b = s.tiles[spot(s)];
    b.classList.add('focus');
    b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    // Whole shelves stay in view, with their titles.
    const head = s.row.previousElementSibling, h = host.getBoundingClientRect(), t = head.getBoundingClientRect(), e = s.row.getBoundingClientRect(), z = uiScale();
    if (!line) host.scrollTop = 0; else if (t.top < h.top) host.scrollTop -= (h.top - t.top) / z; else if (e.bottom > h.bottom) host.scrollTop += (e.bottom - h.bottom) / z;
  }
  function run(x) { return x.run ? x.run() : Files.openPath(x.file); }
  function menu() {
    const x = current();
    const forget = x.forget && { label: 'Remove from Home', run: () => { x.forget(); App.save(); load(); } };
    openMenu(x.name, [
      { label: x.kind === 'game' ? 'Start' : 'Open', run: () => run(x) },
      ...(x.file ? [{ label: 'Show in Files', run: () => showInFiles(x.file.path) }] : []),
      ...(x.url ? [{ label: 'Open in a private tab', run: () => Web.visit(x.url, true) }] : []),
      ...(x.kind === 'game' ? [{ label: 'See all games', run: () => App.switchTo('apps') }] : []),
      ...(forget ? [forget] : []),
      ...(x.id.startsWith('f:') ? [{ label: 'Clear all recent files', bad: true, run: () => { App.settings.recentFiles = []; App.save(); load(); } }] : [])
    ], x.file ? x.file.path : x.note);
  }
  // Files that have gone, or sit on a drive that isn't plugged in, are left out.
  async function load() {
    const mine = ++asks, r = (App.settings.resume || []).slice(0, 12), seen = new Set(r.map((x) => x.path.toLowerCase())), f = (App.settings.recentFiles || []).filter((p) => !seen.has(p.toLowerCase())).slice(0, 16);
    const all = [...r.map((x) => x.path), ...f], have = new Map();
    // Network folders come second: a computer that's off takes a few seconds to give up on.
    for (const some of [all.filter((p) => !Network.is(p)), all.filter((p) => Network.is(p))]) {
      if (!some.length && have.size) continue;
      const found = await pc.call('there', some).catch(() => []);
      if (mine !== asks) return;
      some.forEach((p, i) => have.set(p, found[i]));
      resume = r.map((x) => have.get(x.path) && { ...have.get(x.path), ...x }).filter(Boolean);
      recent = f.map((p) => have.get(p)).filter((x) => x && !x.isDir);
      if (App.mode === 'home') { draw(); if (!App.layers.length) App.refresh(); }
    }
  }
  App.modes.home = {
    show() { draw(); load(); if (!Apps.known) Apps.refresh(); },
    uncovered() { load(); },
    news() { if (App.mode === 'home' && !App.layers.length) { draw(); App.refresh(); } },
    press(a, repeat) {
      if (a === 'menu') return repeat || appMenu();
      if (a === 'x') return repeat || menu();
      if (a === 'y') return repeat || tools[0][2]();
      const s = shelves[line], i = spot(s);
      if (a === 'left' || a === 'right') { ids[s.title] = s.items[clamp(i + (a === 'left' ? -1 : 1), 0, s.items.length - 1)].id; return focus(); }
      if (['up', 'down', 'lb', 'rb'].includes(a)) { line = clamp(line + (a === 'up' || a === 'lb' ? -1 : 1), 0, shelves.length - 1); return focus(); }
      if (a === 'lt' || a === 'rt') { line = a === 'lt' ? 0 : shelves.length - 1; return focus(); }
      if (a === 'a' && !repeat) return run(current());
    },
    scroll(_x, y) { host.scrollTop += y; },
    hints: () => [['A', current()?.kind === 'game' ? 'Start' : 'Open'], ['X', 'Actions'], ['Y', 'Search the web'], ['View', 'Files'], ['Menu', 'App menu']]
  };
  return { load, get state() { return { line, now: current()?.name, shelves: shelves.map((s) => ({ title: s.title, items: s.items.map((x) => x.name) })) }; } };
})();
