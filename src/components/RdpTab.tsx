import {
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type KeyboardEvent,
} from "react";
import { useStore, type Tab } from "../store";
import { rdpKeys } from "../rdpKeys";
import { canvasPoint, wheelEncoder } from "../rdpWheel";
import {
  L,
  Field,
  StorageSelect,
  cleanError,
  type StorageChoice,
} from "./ConnectionDialogs";
import RdpDiagnostics, { RdpGlyph } from "./RdpDiagnostics";
import type { NetSample } from "../../shared/rdpMetrics";
export default function RdpTab({ tab }: { tab: Tab }) {
  const api = window.portico.rdp,
    id = tab.id,
    cfg = tab.ssh!,
    card = !!cfg.rdpCardLogin;
  const canvas = useRef<HTMLCanvasElement>(null),
    root = useRef<HTMLDivElement>(null),
    pending = useRef(false),
    live = useRef(false);
  const [status, S] = useState(""),
    [note, N] = useState(""),
    [pw, P] = useState(""),
    [storage, V] = useState<StorageChoice>("ask"),
    [alias, A] = useState(""),
    [phase, H] = useState<"idle" | "live" | "waiting">("idle"),
    [fit, F] = useState(cfg.rdpFit !== false),
    [tools, T] = useState(() => {
      try {
        return localStorage.getItem("portico.rdp.hideToolbar") !== "1";
      } catch {
        return true;
      }
    }),
    [diag, D] = useState(false),
    [net, Net] = useState<NetSample | null>(null),
    [full, Full] = useState(false),
    [important, Important] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null),
    reveal = useRef<HTMLButtonElement>(null);
  const activeId = useStore((s) => s.activeId);
  function focusSession() {
    if (live.current && canvas.current?.getClientRects().length)
      canvas.current.focus({ preventScroll: true });
    else trigger.current?.focus({ preventScroll: true });
  }
  function closeDiag() {
    D(false);
    focusSession();
  }
  function showToolbar(show: boolean) {
    T(show);
    try {
      localStorage.setItem("portico.rdp.hideToolbar", show ? "0" : "1");
    } catch {
      /* preference is optional */
    }
  }
  useEffect(() => {
    if (activeId !== id) D(false);
  }, [activeId, id]);
  useEffect(() => {
    const changed = () => Full(document.fullscreenElement === root.current);
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);
  useEffect(() => {
    if (!note || important) return;
    const t = setTimeout(() => N(""), 4200);
    return () => clearTimeout(t);
  }, [note, important]);
  const cmd = (t: number, a = 0, b = 0) => api.input(id, t, a, b);
  const [keyboard] = useState(() =>
    rdpKeys((t, a, b) => {
      void cmd(t, a, b);
    }),
  );
  useEffect(() => {
    if (phase === "live") canvas.current?.focus();
    const release = () => keyboard.release();
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("blur", release);
      release();
    };
  }, [phase, keyboard]);
  async function start(password: string, scope: StorageChoice = "ask") {
    if (pending.current) return;
    pending.current = true;
    H("waiting");
    Net(null);
    D(false);
    Important(false);
    S(L("Подключение…", "Connecting…"));
    N("");
    P("");
    const remember =
      card || !password || scope === "ask"
        ? undefined
        : scope === "session"
          ? { scope: "session" as const }
          : { scope: "book" as const, name: alias.trim() || cfg.username };
    V("ask");
    A("");
    try {
      await api.start(id, tab.profileId!, password, remember, {
        host: cfg.host,
        port: cfg.port,
        username: cfg.username,
        card,
      });
    } catch (e) {
      H("idle");
      S(cleanError(e));
      pending.current = false;
    }
  }
  useEffect(() => {
    let mounted = true;
    const off = api.listen((sid, t, b) => {
      if (sid !== id) return;
      if (t === "connected") {
        live.current = true;
        H("live");
        S("");
        void cmd(1);
      } else if (t === "stats") {
        if (live.current) Net(b);
      } else if (t === "credential-saved") {
        Important(false);
        N(L("Пароль сохранён.", "Password saved."));
        void window.portico.profiles
          .list()
          .then((r) => {
            if (mounted) useStore.getState().applyProfiles(r);
          })
          .catch(() => {
            if (mounted)
              N(
                L(
                  "Пароль сохранён. Обновите список подключений.",
                  "Password saved. Refresh the session list.",
                ),
              );
          });
      } else if (t === "credential-error") {
        Important(true);
        N(
          L(
            "Вход выполнен, но пароль не сохранён. ",
            "Signed in, but the password was not saved. ",
          ) + String(b),
        );
      } else if (t === "frame" || t === "idle") {
        if (t === "frame" && canvas.current) {
          const src = new Uint8Array(b),
            v = new DataView(src.buffer),
            c = canvas.current,
            x = v.getUint32(0, true),
            y = v.getUint32(4, true);
          if (c.width !== x || c.height !== y) {
            c.width = x;
            c.height = y;
            c.style.setProperty("--rdp-aspect", String(x / y));
          }
          c.getContext("2d")?.putImageData(
            new ImageData(new Uint8ClampedArray(src.buffer, 8), x, y),
            0,
            0,
          );
        }
        if (live.current)
          setTimeout(() => {
            if (live.current) void cmd(1);
          }, 80);
      } else if (t === "error") {
        live.current = false;
        pending.current = false;
        H("idle");
        S(cleanError(b));
        Net(null);
        D(false);
        N("");
      }
    });
    const auto = setTimeout(() => {
      if (cfg.hasPassword && !card) void start("");
    }, 0);
    return () => {
      mounted = false;
      clearTimeout(auto);
      live.current = false;
      off();
      void api.stop(id);
    };
  }, [id]);
  useEffect(() => {
    const c = canvas.current;
    if (!c || phase !== "live" || activeId !== id || diag) return;
    const encode = wheelEncoder();
    const wheel = (e: WheelEvent) => {
      if (!live.current || useStore.getState().activeId !== id) return;
      const xy = canvasPoint(c, e.clientX, e.clientY);
      if (xy === null) return;
      // Only capture over the remote surface, even when the 1:1 viewport itself can scroll.
      e.preventDefault();
      e.stopPropagation();
      const flags = encode(e.deltaMode, e.deltaX, e.deltaY);
      if (flags.length === 0) return;
      // MS-RDPBCGR: servers may ignore x/y of WHEEL. Position the pointer first, separately.
      void api.input(id, 2, 0x0800, xy);
      for (const f of flags) void api.input(id, 2, f, xy);
    };
    c.addEventListener("wheel", wheel, { passive: false });
    return () => c.removeEventListener("wheel", wheel);
  }, [api, id, activeId, phase, diag]);
  const mouse = (e: PointerEvent<HTMLCanvasElement>, flags: number) => {
    const xy = canvasPoint(e.currentTarget, e.clientX, e.clientY);
    if (xy !== null) void cmd(2, flags, xy);
  };
  const key = (e: KeyboardEvent, down: boolean) => {
    e.preventDefault();
    e.stopPropagation();
    keyboard.event(e, down);
  };
  const passId = "rdp-once-" + id,
    scopeId = "rdp-once-scope-" + id,
    nameId = "rdp-once-name-" + id;
  return (
    <div ref={root} className="rdp-workspace">
      {tools ? (
        <div
          className="rdp-tools"
          role="group"
          aria-label={L("Панель RDP", "RDP toolbar")}
        >
          <span className="rdp-mark">RDP</span>
          <span className="rdp-spacer" />
          <button
            type="button"
            className="rdp-tool"
            data-rdp-scale
            aria-pressed={fit}
            title={L("Переключить масштаб", "Toggle scaling")}
            onClick={() => {
              F(!fit);
              D(false);
              focusSession();
            }}
          >
            <RdpGlyph kind="scale" />
            <span>{fit ? L("Вписать", "Fit") : "1:1"}</span>
          </button>
          <button
            type="button"
            className="rdp-tool"
            aria-pressed={full}
            title={
              full
                ? L("Выйти из полного экрана", "Exit full screen")
                : L("Полный экран", "Full screen")
            }
            onClick={() => {
              D(false);
              void (
                full
                  ? document.exitFullscreen()
                  : root.current?.requestFullscreen()
              )?.catch(() => {
                Important(true);
                N(
                  L(
                    "Не удалось изменить полноэкранный режим.",
                    "Could not change full-screen mode.",
                  ),
                );
              });
              focusSession();
            }}
          >
            <RdpGlyph kind="full" />
            <span className="rdp-tool-optional">
              {full
                ? L("В окне", "Windowed")
                : L("Полный экран", "Full screen")}
            </span>
          </button>
          <button
            type="button"
            ref={trigger}
            className="rdp-tool"
            data-rdp-diagnostics
            aria-expanded={diag}
            aria-controls={diag ? "rdp-inspector-" + id : undefined}
            aria-haspopup="dialog"
            onClick={() => {
              if (diag) closeDiag();
              else D(true);
            }}
          >
            <RdpGlyph kind="stats" />
            {L("Диагностика", "Diagnostics")}
          </button>
          <button
            type="button"
            className="rdp-tool"
            data-rdp-hide-tools
            aria-label={L("Скрыть панель RDP", "Hide RDP toolbar")}
            title={L("Скрыть панель RDP", "Hide RDP toolbar")}
            onClick={() => {
              D(false);
              showToolbar(false);
              requestAnimationFrame(() => {
                if (live.current) focusSession();
                else reveal.current?.focus();
              });
            }}
          >
            <RdpGlyph kind="hide" />
          </button>
        </div>
      ) : (
        <button
          ref={reveal}
          type="button"
          className="rdp-tool rdp-tools-reveal"
          data-rdp-show-tools
          aria-label={L("Показать панель RDP", "Show RDP toolbar")}
          title={L("Показать панель RDP", "Show RDP toolbar")}
          onClick={() => {
            showToolbar(true);
            requestAnimationFrame(() => trigger.current?.focus());
          }}
        >
          <RdpGlyph kind="show" />
          RDP
        </button>
      )}
      <div
        className={"rdp-view" + (fit ? " is-fit" : "")}
        data-live={phase === "live"}
      >
        {status && (
          <p className="rdp-start-status" role="status">
            {status}
          </p>
        )}
        {phase === "idle" && (
          <form
            className="pc-login"
            aria-label={L(
              "Вход в удалённый рабочий стол",
              "Remote desktop sign-in",
            )}
            onSubmit={(e) => {
              e.preventDefault();
              void start(pw, storage);
            }}
          >
            <h3>
              {card
                ? L("Вход по смарт-карте", "Smart-card sign-in")
                : L("Вход в Windows", "Windows sign-in")}
            </h3>
            <div className="pc-dest-label">
              {cfg.username ? cfg.username + " · " : ""}
              {cfg.host}:{cfg.port}
            </div>
            <Field
              id={passId}
              label={
                card
                  ? L("PIN смарт-карты", "Smart-card PIN")
                  : L("Пароль", "Password")
              }
            >
              <input
                id={passId}
                aria-label={
                  card
                    ? L("PIN смарт-карты", "Smart-card PIN")
                    : L("Разовый пароль RDP", "One-time RDP password")
                }
                type="password"
                value={pw}
                autoComplete="off"
                placeholder={
                  !card && cfg.hasPassword
                    ? L(
                        "Пусто — использовать сохранённый",
                        "Blank to use stored password",
                      )
                    : ""
                }
                onChange={(e) => P(e.target.value)}
              />
            </Field>
            {!card && (
              <Field
                id={scopeId}
                label={L("После успешного входа", "After successful sign-in")}
              >
                <StorageSelect id={scopeId} value={storage} onChange={V} />
              </Field>
            )}
            {!card && storage === "book" && (
              <Field
                id={nameId}
                label={L("Название в книге записей", "Account book name")}
              >
                <input
                  id={nameId}
                  maxLength={160}
                  value={alias}
                  onChange={(e) => A(e.target.value)}
                  placeholder={cfg.username}
                />
              </Field>
            )}
            {card && (
              <p className="pc-note">
                {L(
                  "PIN передаётся только для этого входа и не сохраняется.",
                  "The PIN is used only for this sign-in and is never saved.",
                )}
              </p>
            )}
            <button
              className="pc-primary"
              disabled={
                !(pw || (!card && cfg.hasPassword && storage === "ask")) ||
                (storage === "book" && !(alias.trim() || cfg.username.trim()))
              }
            >
              {L("Подключиться", "Connect")}
            </button>
          </form>
        )}
        <canvas
          ref={canvas}
          tabIndex={0}
          style={{
            display: phase === "live" ? "block" : "none",
            cursor: "default",
          }}
          onContextMenu={(e) => e.preventDefault()}
          onPointerDown={(e) => {
            e.currentTarget.focus();
            e.currentTarget.setPointerCapture(e.pointerId);
            mouse(e, 0x8000 | ([0x1000, 0x4000, 0x2000][e.button] || 0));
          }}
          onPointerUp={(e) => mouse(e, [0x1000, 0x4000, 0x2000][e.button] || 0)}
          onPointerMove={(e) => mouse(e, 0x0800)}
          onBlur={() => keyboard.release()}
          onKeyDown={(e) => key(e, true)}
          onKeyUp={(e) => key(e, false)}
        />
      </div>
      {note && (
        <p className="pc-note rdp-notice" role="status">
          {note}
          <button
            type="button"
            aria-label={L("Скрыть уведомление", "Dismiss notification")}
            onClick={() => {
              N("");
              focusSession();
            }}
          >
            ×
          </button>
        </p>
      )}
      {diag && tools && (
        <RdpDiagnostics
          id={id}
          host={cfg.host}
          live={phase === "live"}
          net={net}
          onClose={closeDiag}
        />
      )}
    </div>
  );
}
