# Live coding: 3 тренировочных задачи для Fullstack (trading-платформа, mini apps)

Стек вакансии: React + TypeScript, Python (FastAPI / Django), Node.js, PostgreSQL, Redis, WebSocket, Kafka.
Формат интервью: 60–90 минут, требования выдают по шагам, смотрят, до какого шага дойдёшь и как рассуждаешь.

**Общие правила тренировки**

- Решай с таймером, без подсказок: ~40–50 минут на основную часть задачи.
- Перед кодом задай 2–3 уточняющих вопроса (масштаб, частота обновлений, нужна ли персистентность).
- Проговаривай решения вслух: почему `Decimal`, почему `key={id}`, где возможна гонка.
- Если разрешат AI (Cursor / Claude Code) — показывай, что ревьюишь сгенерированный код, а не принимаешь как есть.

---

## Задача 1 (основная). Лидерборд торгового турнира — fullstack

### Контекст

В платформе есть mini app «Турнир». Участники совершают сделки, рейтинг строится по доходности (PnL %). Нужно сделать бэкенд и фронт лидерборда с real-time обновлениями.

### Шаг 1. Бэкенд на FastAPI (15–20 мин)

- `POST /tournaments/{id}/trades` принимает `{user_id, symbol, side, qty}`; цена берётся из сервиса цен (мок: `{"BTCUSDT": 97000, "ETHUSDT": 3500}`).
- У каждого участника стартовый депозит 10 000 USDT.
- `GET /tournaments/{id}/leaderboard?limit=20` возвращает `[{rank, user_id, pnl_pct}]` по убыванию.
- Валидация (Pydantic): `qty > 0`, `side ∈ {buy, sell}`, нельзя купить больше, чем позволяет кэш, нельзя продать больше позиции.

### Шаг 2. Real-time (10–15 мин)

- `WS /tournaments/{id}/ws` — при подключении шлёт снапшот, далее обновления топа.
- Цены меняются ~10 раз/сек → **throttling**: рассылать не чаще одного раза в 500 мс.

### Шаг 3. Фронт на React + TS (15–20 мин)

- Компонент `<Leaderboard tournamentId currentUserId />`: снапшот через REST, обновления через WS.
- Строка текущего пользователя подсвечена; если он не в топ-20 — закреплена внизу.
- Индикатор ▲/▼ при изменении позиции относительно предыдущего обновления.
- Reconnect с exponential backoff + повторный запрос снапшота после переподключения.

### Шаг 4. Вопросы на обсуждение

| Вопрос | Что хотят услышать |
|---|---|
| 100 000 участников? | Redis Sorted Set: `ZADD`, `ZREVRANGE 0 19`, `ZREVRANK` для «моего места» |
| Тысячи символов, частые тики? | Пересчитывать PnL только у держателей изменившегося символа (индекс `symbol → users`) |
| Несколько инстансов бэкенда? | Redis Pub/Sub или Kafka для фан-аута WS-обновлений |
| Деньги во `float`? | Нет — `Decimal` (или целые в минимальных единицах) |
| Безопасность (OWASP)? | `user_id` из JWT, а не из тела; rate limit на сделки; проверка, что турнир активен; идемпотентность по `client_order_id` |
| Персистентность? | PostgreSQL для сделок (источник правды), Redis — кэш рейтинга |
| Какие тесты первыми? | Расчёт PnL, отказ при нехватке средств, сортировка/ранги при равенстве PnL |

### Референсное решение — бэкенд (Python)

