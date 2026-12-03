"""Tests for .ai/code-units and the hooks that read it.

Run: python3 -m unittest discover -s .ai/tests -v   (no dependencies, Python 3.9+)
"""

import json
import os
import subprocess
import sys
import tempfile
import unittest

BIN = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "bin")
sys.path.insert(0, BIN)
import codeunits  # noqa: E402

LEGACY = "backend python no\nfrontend node yes\n"
MONOREPO = LEGACY + "apps/api node no\napps/web node yes\npackages/* node no\ntools none no\n"
ROOT_APP = ". node yes src,app,tests\n"
RENAMED = "server node no\n. python no src,tests\n"


def repo(config, files=()):
    """Temp git repo with .ai/code-units and the given files."""
    d = tempfile.mkdtemp()
    subprocess.run(["git", "init", "-q", d], check=True)
    if config is not None:
        os.makedirs(os.path.join(d, ".ai"))
        with open(os.path.join(d, ".ai", "code-units"), "w") as fh:
            fh.write(config)
    for f in files:
        p = os.path.join(d, f)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w") as fh:
            fh.write("{}\n" if f.endswith(".json") else "x\n")
    return d


def hook(name, payload, root):
    env = dict(os.environ, CLAUDE_PROJECT_DIR=root)
    env.pop("TASK_MAIN_EDITS", None)
    out = subprocess.run([sys.executable, os.path.join(BIN, name)], input=json.dumps(payload),
                         capture_output=True, text=True, env=env, check=True).stdout
    return "deny" if '"deny"' in out else "allow"


class Parse(unittest.TestCase):
    def test_valid_layouts(self):
        for cfg in (LEGACY, MONOREPO, ROOT_APP, RENAMED):
            self.assertEqual(codeunits.parse(cfg)[1], [], cfg)

    def test_errors(self):
        for bad in ("backend ruby no\n", "backend python maybe\n", "backend python\n",
                    ". node yes\n", "../x node no\n", "a b c d e\n"):
            self.assertTrue(codeunits.parse(bad)[1], bad)

    def test_missing_file_is_legacy_except_check(self):
        d = repo(None)
        units, errors = codeunits.load(d)
        self.assertEqual([u.dir for u in units], ["backend", "frontend"])
        self.assertTrue(codeunits.load(d, strict=True)[1])


class Matching(unittest.TestCase):
    def check(self, cfg, path, code, ui):
        units = codeunits.parse(cfg)[0]
        self.assertEqual(codeunits.matches(units, path), code, path)
        self.assertEqual(codeunits.matches(units, path, ui_only=True), ui, path)

    def test_legacy(self):
        self.check(LEGACY, "backend/src/app.py", True, False)
        self.check(LEGACY, "frontend/src/App.tsx", True, True)
        self.check(LEGACY, "backend.md", False, False)
        self.check(LEGACY, "e2e/tests/x.spec.ts", False, False)

    def test_monorepo(self):
        self.check(MONOREPO, "apps/api/src/main.ts", True, False)
        self.check(MONOREPO, "apps/web/app/page.tsx", True, True)
        self.check(MONOREPO, "packages/contracts/src/index.ts", True, False)
        self.check(MONOREPO, "packages/index.ts", False, False)
        self.check(MONOREPO, "apps/admin/src/x.ts", False, False)
        self.check(MONOREPO, "tools/gen.ts", False, False)  # none: not guarded

    def test_root_app_and_renamed(self):
        self.check(ROOT_APP, "src/lib/x.ts", True, True)
        self.check(ROOT_APP, "app/page.tsx", True, True)
        self.check(ROOT_APP, "next.config.ts", False, False)
        self.check(ROOT_APP, "docs/x.md", False, False)
        self.check(RENAMED, "server/src/main.ts", True, False)
        self.check(RENAMED, "src/pkg/mod.py", True, False)
        self.check(RENAMED, "tests/test_mod.py", True, False)

    def test_units_of(self):
        units = codeunits.parse(MONOREPO)[0]
        self.assertEqual(codeunits.unit_of(units, "packages/contracts/src/a.ts")[0], "packages/contracts")
        self.assertEqual(codeunits.unit_of(codeunits.parse(ROOT_APP)[0], "src/a.ts")[0], ".")
        self.assertIsNone(codeunits.unit_of(units, "README.md"))


class Stray(unittest.TestCase):
    def test_reports_only_undeclared_code(self):
        d = repo(LEGACY, ["backend/a.py", "apps/api/src/main.ts", "e2e/tests/x.spec.ts", ".ai/bin/x.py",
                          "eslint.config.js", "docs/x.ts", "apps/api/README.md"])
        self.assertEqual(codeunits.stray(d, codeunits.load(d)[0]), ["apps/api/src/main.ts"])

    def test_none_kind_is_known(self):
        d = repo(MONOREPO, ["tools/gen.ts", "apps/api/src/main.ts"])
        self.assertEqual(codeunits.stray(d, codeunits.load(d)[0]), [])


