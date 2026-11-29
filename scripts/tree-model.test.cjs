const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');
const Module = require('node:module');
const path = require('node:path');
const { outputFiles } = buildSync({ entryPoints: [path.join(__dirname, '../src/sessionTreeModel.ts')], bundle: true, platform: 'node', format: 'cjs', write: false });
const m = new Module('tree-model-test', module); m.filename = __filename; m.paths = module.paths; m._compile(outputFiles[0].text, __filename);
const model = m.exports;
const s = (id, folder, name = id) => ({ id, name, protocol: 'ssh', cfg: { host: `${id}.example.test`, port: 22, username: 'operator', auth: 'password' }, folder });
const fixture = () => ({ sessions: [s('a', 'Work/Linux'), s('b', 'Work/Linux'), s('r', undefined), s('w', 'Work/Windows')], extraFolders: ['Archive/Empty', 'Work/Linux/Sub'] });

test('nested paths build real parent-child hierarchy including implicit and empty folders', () => {
  const tree = model.buildTree(fixture()); const index = model.indexTree(tree);
  assert.equal(index.get('folder:Work/Linux').parent, 'folder:Work');
  assert.equal(index.get('session:a').parent, 'folder:Work/Linux');
  assert.equal(index.get('folder:Archive/Empty').children.length, 0);
  assert.equal(index.size, 11);
});
test('folder-first natural sort', () => {
  const root = model.buildTree({ sessions: [s('10', undefined, 'host10'), s('2', undefined, 'host2')], extraFolders: ['Z'] });
  assert.deepEqual(root.children.map(n => n.name), ['Z', 'host2', 'host10']);
});
test('collapse hides descendants, root stays accessible', () => {
  const root = model.buildTree(fixture());
  assert.deepEqual(model.flattenTree(root, {}).map(r => r.node.key), ['root', 'folder:Archive', 'folder:Work', 'session:r']);
  assert.equal(model.flattenTree(root, { root: false }).length, 1);
});
test('search retains ancestors, searches host/user/folder and removes unrelated branches', () => {
  const tree = model.filterTree(model.buildTree(fixture()), 'a.example.test');
  assert.deepEqual(model.flattenTree(tree, {}, true).map(r => r.node.key), ['root', 'folder:Work', 'folder:Work/Linux', 'session:a']);
  assert.equal(model.indexTree(model.filterTree(model.buildTree(fixture()), 'operator')).has('session:b'), true);
  assert.equal(model.indexTree(model.filterTree(model.buildTree(fixture()), 'linux')).has('folder:Work/Linux/Sub'), true);
});
test('rename folder updates complete subtree, preserves IDs, credentials and other branches', () => {
  const input = fixture(); input.sessions[0].cfg.password = 'fixture-only';
  const out = model.renameTreeNode(input, 'folder:Work/Linux', 'Unix');
  assert.equal(out.sessions[0].folder, 'Work/Unix'); assert.equal(out.sessions[0].id, 'a'); assert.equal(out.sessions[0].cfg.password, 'fixture-only');
  assert(out.extraFolders.includes('Work/Unix/Sub')); assert.equal(out.sessions[3].folder, 'Work/Windows');
  assert.equal(input.sessions[0].folder, 'Work/Linux');
});
test('rename rejects empty, slash and collision without mutating input', () => {
  const input = fixture(); const snapshot = JSON.stringify(input);
  for (const name of ['', '..', 'a/b', 'a\\b', 'Windows']) assert.throws(() => model.renameTreeNode(input, 'folder:Work/Linux', name));
  assert.equal(JSON.stringify(input), snapshot);
});
test('moving sessions leaves the source folder even after its last session is gone', () => {
  const out = model.relocateTree(fixture(), ['session:w'], 'Archive');
  assert.equal(out.sessions[3].folder, 'Archive'); assert(out.extraFolders.includes('Work/Windows'));
});
test('moving folder moves all descendants and empty subfolders', () => {
  const out = model.relocateTree(fixture(), ['folder:Work/Linux', 'session:a'], 'Archive');
  assert.equal(out.sessions[0].folder, 'Archive/Linux'); assert.equal(out.sessions[1].folder, 'Archive/Linux');
  assert(out.extraFolders.includes('Archive/Linux/Sub')); assert(!out.extraFolders.includes('Work/Linux'));
});
test('folder cycles and collisions are rejected atomically', () => {
  const input = fixture(); const snapshot = JSON.stringify(input);
  assert.throws(() => model.relocateTree(input, ['folder:Work'], 'Work/Linux'));
  assert.throws(() => model.relocateTree(input, ['folder:Work'], 'Work'));
  assert.throws(() => model.relocateTree({ ...input, extraFolders: [...input.extraFolders, 'Archive/Linux'] }, ['folder:Work/Linux'], 'Archive'));
  assert.equal(JSON.stringify(input), snapshot);
});
test('moving to current parent and root are safe', () => {
  const out = model.relocateTree(fixture(), ['folder:Work/Linux'], 'Work');
  assert.equal(out.sessions[0].folder, 'Work/Linux');
  const root = model.relocateTree(out, ['session:a'], ''); assert.equal(root.sessions[0].folder, undefined);
});
test('delete subtree removes only contained sessions and folders', () => {
  const out = model.deleteTreeNodes(fixture(), ['folder:Work/Linux']);
  assert.deepEqual(out.sessions.map(s => s.id), ['r', 'w']); assert(out.extraFolders.includes('Work'));
  assert(!out.extraFolders.some(p => p.startsWith('Work/Linux')));
});
test('root delete does not delete everything', () => assert.equal(model.deleteTreeNodes(fixture(), ['root']).sessions.length, 4));
test('duplicate folder creates independent IDs and nested config objects', () => {
  const input = fixture(); let i = 0;
  const result = model.duplicateTreeNodes(input, ['folder:Work/Linux'], () => `copy${++i}`);
  assert.equal(result.data.sessions.length, 6); assert.deepEqual(result.keys, ['folder:Work/Linux (copy)']);
  assert(result.data.extraFolders.includes('Work/Linux (copy)/Sub'));
  result.data.sessions[4].cfg.username = 'changed'; assert.equal(input.sessions[0].cfg.username, 'operator');
});
test('duplicate sessions uses fresh IDs and collision-free names', () => {
  let i = 0; const first = model.duplicateTreeNodes(fixture(), ['session:a'], () => `dup${++i}`);
  const second = model.duplicateTreeNodes(first.data, ['session:a'], () => `dup${++i}`);
  assert.equal(second.data.sessions.at(-1).name, 'a (copy 2)'); assert.equal(new Set(second.data.sessions.map(s => s.id)).size, 6);
});
test('backslash folder paths are interpreted consistently without rewriting source', () => {
  const input = { sessions: [s('legacy', 'Parent\\Child')], extraFolders: [] };
  assert(model.indexTree(model.buildTree(input)).has('folder:Parent/Child'));
  assert.equal(input.sessions[0].folder, 'Parent\\Child');
});
