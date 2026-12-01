// Electron-only test host. No renderer hooks or transport mocks enter production bundles.
const { app, ipcMain } = require('electron');
require('./security-qa/env.cjs');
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
