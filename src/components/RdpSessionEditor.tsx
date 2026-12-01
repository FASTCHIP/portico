import { useEffect, useRef, useState } from "react";
import { useStore, type SavedSession, type SshConfig } from "../store";
import { readPrefs } from "./Preferences";
import { AccountsDialog } from "./AccountBook";
import {
  DialogWindow,
  Field,
  ProtocolBar,
  Tabs,
  Panel,
  ErrorLine,
  L,
  cleanError,
  StorageSelect,
  type AccountMeta,
  type StorageChoice,
} from "./ConnectionDialogs";
type RdpPage = "login" | "display" | "bookmark";
type Props = {
  initial?: SavedSession | null;
  keepOriginal: boolean;
  host: string;
  port: number;
  username: string;
  initialName: string;
  initialFolder: string;
  onSwitch: (
    p: "ssh" | "telnet",
    draft: {
      host: string;
      port: number;
      username: string;
      name: string;
      folder: string;
    },
  ) => void;
  onClose: () => void;
};
const sizeOptions = [
  "1024x768",
  "1280x720",
  "1600x900",
  "1920x1080",
  "2560x1440",
];
export default function RdpSessionEditor({
  initial,
  keepOriginal,
  host: initialHost,
  port: initialPort,
  username: initialUser,
  initialName,
  initialFolder,
  onSwitch,
  onClose,
}: Props) {
  const saved = initial?.protocol === "rdp" ? initial : null,
    base = saved?.cfg,
    save = useStore((s) => s.saveSession),
    connect = useStore((s) => s.connectSession),
    folders = useStore((s) => s.extraFolders),
    sessions = useStore((s) => s.sessions);
  const [host, H] = useState(initialHost),
    [port, T] = useState(String(initialPort)),
    [user, U] = useState(initialUser),
    [name, N] = useState(initialName),
    [folder, F] = useState(initialFolder),
    [page, G] = useState<RdpPage>("login");
  const [size, Z] = useState(base?.rdpSize ?? "1280x720"),
    [quality, Q] = useState<NonNullable<SshConfig["rdpQuality"]>>(
      base?.rdpQuality ?? readPrefs().quality,
    ),
    [fit, A] = useState(base?.rdpFit !== false),
    [cards, R] = useState(!!base?.rdpCards),
    [card, K] = useState(keepOriginal && !!base?.rdpCardLogin);
  const [choice, S] = useState<StorageChoice>(
      keepOriginal && base?.hasPassword ? "session" : "ask",
    ),
    [pw, P] = useState(""),
    [alias, Y] = useState(""),
    [keep, V] = useState(keepOriginal && !!base?.hasPassword),
    [selected, I] = useState<AccountMeta | null>(null),
    [accounts, B] = useState<AccountMeta[]>([]),
    [book, M] = useState(false),
    [revision, refresh] = useState(0),
    [busy, W] = useState(false),
    [error, E] = useState(""),
    [listError, J] = useState("");
  const request = useRef(false);
  useEffect(() => {
    let active = true;
    window.portico.accounts
      .list()
      .then((all) => {
        if (!active) return;
        B(all);
        J("");
        I((current) =>
          current
            ? (all.find(
                (x) => x.id === current.id && x.username === current.username,
              ) ?? null)
            : null,
        );
      })
      .catch((e) => {
        if (active) {
          B([]);
          I(null);
          J(cleanError(e));
        }
      });
    return () => {
      active = false;
    };
  }, [revision]);
  const same =
      !!base &&
      base.host === host.trim() &&
      base.port === Number(port) &&
      base.username === user.trim(),
    usable = keep && same && base?.hasPassword;
  const effectiveUser = selected?.username ?? user.trim(),
    displayName = name.trim() || host.trim(),
    accountName = alias.trim() || effectiveUser;
  const addressOK =
    /^[A-Za-z0-9._:[\]-]+$/.test(host.trim()) &&
    host.trim().length <= 255 &&
    /^\d+$/.test(port) &&
    Number(port) >= 1 &&
    Number(port) <= 65535;
  const valid =
    addressOK &&
    (card || !!effectiveUser) &&
    (!card && !selected && choice !== "ask"
      ? !!(pw || usable) &&
        (choice !== "book" || (!!accountName && accountName.length <= 160))
      : true);
  const tabNames: readonly (readonly [RdpPage, string])[] = [
    ["login", L("Вход", "Sign-in")],
    ["display", L("Экран и ресурсы", "Display & devices")],
    ["bookmark", L("Закладка", "Bookmark")],
  ];
  function resetSecret() {
    P("");
    V(false);
    Y("");
    I(null);
    S("ask");
    E("");
  }
  function changeTarget() {
    if (selected || pw || keep) {
      resetSecret();
    } else E("");
  }
  function choose(a: AccountMeta | null) {
    resetSecret();
    I(a);
    if (a) U(a.username);
    K(false);
  }
  function scope(v: StorageChoice) {
    S(v);
    if (v === "ask") {
      P("");
      V(false);
    }
    if (v !== "book") Y("");
    E("");
  }
  function mode(v: string) {
    if (v === "card") {
      resetSecret();
      K(true);
    } else if (v === "manual") {
      resetSecret();
      K(false);
    } else {
      const a = accounts.find((x) => "acct:" + x.id === v);
      if (a) choose(a);
    }
  }
  async function submit(open: boolean) {
    if (request.current || !valid) return;
    request.current = true;
    W(true);
    E("");
    try {
      const cfg: SshConfig = {
        host: host.trim(),
        port: Number(port),
        username: effectiveUser,
        auth: "password",
        jump: null,
        rdpSize: size,
        rdpQuality: quality,
        rdpFit: fit,
        rdpCards: cards,
        rdpCardLogin: card,
      };
      if (card || selected || choice === "ask") cfg.password = "";
      else if (pw) cfg.password = pw;
      const payload = {
        id: initial?.id ?? "sess-" + crypto.randomUUID(),
        name: displayName,
        folder: folder.trim() || undefined,
        protocol: "rdp" as const,
        cfg,
        ...(!card && selected
          ? { accountPick: selected.id }
          : !card && choice === "book"
            ? { accountCreate: accountName }
            : {}),
      };
      const result = await save(payload);
      if (result) {
        P("");
        if (open) connect(result);
      } else
        E(
          cleanError(useStore.getState().profileError) ||
            L(
              "Не удалось сохранить подключение.",
              "Could not save the session.",
            ),
        );
    } finally {
      request.current = false;
      W(false);
    }
  }
  function finishBook(a?: AccountMeta) {
    if (a) {
      B((old) =>
        old.some((x) => x.id === a.id)
          ? old.map((x) => (x.id === a.id ? a : x))
          : [...old, a],
      );
      choose(a);
    }
    M(false);
    refresh((v) => v + 1);
  }
  return (
    <>
      <DialogWindow
        id="rdp-editor"
        title={
          saved
            ? L("Настройки RDP-подключения", "RDP session settings")
            : L("Новое RDP-подключение", "New RDP session")
        }
        subtitle={L(
          "Удалённый рабочий стол · FreeRDP",
          "Remote desktop · FreeRDP",
        )}
        icon="rdp"
        busy={busy}
        onClose={onClose}
      >
        <ProtocolBar
          value="rdp"
          disabled={busy}
          onChange={(p) => {
            if (p !== "rdp") {
              resetSecret();
              onSwitch(p, {
                host,
                port: Number(port),
                username: user,
                name,
                folder,
              });
            }
          }}
        />
        <form
          className="pc-form"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(false);
          }}
        >
          <div className="pc-body">
            <div className="pc-destination">
              <Field id="rdp-host" label={L("Удалённый сервер", "Remote host")}>
                <input
                  data-initial-focus
                  id="rdp-host"
                  value={host}
                  onChange={(e) => {
                    changeTarget();
                    H(e.target.value);
                  }}
                  maxLength={255}
                  placeholder={L(
                    "Имя сервера или IP",
                    "Hostname or IP address",
                  )}
                  autoComplete="off"
                  spellCheck={false}
                />
              </Field>
              <Field id="rdp-port" label={L("Порт", "Port")}>
                <input
                  id="rdp-port"
                  type="number"
                  min="1"
                  max="65535"
                  value={port}
                  onChange={(e) => {
                    changeTarget();
                    T(e.target.value);
                  }}
                />
              </Field>
            </div>
            <Tabs
              id="rdp"
              value={page}
              tabs={tabNames}
              onChange={G}
              disabled={busy}
            />
            <Panel group="rdp" id="login" active={page === "login"}>
              <div className="pc-pad pc-stack">
                <div className="pc-inline">
                  <Field
                    id="session-account"
                    label={L("Учётная запись", "Account")}
                  >
                    <select
                      id="session-account"
                      value={
                        card
                          ? "card"
                          : selected
                            ? "acct:" + selected.id
                            : "manual"
                      }
                      onChange={(e) => mode(e.target.value)}
                    >
                      <option value="manual">
                        {L("Ввести логин вручную", "Enter username manually")}
                      </option>
                      <option value="card">
                        {L("Вход по смарт-карте", "Smart-card sign-in")}
                      </option>
                      {accounts.length > 0 && (
                        <optgroup
                          label={L("Сохранённые записи", "Saved accounts")}
                        >
                          {accounts.map((a) => (
                            <option value={"acct:" + a.id} key={a.id}>
                              {a.name} — {a.username}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                  </Field>
                  <button
                    className="pc-action"
                    type="button"
                    id="manage-session-accounts"
                    onClick={() => M(true)}
                  >
                    {L("Книга записей…", "Account book…")}
                  </button>
                </div>
                <div className="pc-columns">
                  <Field
                    id="connection-user"
                    label={L("Логин Windows", "Windows username")}
                  >
                    <input
                      id="connection-user"
                      value={selected?.username ?? user}
                      readOnly={!!selected}
                      maxLength={256}
                      autoComplete="off"
                      placeholder={
                        card
                          ? L("Если требуется", "If required")
                          : "DOMAIN\\user"
                      }
                      onChange={(e) => {
                        if (keep || pw) changeTarget();
                        U(e.target.value);
                      }}
                    />
                  </Field>
                  {!card && !selected && (
                    <Field
                      id="rdp-storage"
                      label={L("Хранение пароля", "Password storage")}
                    >
                      <StorageSelect
                        id="rdp-storage"
                        value={choice}
                        onChange={scope}
                      />
                    </Field>
                  )}
                </div>
                {!card && !selected && choice !== "ask" && (
                  <div className="pc-columns">
                    <Field
                      id="session-password"
                      label={
                        usable
                          ? L("Заменить пароль", "Replace password")
                          : L("Пароль", "Password")
                      }
                    >
                      <input
                        id="session-password"
                        type="password"
                        autoComplete="new-password"
                        value={pw}
                        onChange={(e) => P(e.target.value)}
                        placeholder={
                          usable
                            ? L(
                                "Пусто — оставить прежний",
                                "Leave blank to keep existing",
                              )
                            : ""
                        }
                      />
                    </Field>
                    {choice === "book" && (
                      <Field
                        id="account-alias"
                        label={L(
                          "Название в книге записей",
                          "Account book name",
                        )}
                      >
                        <input
                          id="account-alias"
                          maxLength={160}
                          autoComplete="off"
                          value={alias}
                          placeholder={
                            effectiveUser ||
                            L("Название записи", "Account name")
                          }
                          onChange={(e) => Y(e.target.value)}
                        />
                      </Field>
                    )}
                  </div>
                )}
                <p className="pc-note">
                  {card
                    ? L(
                        "PIN запрашивается при входе и никогда не сохраняется.",
                        "The PIN is requested at sign-in and is never saved.",
                      )
                    : selected
                      ? L(
                          "При сохранении подтвердите сервер. Закладка получит свою копию пароля; сам пароль не показывается.",
                          "Confirm the server when saving. The bookmark gets its own password copy; the password is not displayed.",
                        )
                      : choice === "ask"
                        ? L(
                            "При подключении Portico запросит пароль. В закладку он не попадёт.",
                            "Portico will ask for the password at sign-in. It is not stored in the bookmark.",
                          )
                        : choice === "book"
                          ? L(
                              "Запись можно выбрать для других подключений. Пароль хранится зашифрованным.",
                              "Reuse this account in other sessions. Its password is stored encrypted.",
                            )
                          : L(
                              "Пароль будет сохранён зашифрованным только для этого подключения.",
                              "The encrypted password is stored only for this session.",
                            )}
                </p>
                {listError && (
                  <p className="pc-note" role="status">
                    {L(
                      "Книга записей недоступна: ",
                      "Account book unavailable: ",
                    )}
                    {listError}
                  </p>
                )}
              </div>
            </Panel>
            <Panel group="rdp" id="display" active={page === "display"}>
              <div className="pc-pad pc-stack">
                <fieldset className="pc-group pc-stack">
                  <legend>
                    {L(
                      "Экран и скорость соединения",
                      "Display and connection speed",
                    )}
                  </legend>
                  <div className="pc-columns">
                    <Field id="rdp-size" label={L("Разрешение", "Resolution")}>
                      <select
                        id="rdp-size"
                        value={size}
                        onChange={(e) => Z(e.target.value)}
                      >
                        {sizeOptions.map((v) => (
                          <option key={v} value={v}>
                            {v.replace("x", " × ")}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field
                      id="rdp-quality"
                      label={L("Скорость канала", "Connection speed")}
                    >
                      <select
                        id="rdp-quality"
                        value={quality}
                        onChange={(e) => Q(e.target.value as typeof quality)}
                      >
                        {[
                          [
                            "auto",
                            L(
                              "Определять автоматически",
                              "Detect automatically",
                            ),
                          ],
                          ["slow", L("Медленный канал", "Slow connection")],
                          ["normal", L("Обычный канал", "Standard connection")],
                          ["lan", L("Локальная сеть", "Local network")],
                        ].map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </div>
                  <label className="pc-check">
                    <input
                      id="rdp-fit"
                      type="checkbox"
                      checked={fit}
                      onChange={(e) => A(e.target.checked)}
                    />
                    {L(
                      "Масштабировать по ширине вкладки",
                      "Scale to fit the tab width",
                    )}
                  </label>
                </fieldset>
                <fieldset className="pc-group pc-stack">
                  <legend>{L("Локальные ресурсы", "Local devices")}</legend>
                  <label className="pc-check">
                    <input
                      id="rdp-cards"
                      type="checkbox"
                      checked={cards}
                      onChange={(e) => R(e.target.checked)}
                    />
                    {L(
                      "Перенаправлять считыватели смарт-карт в удалённый сеанс",
                      "Redirect smart-card readers to the remote session",
                    )}
                  </label>
                </fieldset>
                <p className="pc-note">
                  {L(
                    "Защита подключения: NLA / CredSSP. Отпечаток сертификата проверяется при входе.",
                    "Connection security: NLA / CredSSP. The certificate fingerprint is checked at sign-in.",
                  )}
                </p>
              </div>
            </Panel>
            <Panel group="rdp" id="bookmark" active={page === "bookmark"}>
              <div className="pc-pad pc-stack">
                <Field
                  id="connection-name"
                  label={L("Название подключения", "Session name")}
                  hint={L(
                    "Если не указано, в списке будет адрес сервера.",
                    "Leave blank to use the server address.",
                  )}
                >
                  <input
                    id="connection-name"
                    value={name}
                    maxLength={1024}
                    onChange={(e) => N(e.target.value)}
                    placeholder={
                      host ||
                      L(
                        "Например: Сервер бухгалтерии",
                        "e.g. Accounting server",
                      )
                    }
                  />
                </Field>
                <Field
                  id="rdp-folder"
                  label={L("Папка закладки", "Bookmark folder")}
                >
                  <input
                    id="rdp-folder"
                    list="rdp-folder-list"
                    maxLength={2048}
                    value={folder}
                    onChange={(e) => F(e.target.value)}
                    placeholder={L(
                      "Корень списка подключений",
                      "Top level of the session list",
                    )}
                  />
                  <datalist id="rdp-folder-list">
                    {Array.from(
                      new Set([
                        ...folders,
                        ...sessions
                          .map((s) => s.folder)
                          .filter((s): s is string => !!s),
                      ]),
                    )
                      .sort()
                      .map((f) => (
                        <option value={f} key={f} />
                      ))}
                  </datalist>
                </Field>
              </div>
            </Panel>
          </div>
          <ErrorLine text={error} />
          <footer className="pc-footer">
            <button
              type="button"
              className="pc-action"
              disabled={busy}
              onClick={onClose}
            >
              {L("Отмена", "Cancel")}
            </button>
            <button
              className="pc-action"
              id="rdp-save"
              disabled={!valid || busy}
            >
              {L("Сохранить закладку", "Save bookmark")}
            </button>
            <button
              className="pc-action pc-primary"
              type="button"
              id="rdp-connect"
              disabled={!valid || busy}
              onClick={() => void submit(true)}
            >
              {L("Сохранить и подключиться", "Save & Connect")}
            </button>
          </footer>
        </form>
      </DialogWindow>
      {book && (
        <AccountsDialog
          initialId={selected?.id}
          onClose={() => finishBook()}
          onChoose={(a) => finishBook(a)}
        />
      )}
    </>
  );
}
