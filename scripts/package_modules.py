"""Copy just the external main/MCP npm roots and their lockfile closure on Windows."""
import json
import shutil
from pathlib import Path

ROOTS = ('node-pty', 'ssh2', '@modelcontextprotocol/sdk')


def stage_windows_modules(root, dest):
    root, dest = Path(root), Path(dest)
    locked = json.loads((root/'package-lock.json').read_text(encoding='utf-8'))['packages']
    done = set()
    def resolve(parent, name, optional):
        for ancestor in (parent, *parent.parents):
            if ancestor != root and root not in ancestor.parents: break
            if ancestor.name == 'node_modules': continue
            candidate = ancestor / 'node_modules' / name
            if (candidate/'package.json').is_file(): return candidate
        if not optional: raise ValueError(f'Cannot stage required runtime dependency {name} for {parent}')
        return None

    def visit(src):
        if src in done: return
        done.add(src)
        rel = src.relative_to(root)
        manifest = json.loads((src/'package.json').read_text(encoding='utf-8'))
        pinned = locked.get(rel.as_posix())
        if not pinned or pinned.get('version') != manifest.get('version'):
            raise ValueError(f'Installed version does not match lockfile: {rel}')
        target = dest / src.relative_to(root/'node_modules')
        ignore = ['node_modules','.bin','.package-lock.json','.git','*.cmd','*.ps1']
        if manifest['name'] == 'node-pty':
            ignore += ['build','deps','src','third_party','darwin-*','win32-arm64','*.pdb']
        # Native build directories contain user-specific MSBuild symbols, object files and state.
        # Keep only the actual optional binding, in the location expected by the JS loader.
        addons = {
            'ssh2': 'lib/protocol/crypto/build/Release/sshcrypto.node',
            'cpu-features': 'build/Release/cpufeatures.node',
        }
        addon = addons.get(manifest['name'])
        if addon: ignore += ['build','test','tests','examples','benchmark','benchmarks']
        if manifest['name'] == 'cpu-features': ignore.append('buildcheck.gypi')  # Generated compiler probe, not used by the JS loader.
        shutil.copytree(src, target, ignore=shutil.ignore_patterns(*ignore))
        if addon and (src/addon).is_file():
            (target/addon).parent.mkdir(parents=True,exist_ok=True)
            shutil.copyfile(src/addon,target/addon)
        dependencies = dict.fromkeys(pinned.get('dependencies',{}), False)
        for dep in pinned.get('peerDependencies',{}):
            dependencies.setdefault(dep,pinned.get('peerDependenciesMeta',{}).get(dep,{}).get('optional',False))
        dependencies.update(dict.fromkeys(pinned.get('optionalDependencies',{}),True))
        for name, optional in dependencies.items():
            child = resolve(src,name,optional)
            if child is not None: visit(child)

    for name in ROOTS: visit(resolve(root,name,False))
    prebuilt = dest/'node-pty/prebuilds/win32-x64'
    if not (prebuilt/'conpty.node').is_file() or not (prebuilt/'pty.node').is_file():
        raise ValueError('Missing Windows x64 PTY binary')
    return len(done)
