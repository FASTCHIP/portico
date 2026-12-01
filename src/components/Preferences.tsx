import { useRef, useState } from "react";
import { isRu, toggleLanguage } from "../uiLang";
import { useStore } from "../store";
const defaults = {
  size: 14,
  history: 10000,
  font: "Consolas",
  quality: "auto" as "auto" | "slow" | "normal" | "lan",
  copy: false,
  sshMetrics: true,
};
export function readPrefs(): typeof defaults {
  try {
    const v = JSON.parse(localStorage.getItem("portico.preferences") || "{}");
    return {
      size: [12, 14, 16, 18, 20, 24].includes(v.size) ? v.size : 14,
      history: [1000, 5000, 10000, 50000].includes(v.history)
        ? v.history
        : 10000,
      font: ["Consolas", "Cascadia Mono", "monospace"].includes(v.font)
        ? v.font
        : "Consolas",
      quality: ["auto", "slow", "normal", "lan"].includes(v.quality)
        ? v.quality
        : "auto",
      copy: v.copy === true,
      sshMetrics: v.sshMetrics !== false,
    };
  } catch {
    return defaults;
  }
}
export default function Preferences() {
  const ref = useRef<HTMLDialogElement>(null),
    [v, V] = useState(readPrefs),
    theme = useStore((s) => s.theme);
  const t = (ru: string, en: string) => (isRu ? ru : en);
  return (
    <>
      <button
        id="preferences"
        className="tbtn"
        onClick={() => {
          V(readPrefs());
          ref.current?.showModal();
        }}
      >
        <span className="tbtn-icon">⚙</span>
        {t("Настройки", "Settings")}
      </button>
      <dialog ref={ref} aria-label={t("Настройки", "Settings")}>
        <form method="dialog">
          <h2>{t("Настройки", "Settings")}</h2>
          <fieldset>
            <legend>{t("Терминал", "Terminal")}</legend>
            {(["font", "size", "history"] as const).map((k, i) => (
              <label key={k} style={{ display: "block" }}>
                {
                  [
                    t("Шрифт", "Font"),
                    t("Размер", "Size"),
                    t("Строк истории", "Scrollback lines"),
                  ][i]
                }{" "}
                <select
                  id={"pref-" + k}
                  value={v[k]}
                  onChange={(e) =>
                    V({
                      ...v,
                      [k]:
                        k === "font" ? e.target.value : Number(e.target.value),
                    })
                  }
                >
                  {[
                    ["Consolas", "Cascadia Mono", "monospace"],
                    [12, 14, 16, 18, 20, 24],
                    [1000, 5000, 10000, 50000],
                  ][i].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
            ))}
            <label>
              <input
                type="checkbox"
                checked={v.copy}
                onChange={(e) => V({ ...v, copy: e.target.checked })}
              />
              {t(
                "Копировать выделенный текст автоматически",
                "Automatically copy selected text",
              )}
            </label>
            <label style={{ display: "block" }}>
              <input
                id="pref-ssh-metrics"
                type="checkbox"
                checked={v.sshMetrics}
                onChange={(e) => V({ ...v, sshMetrics: e.target.checked })}
              />
              {t(
                "Показывать нагрузку SSH-хоста в строке состояния",
                "Show SSH host metrics in the status bar",
              )}
            </label>
          </fieldset>
          <label>
            {t("Качество новых RDP-подключений", "New RDP connection quality")}{" "}
            <select
              value={v.quality}
              onChange={(e) =>
                V({ ...v, quality: e.target.value as typeof v.quality })
              }
            >
              {["auto", "slow", "normal", "lan"].map((k, i) => (
                <option key={k} value={k}>
                  {
                    [
                      t("Авто", "Auto"),
                      t("Медленный", "Slow"),
                      t("Обычный", "Normal"),
                      "LAN",
                    ][i]
                  }
                </option>
              ))}
            </select>
          </label>
          <p>
            <button type="button" onClick={toggleLanguage}>
              {isRu ? "Русский → English" : "English → Русский"}
            </button>{" "}
            <button
              type="button"
              onClick={() => useStore.getState().toggleTheme()}
            >
              {t("Сменить тему", "Switch theme")} ({theme})
            </button>
          </p>
          <p>
            Ctrl+Shift+T — {t("терминал", "terminal")} · Ctrl+Shift+F —{" "}
            {t("поиск", "search")}
          </p>
          <button
            id="pref-save"
            onClick={() => {
              localStorage.setItem("portico.preferences", JSON.stringify(v));
              window.dispatchEvent(new Event("terminal-preferences"));
            }}
          >
            {t("Сохранить", "Save")}
          </button>{" "}
          <button>{t("Закрыть", "Close")}</button>
        </form>
      </dialog>
    </>
  );
}
