import {t as trUi,t,isRu} from "../uiLang";
import { useEffect, useRef, useState } from "react";
import { useStore, type SavedSession } from "../store";
export default function ImportModal() {
  const { importOpen, setImportOpen, applyProfiles, pushLog, profileReady } = useStore();
  const [rows, setRows] = useState<SavedSession[]>([]),
    [picked, setPicked] = useState<Set<number>>(new Set()),
    [token, setToken] = useState("");
  const [secret, setSecret] = useState(false),
    [busy, setBusy] = useState(false),
    [info, setInfo] = useState(""),
    [folderCount, setFolderCount] = useState(0);
  const gen = useRef(0);
  useEffect(() => {
    if (!importOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setImportOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      ++gen.current;
      window.removeEventListener("keydown", onKey);
      window.portico.profiles.discardPreview();
      setRows([]);
      setToken("");
      setPicked(new Set());
      setFolderCount(0);
      setSecret(false);
      setBusy(false);
      setInfo("");
    };
  }, [importOpen, setImportOpen]);
  if (!importOpen) return null;
  const task = async (fn: (current: () => boolean) => Promise<void>) => {
    const n = ++gen.current;
    const current = () => gen.current === n;
    setBusy(true);
    setInfo("");
    try {
      await fn(current);
    } catch (e) {
      if (current()) setInfo(String(e));
    } finally {
      if (current()) setBusy(false);
    }
  };
  const preview = (source: "json" | "putty" | "moba") =>
    task(async (current) => {
      setRows([]);
      setToken("");
      setPicked(new Set());
      setFolderCount(0);
      const r = await window.portico.profiles.preview(source);
      if (!current() || r.canceled) return;
      setRows(r.sessions);
      setFolderCount(r.folderCount);
      setPicked(new Set(r.sessions.map((_: unknown, i: number) => i)));
      setToken(r.token);
      setInfo(isRu ? `Подключений: ${r.sessions.length}; папок: ${r.folderCount}; пропущено: ${r.skipped ?? 0}` : `${r.sessions.length} sessions; ${r.folderCount} folders; skipped: ${r.skipped ?? 0}`);
    });
  const commit = () =>
    task(async (current) => {
      const r = await window.portico.profiles.import(token, [...picked]);
      applyProfiles(r);
      pushLog(`Imported ${r.added} sessions; ${picked.size - r.added} duplicates skipped`);
      if (current()) setImportOpen(false);
    });
  const exportNow = () =>
    task(async (current) => {
      const include = secret;
      setSecret(false);
      const r = await window.portico.profiles.export(include);
      if (current() && r.ok) {
        setInfo(`Exported to ${r.path}`);
        pushLog(`Exported sessions ${include ? "with" : "without"} credentials`);
      }
    });
  return (
    <div className="modal-backdrop" onClick={() => setImportOpen(false)}>
      <div className="modal editor-modal import-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-title">{trUi("Import / Export sessions")}</div>
        <div className="modal-body">
          <div className="editor-note">{t("MobaXterm: bookmarks only; passwords are not imported.")}</div>
          <div className="import-row"><button id="import-mobaxterm" disabled={busy || !profileReady} onClick={()=>preview("moba")}>{t("Open MobaXterm file…")}</button>
            <button disabled={busy || !profileReady} onClick={() => preview("putty")}>{trUi("Import from PuTTY (registry)")}</button>
            <button disabled={busy || !profileReady} onClick={() => preview("json")}>{trUi("Import Portico JSON…")}</button>
            <button disabled={busy || !profileReady} onClick={exportNow}>{trUi("Export sessions JSON…")}</button>
          </div>
          <label className="modal-row">
            <input type="checkbox" checked={secret} onChange={(e) => setSecret(e.target.checked)} />{trUi("Include passwords in this export only")}</label>
          <div className="editor-note">
            {secret
              ? trUi("The file will contain readable passwords. A native confirmation is required.")
              : trUi("Passwords and key passphrases are omitted by default.")}
          </div>
          {info && <div className="editor-note">{info}</div>}
          {!!rows.length && (
            <div className="import-preview">
              <table className="tunnel-table">
                <thead>
                  <tr>
                    <th></th>
                    <th>{trUi("Name")}</th>
                    <th>{trUi("Host")}</th>
                    <th>{trUi("User")}</th>
                    <th>{trUi("Folder")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i}>
                      <td>
                        <input
                          type="checkbox"
                          checked={picked.has(i)}
                          onChange={() =>
                            setPicked((v) => {
                              const n = new Set(v);
                              if (n.has(i)) n.delete(i);
                              else n.add(i);
                              return n;
                            })
                          }
                        />
                      </td>
                      <td>{r.name}</td>
                      <td>
                        {r.cfg.host}:{r.cfg.port}
                      </td>
                      <td>{r.cfg.username}</td>
                      <td>{r.folder}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <div className="modal-buttons">
          <button onClick={() => setImportOpen(false)}>{trUi("Cancel")}</button>
          <button disabled={busy || !token || (!picked.size && !folderCount)} onClick={commit}>
            {isRu ? `Импортировать: ${picked.size}` : `Import ${picked.size} sessions`}
          </button>
        </div>
      </div>
    </div>
  );
}
