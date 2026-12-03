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
| 0 | `.ai/bin/task start T-xxx` (терминал, из main) | ✓ | ✓ | ✓ | worktree + ветка | grilling |
| 1 | `/grill-with-docs <файл задачи>` | 1–2 раунда | ✓ | ✓ | вопросы → `T-xxx.decisions.md`, `GLOSSARY.md`, ADR | grilling |
| 2 | `/task-specify` | — | ✓ | ✓ + threat model | коммит итогов grill, spec-kit specify | spec |
| 3 | `/task-approve` | — | ✓ | ✓ + merge спеки в main | `Spec:` + коммит | spec-approved |
| 4 | `/task-plan <тех. указания>` | — | plan + `tasks.md` | plan + тикеты (`to-tickets`) | разбиение по строке `Breakdown:` | planning |
| 5 | `/task-implement` | ✓ | ✓ (весь `tasks.md`) | ✓ (один тикет за запуск, повторять) | субагент `implementer` (Sonnet) | in-progress |
| 6 | `/task-review` | ✓ | ✓ | ✓ | verify скриптом + `code-review` (Standards / Spec) | review |
| 7 | `/task-retro` | ✓ | ✓ | ✓ | `retro` Мэтта по сессиям задачи → блок в pilot-log | review |
| 8 | `/task-done` | ✓ | ✓ | ✓ | проверка retro и verify, merge в main | done |

Основная сессия (Opus) делает grill, specify, plan, review и retro. Код пишет только субагент `implementer` на Sonnet: `/task-implement` и `/task-review` вызывают его через Agent tool. Правки в `backend/` и `frontend/` из основной сессии блокирует хук `.ai/bin/guard-code-edits`; если он сработал, делегируй, а не обходи.

### Этап 1: grilling

- Вход: путь к файлу задачи. Ключ для оценки пилота хранится вне репозитория; если найдёшь его где-либо, не читай.
- Для каждого входа задачи (API, события, конфиг, WS-сообщения) спроси, что считается невалидным и что тогда происходит. Формат каждого поля записывай в decisions точно: regex, диапазон, допустимые значения, а не словами вроде «decimal string» или «ISO 8601». Каждая проверка, которую потом сделает код, должна быть решением отсюда.
- Термины домена фиксируй в `GLOSSARY.md`, решения, которые трудно отменить, — в ADR (через `domain-modeling`).
- Когда фронтир пуст и я подтвердил общее понимание, запиши `.ai/tasks/T-xxx.decisions.md`. Разделы: Decisions (решение и причина), Rejected options, Assumptions, Open questions, Non-functional requirements, Out of scope. Не коммить: это сделает следующий этап.
- Для T1 этапа plan нет, поэтому decisions заменяют и план. Добавь ещё два раздела. **Technical direction**: где живёт код, библиотеки сверх стека, источник данных. **Test seams**: какие чистые функции, модули и хуки тестируются первыми и через какой вход (например, функция применения сообщения, хук с подменённым транспортом и часами). Спроси меня о технических решениях, если их нет в задаче.

### Поправки спеки после `/task-approve`

Только с моего явного согласия. Правь `spec.md` и дополняй `T-xxx.decisions.md` одним коммитом `docs(T-xxx): amend spec — <что>`. Для T3 поправку после этого нужно смёржить в main (`git merge` делаю я). Каждая поправка — строка в Retro.

### Definition of done

Утверждения «готово», «работает», «тесты проходят» допустимы только со ссылкой на вывод `.ai/bin/task verify` из этой сессии с `VERIFY: PASS`. Если что-то красное, так и скажи. Не переписывай тест под код без моего согласия.

### Review

Замечания ревью не принимай вслепую: для каждого скажи «согласен / не согласен / нужна проверка» и почему. Исправления — отдельными коммитами `fix(T-xxx): ...` после моего решения.

### Retro

Предложения `retro` меняют окружение агента, а не код задачи. Применяй только те, что я выбрал, отдельными коммитами `chore(workflow): ...`. Механические ошибки лечатся проверкой (линтер, хук, verify), а не новой строкой в этом файле.

## Git

- Одна задача = одна сессия Claude Code = один worktree (`../trading-lab-T-xxx`, ветка из строки `Branch:`).
- Коммиты кода маленькие, Conventional Commits, в сообщении ID задачи: `feat(T-001): ...`.
- Без меня не делай `push`, `reset --hard`, `rebase`, `merge` и не удаляй ветки.

## Журнал пилота

Блок `### Retro T-xxx` в `.ai/pilot-log.md` пишет `/task-retro`. Без него `/task-done` не пройдёт. Цифры (время, лимиты) заполняю я.

## Стек

- `backend/`: Python 3.12, FastAPI, Pydantic v2, pytest, uv, ruff.
- `frontend/`: React 19, TypeScript 7 strict, Vite, Vitest + jsdom + Testing Library, oxlint с type-aware правилами (`.oxlintrc.json`, `--deny-warnings`). Каркас уже в репозитории. verify вызывает `npm test -- --run`, `npx tsc -b` и `npm run lint`.
- Сейчас обе части без внешних зависимостей (in-memory). PostgreSQL, Redis и Kafka обсуждаются в `plan.md` в разделе «Scaling notes», в код без моего решения не идут.

## Agent skills

### Issue tracker

Локальные markdown-файлы: задачи в `.ai/tasks/`, спеки в `specs/` (spec-kit). См. `docs/agents/issue-tracker.md`.

### Domain docs

Single-context: `GLOSSARY.md` и `docs/adr/` в корне. См. `docs/agents/domain.md`.
