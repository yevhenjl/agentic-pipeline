# trading-lab: пилот AI SDLC v2 (профиль `local`)

Песочница для обкатки конвейера на трёх задачах из `.ai/tasks/`.
Со мной общайся по-русски. Код, спеки, коммиты и комментарии в коде пиши по-английски.

## Главное правило

Процессом фичи владеет конвейер `/task-*`, внутри него — spec-kit. Skills Мэтта Покока — дисциплины внутри этапов, а не второй конвейер.
Ворота, статусы в шапке задачи, коммиты этапов, verify и merge делает скрипт `.ai/bin/task`. Его вызывают сами skills `/task-*`. Не меняй строки `Status:` и `Spec:` руками и не коммить артефакты этапов (decisions, spec, plan, tasks) сам: это делает следующий этап.
Ты работаешь только внутри текущего этапа. Команды `/grill-with-docs` и `/task-*` запускаю я. Сам их не вызывай и не предлагай пропустить этап.
Если skill `/task-*` прервался с ошибкой `⛔ task:`, объясни мне, что не так, и предложи, как это исправить. В обход ворот не иди.

## Конвейер

Тир указан в шапке задачи (`Tier:`). Тир может только расти: если видишь, что задача тяжелее, скажи об этом и остановись.

| # | Команда | T1 | T2 | T3 | Что делает | Status после |
|---|---|---|---|---|---|---|
| 0 | `/task-start T-xxx` (из основной папки на main) | ✓ | ✓ | ✓ | worktree `.claude/worktrees/<ветка>` + ветка, сессия переходит в него (EnterWorktree), verify | grilling |
| 1 | `/grill-with-docs <файл задачи>` | 1–2 раунда | ✓ | ✓ | вопросы → `T-xxx.decisions.md`, `GLOSSARY.md`, ADR | grilling |
| 2 | `/task-specify` | — | ✓ | ✓ + threat model | коммит итогов grill, spec-kit specify | spec |
| 3 | `/task-approve` | — | ✓ | ✓ + merge спеки в main | `Spec:` + коммит | spec-approved |
| 4 | `/task-plan <тех. указания>` | — | plan + `tasks.md` | plan + тикеты (`to-tickets`) | разбиение по строке `Breakdown:` | planning |
| 5 | `/task-implement [--here] [-j N] [--resume]` | ✓ | ✓ (весь `tasks.md`) | ✓ (граф тикетов: до N implementer параллельно, каждый в своём worktree) | субагенты `implementer` (Sonnet) в фоне; `--here` — в этой сессии текущей моделью | in-progress |
| 6 | `/task-review` | ✓ | ✓ | ✓ | verify скриптом + `code-review` (Standards / Spec) | review |
| 7 | `/task-retro` | ✓ | ✓ | ✓ | `retro` Мэтта по сессиям задачи → блок в pilot-log | review |
| 8 | `/task-done` | ✓ | ✓ | ✓ | проверка retro и verify, merge в main, возврат в основную папку (ExitWorktree), cleanup | done |

Основная сессия (Opus) делает grill, specify, plan, review и retro. Код пишет субагент `implementer` на Sonnet: `/task-implement` и `/task-review` запускают его через Agent tool, он работает в фоне. Пока implementer работает, другие этапы `/task-*` не запускаются: скрипт не пустит, пока есть worktree тикетов или lease. Исключение — `/task-implement --here`: тогда код пишешь ты сам по правилам implementer, которые выведет скрипт. Правки кода (корни из `.ai/code-units`, в том числе внутри `.ai/worktrees/`) из основной сессии вне `--here` блокирует хук `.ai/bin/guard-code-edits`; если он сработал, делегируй, а не обходи.

### Этап 5: параллельные тикеты

В режиме тикетов ты оркестратор, а не исполнитель. Тикет берёт `.ai/bin/task claim NN` (ветка `<ветка задачи>--tNN` и worktree `.ai/worktrees/T-xxx-tNN`), принимает `.ai/bin/task land NN` (verify в worktree тикета и fast-forward в ветку задачи). Сам не мёржишь, не разрешаешь конфликты и не правишь статусы тикетов: конфликт разрешает implementer этого тикета (`.ai/bin/task sync`), потому что он знает своё намерение. `/task-review` — один раз, когда все тикеты на ветке задачи.

### Этап 1: grilling

- Вход: путь к файлу задачи. Ключ для оценки пилота хранится вне репозитория; если найдёшь его где-либо, не читай.
- Для каждого входа задачи (API, события, конфиг, WS-сообщения) спроси, что считается невалидным и что тогда происходит. Формат каждого поля записывай в decisions точно: regex, диапазон, допустимые значения, а не словами вроде «decimal string» или «ISO 8601». Каждая проверка, которую потом сделает код, должна быть решением отсюда.
- Для каждого механизма восстановления (reconnect, retry, backoff, повтор запроса) спроси, что происходит, если и первая попытка восстановления не удалась (зависимость лежит дольше первой задержки), и как растёт задержка. Для каждого запроса к зависимости спроси, сколько ждать ответа и что происходит, если он не приходит вовсе (таймаут).
- Перед записью decisions сверь решения между собой. Каждое правило сброса состояния (счётчик, backoff, буфер) сопоставь с каждым «растёт / накапливается» на одном конкретном сценарии. Из каждого числа мока или дефолта посчитай видимый результат (строки, диапазоны, тайминги) и проверь, что каждое требование к UI и тестам наблюдаемо. Конфликты — вопросами ко мне.
- Термины домена фиксируй в `GLOSSARY.md`, решения, которые трудно отменить, — в ADR (через `domain-modeling`).
- Когда фронтир пуст и я подтвердил общее понимание, запиши `.ai/tasks/T-xxx.decisions.md`. Разделы: Decisions (решение и причина), Rejected options, Assumptions, Open questions, Non-functional requirements, Out of scope. Не коммить: это сделает следующий этап.
- Для T1 этапа plan нет, поэтому decisions заменяют и план. Добавь ещё два раздела. **Technical direction**: где живёт код (если это новый корень — допиши его строкой в `.ai/code-units`), библиотеки сверх стека, источник данных. **Test seams**: какие чистые функции, модули и хуки тестируются первыми и через какой вход (например, функция применения сообщения, хук с подменённым транспортом и часами). Спроси меня о технических решениях, если их нет в задаче.

