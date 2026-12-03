import pytest

from tournament.config import Settings

CAPACITY = "TOURNAMENT_RATE_LIMIT_CAPACITY"
REFILL = "TOURNAMENT_RATE_LIMIT_REFILL_PER_SECOND"
SEED = "TOURNAMENT_SEED_DEMO"


def test_empty_environment_gives_defaults() -> None:
    settings = Settings.from_env({})
    assert settings.rate_limit_capacity == 10
    assert settings.rate_limit_refill_per_second == 5
    assert settings.seed_demo is False


def test_environment_overrides_every_setting() -> None:
    settings = Settings.from_env({CAPACITY: "7", REFILL: "0.5", SEED: "1"})
    assert settings == Settings(
        rate_limit_capacity=7, rate_limit_refill_per_second=0.5, seed_demo=True
    )


def test_seed_zero_means_no_seeding() -> None:
    assert Settings.from_env({SEED: "0"}).seed_demo is False


def test_unrelated_variables_are_ignored() -> None:
    assert Settings.from_env({"PATH": "/bin", "TOURNAMENT_OTHER": "x"}) == Settings()


@pytest.mark.parametrize(
    ("name", "value"),
    [
        pytest.param(CAPACITY, "abc", id="capacity-not-int"),
        pytest.param(CAPACITY, "1.5", id="capacity-float"),
        pytest.param(CAPACITY, "0", id="capacity-zero"),
        pytest.param(CAPACITY, "-3", id="capacity-negative"),
        pytest.param(CAPACITY, "", id="capacity-empty"),
        pytest.param(CAPACITY, "1_0", id="capacity-underscore"),
        pytest.param(CAPACITY, " 5", id="capacity-space"),
        pytest.param(REFILL, "fast", id="refill-not-number"),
        pytest.param(REFILL, "0", id="refill-zero"),
        pytest.param(REFILL, "-1", id="refill-negative"),
        pytest.param(REFILL, "inf", id="refill-inf"),
        pytest.param(REFILL, "nan", id="refill-nan"),
        pytest.param(REFILL, "", id="refill-empty"),
        pytest.param(SEED, "true", id="seed-word"),
        pytest.param(SEED, "2", id="seed-two"),
        pytest.param(SEED, "", id="seed-empty"),
        pytest.param(SEED, "01", id="seed-leading-zero"),
    ],
)
def test_invalid_setting_error_names_the_variable(name: str, value: str) -> None:
    with pytest.raises(ValueError, match=name):
        Settings.from_env({name: value})
