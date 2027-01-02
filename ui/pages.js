'use strict';
// Full-screen pages opened from the app menu: Settings and Downloads.

// rows() gives [{id, group, draw(button), press(action)}]. The highlight follows a row's id when the list changes.
function openPage({ title, note = '', rows, hints, empty = '', press, back, closed }) {
  const page = $('#page'), list = $('#pageRows');
  let at = 0, shown = [];
  const close = () => { page.hidden = true; document.body.classList.remove('paged'); App.pop(layer); closed?.(); App.modes[App.mode].show(); };
  const draw = () => {
    const id = shown[at]?.id;
    shown = rows();
    const same = shown.findIndex((r) => r.id === id);
    at = clamp(same >= 0 ? same : at, 0, Math.max(0, shown.length - 1));
    const out = [];
    shown.forEach((r, i) => {
      if (r.group && r.group !== shown[i - 1]?.group) out.push(el('h2', '', r.group));
      const b = el('button', i === at ? 'item focus' : 'item');
      r.draw(b);
      b.onclick = () => { at = i; r.press('a'); draw(); App.refresh(); };
      out.push(b);
    });
    if (!shown.length) out.push(el('p', 'empty', empty));
    const top = list.scrollTop;
    list.replaceChildren(...out);
    list.scrollTop = at === 0 ? 0 : top;
    if (at) list.querySelector('.focus')?.scrollIntoView({ block: 'nearest' });
  };
  const layer = {
    press(a) {
      if (a === 'b' && back?.()) return;
      if (a === 'b' || a === 'menu') return close();
      if (a === 'up') at = clamp(at - 1, 0, shown.length - 1);
      else if (a === 'down') at = clamp(at + 1, 0, shown.length - 1);
      else if (!press?.(a, close)) shown[at]?.press(a);
      draw();
    },
    scroll(_x, y) { list.scrollTop += y; },
    hints: () => hints(shown[at]),
    draw, close, get at() { return at; },
    to(id) { shown = rows(); at = Math.max(0, shown.findIndex((r) => r.id === id)); }
  };
  page.querySelector('h1').textContent = title;
  page.querySelector('header p').textContent = note;
  page.hidden = false;
  document.body.classList.add('paged');
  list.scrollTop = 0;
  draw();
  App.push(layer);
  return layer;
}

