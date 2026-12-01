import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { useStore } from "../store";
import {
  DialogWindow,
  Field,
  Tabs,
  Panel,
  ErrorLine,
  L,
  cleanError,
  type AccountMeta,
} from "./ConnectionDialogs";
export default function AccountBook() {
  const [open, O] = useState(false);
  return (
    <>
      <button id="account-book" className="menu-item" onClick={() => O(true)}>
        {L("Учётные записи", "Accounts")}
      </button>
      {open && <AccountsDialog onClose={() => O(false)} />}
    </>
  );
}
type Page = "accounts" | "sessions";
type Action =
  | { type: "new" }
  | { type: "edit" | "delete"; item: AccountMeta }
  | { type: "promote"; id: string; name: string; username: string };
const sorted = (a: AccountMeta, b: AccountMeta) =>
  a.name.localeCompare(b.name, undefined, {
    numeric: true,
    sensitivity: "base",
  });
export function AccountsDialog({
  onClose,
  onChoose,
  initialId = "",
}: {
  onClose: () => void;
  onChoose?: (item: AccountMeta) => void;
  initialId?: string;
}) {
  const [items, setItems] = useState<AccountMeta[]>([]),
    [page, setPage] = useState<Page>("accounts"),
    [query, setQuery] = useState(""),
    [id, select] = useState(initialId),
    [action, act] = useState<Action | null>(null),
    [load, setLoad] = useState(0),
    [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  const sessions = useStore((s) => s.sessions);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    window.portico.accounts
      .list()
      .then((v) => {
        if (active) setItems(v);
      })
      .catch((e) => {
        if (active) setError(cleanError(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [load]);
  const records = useMemo(
    () =>
      page === "accounts"
        ? items.map((a) => ({ ...a, host: "", protocol: "" })).sort(sorted)
        : sessions
            .filter(
              (s) =>
                (s.protocol === "rdp" || s.protocol === "ssh") &&
                s.cfg.hasPassword &&
                s.cfg.auth === "password" &&
                !s.cfg.rdpCardLogin,
            )
            .map((s) => ({
              id: s.id,
              name: s.name,
              username: s.cfg.username,
              host: s.cfg.host + ":" + s.cfg.port,
              protocol: s.protocol.toUpperCase(),
            }))
            .sort(sorted),
    [page, items, sessions],
  );
  const rows = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    return records.filter((r) =>
      [r.name, r.username, r.host, r.protocol].some((k) =>
        k.toLocaleLowerCase().includes(term),
      ),
    );
  }, [query, records]);
  const selected = rows.find((r) => r.id === id);
  function changePage(p: Page) {
    setPage(p);
    select("");
    setQuery("");
  }
  function primary(row: (typeof rows)[number]) {
    if (page === "sessions")
      act({
        type: "promote",
        id: row.id,
        name: row.name,
        username: row.username,
      });
    else if (onChoose)
      onChoose({ id: row.id, name: row.name, username: row.username });
    else act({ type: "edit", item: row });
  }
  function tableKeys(e: KeyboardEvent<HTMLTableRowElement>, i: number) {
    if (e.key === "Enter") {
      e.preventDefault();
      primary(rows[i]);
      return;
    }
    const n =
      e.key === "ArrowDown"
        ? Math.min(i + 1, rows.length - 1)
        : e.key === "ArrowUp"
          ? Math.max(0, i - 1)
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? rows.length - 1
              : -1;
    if (n >= 0) {
      e.preventDefault();
      select(rows[n].id);
      document.getElementById("acct-row-" + rows[n].id)?.focus();
    }
  }
  const list = (
    <div className="pc-pad pc-stack">
      <div className="pc-toolbar">
        <Field id="acct-search" label={L("Поиск", "Search")}>
          <input
            data-initial-focus
            type="search"
            id="acct-search"
            autoComplete="off"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              page === "accounts"
                ? L("Название или логин", "Name or username")
                : L("Название, логин или сервер", "Name, username or host")
            }
          />
        </Field>
        {page === "accounts" ? (
          <>
            <button
              className="pc-action"
              id="acct-new"
              disabled={loading || !!error}
              onClick={() => act({ type: "new" })}
            >
              {L("Создать…", "New…")}
            </button>
            <button
              className="pc-action"
              id="acct-edit"
              disabled={!selected}
              onClick={() => selected && act({ type: "edit", item: selected })}
            >
              {L("Изменить…", "Edit…")}
            </button>
            <button
              className="pc-action"
              id="acct-delete"
              disabled={!selected}
              onClick={() =>
                selected && act({ type: "delete", item: selected })
              }
            >
              {L("Удалить…", "Delete…")}
            </button>
          </>
        ) : (
          <button
            className="pc-action"
            id="acct-promote"
            disabled={!selected}
            onClick={() => selected && primary(selected)}
          >
            {L("Добавить в книгу…", "Add to book…")}
          </button>
        )}
      </div>
      <div className="pc-table-wrap">
        <table
          className="pc-table"
          aria-label={
            page === "accounts"
              ? L("Сохранённые записи", "Saved accounts")
              : L("Пароли подключений", "Session passwords")
          }
          role="grid"
          aria-readonly="true"
        >
          <thead>
            <tr>
              <th scope="col">{L("Название", "Name")}</th>
              <th scope="col">{L("Логин", "Username")}</th>
              {page === "sessions" && (
                <th scope="col">{L("Сервер", "Host")}</th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr
                key={r.id}
                id={"acct-row-" + r.id}
                tabIndex={id === r.id || (!selected && i === 0) ? 0 : -1}
                aria-selected={selected?.id === r.id}
                onFocus={() => select(r.id)}
                onClick={() => select(r.id)}
                onDoubleClick={() => primary(r)}
                onKeyDown={(e) => tableKeys(e, i)}
              >
                <td title={r.name}>
                  {r.protocol && <span className="pc-tag">{r.protocol}</span>}
                  {r.name}
                </td>
                <td title={r.username}>{r.username}</td>
                {page === "sessions" && <td title={r.host}>{r.host}</td>}
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && (
          <div className="pc-empty" role="status">
            <b>
              {loading
                ? L("Загрузка…", "Loading…")
                : error
                  ? L("Книга недоступна", "Account book unavailable")
                  : query
                    ? L("Ничего не найдено", "No matches")
                    : page === "accounts"
                      ? L("Пока нет учётных записей", "No saved accounts yet")
                      : L(
                          "Нет подключений с сохранённым паролем",
                          "No sessions with a saved password",
                        )}
            </b>
            <span>
              {error ? (
                <button
                  className="pc-action"
                  onClick={() => setLoad((v) => v + 1)}
                >
                  {L("Повторить", "Retry")}
                </button>
              ) : query ? (
                L("Измените строку поиска.", "Try a different search.")
              ) : page === "accounts" ? (
                L(
                  "Нажмите «Создать» или откройте «Пароли подключений».",
                  "Choose New or open Session passwords.",
                )
              ) : (
                L(
                  "Здесь появятся подключения SSH и RDP, в которых вы сохранили пароль.",
                  "SSH and RDP sessions with a saved password appear here.",
                )
              )}
            </span>
          </div>
        )}
      </div>
      <p className="pc-note">
        {page === "accounts"
          ? L(
              "У каждого подключения своя копия пароля. Изменение или удаление записи не меняет существующие подключения.",
              "Each session has its own password copy. Editing or deleting an account does not change existing sessions.",
            )
          : L(
              "Из пароля подключения можно создать именованную запись, не открывая сам пароль.",
              "Create a named account from a session password without displaying it.",
            )}
      </p>
    </div>
  );
  return (
    <>
      <DialogWindow
        id="account-manager"
        title={
          onChoose
            ? L("Выбор учётной записи", "Choose an account")
            : L("Учётные записи", "Accounts")
        }
        subtitle={L(
          "Книга записей для SSH и RDP",
          "Account book for SSH and RDP",
        )}
        icon="root"
        onClose={onClose}
      >
        <Tabs
          id="book"
          value={page}
          onChange={changePage}
          tabs={[
            ["accounts", L("Сохранённые записи", "Saved accounts")],
            ["sessions", L("Пароли подключений", "Session passwords")],
          ]}
        />
        <div className="pc-body">
          {(["accounts", "sessions"] as const).map((p) => (
            <Panel key={p} group="book" id={p} active={page === p}>
              {page === p && list}
            </Panel>
          ))}
        </div>
        <ErrorLine text={error} />
        <footer className="pc-footer">
          <span className="pc-counter" aria-live="polite">
            {L("Показано: ", "Showing: ")}
            {rows.length}
            {rows.length !== records.length ? " / " + records.length : ""}
          </span>
          <button className="pc-action" id="acct-close" onClick={onClose}>
            {onChoose ? L("Отмена", "Cancel") : L("Закрыть", "Close")}
          </button>
          {onChoose && (
            <button
              id="acct-choose"
              className="pc-action pc-primary"
              disabled={page !== "accounts" || !selected}
              onClick={() => selected && primary(selected)}
            >
              {L("Выбрать", "Use account")}
            </button>
          )}
        </footer>
      </DialogWindow>
      {action && (
        <AccountAction
          key={
            action.type +
            ("item" in action
              ? action.item.id
              : "id" in action
                ? action.id
                : "")
          }
          action={action}
          onClose={() => act(null)}
          onSaved={(next, nextId) => {
            setItems(next);
            changePage("accounts");
            select(nextId);
            act(null);
          }}
        />
      )}
    </>
  );
}
function AccountAction({
  action,
  onClose,
  onSaved,
}: {
  action: Action;
  onClose: () => void;
  onSaved: (items: AccountMeta[], id: string) => void;
}) {
  const old =
    action.type === "edit" || action.type === "delete" ? action.item : null;
  const [name, N] = useState(
      old?.name ?? (action.type === "promote" ? action.name : ""),
    ),
    [user, U] = useState(
      old?.username ?? (action.type === "promote" ? action.username : ""),
    ),
    [pw, P] = useState(""),
    [error, E] = useState(""),
    [busy, B] = useState(false);
  const del = action.type === "delete",
    promote = action.type === "promote",
    editing = action.type === "edit",
    needsPassword =
      action.type === "new" || (editing && user.trim() !== old!.username),
    valid = del || !!(name.trim() && user.trim() && (!needsPassword || pw));
  const title = del
    ? L("Удалить учётную запись?", "Delete account?")
    : editing
      ? L("Изменение учётной записи", "Edit account")
      : promote
        ? L(
            "Добавить пароль подключения в книгу",
            "Add session password to book",
          )
        : L("Новая учётная запись", "New account");
  async function submit() {
    if (busy || !valid) return;
    B(true);
    E("");
    try {
      const api = window.portico.accounts;
      const next: AccountMeta[] =
        action.type === "delete"
          ? await api.remove(action.item.id)
          : action.type === "promote"
            ? await api.promote(action.id, name.trim())
            : action.type === "edit"
              ? await api.edit(action.item.id, name.trim(), user.trim(), pw)
              : await api.create(name.trim(), user.trim(), pw);
      P("");
      onSaved(
        next,
        del ? "" : (next.find((a) => a.name === name.trim())?.id ?? ""),
      );
    } catch (e) {
      E(cleanError(e));
    } finally {
      B(false);
    }
  }
  return (
    <DialogWindow
      id="account-action"
      title={title}
      icon="root"
      compact
      busy={busy}
      onClose={onClose}
    >
      <form
        className="pc-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="pc-body pc-pad pc-stack">
          {del ? (
            <>
              <strong>
                {old!.name} · {old!.username}
              </strong>
              <p className="pc-note">
                {L(
                  "Запись будет удалена из книги. Сохранённые подключения останутся без изменений.",
                  "The account will be removed from the book. Saved sessions will not change.",
                )}
              </p>
            </>
          ) : (
            <>
              <Field
                id="acct-name"
                label={L("Название записи", "Account name")}
              >
                <input
                  data-initial-focus
                  id="acct-name"
                  maxLength={160}
                  value={name}
                  onChange={(e) => N(e.target.value)}
                  autoComplete="off"
                  required
                  placeholder={L(
                    "Например: Дежурный администратор",
                    "e.g. On-call administrator",
                  )}
                />
              </Field>
              <Field id="acct-user" label={L("Логин", "Username")}>
                <input
                  id="acct-user"
                  maxLength={256}
                  value={user}
                  onChange={(e) => U(e.target.value)}
                  readOnly={promote}
                  required
                  placeholder="DOMAIN\user"
                  autoComplete="off"
                />
              </Field>
              {promote ? (
                <p className="pc-note">
                  {L(
                    "Пароль будет скопирован внутри защищённого хранилища.",
                    "The password is copied inside the protected store.",
                  )}
                </p>
              ) : (
                <Field
                  id="acct-pass"
                  label={
                    editing
                      ? L("Новый пароль", "New password")
                      : L("Пароль", "Password")
                  }
                  hint={
                    editing
                      ? needsPassword
                        ? L(
                            "Логин изменился — нужен новый пароль.",
                            "Username changed — enter a new password.",
                          )
                        : L(
                            "Оставьте пустым, чтобы сохранить прежний пароль.",
                            "Leave blank to keep the existing password.",
                          )
                      : undefined
                  }
                >
                  <input
                    id="acct-pass"
                    type="password"
                    autoComplete="new-password"
                    required={needsPassword}
                    value={pw}
                    onChange={(e) => P(e.target.value)}
                  />
                </Field>
              )}
            </>
          )}
        </div>
        <ErrorLine text={error} />
        <footer className="pc-footer">
          <button
            data-initial-focus={del ? true : undefined}
            type="button"
            className="pc-action"
            disabled={busy}
            onClick={onClose}
          >
            {L("Отмена", "Cancel")}
          </button>
          <button
            id="acct-commit"
            className="pc-action pc-primary"
            disabled={!valid || busy}
          >
            {del ? L("Удалить", "Delete") : L("Сохранить", "Save")}
          </button>
        </footer>
      </form>
    </DialogWindow>
  );
}
