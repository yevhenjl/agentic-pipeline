# trading-lab: пилот AI SDLC v2

Песочница, на которой обкатываем конвейер v2 (профиль `local`: только Claude Code + git) на трёх задачах:

| Порядок | Задача | Тир | Что проверяем |
|---|---|---|---|
| 1 | T-001 Движок челленджей (backend) | T2 | основной путь: grill → spec-kit → code-review |
| 2 | T-002 Order book (frontend) | T1 | лёгкий путь без spec-kit |
| 3 | T-003 Лидерборд турнира (fullstack) | T3 | тяжёлый путь: модель угроз, ADR, spec-коммит до кода |

Что внутри:

- `CLAUDE.md` — правила конвейера и тиров для агента.
- `.ai/bin/task` и `.claude/skills/task-*` — конвейер: ворота, статусы, коммиты, verify, merge.
- `.claude/agents/implementer.md` — субагент для кода на Sonnet.
- `CODING_STANDARDS.md` — ось Standards для `/code-review`.
- `docs/agents/` — настройки skills Мэтта: трекер = `.ai/tasks/`, спеки = `specs/` spec-kit.
- `.ai/tasks/` — задачи без референсных решений.
- Ключ с ожидаемыми ответами для метрики grilling recall хранится вне репозитория, у человека. Агенту его не показывать.
- `.ai/workflow.yaml` — будущий конфиг `/sdlc`; пока справочный.
- `.ai/code-units` — корни кода: где лежит код, как его проверяет verify (`node`: скрипты `test`, `typecheck`, `lint`; `python`: pytest и ruff) и какой из них UI. Под другую раскладку (`apps/*` + `packages/*`, monorepo, одно приложение в корне с `src/`, каталог с другим именем) меняется только этот файл; примеры в нём.
- `.ai/pilot-log.md` — метрики и retro.

## 0. Установка (один раз, ~5 минут)

Нужны `git`, `uv`, Node.js 24+ и Claude Code. Версия Node закреплена в `.nvmrc` (`nvm install && nvm use`, fnm читает тот же файл) и в `engines` у `frontend/` и `e2e/`: с `engine-strict` (`.npmrc`) `npm ci` на старой версии сразу падает, а `.ai/bin/task verify` пишет `❌ node`. На Node 22 vitest падает на `CloseEvent is not defined`.

```bash
./bootstrap.sh
```

Скрипт ставит spec-kit `v1.4.7` (команды `/speckit-*` вызываются только вручную) и восемь skills из `mattpocock/skills` `v1.3.2`: `grill-with-docs` (+ `grilling`, `domain-modeling`), `to-tickets`, `code-review`, `retro` (+ `writing-for-agents`), `setup-matt-pocock-skills`. Точные коммиты фиксируются в `skills-lock.json`. Перед первым запуском пролистай `.claude/skills/*/SKILL.md`: skills работают с полными правами агента.

Затем конституция:

```text
claude
/speckit-constitution @.ai/constitution-input.md
```

Проверь `.specify/memory/constitution.md`, закоммить: `docs(constitution): initial`.

## 1. Как идёт задача

Статусы, коммиты этапов, ворота, verify и merge делает скрипт `.ai/bin/task`. Руками ничего править и коммитить не нужно: каждый `/task-*` сначала коммитит результат предыдущего этапа, проверяет ворота и ставит `Status:`. Если ворота не пройдены, skill прерывается с сообщением `⛔ task: …`.

В Claude Code, открытом в основной папке на `main`:

```
/task-start T-001
```

Skill создаёт worktree `.claude/worktrees/<ветка>` и ветку, копирует `node_modules`, переводит эту же сессию в worktree (инструмент `EnterWorktree`) и прогоняет verify. Выходить из Claude Code и делать `cd` не нужно. Из терминала то же одной командой: `claude "/task-start T-001"`. Если main грязный, skill покажет, какие файлы мешают.

Запиши в `.ai/pilot-log.md` время начала и `/usage`.