// ---------- settings ----------
const searchEngines = {
  google: ['Google', 'https://www.google.com/search?q='], bing: ['Bing', 'https://www.bing.com/search?q='],
  duckduckgo: ['DuckDuckGo', 'https://duckduckgo.com/?q='], brave: ['Brave Search', 'https://search.brave.com/search?q=']
};
const speeds = [[0.5, 'Slowest'], [0.75, 'Slow'], [1, 'Normal'], [1.4, 'Fast'], [1.9, 'Fastest']];
const onOff = [[true, 'On'], [false, 'Off']];
const settingsList = [
  { group: 'Controller', key: 'cursorSpeed', label: 'Cursor speed', options: speeds, normal: 1 },
  { group: 'Controller', key: 'scrollSpeed', label: 'Scroll speed', options: speeds, normal: 1 },
  { group: 'Controller', key: 'rumble', label: 'Vibration', options: [[false, 'Off'], [true, 'Light'], ['strong', 'Strong']], normal: true },
  { group: 'Controller', key: 'sounds', label: 'Button sounds', options: [[false, 'Off'], [true, 'Soft'], ['loud', 'Loud']], normal: true, after: () => Sounds.play('select') },
  { group: 'Controller', key: 'padIcons', label: 'Button pictures', options: [['auto', 'Match my controller'], ['xbox', 'Xbox'], ['ps', 'PlayStation']], normal: 'auto', after: () => App.refresh() },
  { group: 'Display', key: 'theme', label: 'Color', options: [['green', 'Xbox green'], ['blue', 'Blue'], ['purple', 'Purple'], ['red', 'Red'], ['orange', 'Orange'], ['pink', 'Pink'], ['graphite', 'Graphite']], normal: 'green', after: () => applyTheme() },
  { group: 'Display', label: 'Background picture', value: () => App.settings.background ? 'On' : 'None', run: () => openMenu('Background picture', [{ label: 'OK' }, ...(App.settings.background ? [{ label: 'Remove it', bad: true, run: async () => { await setBackground(null); App.target.draw?.(); } }] : [])], `To choose one, highlight a picture in Files, press ${btn('X')} and pick "Use as background".`) },
  { group: 'Display', key: 'uiSize', label: 'Text and button size', options: [[0.8, 'Smaller'], [0.9, 'Small'], [1, 'Normal'], [1.15, 'Large'], [1.3, 'Larger']], normal: 1, after: () => applyScale() },
  { group: 'Display', key: 'startIn', label: 'Open SurfStick in', options: [['home', 'Home'], ['files', 'Files'], ['web', 'Browser'], ['apps', 'Games']], normal: 'home' },
  { group: 'Browser', key: 'search', label: 'Search engine', options: Object.entries(searchEngines).map(([k, v]) => [k, v[0]]), normal: 'google' },
  { group: 'Browser', key: 'webZoom', label: 'Website zoom', options: [[undefined, 'Automatic'], ...[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3].map((z) => [z, `${z * 100}%`])], custom: (z) => `${Math.round(z * 100)}%`, after: () => Web.rezoom() },
  { group: 'Browser', key: 'adblock', label: 'Block ads and trackers', options: onOff, normal: true, after: (v) => Web.setAdblock(v) },
  { group: 'Browser', key: 'keepHistory', label: 'Remember visited pages', options: onOff, normal: true },
  { group: 'Browser', key: 'restoreTabs', label: 'Bring back my tabs', options: onOff, normal: true },
  { group: 'Browser', label: 'Clear browsing data', value: 'History, sign-ins and site data', run: () => Web.askClear() },
  { group: 'Files', key: 'startFolder', label: 'Start in folder', options: [['home', 'Home'], ['downloads', 'Downloads'], ['last', 'Last one used']], normal: 'home' },
  { group: 'Files', key: 'sort', label: 'Sort by', options: [['name', 'Name'], ['date', 'Newest first'], ['size', 'Largest first']], normal: 'name', after: () => Files.resort() },
  { group: 'Files', key: 'showHidden', label: 'Hidden items', options: [[false, 'Hidden'], [true, 'Shown']], normal: false, after: () => Files.resort() },
  { group: 'Files', key: 'fileView', label: 'Show files as', options: [['tiles', 'Tiles'], ['list', 'List']], normal: 'tiles', after: () => Files.resort() },
  { group: 'SurfStick', key: 'autoUpdate', label: 'Look for updates', options: onOff, normal: true },
  { group: 'SurfStick', label: 'Version', value: () => `${Updates.version}, check for updates`, run: () => Updates.look(true) },
  { group: 'SurfStick', label: 'Reset settings', value: 'Bookmarks and history stay', run: () => openMenu('Reset all settings?', [
    { label: 'Keep my settings' },
    { label: 'Reset', bad: true, run: () => {
      for (const s of settingsList) if (s.key) delete App.settings[s.key];
      App.save();
      for (const s of settingsList) s.after?.(s.normal);
      App.target.draw?.();
      toast('Settings reset');
    } }
  ], 'Bookmarks and history stay.') }
];
const setting = (key) => App.settings[key] ?? settingsList.find((s) => s.key === key).normal;

