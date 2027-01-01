// Runs inside web pages, in an isolated world that page scripts can't reach.
// The D-pad link jumping is adapted from JoyChromium (https://github.com/lippdev/joychromium),
// Copyright (c) 2026 Filipe Moreira, MIT License. See THIRD-PARTY-NOTICES.md.
(() => {
  if (window.__joy) return;
  const SELECTOR = 'a[href], button, iframe:not([tabindex="-1"]), input:not([type=hidden]), select, textarea, summary, [tabindex]:not([tabindex="-1"]), [role="button"], [role="link"], [role="menuitem"], [role="tab"], [role="option"], [contenteditable="true"], video[controls], audio[controls]';
  // The script runs before the document has a root; the focus style is attached lazily on first use.
  let styled = false;
  const ensureStyle = () => {
    if (styled) return;
    const parent = document.head || document.documentElement;
    if (!parent) return;
    const style = document.createElement('style');
    style.textContent = '.__joy-focus{outline:3px solid #6cc04a !important;outline-offset:2px !important;border-radius:4px;}';
    parent.appendChild(style);
    styled = true;
  };

  let current = null;
  const visible = el => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || s.pointerEvents === 'none' && !el.matches('a,button')) return false;
    if (el.disabled || el.getAttribute('aria-hidden') === 'true') return false;
    return true;
  };
  const inViewport = r => r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  const candidates = () => Array.from(document.querySelectorAll(SELECTOR)).filter(visible);
  const center = r => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
  const mark = el => {
    ensureStyle();
    if (current && current !== el) current.classList.remove('__joy-focus');
    current = el;
    el.classList.add('__joy-focus');
    try { el.focus({ preventScroll: true }); } catch (_) {}
    el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  };
  const focused = () => {
    const a = document.activeElement;
    if (a && a !== document.body && a !== document.documentElement && visible(a)) return a;
    return current && document.contains(current) && visible(current) ? current : null;
  };
  // Score: distance along the axis dominates; off-axis distance is penalised; only elements ahead count.
  const pick = (fr, dir, from) => {
    const fc = center(fr);
    let best = null, bestScore = Infinity;
    for (const el of candidates()) {
      if (el === from) continue;
      const r = el.getBoundingClientRect();
      if (!inViewport(r)) continue;
      const c = center(r);
      let ahead, off;
      switch (dir) {
        case 'up': ahead = fr.top - r.bottom; off = Math.abs(c.x - fc.x); break;
        case 'down': ahead = r.top - fr.bottom; off = Math.abs(c.x - fc.x); break;
        case 'left': ahead = fr.left - r.right; off = Math.abs(c.y - fc.y); break;
        default: ahead = r.left - fr.right; off = Math.abs(c.y - fc.y); break;
      }
      if (ahead < -Math.min(r.height, r.width) / 2) continue; // overlapping or behind
      const overlap = dir === 'up' || dir === 'down'
        ? Math.max(0, Math.min(r.right, fr.right) - Math.max(r.left, fr.left))
        : Math.max(0, Math.min(r.bottom, fr.bottom) - Math.max(r.top, fr.top));
      // Sharing the column (or the row) is what counts: a wide field under a short link is the next stop down, however far
      // its centre sits (weighing centres made the D-pad jump over text fields); the centres only break ties.
      const score = Math.max(0, ahead) + off * (overlap > 0 ? 0.1 : 2.2);
      if (score < bestScore) { best = el; bestScore = score; }
    }
    return best;
  };
  const viewportCenter = () => ({ left: innerWidth / 2, top: innerHeight / 2, right: innerWidth / 2, bottom: innerHeight / 2, width: 0, height: 0 });

  // ---- Focus across frames ----
  // The D-pad acts on the frame that holds the focus. A direction pressed on an <iframe> goes into its document, starting
  // from the edge it came through; a frame with nothing ahead hands the direction back to its parent, which continues from
  // the <iframe>; the top frame scrolls. Frames pass those directions by postMessage, so a cross-origin player is crossed
  // like a same-origin one. A page can post the same messages, and the worst it can do is move the focus.
  const post = (win, message) => {
    try { if (win) win.postMessage(message, '*'); } catch (_) {}
  };
  const isFrame = el => Boolean(el) && el.tagName === 'IFRAME';
  const focusedFrame = () => (isFrame(document.activeElement) ? document.activeElement : null);
  // Calls into a child frame and waits for its answer; a frame without the script (or a dead one) answers undefined.
  const pending = new Map();
  let calls = 0;
  const call = (frame, method, arg) => new Promise(resolve => {
    const id = ++calls;
    pending.set(id, resolve);
    post(frame.contentWindow, { joy: 'call', id, method, arg });
    setTimeout(() => { if (pending.delete(id)) resolve(undefined); }, 250);
  });
  const enterRect = dir => dir === 'up' || dir === 'left'
    ? { left: innerWidth, top: innerHeight, right: innerWidth, bottom: innerHeight, width: 0, height: 0 }
    : { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  const enterFrame = dir => {
    const next = pick(enterRect(dir), dir) || candidates()[0] || null;
    if (next) {
      mark(next);
      if (isFrame(next)) post(next.contentWindow, { joy: 'enter', dir });
      return 'moved';
    }
    // Nothing to focus here: hand the direction back, so an empty frame cannot trap the D-pad.
    if (window !== window.top) post(window.parent, { joy: 'exit', dir });
    return 'none';
  };
  const moveFrom = (fromEl, dir) => {
    const from = fromEl || focused();
    // SurfStick: up on an untouched page goes to the toolbar, not to the lowest link on screen.
    if (!from && dir === 'up' && window === window.top && scrollY <= 0) return 'edge';
    // Nothing focused yet: start from the edge the press comes from, so the first press takes the first item instead of
    // looking past the middle of the screen and only scrolling.
    const next = pick(from ? from.getBoundingClientRect() : enterRect(dir), dir, from);
    if (next) {
      mark(next);
      if (isFrame(next)) post(next.contentWindow, { joy: 'enter', dir });
      return 'moved';
    }
    if (window !== window.top) { post(window.parent, { joy: 'exit', dir }); return 'exit'; }
    // Up with nothing above and the page already at its top: the D-pad leaves the page for the browser's own bar.
    if (dir === 'up' && scrollY <= 0) return 'edge';
    scroll(dir);
    // After scrolling new elements may be in view; try once more on the next frame.
    requestAnimationFrame(() => {
      const again = focused();
      const n = pick(again ? again.getBoundingClientRect() : viewportCenter(), dir, again);
      if (n) mark(n);
    });
    return 'scrolled';
  };
  const forwardMedia = method => {
    const frame = focusedFrame();
    return frame ? call(frame, method).then(Boolean) : false;
  };

  const scroll = dir => {
    const dx = dir === 'left' ? -innerWidth / 2 : dir === 'right' ? innerWidth / 2 : 0;
    const dy = dir === 'up' ? -innerHeight / 2 : dir === 'down' ? innerHeight / 2 : 0;
    scrollBy({ left: dx, top: dy, behavior: 'instant' });
  };
  // Media: play/pause and track skipping through the page's own player. The media session gets the same actions, so
  // the hardware media keys work even on a page that does not implement them.
  const mediaElements = () => Array.from(document.querySelectorAll('video,audio'));
  const hasSource = el => Boolean(el.currentSrc || el.srcObject || el.getAttribute('src') || el.querySelector('source'));
  const playing = el => !el.paused && !el.ended;
  const audible = el => !el.muted && el.volume > 0;
  const anyMedia = () => mediaElements().find(playing) || mediaElements().find(hasSource) || null;
  const invoke = (el, method) => {
    try {
      const result = el[method]();
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch (_) {}
  };
  // A only takes over a video that is really playing with sound; a muted background video keeps A on focus.
  const playPause = () => {
    const el = mediaElements().find(m => playing(m) && audible(m));
    if (!el) return 'focus';
    invoke(el, 'pause');
    return 'media';
  };
  // The media keys and the quick menu are an explicit request, so they also resume a paused track.
  const mediaToggle = () => {
    const el = anyMedia();
    if (!el) return false;
    invoke(el, el.paused ? 'play' : 'pause');
    return true;
  };
  const skip = dir => {
    if (!anyMedia()) return false;
    const control = document.querySelector(dir === 'next'
      ? '[aria-label*="next" i], .ytp-next-button, [data-testid*="next" i]'
      : '[aria-label*="previous" i], .ytp-prev-button, [data-testid*="prev" i]');
    if (!control) return false;
    control.click();
    return true;
  };
  const api = {
    move(dir) {
      const frame = focusedFrame();
      // The focused frame owns the direction; one that never answers (no script, or a dead document) hands it back here.
      return frame ? call(frame, 'move', dir).then(r => (r === undefined ? moveFrom(frame, dir) : r)) : moveFrom(null, dir);
    },
    focusPoint() {
      const el = focused();
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    },
    activate() {
      const el = focused();
      if (!el) return 'none';
      if (isFrame(el)) { post(el.contentWindow, { joy: 'activate' }); return 'forwarded'; }
      const tag = el.tagName;
      const textual = tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable ||
        (tag === 'INPUT' && !['checkbox', 'radio', 'submit', 'button', 'reset', 'image', 'file', 'color', 'range'].includes((el.type || 'text').toLowerCase()));
      // A on a text field means "type here": the shell opens the controller keyboard for it.
      if (textual) { el.focus(); return 'edit'; }
      el.click();
      return 'click';
    },
    playPause() {
      const decision = playPause();
      if (decision === 'media') return decision;
      const frame = focusedFrame();
      // A player inside an iframe owns its <video>: ask that frame instead of guessing.
      return frame ? call(frame, 'playPause').then(v => (v === 'media' ? 'media' : 'focus')) : decision;
    },
    mediaToggle() { return mediaToggle() || forwardMedia('mediaToggle'); },
    mediaNext() { return skip('next') || forwardMedia('mediaNext'); },
    mediaPrevious() { return skip('previous') || forwardMedia('mediaPrevious'); },
    clear() { if (current) current.classList.remove('__joy-focus'); current = null; }
  };
  window.__joy = api;

  addEventListener('message', event => {
    const data = event.data;
    if (!data || typeof data !== 'object' || typeof data.joy !== 'string') return;
    if (data.joy === 'reply') {
      const done = pending.get(data.id);
      if (done) { pending.delete(data.id); done(data.value); }
      return;
    }
    if (data.joy === 'exit') {
      // A child frame ran out of room: focus its <iframe> and carry the direction on from there.
      const sender = Array.from(document.querySelectorAll('iframe')).find(f => f.contentWindow === event.source);
      if (sender) { mark(sender); moveFrom(sender, data.dir); }
      return;
    }
    // Only the parent frame commands a frame, and only with the messages handled here.
    if (event.source !== window.parent) return;
    if (data.joy === 'enter') { enterFrame(data.dir); return; }
    if (data.joy === 'activate') { api.activate(); return; }
    if (data.joy === 'call') {
      const method = api[data.method];
      Promise.resolve(typeof method === 'function' ? method(data.arg) : undefined)
        .then(value => post(event.source, { joy: 'reply', id: data.id, value }));
    }
  });

  // ---- SurfStick additions ----
  const { ipcRenderer } = require('electron');
  const deepest = (x, y) => {
    let e = document.elementFromPoint(x, y);
    while (e && e.shadowRoot) { const n = e.shadowRoot.elementFromPoint(x, y); if (!n || n === e) break; e = n; }
    return e;
  };
  const TEXTLESS = /^(button|submit|reset|checkbox|radio|range|color|file|image|hidden)$/;
  let select = null;
  // Points are fractions of the page size, so page zoom doesn't matter.
  const mainMedia = () => {
    const size = (e) => { const r = e.getBoundingClientRect(); return r.width * r.height; };
    const all = mediaElements().filter(hasSource).sort((a, b) => size(b) - size(a));
    return (document.fullscreenElement && all.find((e) => document.fullscreenElement.contains(e))) || all.find((e) => playing(e) && audible(e)) || all.find(playing) || all[0] || null;
  };
  const own = {
    target() {
      const e = focused();
      if (!e) return null;
      const r = e.getBoundingClientRect();
      const mid = (a, b, max) => (Math.max(a, 0) + Math.min(b, max)) / 2 / max;
      return { x: mid(r.left, r.right, innerWidth), y: mid(r.top, r.bottom, innerHeight), frame: isFrame(e) };
    },
    selectAt({ x, y }) {
      const e = deepest(x * innerWidth, y * innerHeight)?.closest('select');
      if (!e || e.disabled || e.multiple) return null;
      select = e;
      return { at: e.selectedIndex, items: [...e.options].map((o) => ({ label: o.label || o.text, off: o.disabled })) };
    },
    choose(i) {
      if (!select) return;
      select.selectedIndex = i;
      select.dispatchEvent(new Event('input', { bubbles: true }));
      select.dispatchEvent(new Event('change', { bubbles: true }));
    },
    editing({ x, y }) {
      let e = document.activeElement;
      for (;;) {
        let inner = null;
        try { inner = e?.shadowRoot?.activeElement || e?.contentDocument?.activeElement; } catch (_) {}
        if (!inner) break;
        e = inner;
      }
      if (!e || e.readOnly) return false;
      const r = e.getBoundingClientRect(), px = x * innerWidth, py = y * innerHeight;
      const near = e.ownerDocument !== document || (px >= r.left - 40 && px <= r.right + 40 && py >= r.top - 40 && py <= r.bottom + 40);
      return near && (e.isContentEditable || e.tagName === 'TEXTAREA' || (e.tagName === 'INPUT' && !TEXTLESS.test(e.type)));
    },
    reveal() { document.activeElement?.scrollIntoView({ block: 'center' }); },
    exitFullscreen() { return document.exitFullscreen(); },
    hasMedia() { return Boolean(anyMedia()); },
    // How good a match this frame's player is, and what it's doing.
    mediaInfo() {
      const e = mainMedia();
      if (!e) return null;
      const r = e.getBoundingClientRect(), area = Math.max(0, r.width) * Math.max(0, r.height);
      return { video: e.tagName === 'VIDEO' && area > 20000, paused: e.paused, time: e.currentTime, length: e.duration, volume: e.muted ? 0 : e.volume, full: Boolean(document.fullscreenElement),
        score: area + (playing(e) ? 1e8 : 0) + (playing(e) && audible(e) ? 1e8 : 0) + (document.fullscreenElement ? 1e9 : 0) };
    },
    async media({ cmd, arg }) {
      const e = mainMedia();
      if (!e) return null;
      if (cmd === 'toggle') invoke(e, e.paused ? 'play' : 'pause');
      if (cmd === 'seek') { const end = Number.isFinite(e.duration) ? e.duration - 0.5 : Infinity; e.currentTime = Math.max(0, Math.min(end, e.currentTime + arg)); }
      if (cmd === 'volume') { if (arg > 0) e.muted = false; e.volume = Math.max(0, Math.min(1, Math.round((e.volume + arg) * 20) / 20)); }
      if (cmd === 'next' || cmd === 'previous') return { ...own.mediaInfo(), did: skip(cmd) };
      if (cmd === 'captions') {
        const b = document.querySelector('.ytp-subtitles-button, [aria-label*="subtitle" i], [aria-label*="caption" i]');
        if (b) { b.click(); return { did: true }; }
        const t = [...e.textTracks].filter((x) => /subtitles|captions/.test(x.kind));
        if (!t.length) return { did: false };
        const on = t.some((x) => x.mode === 'showing');
        t.forEach((x, i) => { x.mode = !on && !i ? 'showing' : 'disabled'; });
        return { did: true };
      }
      if (cmd === 'fullscreen') {
        // The site's own button keeps its captions and menus. Otherwise the video goes full screen by itself.
        const b = document.querySelector('.ytp-fullscreen-button, [data-a-target="player-fullscreen-button"], button[aria-label*="full screen" i], button[aria-label*="fullscreen" i], button[title*="full screen" i], button[title*="fullscreen" i]');
        if (b) { b.click(); await new Promise((r) => setTimeout(r, 250)); }
        if (!document.fullscreenElement) await e.requestFullscreen().catch(() => {});
        return { did: Boolean(document.fullscreenElement) };
      }
      await new Promise((r) => setTimeout(r, 30));
      return own.mediaInfo();
    },
    move: api.move, activate: api.activate, clear: api.clear, mediaToggle: api.mediaToggle
  };
  ipcRenderer.on('pad', async (_e, id, method, arg) => {
    let value = null;
    try { value = await own[method](arg); } catch (_) {}
    ipcRenderer.send('pad-reply', id, value ?? null);
  });
})();
