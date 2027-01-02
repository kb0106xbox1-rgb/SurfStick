// Builds the app. Usage: node test/build.js <output folder>
// Only the files listed here go in. Everything else, older builds above all, must stay out.
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), out = path.resolve(process.argv[2] || path.join(root, 'dist'));
const wanted = new Set(['main.js', 'preload.js', 'page.js', 'jobs.js', 'drives.js', 'space.js', 'eject.js', 'recycle.js', 'apps.js', 'zip.js', 'dupes.js', 'network.js', 'updater.js', 'package.json', 'icon.ico', 'icon.png', 'ui', 'node_modules', 'THIRD-PARTY-NOTICES.md']);
(async () => {
  const { packager } = await import('@electron/packager');
  const [dir] = await packager({
    dir: root, name: 'SurfStick', platform: 'win32', arch: 'x64', out, overwrite: true, asar: true, prune: true, quiet: true, icon: path.join(root, 'icon.ico'),
    ignore: (p) => { const top = p.replace(/\\/g, '/').split('/').filter(Boolean)[0]; return !!top && !wanted.has(top); }
  });
  fs.copyFileSync(path.join(root, 'THIRD-PARTY-NOTICES.md'), path.join(dir, 'THIRD-PARTY-NOTICES.md'));
  fs.copyFileSync(path.join(root, 'LICENSE'), path.join(dir, 'LICENSE-SurfStick.txt')); // plain LICENSE there is Electron's
  const asar = require('@electron/asar'), packed = path.join(dir, 'resources', 'app.asar');
  const extra = Object.keys(asar.getRawHeader(packed).header.files).filter((f) => !wanted.has(f)), mb = fs.statSync(packed).size / 1e6;
  for (const f of ['main.js', 'preload.js', 'page.js', 'jobs.js', 'drives.js', 'space.js', 'eject.js', 'ui/index.html', 'ui/space.js', 'ui/player.js', 'ui/apps.js', 'ui/home.js', 'ui/sounds.js', 'ui/tools.js', 'recycle.js', 'apps.js', 'zip.js', 'dupes.js', 'network.js', 'updater.js', 'ui/updates.js']) asar.statFile(packed, path.normalize(f));
  if (extra.length || mb > 30) { console.error(`FAIL wrong contents: ${mb.toFixed(1)} MB, extra: ${extra}`); process.exit(1); }
  console.log(`PASS built ${dir}, app contents ${mb.toFixed(1)} MB`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
