#!/usr/bin/env python3
"""Code roots of the repository, read from .ai/code-units.

One place that tells the pipeline where code lives and how to check it. The task
script (verify, UI gates, worktree setup, lockfiles), the commit-msg hook and the
guard hooks all read it, so a new layout (apps/ + packages/, a monorepo, a single
project in src/) is one edit of .ai/code-units, not a patch of the scripts.

Format of .ai/code-units, one unit per line, '#' starts a comment:

    <dir>  <kind>  <ui>  [<code paths>]

  dir         unit directory relative to the repo root; '*' matches one path segment
              (packages/*); '.' is the repo root (a single-project repo)
  kind        python  — pyproject.toml + uv: pytest, ruff check, ruff format --check
              node    — package.json scripts "test", "typecheck", "lint" (the verify contract)
              none    — known non-product code (tooling scripts): not verified, not guarded,
                        not reported as stray
  ui          yes | no — does the unit render the user-facing app (quickstart, e2e,
              browser check in /task-review are required when a task changes it)
  code paths  comma-separated, relative to dir; default: the whole dir. Required for '.'.

Usable as a module (hooks import it) and as a CLI for bash:

  codeunits.py [--root R] check               validate the file; errors to stdout, exit 1
  codeunits.py [--root R] list                dir kind ui state code   (state: ok | missing;
                                              code: space-separated paths relative to dir, '.' = all)
  codeunits.py [--root R] filter [--ui]       stdin paths → those inside code (UI) paths
  codeunits.py [--root R] units-of            stdin paths → "dir kind code" of the units they touch
  codeunits.py [--root R] stray               code files outside every unit and outside pipeline dirs
  codeunits.py [--root R] mentions --ui FILE  exit 0 if FILE names a UI code path
  codeunits.py [--root R] installs            "dir tool lockfile" per install root (node, python)
  codeunits.py [--root R] pm DIR              package manager of a node unit (npm|pnpm|yarn|bun)
  codeunits.py [--root R] install-dir DIR     where node_modules of a node unit is installed
  codeunits.py [--root R] has-script DIR NAME exit 0 if DIR/package.json has script NAME
  codeunits.py [--root R] describe [--ui]     human-readable list of code paths (messages)
"""

import fnmatch
import json
import os
import re
import subprocess
import sys

CONFIG_REL = ".ai/code-units"
KINDS = ("python", "node", "none")
MANIFEST = {"python": "pyproject.toml", "node": "package.json"}
# used when .ai/code-units is missing (old clones): the layout of the first pilot tasks
LEGACY = [("backend", "python", "no", ["."]), ("frontend", "node", "yes", ["."])]
# pipeline and documentation dirs: code there is not product code
PIPELINE_DIRS = (".ai/", ".claude/", ".specify/", ".githooks/", ".github/", "e2e/", "docs/", "specs/")
CODE_EXT = (
    ".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".vue", ".svelte", ".astro",
    ".py", ".go", ".rs", ".java", ".kt", ".swift", ".rb", ".php", ".cs",
)
LOCKFILES = (("pnpm-lock.yaml", "pnpm"), ("yarn.lock", "yarn"), ("bun.lock", "bun"), ("bun.lockb", "bun"),
             ("package-lock.json", "npm"))


SEG = r"[^/\s'\";|&]+"  # one path segment for '*'; no shell separators, so hooks can match commands


class Unit:
    def __init__(self, dir_, kind, ui, code, line):
        self.dir = dir_.strip("/") or "."
        self.kind = kind
        self.ui = ui == "yes"
        self.code = code
        self.line = line

    def dir_regex(self):
        if self.dir == ".":
            return ""
        return "/".join(SEG if part == "*" else re.escape(part) for part in self.dir.split("/")) + "/"

    def code_regexes(self):
        """Regexes (anchored at the start of a repo-relative path) of this unit's code paths."""
        out = []
        for c in self.code:
            c = c.strip("/")
            tail = "" if c in ("", ".") else "/".join(
                SEG if part == "*" else re.escape(part) for part in c.split("/")) + "/"
            out.append(self.dir_regex() + tail)
        return out

    def paths(self):
        """Code paths relative to the unit dir, for tools that take paths (ruff)."""
        return " ".join(c.strip("/") or "." for c in self.code)

    def describe(self):
        base = "" if self.dir == "." else self.dir + "/"
        return ", ".join(base + ("" if c in ("", ".") else c.strip("/") + "/") for c in self.code)