function openSettings() {
  const change = (s, step, wrap) => {
    const now = setting(s.key), n = s.options.length;
    let i = s.options.findIndex(([v]) => v === now);
    // A zoom picked with the triggers can fall between two choices: step to the next one in that direction.
    if (i < 0) i = step > 0 ? s.options.findLastIndex(([v]) => v < now) : s.options.findIndex(([v]) => v > now);
    i = wrap ? (i + step + n) % n : clamp(i + step, 0, n - 1);
    const value = s.options[i][0];
    if (value === undefined) delete App.settings[s.key]; else App.settings[s.key] = value;
    App.save();
    s.after?.(value);
  };
  openPage({
    title: 'Settings', note: 'Changes are saved straight away.',
    rows: () => settingsList.map((s) => ({
      id: s.label, group: s.group, choice: !!s.key,
      draw(b) {
        b.append(el('span', '', s.label));
        if (!s.key) return b.append(el('span', 'dim', typeof s.value === 'function' ? s.value() : s.value));
        const now = setting(s.key);
        const label = s.options.find(([v]) => v === now)?.[1] ?? s.custom(now);
        b.append(el('span', 'choice', `◀  ${label}  ▶`));
      },
      press(a) {
        if (s.run) { if (a === 'a') s.run(); } else if (a === 'a') change(s, 1, true);
        else if (a === 'left') change(s, -1); else if (a === 'right') change(s, 1);
      }
    })),
    hints: (r) => [...(r?.choice ? [['◀▶', 'Change'], ['A', 'Next choice']] : [['A', 'Choose']]), ['B', 'Close']]
  });
}

