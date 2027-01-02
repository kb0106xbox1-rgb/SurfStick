const { contextBridge, ipcRenderer } = require('electron');
const channels = ['focus', 'download', 'new-tab', 'blocked-permission', 'cursor', 'job', 'found', 'drives', 'space', 'apps', 'dupes', 'update'];
contextBridge.exposeInMainWorld('pc', {
  async call(name, ...args) {
    const r = await ipcRenderer.invoke('api', name, ...args);
    if (r.error) throw new Error(r.error);
    return r.value;
  },
  on(channel, fn) { if (channels.includes(channel)) ipcRenderer.on(channel, (_e, data) => fn(data)); }
});
