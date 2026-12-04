# T-005: Гигиена кода после T-004 (время, линтер, prettier, нестабильный тест)

Tier: T1
Status: todo
Spec:
Branch: T-005-hygiene
Pilot order: 5 (T1 без фичи: долги ревью и retro T-003/T-004; первая задача на правку существующего кода)

## Контекст

После T-004 в main остались долги, которые verify и ревью уже видят, но не закрывают:

- **[hard]-нарушение «время инжектируется»** (`CODING_STANDARDS.md`). `src/apps/web/src/server/relay.ts` (таймаут заголовков, FR-035) и `src/apps/web/src/server/snapshot.ts` (таймаут ответа, FR-037) вызывают глобальные `setTimeout` / `clearTimeout`. Остальной код берёт время снаружи: `Timers` в `src/apps/web/src/alerts/timers.ts`, `Clock` / `Scheduler` в `src/apps/api/src/common/clock.ts`. Находка code-review T-004, не исправлена.
- **Нет линтера на это правило.** В retro T-004 отложено вместе с prettier: «lint-правило `no-restricted-globals` в `src/`».
- **Нет prettier.** verify на каждом прогоне печатает `⚠️ format:check: … нет скрипта` для `frontend/` и трёх корней `src/`.
- **Нестабильный тест** `frontend/src/orderbook/useOrderBook.test.tsx`, describe «pause stalls snapshots (D18)» (строка ~388). Один ложный `VERIFY: FAIL` в T-003; на retro T-003 отложен как «отдельная задача».

Поведение приложений не меняется. Новых FR нет.

## Что сделать

1. **Время в relay и snapshot.** `RelayOptions` и `SnapshotOptions` получают таймеры снаружи, как остальной код. Настоящие таймеры подставляет только точка сборки (`src/apps/web/src/server/upstream.ts`). Тесты таймаутов идут через подменённые таймеры, без реального ожидания. Коды и тексты ответов (502/504, `null` у snapshot) не меняются.
2. **Линтер на время и случайность.** Во всех четырёх `node`-корнях (`frontend`, `src/apps/api`, `src/apps/web`, `src/packages/contracts`) правила уровня `error`: глобальные `setTimeout`, `setInterval`, `clearTimeout`, `clearInterval` и свойства `Date.now`, `Math.random`, `performance.now` запрещены. Исключены точки сборки и тесты.
   Проверено `oxlint 1.96` (оба правила есть: `no-restricted-globals`, `no-restricted-properties`). Сейчас они срабатывают в продуктовом коде здесь:
   - нарушения: `src/apps/web/src/server/relay.ts`, `src/apps/web/src/server/snapshot.ts` (п. 1);
   - точки сборки: `src/apps/api/src/common/clock.ts`, `src/apps/api/src/common/deps.ts`, `src/apps/web/src/alerts/AlertsPage.tsx` (строки 45–57), `frontend/src/orderbook/transport.ts` (`realScheduler`);
   - дефолты `Math.random` внутри хуков: `frontend/src/leaderboard/useLeaderboard.ts:167`, `frontend/src/orderbook/useOrderBook.ts:177`.
   `new Date(x)` для форматирования (`src/apps/web/src/alerts/format.ts`) не запрещается.
3. **Prettier.** Один конфиг на репозиторий в стиле текущего кода: без точек с запятой, одинарные кавычки, висячие запятые. В `package.json` каждого `node`-корня — скрипты `format` (`prettier --write .`) и `format:check` (`prettier --check .`), prettier 3 в devDependencies. Переформатирование — отдельным коммитом `style(T-005): prettier --write`, без других изменений.
   Замер на текущем коде (prettier 3.10, `--no-semi --single-quote --trailing-comma all`): `printWidth 120` меняет 39 из 130 файлов `src/` и 15 из 37 `frontend/`; `printWidth 100` — 71 и 27.
4. **Нестабильный тест.** Сначала воспроизвести, потом чинить причину. Не помогает: повтор, увеличенный таймаут, `retry`, ослабленная проверка.
   Факты: тест на фейковых таймерах (`vi.useFakeTimers()`, строка 101), падал один раз в полном verify на macOS. На Linux (Node 22) 15 изолированных прогонов и 6 полных прогонов `vitest run` под нагрузкой CPU — 0 падений. Если воспроизвести не удалось, решение и число прогонов записать в decisions, тест не менять.

## Ограничения

- Новые зависимости: только `prettier` (devDependency). Других не добавлять.
- Порядок коммитов такой, чтобы хук `commit-msg` (lint + typecheck) проходил на каждом: сначала таймеры (п. 1), потом правило линтера (п. 2).
- `frontend/` и `src/apps/web` — корни с `ui: yes`, поэтому `/task-review` делает браузерную проверку. Хватит smoke: `/alerts` (создать алерт, тост срабатывания) и стакан. e2e для T1 не обязателен, но `.ai/bin/task e2e` должен остаться зелёным.
- `backend/` (Python) не трогать.

## Готово, когда

- `.ai/bin/task verify` — `VERIFY: PASS` без строк `⚠️ format:check`.
- В продуктовом коде нет глобальных таймеров, `Date.now`, `Math.random` и `performance.now` вне перечисленных в decisions точек сборки. Это проверяет lint, а не ревью.
- Тесты таймаутов relay и snapshot проходят без реального ожидания.
- По нестабильному тесту в decisions записаны причина и исправление или число прогонов без падения.

## Вопросы для grill

- Где лежит тип таймеров для `src/server/*`: переиспользовать `Timers` из `src/alerts/timers.ts`, вынести в общий модуль web или в `@alerts/contracts`?
- Механизм исключений линтера: `overrides` по путям в `.oxlintrc.json` или `oxlint-disable-next-line` с причиной в точке сборки? Дефолты `Math.random` в хуках `frontend/` — перенести в точку сборки или исключить?
- `printWidth` (100 или 120) и где лежит конфиг: корень репозитория или каждый корень? Нужен ли `.prettierignore` (`.next`, `coverage`, lockfile-ы, `*.md`)? Форматировать ли `e2e/`?
- Куда ставить prettier в bun-монорепо: `src/package.json` или каждый пакет?
- Сколько прогонов и в каких условиях считаем «не воспроизводится» для нестабильного теста?