```python
from decimal import Decimal
from collections import defaultdict
from typing import Literal
import asyncio

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field

app = FastAPI()
START = Decimal("10000")
prices: dict[str, Decimal] = {"BTCUSDT": Decimal("97000"), "ETHUSDT": Decimal("3500")}


class Trade(BaseModel):
    user_id: str
    symbol: str
    side: Literal["buy", "sell"]
    qty: Decimal = Field(gt=0)


class Account:
    def __init__(self) -> None:
        self.cash = START
        self.positions: dict[str, Decimal] = defaultdict(Decimal)

    def equity(self) -> Decimal:
        return self.cash + sum(q * prices[s] for s, q in self.positions.items())


accounts: dict[str, Account] = defaultdict(Account)
clients: set[WebSocket] = set()
dirty = asyncio.Event()


@app.post("/trades")
async def trade(t: Trade):
    if t.symbol not in prices:
        raise HTTPException(400, "unknown symbol")
    acc = accounts[t.user_id]
    cost = t.qty * prices[t.symbol]
    if t.side == "buy":
        if acc.cash < cost:
            raise HTTPException(400, "insufficient funds")
        acc.cash -= cost
        acc.positions[t.symbol] += t.qty
    else:
        if acc.positions[t.symbol] < t.qty:
            raise HTTPException(400, "insufficient position")
        acc.cash += cost
        acc.positions[t.symbol] -= t.qty
    dirty.set()
    return {"equity": str(acc.equity())}


def leaderboard(limit: int = 20) -> list[dict]:
    rows = sorted(
        ((u, (a.equity() / START - 1) * 100) for u, a in accounts.items()),
        key=lambda r: r[1],
        reverse=True,
    )
    return [
        {"rank": i + 1, "user_id": u, "pnl_pct": round(float(p), 2)}
        for i, (u, p) in enumerate(rows[:limit])
    ]


@app.get("/leaderboard")
def get_leaderboard(limit: int = 20):
    return leaderboard(limit)


@app.websocket("/ws")
async def ws_endpoint(sock: WebSocket):
    await sock.accept()
    clients.add(sock)
    try:
        await sock.send_json(leaderboard())
        while True:
            await sock.receive_text()  # keep-alive / ping
    except WebSocketDisconnect:
        clients.discard(sock)


async def broadcaster():
    """Throttle: рассылка не чаще раза в 500 мс и только если были изменения."""
    while True:
        await dirty.wait()
        dirty.clear()
        data = leaderboard()
        await asyncio.gather(
            *(c.send_json(data) for c in list(clients)), return_exceptions=True
        )
        await asyncio.sleep(0.5)


@app.on_event("startup")
async def on_startup():
    asyncio.create_task(broadcaster())
```

**Тест (pytest + TestClient):**

```python
from fastapi.testclient import TestClient
from main import app, accounts

client = TestClient(app)

def setup_function():
    accounts.clear()

def test_cannot_sell_more_than_position():
    r = client.post("/trades", json={"user_id": "a", "symbol": "BTCUSDT", "side": "sell", "qty": "1"})
    assert r.status_code == 400

def test_leaderboard_sorted_desc():
    client.post("/trades", json={"user_id": "a", "symbol": "ETHUSDT", "side": "buy", "qty": "1"})
    client.post("/trades", json={"user_id": "b", "symbol": "ETHUSDT", "side": "buy", "qty": "1"})
    lb = client.get("/leaderboard").json()
    assert [r["rank"] for r in lb] == [1, 2]
```

### Референсное решение — фронт (React + TS)

```tsx
import { useEffect, useRef, useState } from "react";

type Row = { rank: number; user_id: string; pnl_pct: number };

export function useLeaderboard(url: string) {
  const [rows, setRows] = useState<Row[]>([]);
  const prevRanks = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    let ws: WebSocket;
    let attempt = 0;
    let closed = false;
    let timer: number | undefined;

    const connect = () => {
      ws = new WebSocket(url);
      ws.onopen = () => {
        attempt = 0;
      };
      ws.onmessage = (e) => {
        const next: Row[] = JSON.parse(e.data);
        setRows((cur) => {
          prevRanks.current = new Map(cur.map((r) => [r.user_id, r.rank]));
          return next;
        });
      };
      ws.onclose = () => {
        if (closed) return;
        const delay = Math.min(30_000, 500 * 2 ** attempt++);
        timer = window.setTimeout(connect, delay);
      };
    };

    connect();
    return () => {
      closed = true;
      clearTimeout(timer);
      ws.close();
    };
  }, [url]);

  return { rows, prevRanks: prevRanks.current };
}

export function Leaderboard({ url, currentUserId }: { url: string; currentUserId: string }) {
  const { rows, prevRanks } = useLeaderboard(url);
  const meInTop = rows.some((r) => r.user_id === currentUserId);

  const trend = (r: Row) => {
    const prev = prevRanks.get(r.user_id);
    if (prev === undefined || prev === r.rank) return "";
    return prev > r.rank ? "▲" : "▼";
  };

  return (
    <table>
      <tbody>
        {rows.map((r) => (
          <tr key={r.user_id} className={r.user_id === currentUserId ? "me" : undefined}>
            <td>{r.rank}</td>
            <td>{r.user_id}</td>
            <td className={r.pnl_pct >= 0 ? "pos" : "neg"}>{r.pnl_pct.toFixed(2)}%</td>
            <td>{trend(r)}</td>
          </tr>
        ))}
        {!meInTop && (
          <tr className="me sticky">{/* отдельный запрос GET /leaderboard/me */}</tr>
        )}
      </tbody>
    </table>
  );
}
```

