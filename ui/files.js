'use strict';
const Files = (() => {
  const ROW = 60, TILE_W = 190, TILE_H = 172, GAP = 14;
  const kinds = {
    image: /\.(png|jpe?g|gif|webp|bmp|svg|avif|ico)$/i,
    video: /\.(mp4|webm|mkv|mov|m4v)$/i,
    audio: /\.(mp3|wav|flac|ogg|m4a|aac|opus)$/i,
    archive: /\.(zip|7z|rar|tar|tgz|tar\.(gz|bz2|xz|zst))$/i,
    app: /\.(exe|lnk|msi|bat|cmd|url)$/i,
    text: /\.(txt|md|log|json|ini|cfg|xml|csv|ya?ml|toml)$/i
  };
  const kindOf = (e) => e.isDir ? 'dir' : Object.keys(kinds).find((k) => kinds[k].test(e.name)) || 'file';
  const icons = {
    dir: 'M2 5h7l2 2h11v13H2z', file: 'M5 2h9l5 5v15H5z', text: 'M5 2h14v20H5zM8 7v2h8V7zm0 4v2h8v-2zm0 4v2h5v-2z',
    app: 'M3 4h18v16H3zm2 5v9h14V9z',
    archive: 'M5 2h14v20H5zM11 3v2h2V3zm0 4v2h2V7zm0 4v2h2v-2zm-1 4v4h4v-4z',
    image: 'M2 4h20v16H2zm3 13h14l-5-7-3 4-2-2z', video: 'M2 4h20v16H2zm8 4v8l6-4z',
    audio: 'M9 3h11v13a3 3 0 1 1-2-2.800V7h-7v11a3 3 0 1 1-2-2.800z'
  };
  const hiddenName = /^(\.|\$|ntuser|desktop\.ini$|thumbs\.db$|system volume information$|appdata$|pagefile\.sys$|swapfile\.sys$|hiberfil\.sys$|dumpstack)/i;
  let places = [], dir = null, all = [], entries = [], at = 0, top = 0, side = false, placeAt = 0, loads = 0, busy = '';
  const picked = new Set();
  let find = null; // {query, root, id, done} while search results are shown
  let clip = null; // {op: 'copy' | 'move', paths, carry}; carry: Y drops it in the folder being looked at
  const carrying = () => !!clip?.carry && !find && !busy;
  const backs = [], nexts = []; // folders visited, for back and forward

  const placeIcons = {
    Home: 'M12 3l9 8h-2.500v9h-5v-6h-3v6h-5v-9H3z', Desktop: 'M2 4h20v13h-8v2h3v2H7v-2h3v-2H2zm2 2v9h16V6z', Documents: icons.text,
    Downloads: 'M10 3h4v8h4l-6 6-6-6h4zM4 19h16v2H4z', Pictures: icons.image, Music: icons.audio, Videos: icons.video, drive: 'M3 7h18v10H3zm13 4v2h3v-2z',
    net: 'M9 2h6v6h-2v3h7v5h2v6h-6v-6h2v-3H6v3h2v6H2v-6h2v-5h7V8H9z', pin: 'M12 2l3 7 7 .600-5.300 4.700 1.700 7.200-6.400-4-6.400 4 1.700-7.200L2 9.600 9 9z'
  };
  const tiled = () => setting('fileView') === 'tiles';
  const inner = (k) => $('#rows')[k] - (k === 'clientWidth' ? 16 : 12); // without the padding
  const cols = () => tiled() ? Math.max(2, Math.floor((inner('clientWidth') + GAP) / (TILE_W + GAP))) : 1;
  const lines = () => Math.max(1, Math.floor(tiled() ? (inner('clientHeight') + GAP) / (TILE_H + GAP) : inner('clientHeight') / ROW));
  const rowCount = () => lines() * cols();

  // ---------- previews ----------
  const thumbs = new Map(); // path and date -> picture, or null when there is none
  const waiting = [];
  let loading = 0;
  function preview(e, art) {
    if (!['image', 'video', 'app'].includes(kindOf(e))) return;
    const key = `${e.path}|${e.mtime}`, have = thumbs.get(key);
    if (have) { const i = el('img'); i.decoding = 'sync'; i.alt = ''; i.src = have; return art.replaceChildren(i); }
    if (have === null || waiting.some((w) => w.key === key)) return;
    waiting.unshift({ key, path: e.path }); // what's on screen now comes first
    waiting.length = Math.min(waiting.length, 80);
    nextPreview();
  }
  async function nextPreview() {
    if (loading >= 4 || !waiting.length) return;
    loading++;
    const w = waiting.shift();
    thumbs.set(w.key, null);
    thumbs.set(w.key, await pc.call('thumb', w.path).catch(() => null));
    if (thumbs.size > 400) thumbs.delete(thumbs.keys().next().value);
    loading--;
    if (thumbs.get(w.key) && App.mode === 'files') drawSoon();
    nextPreview();
  }
  let soon = 0;
  const drawSoon = () => { soon ||= setTimeout(() => { soon = 0; draw(); }, 60); };
  const current = () => entries[at];
  const chosen = () => picked.size ? [...picked] : current() ? [current().path] : [];

  function arrange(keep) {
    const { sort = 'name', showHidden } = App.settings;
    const by = {
      name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
      date: (a, b) => b.mtime - a.mtime, size: (a, b) => b.size - a.size
    }[sort];
    entries = all.filter((e) => showHidden || !hiddenName.test(e.name)).sort((a, b) => b.isDir - a.isDir || by(a, b));
    const i = keep ? entries.findIndex((e) => e.path.toLowerCase() === keep.toLowerCase()) : -1;
    at = i >= 0 ? i : clamp(at, 0, Math.max(0, entries.length - 1));
  }

  let opening = null; // a folder on a drive that's still starting up
  async function go(path, keep, trail) {
    const mine = ++loads;
    if (find) pc.call('stopSearch');
    try {
      const drive = places.find((p) => p.drive && path.toUpperCase().startsWith(p.path));
      if (drive && drive.state !== 'ok') {
        checkDrives(); // it may be ready by now
        if (drive.state === 'starting') {
          opening = { path, keep, mine };
          toast(`${drive.label.replace(':', '')} is getting ready. It will open by itself`);
          return dir ? draw() : go(places[0].path).then(() => { opening = { path, keep, mine: loads }; });
        }
        throw new Error(drive.state === 'stuck' ? `${drive.label} isn't responding` : `Windows can't read ${drive.label} It may be empty, damaged or need formatting`);
      }
      const r = await pc.call('list', path);
      if (mine !== loads) return; // a newer folder was opened meanwhile
      if (!dir || dir.path !== r.path || find) { picked.clear(); at = 0; top = 0; }
      if (dir && !same(dir.path, r.path)) {
        if (trail) { trail.from.pop(); trail.to.push(dir.path); } else { backs.push(dir.path); nexts.length = 0; if (backs.length > 100) backs.shift(); }
        anchor = null;
      }
      find = null; dir = r; all = r.entries;
      for (const p of picked) if (!all.some((e) => e.path === p)) picked.delete(p);
      arrange(keep);
      if (keep) moveTo(at); // or it could be below the edge of the screen
      if (App.settings.lastFolder !== r.path) { App.settings.lastFolder = r.path; if (App.settings.startFolder === 'last') App.save(); }
      const match = places.findIndex((p) => p.path.toLowerCase() === path.toLowerCase());
      if (match >= 0) placeAt = match;
    } catch (e) {
      if (mine === loads && Network.is(path) && App.mode === 'files') Network.problem(path, e.message);
      else if (mine === loads) toast(`Can't open this folder: ${e.message}`);
    }
    draw();
    App.refresh();
  }
  const travel = (from, to) => { if (from.length) go(from.at(-1), dir.path, { from, to }); };
  const reload = (keep) => find ? search(find.query, keep || current()?.path) : go(dir.path, keep || current()?.path);

  // ---------- search ----------
  let searches = 0, keepPath = null;
  function search(query, keep) {
    loads++;
    find = { query, root: dir.path, id: ++searches, done: false };
    all = []; entries = []; at = 0; top = 0; keepPath = keep || null;
    picked.clear();
    pc.call('search', find.id, find.root, query, !!App.settings.showHidden, hiddenName.source).catch((e) => toast(e.message));
    draw();
    App.refresh();
  }
  pc.on('found', (r) => {
    if (!find || r.id !== find.id) return;
    const stay = keepPath || (at > 0 ? current()?.path : null);
    all.push(...r.entries);
    find.done = r.done; find.capped = r.capped;
    arrange(stay);
    if (r.done) keepPath = null;
    moveTo(at);
    if (App.mode === 'files') draw();
    App.refresh();
  });
  const askSearch = () => Keyboard.open({
    label: `Search in ${dir.path}`, value: find?.query || '', selectAll: true, enter: 'Search', done: (v) => { if (v.trim()) search(v.trim()); }
  });

  // ---------- progress ----------
  let started = 0;
  pc.on('job', (j) => {
    const box = $('#job'), was = box.hidden;
    box.hidden = !j;
    if (j) {
      if (was) started = performance.now();
      const secs = (performance.now() - started) / 1000, speed = secs > 0.5 ? j.got / secs : 0;
      box.children[0].textContent = `${j.op}${j.name ? ` ${j.name}` : ''}`;
      box.children[1].textContent = !j.total ? 'Getting ready…' : [`${Math.floor(j.got / j.total * 100)}%`, `${bytes(j.got)} of ${bytes(j.total)}`,
        speed ? `${bytes(speed)}/s` : '', speed ? `${Downloads.time((j.total - j.got) / speed)} left` : ''].filter(Boolean).join(', ');
      box.children[2].replaceChildren(Downloads.bar(j));
    }
    if (was !== box.hidden && App.mode === 'files' && dir) { moveTo(at); draw(); }
  });
  async function extract(path) {
    const r = await work('Extracting…', 'extracted', 'extract', path);
    if (r?.dest && !find && dir.path === path.slice(0, path.lastIndexOf('\\')).replace(/^(.:)$/, '$1\\')) await go(dir.path, r.dest);
  }

  function draw() {
    $('#places').replaceChildren(...places.map((p, i) => {
      const b = el('button', p.path === dir?.path ? 'here' : '');
      b.innerHTML = `<svg viewBox="0 0 24 24"><path fill-rule="evenodd" d="${placeIcons[p.drive ? 'drive' : p.pin ? 'pin' : p.net || p.run ? 'net' : p.label]}"/></svg>`;
      b.append(el('span', '', p.label));
      if (p.drive) b.append(el('small', '', p.state === 'ok' ? `${bytes(p.free)} free of ${bytes(p.total)}` : p.state === 'starting' ? 'Getting ready…' : p.state === 'stuck' ? 'Not responding' : "Can't be read"));
      if (side && i === placeAt) b.classList.add('focus');
      b.onclick = () => { if (p.run) return p.run(); side = false; go(p.path); };
      if (!p.run && (!p.drive || p.state === 'ok')) landing(b, p.path);
      b.oncontextmenu = () => { side = true; placeAt = i; draw(); placeMenu(p); };
      return b;
    }));
    if (side) $('#places .focus')?.scrollIntoView({ block: 'nearest' });
    if (!dir) return;
    $('#folderName').textContent = find ? `Results for "${find.query}"` : dir.path.split('\\').filter(Boolean).pop();
    if (find) $('#folderPath').textContent = `In ${dir.path}`; else crumbs();
    $('#status').textContent = (find && !find.done ? 'Searching…  ' : '') + (carrying() ? `${clip.op === 'move' ? 'Moving' : 'Copying'} ${plural(clip.paths)}` : picked.size ? `${picked.size} selected` : `${entries.length} item${entries.length === 1 ? '' : 's'}${find?.capped ? ', showing the first 1,000' : ''}`);
    const c = cols(), n = rowCount();
    $('#rows').classList.toggle('grid', tiled());
    $('#rows').style.setProperty('--cols', c);
    $('#rows').style.setProperty('--lines', lines());
    top = clamp(Math.floor(top / c) * c, 0, Math.max(0, Math.ceil(entries.length / c) * c - n));
    // Only the rows on screen exist, so huge folders stay fast.
    $('#rows').replaceChildren(...entries.slice(top, top + n).map((e, k) => {
      const i = top + k, kind = kindOf(e);
      const b = el('button', `row ${kind}`);
      const art = el('div', 'art');
      art.innerHTML = `<svg viewBox="0 0 24 24"><path fill-rule="evenodd" d="${icons[kind]}"/></svg>`;
      preview(e, art);
      b.append(art, el('span', '', e.name), el('span', 'size', e.isDir ? (tiled() ? 'Folder' : '') : bytes(e.size)),
        el('span', 'date', e.mtime ? new Date(e.mtime).toLocaleDateString(undefined, { dateStyle: 'medium' }) : ''));
      if (find) {
        const where = e.path.slice(dir.path.length, -e.name.length).replace(/^\\|\\$/g, '');
        if (where) b.children[1].append(el('small', '', where));
        if (where && tiled()) b.children[2].textContent = where;
      }
      b.classList.toggle('picked', picked.has(e.path));
      b.classList.toggle('cut', clip?.op === 'move' && clip.paths.includes(e.path));
      if (!side && i === at) b.classList.add('focus');
      b.onclick = (ev) => {
        const again = !side && at === i;
        side = false; at = i;
        if (ev.ctrlKey) { toggle(e.path); anchor = e.path; draw(); }
        else if (ev.shiftKey) { const from = Math.max(0, entries.findIndex((x) => x.path === anchor)); picked.clear(); entries.slice(Math.min(from, i), Math.max(from, i) + 1).forEach((x) => picked.add(x.path)); draw(); }
        else { picked.clear(); anchor = e.path; if (again) open(e); else draw(); }
        App.refresh();
      };
      b.draggable = true;
      b.ondragstart = (ev) => { dragged = picked.has(e.path) ? [...picked] : [e.path]; ev.dataTransfer.setData(DRAG, '1'); ev.dataTransfer.effectAllowed = 'copyMove'; };
      if (e.isDir) landing(b, e.path);
      b.oncontextmenu = () => { side = false; at = i; draw(); menu(); };
      return b;
    }));
    if (!entries.length) $('#rows').append(el('p', 'empty', !find ? `Nothing here yet. Press ${carrying() ? `${btn('Y')} to put it here` : `${btn('X')} to make a folder or paste`}.` : find.done ? 'No files or folders match. Press R3 to search again.' : 'Searching…'));
  }
  const toggle = (p) => { if (!picked.delete(p)) picked.add(p); };
  let anchor = null; // where a Shift+click selection starts

  // ---------- mouse: dragging, and the path as buttons ----------
  const DRAG = 'application/x-surfstick'; // so things dragged in from other apps are never mistaken for ours
  let dragged = [];
  // Like File Explorer: moves on the same drive, copies to another one. Ctrl always copies, Shift always moves.
  const dragOp = (ev, to) => ev.ctrlKey ? 'copy' : ev.shiftKey || dragged[0].slice(0, 3).toLowerCase() === to.slice(0, 3).toLowerCase() ? 'move' : 'copy';
  function landing(b, to) {
    const fits = (ev) => !busy && ev.dataTransfer.types.includes(DRAG) && dragged.length && !dragged.some((p) => same(p, to) || `${to.toLowerCase()}\\`.startsWith(`${p.toLowerCase()}\\`));
    b.ondragover = (ev) => { if (!fits(ev)) return; ev.preventDefault(); ev.dataTransfer.dropEffect = dragOp(ev, to); b.classList.add('drop'); };
    b.ondragleave = () => b.classList.remove('drop');
    b.ondrop = (ev) => { b.classList.remove('drop'); if (!fits(ev)) return; ev.preventDefault(); const paths = dragged, op = dragOp(ev, to); dragged = []; put(op, paths, to); };
  }
  function crumbs() {
    const net = Network.is(dir.path), parts = dir.path.replace(/^\\\\/, '').split('\\').filter(Boolean), box = $('#folderPath');
    box.replaceChildren();
    parts.forEach((name, i) => {
      if (i) box.append('\\');
      if (net && !i) return box.append(`\\\\${name}`); // a computer's name alone isn't a folder
      const to = net ? `\\\\${parts.slice(0, i + 1).join('\\')}` : i ? parts.slice(0, i + 1).join('\\') : `${name}\\`, b = el('button', '', name);
      b.onclick = () => { side = false; go(to, dir.path); };
      landing(b, to);
      box.append(b);
    });
    if (!net && parts.length === 1) box.append('\\');
  }
  function moveTo(i) {
    at = clamp(i, 0, Math.max(0, entries.length - 1));
    const c = cols(), line = Math.floor(at / c);
    if (at < top) top = line * c;
    if (at >= top + rowCount()) top = (line - lines() + 1) * c;
  }

  // Files opened here show up on the home screen.
  function note(path) {
    App.settings.recentFiles = [path, ...(App.settings.recentFiles || []).filter((p) => !same(p, path))].slice(0, 24);
    App.save();
  }
  function open(e) {
    const kind = kindOf(e);
    if (!['dir', 'app', 'archive'].includes(kind)) note(e.path);
    if (kind === 'dir') return go(e.path);
    if (kind === 'file' || kind === 'app') return external(e.path);
    if (kind === 'archive') return openMenu(e.name, [{ label: 'Extract here', run: () => extract(e.path) }, { label: 'Open in default app', run: () => external(e.path) }], bytes(e.size));
    Viewer.open(e, kind, entries.filter((x) => kindOf(x) === kind));
  }
  const external = (p) => { toast('Opening…', 1500); return pc.call('open', p).catch((e) => toast(`Couldn't open it: ${e.message}`)); };

  // ---------- undo ----------
  const undos = []; // newest last: {label, run}
  const nameOf = (p) => p.split('\\').filter(Boolean).pop();
  const folderOf = (p) => p.slice(0, p.lastIndexOf('\\')).replace(/^(.:)$/, '$1\\');
  function canUndo(label, run) { undos.push({ label, run }); if (undos.length > 20) undos.shift(); }
  // Undoing something that replaced files also brings the old files back.
  async function bringBack(replaced, since, run) {
    if (!replaced?.length) return run();
    const old = await pc.call('restore', replaced, since).catch(() => null);
    await run();
    if (old?.out.length) await pc.call('settle', old.out).catch((e) => toast(e.message, 6000));
    await reload();
    if (old?.out.length !== replaced.length) toast("The replaced files weren't all in the Recycle Bin any more, so some are still gone.", 8000);
  }
  function learn(name, out, since, replaced) {
    if (!out?.length || Network.is(out[0].to || out[0].from)) return false; // no Recycle Bin there
    const what = out.length === 1 ? `"${nameOf(out[0].from)}"` : `${out.length} items`, made = out.map((o) => o.to);
    const bin = () => work('Undoing…', 'moved to the Recycle Bin', 'trash', made);
    if (name === 'trash') canUndo(`deleting ${what}`, async () => { const r = await work('Restoring…', 'restored', 'restore', out.map((o) => o.from), since); if (r?.out?.length) await go(folderOf(r.out[0].to), r.out[0].to); });
    else if (name === 'move') canUndo(`moving ${what}`, () => bringBack(replaced, since, async () => { const r = await work('Moving back…', 'moved back', 'putBack', out); if (r?.out?.length) await go(folderOf(r.out[0].to), r.out[0].to); }));
    else if (name === 'copy') canUndo(`copying ${what}`, () => bringBack(replaced, since, bin));
    else if (name === 'extract') canUndo(`extracting ${what}`, bin);
    else if (name === 'zip') canUndo(`making ${what}`, bin);
    else return false;
    return true;
  }
  function undo() {
    if (busy) return toast('Wait for the current task to finish.');
    const u = undos.at(-1);
    if (!u) return toast('Nothing to undo');
    openMenu(`Undo ${u.label}?`, [{ label: 'Undo', run: () => { undos.splice(undos.indexOf(u), 1); undoing = true; return Promise.resolve(u.run()).finally(() => { undoing = false; }); } }, { label: 'Keep it' }]);
  }
  let undoing = false;

  async function work(label, past, name, ...args) {
    if (busy) return toast('Wait for the current task to finish.');
    busy = label; draw();
    let r = null;
    const since = Date.now();
    try {
      r = await pc.call(name, ...args);
      const back = !undoing && learn(name, r.out, since, r.replaced);
      toast(r.cancelled ? `Cancelled${r.done ? `. ${r.done} ${past} before that` : ''}` : r.failed.length ? `${r.done} ${past}, ${r.failed.length} failed\n${r.failed.slice(0, 3).join('\n')}` : `${r.done} ${past}${r.skipped ? `, ${r.skipped} skipped` : ''}${back && App.mode === 'files' && !App.layers.length ? `. Press ${btn('L3')} to undo` : ''}`, r.failed.length ? 8000 : 3500);
      picked.clear();
    } catch (e) { toast(e.message, 8000); }
    busy = '';
    const landed = ['copy', 'move'].includes(name) && r?.out[0]?.to;
    await reload(landed && !find && same(folderOf(landed), dir.path) ? landed : undefined);
    return r;
  }
  // Copies or moves into a folder, asking first if something there has the same name.
  async function put(op, paths, to, started) {
    if (busy) return toast('Wait for the current task to finish.');
    if (op === 'move' && paths.every((p) => same(folderOf(p), to))) return toast(`${paths.length === 1 ? "It's" : "They're"} already in this folder`);
    let taken;
    try { taken = await pc.call('clashes', paths, to); } catch (e) { return toast(e.message, 6000); }
    const run = (how) => { started?.(); return op === 'move' ? work('Moving…', 'moved', 'move', paths, to, how) : work('Copying…', 'copied', 'copy', paths, to, how); };
    if (!taken.length) return run('both');
    const files = taken.filter((x) => x.file).length, one = taken.length === 1;
    openMenu(one ? `"${taken[0].name}" is already there` : `${taken.length} items are already there`, [
      { label: 'Keep both', run: () => run('both') },
      ...(files && !Network.is(to) ? [{ label: files === 1 ? 'Replace the old file' : 'Replace the old files', bad: true, run: () => run('replace') }] : []),
      { label: one ? 'Skip it' : 'Skip them', run: () => run('skip') }, { label: 'Cancel' }
    ], files && !Network.is(to) ? `Replaced files go to the Recycle Bin.${files < taken.length ? ' Folders are always kept.' : ''}` : '');
  }
  const paste = () => { const c = clip; return put(c.op, c.paths, dir.path, () => { if (clip === c && (c.op === 'move' || c.carry)) clip = null; }); };
  function hold(op, paths, carry = false) {
    clip = { op, paths, carry };
    picked.clear(); draw(); App.refresh();
    toast(carry ? `Open the folder you want, then press ${btn('Y')} to ${op === 'move' ? 'move' : 'copy'} ${plural(paths)} there` : `${plural(paths)} ready to ${op === 'move' ? 'move' : 'paste'}`, carry ? 6000 : 3500);
  }
  const letGo = () => { clip = null; draw(); App.refresh(); toast('Nothing was moved or copied'); };
  function rename(old) {
    const name = old.split('\\').pop(), isDir = entries.find((x) => x.path === old)?.isDir, dot = name.lastIndexOf('.');
    Keyboard.open({
      label: 'New name', value: name, caret: !isDir && dot > 0 ? dot : name.length, enter: 'Rename',
      done: async (v) => {
        if (v === name) return;
        const now = old.slice(0, -name.length) + v;
        if (!await attempt('rename', old, v)) return;
        follow(old, now);
        canUndo(`renaming "${name}"`, async () => { if (dir.path !== folderOf(now)) await go(folderOf(now)); if (await attempt('rename', now, name)) { follow(now, old); toast(`Renamed back to ${name}`); } });
      }
    });
  }
  function make(call, label, value) {
    Keyboard.open({ label, value, caret: value.endsWith('.txt') ? value.length - 4 : value.length, enter: 'Create', done: async (v) => {
      const made = `${dir.path.replace(/\\$/, '')}\\${v}`;
      if (await attempt(call, dir.path, v) && !Network.is(made)) canUndo(`making "${v}"`, () => work('Undoing…', 'moved to the Recycle Bin', 'trash', [made]));
    } });
  }
  const newFolder = () => make('mkdir', 'Folder name', 'New folder');
  function remove(paths) {
    if (Network.is(paths[0])) return openMenu(`Delete ${plural(paths)} for good?`, [
      { label: 'Keep' }, { label: 'Delete for good', bad: true, run: () => work('Deleting…', 'deleted', 'deleteForGood', paths) }
    ], 'Network folders have no Recycle Bin, so this can\'t be undone.');
    openMenu(`Delete ${plural(paths)}?`, [
      { label: 'Keep' }, { label: 'Move to Recycle Bin', bad: true, run: () => work('Deleting…', 'moved to the Recycle Bin', 'trash', paths) }
    ], 'You can restore it from the Recycle Bin.');
  }
  const selectAll = () => { if (picked.size === entries.length) picked.clear(); else entries.forEach((x) => picked.add(x.path)); draw(); App.refresh(); };
  function zip(paths) {
    const into = folderOf(paths[0]), first = nameOf(paths[0]), isDir = entries.find((x) => x.path === paths[0])?.isDir, stem = isDir ? first : first.replace(/(?!^)\.[^.]+$/, '');
    Keyboard.open({ label: 'Name for the zip file', value: paths.length > 1 ? nameOf(into).replace(':', '') : stem, selectAll: true, enter: 'Make zip', done: async (v) => {
      const name = v.trim().replace(/\.zip$/i, '');
      if (!name || /[<>:"/\\|?*]/.test(name)) return toast('That name can\'t be used. Leave out < > : " / \\ | ? *');
      const r = await work('Zipping…', 'zip file made', 'zip', paths, into, `${name}.zip`);
      if (r?.dest && !find && dir.path === into) await go(into, r.dest);
    } });
  }
  const plural = (paths) => paths.length === 1 ? `"${paths[0].split('\\').filter(Boolean).pop()}"` : `${paths.length} items`;
  const attempt = async (name, ...args) => { try { await reload(await pc.call(name, ...args)); return true; } catch (e) { toast(e.message, 6000); return false; } };

  function menu() {
    const e = current(), paths = chosen(), items = [];
    if (carrying()) items.push({ label: `${clip.op === 'move' ? 'Move' : 'Copy'} ${plural(clip.paths)} here`, run: paste }, { label: clip.op === 'move' ? 'Stop moving' : 'Stop copying', run: letGo });
    if (busy) items.push({ label: `Cancel ${busy.replace('…', '').toLowerCase()}`, bad: true, run: () => pc.call('cancelJob') });
    if (paths.length) {
      if (!picked.size) items.push({ label: 'Open', run: () => open(e) });
      if (!picked.size && find) items.push({ label: 'Open its folder', run: () => go(e.path.slice(0, -e.name.length).replace(/(?<!:)\\$/, ''), e.path) });
      if (!picked.size && kindOf(e) === 'archive') items.push({ label: 'Extract here', run: () => extract(e.path) });
      if (!picked.size && kindOf(e) === 'image') items.push({ label: 'Use as background', run: () => setBackground(e.path) });
      if (!picked.size && kindOf(e) === 'app' && !Apps.hasFile(e.path)) items.push({ label: 'Add to Games page', run: () => Apps.addFile(e.path) });
      if (!picked.size && !e.isDir) items.push({ label: 'Open in default app', run: () => external(e.path) });
      items.push({ label: 'Copy', run: () => hold('copy', paths) },
        { label: 'Cut', run: () => hold('move', paths) },
        { label: 'Move to another folder', run: () => hold('move', paths, true) }, { label: 'Copy to another folder', run: () => hold('copy', paths, true) });
    }
    if (undos.length && !busy) items.push({ label: `Undo ${undos.at(-1).label}`, run: undo });
    if (clip && !clip.carry && !find) items.push({ label: `Paste ${plural(clip.paths)} here`, run: paste });
    if (paths.length === 1) items.push({ label: 'Rename', run: () => rename(paths[0]) });
    const folder = paths.length === 1 ? entries.find((x) => x.path === paths[0] && x.isDir)?.path : paths.length ? null : dir.path;
    const star = folder && favoriteItem(folder);
    if (star) items.push(star);
    if (folder) items.push({ label: "What's using space", run: () => Space.open(folder) });
    if (folder) items.push({ label: 'Find duplicates', run: () => Dupes.open(folder) });
    if (paths.length && !busy) items.push({ label: 'Make a zip file', run: () => zip(paths) });
    items.push({ label: 'Search this folder', run: askSearch });
    if (!find) items.push({ label: 'New folder', run: newFolder }, { label: 'New text file', run: () => make('newFile', 'File name', 'New file.txt') });
    if (paths.length) items.push({ label: 'Delete', bad: true, run: () => remove(paths) });
    const sort = App.settings.sort || 'name';
    const next = { name: 'date', date: 'size', size: 'name' }[sort];
    const change = (k, v) => () => { App.settings[k] = v; App.save(); arrange(current()?.path); moveTo(at); draw(); };
    items.push(
      { label: picked.size === entries.length && picked.size ? 'Select none' : 'Select all', run: selectAll },
      { label: `Sort by ${next} (now ${sort})`, run: change('sort', next) },
      { label: `${App.settings.showHidden ? 'Hide' : 'Show'} hidden items`, run: change('showHidden', !App.settings.showHidden) },
      { label: 'Refresh', run: () => find ? reload() : init() });
    const info = picked.size || !e ? '' : `${e.isDir ? 'Folder' : bytes(e.size)}${e.mtime ? `\nChanged ${new Date(e.mtime).toLocaleString()}` : ''}`;
    openMenu(paths.length ? plural(paths).replace(/^"|"$/g, '') : dir.path, items, info);
  }

  // ---------- sidebar: favorites, space and eject ----------
  let base = []; // the usual folders and the drives, without favorites
  const favorites = () => App.settings.favorites || [];
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  function build(list) {
    base = list;
    const pins = favorites().map((path) => ({ label: path.split('\\').filter(Boolean).pop(), path, pin: true })), i = list.findIndex((p) => p.drive);
    return [...(i < 0 ? [...list, ...pins] : [...list.slice(0, i), ...pins, ...list.slice(i)]), ...Network.places()];
  }
  function setFavorites(list, spot) {
    spot ??= places[placeAt]?.path;
    App.settings.favorites = list; App.save();
    places = build(base);
    const i = places.findIndex((p) => p.path === spot);
    placeAt = i >= 0 ? i : clamp(placeAt, 0, places.length - 1);
    draw();
  }
  const rebuild = () => { places = build(base); placeAt = clamp(placeAt, 0, places.length - 1); draw(); };
  function favoriteItem(path) {
    if (favorites().some((f) => same(f, path))) return { label: 'Remove from favorites', run: () => { setFavorites(favorites().filter((f) => !same(f, path))); toast('Removed from favorites'); } };
    if (places.some((p) => same(p.path, path))) return null; // already in the sidebar
    return { label: 'Add to favorites', run: () => { setFavorites([...favorites(), path]); toast('Added to favorites in the sidebar'); } };
  }
  // Favorites follow a folder that's renamed here.
  function follow(old, now) {
    const moved = favorites().map((f) => same(f, old) || f.toLowerCase().startsWith(`${old.toLowerCase()}\\`) ? now + f.slice(old.length) : f);
    if (moved.join('|') !== favorites().join('|')) setFavorites(moved);
  }
  function shift(path, by) {
    const list = [...favorites()], i = list.findIndex((f) => same(f, path)), to = i + by;
    [list[i], list[to]] = [list[to], list[i]];
    setFavorites(list, path);
  }
  function placeMenu(p) {
    if (p.run) return p.run();
    if (p.net) return openMenu(p.label, [{ label: 'Open', run: () => { side = false; go(p.path); } }, { label: 'Network folders', run: Network.open }], p.path);
    const items = [{ label: 'Open', run: () => { side = false; go(p.path); } }], i = favorites().findIndex((f) => same(f, p.path));
    if (!p.drive || p.state === 'ok') items.push({ label: "What's using space", run: () => Space.open(p.path) });
    if (p.usb) items.push({ label: 'Eject safely', run: () => ejectDrive(p) });
    if (p.pin) {
      if (i > 0) items.push({ label: 'Move up', run: () => shift(p.path, -1) });
      if (i < favorites().length - 1) items.push({ label: 'Move down', run: () => shift(p.path, 1) });
      items.push(favoriteItem(p.path));
    }
    openMenu(p.label, items, p.pin ? p.path : p.state === 'ok' ? `${bytes(p.free)} free of ${bytes(p.total)}` : '');
  }
  let ejecting = '';
  async function ejectDrive(p) {
    const on = (x) => x?.toUpperCase().startsWith(p.path), name = p.label.replace(':', '');
    if (busy) return toast('Wait for the current task to finish before ejecting.');
    if (ejecting) return toast('Still ejecting…');
    ejecting = p.path;
    waiting.length = 0;
    if (on(dir?.path)) await go(places[0].path); // or SurfStick itself could be what's using it
    toast(`Ejecting ${name}…`, 60000);
    try {
      await pc.call('eject', p.path[0]);
      if (clip?.paths.some(on)) clip = null;
      await checkDrives();
      toast(`You can unplug ${name} now`, 8000);
    } catch (e) { toast(e.message, 9000); }
    setTimeout(() => { ejecting = ''; }, 3000);
  }

  // ---------- drives coming and going ----------
  let checking = null, checkAgain = false;
  async function checkDrives() {
    if (!places.length) return; // still starting
    if (checking) { checkAgain = true; return; }
    checking = pc.call('places');
    const fresh = await checking.catch(() => null);
    checking = null;
    if (fresh) {
      const gone = places.filter((p) => p.drive && !fresh.some((f) => f.path === p.path));
      const added = fresh.filter((f) => f.drive && !places.some((p) => p.path === f.path));
      const spot = places[placeAt]?.path;
      places = build(fresh);
      placeAt = Math.max(0, places.findIndex((p) => p.path === spot));
      if (added.length) toast(`${added.map((d) => d.label.replace(':', '')).join(', ')} connected`);
      if (gone.some((d) => d.path !== ejecting)) toast(`${gone.map((d) => d.label.replace(':', '')).join(', ')} removed`);
      if (gone.some((d) => dir?.path.toUpperCase().startsWith(d.path))) await go(places[0].path);
      else if (App.mode === 'files') draw();
      // Open what was asked for, unless they've gone somewhere else since.
      const o = opening, drive = o && places.find((p) => p.drive && o.path.toUpperCase().startsWith(p.path));
      if (o && (o.mine !== loads || !drive)) opening = null;
      else if (o && drive.state !== 'starting') { opening = null; await go(o.path, o.keep); }
    }
    if (checkAgain) { checkAgain = false; checkDrives(); }
  }
  pc.on('drives', checkDrives);

  async function init(start) {
    places = build(await pc.call('places'));
    if (!start && !dir) {
      const choice = App.settings.startFolder;
      if (choice === 'downloads') start = places.find((p) => p.label === 'Downloads')?.path;
      if (choice === 'last' && App.settings.lastFolder) {
        await go(App.settings.lastFolder);
        if (dir) return; // otherwise it's gone, so fall back to Home
      }
    }
    await go(start || dir?.path || places[0].path, current()?.path);
  }

  const mode = {
    show: draw,
    press(a, repeat) {
      if (a === 'menu') { if (!repeat) appMenu(); return; }
      if (!dir) return;
      if (side) {
        if (a === 'up') placeAt = clamp(placeAt - 1, 0, places.length - 1);
        if (a === 'down') placeAt = clamp(placeAt + 1, 0, places.length - 1);
        if (a === 'a') { if (places[placeAt].run) return places[placeAt].run(); side = false; return go(places[placeAt].path); }
        if (a === 'x') return placeMenu(places[placeAt]);
        if (a === 'right' || a === 'b') side = false;
      } else {
        const c = cols(), line = (i) => Math.floor(i / c);
        if (a === 'up' && at >= c) moveTo(at - c);
        if (a === 'down' && line(at) < line(entries.length - 1)) moveTo(at + c);
        if (a === 'lb') moveTo(at - rowCount());
        if (a === 'rb') moveTo(at + rowCount());
        if (a === 'lt') moveTo(0);
        if (a === 'rt') moveTo(entries.length - 1);
        if (a === 'left') { if (at % c) moveTo(at - 1); else side = true; }
        if (a === 'right' && c > 1) moveTo(at + 1);
        if (a === 'a' && current()) return open(current());
        if (a === 'x') return menu();
        if (a === 'rs') return askSearch();
        if (a === 'ls') return undo();
        if (a === 'y' && carrying()) return paste();
        if (a === 'y' && current()) {
          toggle(current().path);
          moveTo(at + 1);
        }
        if (a === 'b') {
          if (picked.size) picked.clear();
          else if (find) return go(find.root);
          else if (dir.parent) return go(dir.parent, dir.path);
          else side = true;
        }
      }
      draw();
    },
    // The shortcuts everyone knows from File Explorer. Returns whether it was one.
    shortcut(e) {
      if (!dir) return false;
      const key = e.key.toLowerCase(), paths = side ? [] : chosen();
      const does = e.altKey ? { arrowleft: () => travel(backs, nexts), arrowright: () => travel(nexts, backs), arrowup: () => dir.parent && go(dir.parent, dir.path) }[key]
        : e.ctrlKey ? { c: () => paths.length && hold('copy', paths), x: () => paths.length && hold('move', paths), v: () => clip && !find && paste(), a: selectAll, z: undo, f: askSearch, n: () => e.shiftKey && !find && newFolder() }[key]
        : { delete: () => paths.length && remove(paths), f2: () => paths.length === 1 && rename(paths[0]), f5: () => reload() }[key];
      if (!does) return false;
      if (!e.repeat) { does(); App.refresh(); }
      return true;
    },
    hints: () => side ? [['A', 'Open'], ['X', 'Actions'], ['B', 'Back to files'], ['View', 'Browser'], ['Menu', 'App menu']]
      : [['A', 'Open'], ['B', picked.size ? 'Clear selection' : find ? 'Close search' : 'Up a folder'], ['X', 'Actions'], ['Y', carrying() ? `${clip.op === 'move' ? 'Move' : 'Copy'} here` : 'Select'], ['R3', 'Search'], ...(undos.length ? [['L3', 'Undo']] : []), ['LB', 'Page up'], ['RB', 'Page down'], ['View', 'Browser'], ['Menu', 'App menu']]
  };
  $('#rows').onwheel = (e) => { top += Math.sign(e.deltaY) * (tiled() ? cols() : 3); draw(); };
  // The back and forward buttons on the side of a mouse.
  addEventListener('mouseup', (e) => { if (App.mode === 'files' && !App.layers.length && dir) { if (e.button === 3) travel(backs, nexts); if (e.button === 4) travel(nexts, backs); } });
  addEventListener('resize', () => { if (dir && App.mode === 'files') { moveTo(at); draw(); } });
  App.modes.files = mode;
  const resort = () => { arrange(current()?.path); moveTo(at); draw(); };
  // Opens a file from elsewhere in the app, with its neighbours ready for previous and next.
  async function openPath(e) {
    await go(folderOf(e.path), e.path);
    open(entries.find((x) => same(x.path, e.path)) || e);
  }
  return { init, openPath, note, work, rebuild, kindOf, icons, go, external, resort, search, extract, isArchive: (n) => kinds.archive.test(n), get state() { return { path: dir?.path, entries, at, side, picked, clip, busy, find, places }; } };
})();

const Viewer = {
  async open(entry, kind, siblings) {
    if (kind === 'video' || kind === 'audio') return Player.open(entry, kind, siblings);
    const box = $('#viewer');
    let i = siblings.findIndex((x) => x.path === entry.path), media = null, showing = 0;
    const show = async () => {
      const mine = ++showing, e = siblings[i];
      const title = el('p', '', `${e.name}${siblings.length > 1 ? `   ${i + 1} of ${siblings.length}` : ''}`);
      try {
        if (kind === 'text') {
          const r = await pc.call('readText', e.path);
          media = el('pre', '', r.text + (r.truncated ? '\n\n(Only the first 512 KB is shown.)' : ''));
        } else {
          const url = await pc.call('fileUrl', e.path);
          if (mine !== showing) return;
          media = el('img');
          media.onerror = () => { title.textContent = `SurfStick can't show ${e.name}. Press ${btn('Y')} to open it in its default app.`; };
          media.src = url;
        }
      } catch (err) { toast(err.message); return close(); }
      if (mine !== showing) return;
      box.replaceChildren(title, media);
    };
    const close = () => { showing++; box.hidden = true; box.replaceChildren(); App.pop(layer); };
    const step = (d) => { i = (i + d + siblings.length) % siblings.length; show(); };
    const layer = {
      press(a) {
        if (a === 'b') return close();
        if (a === 'y') return Files.external(siblings[i].path);
        if (a === 'lb') return step(-1);
        if (a === 'rb') return step(1);
        if (kind === 'image') { if (a === 'left') step(-1); if (a === 'right') step(1); return; }
        if (media && kind === 'text') { if (a === 'up' || a === 'down') media.scrollBy(0, a === 'up' ? -120 : 120); }
      },
      scroll(_x, y) { if (kind === 'text') media?.scrollBy(0, y); },
      hints: () => [...(siblings.length > 1 ? [['LB', 'Previous'], ['RB', 'Next']] : []), ['Y', 'Default app'], ['B', 'Close']]
    };
    box.hidden = false;
    App.push(layer);
    await show();
  }
};

