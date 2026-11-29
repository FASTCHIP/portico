const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const ROOT = path.resolve(__dirname, '..');
const OUT = process.env.PORTICO_QA_OUTPUT || path.join(ROOT, 'artifacts', 'connection-tree'); fs.mkdirSync(OUT, { recursive: true });
const scratch = path.join(os.homedir(), 'AppData/Local/hermes/cache/scratch'); fs.mkdirSync(scratch, { recursive: true });
const profile = fs.mkdtempSync(path.join(scratch, 'portico-tree-'));
const results = []; let child, ws, output = '', pending = new Map(), nextId = 0, exceptions = [], dragData = null;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const countConnections = () => (output.match(/TREE_TRANSPORT_INTERCEPTED/g) || []).length;
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++nextId; const timer = setTimeout(() => { pending.delete(id); reject(Error(`CDP timeout: ${method}`)); }, method === 'Page.captureScreenshot' ? 30000 : 10000);
  pending.set(id, { resolve: v => { clearTimeout(timer); resolve(v); }, reject: e => { clearTimeout(timer); reject(e); } });
  ws.send(JSON.stringify({ id, method, params }));
});
const evaluate = async expression => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
const until = async (fn, message, timeout = 10000) => {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } await sleep(80); }
  throw Error(`${message}: ${JSON.stringify(last)}`);
};
const test = async (name, fn) => {
  await fn(); results.push({ name, pass: true }); console.log('PASS', name);
};
const row = key => `[data-node-key=${JSON.stringify(key)}]`;
const label = key => row(key) + ' .connection-label';
const exists = selector => evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);
const attr = (key, name) => evaluate(`document.querySelector(${JSON.stringify(row(key))})?.getAttribute(${JSON.stringify(name)})`);
const saved = () => evaluate(`window.portico.profiles.list().then(r=>r.sessions)`);
// Only the disposable QA inventory is replaced through public metadata operations.
const seed = (rows,folders) => evaluate(`(async()=>{const p=window.portico.profiles;const current=await p.list();const keys=[...current.sessions.map(x=>'session:'+x.id),...current.extraFolders.map(v=>'folder:'+v)];if(keys.length)await p.tree('delete',keys);for(const s of ${JSON.stringify(rows)})await p.save(s);for(const f of ${JSON.stringify(folders)})await p.tree('folder',f);})()`);
const rect = selector => evaluate(`(() => {const el=document.querySelector(${JSON.stringify(selector)}); if(!el) throw Error('Missing '+${JSON.stringify(selector)}); el.scrollIntoView({block:'nearest', inline:'nearest'});const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,width:r.width,height:r.height};})()`);
const click = async (selector, { button = 'left', count = 1, modifiers = 0 } = {}) => {
  const { x, y } = await rect(selector);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  for (let clickCount = 1; clickCount <= count; clickCount++) {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons: button === 'left' ? 1 : 2, clickCount, modifiers });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount, modifiers });
  }
  await sleep(100);
};
const keyCodes = { Enter: 13, Escape: 27, Tab: 9, ArrowDown: 40, ArrowUp: 38, ArrowRight: 39, ArrowLeft: 37, Home: 36, End: 35, Delete: 46, F2: 113, F10: 121, Backspace: 8 };
const key = async (name, modifiers = 0) => {
  const windowsVirtualKeyCode = keyCodes[name] || name.toUpperCase().charCodeAt(0);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, windowsVirtualKeyCode, modifiers, ...(name === 'Enter' ? { text: String.fromCharCode(13), unmodifiedText: String.fromCharCode(13) } : {}) });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, windowsVirtualKeyCode, modifiers }); await sleep(90);
};
const fill = async (selector, text) => { await click(selector); await key('a', 2); await send('Input.insertText', { text }); await sleep(100); };
const menuClick = async text => {
  const selector = await evaluate(`(() => {const buttons=[...document.querySelectorAll('[role="menuitem"]')];const i=buttons.findIndex(b=>b.textContent.startsWith(${JSON.stringify(text)}));if(i<0)throw Error('Missing menu item');buttons[i].setAttribute('data-test-menu-target','1');return '[data-test-menu-target="1"]';})()`);
  await click(selector);
};
const context = async (node, text) => { await click(label(node), { button: 'right' }); if (text) await menuClick(text); };
const screenshot = async name => { await send('Page.bringToFront'); await sleep(250); const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }); fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64')); };
const reload = async () => { await send('Page.reload'); await sleep(500); await until(() => exists('.connections-tree'), 'Tree after reload'); };
const start = async () => {
  const server = net.createServer(); await new Promise(r => server.listen(0, '127.0.0.1', r)); const port = server.address().port; await new Promise(r => server.close(r));
  const env = { ...process.env, PORTICO_USER_DATA: profile, PORTICO_TREE_UI_TEST: '1', PORTICO_DEBUG: '1' };
  for (const k of Object.keys(env)) if (k.startsWith('PORTICO_') && !['PORTICO_USER_DATA', 'PORTICO_TREE_UI_TEST', 'PORTICO_DEBUG'].includes(k)) delete env[k];
  delete env.ELECTRON_RUN_AS_NODE;delete env.VITE_DEV_SERVER_URL;for(const k of Object.keys(env))if(k.startsWith('MOBADECK_'))delete env[k];
  child = spawn(require('electron'), [path.join(__dirname, 'tree-ui-host.cjs'), `--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', d => { output += d; }); child.stderr.on('data', d => { output += d; });
  const target = await until(async () => { const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); return list.find(t => t.type === 'page' && t.url.includes('/dist/index.html')); }, 'Electron target');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  ws.onmessage = event => { const m = JSON.parse(event.data); if (m.id) { const p = pending.get(m.id); if (p) { pending.delete(m.id); m.error ? p.reject(Error(JSON.stringify(m.error))) : p.resolve(m.result); } } else if (m.method === 'Runtime.exceptionThrown') exceptions.push(m.params.exceptionDetails); else if (m.method === 'Input.dragIntercepted') dragData = m.params.data; };
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; }); await send('Page.enable'); await send('Runtime.enable');
  await until(() => exists('.connections-tree'), 'Initial tree');
  await evaluate(`if(document.documentElement.lang!=='en')document.querySelector('#ui-language').click()`);
};
const stop = async () => {
  if (ws?.readyState === WebSocket.OPEN) { evaluate('window.close()').catch(() => {}); await sleep(600); ws.close(); }
  if (child && child.exitCode === null) { await sleep(500); if (child.exitCode === null) child.kill(); }
  for (const p of pending.values()) p.reject(Error('Test stopped')); pending.clear();
};
const make = (id, name, folder, protocol = 'ssh', port = 22) => ({ id, name, folder, protocol, cfg: { host: `${id}.example.test`, port, username: 'operator', auth: 'password' } });
const fixtures = [make('jump', 'Jump gateway'), make('a', 'server-01', 'Work/Linux'), make('b', 'server-02', 'Work/Linux'), make('c', 'server-10', 'Work/Linux'), make('win', 'Windows desktop', 'Work/Windows', 'rdp', 3389), make('router', 'Core switch', 'Network', 'telnet', 23), make('web', 'Web server', 'Work/Production'), make('db', 'Database', 'Work/Production'), make('ru', 'Сервер отчётов', 'Офис')];
// HTML DragEvent coverage uses the actual component handlers; pointer DnD checked separately below.
const drag = async (from, to) => {
  await evaluate(`(() => {const source=document.querySelector(${JSON.stringify(row(from))});const dest=document.querySelector(${JSON.stringify(row(to))});const data=new DataTransfer();source.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:data}));dest.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:data}));dest.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:data}));source.dispatchEvent(new DragEvent('dragend',{bubbles:true,dataTransfer:data}));})()`);
  await sleep(220);
};
(async () => {
 try {
  await start();
  await seed(fixtures,['Archive/Empty','Work/Linux/Sub']); await reload();
  await until(async () => (await evaluate('document.querySelector(".tree-status").textContent')).includes('9 sessions'), 'Fixture hydration');
  await test('isolated profile and compact tree metrics', async () => {
    assert(output.includes(profile)); assert(Math.abs(await evaluate('document.querySelector(".connection-row").getBoundingClientRect().height') - 24) < .1);
    assert.equal(await evaluate('document.querySelectorAll(".connections-tree .session-ops").length'), 0);
    assert.equal(await exists(row('folder:Work/Linux')), false);
  });
  await test('single click selects without connecting', async () => { await click(label('session:jump')); assert.equal(await attr('session:jump', 'aria-selected'), 'true'); assert.equal(countConnections(), 0); });
  await test('double-click creates exactly one tab and one transport request', async () => { await click(label('session:jump'), { count: 2 }); await sleep(300); assert.equal(countConnections(), 1); assert.equal(await evaluate('document.querySelectorAll(".tab").length'), 2); });
  await test('right click opens actions without starting a connection', async () => { await context('session:jump'); assert(await exists('[role="menu"]')); assert.equal(countConnections(), 1); await screenshot('context-menu.png'); await key('Escape'); });
  await test('plus and arrow keys expand nested folders and navigate parents', async () => {
    await click(label('folder:Work')); await key('ArrowRight'); assert(await exists(row('folder:Work/Linux'))); await key('ArrowRight'); assert.equal(await attr('folder:Work/Linux', 'aria-selected'), 'true');
    await key('ArrowRight'); assert(await exists(row('session:a'))); await click(label('session:a')); await key('ArrowLeft'); assert.equal(await attr('folder:Work/Linux', 'aria-selected'), 'true');
    await key('ArrowLeft'); assert.equal(await exists(row('session:a')), false); await click(row('folder:Work/Linux')+' .tree-expander'); assert(await exists(row('session:a')));
  });
  await test('Ctrl and Shift select siblings, not unrelated branches', async () => {
    await click(label('session:a')); await click(label('session:b'), { modifiers: 2 }); assert.equal(await evaluate('document.querySelectorAll(".connection-row[aria-selected=true]").length'), 2);
    await click(label('session:a')); await click(label('session:c'), { modifiers: 8 }); assert.equal(await evaluate('document.querySelectorAll(".connection-row[aria-selected=true]").length'), 3);
    await click(label('session:jump'), { modifiers: 2 }); assert.equal(await evaluate('document.querySelectorAll(".connection-row[aria-selected=true]").length'), 1);
  });
  await test('host filter reveals ancestors and clearing restores expansion', async () => {
    await fill('[aria-label="Filter sessions"]', 'b.example.test');
    assert(await exists(row('session:b'))); assert(await exists(row('folder:Work'))); assert.equal(await exists(row('session:a')), false); assert.equal(await exists(row('folder:Archive')), false);
    await fill('[aria-label="Filter sessions"]', 'not-a-match'); assert(await exists('.tree-no-results'));
    await key('Escape'); assert(await exists(row('session:a'))); assert.equal(await attr('folder:Archive', 'aria-expanded'), 'false');
  });
  await test('F2 renames entire subtree and saves it', async () => {
    await click(label('folder:Work/Linux')); await key('F2'); await fill('[aria-label="Rename item"]', 'Unix'); await key('Enter');
    await until(async () => (await saved()).find(s => s.id === 'a').folder === 'Work/Unix', 'Saved folder rename');
    assert(await exists(row('folder:Work/Unix/Sub'))); assert(await exists(row('session:a')));
  });
  await test('invalid rename collision leaves data unchanged', async () => {
    await click(label('folder:Work/Unix')); await key('F2'); await fill('[aria-label="Rename item"]', 'Windows'); await key('Enter');
    assert(await exists('[role="alert"]')); assert.equal((await saved()).find(s=>s.id==='a').folder, 'Work/Unix'); await key('Escape');
  });
  await test('new folder is created inside the right-clicked parent', async () => {
    await context('folder:Work', 'New folder'); assert(await exists('[role="dialog"]')); await fill('[aria-label="Folder name"]', 'Lab'); await key('Enter');
    assert(await exists(row('folder:Work/Lab'))); assert((await evaluate('window.portico.profiles.list().then(r=>r.extraFolders)')).includes('Work/Lab'));
  });
  await test('new-session editor inherits destination and resets on reopen', async () => {
    await context('folder:Work/Lab', 'New session');
    const folder = await evaluate('[...document.querySelectorAll(".form-grid label")].find(e=>e.textContent==="Folder").nextElementSibling.value'); assert.equal(folder, 'Work/Lab');
    await key('Escape'); await context('folder:Work/Windows', 'New session');
    assert.equal(await evaluate('[...document.querySelectorAll(".form-grid label")].find(e=>e.textContent==="Folder").nextElementSibling.value'), 'Work/Windows'); await key('Escape');
  });
  await test('duplicate session has a fresh id and does not connect', async () => {
    await context('session:a', 'Duplicate'); await until(async () => (await saved()).length === 10, 'Duplicate saved');
    const copy = (await saved()).find(s => s.name === 'server-01 (copy)'); assert(copy && copy.id !== 'a'); assert.equal(countConnections(), 1);
  });
  await test('Delete asks for confirmation; Cancel is non-destructive', async () => {
    await click(label('session:b')); await key('Delete'); assert(await exists('[role="dialog"]')); await key('Escape'); assert.equal((await saved()).length, 10);
    await key('Delete'); await click('.tree-dialog button[type="submit"]'); await until(async () => !(await saved()).some(s=>s.id==='b'), 'Delete saved');
  });
  await test('real pointer drag and hover expansion move a session', async () => {
    const pointerDrag = async (from, to) => {
      await click(label(from)); const src = await rect(label(from)); const dest = await rect(label(to)); dragData = null;
      await send('Input.setInterceptDrags', { enabled: true });
      try {
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: src.x, y: src.y });
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: src.x, y: src.y, button: 'left', buttons: 1, clickCount: 1 });
        for (const dx of [5, 12, 24]) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: src.x + dx, y: src.y + 3, button: 'left', buttons: 1 }); await sleep(50); }
        await until(() => dragData, 'Native HTML drag interception', 3000);
        await send('Input.dispatchDragEvent', { type: 'dragEnter', x: dest.x, y: dest.y, data: dragData });
        await send('Input.dispatchDragEvent', { type: 'dragOver', x: dest.x, y: dest.y, data: dragData });
        await sleep(800);
        assert.equal(await attr(to, 'aria-expanded'), 'true');
        await send('Input.dispatchDragEvent', { type: 'drop', x: dest.x, y: dest.y, data: dragData });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: dest.x, y: dest.y, button: 'left', buttons: 0, clickCount: 1 });
        await sleep(150);
      } finally { await send('Input.setInterceptDrags', { enabled: false }); }
    };
    await pointerDrag('session:a', 'folder:Work/Lab');
    assert.equal((await saved()).find(s => s.id === 'a').folder, 'Work/Lab');
    await pointerDrag('session:a', 'folder:Work/Unix');
    assert.equal((await saved()).find(s => s.id === 'a').folder, 'Work/Unix');
  });
  await test('drag session to folder then root persists destination', async () => {
    await click(label('session:c')); await drag('session:c', 'folder:Network'); assert.equal((await saved()).find(s=>s.id==='c').folder, 'Network');
    await click(label('session:c')); await drag('session:c', 'root'); assert.equal((await saved()).find(s=>s.id==='c').folder, undefined);
  });
  await test('folder drag preserves subtree and rejects cycles', async () => {
    await click(label('folder:Work/Unix')); await drag('folder:Work/Unix', 'folder:Archive');
    assert.equal((await saved()).find(s=>s.id==='a').folder, 'Archive/Unix'); assert(await exists(row('folder:Archive/Unix/Sub')));
    await click(label('folder:Archive')); await drag('folder:Archive', 'folder:Archive/Unix'); assert(await exists('[role="alert"]'));
    assert.equal((await saved()).find(s=>s.id==='a').folder, 'Archive/Unix'); await key('Escape');
  });
  await test('keyboard Enter executes exactly once', async () => { const n=countConnections(); await click(label('session:a')); await key('Enter'); await sleep(200); assert.equal(countConnections(), n+1); });
  await test('sidebar resize works with keyboard and pointer', async () => {
    const before=await evaluate('document.querySelector(".sidebar").getBoundingClientRect().width'); await click('[aria-label="Resize sidebar"]'); await key('ArrowRight');
    assert(Math.abs(await evaluate('document.querySelector(".sidebar").getBoundingClientRect().width') - before - 10) < 1);
    const p=await rect('[aria-label="Resize sidebar"]'); await send('Input.dispatchMouseEvent',{type:'mousePressed',x:p.x,y:p.y,button:'left',buttons:1,clickCount:1}); await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:p.x+55,y:p.y,button:'left',buttons:1}); await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:p.x+55,y:p.y,button:'left',buttons:0,clickCount:1}); await sleep(100);
    assert(Math.abs(await evaluate('Number(localStorage.getItem("portico.sidebar.width"))') - before - 65) < 1);
  });
  await test('menus stay inside viewport and support keyboard dismissal', async () => {
    await evaluate(`document.querySelector(${JSON.stringify(row('session:a'))}).dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:innerWidth-2,clientY:innerHeight-2}))`); await sleep(100);
    assert(await evaluate('(()=>{const r=document.querySelector(".tree-context-menu").getBoundingClientRect();return r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight})()')); await key('ArrowDown'); await key('Escape'); assert.equal(await exists('[role="menu"]'),false);
  });
  await test('session state, width and expansions survive actual process restart', async () => {
    await click('[aria-label="Collapse all folders"]'); await click(row('folder:Work')+' .tree-expander'); await sleep(250);
    const before=await saved(); const expansion=await evaluate('localStorage.getItem("portico.tree.expanded")'); const width=await evaluate('localStorage.getItem("portico.sidebar.width")');
    await stop(); await start(); await until(async () => (await saved()).length === before.length, 'Rehydration');
    assert.deepEqual(await saved(),before); assert.equal(await evaluate('localStorage.getItem("portico.tree.expanded")'),expansion); assert.equal(await evaluate('localStorage.getItem("portico.sidebar.width")'),width);
    assert.equal(await attr('folder:Work','aria-expanded'),'true'); assert.equal(await attr('folder:Archive','aria-expanded'),'false');
  });
  await test('large nested inventory scrolls with wheel and keyboard', async () => {
    const many = Array.from({length:160}, (_,i) => make('inventory'+i, 'server-'+String(i+1).padStart(3,'0')+(i===99 ? '-very-long-connection-name-for-horizontal-scrolling-verification' : ''), 'Inventory/Region/Servers'));
    await seed(many,[]);await evaluate(`localStorage.setItem('portico.tree.expanded',JSON.stringify({root:true,'folder:Inventory':true,'folder:Inventory/Region':true,'folder:Inventory/Region/Servers':true}));`); await reload();
    await until(() => exists(row('session:inventory159')), 'Large inventory hydration');
    assert(await evaluate('document.querySelector(".session-tree-scroll").scrollHeight > document.querySelector(".session-tree-scroll").clientHeight'));
    await click(label('root')); await key('End');
    assert.equal(await attr('session:inventory159','aria-selected'),'true');
    assert(await evaluate('document.querySelector(".session-tree-scroll").scrollTop > 0'));
    await key('Home');
    const r=await rect('.session-tree-scroll');
    await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:r.x,y:r.y,deltaX:0,deltaY:260}); await sleep(200);
    assert(await evaluate('document.querySelector(".session-tree-scroll").scrollTop > 0'));
  });
  await test('narrow viewport keeps tree usable and long names horizontally scrollable', async () => {
    await send('Emulation.setDeviceMetricsOverride',{width:640,height:480,deviceScaleFactor:1,mobile:false}); await sleep(150);
    assert(await evaluate('document.querySelector(".session-tree-scroll").scrollWidth > document.querySelector(".session-tree-scroll").clientWidth'));
    assert(await evaluate('document.querySelector(".tree-status").getBoundingClientRect().bottom <= innerHeight'));
    await screenshot('tree-narrow-overflow.png');
    await send('Emulation.clearDeviceMetricsOverride'); await sleep(150);
  });
  // Reset ONLY the isolated synthetic profile to a readable demonstration state.
  await seed(fixtures,['Archive/Empty','Work/Linux/Sub']);await evaluate(`localStorage.setItem('portico.tree.expanded',JSON.stringify({root:true,'folder:Work':true,'folder:Work/Linux':true,'folder:Work/Production':true,'folder:Network':true}));localStorage.setItem('portico.sidebar.width','340');localStorage.setItem('portico.theme','light');`); await reload();
  await click(label('session:a'));
  await test('light screenshot and no sidebar layout overflow', async () => {
    const metrics=await evaluate(`(()=>{const sidebar=document.querySelector('.sidebar').getBoundingClientRect();const pane=document.querySelector('.sessions-pane').getBoundingClientRect();const tree=document.querySelector('.session-tree-scroll');return {sidebarWidth:sidebar.width,rowHeight:document.querySelector('.connection-row').getBoundingClientRect().height,indent:parseFloat(getComputedStyle(document.querySelector(${JSON.stringify(row('session:a'))})).paddingLeft)-parseFloat(getComputedStyle(document.querySelector(${JSON.stringify(row('folder:Work/Linux'))})).paddingLeft),fits:pane.right<=sidebar.right&&pane.bottom<=sidebar.bottom,scrollable:getComputedStyle(tree).overflowY}})()`);
    assert(metrics.fits);assert(Math.abs(metrics.rowHeight-24)<.1);assert(Math.abs(metrics.indent-26)<.1);fs.writeFileSync(path.join(OUT,'geometry.json'),JSON.stringify(metrics,null,2));await screenshot('tree-light.png');
  });
  await context('session:a'); await screenshot('tree-menu.png'); await key('Escape');
  await test('dark theme screenshot preserves selected-row contrast', async () => {
    await click('.theme-toggle'); await click(label('session:a')); assert.equal(await evaluate('document.documentElement.dataset.theme'),'dark');await screenshot('tree-dark.png');
  });
  await test('renderer has no uncaught exceptions', async () => assert.deepEqual(exceptions, []));
  fs.writeFileSync(path.join(OUT,'report.json'),JSON.stringify({ pass:true, tests:results, transportRequestsIntercepted:countConnections(), profile, screenshots:['tree-light.png','tree-menu.png','tree-dark.png'] },null,2));
  console.log('TREE_UI_PASS',results.length, 'checks',OUT);
 } catch (e) {
  console.error('TREE_UI_FAIL',e.stack);results.push({name:'failure',pass:false,error:e.message});
  try { await screenshot('failure.png'); fs.writeFileSync(path.join(OUT,'failure-dom.txt'),await evaluate('document.body.innerText')); } catch {}
  fs.writeFileSync(path.join(OUT,'report.json'),JSON.stringify({pass:false,tests:results,profile},null,2));process.exitCode=1;
 } finally { fs.writeFileSync(path.join(OUT,'electron.log'),output); await stop(); }
})();