**Типичные ошибки, на которые смотрят:** `key={index}` вместо `key={user_id}`; утечка WS при размонтировании; реконнект без backoff; ре-рендер всей таблицы на каждый тик без throttling.

---

## Задача 2 (запасная). Order book в реальном времени — фронт

### Условие

Реализовать изолированный React-компонент стакана (bids / asks) для пары BTC/USDT.

Источник данных — WebSocket (мок или Binance `wss://stream.binance.com:9443/ws/btcusdt@depth@100ms` + REST-снапшот `GET /api/v3/depth?symbol=BTCUSDT&limit=1000`).

Формат сообщений (упрощённый):

```json
{ "type": "snapshot", "seq": 100, "bids": [["97000.5", "1.2"]], "asks": [["97001.0", "0.4"]] }
{ "type": "delta",    "seq": 101, "bids": [["97000.5", "0"]],   "asks": [["97002.0", "3.1"]] }
```

`size = "0"` → удалить уровень.

### Шаги

1. **Хранилище стакана (15 мин):** применить snapshot и delta; биды по убыванию цены, аски по возрастанию; показать топ-15 с каждой стороны.
2. **UI (15 мин):** колонки Price / Size / Total (кумулятивно), фоновая полоска глубины пропорционально Total, спред и mid-price посередине.
3. **Группировка (10 мин):** селект шага цены 0.5 / 1 / 10 — агрегировать уровни (биды округлять вниз, аски вверх).
4. **Надёжность (10 мин):** если `seq` пришёл с разрывом — выбросить состояние и перезапросить снапшот; буферизовать delta, пришедшие до снапшота; кнопки «Pause feed» / «Kill feed» (для проверки реконнекта).
5. **Производительность:** при 10+ сообщениях в секунду — накапливать в ref и рендерить через `requestAnimationFrame` или раз в 100–200 мс.

### Вопросы на обсуждение

- Почему не хранить цену как `number` при группировке? (Ошибки округления → работать с целыми «тиками» или строками.)
- Почему `Map<string, number>`, а не массив? (O(1) апдейт уровня, сортировка только при рендере.)
- Как избежать лишних ре-рендеров строк? (`React.memo` по цене+размеру, ключ — цена.)
- Что делать, если вкладка была в фоне? (При `visibilitychange` — пересинхронизироваться через снапшот.)

### Референсное решение (TS)

