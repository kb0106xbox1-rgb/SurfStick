// The update question, progress and restart choices. GitHub and the swap are pretended here; test/update.js does those for real.
const { ipcMain } = require('electron'), calls = []; let offer = null, last = null, end = null;
exports.before = () => {
  const handle = ipcMain.handle;
  ipcMain.handle = (channel, fn) => handle.call(ipcMain, channel, async (e, name, ...args) => {
    if (channel !== 'api' || !/^update/.test(name)) return fn(e, name, ...args);
    calls.push([name, ...args].join(' '));
    if (name === 'updateCheck') return { value: offer && { ...offer } };
    if (name === 'updateOutcome') return { value: { version: '1.9.0', last } };
    if (name === 'updateDownload') return new Promise((r) => { end = (value, error) => r(error ? { error } : { value }); });
    if (name === 'updateCancel') end(null);
    return { value: null };
  });
};
exports.run = async ({ js, tap, choose, check, shot, wait, w, st }) => {
  const toast = () => js("document.querySelector('#toast').textContent"), title = () => js("document.querySelector('#menuWrap').hidden?'':document.querySelector('#menu h2').textContent"), labels = () => js("[...document.querySelectorAll('#menu button')].map(b=>b.textContent).join()");
  await js('Updates.look(true);0'); await wait(300); check('says when there is nothing newer', /newest version, 1\.9\.0/.test(await toast()), await toast());
  offer = { version: '1.10.0', size: 165e6, ready: false }; await js('Object.defineProperty(document,"hasFocus",{value:()=>true});openMenu("Busy",[{label:"x"}]);Updates.look();0'); await wait(2600); check('never interrupts', await title() === 'Busy'); await tap('b'); await wait(2400); await shot('update');
  check('offers the update', await title() === 'SurfStick 1.10.0 is available' && await labels() === 'Update,Later', await title() + await labels()); await choose('Later'); await js('Updates.look();0'); await wait(2600); check('Later is respected', await title() === '');
  await tap('menu'); check('stays in the app menu', /^Update to 1\.10\.0/.test(await labels()), await labels()); await choose('Update to'); await choose('Update'); w.webContents.send('update', { got: 80e6, total: 165e6 }); await wait(200); await shot('updating');
  check('shows progress', /Downloading.*76 MB of 157 MB/.test(await js("document.querySelector('#pageRows').textContent")), await js("document.querySelector('#pageRows').textContent")); await tap('x'); await wait(300); check('X cancels', calls.includes('updateCancel') && /cancelled/.test(await toast()) && (await st()).layers === 0, await toast());
  await js('Updates.ask();0'); await choose('Update'); end(null, 'The download was damaged'); await wait(300); check('explains a problem', /damaged/.test(await toast()) && (await st()).layers === 0);
  await js('Updates.ask();0'); await choose('Update'); end('1.10.0'); await wait(400); check('asks when to restart', await labels() === 'Restart now,When I close SurfStick', await labels()); await shot('update-ready'); await choose('When I close'); check('can wait until closing', calls.includes('updateInstall false') && /when you close/.test(await toast()));
  await js('Updates.ask();0'); await choose('Restart now'); check('or restart now', calls.includes('updateInstall true'));
  await js("App.settings.autoUpdate=false;0"); const n = calls.length; await js('Updates.look();0'); check('can be turned off', calls.length === n); last = { ok: true, version: '1.9.0' }; await js('Updates.init();0'); await wait(300); check('says when it worked', /now version 1\.9\.0/.test(await toast()), await toast());
};