| # | Что ввести в Claude Code | Модель | Что проверить перед следующим шагом |
|---|---|---|---|
| 1 | `/grill-with-docs .ai/tasks/T-001-challenges-engine.md` | Opus | Попутно появятся `GLOSSARY.md` и, может быть, ADR. В конце попроси записать decisions. Сверь с ключом → Grilling recall |
| 2 | `/task-specify` | Opus | Спека: все решения из grill на месте, нет «как», нет `[NEEDS CLARIFICATION]`. Правки — обычными сообщениями |
| 3 | `/task-approve` | Opus | Это и есть твоё «одобряю»: скрипт заполнит `Spec:`, `Status:` и закоммитит |
| 4 | `/task-plan backend/ на FastAPI + uv, in-memory` | Opus | Швы для тестов, раздел Scaling notes, тесты раньше кода в `tasks.md` (для T3 — тикеты, см. ниже) |
| 5 | `/task-implement` | **Sonnet** (субагент `implementer`, в фоне) | Отчёт субагента: что сделано, verify, отклонения, вопросы. Пока он работает, можно говорить с основной сессией, но не запускать другие этапы. `/task-implement --here` — делать в основной сессии её моделью |
| 6 | `/task-review` | Opus | Скрипт сам прогоняет verify и e2e. При `FAIL` ревью не запускается. Если задача меняет UI (`ui: yes` в `.ai/code-units`), основная сессия сама поднимает приложение и проверяет его в Chrome → `verification.md`. После фиксов — `/task-review --recheck` |
| 7 | `/task-retro` | Opus | Ранжированные предложения по окружению агента. Выбери, какие применить; блок Retro в журнал агент запишет сам |
| 8 | `/task-done` | — | Скрипт проверит retro и verify и смёржит в main |

`/task-done` после merge возвращает сессию в основную папку (`ExitWorktree`) и удаляет worktree и ветку (`.ai/bin/task cleanup`). Следующая задача: `/clear`, затем `/task-start T-002`.

`/clear` после этапов 1, 2 и 4, если `/context` показывает больше половины. Состояние живёт в файлах и коммитах, поэтому после `/clear` ничего не теряется.

Git-хуки репозитория лежат в `.githooks/` (`commit-msg` гоняет lint, tsc и ruff по staged-коду и не пропускает правки в чужих skills вне коммита `chore(workflow): upgrade …`). Это локальная настройка клона: `.ai/bin/task start` включает её сам, в свежем клоне можно сразу `git config core.hooksPath .githooks`.

Чужие skills (spec-kit и mattpocock/skills) обновляются только скриптом. Версии лежат в `.ai/workflow.yaml` (`spec_engine.ref`, `skills.ref`, `skills.cli`, `skills.installed`). Поменяй версию, на `main` запусти `.ai/bin/upgrade`, просмотри diff, прогони конвейер и закоммить `chore(workflow): upgrade …`; в открытых worktree — `git merge main` и новая сессия. `.ai/bin/upgrade --check` ничего не меняет: проверяет, что чужие skills не правили и что обёртки `/task-*` ссылаются только на установленные skills.

Полезное в терминале: `.ai/bin/task status` (статусы всех задач), `.ai/bin/task verify` (все корни из `.ai/code-units` и код вне их), `python3 -m unittest discover -s .ai/tests` (тесты корней кода и хуков), `.ai/bin/task force-status <статус>` (ручной обход ворот, с коммитом; отмечай в журнале).

Посмотреть приложение самому: `.ai/bin/task serve` (backend и frontend по рецепту `.ai/serve.env`, адреса и логи в выводе), `.ai/bin/task serve stop`. E2E вручную: `.ai/bin/task e2e`; в первый раз скрипт поставит Chromium для Playwright.

