from decimal import Decimal

from tournament.domain.trading import (
    STARTING_DEPOSIT,
    Participant,
    Rejection,
    TradeResult,
    execute_trade,
)

BTC = Decimal("97000")


def d(text: str) -> Decimal:
    return Decimal(text)


def accepted(result: TradeResult | Rejection) -> TradeResult:
    assert isinstance(result, TradeResult), result
    return result


def rejected(result: TradeResult | Rejection) -> Rejection:
    assert isinstance(result, Rejection), result
    return result


def test_first_buy_creates_participant_with_starting_deposit() -> None:
    result = accepted(execute_trade(None, "BTCUSDT", "buy", d("0.05"), BTC))
    assert result.cash == d("5150")
    assert result.position == d("0.05")
    assert result.price == BTC
    assert result.participant == Participant(d("5150"), {"BTCUSDT": d("0.05")})


def test_starting_deposit_is_ten_thousand() -> None:
    assert STARTING_DEPOSIT == d("10000")


def test_buy_with_cost_equal_to_cash_is_accepted() -> None:
    participant = Participant(d("5150"), {})
    result = accepted(execute_trade(participant, "BTCUSDT", "buy", d("0.05"), d("103000")))
    assert result.cash == d("0")
    assert result.position == d("0.05")


def test_buy_one_step_above_cash_is_insufficient_cash() -> None:
    participant = Participant(d("5150"), {})
    result = rejected(execute_trade(participant, "BTCUSDT", "buy", d("0.05000001"), d("103000")))
    assert result.code == "insufficient_cash"


def test_sell_whole_position_is_accepted() -> None:
    participant = Participant(d("5150"), {"BTCUSDT": d("0.05")})
    result = accepted(execute_trade(participant, "BTCUSDT", "sell", d("0.05"), d("98000")))
    assert result.position == d("0")
    assert result.cash == d("5150") + d("0.05") * d("98000")


def test_sell_one_step_above_position_is_insufficient_position() -> None:
    participant = Participant(d("5150"), {"BTCUSDT": d("0.05")})
    result = rejected(execute_trade(participant, "BTCUSDT", "sell", d("0.05000001"), BTC))
    assert result.code == "insufficient_position"


def test_sell_without_position_is_rejected() -> None:
    participant = Participant(d("10000"), {})
    result = rejected(execute_trade(participant, "BTCUSDT", "sell", d("0.00000001"), BTC))
    assert result.code == "insufficient_position"


def test_first_trade_sell_is_rejected_for_non_participant() -> None:
    result = rejected(execute_trade(None, "ETHUSDT", "sell", d("1"), d("3500")))
    assert result.code == "insufficient_position"


def test_unknown_symbol_is_rejected() -> None:
    result = rejected(execute_trade(None, "SOLUSDT", "buy", d("1"), None))
    assert result.code == "unknown_symbol"


def test_positions_of_other_symbols_are_kept() -> None:
    participant = Participant(d("5000"), {"ETHUSDT": d("1")})
    result = accepted(execute_trade(participant, "BTCUSDT", "buy", d("0.01"), BTC))
    assert result.participant.positions == {"ETHUSDT": d("1"), "BTCUSDT": d("0.01")}


def test_rejection_leaves_participant_unchanged() -> None:
    positions = {"BTCUSDT": d("0.05")}
    participant = Participant(d("100"), positions)
    execute_trade(participant, "BTCUSDT", "buy", d("1"), BTC)
    assert participant == Participant(d("100"), {"BTCUSDT": d("0.05")})
    assert positions == {"BTCUSDT": d("0.05")}


def test_trade_does_not_mutate_the_input_participant() -> None:
    participant = Participant(d("10000"), {})
    execute_trade(participant, "BTCUSDT", "buy", d("0.01"), BTC)
    assert participant == Participant(d("10000"), {})


def test_cash_is_not_rounded() -> None:
    participant = Participant(d("10000"), {})
    result = accepted(execute_trade(participant, "ETHUSDT", "buy", d("0.00000001"), d("3500.01")))
    assert result.cash == d("10000") - d("0.00000001") * d("3500.01")


def test_huge_qty_is_rejected_not_crashing() -> None:
    result = rejected(execute_trade(None, "BTCUSDT", "buy", d("9" * 60), BTC))
    assert result.code == "insufficient_cash"


def test_buy_then_sell_at_same_price_restores_cash() -> None:
    first = accepted(execute_trade(None, "BTCUSDT", "buy", d("0.05"), BTC))
    back = accepted(execute_trade(first.participant, "BTCUSDT", "sell", d("0.05"), BTC))
    assert back.cash == d("10000")
