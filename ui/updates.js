'use strict';
// New versions: asks Update or Later, shows the download, and then restarts into the new version.
const Updates = (() => {
  let offer = null, version = '', page = null, progress = null, waiting = false;
  const calm = () => document.hasFocus() && !App.layers.length && !Files.state.busy && !Downloads.active().length && !document.body.classList.contains('wide') && !document.body.classList.contains('watching') && !Files.state.clip?.carry;

  async function look(asked) {
    if (!asked && (!setting('autoUpdate') || offer)) return;
    if (asked) toast('Looking for updates…');
    try { offer = await pc.call('updateCheck'); } catch (e) { if (asked) toast(e.message, 5000); return; }
    if (!offer) { if (asked) toast(`You have the newest version, ${version}`); return; }
    if (asked) return ask();
    const later = App.settings.updateLater;
    if (later?.version === offer.version && Date.now() - later.at < 864e5) return; // ask again tomorrow at the earliest
    waiting = true;
  }
  // Never in the middle of something: it waits until nothing else is going on.
  setInterval(() => { if (waiting && calm()) { waiting = false; ask(); } }, 2000);

  function ask() {
    if (progress) return show();
    if (offer.ready) return finish();
    openMenu(`SurfStick ${offer.version} is available`, [
      { label: 'Update', run: start },
      { label: 'Later', run: () => { App.settings.updateLater = { version: offer.version, at: Date.now() }; App.save(); toast('You can update any time from the app menu'); } }
    ], `You have ${version}. The download is ${bytes(offer.size)}. Your settings and sign-ins stay.`);
  }
  async function start() {
    progress = { got: 0, total: offer.size };
    show();
    let done = null, problem = '';
    try { done = await pc.call('updateDownload'); } catch (e) { problem = e.message; }
    progress = null;
    if (page && App.layers.includes(page)) page.close();
    page = null;
    if (problem) return toast(problem, 8000);
    if (!done) return toast('Update cancelled');
    offer.ready = true;
    if (calm()) finish(); else { waiting = true; toast('The update is ready'); }
  }
  function show() {
    page = openPage({
      title: `Updating to SurfStick ${offer.version}`, note: 'You can keep using SurfStick while it downloads.',
      rows: () => progress ? [{ id: 'update', draw(b) {
        b.classList.add('download');
        b.append(el('span', '', progress.unpacking ? 'Unpacking…' : 'Downloading…'), el('span', 'dim', `${bytes(progress.got)} of ${bytes(progress.total)}`), Downloads.bar(progress));
      }, press(a) { if (a === 'x') pc.call('updateCancel'); } }] : [],
      hints: () => [['X', 'Cancel update'], ['B', 'Keep going in the background']]
    });
  }
  pc.on('update', (p) => { if (!progress) return; progress = p; if (page && App.layers.includes(page)) page.draw(); });

  function finish() {
    openMenu(`SurfStick ${offer.version} is ready`, [
      { label: 'Restart now', run: () => {
        if (Files.state.busy || Downloads.active().length) return toast('Wait for your files and downloads to finish first.', 5000);
        pc.call('updateInstall', true).catch((e) => toast(e.message, 8000));
      } },
      { label: 'When I close SurfStick', run: () => pc.call('updateInstall', false).then(() => toast('It will be updated when you close SurfStick'), (e) => toast(e.message, 8000)) }
    ], 'SurfStick closes, puts the new version in place and opens again.');
  }

  async function init() {
    const r = await pc.call('updateOutcome');
    version = r.version;
    if (r.last) toast(r.last.ok ? `SurfStick is now version ${version}` : `The update didn't work, so you still have version ${version}. ${r.last.error}`, r.last.ok ? 5000 : 12000);
    setTimeout(look, 10000);
    setInterval(look, 6 * 36e5);
  }
  return { init, look, ask, get version() { return version; }, get item() { return offer ? [{ label: progress ? 'Update progress' : `Update to ${offer.version}`, run: ask }] : []; } };
})();
