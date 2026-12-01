// The Node parent selected app-data and Chromium paths before spawning Electron.
const {app}=require('electron'), fs=require('node:fs'),path=require('node:path');
const {bindElectron}=require('./isolation.cjs');
const box=bindElectron(app);
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
const output = process.env.PORTICO_QA_OUTPUT || path.join(box.base,'results');
fs.mkdirSync(output, { recursive: true });
module.exports = { ...box, output };
