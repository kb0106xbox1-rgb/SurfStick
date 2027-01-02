// Updates from the project's GitHub releases: look, download, check, then swap the files once SurfStick has closed.
// The app's folder and exe keep their place, so the entry in the Xbox app keeps working.
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const fs = require('original-fs');
const fsp = fs.promises;
const REPO = 'kb0106xbox1-rgb/SurfStick', STAGE = 'surfstick-update';
const system = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');

// Runs after SurfStick has closed. Only things that are part of the new version are touched, one rename each, and
// everything goes back if any of it fails. Other files someone keeps in the folder stay where they are.
const swapScript = `$ErrorActionPreference = 'Stop'
$job = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'swap.json')) | ConvertFrom-Json
$App = $job.App; $New = $job.New
$stage = Join-Path $App '${STAGE}'; $old = Join-Path $stage 'old'; $done = @(); $problem = ''
function Move-One($from, $to) {
  for ($i = 0; ; $i++) {
    try { if ([IO.Directory]::Exists($from)) { [IO.Directory]::Move($from, $to) } else { [IO.File]::Move($from, $to) }; return }
    catch { if ($i -ge 20) { throw }; Start-Sleep -Milliseconds 400 }
  }
}
try {
  for ($i = 0; $i -lt 300; $i++) {
    $open = @(Get-Process | Where-Object { $_.Id -eq $job.Id -or ($_.Path -and $_.Path.StartsWith($App + '\\', 'OrdinalIgnoreCase')) })
    if (-not $open.Count) { break }
    Start-Sleep -Milliseconds 200
  }
  if ($open.Count) { throw 'SurfStick was still open' }
  [void][IO.Directory]::CreateDirectory($old)
  foreach ($item in @(Get-ChildItem -LiteralPath $New -Force)) {
    $name = $item.Name; $here = Join-Path $App $name; $had = Test-Path -LiteralPath $here
    if ($had) { Move-One $here (Join-Path $old $name) }
    $done += ,@($name, $had, $false)
    Move-One $item.FullName $here
    $done[-1][2] = $true
  }
} catch {
  $problem = "$($_.Exception.Message)"
  for ($i = $done.Count - 1; $i -ge 0; $i--) {
    $name = $done[$i][0]; $here = Join-Path $App $name
    try {
      if ($done[$i][2]) { Move-One $here (Join-Path $New $name) }
      if ($done[$i][1]) { Move-One (Join-Path $old $name) $here }
    } catch { $problem += " ($name could not be put back: it is in $old)" }
  }
}
$json = @{ ok = -not $problem; version = $job.Version; error = $problem } | ConvertTo-Json -Compress
try { [IO.File]::WriteAllText($job.Result, $json) } catch { }
if ($job.Restart) {
  # Not Start-Process, which reads [ and ] in folder names as a pattern.
  $start = New-Object Diagnostics.ProcessStartInfo (Join-Path $App 'SurfStick.exe')
  $start.WorkingDirectory = $App; $start.UseShellExecute = $true
  [void][Diagnostics.Process]::Start($start)
}
`;

const newer = (a, b) => {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
};

