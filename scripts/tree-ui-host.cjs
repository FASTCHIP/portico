// Electron-only test host. No renderer hooks or transport mocks enter production bundles.
const { app, ipcMain } = require('electron');
if (!process.env.PORTICO_USER_DATA || !process.env.PORTICO_TREE_UI_TEST) throw Error('Isolated test profile required');
const path = require('node:path');
const profile = path.resolve(process.env.PORTICO_USER_DATA);
if (!/^portico-tree-/.test(path.basename(profile))) throw Error('Invalid QA profile');
app.setPath('userData', profile); app.setPath('sessionData', profile);
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
require('../dist-electron/main.js');
app.whenReady().then(() => {
  for (const channel of ['ssh:connect', 'telnet:connect', 'rdp:connect', 'pty:start']) {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, () => {
      console.log('TREE_TRANSPORT_INTERCEPTED', channel);
      return { ok: false, error: 'Transport deliberately disabled by tree UI test' };
    });
  }
  console.log('TREE_TEST_PROFILE', app.getPath('userData'));
});
setTimeout(() => { console.error('TREE_TEST_WATCHDOG'); app.exit(3); }, 180000).unref();
