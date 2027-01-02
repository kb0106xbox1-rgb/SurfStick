// Moving and copying like in a normal file browser: with the controller, the mouse and the keyboard.
const fs = require('fs'), path = require('path');
module.exports = async ({ js, tap, go, focus, choose, check, shot, wait, box, st }) => {
  const at = (...p) => path.join(box, ...p), has = (...p) => fs.existsSync(at(...p)), read = (...p) => fs.readFileSync(at(...p), 'utf8'), toast = () => js("document.querySelector('#toast').textContent");
  const calm = async () => { await wait(200); for (let k = 0; k < 80 && await js('!!Files.state.busy'); k++) await wait(100); await wait(250); };
  const hint = () => js("document.querySelector('#hints').textContent"), labels = () => js("[...document.querySelectorAll('#menu button')].map(b=>b.textContent).join()");
  const key = (k, o = {}) => js(`document.body.dispatchEvent(new KeyboardEvent('keydown',${JSON.stringify({ key: k, bubbles: true, cancelable: true, ...o })}));0`).then(() => wait(250));
  const row = (n) => `[...document.querySelectorAll('#rows .row')].find(b=>b.children[1].firstChild.textContent===${JSON.stringify(n)})`;
  const click = (n, o = {}) => js(`${row(n)}.dispatchEvent(new MouseEvent('click',${JSON.stringify({ bubbles: true, ...o })}));0`).then(() => wait(120));
  const drag = (from, to, o = {}) => js(`(()=>{const d=new DataTransfer(),f=(e,t)=>e.dispatchEvent(new DragEvent(t,{bubbles:true,cancelable:true,dataTransfer:d,...${JSON.stringify(o)}}));f(${from},'dragstart');const t=${to};const took=!f(t,'dragover');if(took)f(t,'drop');return took})()`);
  // controller
  await go(box); await focus('item 3.bin'); await tap('y', 'y', 'x'); await shot('moves-menu'); await choose('Move to another folder');
  check('says how to drop it', /then press Y to move/.test(await toast()) && /Move here/.test(await hint()), await toast() + await hint()); await focus('beta'); await tap('a'); await wait(200); await shot('moves-carry');
  await tap('y'); await calm(); check('Y drops them in the open folder', has('beta', 'item 3.bin') && has('beta', 'item 4.bin') && !has('item 3.bin') && !/Move here/.test(await hint()), await toast());
  await tap('ls'); await wait(200); await choose('Undo'); await calm(); check('and it can be undone', has('item 3.bin') && !has('beta', 'item 3.bin'), await toast());
  await go(box); await focus('item 5.bin'); await tap('x'); await choose('Copy to another folder'); await tap('x'); await choose('Stop copying'); check('carrying can be stopped', /Select/.test(await hint()) && !await js('Files.state.clip'));
  // the same name
  await focus('note.txt'); await tap('x'); await choose('Copy to another'); await focus('alpha'); await tap('a'); await wait(200); await tap('y'); await wait(300); const l = await labels(); await shot('moves-same'); check('asks about the same name', /Keep both,Replace the old file,Skip it/.test(l), l);
  await choose('Replace'); await wait(700); await calm(); check('replaces it', read('alpha', 'note.txt') === 'hello pad' && !has('alpha', 'note (1).txt'), await toast());
  await tap('ls'); await wait(200); await choose('Undo'); await wait(1200); await calm(); check('undo brings the old file back', has('alpha', 'note.txt') && read('alpha', 'note.txt') === 'original' && !has('alpha', 'note (1).txt'), fs.readdirSync(at('alpha')).join());
  // mouse
  await go(box); await tap('lt'); await click('item 0.bin'); await click('item 2.bin', { shiftKey: true }); const some = (await st()).picked; await click('item 1.bin', { ctrlKey: true }); check('Shift and Ctrl select', some === 3 && (await st()).picked === 2, some);
  const took = await drag(row('item 0.bin'), row('beta')); await calm(); check('dragging moves the selection', took && has('beta', 'item 0.bin') && has('beta', 'item 2.bin') && !has('item 0.bin') && has('item 1.bin'), await toast());
  await drag(row('item 1.bin'), row('beta'), { ctrlKey: true }); await calm(); check('Ctrl and dragging copies', has('beta', 'item 1.bin') && has('item 1.bin'));
  check("a folder can't go into itself", !await drag(row('beta'), row('beta')) && has('beta'));
  check('other apps\' things are left alone', !await js(`(()=>{const d=new DataTransfer();d.setData('text/plain','x');return !${row('beta')}.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:d}))})()`));
  await go(at('beta')); check('path still reads right', await js("document.querySelector('#folderPath').textContent") === at('beta'));
  await drag(row('item 0.bin'), "[...document.querySelectorAll('#folderPath button')].at(-2)"); await calm(); check('dropping on the path moves up', has('item 0.bin'));
  await js("[...document.querySelectorAll('#folderPath button')].at(-2).click();0"); await wait(300); check('clicking the path goes there', (await st()).path === box);
  // keyboard
  await key('ArrowLeft', { altKey: true }); const back = (await st()).path; await key('ArrowRight', { altKey: true }); check('back and forward', back === at('beta') && (await st()).path === box, back);
  await focus('item 7.bin'); await key('x', { ctrlKey: true }); await go(at('beta')); await key('v', { ctrlKey: true }); await calm(); check('Ctrl X and V move', has('beta', 'item 7.bin') && !has('item 7.bin') && (await st()).name === 'item 7.bin', await toast());
  await key('a', { ctrlKey: true }); const s = await st(); check('Ctrl A selects all', s.picked === s.n && s.n > 1); await key('Delete'); check('Delete asks first', /Move to Recycle Bin/.test(await labels())); await tap('b', 'b');
  await key('F2'); check('F2 renames', await js("!document.querySelector('#osk').hidden")); await tap('b'); await wait(150);
  await go(box); await tap('x'); await choose('New text file'); await tap('a', 'menu'); await calm(); check('new text file', fs.readdirSync(box).some((n) => /^New file.\.txt$/.test(n)), fs.readdirSync(box).join());
};
