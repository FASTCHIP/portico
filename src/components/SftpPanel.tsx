import {isRu,t as trUi} from "../uiLang";
import { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "../store";

interface Entry {
  name: string;
  isDir: boolean;
  size: number;
  mtime: number;
  longname: string;
}

function Branch({e,dir,sessionId,busy,transfer,enter,depth}:{e:Entry;dir:string;sessionId:string;busy:boolean;transfer:(n?:string,d?:string)=>Promise<void>;enter:(p:string)=>Promise<void>;depth:number}){
 const [open,O]=useState(false),[rows,R]=useState<Entry[]|null>(null),[err,E]=useState('');
 const full=(dir.endsWith('/')?dir:dir+'/')+e.name;
 useEffect(()=>{let live=true;if(open){R(null);E('');window.portico.sftp.list(sessionId,full).then(r=>{if(!live)return;if(r.error)E(String(r.error));else R(r.entries)}).catch(x=>{if(live)E(String(x))});}return ()=>{live=false}},[open,sessionId,full]);
 return <div><div className="sftp-entry" data-drop-dir={e.isDir?full:dir} style={{paddingLeft:4+Math.min(depth,12)*12}}><button className="mini-btn" disabled={busy} aria-label={e.isDir?(open?'Свернуть':'Раскрыть'):'Скачать'} aria-expanded={e.isDir?open:undefined} onClick={()=>e.isDir?O(!open):void transfer(e.name,dir)}>{e.isDir?(open?'−':'+'):'↓'}</button><span className="sftp-icon">{e.isDir?'📁':'📄'}</span><span className="sftp-name" title={full} onDoubleClick={()=>{if(busy)return;if(e.isDir)void enter(full);else if(e.size<=2097152&&(/\.(txt|conf|cfg|ini|json|log|xml|ya?ml|toml|md|sh|ps1|py|css|js|ts|html|properties|service)$/i.test(e.name)||/^(Dockerfile|Makefile|hosts|fstab|README)$/i.test(e.name)))window.dispatchEvent(new CustomEvent('remote-text-editor',{detail:{id:sessionId,dir,name:e.name}}));else void transfer(e.name,dir)}} onClick={()=>{if(e.isDir)O(!open)}}>{e.name}</span>{e.isDir?<button disabled={busy} className="mini-btn" title={trUi('Upload file here')} onClick={()=>void transfer(undefined,full)}>↑</button>:<span className="sftp-size">{fmtSize(e.size)}</span>}{!e.isDir&&<button className="mini-btn sftp-edit" disabled={busy} title={isRu?'Изменить текстовый файл':'Edit text file'} onClick={()=>window.dispatchEvent(new CustomEvent('remote-text-editor',{detail:{id:sessionId,dir,name:e.name}}))}>✎</button>}<button className="mini-btn sftp-delete" disabled={busy} title={isRu?'Удалить':'Delete'} onClick={async()=>{try{if(await window.portico.sftp.remove(sessionId,dir,e.name))await enter(dir)}catch(x){E(String(x))}}}>×</button></div>{!open&&err&&<div className="sftp-error">{err}</div>}{open&&<div>{err?<div className="sftp-error">{err}</div>:rows===null?<small>{trUi('Loading…')}</small>:rows.length===0?<small>{isRu?'Пустая папка':'Empty folder'}</small>:rows.map(child=><Branch key={child.name} e={child} dir={full} sessionId={sessionId} busy={busy} enter={enter} transfer={transfer} depth={depth+1}/>)}</div>}</div>
}
function fmtSize(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} K`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} M`;
  return `${(n / 1024 / 1024 / 1024).toFixed(1)} G`;
}

export default function SftpPanel() {
  const { tabs, activeId, focusedPane } = useStore();
  const active = tabs.find((t) => t.id === activeId);
  const pane = active?.panes.find((p) => p.id === focusedPane?.paneId) ?? active?.panes[0];
  return pane?.kind === "ssh" && pane.alive && pane.sshReady ? (
    <Directory key={pane.id} sessionId={pane.id} />
  ) : (
    <div className="tree-empty">{trUi("Open an SSH session to browse its files.")}</div>
  );
}
function Directory({ sessionId }: { sessionId: string }) {
  const pushLog = useStore((s) => s.pushLog),
    generation = useRef(0);
  const [path, setPath] = useState(".");
  const [realPath, setRealPath] = useState("");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    async (p: string) => {
      const n = ++generation.current;
      setBusy(true);
      setError("");
      setEntries([]);
      setRealPath("");
      try {
        const r = await window.portico.sftp.list(sessionId, p);
        if (n !== generation.current) return;
        if (r.error) throw Error(r.error);
        setRealPath(r.path);
        setEntries(r.entries);
        setPath(r.path);
      } catch (e) {
        if (n === generation.current) setError(String(e));
      } finally {
        if (n === generation.current) setBusy(false);
      }
    },
    [sessionId],
  );
  useEffect(() => {
    void load(".");
    return () => {
      ++generation.current;
    };
  }, [load]);
  const up = () => load(realPath.replace(/\/[^/]+\/?$/, "") || "/");
  const transfer = async (name?: string, dir=realPath,file?:File) => {
    if (!realPath || busy) return;
    const n = ++generation.current;
    setBusy(true);
    setError("");
    try {
      const r = name
        ? await window.portico.sftp.download(sessionId, dir, name)
        : file?await window.portico.sftp.dropFile(sessionId,dir,file):await window.portico.sftp.upload(sessionId, dir);
      if (n !== generation.current) return;
      if (r.error) throw Error(r.error);
      if (r.canceled) return;
      pushLog(
        name
          ? `Downloaded ${name} (${r.bytes} bytes) → ${r.path}`
          : `Uploaded ${r.name} (${r.bytes} bytes) → ${dir}`,
      );
      if (!name) await load(realPath);
    } catch (e) {
      if (n === generation.current) setError(String(e));
    } finally {
      if (n === generation.current) setBusy(false);
    }
  };
  return (
    <div className="sftp" onDragOver={e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault()}} onDrop={e=>{e.preventDefault();if(e.dataTransfer.files.length!==1){setError(isRu?'Перетащите один файл':'Drop one file at a time');return}void transfer(undefined,(e.target as HTMLElement).closest<HTMLElement>('[data-drop-dir]')?.dataset.dropDir||realPath,e.dataTransfer.files[0])}}>
      <div className="sftp-pathrow">
        <button className="mini-btn" disabled={busy || !realPath} onClick={up} title={trUi("Parent directory")}>
          ⬆
        </button>
        <input
          className="sidebar-search"
          value={path}
          onChange={(e) => setPath(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && load(path)}
        />
        <button className="mini-btn" onClick={() => load(path)} title={trUi("Refresh")}>
          ⟳
        </button>
        <button
          className="mini-btn"
          title={trUi("Upload file here")}
          disabled={busy || !realPath}
          onClick={() => void transfer()}
        >
          {isRu?'Отправить ↑':'Upload ↑'}
        </button>
      </div>
      {error && <div className="sftp-error">{error}</div>}
      <div className="sftp-list">
        {busy && <div className="tree-empty">{trUi("Loading…")}</div>}
        {!busy &&
          entries.map((e) => (
            <Branch key={e.name} e={e} dir={realPath} sessionId={sessionId} busy={busy} transfer={transfer} enter={load} depth={0}/>
          ))}
      </div>
    </div>
  );
}
