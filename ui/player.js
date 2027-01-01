'use strict';
// The video and music player, made for a controller.
const Player = (() => {
  let list = [], at = 0, kind = 'video', media = null, layer = null, idle, cues = [], subs = [], subAt = -1, sub = 0, checked = false, broken = '';
  const box = $('#viewer');
  const opt = () => (App.settings.player ||= {});
  const item = () => list[at];
  const clock = (s) => {
    if (!Number.isFinite(s)) return '–';
    s = Math.max(0, Math.floor(s));
    const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
  };

  // ---------- where each long file was left ----------
  function note() {
    if (!media || !item() || !(media.duration > 300)) return;
    const all = (App.settings.resume || []).filter((r) => r.path !== item().path), t = Math.floor(media.currentTime);
    if (t > 30 && t < media.duration * 0.96) all.unshift({ path: item().path, t, d: Math.floor(media.duration) });
    App.settings.resume = all.slice(0, 60);
    App.save();
  }

  // ---------- subtitles ----------
  const stamp = (t) => { const p = t.replace(',', '.').split(':').map(Number); return p.reduce((n, x) => n * 60 + x, 0); };
  function parse(text) {
    const out = [];
    for (const block of text.replace(/\r/g, '').split(/\n{2,}/)) {
      const m = block.match(/((?:\d+:)?\d+:\d+[.,]\d+)\s*-->\s*((?:\d+:)?\d+:\d+[.,]\d+)[^\n]*\n([\s\S]+)/);
      if (m) out.push({ from: stamp(m[1]), to: stamp(m[2]), text: m[3].replace(/<[^>]+>|\{\\[^}]*\}/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim() });
    }
    return out;
  }
  function pickSubs(i) { subAt = i; cues = i >= 0 ? parse(subs[i].text) : []; drawSubs(); }
  function drawSubs() {
    const t = media?.currentTime ?? 0, now = cues.filter((c) => t >= c.from && t < c.to).map((c) => c.text).join('\n'), s = box.querySelector('.subs');
    if (s && s.textContent !== now) s.textContent = now;
  }

  // ---------- picture ----------
  function wake() {
    clearTimeout(idle);
    document.body.classList.remove('watching');
    if (layer && kind === 'video' && media && !media.paused) idle = setTimeout(() => { if (layer && App.target === layer) document.body.classList.add('watching'); }, 3500);
  }
  function drawBar() {
    const hud = box.querySelector('.hud');
    if (!hud || !media) return;
    hud.querySelector('i').style.width = `${media.duration ? clamp(media.currentTime / media.duration, 0, 1) * 100 : 0}%`;
    hud.querySelector('.time').textContent = broken || `${media.paused ? 'Paused  ' : ''}${clock(media.currentTime)} / ${clock(media.duration)}${media.playbackRate !== 1 ? `  ${media.playbackRate}×` : ''}`;
  }
  function build() {
    const hud = el('div', 'hud'), bar = el('div', 'bar'), line = el('div');
    bar.append(el('i'));
    line.append(el('b', '', item().name), el('span', '', list.length > 1 ? `${at + 1} of ${list.length}` : ''), el('span', 'time'));
    hud.append(line, bar);
    const art = el('div', 'cover');
    art.innerHTML = '<svg viewBox="0 0 24 24"><path d="M9 3h11v13a3 3 0 1 1-2-2.800V7h-7v11a3 3 0 1 1-2-2.800z"/></svg>';
    box.replaceChildren(...(kind === 'video' ? [media] : [art]), el('div', 'subs'), hud);
    box.classList.add('film');
    bar.onclick = (e) => { if (media.duration) { media.currentTime = e.offsetX / bar.clientWidth * media.duration; wake(); } };
    drawBar();
  }
  async function load(i, play = true) {
    note();
    at = i; checked = false; broken = ''; cues = []; subs = []; subAt = -1;
    const mine = ++sub, e = item(), old = media, volume = App.settings.volume ?? 1;
    if (old) { old.onerror = null; old.pause(); old.removeAttribute('src'); old.load(); }
    const m = media = el(kind === 'video' ? 'video' : 'audio');
    m.volume = volume;
    m.onloadedmetadata = () => {
      const r = (App.settings.resume || []).find((x) => x.path === e.path);
      if (r && r.t < m.duration) { m.currentTime = r.t; toast(`Continuing from ${clock(r.t)}. Press ${btn('X')} to start over.`); }
      drawBar();
    };
    m.ontimeupdate = () => {
      drawBar(); drawSubs();
      if (!checked && m.currentTime > 4 && !m.paused && m.webkitAudioDecodedByteCount === 0) { checked = true; if (kind === 'video') toast(`No sound? SurfStick may not know this file's sound type. Press ${btn('Y')} to use your default app.`, 7000); }
    };
    m.onplay = m.onpause = () => { drawBar(); wake(); App.refresh(); };
    m.onended = () => step(1, true);
    m.onerror = () => {
      if (mine !== sub) return;
      broken = `SurfStick can't play this file. Press ${btn('Y')} to open it in your default app.`;
      if (layer) drawBar(); else toast(`SurfStick can't play ${e.name}`);
      document.body.classList.remove('watching'); clearTimeout(idle);
    };
    if (layer) build();
    try { m.src = await pc.call('fileUrl', e.path); } catch (err) { return toast(err.message); }
    if (mine !== sub) return;
    if (play) m.play().catch(() => {});
    if (kind === 'video') {
      const found = await pc.call('subtitles', e.path).catch(() => []);
      if (mine !== sub) return;
      subs = found;
      if (subs.length && opt().subs !== false) pickSubs(0);
    }
    App.refresh();
  }
  function step(d, auto) {
    const { repeat, shuffle } = opt();
    if (auto && repeat === 'one') { media.currentTime = 0; return media.play().catch(() => {}); }
    if (shuffle && list.length > 1) { let n; do n = Math.floor(Math.random() * list.length); while (n === at); return load(n); }
    if (auto && at + d >= list.length && repeat !== 'all') { if (media) { media.currentTime = 0; media.pause(); } note(); return wake(); }
    return load((at + d + list.length) % list.length);
  }
  const toggle = () => media && (media.paused ? media.play().catch(() => {}) : media.pause());
  function seek(s) { if (media?.duration) { media.currentTime = clamp(media.currentTime + s, 0, media.duration - 0.1); drawBar(); drawSubs(); } }

  function stop() {
    note();
    sub++;
    if (media) { media.onerror = null; media.pause(); media.removeAttribute('src'); media.load(); }
    media = null;
    hide();
  }
  function hide() {
    clearTimeout(idle);
    document.body.classList.remove('watching');
    box.hidden = true; box.classList.remove('film'); box.replaceChildren();
    if (layer) App.pop(layer);
    layer = null;
  }
  function menu() {
    const o = opt(), set = (k, v, say) => () => { o[k] = v; App.save(); toast(say); };
    const nextRepeat = { undefined: 'all', off: 'all', all: 'one', one: 'off' }[o.repeat], words = { off: 'off', all: 'everything here', one: 'this one' };
    openMenu(item().name, [
      { label: 'Start over', run: () => { media.currentTime = 0; media.play().catch(() => {}); } },
      ...(subs.length ? [{ label: subAt < 0 ? 'Subtitles: off' : `Subtitles: ${subs[subAt].name}`, run: () => openMenu('Subtitles', [
        { label: 'Off', run: () => { pickSubs(-1); o.subs = false; App.save(); } },
        ...subs.map((s, i) => ({ label: s.name, run: () => { pickSubs(i); o.subs = true; App.save(); } }))], '', subAt + 1) }] : []),
      { label: `Speed: ${media.playbackRate}×`, run: () => openMenu('Speed', [0.5, 0.75, 1, 1.25, 1.5, 2].map((r) => ({ label: `${r}×`, run: () => { media.playbackRate = r; drawBar(); } })), '', [0.5, 0.75, 1, 1.25, 1.5, 2].indexOf(media.playbackRate)) },
      { label: `Repeat: ${words[o.repeat || 'off']}`, run: set('repeat', nextRepeat, `Repeat ${words[nextRepeat]}`) },
      { label: `Shuffle: ${o.shuffle ? 'on' : 'off'}`, run: set('shuffle', !o.shuffle, `Shuffle ${o.shuffle ? 'off' : 'on'}`) },
      ...(kind === 'audio' ? [{ label: 'Keep playing in the background', run: () => { hide(); toast('Still playing. Press Menu to control it.'); } }] : []),
      { label: 'Open in default app', run: external }
    ], `${clock(media.currentTime)} of ${clock(media.duration)}`);
  }
  const external = () => { const p = item().path; stop(); return Files.external(p); };

  function open() {
    layer = {
      press(a, repeat) {
        wake();
        if (!media) return;
        if (a === 'b') return stop();
        if (a === 'a') return toggle();
        if (a === 'x') return repeat || menu();
        if (a === 'y') return external();
        if (a === 'menu') return repeat || appMenu();
        if (repeat && (a === 'lb' || a === 'rb')) return;
        if (a === 'lb') return media.currentTime > 5 ? seek(-1e9) : step(-1);
        if (a === 'rb') return step(1);
        if (a === 'lt') return seek(-60);
        if (a === 'rt') return seek(60);
        if (a === 'left') return seek(repeat ? -20 : -10);
        if (a === 'right') return seek(repeat ? 20 : 10);
        if (a === 'up' || a === 'down') {
          media.volume = clamp(Math.round((media.volume + (a === 'up' ? 0.05 : -0.05)) * 100) / 100, 0, 1);
          App.settings.volume = media.volume; App.save();
          toast(`Volume ${Math.round(media.volume * 100)}%`, 900);
        }
      },
      hints: () => [['A', media?.paused ? 'Play' : 'Pause'], ['◀▶', 'Skip 10 s'], ['LT', 'Back 1 min'], ['RT', 'On 1 min'], ['▲▼', 'Volume'], ...(list.length > 1 ? [['LB', 'Previous'], ['RB', 'Next']] : []), ['X', 'Options'], ['Y', 'Default app'], ['B', 'Close']]
    };
    box.hidden = false;
    App.push(layer);
  }
  return {
    async open(entry, what, siblings) {
      if (media) stop();
      kind = what; list = siblings; at = Math.max(0, list.findIndex((x) => x.path === entry.path));
      open();
      await load(at);
      wake();
    },
    // For the app menu while music plays in the background.
    get background() { return media && !layer ? item() : null; },
    backgroundMenu() {
      openMenu(item().name, [{ label: media.paused ? 'Play' : 'Pause', run: toggle }, ...(list.length > 1 ? [{ label: 'Next', run: () => step(1) }, { label: 'Previous', run: () => step(-1) }] : []),
        { label: 'Open player', run: () => { open(); build(); wake(); } }, { label: 'Stop', bad: true, run: stop }]);
    },
    // Website videos shouldn't play over background music.
    hush() { if (media && !layer && !media.paused) media.pause(); },
    close() { if (media) stop(); },
    get state() { return { media, list, at, kind, subs, subAt, open: !!layer }; }
  };
})();
