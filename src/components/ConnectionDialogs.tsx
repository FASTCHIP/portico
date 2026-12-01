import {
  useLayoutEffect,
  useRef,
  type ReactNode,
  type KeyboardEvent,
} from "react";
import { isRu } from "../uiLang";
import type { SavedSession } from "../store";
import TreeIcon, { type IconKind } from "./TreeIcon";
import "./ConnectionDialogs.css";

export const L = (ru: string, en: string) => (isRu ? ru : en);
export type AccountMeta = { id: string; name: string; username: string };
export type StorageChoice = "ask" | "session" | "book";
export const storageLabels = () => ({
  ask: L("Не сохранять", "Do not save"),
  session: L("Только в этом подключении", "Only in this session"),
  book: L(
    "В подключении и книге записей",
    "In this session and the account book",
  ),
});
export function StorageSelect({
  id,
  value,
  onChange,
  disabled,
}: {
  id: string;
  value: StorageChoice;
  onChange: (s: StorageChoice) => void;
  disabled?: boolean;
}) {
  return (
    <select
      id={id}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as StorageChoice)}
    >
      {Object.entries(storageLabels()).map(([key, text]) => (
        <option key={key} value={key}>
          {text}
        </option>
      ))}
    </select>
  );
}
export function ProtocolBar({
  value,
  onChange,
  disabled = false,
}: {
  value: SavedSession["protocol"];
  onChange: (p: SavedSession["protocol"]) => void;
  disabled?: boolean;
}) {
  return (
    <div
      className="pc-protocols"
      role="group"
      aria-label={L("Тип подключения", "Connection type")}
    >
      {(["ssh", "rdp", "telnet"] as const).map((p) => (
        <button
          type="button"
          key={p}
          id={"protocol-" + p}
          disabled={disabled}
          aria-pressed={value === p}
          onClick={() => value !== p && onChange(p)}
        >
          <TreeIcon kind={p} />
          {p === "telnet" ? "Telnet" : p.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
export function Tabs<T extends string>({
  id,
  value,
  tabs,
  onChange,
  disabled = false,
}: {
  id: string;
  value: T;
  tabs: readonly (readonly [T, string])[];
  onChange: (key: T) => void;
  disabled?: boolean;
}) {
  function keys(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    const next =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? tabs.length - 1
          : e.key === "ArrowRight"
            ? (i + 1) % tabs.length
            : e.key === "ArrowLeft"
              ? (i + tabs.length - 1) % tabs.length
              : -1;
    if (next < 0) return;
    e.preventDefault();
    onChange(tabs[next][0]);
    document.getElementById(`${id}-tab-${tabs[next][0]}`)?.focus();
  }
  return (
    <div
      className="pc-tabs"
      role="tablist"
      aria-label={L("Разделы окна", "Dialog sections")}
    >
      {tabs.map(([key, label], i) => (
        <button
          type="button"
          key={key}
          id={`${id}-tab-${key}`}
          role="tab"
          aria-selected={value === key}
          aria-controls={`${id}-panel-${key}`}
          tabIndex={value === key ? 0 : -1}
          disabled={disabled}
          onClick={() => onChange(key)}
          onKeyDown={(e) => keys(e, i)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
export function Panel({
  group,
  id,
  active,
  children,
}: {
  group: string;
  id: string;
  active: boolean;
  children: ReactNode;
}) {
  return (
    <section
      id={`${group}-panel-${id}`}
      role="tabpanel"
      aria-labelledby={`${group}-tab-${id}`}
      hidden={!active}
    >
      {children}
    </section>
  );
}
export function DialogWindow({
  id,
  icon,
  title,
  subtitle,
  onClose,
  children,
  compact = false,
  busy = false,
}: {
  id: string;
  icon: IconKind;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  compact?: boolean;
  busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    const original =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    el.showModal();
    (el.querySelector("[data-initial-focus]") as HTMLElement | null)?.focus();
    return () => {
      el.close();
      if (original?.isConnected) original.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      id={id}
      className={"pc-dialog modal" + (compact ? " pc-compact" : "")}
      aria-labelledby={id + "-title"}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          e.stopPropagation();
          if (!busy && !e.repeat) onClose();
        }
      }}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <header className="pc-heading">
        <span className="pc-heading-icon">
          <TreeIcon kind={icon} />
        </span>
        <div>
          <h2 id={id + "-title"}>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <button
          type="button"
          className="pc-x"
          aria-label={L("Закрыть окно", "Close dialog")}
          disabled={busy}
          onClick={onClose}
        >
          ×
        </button>
      </header>
      {children}
    </dialog>
  );
}
export function Field({
  label,
  id,
  children,
  hint,
}: {
  label: string;
  id: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <div className="pc-field">
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && <small className="pc-hint">{hint}</small>}
    </div>
  );
}
export function ErrorLine({ text }: { text: string }) {
  return text ? (
    <div className="pc-error" role="alert">
      {text}
    </div>
  ) : null;
}
export function cleanError(error: unknown) {
  return String(error instanceof Error ? error.message : error)
    .replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, "")
    .replace(/^Error:\s*/, "");
}
