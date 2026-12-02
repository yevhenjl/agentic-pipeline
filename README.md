# trading-lab: пилот AI SDLC v2

Песочница, на которой обкатываем конвейер v2 (профиль `local`: только Claude Code + git) на трёх задачах:

| Порядок | Задача | Тир | Что проверяем |
|---|---|---|---|
| 1 | T-001 Движок челленджей (backend) | T2 | основной путь: grill → spec-kit → code-review |
| 2 | T-002 Order book (frontend) | T1 | лёгкий путь без spec-kit |
| 3 | T-003 Лидерборд турнира (fullstack) | T3 | тяжёлый путь: модель угроз, ADR, spec-коммит до кода |

Что внутри:

- `CLAUDE.md` — правила конвейера и тиров для агента.
- `CODING_STANDARDS.md` — ось Standards для `/code-review`.
- `docs/agents/` — настройки skills Мэтта: трекер = `.ai/tasks/`, спеки = `specs/` spec-kit.
- `.ai/tasks/` — задачи без референсных решений.
- `.ai/pilot/answer-key.md` — исходный файл с решениями и ожидаемыми ответами; агенту читать запрещено в `.claude/settings.json`.
- `.ai/workflow.yaml` — будущий конфиг `/sdlc`; пока справочный.
- `.ai/pilot-log.md` — метрики и retro.

## 0. Установка (один раз, ~5 минут)

Нужны `git`, `uv`, Node.js (для `npx`) и Claude Code.

```bash
./bootstrap.sh
```

Скрипт ставит spec-kit `v1.4.7` (команды `/speckit-*` вызываются только вручную) и четыре skills из `mattpocock/skills` `v1.3.2`: `grilling`, `grill-me`, `code-review`, `setup-matt-pocock-skills`. Точные коммиты фиксируются в `skills-lock.json`. Перед первым запуском пролистай `.claude/skills/*/SKILL.md`: skills работают с полными правами агента.

Затем конституция:

```text
claude
/speckit-constitution @.ai/constitution-input.md
```

Проверь `.specify/memory/constitution.md`, закоммить: `docs(constitution): initial`.

## 1. Первая задача: T-001 (T2)

```bash
git worktree add ../trading-lab-T-001 -b T-001-challenges-engine
cd ../trading-lab-T-001 && claude
```

Запиши в `.ai/pilot-log.md` время начала и `/usage`.

| # | Что ввести | Что проверить перед «ок» |
|---|---|---|
| 1 | `/grill-me .ai/tasks/T-001-challenges-engine.md` | Отвечай на раунды; в конце агент пишет `.ai/tasks/T-001.decisions.md`. Сверь с ключом → Grilling recall |
| 2 | `/speckit-specify @.ai/tasks/T-001-challenges-engine.md @.ai/tasks/T-001.decisions.md` | Спека без решений «как», все решения из grill перенесены. В задаче: `Spec: specs/001-.../spec.md`, `Spec: approved` |
| 3 | `/speckit-plan backend/ на FastAPI + uv, in-memory, с разделом Scaling notes` | Где швы для тестов, нет ли Redis/Kafka в коде |
| 4 | `/speckit-tasks` | Тесты идут раньше реализации |
| 5 | `/speckit-implement`, затем `/speckit-converge` до `Converged` | Сколько раз пришлось вмешаться |
| 6 | «Прогони verify по CLAUDE.md» | В чате реальный вывод pytest и ruff |
| 7 | `/code-review main specs/001-.../spec.md` | Какие находки верные, какие ложные |
| 8 | Merge в main вручную, retro в `.ai/pilot-log.md` | — |

`/clear` после этапов 1, 2 и 5, если `/context` показывает больше половины.

## 2. T-002 (T1) и T-003 (T3)

- **T-002:** grill в 1–2 раунда → plan mode Claude Code → реализация → verify → `/code-review main .ai/tasks/T-002-order-book.md .ai/tasks/T-002.decisions.md`.
- **T-003:** после specify ещё `/speckit-checklist security`, `threat-model.md` в папке спеки, ADR в `docs/adr/`, отдельный коммит `spec(T-003)` в main, `/speckit-analyze` перед implement.

Задачи идут по очереди: spec-kit нумерует `specs/NNN-*` по содержимому своего worktree, и параллельные ветки получат одинаковые номера.

## 3. После трёх задач

По журналу решаем, что автоматизировать первым (`/sdlc init`, хуки verify и обрезки вывода, `/task start`), что поправить в CLAUDE.md и skills, и только потом подключаем Jira, GitHub и Slack.
