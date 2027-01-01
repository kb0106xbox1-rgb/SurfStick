'use strict';
// On-screen keyboard. It edits its own text box, or types straight into a web page.
const Keyboard = (() => {
  const letters = ['1234567890', 'qwertyuiop', 'asdfghjkl-', 'zxcvbnm_./'];
  const symbols = ['1234567890', '!@#$%^&*()', '-_=+[]{}\\|', ';:\'"<>,.?/'];
  const bottom = [['shift', 'Shift', 2], ['sym', '#+=', 2], ['left', '◀', 1], ['space', 'Space', 4], ['right', '▶', 1],
    ['.com', '.com', 2], ['voice', 'Voice', 2], ['back', 'Delete', 2], ['enter', 'Enter', 2]];
  let row = 1, col = 0, shift = false, sym = false, text = '', caret = 0, opts = null, layer = null, tips = [];
  let all = false; // the whole text is selected: typing replaces it, moving the caret starts editing it

  const grid = () => [...(tips.length ? [tips.map((t, i) => [`tip${i}`, t.label, 1])] : []), ...(sym ? symbols : letters).map((r) => [...r].map((c) => {
    const k = shift && !sym ? c.toUpperCase() : c;
    return [k, k, 1];
  })), bottom];

  // Suggestions are an extra row above the keys, so the highlight shifts to stay on the same key.
  function suggest() {
    const had = tips.length > 0;
    tips = opts.suggest ? opts.suggest(all ? '' : text) : [];
    row = Math.max(0, row + (tips.length > 0) - had);
    col = Math.min(col, grid()[row].length - 1);
  }

  function draw() {
    suggest();
    $('#oskKeys').replaceChildren(...grid().map((keys, r) => {
      const line = el('div');
      keys.forEach(([id, label, w], c) => {
        const b = el('button', w > 1 ? `w${w}` : '', id === 'enter' ? opts.enter || 'Done' : label);
        if (id.startsWith('tip')) b.classList.add('sug');
        if ((id === 'shift' && shift) || (id === 'sym' && sym)) b.classList.add('lit');
        if (r === row && c === col) b.classList.add('focus');
        b.onmousedown = (e) => e.preventDefault(); // keep the web page's text field focused
        b.onclick = () => { row = r; col = c; hit(id); };
        line.append(b);
      });
      return line;
    }));
    if (!opts.page) {
      $('#oskText label').textContent = all ? `${opts.label}. Type to replace it, or press ${btn('LB')} / ${btn('RB')} to edit from the start / end.` : opts.label;
      const show = opts.secret ? '•'.repeat(text.length) : text;
      $('#oskText div').replaceChildren(...(all ? [el('mark', '', show)] : [show.slice(0, caret), el('i'), show.slice(caret)]));
      $('#oskText i')?.scrollIntoView({ block: 'nearest' });
    }
  }
  // ---------- voice ----------
  // Windows types what it hears into a hidden box, including corrections as it goes; that box stands in for the words at the caret.
  let listening = false, before = '', after = '';
  const ear = $('#voice');
  function rebase() { before = all ? '' : text.slice(0, caret); after = all ? '' : text.slice(caret); ear.value = ''; }
  ear.oninput = () => { if (!listening) return; all = false; text = before + ear.value + after; caret = before.length + ear.value.length; draw(); };
  function voice() {
    if (opts.secret) return toast('Passwords can\'t be spoken');
    if (opts.page) opts.page.focus?.(); else { listening = true; rebase(); ear.focus(); }
    toast('Starting voice typing. Speak when Windows shows its microphone.', 4000);
    pc.call('voice').catch(() => toast("Windows voice typing didn't start"));
  }

  function type(s) {
    if (opts.page) opts.page.type(s);
    else if (all) { all = false; text = s; caret = s.length; }
    else { text = text.slice(0, caret) + s + text.slice(caret); caret += s.length; }
  }
  function hit(id) {
    if (/^tip\d/.test(id)) { const t = tips[id.slice(3)]; close(); t.run(); App.refresh(); return; }
    if (id === 'voice') { voice(); return draw(); }
    if (id === 'shift') shift = !shift;
    else if (id === 'sym') sym = !sym;
    else if (id === 'enter') return finish();
    else if (['back', 'left', 'right'].includes(id)) {
      if (opts.page) opts.page.key({ back: 'Backspace', left: 'Left', right: 'Right' }[id]);
      else if (all) {
        all = false;
        if (id === 'back') text = '';
        caret = id === 'right' ? text.length : 0;
      } else if (id === 'back') { if (caret) { text = text.slice(0, caret - 1) + text.slice(caret); caret--; } }
      else caret = clamp(caret + (id === 'left' ? -1 : 1), 0, text.length);
    } else {
      type(id === 'space' ? ' ' : id);
      if (shift) shift = false;
    }
    if (listening) rebase();
    draw();
  }
  function close() {
    $('#osk').hidden = true;
    listening = false; ear.blur();
    opts.page?.closed?.();
    App.pop(layer);
  }
  function finish() {
    const { page, done } = opts;
    if (page) page.key('Return');
    close();
    if (!page) done(text);
    App.refresh();
  }
  function move(dr, dc) {
    const g = grid();
    if (dr) {
      // Keep roughly the same screen position when the rows have different key widths.
      const centre = (r, c) => {
        const total = g[r].reduce((n, k) => n + k[2], 0);
        return (g[r].slice(0, c).reduce((n, k) => n + k[2], 0) + g[r][c][2] / 2) / total;
      };
      const want = centre(row, col);
      row = (row + dr + g.length) % g.length;
      col = g[row].reduce((best, _k, c) => Math.abs(centre(row, c) - want) < Math.abs(centre(row, best) - want) ? c : best, 0);
    } else col = (col + dc + g[row].length) % g[row].length;
  }
  return {
    // {label, value, selectAll, caret, enter, secret, done(text)} or {page: {type, key, closed}}
    open(o) {
      opts = o; text = o.value || ''; caret = o.caret ?? text.length;
      all = !!o.selectAll && !!text; tips = []; row = 1; col = 0; shift = false; sym = false;
      $('#oskText').hidden = !!o.page;
      $('#osk').hidden = false;
      layer = {
        typing: true,
        press(a) {
          if (a === 'up') move(-1, 0);
          else if (a === 'down') move(1, 0);
          else if (a === 'left') move(0, -1);
          else if (a === 'right') move(0, 1);
          else if (a === 'a') return hit(grid()[row][col][0]);
          else if (a === 'b') return close();
          else if (a === 'menu') return finish();
          else if (a === 'x') return hit('back');
          else if (a === 'y') return hit('space');
          else if (a === 'lb') return hit('left');
          else if (a === 'rb') return hit('right');
          else if (a === 'lt') return hit('shift');
          else if (a === 'rt') return hit('sym');
          else if (a === 'rs') return hit('voice');
          draw();
        },
        // A real keyboard works here too.
        key(e) {
          if (e.key === 'Enter') finish();
          else if (e.key === 'Escape') close();
          else if (e.key === 'Backspace') hit('back');
          else if (e.key === 'ArrowLeft') hit('left');
          else if (e.key === 'ArrowRight') hit('right');
          else if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) { type(e.key); if (listening) rebase(); draw(); }
        },
        hints: () => [['A', 'Type'], ['X', 'Delete'], ['Y', 'Space'], ['LT', 'Shift'], ['RT', 'Symbols'], ['R3', 'Voice'], ['Menu', opts.enter || 'Done'], ['B', 'Close']]
      };
      App.push(layer);
      draw();
    }
  };
})();
