import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i] as string;
    if (ch === "*") {
      if (glob[i + 1] === "*") {
        re += ".*";
        i++;
        if (glob[i + 1] === "/") i++;
      } else re += "[^/]*";
    } else if (ch === "?") re += "[^/]";
    else re += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

/** Minimal .gitignore matcher (used when git itself is unavailable). */
export function matchesGitignore(patterns: string[], relPath: string): boolean {
  let ignored = false;
  const base = relPath.split("/").pop() ?? relPath;
  for (let raw of patterns) {
    raw = raw.trim();
    if (!raw || raw.startsWith("#")) continue;
    const negate = raw.startsWith("!");
    if (negate) raw = raw.slice(1);
    const anchored = raw.startsWith("/") || raw.slice(0, -1).includes("/");
    const pattern = raw.replace(/^\//, "").replace(/\/$/, "");
    const re = globToRegExp(pattern);
    const hit = anchored ? re.test(relPath) : re.test(base) || re.test(relPath);
    if (hit) ignored = !negate;
  }
  return ignored;
}

function findRoot(dir: string): string {
  let cur = dir;
  for (;;) {
    if (existsSync(join(cur, ".git"))) return cur;
    const parent = dirname(cur);
    if (parent === cur) return dir;
    cur = parent;
  }
}

export function isGitIgnored(file: string): boolean {
  const dir = dirname(file);
  try {
    execFileSync("git", ["check-ignore", "-q", "--no-index", file], { cwd: dir, stdio: "ignore" });
    return true;
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 1) return false; // git ran: not ignored
  }
  // Fallback: read every .gitignore between the repo root and the file.
  const root = findRoot(dir);
  let cur = dir;
  const chain: string[] = [];
  for (;;) {
    chain.unshift(cur);
    if (cur === root) break;
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  let ignored = false;
  for (const d of chain) {
    const gi = join(d, ".gitignore");
    if (!existsSync(gi)) continue;
    const rel = relative(d, file).split(sep).join("/");
    if (matchesGitignore(readFileSync(gi, "utf8").split(/\r?\n/), rel)) ignored = true;
  }
  return ignored;
}
