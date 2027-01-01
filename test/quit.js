// Closing SurfStick must end the whole program. Usage: electron test/quit.js window | menu | web | twice | stuck
// Run it with a time limit: a hang means failure.
const { app, BrowserWindow } = require('electron');
const fs = require('fs'), os = require('os'), path = require('path');
const how = process.argv.at(-1);
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'surfstick-')));
BrowserWindow.prototype.show = function () { this.setFullScreen(false); this.showInactive(); };
require(process.env.SURFSTICK_MAIN || '../main.js');
let relaunched = 0;
app.relaunch = () => { relaunched++; };
if (how === 'stuck') app.on('will-quit', (e) => e.preventDefault()); // something refuses to let it quit
process.on('exit', () => {
  const log = path.join(app.getPath('userData'), 'errors.log');
  const ok = !fs.existsSync(log) && (how !== 'twice' || relaunched === 1);
  console.log(ok ? 'PASS' : 'FAIL', 'program ends:', how, ok ? '' : `relaunched ${relaunched} ${fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : ''}`);
});
setTimeout(async () => {
  const w = BrowserWindow.getAllWindows()[0], js = (c) => w.webContents.executeJavaScript(c).catch(() => {});
  if (how !== 'window' && how !== 'menu') { await js("App.switchTo('web');Web.load('https://example.com/');0"); await new Promise((r) => setTimeout(r, 2500)); }
  if (how === 'window') return w.close();
  js("App.save();pc.call('quit');0");
  if (how === 'twice') w.once('closed', () => { app.emit('second-instance'); app.emit('second-instance'); });
}, 2500);
