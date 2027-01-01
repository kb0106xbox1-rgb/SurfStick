'use strict';
const $ = (s) => document.querySelector(s);
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
function bytes(n) {
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < 4) { n /= 1024; i++; }
  return `${i && n < 10 ? n.toFixed(1) : Math.round(n)} ${u[i]}`;
}

// Button names as printed on the controller being used.
const psNames = { A: '✕', B: '○', X: '□', Y: '△', LB: 'L1', RB: 'R1', LT: 'L2', RT: 'R2', View: 'Create', Menu: 'Options' };
const padStyle = () => { const s = setting('padIcons'); return s === 'auto' ? App.pad : s; };
const btn = (key) => padStyle() === 'ps' && psNames[key] || key;

// The View and Menu buttons have symbols rather than letters.
const glyphs = { View: 'M2 2h8v8H2zM6 10v4h8V6h-4', Menu: 'M2 4h12M2 8h12M2 12h12' };
function drawGlyph(k, key) {
  const ps = padStyle() === 'ps' && psNames[key];
  k.className = `key ${ps ? `ps ${'ABXY'.includes(key) ? key : ''}` : key}`;
  if (ps) { k.textContent = ps; k.title = ''; return; }
  if (!glyphs[key]) return;
  k.title = `${key} button`;
  k.innerHTML = `<svg viewBox="0 0 16 16"><path d="${glyphs[key]}"/></svg>`;
}

// Input goes to the top layer (menu, keyboard, viewer), or else to the current mode.
const App = {
  mode: 'files', pad: 'xbox', modes: {}, layers: [], settings: {},
  get target() { return this.layers.at(-1) || this.modes[this.mode]; },
  push(layer) { this.layers.push(layer); this.refresh(); },
  pop(layer) { this.layers = this.layers.filter((l) => l !== layer); if (!this.layers.length) this.modes[this.mode].uncovered?.(); this.refresh(); },
  press(action, repeat = false) {
    if (action === 'view' && !this.layers.length) Sounds.play('open');
    if (action === 'view' && !this.layers.length) return this.switchTo({ home: 'files', files: 'web', web: 'apps', apps: 'home' }[this.mode]);
    Sounds.around(action, repeat, () => this.target.press(action, repeat));
    this.refresh();
  },
  release(action) { this.modes.web.release(action); },
  switchTo(mode) {
    this.release('a');
    this.mode = mode;
    for (const [m, button] of [['home', '#goHome'], ['files', '#goFiles'], ['web', '#goWeb'], ['apps', '#goApps']]) { $(`#${m}`).hidden = mode !== m; $(button).classList.toggle('on', mode === m); }
    if (mode !== 'web') document.body.classList.remove('wide');
    this.modes[mode].show();
    this.refresh();
  },
  refresh() {
    drawGlyph($('#top .key'), 'View');
    $('#hints').replaceChildren(...this.target.hints().map(([key, text]) => {
      const s = el('span');
      const k = el('b', `key ${key}`, key);
      drawGlyph(k, key);
      s.append(k, text);
      return s;
    }));
  },
  save() { pc.call('saveSettings', this.settings).catch((e) => toast(`Settings weren't saved: ${e.message}`)); }
};

// Bigger screens are usually further away, so the interface grows with them.
const uiScale = () => clamp(innerHeight / 900, 1, 2.4) * (App.settings.uiSize || 1);
const applyScale = () => document.documentElement.style.setProperty('--s', uiScale());
applyScale();
addEventListener('resize', applyScale);

// Accent colours: selected, light, tile from, tile to, glow.
const themes = {
  green: ['#107c10', '#9bdc4b', '#149414', '#0a520c'], blue: ['#0f6cbd', '#7cc4ff', '#1a7fd6', '#0a3f73'], purple: ['#7a3fc4', '#c9a3ff', '#8e4fe0', '#40206b'],
  red: ['#b3262e', '#ff9a9a', '#cf3038', '#661318'], orange: ['#b4540a', '#ffb870', '#d0650f', '#6b3003'], pink: ['#b0307a', '#ff9fd6', '#cf3d92', '#651a45'], graphite: ['#50585f', '#c9d1d8', '#626b73', '#2b3035']
};
function applyTheme() {
  const t = themes[setting('theme')] || themes.green, root = document.documentElement.style, photo = App.settings.background;
  ['--green', '--lime', '--tile1', '--tile2'].forEach((v, i) => root.setProperty(v, t[i]));
  root.setProperty('--glow', `${t[0]}59`);
  if (photo) root.setProperty('--photo', `url("${photo.replace(/["\\]/g, '')}")`);
  document.body.classList.toggle('photo', !!photo);
}
async function setBackground(path) {
  try { App.settings.background = await pc.call('background', path); App.save(); applyTheme(); toast(path ? 'Background changed' : 'Background removed'); } catch (e) { toast(e.message, 5000); }
}

let toastTimer;
function toast(text, ms = 3500) {
  $('#toast').textContent = text;
  $('#toast').classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').classList.remove('on'), ms);
}

function openMenu(title, items, note = '', index = 0) {
  const wrap = $('#menuWrap'), list = $('#menu div');
  $('#menu h2').textContent = title;
  $('#menu p').textContent = note;
  let at = index;
  const close = () => { wrap.hidden = true; App.pop(layer); };
  const choose = (i) => { close(); items[i].run?.(); App.refresh(); };
  const draw = () => {
    [...list.children].forEach((b, i) => b.classList.toggle('focus', i === at));
    list.children[at]?.scrollIntoView({ block: 'nearest' });
  };
  const layer = {
    press(a) {
      if (a === 'up') at = (at - 1 + items.length) % items.length;
      if (a === 'down') at = (at + 1) % items.length;
      if (a === 'a') return choose(at);
      if (a === 'b' || a === 'menu') return close();
      draw();
    },
    hints: () => [['A', 'Choose'], ['B', 'Close']]
  };
  list.replaceChildren(...items.map((it, i) => {
    const b = el('button', it.bad ? 'bad' : '', it.label);
    b.onclick = () => choose(i);
    return b;
  }));
  wrap.onclick = (e) => { if (e.target === wrap) close(); };
  wrap.hidden = false;
  App.push(layer);
  draw();
}