```ts
type Level = [price: string, size: string];
type Msg =
  | { type: "snapshot"; seq: number; bids: Level[]; asks: Level[] }
  | { type: "delta"; seq: number; bids: Level[]; asks: Level[] };

export class OrderBook {
  bids = new Map<string, number>();
  asks = new Map<string, number>();
  seq = -1;

  apply(msg: Msg): "ok" | "resync" {
    if (msg.type === "snapshot") {
      this.bids.clear();
      this.asks.clear();
      this.seq = msg.seq;
      this.merge(msg.bids, msg.asks);
      return "ok";
    }
    if (this.seq < 0) return "resync";           // ещё нет снапшота
    if (msg.seq <= this.seq) return "ok";        // старое сообщение — игнор
    if (msg.seq !== this.seq + 1) return "resync"; // разрыв последовательности
    this.seq = msg.seq;
    this.merge(msg.bids, msg.asks);
    return "ok";
  }

  private merge(bids: Level[], asks: Level[]) {
    for (const [p, s] of bids) this.set(this.bids, p, s);
    for (const [p, s] of asks) this.set(this.asks, p, s);
  }

  private set(side: Map<string, number>, price: string, size: string) {
    const n = Number(size);
    if (n === 0) side.delete(price);
    else side.set(price, n);
  }

  view(step: number, depth = 15) {
    const group = (side: Map<string, number>, isBid: boolean) => {
      const agg = new Map<number, number>();
      for (const [p, s] of side) {
        const ticks = Number(p) / step;
        const key = (isBid ? Math.floor(ticks) : Math.ceil(ticks)) * step;
        agg.set(key, (agg.get(key) ?? 0) + s);
      }
      const sorted = [...agg].sort((a, b) => (isBid ? b[0] - a[0] : a[0] - b[0])).slice(0, depth);
      let total = 0;
      return sorted.map(([price, size]) => ({ price, size, total: (total += size) }));
    };
    const bids = group(this.bids, true);
    const asks = group(this.asks, false);
    const spread = bids[0] && asks[0] ? asks[0].price - bids[0].price : null;
    return { bids, asks, spread };
  }
}
```

Хук: держать `OrderBook` в `useRef`, на каждое сообщение вызывать `apply`; при `"resync"` — перезапросить снапшот; обновлять state по таймеру (`setInterval(..., 150)`) из `book.view(step)`.

---

## Задача 3 (запасная). Движок челленджей и ачивок — бэкенд

### Условие

Mini apps «Challenges» и «Achievements» получают поток событий из торговой системы. Нужно начислять награды по правилам из конфига.

Событие:

```json
{ "event_id": "e-123", "user_id": "u1", "type": "trade_closed",
  "pnl": "15.20", "volume": "1200", "ts": "2026-12-02T10:00:00Z" }
```

Правила (конфиг, не хардкод):

```python
RULES = [
    {"id": "daily_10_trades",  "kind": "count",  "window": "day",  "target": 10},
    {"id": "weekly_volume_50k", "kind": "sum_volume", "window": "week", "target": 50_000},
    {"id": "streak_3_profit",  "kind": "profit_streak", "target": 3},
]
```

### Шаги

1. **Ядро (20 мин):** `process(event)` обновляет прогресс пользователя по каждому правилу и возвращает список выданных наград. Награда выдаётся **ровно один раз** за окно (день/неделю) или навсегда (для streak).
2. **Идемпотентность (10 мин):** повторная доставка того же `event_id` не меняет состояние.
3. **API (10 мин, FastAPI):** `GET /users/{id}/challenges` → `[{rule_id, progress, target, completed}]`.
4. **Тесты (10 мин):** 10 сделок → награда; 11-я → не дублируется; повтор события → без эффекта; убыточная сделка сбрасывает streak.
5. **Алгоритмический бонус:** rate limiter (token bucket) на начисления/эндпоинт.

### Вопросы на обсуждение

| Вопрос | Что хотят услышать |
|---|---|
| События идут из Kafka, at-least-once? | Идемпотентность по `event_id` (уникальный индекс в PostgreSQL / `SET NX` в Redis с TTL) |
| Порядок событий? | Партиционирование топика по `user_id` → порядок внутри пользователя гарантирован |
| Как хранить прогресс? | Redis `HINCRBY` по ключу `progress:{user}:{rule}:{window}` с TTL окна; итоговые награды — в PostgreSQL |
| Выдача награды и запись прогресса атомарны? | Транзакция / outbox-паттерн; Lua-скрипт в Redis |
| Часовые пояса для «дня»? | Окно считать в UTC или в TZ пользователя — уточнить у продукта |
| Новое правило без деплоя? | Правила в БД/конфиге, движок — набор стратегий по `kind` |

