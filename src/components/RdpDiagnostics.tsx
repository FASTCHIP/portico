import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import type {
  HostSample,
  MetricCode,
  NetSample,
} from "../../shared/rdpMetrics";
import { isRu } from "../uiLang";
import { L } from "./ConnectionDialogs";
import { metricMessage } from "./rdpMetricMessages";
import "./RdpDiagnostics.css";

export function RdpGlyph({
  kind,
}: {
  kind: "stats" | "scale" | "full" | "hide" | "show" | "close";
}) {
  const lines = {
    stats: "M3 18h18M5 14l4-6 4 4 6-8",
    scale: "M3 5h18v14H3zM7 15l3-3m4-1 3-3",
    full: "M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5",
    hide: "m5 15 7-7 7 7",
    show: "m5 9 7 7 7-7",
    close: "m6 6 12 12M18 6 6 18",
  };
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={lines[kind]} />
    </svg>
  );
}
function fmt(n: number | null | undefined, divisor: number, unit: string) {
  return typeof n === "number" && Number.isFinite(n)
    ? `${(n / divisor).toLocaleString(isRu ? "ru-RU" : "en-US", { maximumFractionDigits: 1 })} ${unit}`
    : "—";
}
const gib = (n: number | null) => fmt(n, 1073741824, L("ГиБ", "GiB"));
function Values({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="rdp-values">
      {rows.map(([name, value]) => (
        <Fragment key={name}>
          <dt>{name}</dt>
          <dd>
            {value === "—" ? (
              <span title={L("Показатель недоступен", "Not available")}>
                {value}
              </span>
            ) : (
              value
            )}
          </dd>
        </Fragment>
      ))}
    </dl>
  );
}
function Counters({ v, time }: { v: HostSample; time: number }) {
  return (
    <div className="rdp-sample">
      <small>
        {v.host} · {new Date(time).toLocaleTimeString(isRu ? "ru-RU" : "en-US")}
      </small>
      <Values
        rows={[
          [L("Процессор", "CPU"), fmt(v.cpu, 1, "%")],
          [
            L("Память (занято / всего)", "Memory (used / total)"),
            `${gib(v.ramUsed)} / ${gib(v.ramTotal)}`,
          ],
        ]}
      />
      {v.volumes.map((d, i) => (
        <div key={i}>
          <h4>
            {L("Диск", "Drive")} {d.name}
          </h4>
          <Values
            rows={[
              [
                L("Свободно / всего", "Free / total"),
                `${gib(d.free)} / ${gib(d.size)}`,
              ],
              [L("Чтение", "Read"), fmt(d.read, 1048576, L("МиБ/с", "MiB/s"))],
              [
                L("Запись", "Write"),
                fmt(d.write, 1048576, L("МиБ/с", "MiB/s")),
              ],
              [L("Задержка", "Latency"), fmt(d.latencyMs, 1, L("мс", "ms"))],
            ]}
          />
        </div>
      ))}
      {v.gpu.length ? (
        v.gpu.map((g, i) => (
          <div key={i}>
            <h4>{g.name}</h4>
            <Values
              rows={[
                [L("Загрузка GPU", "GPU usage"), fmt(g.load, 1, "%")],
                [L("Видеопамять", "Video memory"), gib(g.used)],
              ]}
            />
          </div>
        ))
      ) : (
        <small>{L("Данные GPU недоступны", "GPU counters unavailable")}</small>
      )}
    </div>
  );
}
export default function RdpDiagnostics({
  id,
  host,
  live,
  net,
  onClose,
}: {
  id: string;
  host: string;
  live: boolean;
  net: NetSample | null;
  onClose: () => void;
}) {
  const close = useRef<HTMLButtonElement>(null),
    mounted = useRef(false),
    lock = useRef(false);
  const [busy, B] = useState(false),
    [issue, E] = useState<MetricCode | null>(null),
    [sample, S] = useState<{ v: HostSample; t: number } | null>(null),
    [until, U] = useState(0);
  useLayoutEffect(() => {
    mounted.current = true;
    close.current?.focus({ preventScroll: true });
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!until) return;
    const timer = setTimeout(() => U(0), Math.max(0, until - Date.now()));
    return () => clearTimeout(timer);
  }, [until]);
  async function refresh() {
    if (!live || lock.current || until > Date.now()) return;
    lock.current = true;
    B(true);
    E(null);
    S(null);
    try {
      const r = await window.portico.rdp.hostMetrics(id, isRu ? "ru" : "en");
      if (!mounted.current) return;
      const applying =
        r.ok ||
        (!r.ok &&
          [
            "access",
            "kerberos",
            "transport",
            "timeout",
            "session",
            "query",
            "dns",
            "collector",
            "script-policy",
          ].includes(r.code));
      if (applying) U(Date.now() + 3000);
      if (r.ok) S({ v: r.sample, t: Date.now() });
      else {
        E(r.code);
        if (r.code === "cooldown")
          U(Date.now() + Math.min(3000, Math.max(1, r.retryAfterMs || 3000)));
      }
    } catch {
      if (mounted.current) E("collector");
    } finally {
      lock.current = false;
      if (mounted.current) B(false);
    }
  }
  return (
    <>
      <div className="rdp-diag-outside" aria-hidden="true" onClick={onClose} />
      <section
        role="dialog"
        className="rdp-inspector"
        id={"rdp-inspector-" + id}
        aria-labelledby={"rdp-inspector-title-" + id}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onClose();
            return;
          }
          if (e.key === "Tab") {
            const buttons = Array.from(
              e.currentTarget.querySelectorAll<HTMLButtonElement>(
                "button:not([disabled])",
              ),
            );
            if (
              (e.shiftKey && document.activeElement === buttons[0]) ||
              (!e.shiftKey && document.activeElement === buttons.at(-1))
            ) {
              e.preventDefault();
              (e.shiftKey ? buttons.at(-1) : buttons[0])?.focus();
            }
          }
        }}
      >
        <header className="rdp-inspector-head">
          <h2 id={"rdp-inspector-title-" + id}>
            {L("Диагностика RDP", "RDP diagnostics")}
          </h2>
          <button
            ref={close}
            type="button"
            className="rdp-dismiss"
            onClick={onClose}
          >
            <RdpGlyph kind="close" />
            {L("Скрыть", "Hide")}
          </button>
        </header>
        <div className="rdp-inspector-body">
          <h3>{L("Соединение RDP", "RDP connection")}</h3>
          <Values
            rows={[
              [
                L("Задержка (RTT)", "Latency (RTT)"),
                fmt(net?.rtt, 1, L("мс", "ms")),
              ],
              [
                L("Приём ↓", "Download ↓"),
                fmt(net?.rx, 1024, L("КиБ/с", "KiB/s")),
              ],
              [
                L("Передача ↑", "Upload ↑"),
                fmt(net?.tx, 1024, L("КиБ/с", "KiB/s")),
              ],
              [
                L("Оценка полосы", "Estimated bandwidth"),
                fmt(net?.bw, 1000, L("Мбит/с", "Mbit/s")),
              ],
              [
                L("Обновления изображения", "Screen updates"),
                fmt(net?.fps, 1, L("кадр/с", "fps")),
              ],
            ]}
          />
          <section className="rdp-host-section">
            <h3>
              {L("Удалённая Windows", "Remote Windows")} ·{" "}
              <span className="rdp-host-name">{host}</span>
            </h3>
            <p className="rdp-help">
              {L(
                "CPU, память и диски всего сервера. Отдельный запрос WinRM от пользователя Windows на этом ПК, без пароля RDP.",
                "Server-wide CPU, memory and disks. A separate WinRM query uses this PC’s Windows account, not the RDP password.",
              )}
            </p>
            <button
              type="button"
              className="rdp-secondary"
              data-rdp-refresh
              disabled={!live || busy || until > Date.now()}
              onClick={() => void refresh()}
            >
              {busy
                ? L("Запрос…", "Querying…")
                : until > Date.now()
                  ? L("Подождите…", "Please wait…")
                  : sample
                    ? L("Обновить", "Refresh")
                    : L("Получить показатели", "Get counters")}
            </button>
            {!live && <p className="rdp-help">{metricMessage("not-ready")}</p>}
            {issue && (
              <p className="rdp-result" data-reason={issue} role="status">
                {metricMessage(issue)}
                {[
                  "dns-name",
                  "loopback",
                  "access",
                  "kerberos",
                  "transport",
                  "session",
                  "query",
                  "dns",
                  "timeout",
                  "platform",
                  "script-policy",
                ].includes(issue) && (
                  <small className="rdp-fallback">
                    {L(
                      "Без WinRM: на удалённом рабочем столе откройте Диспетчер задач → Производительность.",
                      "Without WinRM: on the remote desktop, open Task Manager → Performance.",
                    )}
                  </small>
                )}
              </p>
            )}
            {sample && <Counters v={sample.v} time={sample.t} />}
          </section>
        </div>
      </section>
    </>
  );
}
