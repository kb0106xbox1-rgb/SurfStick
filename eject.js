// Safely removing USB drives, through the same Windows request as "Eject" in File Explorer.
const cp = require('child_process');
const path = require('path');
const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const run = (script, timeout, env) => new Promise((done, fail) => cp.execFile(shell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(`$ProgressPreference='SilentlyContinue';${script}`, 'utf16le').toString('base64')],
  { windowsHide: true, timeout, ...(env ? { env: { ...process.env, ...env } } : {}) }, (e, out) => e ? fail(e) : done(String(out).trim())));

// Drive letters that are on USB. Never the one Windows runs from.
const usbLetters = async () => ((await run("Get-Disk | Where-Object { $_.BusType -eq 'USB' -and -not $_.IsBoot -and -not $_.IsSystem } | Get-Partition | ForEach-Object { if ($_.DriveLetter) { [string]$_.DriveLetter } }", 20000)).match(/^[A-Z]$/gm) || []);

const script = (letter, really) => `$ErrorActionPreference='Stop'
$disk = Get-Partition -DriveLetter ${letter} | Get-Disk
if ($disk.BusType -ne 'USB' -or $disk.IsBoot -or $disk.IsSystem) { 'NOTUSB'; exit }
$id = (Get-CimInstance Win32_DiskDrive -Filter "Index=$($disk.Number)").PNPDeviceID
Add-Type -Namespace Surf -Name Dev -MemberDefinition @'
[DllImport("cfgmgr32.dll", CharSet=CharSet.Unicode)] public static extern int CM_Locate_DevNodeW(out uint dev, string id, int flags);
[DllImport("cfgmgr32.dll")] public static extern int CM_Get_Parent(out uint parent, uint dev, int flags);
[DllImport("cfgmgr32.dll", CharSet=CharSet.Unicode)] public static extern int CM_Get_Device_IDW(uint dev, System.Text.StringBuilder id, int len, int flags);
[DllImport("cfgmgr32.dll", CharSet=CharSet.Unicode)] public static extern int CM_Request_Device_EjectW(uint dev, out int veto, System.Text.StringBuilder name, int len, int flags);
'@
$dev = [uint32]0; $up = [uint32]0; $name = New-Object Text.StringBuilder 400
if ([Surf.Dev]::CM_Locate_DevNodeW([ref]$dev, $id, 0) -or [Surf.Dev]::CM_Get_Parent([ref]$up, $dev, 0) -or [Surf.Dev]::CM_Get_Device_IDW($up, $name, 400, 0)) { 'NOTFOUND'; exit }
# The disk's parent must be the USB stick itself, never a hub with other things on it.
if ("$name" -notmatch '^USB\\\\VID_') { 'NOTUSB'; exit }
${really ? `for ($i = 0; $i -lt 4; $i++) {
  $veto = 0; $who = New-Object Text.StringBuilder 400
  if ([Surf.Dev]::CM_Request_Device_EjectW($up, [ref]$veto, $who, 400, 0) -eq 0 -and $veto -eq 0) { 'EJECTED'; exit }
  Start-Sleep -Milliseconds 700
}
'INUSE'` : "'READY'"}`;

async function eject(letter, really = true) {
  if (!/^[A-Z]$/.test(letter)) throw new Error('That isn\'t a drive.');
  const said = await run(script(letter, really), 45000).catch(() => 'FAILED');
  if (said === 'EJECTED' || said === 'READY') return said;
  throw new Error(said === 'INUSE' ? `Something is still using drive ${letter}. Close any files or apps on it, then try again. Don't unplug it yet.`
    : said === 'NOTUSB' ? `Drive ${letter} isn't a USB drive.` : `Windows couldn't eject drive ${letter}. Don't unplug it yet.`);
}
module.exports = { usbLetters, eject, powershell: run };
