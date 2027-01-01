// The games and apps page, with made-up Steam, Epic, Xbox and Start menu entries. Nothing is really started.
const fs = require('fs'), path = require('path');
const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
const pic = path.join(__dirname, '..', '..', 'icon.png');
module.exports = async ({ js, tap, go, focus, choose, check, shot, wait, box, root, started, opened, fake, base }) => {
  const s = () => js('(()=>{const s=Apps.state;return{at:s.at,now:s.tiles[s.at],tiles:s.tiles,filter:s.filter,mode:App.mode}})()');
  const name = async () => (await s()).now?.name, names = async (sec) => (await s()).tiles.filter((t) => t.section === sec).map((t) => t.name).join('|');
  await tap('view', 'view'); await wait(700); let x = await s(); check('View reaches the games page', x.mode === 'apps', x.mode);
  check('games come first, newest played first', await names('Games') === 'Zebra Racer|Alpha Quest', await names('Games'));
  check('apps are listed by name without clutter', await names('Apps') === 'Calculator|Notes & More|Paint <b>', await names('Apps')); await shot('games');
  check('cover art loads', await js("[...document.querySelectorAll('#appList .game img')].filter(i=>i.complete&&i.naturalWidth).length") === 1);
  await tap('a'); check('A starts a Steam game', started.at(-1) === 'steam://rungameid/20', started.join()); await wait(100);
  await tap('down'); check('down goes to the apps', (await s()).now.section === 'Apps', JSON.stringify((await s()).now)); await tap('a'); check('A starts an app', started.at(-1) === 'shell:AppsFolder\\Calc_1!App', started.join());
  await tap('right', 'x'); await choose('Add to favorites'); check('favorites come first', await names('Favorites') === 'Notes & More' && await name() === 'Notes & More', JSON.stringify(await s())); await tap('rt'); check('RT jumps to the next section', (await s()).now.section === 'Games'); await tap('rt'); await tap('x'); await choose('Hide'); check('hide works', await names('Apps') === 'Paint <b>', await names('Apps'));
  await tap('x'); await choose('Show hidden'); check('hidden ones can be shown', (await names('Apps')).startsWith('Calculator')); await tap('x'); await choose('Hide hidden');
  await js("Keyboard.open=(o)=>{window.__o=o};0"); await tap('y'); await js("__o.done('zeb');0"); check('Y finds by name', (await s()).tiles.map((t) => t.name).join() === 'Zebra Racer'); await tap('b'); check('B clears the search', (await s()).tiles.length === 4, (await s()).tiles.length);
  check('only known ids start', /isn't installed/.test(await js("pc.call('launch','app:evil').then(()=>'started',e=>e.message)"))); const n = started.length; await js("pc.call('launch','file:///c:/x').catch(()=>0)"); check('and nothing else did', started.length === n);
  // add a program from Files
  fs.writeFileSync(path.join(box, 'My Game.exe'), 'x'); await js("App.switchTo('files');0"); await go(box); await focus('My Game.exe'); await tap('x'); await choose('Add to Games page'); await js("App.switchTo('apps');0"); await wait(300); check('programs can be added from Files', (await names('Games')).includes('My Game')); await js("document.querySelectorAll('#appList button.game').forEach(b=>b.textContent.includes('My Game')&&b.click());0"); await wait(200); check('and started', opened.at(-1) === path.join(box, 'My Game.exe'), opened.join());
  fake.more = true; await tap('x'); await choose('Look for new ones'); await wait(900); check('new apps turn up', (await names('Apps')).includes('Newcomer'), await names('Apps'));
  const { epicGames, xboxGames } = require('../../apps.js'); const e = await epicGames(path.join(root, 'epic')); check('reads Epic games, skipping add-ons', e.length === 1 && e[0].name === 'Epic Thing', JSON.stringify(e)); const xb = await xboxGames([root]); check('reads Xbox games', xb.length === 1 && xb[0].package === 'Pub.Game' && xb[0].name === 'Tom & Jerry' && !!xb[0].art, JSON.stringify(xb));
  await tap('view'); check('View goes on to Home', (await s()).mode === 'home');
};
module.exports.before = ({ root, fake }) => {
  const steam = path.join(root, 'Steam'), lib = path.join(root, 'lib2'), game = (id, name, last, flags = 4) => `"AppState"\n{\n"appid"\t\t"${id}"\n"name"\t\t"${name}"\n"StateFlags"\t\t"${flags}"\n"LastPlayed"\t\t"${last}"\n}`;
  put(path.join(steam, 'steamapps', 'libraryfolders.vdf'), `"libraryfolders"{"0"{"path"\t"${steam.replace(/\\/g, '\\\\')}"}"1"{"path"\t"${lib.replace(/\\/g, '\\\\')}"}}`);
  put(path.join(steam, 'steamapps', 'appmanifest_10.acf'), game(10, 'Alpha Quest', 100)); put(path.join(lib, 'steamapps', 'appmanifest_20.acf'), game(20, 'Zebra Racer', 900));
  put(path.join(steam, 'steamapps', 'appmanifest_30.acf'), game(30, 'Steamworks Common Redistributables', 0)); put(path.join(steam, 'steamapps', 'appmanifest_40.acf'), game(40, 'Half Installed', 0, 1026));
  fs.mkdirSync(path.join(steam, 'appcache', 'librarycache', '20', 'abc'), { recursive: true }); fs.copyFileSync(pic, path.join(steam, 'appcache', 'librarycache', '20', 'abc', 'library_600x900.jpg'));
  put(path.join(root, 'epic', 'a.item'), JSON.stringify({ LaunchExecutable: 'g.exe', DisplayName: 'Epic Thing', AppName: 'E1', MainGameAppName: 'E1', InstallLocation: 'C:\\g' })); put(path.join(root, 'epic', 'b.item'), JSON.stringify({ LaunchExecutable: 'g.exe', DisplayName: 'Add-on', AppName: 'E2', MainGameAppName: 'E1', InstallLocation: 'C:\\g' })); put(path.join(root, 'epic', 'c.item'), '{broken');
  put(path.join(root, 'XboxGames', 'TJ', 'Content', 'MicrosoftGame.config'), '<Game><Identity Name="Pub.Game" Version="1"/><ShellVisuals DefaultDisplayName="Tom &amp; Jerry" Square480x480Logo="L.png"/></Game>'); fs.copyFileSync(pic, path.join(root, 'XboxGames', 'TJ', 'Content', 'L.png'));
  fake.steam = steam.replace(/\\/g, '/');
  fake.answer = (code) => code.includes('Get-StartApps') ? JSON.stringify([['Paint <b>', 'Paint!App'], ['Calculator', 'Calc_1!App'], ['Notes & More', 'notes.exe'], ['Uninstall Notes', 'u.exe'], ['Site', 'https://x.example/'], ['Zebra Racer', 'steam://rungameid/20'], ['Readme', 'C:\\r.txt'], ...(fake.more ? [['Newcomer', 'new.exe']] : [])].map(([Name, AppID]) => ({ Name, AppID }))) : code.includes('Icons') ? '' : undefined;
};
