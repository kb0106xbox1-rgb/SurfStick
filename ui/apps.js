'use strict';
// Games and apps, as big tiles.
const Apps = (() => {
  let list = null, at = 0, filter = '', tiles = [], showHidden = false;
  const mine = () => { const a = (App.settings.apps ||= {}); a.pins ||= []; a.hidden ||= []; a.files ||= []; a.played ||= {}; return a; };
  const host = $('#appList');
  const all = () => [...mine().files.map((f) => ({ id: `file:${f}`, name: f.split('\\').pop().replace(/\.[^.]+$/, ''), game: true, from: 'Added by you', file: f, last: 0 })), ...(list || [])];
  function sections() {
    const m = mine(), words = filter.toLowerCase().split(/\s+/).filter(Boolean);
    const shown = all().filter((a) => (showHidden || !m.hidden.includes(a.id)) && words.every((w) => a.name.toLowerCase().includes(w)));
    const last = (a) => Math.max(a.last || 0, m.played[a.id] || 0), name = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    const pinned = m.pins.map((id) => shown.find((a) => a.id === id)).filter(Boolean), rest = shown.filter((a) => !m.pins.includes(a.id));
    return [['Favorites', pinned], ['Games', rest.filter((a) => a.game).sort((a, b) => last(b) - last(a) || name(a, b))], ['Apps', rest.filter((a) => !a.game).sort(name)]].filter((s) => s[1].length);
  }
  const fileIcons = new Map();
  function tile(a) {
    const b = el('button', a.game ? 'game' : 'app'), art = el('div', 'art');
    art.dataset.mark = a.name[0]?.toUpperCase() || '?';
    art.style.setProperty('--hue', [...a.name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7));
    const src = a.art || fileIcons.get(a.file);
    if (src) { const i = el('img', a.icon || a.file ? 'icon' : ''); i.loading = 'lazy'; i.alt = ''; i.src = src; i.onerror = () => i.remove(); art.append(i); }
    else if (a.file && !fileIcons.has(a.file)) { fileIcons.set(a.file, null); pc.call('thumb', a.file).then((u) => { if (u) { fileIcons.set(a.file, u); draw(); } }, () => {}); }
    b.append(art, el('span', '', a.name), el('small', '', a.from || ''));
    b.classList.toggle('off', mine().hidden.includes(a.id));
    return b;
  }
  function draw() {
    const keep = tiles[at]?.app.id, old = host.scrollTop, out = [];
    tiles = [];
    for (const [title, apps] of sections()) {
      const grid = el('div', 'grid');
      out.push(el('h2', '', title), grid);
      for (const app of apps) { const b = tile(app), i = tiles.length; b.onclick = () => { focus(i); open(app); }; b.oncontextmenu = () => { focus(i); menu(); }; grid.append(b); tiles.push({ app, b, title }); }
    }
    if (!tiles.length) out.push(el('p', 'empty', !list ? 'Looking for your games and apps…' : filter ? `Nothing matches "${filter}".` : 'No games or apps found.'));
    host.replaceChildren(...out);
    host.scrollTop = old;
    const i = tiles.findIndex((t) => t.app.id === keep);
    $('#appTitle').textContent = filter ? `Results for "${filter}"` : 'Games and apps';
    focus(i >= 0 && at ? i : Math.min(at, Math.max(0, tiles.length - 1)));
  }
  function focus(i) {
    tiles[at]?.b.classList.remove('focus');
    at = clamp(i, 0, Math.max(0, tiles.length - 1));
    tiles[at]?.b.classList.add('focus');
    if (App.mode !== 'apps') return;
    if (at === 0) host.scrollTop = 0; else tiles[at]?.b.scrollIntoView({ block: 'nearest' });
  }
  // Up and down go to the closest tile in the next row, whatever size its tiles are.
  function row(d) {
    const box = (t) => t.b.getBoundingClientRect(), from = box(tiles[at]), x = from.left + from.width / 2;
    let best = -1, score = Infinity, line = null;
    for (let i = at + d; i >= 0 && i < tiles.length; i += d) {
      const r = box(tiles[i]);
      if (Math.abs(r.top - from.top) < 4) continue;
      line ??= r.top;
      if (Math.abs(r.top - line) > 4) break;
      const s = Math.abs(r.left + r.width / 2 - x);
      if (s < score) { score = s; best = i; }
    }
    if (best >= 0) focus(best);
  }
  function open(a) {
    mine().played[a.id] = Date.now(); App.save();
    toast(`Starting ${a.name}…`, 4000);
    (a.file ? pc.call('open', a.file) : pc.call('launch', a.id)).catch((e) => toast(`Couldn't start it: ${e.message}`, 6000));
  }
  function menu() {
    const a = tiles[at]?.app, m = mine();
    const flip = (k, say) => () => { m[k] = m[k].includes(a.id) ? m[k].filter((x) => x !== a.id) : [...m[k], a.id]; App.save(); draw(); toast(say); };
    openMenu(a?.name || 'Games and apps', [
      ...(a ? [{ label: 'Start', run: () => open(a) },
        m.pins.includes(a.id) ? { label: 'Remove from favorites', run: flip('pins', 'Removed from favorites') } : { label: 'Add to favorites', run: flip('pins', 'Added to favorites') },
        a.file ? { label: 'Remove from this page', run: () => { m.files = m.files.filter((f) => f !== a.file); m.pins = m.pins.filter((x) => x !== a.id); App.save(); draw(); } }
          : m.hidden.includes(a.id) ? { label: 'Stop hiding', run: flip('hidden', 'Shown again') } : { label: 'Hide', run: flip('hidden', `${a.name} is hidden`) }] : []),
      ...(m.hidden.length ? [{ label: showHidden ? 'Hide hidden ones again' : `Show hidden ones (${m.hidden.length})`, run: () => { showHidden = !showHidden; draw(); } }] : []),
      { label: 'Look for new ones', run: () => refresh(true) }
    ], a?.from || '');
  }
  const find = () => Keyboard.open({ label: 'Find a game or app', value: filter, selectAll: true, enter: 'Find', done: (v) => { filter = v.trim(); at = 0; draw(); } });
  async function refresh(say) {
    try { const l = await pc.call('apps', !!say); if (!list || say) list = l; if (say) toast('Up to date'); } catch (e) { toast(e.message); list ||= []; }
    if (App.mode === 'apps') draw();
  }
  pc.on('apps', (l) => { list = l; App.modes.home?.news(); if (App.mode === 'apps') { draw(); App.refresh(); } });
  App.modes.apps = {
    show() { draw(); if (!list) refresh(); },
    press(a, repeat) {
      if (a === 'menu') return repeat || appMenu();
      if (a === 'x') return repeat || menu();
      if (a === 'y') return find();
      if (a === 'b' && filter) { filter = ''; at = 0; return draw(); }
      if (!tiles.length) return;
      if (a === 'left') focus(at - 1);
      if (a === 'right') focus(at + 1);
      if (a === 'up') row(-1);
      if (a === 'down') row(1);
      if (a === 'lb' || a === 'rb') for (let i = 0; i < 2; i++) row(a === 'lb' ? -1 : 1);
      if (a === 'lt') { const t = tiles[at].title, first = tiles.findIndex((x) => x.title === t); focus(first < at ? first : tiles.findIndex((x) => x.title === tiles[Math.max(0, first - 1)].title)); }
      if (a === 'rt') { const n = tiles.findIndex((x, i) => i > at && x.title !== tiles[at].title); if (n > 0) focus(n); }
      if (a === 'a' && !repeat) open(tiles[at].app);
    },
    scroll(_x, y) { host.scrollTop += y; },
    hints: () => [['A', 'Start'], ...(filter ? [['B', 'Clear search']] : []), ['X', 'Actions'], ['Y', 'Find'], ['LT', 'Section up'], ['RT', 'Section down'], ['View', 'Home'], ['Menu', 'App menu']]
  };
  return {
    open, refresh,
    // What was played last, with favorites filling up the row.
    recent(n) {
      const m = mine(), last = (a) => Math.max(a.last || 0, m.played[a.id] || 0), ok = all().filter((a) => !m.hidden.includes(a.id));
      const played = ok.filter((a) => last(a) && (a.game || m.played[a.id] || m.pins.includes(a.id))).sort((a, b) => last(b) - last(a));
      return [...played, ...m.pins.map((id) => ok.find((a) => a.id === id)).filter((a) => a && !played.includes(a))].slice(0, n);
    },
    get known() { return !!list; },
    addFile(path) { const m = mine(); if (!m.files.includes(path)) m.files.push(path); App.save(); toast('Added to Games and apps'); },
    hasFile: (path) => mine().files.includes(path),
    get state() { return { list, at, tiles: tiles.map((t) => ({ id: t.app.id, name: t.app.name, section: t.title })), filter }; }
  };
})();
