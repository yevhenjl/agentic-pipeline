# T-001: Движок челленджей и ачивок (backend)

Tier: T2
Status: spec-approved
Spec: specs/001-challenges-engine/spec.md
Branch: T-001-challenges-engine
Pilot order: 1 (основной путь T2)

## Контекст

Mini apps «Challenges» и «Achievements» торговой платформы получают поток событий из торговой системы. Нужно начислять награды по правилам из конфига.

Событие:

```json
{ "event_id": "e-123", "user_id": "u1", "type": "trade_closed",
  "pnl": "15.20", "volume": "1200", "ts": "2026-12-02T10:00:00Z" }
```

Правила задаются конфигом, не хардкодом:

```python
RULES = [
    {"id": "daily_10_trades",   "kind": "count",         "window": "day",  "target": 10},
    {"id": "weekly_volume_50k", "kind": "sum_volume",    "window": "week", "target": 50_000},
    {"id": "streak_3_profit",   "kind": "profit_streak",                   "target": 3},
]
```

## Требования (выдаются по шагам, как на интервью)

1. **Ядро (~20 мин).** `process(event)` обновляет прогресс пользователя по каждому правилу и возвращает список выданных наград. Награда выдаётся ровно один раз за окно (день / неделя) или навсегда (для streak).
2. **Идемпотентность (~10 мин).** Повторная доставка того же `event_id` не меняет состояние.
3. **API (~10 мин, FastAPI).** `GET /users/{id}/challenges` → `[{rule_id, progress, target, completed}]`.
4. **Тесты (~10 мин).** 10 сделок → награда; 11-я не дублирует; повтор события без эффекта; убыточная сделка сбрасывает streak.
5. **Бонус.** Rate limiter (token bucket) на начисления или эндпоинт.

## Вне рамок

PostgreSQL, Redis, Kafka в коде. Их обсуждение — в `plan.md`, раздел «Scaling notes».
