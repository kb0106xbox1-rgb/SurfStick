// The video and music player, and the controls for videos on websites.
const fs = require('fs'), path = require('path');
module.exports = async ({ js, tap, go, focus, choose, check, shot, wait, box, root, w, base, hooks, st }) => {
  // A real 6 second clip with picture and sound, recorded here so no file has to be shipped.
  const made = await js(`(async()=>{const c=document.createElement('canvas');c.width=640;c.height=360;const g=c.getContext('2d');let n=0;const t=setInterval(()=>{g.fillStyle='hsl('+(n++*4%360)+' 60% 40%)';g.fillRect(0,0,640,360);g.fillStyle='#fff';g.font='80px sans-serif';g.fillText(n,40,200)},40);
    const a=new AudioContext(),o=a.createOscillator(),q=a.createGain(),d=a.createMediaStreamDestination();q.gain.value=.002;o.connect(q).connect(d);o.start();const type=['video/mp4;codecs=avc1.42E01E,mp4a.40.2','video/mp4','video/webm'].find(x=>MediaRecorder.isTypeSupported(x));
    const r=new MediaRecorder(new MediaStream([...c.captureStream(25).getTracks(),...d.stream.getTracks()]),{mimeType:type}),parts=[];r.ondataavailable=e=>parts.push(e.data);r.start();await new Promise(z=>setTimeout(z,6000));const end=new Promise(z=>r.onstop=z);r.stop();await end;clearInterval(t);a.close();
    const b=new Uint8Array(await new Blob(parts).arrayBuffer());let s='';for(let i=0;i<b.length;i+=32768)s+=String.fromCharCode(...b.subarray(i,i+32768));return{type,data:btoa(s)}})()`);
  const clip = Buffer.from(made.data, 'base64'), ext = made.type.includes('mp4') ? 'mp4' : 'webm'; console.log('clip', made.type, clip.length);
  const dir = path.join(box, 'media'); fs.mkdirSync(dir);
  for (const n of ['a', 'b', 'c']) fs.writeFileSync(path.join(dir, `${n}.${ext}`), clip);
  fs.writeFileSync(path.join(dir, 'a.en.srt'), '1\r\n00:00:00,000 --> 00:00:30,000\r\n<i>Hello</i> there\r\n\r\n2\r\n00:01:00,000 --> 00:02:00,000\r\nLater\r\n'); fs.writeFileSync(path.join(dir, 'a.fr.srt'), Buffer.from('1\n00:00:00,000 --> 00:00:30,000\nFran\xe7ais\n', 'latin1'));
  // a quiet 400 second sound file
  const wav = (s) => { const n = s * 8000, b = Buffer.alloc(44 + n, 128); b.write('RIFF'); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40); return b; };
  fs.writeFileSync(path.join(dir, 'song1.wav'), wav(400)); fs.writeFileSync(path.join(dir, 'song2.wav'), wav(3)); fs.writeFileSync(path.join(dir, 'bad.mp4'), 'not a video');
  const p = () => js("(()=>{const s=Player.state,m=s.media;return{open:s.open,name:s.list[s.at]?.name,paused:m?.paused,t:m?.currentTime,d:m?.duration,vol:m?.volume,rate:m?.playbackRate,subs:document.querySelector('.subs')?.textContent,n:s.subs.length,watching:document.body.classList.contains('watching'),layers:App.layers.length}})()"), toast = () => js("document.querySelector('#toast').textContent");
  await js("App.settings.volume=0.1;App.settings.sort='name';0"); await go(dir);

  await focus(`a.${ext}`); await tap('a'); await wait(900); let s = await p(); check('video plays', s.open && s.t > 0.2 && !s.paused, JSON.stringify(s)); check('subtitles show', s.subs === 'Hello there' && s.n === 2, JSON.stringify(s)); await shot('player');
  await tap('a'); s = await p(); check('A pauses', s.paused); await js('Player.state.media.currentTime=0;0'); await tap('right'); s = await p(); check('right skips ahead', s.t > 4, s.t); await tap('left'); s = await p(); check('left skips back', s.t < 0.5, s.t);
  await tap('up'); s = await p(); check('up is louder', Math.abs(s.vol - 0.15) < 0.01, s.vol);
  await tap('x'); await choose('Subtitles'); await choose('fr'); check('other subtitles and old encodings', (await p()).subs === 'Français', (await p()).subs); await tap('x'); await choose('Speed'); await choose('2×'); check('speed', (await p()).rate === 2);
  await js('Player.state.media.playbackRate=1;0'); await tap('a'); await wait(3900); check('controls hide while watching', (await p()).watching); await shot('watching'); await tap('down'); check('any button brings them back', !(await p()).watching);
  await js('Player.state.media.currentTime=Player.state.media.duration-0.3;0'); await wait(1500); s = await p(); check('next one follows', s.name === `b.${ext}` && !s.paused, JSON.stringify(s)); await tap('lb'); await wait(500); check('LB goes back', (await p()).name === `a.${ext}`);
  await tap('b'); s = await p(); check('B closes', !s.open && s.layers === 0);
  await focus('bad.mp4'); await tap('a'); await wait(700); check('broken video is explained', /can't play this file/.test(await js("document.querySelector('.hud .time').textContent"))); await tap('b');

  await focus('song1.wav'); await tap('a'); await wait(500); s = await p(); check('music plays', s.open && Math.round(s.d) === 400, JSON.stringify(s)); await shot('music'); await tap('rt', 'rt'); await tap('b');
  await tap('a'); await wait(700); s = await p(); check('continues where it was left', s.t > 115 && s.t < 130 && /Continuing/.test(await toast()), JSON.stringify(s) + ' said: ' + await toast());
  await tap('x'); await choose('Keep playing'); await wait(400); s = await p(); check('keeps playing in the background', !s.open && !s.paused && s.layers === 0, JSON.stringify(s)); await tap('menu'); await choose('Music: song1'); await shot('background'); await choose('Stop'); check('can be stopped from the menu', !(await js('!!Player.state.media')));

  // ---------- websites ----------
  hooks.serve = (q, r) => {
    if (q.url === '/clip') { const m = (q.headers.range || '').match(/bytes=(\d+)-(\d*)/), from = m ? +m[1] : 0, to = m && m[2] ? +m[2] : clip.length - 1; r.writeHead(m ? 206 : 200, { 'Content-Type': made.type.split(';')[0], 'Accept-Ranges': 'bytes', 'Content-Length': to - from + 1, ...(m ? { 'Content-Range': `bytes ${from}-${to}/${clip.length}` } : {}) }); r.end(clip.subarray(from, to + 1)); return true; }
    if (q.url === '/film') { r.writeHead(200, { 'Content-Type': 'text/html' }).end('<title>Film</title><body style="margin:0;background:#222"><video id=v src=/clip loop style="width:640px;height:360px"></video><button aria-label="Next video" onclick="document.title=\'went next\'">n</button>'); return true; }
    if (q.url === '/framed') { r.writeHead(200, { 'Content-Type': 'text/html' }).end(`<title>Framed</title><body><p>player from another site</p><iframe allow="fullscreen; autoplay" allowfullscreen src="${base.replace('127.0.0.1', 'localhost')}/film" width=700 height=420></iframe>`); return true; }
  };
  const info = () => js("pc.call('media',Web.view.getWebContentsId(),'info')"), full = () => js('({f:Web.state.film,p:Web.state.pageFull})');
  const ready = async () => { for (let k = 0; k < 40; k++) { const i = await info().catch(() => null); if (i?.length) return; await wait(100); } };
  const size = w.getContentSize().join();
  await js(`App.switchTo('web');Web.load('${base}/film')`); await ready(); await js("Web.view.executeJavaScript('v.volume=.1;0')");
  await tap('x'); await choose('Play'); let i = await info(); check('plays a website video', i && !i.paused, JSON.stringify(i));
  await tap('x'); await wait(300); await choose('Watch full screen'); await wait(900); check('goes full screen', (await full()).p && (await full()).f, JSON.stringify(await full())); check('window keeps its size', w.getContentSize().join() === size); await shot('film');
  await tap('a'); i = await info(); check('A pauses website video', i.paused, JSON.stringify(i)); await js("Web.view.executeJavaScript('v.currentTime=0')"); await wait(200); await tap('right'); await wait(300); i = await info(); check('right skips website video', i.time > 4, i.time); await tap('left'); await wait(300); check('left skips back on website', (await info()).time < 1, (await info()).time);
  await tap('up'); await wait(200); check('up is louder on website', Math.abs((await info()).volume - 0.15) < 0.01, (await info()).volume); await tap('rb'); await wait(300); check('RB presses next', await js('Web.view.getTitle()') === 'went next'); await tap('b'); await wait(500); check('B leaves full screen', !(await full()).p && await js("Web.view.getURL()") === base + '/film');
  await js(`Web.load('${base}/framed')`); await wait(600); await ready(); await tap('x'); await wait(300); await choose('Play'); i = await info(); check('reaches a player from another site', i && !i.paused && i.video, JSON.stringify(i));
  await tap('x'); await wait(300); await choose('Watch full screen'); await wait(900); check('embedded player goes full screen', (await full()).p && (await full()).f, JSON.stringify(await full())); await tap('a'); check('and pauses', (await info()).paused); await tap('b'); await wait(500); check('and closes', !(await full()).p);
};
