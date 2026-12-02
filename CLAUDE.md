# trading-lab: пилот AI SDLC v2 (профиль `local`)

Песочница для обкатки конвейера на трёх задачах из `.ai/tasks/`.
Со мной общайся по-русски. Код, спеки, коммиты и комментарии в коде пиши по-английски.

## Главное правило

Процессом фичи владеет только spec-kit (`/speckit-*`). Skills Мэтта Покока — дисциплины внутри этапов, а не второй конвейер.
Ты работаешь только внутри текущего этапа. К следующему этапу переходишь после моего явного «ок».
Команды `/grill-me`, `/speckit-*` и `/code-review` запускаю я. Сам их не вызывай и не предлагай пропустить этап.

## Конвейер по тирам

Тир указан в шапке задачи (`Tier:`). Тир может только расти: если по ходу работы видишь, что задача тяжелее, скажи об этом и остановись.

| Этап | T1 Lite | T2 Standard | T3 Critical | Выход этапа |
|---|---|---|---|---|
| 1. Grill (`/grill-me`) | 1–2 раунда | полностью | полностью | `.ai/tasks/T-xxx.decisions.md` |
| 2. Specify (`/speckit-specify`) | — | да | да | `specs/NNN-*/spec.md` |
| 3. Security checklist (`/speckit-checklist security`) + `threat-model.md` + ADR | — | — | да | в папке спеки, `docs/adr/` |
| 4. Spec gate | — | я ставлю `Spec: approved` в задаче | отдельный коммит `spec:` в main до кода | — |
| 5. Plan + Tasks (`/speckit-plan`, `/speckit-tasks`) | plan mode Claude Code | да | да + `/speckit-analyze` | `plan.md`, `tasks.md` |
| 6. Implement (`/speckit-implement`, затем `/speckit-converge`) | напрямую | да | да | код + тесты |
| 7. Verify | да | да | да | вывод тестов и линтеров в чате |
| 8. Review (`/code-review main`) | spec = задача + decisions | spec = `spec.md` | spec = `spec.md` | отчёт Standards / Spec |
| 9. Merge | я | я | я | `git merge --no-ff` в main |

### Этап 1: grilling

- Вход: путь к файлу задачи. Файлы в `.ai/pilot/` не читай: это ключ для оценки пилота.
- Когда фронтир пуст и я подтвердил общее понимание, запиши `.ai/tasks/T-xxx.decisions.md`. Разделы: Decisions (решение и причина), Rejected options, Assumptions, Open questions, Non-functional requirements, Out of scope.
- Этот файл — вход для `/speckit-specify`. Для T1 он вместе с задачей служит спекой.

### Этап 7: definition of done

Не говори «готово», «работает» или «тесты проходят», пока не запустил команды в этой сессии и не показал их вывод (хвост и итоговую строку):

- backend: `uv run pytest -q` и `uv run ruff check .`
- frontend: `npm test -- --run`, `npx tsc --noEmit` и `npm run lint`

Если что-то красное, так и скажи. Не переписывай тест под код без моего согласия.

### Этап 8: code review

- Fixed point — `main`. Спеку передаю явно: `specs/NNN-*/spec.md` для T2/T3, `.ai/tasks/T-xxx.md` + `.ai/tasks/T-xxx.decisions.md` для T1.
- Источники стандартов: `CODING_STANDARDS.md` и `.specify/memory/constitution.md`.
- Замечания ревью не принимай вслепую: для каждого скажи «согласен / не согласен / нужна проверка» и почему. Исправления — отдельным коммитом.

## Git

- Одна задача = одна сессия Claude Code = один worktree (`../trading-lab-T-xxx`, ветка `T-xxx-<slug>`).
- Коммиты маленькие, Conventional Commits, в сообщении ID задачи: `feat(T-001): ...`.
- Без меня не делай `push`, `reset --hard`, `rebase`, `merge` в main и не удаляй ветки.

## Журнал пилота

В конце задачи допиши в `.ai/pilot-log.md` блок «Retro» по шаблону оттуда: что на каком этапе пошло не так и что поменять в CLAUDE.md, skills или конвейере. Цифры (время, лимиты) заполняю я.

## Стек

- `backend/`: Python 3.12, FastAPI, Pydantic v2, pytest, uv, ruff.
- `frontend/`: React 18+, TypeScript strict, Vite, Vitest + Testing Library, ESLint.
- Сейчас обе части без внешних зависимостей (in-memory). PostgreSQL, Redis и Kafka обсуждаются в `plan.md` в разделе «Scaling notes», в код без моего решения не идут.

## Agent skills

### Issue tracker

Локальные markdown-файлы: задачи в `.ai/tasks/`, спеки в `specs/` (spec-kit). См. `docs/agents/issue-tracker.md`.

### Domain docs

Single-context: `GLOSSARY.md` и `docs/adr/` в корне. См. `docs/agents/domain.md`.
