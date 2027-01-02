'use strict';
(() => {
  const names = ['a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt', 'view', 'menu', 'ls', 'rs', 'up', 'down', 'left', 'right'];
  const repeats = new Set(['up', 'down', 'left', 'right', 'lb', 'rb', 'x']);
  const held = new Map(); // action -> time of its next repeat
  let active = document.hasFocus(), last = performance.now(), muted = true;
  pc.on('focus', (f) => { active = f; if (f) muted = true; });

  const dead = (v) => { const m = Math.abs(v); return m < 0.18 ? 0 : Math.sign(v) * (m - 0.18) / 0.82; };
  const curve = (v) => v * Math.abs(v);

  // A timer, not animation frames: those can stop while a full-screen video covers the window.
  setInterval(() => tick(performance.now()), 8);

  function buzz(pads, action) {
    if (App.settings.rumble === false) return;
    const strong = action === 'a', level = App.settings.rumble === 'strong' ? 2.2 : 1;
    if (!strong && !['up', 'down', 'left', 'right'].includes(action)) return;
    for (const p of pads) p.vibrationActuator?.playEffect?.('dual-rumble', { duration: strong ? 28 : 12, weakMagnitude: (strong ? 0.35 : 0.15) * level, strongMagnitude: level > 1 ? 0.3 : 0 }).catch(() => {});
  }

  function tick(now) {
    const dt = Math.min(50, now - last) / 1000;
    last = now;
    const pads = [...navigator.getGamepads()].filter((p) => p && p.connected);
    $('#padState').classList.toggle('off', !pads.length);
    $('#padState').title = pads.length ? 'Controller ready' : 'No controller';
    const pad = pads[0] && (/054c|dualsense|dualshock|playstation/i.test(pads[0].id) ? 'ps' : 'xbox');
    if (pad && pad !== App.pad) { App.pad = pad; App.refresh(); }
    const down = new Set();
    let lx = 0, ly = 0, rx = 0, ry = 0;
    for (const p of pads) {
      p.buttons.forEach((b, i) => { if (names[i] && (b.pressed || b.value > 0.5)) down.add(names[i]); });
      const big = (a, b) => Math.abs(b) > Math.abs(a) ? b : a;
      lx = big(lx, dead(p.axes[0] || 0)); ly = big(ly, dead(p.axes[1] || 0));
      rx = big(rx, dead(p.axes[2] || 0)); ry = big(ry, dead(p.axes[3] || 0));
    }
    // While another app is in front, or a button is still held from it, do nothing.
    if (!active) { for (const a of held.keys()) App.release(a); held.clear(); return; }
    if (muted) { if (down.size) return; muted = false; }

    const web = App.mode === 'web' && !App.layers.length ? App.modes.web : null;
    if (web?.pointing) {
      if (lx || ly) web.moveCursor(curve(lx) * 1300 * setting('cursorSpeed') * dt, curve(ly) * 1300 * setting('cursorSpeed') * dt);
      if (rx || ry) web.scroll(curve(rx) * 1900 * setting('scrollSpeed') * dt, curve(ry) * 1900 * setting('scrollSpeed') * dt);
    } else {
      if (Math.abs(lx) > 0.45 || Math.abs(ly) > 0.45) down.add(Math.abs(lx) > Math.abs(ly) ? (lx > 0 ? 'right' : 'left') : (ly > 0 ? 'down' : 'up'));
      if (ry && App.target.scroll) App.target.scroll(0, curve(ry) * 1900 * setting('scrollSpeed') * dt);
      else if (Math.abs(ry) > 0.45 && !App.layers.length) down.add(ry > 0 ? 'down' : 'up');
    }
    for (const a of [...held.keys()]) if (!down.has(a)) { held.delete(a); App.release(a); }
    for (const a of down) {
      if (!held.has(a)) { held.set(a, now + 380); buzz(pads, a); App.press(a); }
      else if (repeats.has(a) && now >= held.get(a) && (a !== 'x' || App.target.typing)) { held.set(a, now + 75); App.press(a, true); }
    }
  }

  // Keyboard fallback, useful for setup without a controller.
  const keys = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'a', Escape: 'b', Backspace: 'b',
    ContextMenu: 'x', x: 'x', ' ': 'y', y: 'y', PageUp: 'lb', PageDown: 'rb', Home: 'lt', End: 'rt', Tab: 'view', F10: 'menu' };
  addEventListener('keydown', (e) => {
    if (e.target.tagName === 'WEBVIEW' || e.isComposing || e.key === 'Process' || e.key === 'Unidentified') return; // voice typing arrives as input events
    const top = App.target;
    if (top.key) { e.preventDefault(); top.key(e); return; }
    if (top.shortcut?.(e)) { e.preventDefault(); return; }
    const a = keys[e.key];
    if (!a || e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    if (e.repeat && !repeats.has(a)) return;
    App.press(a, e.repeat);
  });
  addEventListener('keyup', (e) => { if (keys[e.key]) App.release(keys[e.key]); });
  addEventListener('contextmenu', (e) => e.preventDefault());
  $('#goHome').onclick = () => App.switchTo('home');
  $('#goFiles').onclick = () => App.switchTo('files');
  $('#goWeb').onclick = () => App.switchTo('web');
  $('#goApps').onclick = () => App.switchTo('apps');
  const clock = () => { $('#clock').textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };
  clock(); setInterval(clock, 5000);

  (async () => {
    App.settings = await pc.call('loadSettings');
    applyScale();
    applyTheme();
    Web.restore();
    App.switchTo(setting('startIn'));
    if (App.settings.adblock !== false) Web.setAdblock(true);
    await Files.init();
    await Updates.init();
  })().catch((e) => toast(e.message, 10000));
})();