**Проверка запущенного приложения.** Unit-тесты не ловят то, что видно только на живом процессе. На T-003 так прошли незамеченными библиотека WebSocket, которой не было в зависимостях, и reconnect, застревавший после неудачной попытки. Поэтому для задач, меняющих UI (`ui: yes` в `.ai/code-units`):
- `/task-plan` пишет сценарии в `quickstart.md` с ID `T-xxx-QSn` и добавляет последний тикет (или задачи в `tasks.md`) «E2E по сценариям»;
- `/task-review` прогоняет `.ai/bin/task e2e` и проверяет приложение в Chrome (нужен подключённый Claude in Chrome, см. `/chrome`), результат — `verification.md` с таблицей сценариев и строкой `VERIFICATION: PASS|FAIL`;
- `/task-done` проверяет зелёный e2e, все сценарии с e2e-тестами, `VERIFICATION: PASS` и что код не менялся после проверки.
Ничего запускать руками не нужно: всё это делают `/task-review` и `/task-done`.

После `/task-done` заполни строку сводки: `.ai/bin/pilot-log T-001 --end 23:55 --recall 5/6 --findings "S 7 (1) / Sp 8 (5)"`. Из git скрипт берёт время, force-status и поправки спеки, из транскриптов в `~/.claude/projects` — твои ходы; остальное — флагами (`--help`). Сначала можно `--dry-run`. Коммит за тобой.

## 2. T-002 (T1) и T-003 (T3)

- **T-002 (T1):** `/grill-with-docs` (1–2 раунда) → `/task-implement` → `/task-review` → `/task-retro` → `/task-done`. Спекой служат задача и decisions.
- **T-003 (T3):** `/task-specify` дополнительно пишет `threat-model.md` и, если grill их не создал, ADR. `/task-approve` не пропустит без них и смёржит спеку в main до кода. `/task-plan` вместо `tasks.md` режет работу на вертикальные тикеты через `to-tickets` (бэкенд + WS + фронт в каждом), с опросом по гранулярности. Тикеты лежат в `specs/NNN-*/tickets/`.
  `/task-plan` в конце показывает волны графа (`.ai/bin/task waves`): тикеты одной волны можно строить параллельно. Если два тикета волны трогают один файл, он предложит связь `Blocked by` или зафиксировать имена.
  Каждый тикет получает строку `**Spec refs:**` (`FR-012, D7, contracts/ws.md, T-003-QS2`): implementer видит в `task brief` только эти фрагменты, плюс Edge Cases, Key Entities, Assumptions/Out of Scope и NFR, а `plan.md` читает целиком. Полные спеку и decisions он открывает только при нехватке и пишет об этом в отчёте. `waves` показывает `SPEC_REFS: ok` или пробелы: тикет без ссылок, битая ссылка, FR без тикета. `/task-implement` не стартует, пока пробелы есть.
  `/task-implement` проводит весь граф за один запуск. Он спрашивает, сколько implementer пускать одновременно (по умолчанию 2; `-j N` — не спрашивать). Каждый тикет идёт в свежем субагенте в фоне, в своём worktree `.ai/worktrees/T-003-tNN` на ветке `…--tNN`. Перед отчётом implementer вливает к себе ветку задачи (`task sync`), поэтому скрипт принимает тикет fast-forward'ом (`task land`) после зелёного verify. Освободившийся слот основная сессия сразу отдаёт следующему разблокированному тикету. Если ветка задачи ушла вперёд, скрипт скажет `RESYNC`, и тот же implementer вольёт изменения ещё раз. `/task-review` не пустит, пока хоть один тикет не на ветке задачи.
  `/task-implement --here` строит один тикет в основной сессии, затем повторяй. Если сессию закрыли посреди работы — `/task-implement --resume`: готовые тикеты будут приняты, недоделанные продолжатся в их worktree. Ручные рычаги: `.ai/bin/task waves`, `.ai/bin/task drop NN [--force]`, `.ai/bin/task reopen NN`.
  Разбиение задаётся строкой `Breakdown:` в шапке задачи (`none` / `tasks` / `tickets`). Можно поменять до `/task-plan`, например попробовать тикеты на T2.

Задачи идут по очереди: spec-kit нумерует `specs/NNN-*` по содержимому своего worktree, и параллельные ветки получат одинаковые номера.

## 3. После трёх задач

По журналу решаем, что ещё автоматизировать (`/sdlc init`, хуки обрезки вывода), что поправить в CLAUDE.md и skills, и только потом подключаем Jira, GitHub и Slack.
