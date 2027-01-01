// Shared folders on other computers, through Windows' own file sharing.
const net = require('net'), os = require('os'), dns = require('dns').promises;
const { powershell } = require('./eject.js');

const hostOf = (p) => p.match(/^\\\\([^\\]+)/)?.[1];
const local = (host) => /^([.?]|wsl\$|wsl\.localhost)$/i.test(host);
const goodHost = (h) => /^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u.test(h);
const goodShare = (n) => !!n && !/[\\/:*?"<>|\x00-\x1f]/.test(n);
const knock = (host, ms) => new Promise((done) => {
  const s = net.connect({ host, port: 445 }), end = (ok) => { clearTimeout(t); s.destroy(); done(ok); }, t = setTimeout(end, ms, false);
  s.on('connect', () => end(true)); s.on('error', () => end(false));
});
const seen = new Map(); // host -> when it last answered
// Asking Windows about a computer that's off can hang for a minute, so knock first.
async function awake(p) {
  const host = hostOf(p);
  if (!host || local(host) || Date.now() - (seen.get(host) || 0) < 15000) return;
  if (!await knock(host, 3000)) throw new Error(`${host} isn't answering. It may be off, asleep or not sharing files.`);
  seen.set(host, Date.now());
}
const limit = (promise, ms) => Promise.race([promise, new Promise((r) => setTimeout(r, ms, null))]);

// Looks only at the home network this PC is on: addresses that differ in the last number.
async function computers() {
  const mine = Object.values(os.networkInterfaces()).flat().filter((a) => a.family === 'IPv4' && !a.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)).map((a) => a.address);
  const all = [...new Set(mine.map((a) => a.replace(/\d+$/, '')))].slice(0, 4).flatMap((n) => Array.from({ length: 254 }, (_, i) => `${n}${i + 1}`)).filter((a) => !mine.includes(a)), found = [];
  let i = 0;
  await Promise.all(Array.from({ length: 128 }, async () => { while (i < all.length) { const a = all[i++]; if (await knock(a, 700)) found.push(a); } }));
  return (await Promise.all(found.map(async (ip) => {
    const name = (await limit(dns.lookupService(ip, 445).catch(() => null), 4000))?.hostname, short = name?.split('.')[0];
    const works = name && name !== ip && goodHost(short) && (await limit(dns.lookup(short, { family: 4 }).catch(() => null), 3000))?.address === ip;
    return { host: works ? short : ip, name: name && name !== ip ? short : ip, ip };
  }))).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

const types = `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Lan {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct SHARE { public string name; public uint type; public string remark; }
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct RES { public int scope, type, display, usage; public string local, remote, comment, provider; }
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct CRED { public int flags, type; public string target, comment; public long written; public int size; public IntPtr blob; public int persist, count; public IntPtr attributes; public string alias, user; }
  [DllImport("netapi32.dll", CharSet=CharSet.Unicode)] static extern int NetShareEnum(string server, int level, out IntPtr buf, int max, out int read, out int total, ref int resume);
  [DllImport("netapi32.dll")] static extern int NetApiBufferFree(IntPtr buf);
  [DllImport("mpr.dll", CharSet=CharSet.Unicode)] static extern int WNetAddConnection2W(ref RES res, string password, string user, int flags);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CredWriteW(ref CRED cred, int flags);
  public static int Shares(string host, List<string> names) {
    IntPtr buf; int read, total, resume = 0, r = NetShareEnum(@"\\\\" + host, 1, out buf, -1, out read, out total, ref resume);
    if (r != 0) return r;
    for (int i = 0; i < read; i++) { SHARE s = (SHARE)Marshal.PtrToStructure(new IntPtr(buf.ToInt64() + i * Marshal.SizeOf(typeof(SHARE))), typeof(SHARE)); if (s.type == 0) names.Add(s.name); }
    NetApiBufferFree(buf); return 0;
  }
  public static int Join(string path, string user, string password) { RES r = new RES(); r.remote = path; return WNetAddConnection2W(ref r, password, user, 4); }
  public static int Keep(string host, string user, string password) {
    CRED c = new CRED(); c.type = 2; c.target = host; c.user = user; c.persist = 2; c.size = password.Length * 2; c.blob = Marshal.StringToCoTaskMemUni(password);
    try { return CredWriteW(ref c, 0) ? 0 : Marshal.GetLastWin32Error(); } finally { Marshal.ZeroFreeCoTaskMemUnicode(c.blob); }
  }
}
'@
`;
const needsSignIn = [5, 86, 1244, 1326, 1327, 1331, 2202];
// Names and passwords travel in the helper's environment, never in a command line other programs could read.
async function shares(host) {
  if (!goodHost(host)) throw new Error('That isn\'t a computer name.');
  await awake(`\\\\${host}\\`);
  const r = JSON.parse(await powershell(`${types}$n = New-Object 'Collections.Generic.List[string]'; $r = [Lan]::Shares($env:SURF_HOST, $n); ConvertTo-Json -Compress @{ code = $r; names = @($n.ToArray()) }`, 40000, { SURF_HOST: host }));
  if (needsSignIn.includes(r.code)) return { signIn: true };
  if (r.code) throw new Error(`${host} won't show its shared folders (Windows error ${r.code}). You can still type the folder's address.`);
  return { names: r.names.filter((n) => !n.endsWith('$')).sort((a, b) => a.localeCompare(b)) };
}
async function signIn({ path, user, password, keep }) {
  const host = hostOf(path || ''), share = path?.split('\\')[3];
  if (!goodHost(host || '') || !goodShare(share) || !user) throw new Error('That address or name isn\'t right.');
  await awake(path);
  const code = +await powershell(`${types}$r = [Lan]::Join("\\\\$($env:SURF_HOST)\\$($env:SURF_SHARE)", $env:SURF_USER, $env:SURF_PASS); if ($r -eq 0 -and $env:SURF_KEEP) { [void][Lan]::Keep($env:SURF_HOST, $env:SURF_USER, $env:SURF_PASS) }; $r`, 60000,
    { SURF_HOST: host, SURF_SHARE: share, SURF_USER: user, SURF_PASS: password || '', SURF_KEEP: keep ? '1' : '' });
  if (!code) return true;
  throw new Error(code === 1219 ? `Windows is already signed in to ${host} with another name. Restart the PC, then try again.` : code === 86 || code === 1326 ? 'The name or password isn\'t right.'
    : code === 5 ? 'That account isn\'t allowed to open it.' : code === 53 || code === 67 ? 'That folder wasn\'t found.' : `Windows couldn't sign in (error ${code}).`);
}
module.exports = { awake, api: { computers, shares, signIn }, types };