### Поправки спеки после `/task-approve`

Только с моего явного согласия. Правь `spec.md` и дополняй `T-xxx.decisions.md` одним коммитом `docs(T-xxx): amend spec — <что>`. Для T3 поправку после этого переносит в main `.ai/bin/task amend-main` (с моего согласия; `/task-done` без этого не пройдёт). Каждая поправка — строка в Retro.

### Definition of done

Утверждения «готово», «работает», «тесты проходят» допустимы только со ссылкой на вывод `.ai/bin/task verify` из этой сессии с `VERIFY: PASS`. Если что-то красное, так и скажи. Не переписывай тест под код без моего согласия.

Если задача меняет UI (корень с `ui: yes` в `.ai/code-units`), unit-тестов мало: `/task-review` прогоняет `.ai/bin/task e2e` (Playwright по сценариям `T-xxx-QSn` из `quickstart.md`) и проверяет запущенное приложение в браузере, результат — `verification.md`. Для T2/T3 сценарии и e2e обязательны, для T1 — только браузерная проверка. `/task-done` не пройдёт без зелёного e2e и без `VERIFICATION: PASS` на текущем коде. Приложение запускай только через `.ai/bin/task serve` (рецепт в `.ai/serve.env`), не подбирай команды заново.

### Review

Замечания ревью не принимай вслепую: для каждого скажи «согласен / не согласен / нужна проверка» и почему. Исправления — отдельными коммитами `fix(T-xxx): ...` после моего решения.

### Retro

Предложения `retro` меняют окружение агента, а не код задачи. Применяй только те, что я выбрал, отдельными коммитами `chore(workflow): ...`. Механические ошибки лечатся проверкой (линтер, хук, verify), а не новой строкой в этом файле.

## Git

- Одна задача = одна сессия Claude Code = один worktree (`.claude/worktrees/<ветка>`, ветка из строки `Branch:`). В worktree задачи сессию переводит только `/task-start` (EnterWorktree), выводит — `/task-done` (ExitWorktree); не делай для этого `cd`. Параллельные implementer работают во вложенных worktree тикетов `.ai/worktrees/` (в `.gitignore`); их создаёт и убирает только скрипт.
- Коммиты кода маленькие, Conventional Commits, в сообщении ID задачи: `feat(T-001): ...`.
- Без меня не делай `push`, `reset --hard`, `rebase`, `merge` и не удаляй ветки.

## Журнал пилота

Блок `### Retro T-xxx` в `.ai/pilot-log.md` пишет `/task-retro`. Без него `/task-done` не пройдёт. Цифры (время, лимиты) заполняю я.

## Стек

Где живёт код и как его проверять, задаёт `.ai/code-units`: его читают verify, ворота UI, commit-msg и хуки. Код вне перечисленных корней verify считает ошибкой. Новый корень (другой каталог, monorepo, приложение в корне с `src/`) добавляет `/task-plan` (для T1 — grill) строкой в `.ai/code-units` и строкой о стеке здесь. Для `node` verify запускает скрипты `test`, `typecheck`, `lint` и, если есть, `format:check` (prettier) из `package.json` с `CI=1`, для `python` — pytest `-W error`, `ruff check`, `ruff format --check`.

- `backend/`: Python 3.12, FastAPI, Pydantic v2, pytest, uv, ruff.
- `frontend/`: React 19, TypeScript 7 strict, Vite, Vitest + jsdom + Testing Library, oxlint с type-aware правилами (`.oxlintrc.json`, `--deny-warnings`). Каркас уже в репозитории. `typecheck` — `tsc -b`: `--noEmit` по solution-style tsconfig Vite ничего не проверяет.
- `src/` (T-004, ценовые алерты): монорепозиторий на bun workspaces (`src/package.json`, `src/bun.lock`; npm не используется). `src/apps/api`: NestJS 12 на рантайме Bun, тесты `bun test`. `src/apps/web`: Next.js 16 (App Router) на Node 24, Vitest + jsdom + Testing Library. `src/packages/contracts`: Zod-схемы и чистые функции, общие для api и web, отдаются исходниками TS без сборки, тесты `bun test`. Везде TypeScript 7 strict, `typecheck` — `tsc -b`, oxlint type-aware с `--deny-warnings`.
- Сейчас все части без внешних зависимостей (in-memory). PostgreSQL, Redis и Kafka обсуждаются в `plan.md` в разделе «Scaling notes», в код без моего решения не идут.

## Agent skills

Skills `speckit-*` и skills из `skills-lock.json` (mattpocock/skills) — чужие: не редактируй их, даже по итогам ретро. Нужное поведение клади в этот файл, в обёртки `/task-*`, в `.claude/agents/implementer.md` или в `docs/agents/`. Обновляет их только человек через `.ai/bin/upgrade`; `commit-msg` не пропустит правки в них в другом коммите.

### Issue tracker

Локальные markdown-файлы: задачи в `.ai/tasks/`, спеки в `specs/` (spec-kit). См. `docs/agents/issue-tracker.md`.

### Domain docs

Single-context: `GLOSSARY.md` и `docs/adr/` в корне. См. `docs/agents/domain.md`.
