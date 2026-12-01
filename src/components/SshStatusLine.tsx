import { useEffect, useState } from "react";
import type { SshMetricEvent, SshSample } from "../../shared/sshMetrics";
import { isRu } from "../uiLang";
import "./SshStatusLine.css";
const L = (ru: string, en: string) => (isRu ? ru : en);
const fmt = (n: number, frac = 1) =>
  n.toLocaleString(isRu ? "ru-RU" : "en-US", { maximumFractionDigits: frac });
function unit(total: number) {
  return total < 1073741824
    ? ([1048576, L("МиБ", "MiB")] as const)
    : ([1073741824, L("ГиБ", "GiB")] as const);
}
function mem(v: SshSample["memory"]) {
  if (!v) return "—";
  const [div, suffix] = unit(v.total);
  return `${v.used === null ? "—" : fmt(v.used / div)} / ${fmt(v.total / div)} ${suffix}`;
}
function up(v: number | null) {
  if (v === null) return "—";
  const min = Math.floor(v / 60),
    h = Math.floor(min / 60);
  return h >= 24
    ? `${Math.floor(h / 24)}${L("д", "d")} ${h % 24}${L("ч", "h")}`
    : h
      ? `${h}${L("ч", "h")} ${min % 60}${L("м", "m")}`
      : `${min}${L("м", "m")}`;
}
function Cell({
  name,
  label,
  value,
  title,
}: {
  name: string;
  label: string;
  value: string;
  title: string;
}) {
  return (
    <span
      className={"ssh-cell ssh-" + name}
      data-ssh-metric={name}
      title={title}
    >
      <span className="ssh-label">{label}</span>
      <span className="ssh-value">{value}</span>
    </span>
  );
}
let serial = 0;
export default function SshStatusLine({ paneId }: { paneId: string }) {
  const [event, E] = useState<SshMetricEvent>({ state: "opening" }),
    [attempt, R] = useState(0);
  useEffect(() => {
    let token = "",
      mounted = true;
    const api = window.portico.ssh;
    const off = api.onMetrics((id, t, v) => {
      if (mounted && id === paneId && t === token) E(v);
    });
    const stop = () => {
      if (token) {
        api.unwatchMetrics(paneId, token);
        token = "";
      }
    };
    const visibility = () => {
      stop();
      E({ state: "opening" });
      if (!document.hidden) {
        token = "m" + (++serial).toString(36);
        api.watchMetrics(paneId, token);
      }
    };
    document.addEventListener("visibilitychange", visibility);
    visibility();
    return () => {
      mounted = false;
      document.removeEventListener("visibilitychange", visibility);
      stop();
      off();
    };
  }, [paneId, attempt]);
  if (event.state !== "live") {
    const why =
      event.state === "opening"
        ? L("Получение показателей…", "Reading host metrics…")
        : event.state === "sftp"
          ? L("Нет доступа к SFTP", "SFTP unavailable")
          : event.state === "timeout"
            ? L("Сервер не ответил", "Host did not respond")
            : event.state === "ended"
              ? L("SSH-сеанс закрыт", "SSH session ended")
              : L("Счётчики Linux недоступны", "Linux counters unavailable");
    return (
      <span
        className="ssh-strip ssh-message"
        data-ssh-state={event.state}
        data-pane={paneId}
      >
        <span>{why}</span>
        {event.state !== "opening" && event.state !== "ended" && (
          <button
            type="button"
            onClick={() => {
              E({ state: "opening" });
              R((a) => a + 1);
            }}
            className="ssh-retry"
            title={L(
              "Повторить опрос без переподключения",
              "Retry without reconnecting",
            )}
            aria-label={L("Повторить опрос", "Retry metrics")}
          >
            ↻
          </button>
        )}
      </span>
    );
  }
  const v = event.sample,
    d = v.disk,
    cpu = v.cpu === null ? "—" : `${v.cpu}%`,
    os = v.info.os || "Linux";
  const detail = [
    os,
    v.info.model,
    v.info.cpus === null
      ? null
      : `${L("Логических CPU", "Logical CPUs")}: ${v.info.cpus}`,
    v.load === null
      ? null
      : `${L("Средняя нагрузка за 1 мин", "1-min load average")}: ${fmt(v.load, 2)}`,
    `${L("В работе", "Uptime")}: ${up(v.uptime)}`,
  ]
    .filter(Boolean)
    .join(" · ");
  const diskDetails = d
    ? `${L("Корневой раздел", "Root filesystem")} / · ${L("занято", "used")} ${mem({ used: d.used, total: d.total })}`
    : L("Нет данных о разделе /", "Root filesystem counters unavailable");
  return (
    <span
      className="ssh-strip"
      data-ssh-state="live"
      data-pane={paneId}
      role="group"
      tabIndex={0}
      title={detail}
      aria-label={`${detail}. CPU ${cpu}, RAM ${mem(v.memory)}. ${diskDetails}`}
    >
      <Cell name="cpu" label="CPU" value={cpu} title={detail} />
      <Cell
        name="ram"
        label="RAM"
        value={mem(v.memory)}
        title={L("Оперативная память: занято / всего", "Memory: used / total")}
      />
      <Cell
        name="disk"
        label={L("Диск /", "Disk /")}
        value={d ? `${d.pct}%` : "—"}
        title={diskDetails}
      />
      <Cell
        name="uptime"
        label={L("В работе", "Uptime")}
        value={up(v.uptime)}
        title={detail}
      />
    </span>
  );
}