module.exports = ({ version, folder, data, enabled = true, send = () => {}, fetch = globalThis.fetch,
  api = `https://api.github.com/repos/${REPO}/releases/latest`, from = `https://github.com/${REPO}/releases/download/` }) => {
  const stage = path.join(folder, STAGE), resultFile = path.join(data, 'update.json');
  let found = null, stopper = null, ready = null, swapping = false;

  async function check() {
    if (!enabled) return null;
    const r = await fetch(api, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'SurfStick' }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error('GitHub didn\'t answer. Try again later.');
    const rel = await r.json(), v = /^v(\d+\.\d+\.\d+)$/.exec(rel.tag_name)?.[1];
    if (!v || rel.draft || rel.prerelease || !newer(v, version)) return null;
    const file = (rel.assets || []).find((a) => /-windows-x64\.zip$/.test(a.name) && a.state === 'uploaded'), sha = /^sha256:([0-9a-f]{64})$/.exec(file?.digest)?.[1];
    if (!file || !sha || !file.browser_download_url.startsWith(from)) return null; // without a fingerprint it can't be checked
    found = { version: v, size: file.size, url: file.browser_download_url, sha };
    return { version: v, size: file.size, ready: ready === v };
  }

  async function download() {
    if (!found) throw new Error('There is no update to download.');
    if (ready === found.version) return ready;
    if (stopper) throw new Error('The update is already being downloaded.');
    const me = stopper = new AbortController(), { url, size, sha, version: v } = found;
    const stop = () => { if (me.signal.aborted) throw Object.assign(new Error('Cancelled'), { code: 'CANCELLED' }); };
    try {
      if (await kept()) throw new Error(`Files from an earlier update are still in ${stage}. Move them out first.`);
      try { await fsp.rm(stage, { recursive: true, force: true }); await fsp.mkdir(stage); } catch { throw new Error('SurfStick isn\'t allowed to change its own folder. Download the new version from its GitHub page instead.'); }
      const disk = await fsp.statfs(stage);
      if (disk.bavail * disk.bsize < size * 4) throw new Error('There isn\'t enough free space for the update.');
      const r = await fetch(url, { headers: { 'user-agent': 'SurfStick' }, signal: me.signal });
      if (!r.ok || !r.body) throw new Error('The update couldn\'t be downloaded. Try again later.');
      const hash = crypto.createHash('sha256'), out = await fsp.open(path.join(stage, 'update.zip'), 'wx');
      let got = 0, last = 0;
      try {
        for await (const part of r.body) {
          stop();
          got += part.length;
          if (got > size) break;
          hash.update(part); await out.writeFile(part);
          if (Date.now() - last > 200) { last = Date.now(); send('update', { got, total: size }); }
        }
      } finally { await out.close(); }
      if (got !== size || hash.digest('hex') !== sha) throw new Error('The download was damaged, so it was thrown away. Try again.');
      send('update', { got: size, total: size, unpacking: true });
      await fsp.mkdir(path.join(stage, 'new'));
      // Short names and a working folder, because tar can't be given every kind of path.
      await new Promise((ok, no) => {
        const tar = spawn(path.join(system, 'tar.exe'), ['-xf', 'update.zip', '-C', 'new'], { cwd: stage, stdio: 'ignore', windowsHide: true });
        const end = () => tar.kill();
        me.signal.addEventListener('abort', end, { once: true });
        tar.on('error', no); tar.on('close', (code) => code ? no(new Error('The update couldn\'t be unpacked.')) : ok());
      });
      stop();
      const top = path.join(stage, 'new', 'SurfStick-win32-x64');
      for (const f of ['SurfStick.exe', path.join('resources', 'app.asar')]) if (!(await fsp.stat(path.join(top, f)).catch(() => null))?.isFile()) throw new Error('The update isn\'t complete, so it was thrown away.');
      await fsp.unlink(path.join(stage, 'update.zip'));
      return ready = v;
    } catch (e) {
      if (!await kept()) await fsp.rm(stage, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
      if (me.signal.aborted) return null;
      throw /fetch failed|terminated|network/i.test(e.message) ? new Error('The connection was lost. Try again later.') : e;
    } finally { stopper = null; }
  }

  // Starts the helper that waits for SurfStick to close.
  async function swap(restart, pid = process.pid) {
    if (!ready || swapping) return false;
    swapping = true;
    const script = path.join(stage, 'swap.ps1'), powershell = path.join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    await fsp.writeFile(script, `\ufeff${swapScript}`);
    await fsp.writeFile(path.join(stage, 'swap.json'), JSON.stringify({ Id: pid, App: folder, New: path.join(stage, 'new', 'SurfStick-win32-x64'), Result: resultFile, Version: ready, Restart: !!restart }));
    // Anything started directly ends together with SurfStick, and PowerShell can't run detached. So a first one
    // starts the real helper, which then belongs to nobody and lives on.
    const start = "Start-Process -WindowStyle Hidden -FilePath $env:SURF_SHELL -ArgumentList ('-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File \"' + $env:SURF_SWAP + '\"') -ErrorAction Stop";
    const code = await new Promise((done) => {
      const child = spawn(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(start, 'utf16le').toString('base64')],
        { cwd: data, stdio: 'ignore', windowsHide: true, env: { ...process.env, SURF_SHELL: powershell, SURF_SWAP: script } });
      child.on('error', () => done(-1)); child.on('close', done);
    });
    if (code !== 0) { swapping = false; throw new Error('Windows didn\'t let the update start. Download the new version from its GitHub page instead.'); }
    return true;
  }

  // Old files are still waiting there if an update couldn't be undone completely.
  const kept = async () => (await fsp.readdir(path.join(stage, 'old')).catch(() => [])).length > 0;
  // How the last update went, told once. Also clears up after it.
  async function outcome() {
    const r = await fsp.readFile(resultFile, 'utf8').then(JSON.parse).catch(() => null);
    if (r) await fsp.unlink(resultFile).catch(() => {});
    if (enabled && !stopper && !ready && (r?.ok || !await kept())) await fsp.rm(stage, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {});
    return r && { ok: r.ok === true, version: String(r.version), error: String(r.error || '') };
  }
  return { check, download, cancel: () => stopper?.abort(), swap, outcome, get ready() { return ready; } };
};
