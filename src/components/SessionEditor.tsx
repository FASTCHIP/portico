import {readPrefs} from './Preferences';
import {isRu,t as trUi} from "../uiLang";
import { useEffect, useState } from "react";
import { useStore, type SavedSession, type SshConfig } from "../store";

const blank: SshConfig = { host: "", port: 22, username: "", auth: "password", password: "" };

export default function SessionEditor() {
  const { editorOpen, editingSession, editorFolder, saveSession, openEditor, connectSession } = useStore();
  const [accounts,A]=useState<{id:string;name:string;username:string}[]>([]),[pick,P]=useState(''),[create,C]=useState(''),[remember,R]=useState(false);
  useEffect(()=>{let live=true;P('');C('');R(!editingSession);A([]);if(editorOpen)window.portico.accounts.list().then(a=>{if(live)A(a)}).catch(()=>{});return ()=>{live=false}},[editorOpen,editingSession]);
  const [rdpOptions,O]=useState(false);useEffect(()=>O(false),[editorOpen,editingSession?.id]);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [cfg, setCfg] = useState<SshConfig>(blank);
  const [useJump, setUseJump] = useState(false);
  const [jump, setJump] = useState<SshConfig>({ host: "", port: 22, username: "", auth: "password" });
  const [folder, setFolder] = useState("");
  const [proto, setProto] = useState<"ssh" | "telnet" | "rdp">("ssh");

  useEffect(() => {
    if (!editorOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if(e.key==="Escape"&&rdpOptions){O(false);return}if (e.key === "Escape" && !saving) openEditor(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editorOpen, openEditor, saving,rdpOptions]);

  useEffect(() => {
    if (!editorOpen) {
      setCfg({ ...blank });
      setJump({ host: "", port: 22, username: "", auth: "password" });
      return;
    }
    setName(editingSession?.name ?? "");
    setCfg(editingSession?.cfg ?? { ...blank,rdpQuality:readPrefs().quality });
    setUseJump(!!editingSession?.cfg.jump?.host);
    setFolder(editingSession?.folder ?? editorFolder);
    setProto(
      editingSession?.protocol === "telnet" ? "telnet" : editingSession?.protocol === "rdp" ? "rdp" : "ssh",
    );
    setJump(editingSession?.cfg.jump ?? { host: "", port: 22, username: "", auth: "password" });
  }, [editorOpen, editingSession, editorFolder]);

  if (!editorOpen) return null;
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
  const portValue = Number(cfg.port);
  const portOk = Number.isInteger(portValue) && portValue >= 1 && portValue <= 65535;
  const valid = (proto === "ssh" ? !!(cfg.host.trim() && cfg.username.trim()) : !!cfg.host.trim()) && portOk;

  const build = (): SavedSession => ({
    id: editingSession?.id ?? `sess-${crypto.randomUUID()}`,
    name: name.trim() || (cfg.username ? `${cfg.username}@${cfg.host}` : cfg.host),
    ...((proto==='ssh'||proto==='rdp')&&cfg.auth==='password'?(pick?{accountPick:pick}:remember&&(cfg.password||(sameRoute&&cfg.hasPassword))?{accountCreate:create.trim()||name.trim()||`${cfg.username}@${cfg.host}`}:{}):{}),
    protocol: proto,
    cfg: {
      ...cfg,
      port: portOk ? portValue : proto === "telnet" ? 23 : proto === "rdp" ? 3389 : 22,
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
          {proto === "telnet" ? "Telnet" : proto === "rdp" ? "RDP" : "SSH"}
        </div>
        <div className="form-grid">
          <label>{trUi("Protocol")}</label>
          <select
            value={proto}
            onChange={(e) => {
              const p = e.target.value as "ssh" | "telnet" | "rdp";
              P('');R(false);setProto(p);
              setUseJump(false);
              setJump({ host: "", port: 22, username: "", auth: "password" });
              setCfg((c) => ({
                ...(p==='rdp'?{rdpQuality:readPrefs().quality}:{}),host: c.host,
                username: c.username,
                auth: "password",
                password: "",
                passphrase: "",
                autoLogin: false,
                port:
                  p === "telnet"
                    ? c.port === 22 || c.port === 3389
                      ? 23
                      : c.port
                    : p === "rdp"
                      ? c.port === 22 || c.port === 23
                        ? 3389
                        : c.port
                      : c.port === 23 || c.port === 3389
                        ? 22
                        : c.port,
              }));
            }}
          >
            <option value="ssh">SSH</option>
            <option value="telnet">Telnet</option>
            <option value="rdp">RDP</option>
          </select>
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
              : proto === "rdp"
                ? trUi("Username (domain\\user)")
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
          {(proto === "ssh" || proto === "rdp") && (
            <>
              {proto==='rdp'&&<><button type="button" id="rdp-options" onClick={()=>O(true)}>{isRu?'Настройки RDP…':'RDP settings…'}</button>{rdpOptions&&<div className="modal-backdrop" style={{zIndex:220}} onClick={e=>e.stopPropagation()}><div className="modal" role="dialog" aria-label="RDP settings"><div className="modal-title">{isRu?'Настройки RDP':'RDP settings'}</div><fieldset><legend>{isRu?'Графика':'Display'}</legend><label>{isRu?'Профиль канала':'Connection quality'} <select id="rdp-quality" value={cfg.rdpQuality??'auto'} onChange={e=>set({rdpQuality:e.target.value as SshConfig['rdpQuality']})}><option value="auto">Авто</option><option value="slow">Медленный канал</option><option value="normal">Обычный канал</option><option value="lan">Локальная сеть</option></select></label><label>{isRu?'Разрешение рабочего стола':'Desktop size'} <select id="rdp-size" value={cfg.rdpSize??'1280x720'} onChange={e=>set({rdpSize:e.target.value})}>{['1024x768','1280x720','1600x900','1920x1080','2560x1440'].map(v=><option key={v}>{v}</option>)}</select></label><label><input type="checkbox" checked={cfg.rdpFit!==false} onChange={e=>set({rdpFit:e.target.checked})}/>{isRu?'По ширине вкладки':'Fit tab width'}</label></fieldset><fieldset><legend>{isRu?'Подключение':'Connection'}</legend>FreeRDP · NLA / CredSSP<label><input id="rdp-card-login" type="checkbox" checked={!!cfg.rdpCardLogin} onChange={e=>{P('');R(false);C('');set({rdpCardLogin:e.target.checked,password:'',passphrase:'',hasPassword:false})}}/>{isRu?'Вход в Windows по смарт-карте (Kerberos)':'Windows smart-card logon (Kerberos)'}</label></fieldset><fieldset><legend>{isRu?'Локальные ресурсы':'Local resources'}</legend><label><input id="rdp-cards" type="checkbox" checked={!!cfg.rdpCards} onChange={e=>set({rdpCards:e.target.checked})}/>{isRu?'Предоставить удалённому сеансу доступ к смарт-картам этого компьютера':'Redirect local smart-card readers to this session'}</label></fieldset><div className="modal-buttons"><button onClick={()=>O(false)}>OK</button></div></div></div>}</>}
              {proto==='ssh'&&<><label>{trUi("Authentication")}</label>
              <select value={cfg.auth} onChange={(e) => {P('');R(false);set({ auth: e.target.value as SshConfig['auth'] })}}>
                <option value="password">{trUi("Password")}</option>
                <option value="key">{trUi("Private key file")}</option>
                <option value="agent">{trUi("SSH agent")}</option>
              </select></>}
              {cfg.auth === "password" && !(proto==='rdp'&&cfg.rdpCardLogin) && (
                <>
                  <label htmlFor="session-account">{isRu?'Учётная запись':'Account'}</label>
                  <select id="session-account" value={pick} onChange={e=>{const a=accounts.find(a=>a.id===e.target.value);P(e.target.value);R(!e.target.value&&!editingSession);set({username:a?.username??cfg.username,password:''})}}><option value="">{isRu?'Ввести вручную':'Enter manually'}</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.name} ({a.username})</option>)}</select>
                  {!pick&&<><label htmlFor="remember-account">{isRu?'Сохранить в учётных записях':'Save to accounts'}</label><input id="remember-account" type="checkbox" checked={remember} onChange={e=>{R(e.target.checked)}}/>{remember&&<><label>{isRu?'Название учётной записи':'Account name'}</label><input id="account-alias" maxLength={160} placeholder={name.trim()||((cfg.username&&cfg.host)?`${cfg.username}@${cfg.host}`:(isRu?'По умолчанию — имя подключения':'Defaults to connection name'))} value={create} onChange={e=>C(e.target.value)}/></>}</>}
                  <label>{proto==='rdp'?(isRu?'Сохранённый пароль (необязательно)':'Saved password (optional)'):trUi("Password")}</label>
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