def parse(text):
    units, errors = [], []
    for n, raw in enumerate(text.splitlines(), 1):
        line = raw.split("#", 1)[0].strip()
        if not line:
            continue
        f = line.split()
        if len(f) not in (3, 4):
            errors.append("строка %d: нужно 3 или 4 поля (dir kind ui [code]): %r" % (n, raw))
            continue
        dir_, kind, ui = f[0], f[1], f[2]
        code = [c for c in f[3].split(",") if c] if len(f) == 4 else ["."]
        if kind not in KINDS:
            errors.append("строка %d: kind %r, а можно %s" % (n, kind, " | ".join(KINDS)))
        if ui not in ("yes", "no"):
            errors.append("строка %d: ui %r, а можно yes | no" % (n, ui))
        if dir_.startswith("/") or ".." in dir_.split("/"):
            errors.append("строка %d: dir %r — только путь внутри репозитория" % (n, dir_))
        if dir_.strip("/") in ("", ".") and code == ["."]:
            errors.append("строка %d: для корня '.' перечисли каталоги кода (например src,app,tests), "
                          "иначе кодом считается весь репозиторий" % n)
        units.append(Unit(dir_, kind, ui, code, n))
    return units, errors


def load(root, strict=False):
    path = os.path.join(root, CONFIG_REL)
    if not os.path.isfile(path):
        if strict:
            return [], ["нет %s — список корней кода (формат в .ai/bin/codeunits.py)" % CONFIG_REL]
        return [Unit(d, k, u, c, 0) for d, k, u, c in LEGACY], []
    with open(path, encoding="utf-8") as fh:
        return parse(fh.read())


def guarded(units):
    return [u for u in units if u.kind != "none"]


def code_regex(units, ui_only=False):
    """One regex for every code path; None when there is nothing to match."""
    parts = [r for u in guarded(units) if (u.ui or not ui_only) for r in u.code_regexes()]
    return "(?:%s)" % "|".join(parts) if parts else None


def matches(units, path, ui_only=False):
    rx = code_regex(units, ui_only)
    if path.startswith("./"):
        path = path[2:]
    return bool(rx) and re.match(rx, path) is not None


def expand(root, units):
    """Concrete units: globs become existing dirs that have the kind's manifest."""
    out = []
    for u in units:
        if "*" not in u.dir:
            state = "ok" if os.path.isdir(os.path.join(root, u.dir)) else "missing"
            out.append((u.dir, u, state))
            continue
        found = []
        for cur, dirs, _ in os.walk(root):
            dirs[:] = [d for d in dirs if d not in ("node_modules", ".git", ".venv") and not d.startswith(".")]
            rel = os.path.relpath(cur, root).replace(os.sep, "/")
            if rel != "." and fnmatch.fnmatchcase(rel, u.dir) and rel.count("/") == u.dir.count("/"):
                manifest = MANIFEST.get(u.kind)
                if manifest is None or os.path.isfile(os.path.join(cur, manifest)):
                    found.append(rel)
            if rel != "." and rel.count("/") >= u.dir.count("/"):
                dirs[:] = []
        for rel in sorted(found):
            out.append((rel, u, "ok"))
    return out


def unit_of(units, path):
    """(concrete dir, unit) owning a repo-relative path, or None."""
    for u in guarded(units):
        for rx in u.code_regexes():
            if re.match(rx, path):
                if u.dir == ".":
                    return ".", u
                depth = u.dir.count("/") + 1
                return "/".join(path.split("/")[:depth]), u
    return None


