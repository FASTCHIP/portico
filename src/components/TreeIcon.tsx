export type IconKind = "root" | "folder" | "ssh" | "telnet" | "rdp" | "tools" | "macros" | "sftp" | "tabs" | "log" | "search" | "expand" | "collapse" | "menu";
/** Small locally drawn icons: consistent pixels instead of platform-dependent emoji. */
export default function TreeIcon({ kind, open = false }: { kind: IconKind; open?: boolean }) {
  return <svg className={`tree-icon icon-${kind}`} width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
    {kind === "folder" || kind === "sftp" ? <>
      <path d="M2.5 5h6l1.5 2h7.5v9.5h-15Z" fill="#dfaf44" stroke="#a58336" />
      <path d={open ? "M4 8.5h15l-3 8H1.5Z" : "M2.5 8h15v8.5h-15Z"} fill="#f8d982" stroke="#b6974c" />
      <path d="M4 10h11" stroke="#fff2c7" />
    </> : kind === "root" ? <>
      <rect x="2" y="3" width="16" height="13" rx="1" fill="#eef3f5" stroke="#778a96" />
      <circle cx="7" cy="7" r="2" fill="#e4b869" /><path d="M3.5 13c0-5 7-5 7 0" fill="#6189b0" />
      <path d="M12 6h4m-4 3h4m-4 3h3" stroke="#8397a1" />
    </> : kind === "ssh" || kind === "telnet" || kind === "rdp" || kind === "tabs" ? <>
      <rect x="2" y="3" width="16" height="12" rx="1" fill="#c9d2d9" stroke="#79858d" />
      <rect x="4" y="5" width="12" height="8" fill={kind === "rdp" ? "#64addc" : kind === "telnet" ? "#28527b" : "#273037"} />
      {kind === "rdp" ? <><path d="m5 6 4-.5v3H5Z" fill="#ef6a52" /><path d="m10 5.5 5-.5v3.5h-5Z" fill="#8ac774" /><path d="M5 9.5h4V12l-4-.5Z" fill="#65acdf" /><path d="M10 9.5h5V13l-5-.5Z" fill="#f2cc58" /></> : <path d="m5 7 2 2-2 2m4 0h3" stroke={kind === "telnet" ? "#d3e7fa" : "#eaf2e6"} strokeWidth="1.2" />}
      <path d="M8 15v2H5m7-2v2h3M5 17h10" stroke="#79858d" />
    </> : kind === "tools" ? <path d="m5 3 3 3-2 2-3-3a4 4 0 0 0 5 5l6 7a2 2 0 0 0 3-3l-7-6a4 4 0 0 0-5-5Z" fill="#9dabb4" stroke="#64727e" />
    : kind === "macros" ? <><circle cx="10" cy="10" r="7" fill="#f8e5e3" stroke="#a46d66" /><circle cx="10" cy="10" r="4" fill="#c45d53" /></>
    : kind === "log" ? <><path d="M4 2h9l3 3v13H4Z" fill="#f8f8f3" stroke="#8a938d" /><path d="M7 7h6m-6 3h6m-6 3h5" stroke="#759bb2" /></>
    : kind === "search" ? <><circle cx="8" cy="8" r="4.5" stroke="currentColor" /><path d="m11.5 11.5 5 5" stroke="currentColor" strokeWidth="1.5" /></>
    : kind === "expand" || kind === "collapse" ? <><rect x="3.5" y="3.5" width="13" height="13" stroke="currentColor" /><path d="M6 10h8" stroke="currentColor" />{kind === "expand" && <path d="M10 6v8" stroke="currentColor" />}</>
    : <><circle cx="4" cy="10" r="1.2" fill="currentColor" /><circle cx="10" cy="10" r="1.2" fill="currentColor" /><circle cx="16" cy="10" r="1.2" fill="currentColor" /></>}
  </svg>;
}
