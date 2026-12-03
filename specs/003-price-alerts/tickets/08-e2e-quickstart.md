# 08: E2E: quickstart scenarios

**What to build:** Every non-manual quickstart scenario of the Alerts page runs as a Playwright test against the running alerts recipe (API in manual price mode + web app), so `/task-review` and `/task-done` can rely on `.ai/bin/task e2e`. Requires the workflow change W1 (named serve recipes) to be on the task branch.

**Spec refs:** T-004-QS1..T-004-QS15, R15, quickstart.md

**Blocked by:** 01, 02, 03, 04, 05, 06, 07

**Status:** ready-for-agent

- [x] One test per scenario T-004-QS1 … T-004-QS15 in `e2e/tests/alerts/`, the scenario ID in each test title; QS16 stays manual.
- [x] Helpers in `e2e/tests/alerts/` (or `e2e/support/`): fresh user per test, create alert via `API_URL`, inject tick with strictly increasing `ts`, set `uid` cookie, block/unblock the stream route.
- [x] Tests use only the UI contract names from the plan (roles, labels), no CSS classes.
- [x] Shared smoke test passes for the alerts recipe (`#root`, no console errors, 375 px).
- [x] `.ai/serve.d/alerts.env` matches how the apps are launched.
- [ ] `.ai/bin/task e2e` → `E2E: PASS` (T-003 tests still green on the default recipe).
- [ ] `.ai/bin/task verify` → `VERIFY: PASS`.
