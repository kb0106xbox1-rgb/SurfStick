'use strict';
const Web = (() => {
  const starters = [['Google', 'https://www.google.com/'], ['YouTube', 'https://www.youtube.com/'], ['Xbox', 'https://www.xbox.com/'],
    ['Wikipedia', 'https://www.wikipedia.org/'], ['Reddit', 'https://www.reddit.com/'], ['Twitch', 'https://www.twitch.tv/']]
    .map(([title, url]) => ({ title, url }));
  const siteHues = { 'google.com': 217, 'youtube.com': 0, 'xbox.com': 120, 'wikipedia.org': 200, 'reddit.com': 16, 'twitch.tv': 264 };
  let tabs = [], on = 0, tileAt = 0, wide = false, pageFull = false;
  const cur = { x: 300, y: 200, down: false };
  let film = false, awake = false; // a full-screen video is showing; the cursor was used moments ago
  let pressing = Promise.resolve(), idle, jumping = false, jumped = false, saveLater;
  let bar = null; // 'tabs' or 'address' while the controller is on the toolbar
  let restored = false, savedTabs = '', saveTabsLater;

  const tab = () => tabs[on];
  const view = () => tab()?.view;
  const ready = () => !!view() && tab().ready;
  const marks = () => App.settings.bookmarks || starters;
  const webZoom = () => App.settings.webZoom || uiScale();
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };

  function toUrl(text) {
    const t = text.trim();
    if (/^https?:\/\//i.test(t)) return t;
    if (!/\s/.test(t) && /^(localhost|[\w-]+(\.[\w-]+)+)(:\d+)?([/?#].*)?$/i.test(t)) return `${/^(localhost|127\.)/i.test(t) ? 'http' : 'https'}://${t}`;
    return searchEngines[setting('search')][1] + encodeURIComponent(t);
  }

  function remember(t, url, title) {
    if (t.hidden || !/^https?:/.test(url) || !setting('keepHistory')) return;
    const list = App.settings.history || [];
    const old = list.find((h) => h.url === url);
    App.settings.history = [{ url, title: title || old?.title || host(url) }, ...list.filter((h) => h !== old)].slice(0, 300);
    clearTimeout(saveLater);
    saveLater = setTimeout(() => App.save(), 1000);
  }
  function suggest(text) {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean), seen = new Set();
    return [...(words.length ? marks() : []), ...(App.settings.history || [])].filter((m) => {
      const hay = `${m.title} ${m.url}`.toLowerCase();
      if (seen.has(m.url) || !words.every((w) => hay.includes(w))) return false;
      return seen.add(m.url);
    }).slice(0, 4).map((m) => ({ label: m.title || host(m.url), run: () => load(m.url) }));
  }
  const setAdblock = (on) => pc.call('adblock', on).catch((e) => toast(`Ad blocking isn't available: ${e.message}`));

  // Private tabs (hidden) keep their cookies in memory only, and are never written to history or settings.
  function newTab(url, hidden = false) {
    tabs.push({ hidden, title: hidden ? 'Private tab' : 'New tab', url: '', view: null, ready: false, loading: false, error: '' });
    on = tabs.length - 1; bar = null; jumped = false;
    if (url) load(url); else draw();
  }
  function closeTab(i) {
    const gone = tabs[i];
    if (gone.url && !gone.hidden && setting('keepHistory')) App.settings.closedTabs = [...(App.settings.closedTabs || []), { url: gone.url, title: gone.title }].slice(-20);
    gone.view?.remove();
    tabs.splice(i, 1);
    if (gone.hidden && !tabs.some((t) => t.hidden)) pc.call('clearPrivate').catch(() => {});
    if (!tabs.length) newTab();
    on = clamp(i <= on ? on - (i < on || on >= tabs.length ? 1 : 0) : on, 0, tabs.length - 1);
    pageFull = false; film = false; jumped = false;
    wakeTab();
    draw();
  }
  function reopen() {
    const last = App.settings.closedTabs?.pop();
    if (!last) return toast('No closed tabs to reopen');
    App.save();
    newTab(last.url);
  }

  // ---------- bringing tabs back after a restart ----------
  function saveTabs() {
    if (!restored) return;
    const keep = tabs.filter((t) => t.url && !t.hidden), data = { tabs: keep.map((t) => ({ url: t.url, title: t.title })), on: Math.max(0, keep.indexOf(tab())) }, text = JSON.stringify(data);
    if (text === savedTabs) return;
    savedTabs = text;
    clearTimeout(saveTabsLater);
    saveTabsLater = setTimeout(() => { App.settings.openTabs = data; App.save(); }, 800);
  }
  function restore() {
    const old = App.settings.openTabs;
    if (setting('restoreTabs') && old?.tabs?.length && !tabs.some((t) => t.url)) {
      // Each page loads only when its tab is opened, so many tabs don't slow the start.
      tabs = old.tabs.map((t) => ({ hidden: false, title: t.title, url: t.url, view: null, ready: false, loading: false, error: '' }));
      on = clamp(old.on || 0, 0, tabs.length - 1);
    }
    restored = true;
    if (App.mode === 'web') wakeTab();
    draw();
  }
  const wakeTab = () => { const t = tab(); if (t?.url && !t.view && App.mode === 'web') { const title = t.title; load(t.url); t.title = title; } };

  function load(url) {
    const t = tab();
    bar = null;
    t.error = ''; t.url = url; t.title = host(url);
    if (t.view) {
      if (t.ready) t.view.loadURL(url).catch(() => {}); else t.view.src = url;
      return draw();
    }
    const v = t.view = document.createElement('webview');
    v.setAttribute('partition', t.hidden ? 'private' : 'persist:web');
    v.setAttribute('allowpopups', '');
    v.src = url;
    const update = () => { if (tabs.includes(t)) draw(); };
    v.addEventListener('dom-ready', () => { t.ready = true; v.setZoomFactor(webZoom()); update(); });
    v.addEventListener('did-start-loading', () => { t.loading = true; update(); });
    v.addEventListener('did-stop-loading', () => { t.loading = false; update(); });
    v.addEventListener('page-title-updated', (e) => { t.title = e.title; remember(t, t.url, e.title); update(); });
    v.addEventListener('did-navigate', (e) => { t.url = e.url; t.error = ''; if (t === tab()) jumped = false; remember(t, e.url); if (t.ready) v.setZoomFactor(webZoom()); update(); });
    v.addEventListener('did-navigate-in-page', (e) => { if (e.isMainFrame) { t.url = e.url; update(); } });
    v.addEventListener('did-fail-load', (e) => {
      if (!e.isMainFrame || e.errorCode === -3) return; // -3: replaced by another load
      t.error = `${e.validatedURL}\n${e.errorDescription}`; t.loading = false; update();
    });
    v.addEventListener('render-process-gone', () => { t.error = 'The page crashed. Use Reload in the actions menu.'; update(); });
    v.addEventListener('enter-html-full-screen', () => {
      pageFull = true; film = false; awake = false; $('#cursor').style.opacity = 0; update();
      media('info').then((m) => { film = pageFull && !!m?.video && !arrowSite(); if (film) { Player.hush(); toast(`${btn('A')} play or pause   ◀▶ skip   ▲▼ volume   ${btn('B')} exit`, 4500); } });
    });
    v.addEventListener('leave-html-full-screen', () => { pageFull = false; film = false; update(); });
    $('#pages').prepend(v);
    draw();
  }

  function draw() {
    const t = tab();
    document.body.classList.toggle('wide', App.mode === 'web' && !!t.view && !bar && (wide || pageFull));
    $('#tabs').replaceChildren(...tabs.map((x, i) => {
      const b = el('button', `${i === on ? 'on' : ''}${x.hidden ? ' hidden-tab' : ''}`), shut = el('i', '', '✕');
      if (bar === 'tabs' && i === on) b.classList.add('focus');
      b.append(el('b', '', x.title || host(x.url)), shut);
      b.onclick = () => select(i);
      shut.title = 'Close tab';
      shut.onclick = (e) => { e.stopPropagation(); closeTab(i); };
      return b;
    }));
    const plus = el('button', bar === 'plus' ? 'plus focus' : 'plus', '+');
    plus.title = 'New tab';
    plus.onclick = () => newTab();
    $('#tabs').append(plus);
    $('#address').classList.toggle('focus', bar === 'address');
    $('#address').textContent = t.url || 'Search or enter a web address';
    $('#address').classList.toggle('loading', t.loading);
    tabs.forEach((x, i) => x.view?.classList.toggle('off', i !== on));
    $('#start').hidden = !!t.view;
    $('#start h1').textContent = t.hidden ? 'Private tab' : 'Where to?';
    $('#privateNote').hidden = !t.hidden;
    saveTabs();
    $('#loadError').hidden = !t.error;
    $('#loadError p').textContent = t.error;
    $('#cursor').hidden = !t.view || !!t.error;
    if (!t.view) {
      const list = marks();
      tileAt = clamp(tileAt, 0, Math.max(0, list.length));
      $('#tiles').replaceChildren(...[{ title: 'Search or enter address', url: '' }, ...list].map((m, i) => {
        const b = el('button', i === tileAt && !bar ? 'focus' : '', m.title);
        const site = m.url ? host(m.url) : '';
        b.append(el('small', '', site || 'Opens the keyboard'));
        if (!site) b.classList.add('find');
        b.dataset.mark = site ? site[0].toUpperCase() : '⌕';
        b.style.setProperty('--hue', siteHues[site] ?? [...site].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7));
        b.onclick = () => m.url ? load(m.url) : askAddress();
        return b;
      }));
      $('#tiles .focus')?.scrollIntoView({ block: 'nearest' });
    }
    placeCursor();
    if (App.mode === 'web') App.refresh();
  }
  const select = (i) => { releaseMouse(); jumped = false; on = (i + tabs.length) % tabs.length; pageFull = false; film = false; wakeTab(); draw(); };
  const askAddress = () => Keyboard.open({
    label: tab().url ? 'Web address' : 'Search or enter a web address', value: tab().url, selectAll: true, enter: 'Go', suggest, done: (v) => { if (v.trim()) load(toUrl(v)); }
  });

  // ---------- cursor ----------
  function placeCursor() {
    const b = $('#pages');
    cur.x = clamp(cur.x, 0, Math.max(0, b.clientWidth - 2));
    cur.y = clamp(cur.y, 0, Math.max(0, b.clientHeight - 2));
    $('#cursor').style.transform = `translate(${cur.x}px,${cur.y}px)`;
  }
  function wake() {
    $('#cursor').style.opacity = 1;
    clearTimeout(idle);
    awake = true;
    idle = setTimeout(() => { awake = false; $('#cursor').style.opacity = 0; }, 4000);
  }
  const point = () => ({ x: Math.round(cur.x), y: Math.round(cur.y) });
  const input = (e) => { if (ready()) view().sendInputEvent(e); };
  function moveCursor(dx, dy) {
    if (!ready()) return;
    if (jumped) {
      // Pick the pointer up from the highlighted link.
      jumped = false;
      ask('target').then((t) => { if (t && !jumped) { cur.x = t.x * $('#pages').clientWidth; cur.y = t.y * $('#pages').clientHeight; } ask('clear'); });
    }
    cur.x += dx; cur.y += dy;
    placeCursor(); wake();
    input({ type: 'mouseMove', ...point(), modifiers: cur.down ? ['leftButtonDown'] : [] });
  }
  function scroll(dx, dy) {
    if (ready()) { wake(); input({ type: 'mouseWheel', ...point(), deltaX: -dx, deltaY: -dy, canScroll: true }); }
  }
  // Asks the script inside the page (page.js). Answers null if the page is stuck.
  const ask = (method, arg) => ready() ? pc.call('page', view().getWebContentsId(), method, arg).catch(() => null) : Promise.resolve(null);
  // Sent to the page's main video, wherever in the page it is.
  const media = (cmd, arg) => ready() ? pc.call('media', view().getWebContentsId(), cmd, arg).catch(() => null) : Promise.resolve(null);
  const time = (s) => { const t = Math.max(0, Math.floor(s)), h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60; return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(t % 60).padStart(2, '0')}`; };
  async function control(cmd, arg) {
    const m = await media(cmd, arg);
    if (!m) return toast('No video found on this page');
    if (cmd === 'volume') return toast(`Volume ${Math.round(m.volume * 100)}%`, 900);
    if (['next', 'previous', 'captions', 'fullscreen'].includes(cmd)) {
      if (!m.did) toast({ next: 'This site has no next button', previous: 'This site has no previous button', captions: 'No captions on this video', fullscreen: "This site doesn't allow full screen here" }[cmd]);
      return;
    }
    toast(`${m.paused ? 'Paused' : 'Playing'}  ${time(m.time)}${Number.isFinite(m.length) && m.length ? ` / ${time(m.length)}` : ''}`, 1200);
  }
  function pressFilm(a, repeat) {
    if (a === 'a') { if (awake) return false; if (!repeat) control('toggle'); } // after moving the cursor, A clicks as usual
    else if (a === 'left' || a === 'right') control('seek', (a === 'left' ? -1 : 1) * (repeat ? 20 : 10));
    else if (a === 'up' || a === 'down') control('volume', a === 'up' ? 0.05 : -0.05);
    else if (a === 'lt' || a === 'rt') control('seek', a === 'lt' ? -60 : 60);
    else if (a === 'lb' || a === 'rb') { if (!repeat) control(a === 'lb' ? 'previous' : 'next'); }
    else if (a === 'y') control('captions');
    else return false;
    return true;
  }
  const spot = () => ({ x: cur.x / $('#pages').clientWidth, y: cur.y / $('#pages').clientHeight });

  // D-pad: jump between links. Sites that want real arrow keys, and full-screen video, get those instead.
  const arrowSite = () => (App.settings.arrowSites || []).includes(host(tab().url));
  async function jump(dir) {
    if (jumping) return;
    jumping = true;
    const v = view();
    v.focus();
    const moved = await ask('move', dir);
    jumping = false;
    if (v === view() && moved === 'edge') { bar = 'address'; jumped = false; ask('clear'); return draw(); }
    if (v === view() && moved) { jumped = true; $('#cursor').style.opacity = 0; }
  }

  function pressMouse() {
    if (!ready()) return;
    const v = view();
    v.focus();
    pressing = (async () => {
      if (jumped) {
        const t = await ask('target');
        if (v !== view()) return;
        if (t?.frame) { await ask('activate'); return checkEditing(v); }
        if (t) {
          cur.x = t.x * v.clientWidth; cur.y = t.y * v.clientHeight;
          placeCursor();
          input({ type: 'mouseMove', ...point() });
        }
      } else wake();
      $('#cursor').classList.add('press');
      // Native drop-down lists ignore simulated clicks, so show them as a SurfStick menu.
      const pick = await ask('selectAt', spot());
      if (v !== view()) return;
      if (pick?.items?.length) {
        $('#cursor').classList.remove('press');
        const items = pick.items.map((o, i) => ({ label: String(o.label), off: o.off, i, run: () => ask('choose', i) })).filter((o) => !o.off);
        return openMenu('Choose one', items, '', Math.max(0, items.findIndex((o) => o.i === pick.at)));
      }
      cur.down = true;
      input({ type: 'mouseDown', ...point(), button: 'left', clickCount: 1 });
    })();
  }
  function releaseMouse() {
    pressing = pressing.then(async () => {
      $('#cursor').classList.remove('press');
      if (!cur.down) return;
      cur.down = false;
      input({ type: 'mouseUp', ...point(), button: 'left', clickCount: 1 });
      await checkEditing(view());
    });
  }
  async function checkEditing(v) {
    await new Promise((r) => setTimeout(r, 120));
    if (v !== view() || !ready() || App.layers.length) return;
    const editing = await ask('editing', spot());
    if (editing && v === view() && !App.layers.length && App.mode === 'web') typeInPage();
  }
  function typeInPage() {
    if (!ready()) return;
    const v = view();
    v.focus();
    Keyboard.open({ enter: 'Enter', page: {
      focus: () => v.focus(),
      type: (s) => v.insertText(s),
      key: (k) => {
        v.sendInputEvent({ type: 'keyDown', keyCode: k });
        if (k === 'Return') v.sendInputEvent({ type: 'char', keyCode: '\r' });
        v.sendInputEvent({ type: 'keyUp', keyCode: k });
      },
      closed: () => setTimeout(placeCursor, 50)
    } });
    setTimeout(() => ask('reveal'), 150);
  }

  function back() {
    const t = tab();
    jumped = false;
    if (pageFull) return ask('exitFullscreen');
    if (t.ready && t.view.canGoBack()) { t.error = ''; return t.view.goBack(); }
    t.view?.remove();
    Object.assign(t, { view: null, ready: false, url: '', title: t.hidden ? 'Private tab' : 'New tab', loading: false, error: '' });
    draw();
  }
  function zoom(d) {
    if (!ready()) return;
    const z = clamp(webZoom() + d, 0.5, 3);
    App.settings.webZoom = z; App.save();
    view().setZoomFactor(z);
    toast(`Zoom ${Math.round(z * 100)}%`, 900);
  }
  const askClear = () => openMenu('Clear browsing data?', [{ label: 'Keep' },
        { label: 'Clear', bad: true, run: () => { clearTimeout(saveLater); App.settings.history = []; App.settings.closedTabs = []; App.save(); return pc.call('clearBrowsing').then(() => toast('Browsing data cleared'), (e) => toast(e.message)); } }],
      'This clears your history and signs you out of websites. Bookmarks stay.');
  async function menu() {
    const t = tab(), items = [], playing = await media('info');
    if (t !== tab() || App.layers.length) return;
    if (playing?.video && !pageFull) items.push({ label: 'Watch full screen', run: () => control('fullscreen') });
    if (playing) items.push({ label: playing.paused ? 'Play' : 'Pause', run: () => control('toggle') });
    if (t.view) {
      const saved = marks().some((m) => m.url === t.url);
      items.push({ label: 'Reload', run: () => { t.error = ''; t.ready ? t.view.reload() : t.view.src = t.url; draw(); } });
      if (ready() && t.view.canGoForward()) items.push({ label: 'Forward', run: () => t.view.goForward() });
      items.push({ label: 'Type into page', run: typeInPage },
        { label: saved ? 'Remove bookmark' : 'Add bookmark', run: () => {
          App.settings.bookmarks = saved ? marks().filter((m) => m.url !== t.url) : [...marks(), { title: t.title, url: t.url }];
          App.save();
          toast(saved ? 'Bookmark removed' : 'Bookmark added');
        } },
        { label: wide ? 'Show toolbar' : 'Hide toolbar', run: () => { wide = !wide; draw(); } });
    } else if (tileAt > 0) {
      const m = marks()[tileAt - 1];
      items.push({ label: `Remove ${m.title}`, run: () => { App.settings.bookmarks = marks().filter((x) => x !== m); App.save(); draw(); } });
    }
    if (t.view) {
      const site = host(t.url), arrows = arrowSite();
      items.push({ label: arrows ? 'D-pad: jump between links' : 'D-pad: send arrow keys', run: () => {
        const rest = (App.settings.arrowSites || []).filter((x) => x !== site);
        App.settings.arrowSites = arrows ? rest : [...rest, site];
        App.save();
        toast(arrows ? `D-pad jumps between links on ${site}` : `D-pad sends arrow keys on ${site}`);
      } });
    }
    const shield = App.settings.adblock !== false;
    items.push({ label: `Turn ad blocking ${shield ? 'off' : 'on'}`, run: async () => {
      App.settings.adblock = !shield; App.save();
      await setAdblock(!shield);
      if (ready()) view().reload();
    } });
    items.push({ label: 'New tab', run: () => newTab() }, { label: 'New private tab', run: () => newTab('', true) }, { label: 'Close tab', run: () => closeTab(on) },
      ...(App.settings.closedTabs?.length ? [{ label: 'Reopen closed tab', run: reopen }] : []),
      { label: 'Clear browsing data', bad: true, run: askClear });
    openMenu(t.title, items, t.url);
  }

  // The toolbar, reached with the left stick button or by pressing up at the top of a page.
  function pressBar(a) {
    if (a === 'b') bar = null;
    else if (a === 'down') bar = bar === 'address' ? null : 'address';
    else if (a === 'up') bar = 'tabs';
    else if (bar === 'address') { if (a === 'a') askAddress(); else return ['left', 'right', 'x'].includes(a); }
    else if (a === 'left') { if (bar === 'plus') bar = 'tabs'; else if (on > 0) select(on - 1); }
    else if (a === 'right') { if (bar === 'tabs' && on < tabs.length - 1) select(on + 1); else bar = 'plus'; }
    else if (a === 'a') { if (bar === 'plus') newTab(); bar = null; }
    else if (a === 'x') { if (bar === 'tabs') closeTab(on); }
    else if (a === 'y') reopen();
    else return false;
    if (bar === 'tabs' || bar === 'plus') App.refresh();
    return true;
  }

  App.modes.web = {
    show() { bar = null; wakeTab(); draw(); wake(); },
    get pointing() { return ready() && !tab().error && !bar; },
    moveCursor, scroll,
    press(a, repeat) {
      if (a === 'menu') return repeat || appMenu();
      if (a === 'ls') { bar = bar ? null : 'tabs'; releaseMouse(); return draw(); }
      if (bar && pressBar(a)) return draw();
      if (film && pageFull && pressFilm(a, repeat)) return;
      if (a === 'lb') return select(on - 1);
      if (a === 'rb') return select(on + 1);
      if (a === 'y') return askAddress();
      if (a === 'x') return menu();
      const t = tab();
      if (!t.view) {
        const n = marks().length + 1, cols = getComputedStyle($('#tiles')).gridTemplateColumns.split(' ').length;
        const d = { left: -1, right: 1, up: -cols, down: cols }[a];
        if (a === 'up' && tileAt < cols) bar = 'address';
        if (d && tileAt + d >= 0 && tileAt + d < n) tileAt += d;
        if (a === 'a') return tileAt ? load(marks()[tileAt - 1].url) : askAddress();
        return draw();
      }
      if (a === 'b') return back();
      if (a === 'a') return pressMouse();
      if (a === 'lt') return zoom(-0.1);
      if (a === 'rt') return zoom(0.1);
      if (a === 'rs') { wide = !wide; return draw(); }
      const key = { up: 'Up', down: 'Down', left: 'Left', right: 'Right' }[a];
      if (key && !pageFull && !arrowSite()) return ready() && jump(a);
      if (key) { input({ type: 'keyDown', keyCode: key }); input({ type: 'keyUp', keyCode: key }); }
    },
    release(a) { if (a === 'a') releaseMouse(); },
    hints: () => bar === 'address' ? [['A', 'Edit address'], ['▲', 'Tabs'], ['B', 'Back to page']]
      : bar ? [['A', bar === 'plus' ? 'New tab' : 'Open tab'], ...(bar === 'tabs' ? [['X', 'Close tab']] : []), ...(App.settings.closedTabs?.length ? [['Y', 'Reopen closed tab']] : []), ['◀▶', 'Choose tab'], ['▼', 'Address'], ['B', 'Back to page']]
      : !tab()?.view ? [['A', 'Open'], ['Y', 'Search or address'], ['X', 'Actions'], ['LB', 'Previous tab'], ['RB', 'Next tab'], ['View', 'Games'], ['Menu', 'App menu']]
      : [['A', 'Click'], ['B', 'Back'], ['✚', 'Jump to links'], ['L3', 'Tabs'], ['X', 'Actions'], ['Y', 'Address'], ['LT', 'Zoom out'], ['RT', 'Zoom in'], ['LB', '◀ Tab'], ['RB', 'Tab ▶'], ['View', 'Games']]
  };
  $('#address').onclick = askAddress;
  addEventListener('resize', placeCursor);
  pc.on('new-tab', ({ url, hidden }) => newTab(url, hidden));
  pc.on('blocked-permission', (p) => toast(`SurfStick blocked this site's request: ${p}`));
  pc.on('cursor', (type) => $('#cursor').classList.toggle('link', type === 'pointer' || type === 'hand'));
  newTab();
  const visit = (url, hidden) => { App.switchTo('web'); if (!hidden && tab() && !tab().url && !tab().hidden) load(url); else newTab(url, hidden); };
  return { askClear, restore, marks, visit, load, toUrl, rezoom: () => { if (ready()) view().setZoomFactor(webZoom()); }, newTab, setAdblock, suggest, get state() { return { tabs, on, cur, bar, film, pageFull }; }, get view() { return view(); } };
})();