### Референсное решение (Python)

```python
from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal


@dataclass
class Event:
    event_id: str
    user_id: str
    type: str
    pnl: Decimal
    volume: Decimal
    ts: datetime


def window_key(rule: dict, ts: datetime) -> str:
    match rule.get("window"):
        case "day":
            return ts.strftime("%Y-%m-%d")
        case "week":
            y, w, _ = ts.isocalendar()
            return f"{y}-W{w}"
        case _:
            return "all"


@dataclass
class Engine:
    rules: list[dict]
    seen: set[str] = field(default_factory=set)
    progress: dict[tuple, Decimal] = field(default_factory=dict)
    awarded: set[tuple] = field(default_factory=set)

    def process(self, ev: Event) -> list[str]:
        if ev.event_id in self.seen:          # идемпотентность
            return []
        self.seen.add(ev.event_id)
        if ev.type != "trade_closed":
            return []

        granted = []
        for rule in self.rules:
            win = window_key(rule, ev.ts)
            key = (ev.user_id, rule["id"], win)
            cur = self.progress.get(key, Decimal(0))

            match rule["kind"]:
                case "count":
                    cur += 1
                case "sum_volume":
                    cur += ev.volume
                case "profit_streak":
                    cur = cur + 1 if ev.pnl > 0 else Decimal(0)

            self.progress[key] = cur
            if cur >= rule["target"] and key not in self.awarded:
                self.awarded.add(key)
                granted.append(rule["id"])
        return granted
```

**Тест:**

```python
from datetime import datetime, timezone
from decimal import Decimal

def ev(i, pnl="1"):
    return Event(f"e{i}", "u1", "trade_closed", Decimal(pnl), Decimal("100"),
                 datetime(2026, 12, 2, tzinfo=timezone.utc))

def test_daily_10_trades_awarded_once():
    eng = Engine(rules=[{"id": "d10", "kind": "count", "window": "day", "target": 10}])
    results = [eng.process(ev(i)) for i in range(11)]
    assert results[9] == ["d10"]
    assert results[10] == []

def test_duplicate_event_ignored():
    eng = Engine(rules=[{"id": "d10", "kind": "count", "window": "day", "target": 2}])
    eng.process(ev(1)); eng.process(ev(1))
    assert eng.progress[("u1", "d10", "2026-12-02")] == 1

def test_loss_resets_streak():
    eng = Engine(rules=[{"id": "s3", "kind": "profit_streak", "target": 3}])
    eng.process(ev(1)); eng.process(ev(2)); eng.process(ev(3, pnl="-5")); eng.process(ev(4))
    assert eng.progress[("u1", "s3", "all")] == 1
```

### Бонус: token bucket rate limiter

```python
import time


class TokenBucket:
    def __init__(self, rate: float, capacity: int):
        self.rate = rate            # токенов в секунду
        self.capacity = capacity
        self.tokens = float(capacity)
        self.updated = time.monotonic()

    def allow(self, cost: int = 1) -> bool:
        now = time.monotonic()
        self.tokens = min(self.capacity, self.tokens + (now - self.updated) * self.rate)
        self.updated = now
        if self.tokens >= cost:
            self.tokens -= cost
            return True
        return False
```

Вопрос вдогонку: «А на нескольких инстансах?» → хранить состояние бакета в Redis и обновлять атомарно Lua-скриптом (или `INCR` + `EXPIRE` для fixed window).

---

## Чек-лист перед интервью

- [ ] Задача 1 написана с нуля на FastAPI за ≤ 45 минут, с 2–3 тестами на pytest.
- [ ] Задача 2: стакан с группировкой и resync по `seq` работает на реальном потоке Binance.
- [ ] Задача 3: движок правил + идемпотентность + token bucket.
- [ ] Готовы ответы: Redis Sorted Set, Pub/Sub, Kafka partition key, outbox, `Decimal`, JWT вместо `user_id` в теле, OWASP Top 10 на уровне примеров.
- [ ] Отрепетирована фраза-структура: «уточню требования → простое рабочее решение → тесты → как масштабировать».