def install_root(root, d):
    """Nearest dir from d up to the repo root that has a node lockfile → (dir, pm, lockfile)."""
    cur = d
    while True:
        for name, pm in LOCKFILES:
            if os.path.isfile(os.path.join(root, cur, name)):
                return cur, pm, (name if cur == "." else cur + "/" + name)
        if cur == ".":
            return d, "npm", None
        cur = os.path.dirname(cur) or "."


def tracked_files(root):
    try:
        out = subprocess.run(["git", "-C", root, "ls-files", "-co", "--exclude-standard"],
                             capture_output=True, text=True, check=True).stdout
    except (OSError, subprocess.CalledProcessError):
        return []
    return [p for p in out.splitlines() if p]


def stray(root, units):
    known = [r for u in units for r in u.code_regexes()]  # 'none' units count as known here
    rx = re.compile("(?:%s)" % "|".join(known)) if known else None
    out = []
    for p in tracked_files(root):
        if "/" not in p or p.startswith(PIPELINE_DIRS) or not p.endswith(CODE_EXT):
            continue  # files in the repo root are tooling config (eslint.config.js, turbo.json …)
        if rx and rx.match(p):
            continue
        out.append(p)
    return out


def main(argv):
    root = None
    if len(argv) >= 2 and argv[0] == "--root":
        root, argv = argv[1], argv[2:]
    root = root or os.environ.get("TASK_ROOT") or os.getcwd()
    if not argv:
        print(__doc__)
        return 2
    cmd, args = argv[0], argv[1:]
    units, errors = load(root, strict=(cmd == "check"))
    if errors:
        for e in errors:
            print("%s: %s" % (CONFIG_REL, e))
        return 1
    if cmd == "check":
        return 0
    if cmd == "list":
        for d, u, state in expand(root, units):
            print("%s\t%s\t%s\t%s\t%s" % (d, u.kind, "yes" if u.ui else "no", state, u.paths()))
        return 0
    if cmd == "filter":
        ui = "--ui" in args
        for p in sys.stdin.read().splitlines():
            p = p.strip()
            if p and matches(units, p, ui):
                print(p)
        return 0
    if cmd == "units-of":
        seen = []
        for p in sys.stdin.read().splitlines():
            hit = unit_of(units, p.strip())
            if hit and (hit[0], hit[1].kind, hit[1].paths()) not in seen:
                seen.append((hit[0], hit[1].kind, hit[1].paths()))
        for item in seen:
            print("\t".join(item))
        return 0
    if cmd == "stray":
        for p in stray(root, units):
            print(p)
        return 0
    if cmd == "mentions":
        ui = "--ui" in args
        files = [a for a in args if not a.startswith("--")]
        rx = code_regex(units, ui)
        if not rx or not files or not os.path.isfile(files[0]):
            return 1
        with open(files[0], encoding="utf-8") as fh:
            text = fh.read()
        return 0 if re.search(r"(?:^|[\s`'\"(\[])" + rx, text, re.M) else 1
    if cmd == "installs":
        seen = []
        for d, u, state in expand(root, units):
            if state != "ok":
                continue
            if u.kind == "node":
                r, pm, lock = install_root(root, d)
                item = (r, pm, lock or "-")
            elif u.kind == "python":
                lock = "uv.lock" if d == "." else d + "/uv.lock"
                item = (d, "uv", lock if os.path.isfile(os.path.join(root, lock)) else "-")
            else:
                continue
            if item not in seen:
                seen.append(item)
        for item in seen:
            print("\t".join(item))
        return 0
    if cmd in ("pm", "install-dir"):
        r = install_root(root, args[0].strip("/") or ".")
        print(r[1] if cmd == "pm" else r[0])
        return 0
    if cmd == "has-script":
        try:
            with open(os.path.join(root, args[0], "package.json"), encoding="utf-8") as fh:
                scripts = json.load(fh).get("scripts") or {}
        except (OSError, ValueError):
            return 1
        return 0 if args[1] in scripts else 1
    if cmd == "describe":
        ui = "--ui" in args
        print(", ".join(u.describe() for u in guarded(units) if u.ui or not ui) or "(нет корней кода)")
        return 0
    print("codeunits: неизвестная команда %r" % cmd, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
