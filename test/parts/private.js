// Private tabs, closed tabs, and bringing tabs back.
const fs = require('fs'), path = require('path'), { session } = require('electron');
module.exports = async ({ js, tap, choose, check, shot, wait, root, base, hooks }) => {
  hooks.serve = (q, r) => {
    if (q.url.startsWith('/who')) { r.writeHead(200, { 'Content-Type': 'text/html', ...(q.url === '/who?in' ? { 'Set-Cookie': 'me=kim; Path=/' } : {}) }).end(`<title>${/me=kim/.test(q.headers.cookie || '') ? 'signed in' : 'stranger'}</title><a href="/who" target=_blank style="position:absolute;left:0;top:0;width:400px;height:300px">new</a>`); return true; }
    if (/ads?\.js/.test(q.url)) { r.writeHead(200).end(''); return true; }
  };
  const tabs = () => js('Web.state.tabs.map(t=>({u:t.url,h:!!t.hidden,t:t.title,v:!!t.view}))'), title = () => js('Web.view?.getTitle()'), saved = () => JSON.parse(fs.readFileSync(path.join(root, 'user', 'settings.json'), 'utf8'));
  await js("App.switchTo('web');0"); await js(`Web.load('${base}/who?in')`); await wait(700); await js(`Web.load('${base}/who')`); await wait(700); check('normal tab stays signed in', await title() === 'signed in', await title());
  await tap('x'); await wait(300); await choose('New private tab'); let t = await tabs(); check('private tab opens', t.length === 2 && t[1].h); await shot('private');
  await js(`Web.load('${base}/who')`); await wait(700); check('private tab knows no sign-ins', await title() === 'stranger', await title());
  await js(`Web.load('${base}/who?in')`); await wait(600); await js(`Web.load('${base}/who')`); await wait(600); check('sign-in works inside it', await title() === 'signed in');
  await js("Web.view.executeJavaScript(\"document.querySelector('a').click()\",true)"); await wait(900); t = await tabs(); check('its links open private tabs', t.length === 3 && t[2].h, JSON.stringify(t));
  const kinds = session.fromPartition('private'); check('kept in memory only', !kinds.isPersistent() && kinds.storagePath === null, kinds.storagePath);
  await wait(1200); let s = saved(); check('private pages are not written down', !JSON.stringify(s).includes('private') && s.openTabs.tabs.length === 1 && s.history.length <= 2, JSON.stringify(s.openTabs));
  await tap('ls', 'x', 'x', 'b'); await wait(500); t = await tabs(); check('private tabs close', t.length === 1 && !t[0].h, JSON.stringify(t)); check('closed private tabs cannot be reopened', !(await js('App.settings.closedTabs?.length'))); check('their sign-ins are gone', (await kinds.cookies.get({})).length === 0);
  await js(`Web.newTab('${base}/two')`); await wait(600); await tap('ls', 'x'); await wait(300); t = await tabs(); const less = t.length; await tap('y'); await wait(800); t = await tabs(); check('Y reopens a closed tab', less === 1 && t.length === 2 && t[1].u === base + '/two', JSON.stringify(t));
  await wait(1200); s = saved(); check('open tabs are saved', s.openTabs.tabs.length === 2 && s.openTabs.on === 1, JSON.stringify(s.openTabs));
  // Restart the interface the way a new start does.
  const { BrowserWindow } = require('electron'), w = BrowserWindow.getAllWindows()[0]; w.webContents.reload(); await wait(2000);
  t = await tabs(); check('tabs come back after a restart', t.length === 2 && t[0].u === base + '/who' && t[1].u === base + '/two', JSON.stringify(t)); check('without loading until needed', t.every((x) => !x.v));
  await js("App.switchTo('web');0"); await wait(700); t = await tabs(); check('the last one used opens', t[1].v && !t[0].v && await title() === 'Second', JSON.stringify(t)); await js("App.settings.restoreTabs=false;App.save();0"); await wait(300); w.webContents.reload(); await wait(1800); check('can be turned off', (await tabs()).every((x) => !x.u));
};
