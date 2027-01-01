// Checks that settings from the most recently used old name are carried over. Uses throwaway folders.
const { app, BrowserWindow } = require('electron');
const fs = require('fs'), os = require('os'), path = require('path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'surfstick-'));
fs.mkdirSync(path.join(root, 'PadPilot', 'Partitions', 'web'), { recursive: true });
fs.writeFileSync(path.join(root, 'PadPilot', 'settings.json'), '{"bookmarks":[{"title":"Mine","url":"https://example.com/"}]}');
fs.writeFileSync(path.join(root, 'PadPilot', 'Partitions', 'web', 'marker'), 'x');
fs.mkdirSync(path.join(root, 'Thumbstick'));
fs.writeFileSync(path.join(root, 'Thumbstick', 'settings.json'), '{}');
fs.utimesSync(path.join(root, 'Thumbstick', 'settings.json'), 1, 1); // older, so PadPilot's should win
app.setPath('appData', root); app.setPath('userData', path.join(root, 'SurfStick'));
BrowserWindow.prototype.show = () => {};
require(process.env.SURFSTICK_MAIN || '../main.js');
const ok = fs.readFileSync(path.join(root, 'SurfStick', 'settings.json'), 'utf8').includes('Mine') && fs.existsSync(path.join(root, 'SurfStick', 'Partitions', 'web', 'marker'));
console.log(ok ? 'PASS' : 'FAIL', 'old settings carried over');
app.exit(ok ? 0 : 1);
