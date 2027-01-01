// Undo in the file explorer. Deleted test items go to the real Recycle Bin and come straight back out.
const fs = require('fs'), path = require('path');
module.exports = async ({ js, tap, go, focus, choose, check, shot, wait, box, st }) => {
  const at = (...p) => path.join(box, ...p), has = (...p) => fs.existsSync(at(...p)), toast = () => js("document.querySelector('#toast').textContent");
  const calm = async () => { await wait(150); for (let k = 0; k < 80 && await js('!!Files.state.busy'); k++) await wait(100); await wait(250); };
  const undo = async () => { await tap('ls'); await wait(200); await choose('Undo'); await calm(); };
  await go(box); await tap('ls'); check('nothing to undo at first', /Nothing to undo/.test(await toast()));
  fs.writeFileSync(at('alpha', 'inner.txt'), 'precious');
  await focus('alpha'); await tap('x'); await choose('Delete'); await choose('Move to Recycle Bin'); await calm(); check('delete offers undo', !has('alpha') && /to undo/.test(await toast()), await toast()); await shot('undo');
  await undo(); check('deleted folder comes back whole', has('alpha') && fs.readFileSync(at('alpha', 'inner.txt'), 'utf8') === 'precious' && (await st()).name === 'alpha', JSON.stringify(await st()));
  await focus('item 3.bin'); await tap('y', 'y', 'x'); await choose('Delete'); await choose('Move to Recycle Bin'); await calm(); const gone = !has('item 3.bin') && !has('item 4.bin'); await undo(); check('several items come back', gone && has('item 3.bin') && fs.statSync(at('item 4.bin')).size === 396);
  await focus('item 5.bin'); await tap('x'); await choose('Delete'); await choose('Move to Recycle Bin'); await calm(); fs.writeFileSync(at('item 5.bin'), 'new one'); await undo(); check('never overwrites a newer file', fs.readFileSync(at('item 5.bin'), 'utf8') === 'new one' && has('item 5 (1).bin'));
  await focus('item 7.bin'); await tap('x'); await choose('Cut'); await go(at('beta')); await tap('x'); await choose('Paste'); await calm(); const moved = has('beta', 'item 7.bin') && !has('item 7.bin'); await undo(); check('move is undone', moved && has('item 7.bin') && !has('beta', 'item 7.bin') && (await st()).path === box, JSON.stringify(await st()));
  await focus('item 8.bin'); await tap('x'); await choose('Rename'); await tap('a', 'menu'); await calm(); const renamed = has('item 8q.bin'); await tap('x'); await choose('Undo renaming'); await choose('Undo'); await calm(); check('rename is undone', renamed && has('item 8.bin') && !has('item 8q.bin'), fs.readdirSync(box).join());
  await focus('item 9.bin'); await tap('x'); await choose('Copy'); await go(at('beta')); await tap('x'); await choose('Paste'); await calm(); const copied = has('beta', 'item 9.bin'); await undo(); check('copy is undone, original stays', copied && !has('beta', 'item 9.bin') && has('item 9.bin'));
  await tap('ls'); check('each step is undone once', /Nothing to undo/.test(await toast()), await toast());
};
