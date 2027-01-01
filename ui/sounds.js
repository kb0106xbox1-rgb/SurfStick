'use strict';
// Soft clicks while moving around, made on the spot so no sound files are needed.
const Sounds = (() => {
  let ctx = null, rest = 0;
  // start and end pitch, seconds, loudness
  const kinds = { move: [620, 540, 0.035, 0.05], select: [520, 880, 0.09, 0.08], open: [420, 700, 0.11, 0.07], back: [600, 360, 0.09, 0.07] };
  const played = []; // the last few, for the tests
  function play(kind, soft = 1) {
    const level = setting('sounds');
    if (!level) return;
    played.push(kind); if (played.length > 30) played.shift();
    try {
      ctx ||= new AudioContext({ latencyHint: 'interactive' });
      if (ctx.state === 'suspended') ctx.resume();
      const [from, to, long, loud] = kinds[kind], t = ctx.currentTime + 0.002, o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + long);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(loud * soft * (level === 'loud' ? 3 : 1), t + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t + long);
      o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + long + 0.01);
      // An open sound line can keep the PC from going to sleep, so it's let go when nothing is pressed.
      clearTimeout(rest); rest = setTimeout(() => ctx.suspend(), 2000);
    } catch { /* no sound device */ }
  }
  // Nothing should click over a film or while steering the cursor on a web page.
  const quiet = () => Player.state.open || (App.mode === 'web' && !App.layers.length && App.modes.web.pointing);
  const spot = () => { const f = [...document.querySelectorAll('.focus')].filter((e) => e.getClientRects().length).at(-1), r = f?.getBoundingClientRect(); return f ? `${r.left | 0} ${r.top | 0} ${f.textContent}` : ''; };
  return {
    play,
    around(action, repeat, run) {
      if (!setting('sounds') || quiet()) return run();
      const moves = ['up', 'down', 'left', 'right', 'lb', 'rb', 'lt', 'rt'].includes(action), was = moves ? spot() : '';
      run();
      if (moves) { if (spot() !== was) play('move', repeat ? 0.5 : 1); } else if (!repeat) play(action === 'b' ? 'back' : action === 'a' ? 'select' : 'open');
    },
    get played() { return played; }, get state() { return ctx?.state; }
  };
})();
