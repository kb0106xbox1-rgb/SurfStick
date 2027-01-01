// Finds the games and apps on this PC and starts them. Only things found here can be started by id.
const path = require('path'), crypto = require('crypto'), cp = require('child_process');
const { pathToFileURL } = require('url');
const fsp = require('original-fs').promises;
const { powershell } = require('./eject.js');

const url = (p) => pathToFileURL(p).href;
const there = (p) => fsp.access(p).then(() => p, () => null);
const read = (p) => fsp.readFile(p, 'utf8').catch(() => '');
const dirs = (p) => fsp.readdir(p, { withFileTypes: true }).then((l) => l.filter((e) => e.isDirectory()).map((e) => path.join(p, e.name)), () => []);

// ---------- Steam ----------
const value = (text, key) => text.match(new RegExp(`"${key}"\\s+"((?:[^"\\\\]|\\\\.)*)"`, 'i'))?.[1].replace(/\\(.)/g, '$1') || '';
async function steamArt(steam, id) {
  const cache = path.join(steam, 'appcache', 'librarycache'), own = path.join(cache, id);
  for (const name of ['library_600x900.jpg', 'library_capsule.jpg', 'header.jpg', 'library_header.jpg']) {
    for (const dir of [own, ...await dirs(own)]) { const p = await there(path.join(dir, name)); if (p) return url(p); }
    const old = await there(path.join(cache, `${id}_${name}`)); if (old) return url(old);
  }
  return null;
}
async function steamGames(steam) {
  steam ||= await new Promise((done) => cp.execFile('reg.exe', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], { windowsHide: true, timeout: 4000 }, (_e, out) => done(String(out).match(/REG_SZ\s+(.+)/)?.[1].trim())));
  if (!steam) return [];
  const libraries = [...new Set([steam, ...[...(await read(path.join(steam, 'steamapps', 'libraryfolders.vdf'))).matchAll(/"path"\s+"([^"]+)"/g)].map((m) => m[1].replace(/\\\\/g, '\\'))].map((p) => path.resolve(p).toLowerCase()))];
  const games = [];
  for (const lib of libraries) {
    for (const f of await fsp.readdir(path.join(lib, 'steamapps')).catch(() => [])) {
      if (!/^appmanifest_\d+\.acf$/.test(f)) continue;
      const text = await read(path.join(lib, 'steamapps', f)), id = value(text, 'appid'), name = value(text, 'name');
      if (!/^\d+$/.test(id) || !name || !(value(text, 'StateFlags') & 4) || /redistributable|^proton |steam linux runtime/i.test(name)) continue;
      games.push({ id: `steam:${id}`, name, game: true, from: 'Steam', art: await steamArt(steam, id), last: +value(text, 'LastPlayed') * 1000 || 0 });
    }
  }
  return games;
}

// ---------- Epic ----------
async function epicGames(dir = path.join(process.env.ProgramData || 'C:\\ProgramData', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests')) {
  const games = [];
  for (const f of await fsp.readdir(dir).catch(() => [])) {
    if (!f.endsWith('.item')) continue;
    try {
      const m = JSON.parse(await read(path.join(dir, f)));
      if (m.LaunchExecutable && m.DisplayName && m.AppName && m.AppName === (m.MainGameAppName || m.AppName)) games.push({ id: `epic:${m.AppName}`, name: m.DisplayName, game: true, from: 'Epic Games', art: null, last: 0, exe: path.join(m.InstallLocation, m.LaunchExecutable) });
    } catch { /* not a game */ }
  }
  return games;
}

// ---------- Xbox games and everything in the Start menu ----------
async function xboxGames(roots) {
  const games = [];
  for (const root of roots) for (const dir of await dirs(path.join(root, 'XboxGames'))) {
    const content = path.join(dir, 'Content'), text = await read(path.join(content, 'MicrosoftGame.config')), id = text.match(/<Identity[^>]*\bName="([^"]+)"/)?.[1];
    if (!id) continue;
    const said = text.match(/DefaultDisplayName="([^"]+)"/)?.[1], logo = text.match(/Square480x480Logo="([^"]+)"/)?.[1] || text.match(/Square150x150Logo="([^"]+)"/)?.[1];
    const art = logo && await there(path.join(content, logo));
    games.push({ package: id, name: said && !said.startsWith('ms-resource') ? said.replace(/&amp;/g, '&') : path.basename(dir), art: art && url(art) });
  }
  return games;
}
const startApps = async () => {
  const said = await powershell('[Console]::OutputEncoding=[Text.Encoding]::UTF8; ConvertTo-Json -Compress -InputObject @(Get-StartApps | Select-Object Name,AppID)', 30000);
  return JSON.parse(said || '[]').filter((a) => a.Name && a.AppID);
};
const boring = /uninstall|readme|read me|release notes|\bhelp\b|documentation|\bmanual\b|license|website|on the web$|faq/i;

// Icons for Start menu apps, asked from Windows and kept as pictures.
const iconScript = (list) => `Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System; using System.Drawing; using System.Drawing.Imaging; using System.Runtime.InteropServices;
public static class Icons {
  [ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IFactory { [PreserveSig] int GetImage(SIZE size, int flags, out IntPtr bmp); }
  [StructLayout(LayoutKind.Sequential)] struct SIZE { public int x, y; }
  [DllImport("shell32.dll", CharSet=CharSet.Unicode, PreserveSig=false)] static extern void SHCreateItemFromParsingName(string name, IntPtr ctx, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out IFactory item);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr h);
  public static void Save(string id, string file) {
    Guid g = typeof(IFactory).GUID; IFactory f; IntPtr h; SIZE s; s.x = s.y = 128;
    SHCreateItemFromParsingName("shell:AppsFolder\\\\" + id, IntPtr.Zero, ref g, out f);
    if (f.GetImage(s, 4, out h) != 0) return;
    try { using (Bitmap b = Image.FromHbitmap(h)) {
      BitmapData d = b.LockBits(new Rectangle(0, 0, b.Width, b.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
      using (Bitmap a = new Bitmap(b.Width, b.Height, d.Stride, PixelFormat.Format32bppPArgb, d.Scan0)) a.Save(file, ImageFormat.Png);
      b.UnlockBits(d);
    } } finally { DeleteObject(h); }
  }
}
'@
foreach ($a in (Get-Content -Raw -Encoding UTF8 -LiteralPath '${list.replace(/'/g, "''")}' | ConvertFrom-Json)) { try { [Icons]::Save($a.id, $a.file) } catch {} }`;

module.exports = ({ folder, shell, roots, changed }) => {
  let known = new Map(), running = null;
  const icons = path.join(folder, 'icons'), cache = path.join(folder, 'apps.json');
  const iconFile = (id) => path.join(icons, `${crypto.createHash('sha1').update(id).digest('hex').slice(0, 20)}.png`);
  const learn = (list) => { known = new Map(list.map((a) => [a.id, a])); return list; };

  async function look() {
    const [steam, epic, xbox, start] = await Promise.all([steamGames().catch(() => []), epicGames(), xboxGames(roots()), startApps().catch(() => null)]);
    if (!start && known.size) return [...known.values()]; // Windows didn't answer: keep what we had
    const list = [...steam, ...epic], seen = new Set(list.map((a) => a.name.toLowerCase()));
    for (const a of start || []) {
      if (/^(https?|steam|com\.epicgames)/i.test(a.AppID) || /\.(txt|html?|pdf|chm|url|rtf)$/i.test(a.AppID) || boring.test(a.Name) || seen.has(a.Name.toLowerCase())) continue;
      const g = xbox.find((x) => a.AppID.startsWith(`${x.package}_`));
      seen.add(a.Name.toLowerCase());
      list.push({ id: `app:${a.AppID}`, name: g?.name || a.Name, game: !!g, from: g ? 'Xbox' : '', art: g?.art || null, last: 0 });
    }
    await fsp.mkdir(icons, { recursive: true });
    const missing = [];
    for (const a of list) if (!a.art && a.id.startsWith('app:')) { const f = iconFile(a.id); if (await there(f)) { a.art = url(f); a.icon = true; } else missing.push({ id: a.id.slice(4), file: f, app: a }); }
    await fsp.writeFile(cache, JSON.stringify(list));
    if (missing.length) makeIcons(missing, list);
    return list;
  }
  async function makeIcons(missing, list) {
    const job = path.join(folder, 'icons.json');
    try {
      await fsp.writeFile(job, JSON.stringify(missing.map(({ id, file }) => ({ id, file }))));
      await powershell(iconScript(job), 120000);
    } catch { /* plain tiles are fine */ }
    await fsp.unlink(job).catch(() => {});
    for (const m of missing) if (await there(m.file)) { m.app.art = url(m.file); m.app.icon = true; }
    await fsp.writeFile(cache, JSON.stringify(list)).catch(() => {});
    changed(learn(list));
  }
  return {
    // The last list at once, if there is one; the fresh one follows through changed().
    async apps(fresh) {
      if (!known.size && !fresh) { try { learn(JSON.parse(await fsp.readFile(cache, 'utf8'))); } catch { /* first time */ } }
      running ||= look().then((l) => { changed(learn(l)); return l; }).finally(() => { running = null; });
      return known.size && !fresh ? [...known.values()] : running;
    },
    async launch(id) {
      const a = known.get(id);
      if (!a) throw new Error('That app isn\'t installed any more.');
      if (id.startsWith('steam:')) return shell.openExternal(`steam://rungameid/${id.slice(6)}`);
      if (id.startsWith('epic:')) return shell.openExternal(`com.epicgames.launcher://apps/${encodeURIComponent(id.slice(5))}?action=launch&silent=true`);
      cp.spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe'), [`shell:AppsFolder\\${id.slice(4)}`], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
    }
  };
};
Object.assign(module.exports, { steamGames, epicGames, xboxGames });