class Expand(unittest.TestCase):
    def test_globs_need_a_manifest(self):
        d = repo(MONOREPO, ["packages/contracts/package.json", "packages/notes/README.md", "apps/web/package.json"])
        got = {(dd, st) for dd, _, st in codeunits.expand(d, codeunits.load(d)[0])}
        self.assertIn(("packages/contracts", "ok"), got)
        self.assertNotIn(("packages/notes", "ok"), got)
        self.assertIn(("apps/api", "missing"), got)
        self.assertIn(("apps/web", "ok"), got)

    def test_install_root_walks_up_to_lockfile(self):
        d = repo(MONOREPO, ["package-lock.json", "apps/web/package.json", "frontend/package-lock.json"])
        self.assertEqual(codeunits.install_root(d, "apps/web")[:2], (".", "npm"))
        self.assertEqual(codeunits.install_root(d, "frontend")[:2], ("frontend", "npm"))
        d = repo(ROOT_APP, ["pnpm-lock.yaml"])
        self.assertEqual(codeunits.install_root(d, ".")[:2], (".", "pnpm"))


class GuardCodeEdits(unittest.TestCase):
    def edit(self, root, path, agent=None):
        payload = {"tool_name": "Edit", "cwd": root, "tool_input": {"file_path": path}}
        if agent:
            payload["agent_type"] = agent
        return hook("guard-code-edits", payload, root)

    def test_layouts(self):
        cases = [
            (LEGACY, "backend/src/a.py", "deny"), (LEGACY, "frontend/src/a.tsx", "deny"),
            (LEGACY, "apps/api/src/a.ts", "allow"), (LEGACY, ".ai/tasks/T-1.md", "allow"),
            (MONOREPO, "apps/api/src/a.ts", "deny"), (MONOREPO, "packages/contracts/src/a.ts", "deny"),
            (MONOREPO, "tools/gen.ts", "allow"), (MONOREPO, "specs/001/plan.md", "allow"),
            (MONOREPO, ".ai/worktrees/T-4-t01/apps/web/app/page.tsx", "deny"),
            (ROOT_APP, "src/a.ts", "deny"), (ROOT_APP, "app/page.tsx", "deny"), (ROOT_APP, "README.md", "allow"),
            (RENAMED, "server/src/main.ts", "deny"), (RENAMED, "tests/test_x.py", "deny"),
        ]
        for cfg, path, want in cases:
            root = repo(cfg)
            self.assertEqual(self.edit(root, path), want, (cfg, path))

    def test_implementer_and_new_dirs(self):
        root = repo(MONOREPO)
        self.assertEqual(self.edit(root, "apps/web/app/new.tsx", agent="implementer"), "allow")
        # declared root that does not exist yet is guarded too
        self.assertEqual(self.edit(root, "apps/web/app/new.tsx"), "deny")

    def test_broken_config_falls_back_to_legacy(self):
        root = repo("apps/api ruby no\n")
        self.assertEqual(self.edit(root, "backend/a.py"), "deny")


class GuardShellWrites(unittest.TestCase):
    def run_cmd(self, cfg, cmd, cwd_rel=""):
        root = repo(cfg)
        cwd = os.path.join(root, cwd_rel)
        os.makedirs(cwd, exist_ok=True)
        return hook("guard-shell-writes", {"tool_name": "Bash", "cwd": cwd, "tool_input": {"command": cmd}}, root)

    def test_legacy_table(self):
        # same decisions as before .ai/code-units
        cases = [
            ("cat > backend/src/x.py <<'EOF'\nprint(1)\nEOF", "deny"),
            ("sed -i '' 's/a/b/' frontend/src/App.tsx", "deny"),
            ("echo hi > frontend/src/x.ts", "deny"),
            ("cd backend && echo x > a.py", "deny"),
            ("python3 -c \"open('backend/a.py','w').write('x')\"", "deny"),
            ("echo x | tee -a frontend/a.ts", "deny"),
            ("cd frontend && npm test -- --run", "allow"),
            ("uv run pytest -q backend/tests", "allow"),
            ("git commit -m 'fix: sed -i in backend/x.py'", "allow"),
            ("echo x > /tmp/out.txt", "allow"),
            ("cat backend/src/x.py", "allow"),
        ]
        for cmd, want in cases:
            self.assertEqual(self.run_cmd(LEGACY, cmd), want, cmd)

    def test_new_layouts(self):
        cases = [
            (MONOREPO, "cat > apps/api/src/x.ts <<'EOF'\nx\nEOF", "", "deny"),
            (MONOREPO, "cd apps/web && echo x > app/page.tsx", "", "deny"),
            (MONOREPO, "sed -i 's/a/b/' packages/contracts/src/index.ts", "", "deny"),
            (MONOREPO, "echo x > page.tsx", "apps/web/app", "deny"),
            (MONOREPO, "cd apps && ls", "", "allow"),
            (MONOREPO, "npm run test --workspace apps/api", "", "allow"),
            (MONOREPO, "echo x > tools/gen.ts", "", "allow"),
            (ROOT_APP, "echo x > src/a.ts", "", "deny"),
            (ROOT_APP, "cd src && sed -i 's/a/b/' a.ts", "", "deny"),
            (ROOT_APP, "echo '{}' > package.json", "", "allow"),
            (RENAMED, "echo x > server/src/a.ts", "", "deny"),
            (RENAMED, "echo x > backend/a.py", "", "allow"),
        ]
        for cfg, cmd, cwd, want in cases:
            self.assertEqual(self.run_cmd(cfg, cmd, cwd), want, (cfg, cmd, cwd))


if __name__ == "__main__":
    unittest.main()
