# Trading Lab

Sandbox trading platform: challenges for traders and market data views such as the order book.

## Order book

**Order book**:
The set of resting buy and sell interest for one trading pair, aggregated by price.
_Avoid_: Stakan, depth chart, market depth (for the whole book)

**Side**:
One half of the order book: bids (buy interest) or asks (sell interest).

**Bid**:
A price level on the buy side; bids are ordered from the highest price down.
_Avoid_: Buy order (a bid is aggregated, not one order)

**Ask**:
A price level on the sell side; asks are ordered from the lowest price up.
_Avoid_: Offer, sell order

**Price level**:
A single price on one side together with the total size resting at it.
_Avoid_: Row, entry, order

**Size**:
The quantity of the base asset resting at a price level.
_Avoid_: Amount, volume, quantity

**Total**:
The cumulative size from the best price of a side down to and including a given price level.
_Avoid_: Sum, depth (for one level)

**Best bid / Best ask**:
The highest bid price and the lowest ask price in the ungrouped order book.
_Avoid_: Top of book (as a price)

**Spread**:
The best ask minus the best bid.

**Mid price**:
The arithmetic mean of the best bid and the best ask.
_Avoid_: Mark price, last price

**Crossed book**:
An order book whose best bid is greater than or equal to its best ask; treated as corrupted.

**Grouping step**:
The price interval into which price levels are aggregated for display; bids round down, asks round up to a multiple of it.
_Avoid_: Tick size (that is the exchange's minimum price increment), precision

## Feed

**Feed**:
The stream of order book messages for one trading pair.
_Avoid_: Stream, socket (as a domain term)

**Snapshot**:
A message carrying the full state of the order book at a given sequence number.

**Delta**:
A message carrying changed price levels since the previous sequence number; a zero size removes the level.
_Avoid_: Update, diff, patch

**Sequence number**:
The monotonically increasing number on every snapshot and delta that orders them; written `seq`.

**Gap**:
A delta whose sequence number skips past the next expected one, meaning at least one delta was lost.

**Resync**:
Discarding the local order book and rebuilding it from a fresh snapshot plus buffered deltas.
_Avoid_: Refresh, reload

## Tournament

**Tournament**:
A trading competition in which participants trade with virtual money and are ranked by PnL %.
_Avoid_: Contest, competition, league

**Participant**:
A user who has at least one accepted trade in a tournament; becomes one on that first trade.
_Avoid_: Player, member, trader (for tournament membership)

**Starting deposit**:
The virtual cash every participant begins a tournament with: 10,000 USDT.
_Avoid_: Initial balance, bankroll

**Trade**:
A participant's buy or sell of a quantity of one symbol at the current price, settled immediately against cash.
_Avoid_: Order (nothing rests; a trade fills at once), deal

**Cash**:
The USDT a participant holds that is not in any position.
_Avoid_: Balance (ambiguous with equity), free margin

**Position**:
The quantity of one symbol a participant holds; never negative.
_Avoid_: Holding, inventory

**Current price**:
The price the price service quotes for a symbol right now; used both to fill trades and to value positions.
_Avoid_: Mark price, last price, market price

**Equity**:
Cash plus every position valued at its current price.
_Avoid_: Balance, portfolio value, net worth

**PnL %**:
The change of equity relative to the starting deposit, in percent; the ranking metric.
_Avoid_: Return, ROI, profit (for the percentage)

**Leaderboard**:
All participants of one tournament ordered by PnL %, highest first.
_Avoid_: Ranking table, scoreboard

**Rank**:
A participant's place on the leaderboard; participants with equal PnL % share a rank, and the next rank skips accordingly (1, 2, 2, 4).
_Avoid_: Position (that is a holding), place

**Top**:
The first N entries of the leaderboard, 20 by default.

**Standing**:
The current user's own rank and PnL %, shown even when they are outside the top.
_Avoid_: Me row, my position

## Price alerts

**Price tick**:
One price update for one symbol from the price service: symbol, price and time.
_Avoid_: Tick (alone; ambiguous with tick size), quote, update

**Alert**:
A user's request to be notified once when the price of one symbol crosses a given level in a given direction.
_Avoid_: Notification (that is what the user receives), order, trigger (as a noun for the alert)

**Level**:
The price an alert compares price ticks against.
_Avoid_: Target, threshold, trigger price, alert price

**Condition**:
The direction an alert waits for: crossing up (price rises to or above the level) or crossing down (price falls to or below the level).
_Avoid_: Direction, type, rule

**Active alert**:
An alert that has neither triggered nor been cancelled; only active alerts are checked against price ticks.
_Avoid_: Open, pending, armed

**Triggered alert**:
An alert whose condition was met by a price tick; it records that tick's price and time and never becomes active again.
_Avoid_: Fired, hit, executed, filled

**Triggered price**:
The price of the price tick that triggered an alert; may be beyond the level.

**Cancelled alert**:
An alert its owner withdrew while it was active; it is kept in the owner's list but never checked again.
_Avoid_: Deleted, removed

**Alert limit**:
The maximum number of active alerts one user may have at once: 20.
_Avoid_: Quota, cap