// ---------- downloads ----------
const Downloads = (() => {
  let list = [], page = null, hide;
  const busy = (d) => d.state === 'progressing';
  const active = () => list.filter(busy);
  const part = (d) => d.total ? clamp(d.got / d.total, 0, 1) : 0;
  function time(s) {
    if (s < 60) return `${Math.max(1, Math.round(s))} s`;
    return s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round(s % 3600 / 60)} min`;
  }
  function describe(d) {
    if (d.state === 'completed') return `Done, ${bytes(d.got)}`;
    if (d.state === 'cancelled') return 'Cancelled';
    if (d.state === 'interrupted') return 'Stopped: the connection was lost';
    const size = d.total ? `${bytes(d.got)} of ${bytes(d.total)}` : bytes(d.got);
    if (d.paused) return `Paused, ${size}`;
    return [size, d.speed ? `${bytes(d.speed)}/s` : '', d.speed && d.total ? `${time((d.total - d.got) / d.speed)} left` : ''].filter(Boolean).join(', ');
  }
  function bar(d) {
    const b = el('div', `bar${d.paused ? ' paused' : ''}${!d.total ? ' unknown' : ''}`), fill = el('i');
    if (d.total) fill.style.width = `${part(d) * 100}%`;
    b.append(fill);
    return b;
  }
  // The small progress bar at the top of the window covers all running downloads together.
  function strip() {
    const box = $('#download'), run = active();
    clearTimeout(hide);
    if (run.length) {
      const known = run.every((d) => d.total), sum = (k) => run.reduce((n, d) => n + d[k], 0);
      const all = { got: sum('got'), total: known ? sum('total') : 0, paused: run.every((d) => d.paused) };
      const name = run.length === 1 ? run[0].name : `${run.length} downloads`;
      box.replaceChildren(el('span', '', name), bar(all), el('b', '', all.paused ? 'Paused' : known ? `${Math.floor(part(all) * 100)}%` : bytes(all.got)));
      box.hidden = false;
    } else if (list[0] && !box.hidden) {
      box.replaceChildren(el('span', '', list[0].state === 'completed' ? `Downloaded ${list[0].name}` : `Download stopped: ${list[0].name}`));
      hide = setTimeout(() => { box.hidden = true; }, 8000);
    }
  }
  const act = (d, what) => pc.call('download', d.id, what).catch((e) => toast(e.message));
  function actions(d) {
    const items = [];
    if (busy(d)) items.push({ label: d.paused ? 'Resume' : 'Pause', run: () => act(d, d.paused ? 'resume' : 'pause') });
    if (d.state === 'interrupted' && d.canResume) items.push({ label: 'Try again', run: () => act(d, 'resume') });
    if (busy(d) || d.state === 'interrupted') items.push({ label: 'Cancel download', bad: true, run: () => act(d, 'cancel') });
    if (d.state === 'completed') items.push({ label: 'Open', run: () => Files.external(d.path) }, { label: 'Show in Files', run: () => showFolder(d.path) },
      ...(Files.isArchive(d.name) ? [{ label: 'Extract', run: async () => { await showFolder(d.path); Files.extract(d.path); } }] : []));
    if (!busy(d)) items.push({ label: 'Remove from this list', run: () => { list = list.filter((x) => x !== d); page?.draw(); } });
    openMenu(d.name, items, describe(d));
  }
  async function showFolder(path) {
    const dir = path ? path.slice(0, path.lastIndexOf('\\')) : (await pc.call('places')).find((p) => p.label === 'Downloads')?.path;
    page?.close(); page = null;
    App.switchTo('files');
    if (dir) await Files.go(dir, path);
  }
  pc.on('download', (d) => {
    const old = list.find((x) => x.id === d.id);
    if (old) Object.assign(old, d); else { list.unshift(d); toast(`Downloading ${d.name}`); }
    if (d.state === 'completed') toast(`${d.name} is in Downloads`);
    if (d.state === 'interrupted' && old) toast(`Download stopped: ${d.name}`);
    strip();
    if (page && App.layers.includes(page)) { page.draw(); App.refresh(); }
  });
  $('#download').onclick = () => { if (!App.layers.length) open(); };
  function open() {
    page = openPage({
      title: 'Downloads', note: 'Files are saved in your Downloads folder.', empty: 'Nothing downloaded since SurfStick opened.',
      rows: () => list.map((d) => ({
        id: d.id, d,
        draw(b) {
          b.classList.add('download');
          b.append(el('span', '', d.name), el('span', 'dim', describe(d)));
          if (busy(d)) b.append(bar(d));
        },
        press(a) {
          if (a === 'x') actions(d);
          if (a === 'a') { if (d.state === 'completed') Files.external(d.path); else if (busy(d)) act(d, d.paused ? 'resume' : 'pause'); else actions(d); }
        }
      })),
      press(a) { if (a === 'y') { showFolder(); return true; } },
      hints: (r) => [...(r ? [['A', r.d.state === 'completed' ? 'Open' : busy(r.d) ? r.d.paused ? 'Resume' : 'Pause' : 'Options'], ['X', 'Actions']] : []),
        ['Y', 'Open Downloads folder'], ['B', 'Close']]
    });
  }
  return { open, active, bar, time, get list() { return list; } };
})();

function appMenu() {
  const music = Player.background;
  const running = Downloads.active().length, task = Files.state.busy;
  const quit = () => pc.call('quit');
  openMenu('SurfStick', [
    ...Updates.item,
    ...(music ? [{ label: `Music: ${music.name}`, run: Player.backgroundMenu }] : []),
    ...[['files', 'Go to files'], ['web', 'Go to browser'], ['apps', 'Go to games'], ['home', 'Go to home']].filter(([m]) => m !== App.mode).map(([m, label]) => ({ label, run: () => App.switchTo(m) })),
    { label: running ? `Downloads (${running} running)` : 'Downloads', run: Downloads.open },
    { label: 'Recycle Bin', run: Bin.open },
    { label: "What's using space", run: Space.pick },
    { label: 'Find duplicates', run: Dupes.pick },
    { label: 'Network folders', run: Network.open },
    { label: 'Settings', run: openSettings },
    { label: 'Minimize', run: () => pc.call('minimize') },
    { label: 'Close SurfStick', run: () => running || task ? openMenu('Close SurfStick?', [
      { label: 'Keep it open' }, { label: 'Close anyway', bad: true, run: () => pc.call('cancelJob').then(() => setTimeout(quit, task ? 1000 : 0)) }
    ], [running ? `${running} download${running > 1 ? 's are' : ' is'} still running.` : '', task ? 'Files are still being copied, moved, zipped or extracted.' : ''].filter(Boolean).join('\n')) : quit() }
  ]);
}
