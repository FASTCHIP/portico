import {readPrefs} from './Preferences';
import RdpSessionEditor from './RdpSessionEditor';
import { ProtocolBar } from './ConnectionDialogs';
import {isRu,t as trUi} from "../uiLang";
import { useEffect, useState } from "react";
import { useStore, type SavedSession, type SshConfig } from "../store";

const blank: SshConfig = { host: "", port: 22, username: "", auth: "password", password: "" };

export default function SessionEditor() {
  const open=useStore(s=>s.editorOpen), session=useStore(s=>s.editingSession), folder=useStore(s=>s.editorFolder);
  return open ? <SessionDraft key={session?.id??'new'} editingSession={session} editorFolder={folder}/> : null;
}
function SessionDraft({editingSession,editorFolder}:{editingSession:SavedSession|null;editorFolder:string}) {
  const {saveSession,openEditor,connectSession}=useStore();
  const [accounts,A]=useState<{id:string;name:string;username:string}[]>([]),[pick,P]=useState(''),[create,C]=useState(''),[remember,R]=useState(!editingSession);
  const [saving,setSaving]=useState(false),[name,setName]=useState(editingSession?.name??'');
  const [cfg,setCfg]=useState<SshConfig>(()=>editingSession?.cfg??{...blank,rdpQuality:readPrefs().quality});
  const [useJump,setUseJump]=useState(!!editingSession?.cfg.jump?.host);
  const [jump,setJump]=useState<SshConfig>(()=>editingSession?.cfg.jump??{host:'',port:22,username:'',auth:'password'});
  const [folder,setFolder]=useState(editingSession?.folder??editorFolder);
  const [proto,setProto]=useState<SavedSession['protocol']>(editingSession?.protocol??'ssh');
  const [originalCredentials,allowOriginal]=useState(true);
  useEffect(()=>{if(proto!=='ssh')return;let live=true;window.portico.accounts.list().then(a=>{if(live)A(a)}).catch(()=>{});return()=>{live=false}},[proto]);
  useEffect(()=>{if(proto==='rdp')return;const onKey=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!saving&&!document.querySelector('dialog[open]'))openEditor(null)};
    window.addEventListener('keydown',onKey);return()=>window.removeEventListener('keydown',onKey)
  },[openEditor,saving,proto]);
  const set = (patch: Partial<SshConfig>) => setCfg((c) => ({ ...c, ...patch }));
  const route = (c: SshConfig) => {
    const one = (t: SshConfig | null | undefined) =>
      t ? [t.host, t.port, t.username, t.auth, t.privateKeyPath ?? ""] : null;
    return JSON.stringify([one(c), one(c.jump)]);
  };
  const sameRoute =
    !!editingSession &&
    proto === editingSession.protocol &&
    route({ ...cfg, jump: useJump ? jump : null }) === route(editingSession.cfg);
  function changeProtocol(p:SavedSession['protocol'], draft?:{host:string;port:number;username:string;name:string;folder:string}) {
    const oldPort=draft?.port??cfg.port, standard=[22,23,3389].includes(oldPort)||!oldPort;
    const port=standard?({ssh:22,telnet:23,rdp:3389}[p]):oldPort;
    allowOriginal(false);P('');C('');R(p==='ssh'&&!editingSession);setUseJump(false);setJump({host:'',port:22,username:'',auth:'password'});
    setCfg({host:draft?.host??cfg.host,port,username:draft?.username??cfg.username,auth:'password',password:'',passphrase:'',jump:null,autoLogin:false});
    if(draft){setName(draft.name);setFolder(draft.folder)}setProto(p);
  }
  if(proto==='rdp')return <RdpSessionEditor key={editingSession?.id??'new-rdp'} initial={editingSession} keepOriginal={originalCredentials}
      host={cfg.host} port={cfg.port} username={cfg.username} initialName={name} initialFolder={folder}
      onSwitch={changeProtocol} onClose={()=>openEditor(null)}/>;
  const portValue = Number(cfg.port);
  const portOk = Number.isInteger(portValue) && portValue >= 1 && portValue <= 65535;
  const valid = (proto === "ssh" ? !!(cfg.host.trim() && cfg.username.trim()) : !!cfg.host.trim()) && portOk;

  const build = (): SavedSession => ({
    id: editingSession?.id ?? `sess-${crypto.randomUUID()}`,
    name: name.trim() || (cfg.username ? `${cfg.username}@${cfg.host}` : cfg.host),
    ...(proto==='ssh'&&cfg.auth==='password'?(pick?{accountPick:pick}:remember&&(cfg.password||(sameRoute&&cfg.hasPassword))?{accountCreate:create.trim()||name.trim()||`${cfg.username}@${cfg.host}`}:{}):{}),
    protocol: proto,
    cfg: {
      ...cfg,
      port: portOk ? portValue : proto === "telnet" ? 23 : 22,
      jump: proto === "ssh" && useJump && jump.host ? { ...jump, port: Number(jump.port) || 22 } : null,
    },
    folder: folder.trim() || undefined,
  });

  const submit = async (connect: boolean) => {
    if (saving || !valid) return;
    setSaving(true);
    try {
      const saved = await saveSession(build());
      if (saved && connect) connectSession(saved);
    } finally {
      setSaving(false);
    }
  };
  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!saving) openEditor(null);
      }}
    >
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-title">
          {editingSession ? trUi("Edit session") : trUi("New session")} —{" "}
          {proto === "telnet" ? "Telnet" : "SSH"}
        </div>
        <div className="pc-legacy-protocols"><ProtocolBar value={proto} onChange={changeProtocol} disabled={saving}/></div>
        <div className="form-grid">
          <label htmlFor="connection-name">{isRu?'Имя в списке подключений':'Connection display name'}</label>
          <input
            id="connection-name" autoFocus value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={isRu?'Например: Бухгалтерия — основной сервер':'Example: Accounting server'}
          />
          <label>{trUi("Folder")}</label>
          <input
            value={folder}
            onChange={(e) => setFolder(e.target.value)}
            placeholder={isRu?'Необязательно, например: Серверы':'Optional, e.g. Servers'}
          />
          <label>{trUi("Remote host *")}</label>
          <input
            value={cfg.host}
            onChange={(e) => set({ host: e.target.value })}
            placeholder={trUi("hostname or IP")}
          />
          <label>{trUi("Port")}</label>
          <input type="number" value={cfg.port} onChange={(e) => set({ port: Number(e.target.value) })} />
          <label>
            {proto === "telnet"
              ? trUi("Username (auto-login)")
              : trUi("Username *")}
          </label>
          <input id="connection-user" disabled={!!pick} value={cfg.username} onChange={(e) => set({ username: e.target.value })} />
          {proto === "telnet" && (
            <>
              <label>{trUi("Enable unencrypted auto-login")}</label>
              <input
                type="checkbox"
                checked={cfg.autoLogin === true}
                onChange={(e) =>
                  set({ autoLogin: e.target.checked, password: e.target.checked ? undefined : "" })
                }
              />
            </>
          )}
          {proto === "telnet" && cfg.autoLogin && (
            <>
              <label>{trUi("Password (auto-login)")}</label>
              <input
                type="password"
                autoComplete="new-password"
                placeholder={sameRoute && cfg.hasPassword ? trUi("Saved — leave untouched to keep") : ""}
                value={cfg.password ?? ""}
                onChange={(e) => set({ password: e.target.value })}
              />
              <span className="editor-note">{trUi("Telnet sends this password over an unencrypted connection.")}</span>
            </>
          )}
          {proto === "ssh" && (
            <>
              {proto==='ssh'&&<><label>{trUi("Authentication")}</label>
              <select value={cfg.auth} onChange={(e) => {P('');R(false);set({ auth: e.target.value as SshConfig['auth'] })}}>
                <option value="password">{trUi("Password")}</option>
                <option value="key">{trUi("Private key file")}</option>
                <option value="agent">{trUi("SSH agent")}</option>
              </select></>}
              {cfg.auth === "password" && (
                <>
                  <label htmlFor="session-account">{isRu?'Учётная запись':'Account'}</label>
                  <select id="session-account" value={pick} onChange={e=>{const a=accounts.find(a=>a.id===e.target.value);P(e.target.value);R(!e.target.value&&!editingSession);set({username:a?.username??cfg.username,password:''})}}><option value="">{isRu?'Ввести вручную':'Enter manually'}</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.name} ({a.username})</option>)}</select>
                  {!pick&&<><label htmlFor="remember-account">{isRu?'Сохранить в учётных записях':'Save to accounts'}</label><input id="remember-account" type="checkbox" checked={remember} onChange={e=>{R(e.target.checked)}}/>{remember&&<><label>{isRu?'Название учётной записи':'Account name'}</label><input id="account-alias" maxLength={160} placeholder={name.trim()||((cfg.username&&cfg.host)?`${cfg.username}@${cfg.host}`:(isRu?'По умолчанию — имя подключения':'Defaults to connection name'))} value={create} onChange={e=>C(e.target.value)}/></>}</>}
                  <label htmlFor="session-password">{trUi("Password")}</label>
                  <input disabled={!!pick} id="session-password"
                    type="password"
                    autoComplete="new-password"
                    placeholder={pick?(isRu?'Используется пароль выбранной записи':'Using saved account password'):sameRoute && cfg.hasPassword ? trUi("Saved — leave untouched to keep") : ""}
                    value={cfg.password ?? ""}
                    onChange={(e) => set({ password: e.target.value })}
                  />
                </>
              )}
              {cfg.auth === "key" && (
                <>
                  <label>{trUi("Key file")}</label>
                  <input
                    value={cfg.privateKeyPath ?? ""}
                    onChange={(e) => set({ privateKeyPath: e.target.value })}
                    placeholder="C:\Users\...\.ssh\id_ed25519"
                  />
                  <label>{trUi("Passphrase")}</label>
                  <input
                    type="password"
                    autoComplete="new-password"
                    placeholder={sameRoute && cfg.hasPassphrase ? trUi("Saved — leave untouched to keep") : ""}
                    value={cfg.passphrase ?? ""}
                    onChange={(e) => set({ passphrase: e.target.value })}
                  />
                </>
              )}
            </>
          )}
          {proto === "ssh" && (
            <>
              <label>{trUi("Jump host")}</label>
              <input type="checkbox" checked={useJump} onChange={(e) => setUseJump(e.target.checked)} />
              {useJump && (
                <>
                  <label>{trUi("Jump host:port")}</label>
                  <div className="row2">
                    <input
                      value={jump.host}
                      onChange={(e) => setJump({ ...jump, host: e.target.value })}
                      placeholder="bastion host"
                    />
                    <input
                      type="number"
                      value={jump.port}
                      onChange={(e) => setJump({ ...jump, port: Number(e.target.value) })}
                    />
                  </div>
                  <label>{trUi("Jump user / password")}</label>
                  <div className="row2">
                    <input
                      value={jump.username}
                      onChange={(e) => setJump({ ...jump, username: e.target.value })}
                      placeholder="user"
                    />
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={jump.password ?? ""}
                      onChange={(e) => setJump({ ...jump, password: e.target.value })}
                      placeholder={
                        sameRoute && jump.hasPassword ? trUi("Saved — leave untouched to keep") : "password"
                      }
                    />
                  </div>
                </>
              )}
            </>
          )}
        </div>
        {useStore.getState().profileError && (
          <div role="alert" className="sftp-error">
            Not saved: {useStore.getState().profileError}
          </div>
        )}
        {sameRoute && (cfg.hasPassword || cfg.hasPassphrase || jump.hasPassword || jump.hasPassphrase) && (
          <button
            type="button"
            onClick={() => {
              set({ password: "", passphrase: "", hasPassword: false, hasPassphrase: false });
              setJump((j) => ({
                ...j,
                password: "",
                passphrase: "",
                hasPassword: false,
                hasPassphrase: false,
              }));
            }}
          >{trUi("Clear saved credentials on Save")}</button>
        )}
        <div className="modal-note">
          {!cfg.host.trim()?(isRu?'Для сохранения укажите адрес удалённого сервера.':'Enter a server address to save.'):pick?(isRu?'Подключение появится под указанным именем. Выбранная учётная запись не дублируется.':'The named connection will reuse the selected account without duplicating it.'):(isRu?'Пароль хранится локально в зашифрованном виде. При изменении адреса или маршрута выберите учётную запись или введите пароль заново.':'Passwords are encrypted locally. After changing the destination, select an account or re-enter the password.')}
        </div>
        <div className="modal-buttons">
          <button disabled={saving} onClick={() => openEditor(null)}>{trUi("Cancel")}</button>
          <button disabled={!valid || saving} onClick={() => void submit(false)}>{trUi("Save")}</button>
          <button className="primary" disabled={!valid || saving} onClick={() => void submit(true)}>{trUi("Save & Connect")}</button>
        </div>
      </div>
    </div>
  );
}
