// Create the invitation inside a new, private, LOCAL directory. Never rely on a Windows chmod bit.
import * as os from "node:os";
import * as fs from "node:fs";
import * as path from "node:path";
import { execFileSync } from "node:child_process";
export function invitationDirectory(userData: string): string {
  const root = process.platform === "win32" ? userData : os.tmpdir();
  if (process.platform === "win32" && !/^[A-Za-z]:[\\/]/.test(fs.realpathSync(root)))
    throw Error("Local profile required");
  const dir = fs.mkdtempSync(path.join(root, "portico-agent-"));
  try {
    if (process.platform === "win32") {
      const sys = path.join(process.env.SystemRoot || "C:\\Windows", "System32");
      const options = { windowsHide: true, timeout: 4500, encoding: "utf8" as const };
      const user = execFileSync(path.join(sys, "whoami.exe"), ["/user", "/fo", "csv", "/nh"], options);
      const sid = /,"(S-1-[0-9-]+)"\s*$/i.exec(user)?.[1];
      if (!sid) throw Error("User SID unavailable");
      // There are no files to inherit the previous DACL. No token/credential exists yet.
      execFileSync(
        path.join(sys, "icacls.exe"),
        [dir, "/inheritance:r", "/grant:r", "*" + sid + ":(OI)(CI)F"],
        options,
      );
    } else fs.chmodSync(dir, 0o700);
    return dir;
  } catch {
    fs.rmSync(dir, { recursive: true, force: true });
    throw Error("Private local invitation unavailable");
  }
}
