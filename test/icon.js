// Draws the app icon and writes icon.png and icon.ico (several sizes, so it stays sharp when small).
const { app, BrowserWindow } = require('electron');
const fs = require('fs'), path = require('path');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2ca52c"/><stop offset=".55" stop-color="#107c10"/><stop offset="1" stop-color="#07450a"/></linearGradient>
<linearGradient id="w" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1c981c"/><stop offset="1" stop-color="#0a5a0d"/></linearGradient>
<clipPath id="c"><circle cx="128" cy="128" r="66"/></clipPath></defs>
<rect width="256" height="256" rx="48" fill="url(#g)"/>
<circle cx="128" cy="128" r="94" fill="none" stroke="#fff" stroke-width="13"/>
<circle cx="128" cy="128" r="66" fill="#fff"/>
<g clip-path="url(#c)"><path d="M50 158c28 0 34-52 74-52 26 0 38 19 33 35-4 12-20 13-23 3 0 19 26 27 72 10v60H50z" fill="url(#w)"/></g>
</svg>`;
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false });
  await w.loadURL('about:blank');
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const urls = await w.webContents.executeJavaScript(`(async()=>{const i=new Image();i.src='data:image/svg+xml,'+encodeURIComponent(${JSON.stringify(svg)});await i.decode();
    return ${JSON.stringify(sizes)}.map(s=>{const c=document.createElement('canvas');c.width=c.height=s;const x=c.getContext('2d');x.imageSmoothingQuality='high';x.drawImage(i,0,0,s,s);return c.toDataURL()})})()`);
  const pngs = urls.map((u) => Buffer.from(u.split(',')[1], 'base64'));
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
  let at = head.length;
  sizes.forEach((s, i) => {
    const o = 6 + 16 * i;
    head[o] = head[o + 1] = s % 256;
    head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(pngs[i].length, o + 8); head.writeUInt32LE(at, o + 12);
    at += pngs[i].length;
  });
  const root = path.join(__dirname, '..');
  fs.writeFileSync(path.join(root, 'icon.png'), pngs.at(-1));
  fs.writeFileSync(path.join(root, 'icon.ico'), Buffer.concat([head, ...pngs]));
  app.exit();
});
