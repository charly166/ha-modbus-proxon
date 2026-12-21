"""Outdoor sensor check (pure, no Home Assistant imports).

The fresh-air temperature of the unit is compared with a weather service. A sensor
that was never connected reads -30 °C; one that is broken or shaded by the sun or
exhaust air drifts away from the weather. A deviation only counts after it lasted
a while, so a sunny wall or a short gust does not raise an alarm.
"""

from __future__ import annotations

from datetime import datetime

CONF_WEATHER = "weather_entity"

MAX_DIFF_K = 8.0
HOLD_SECONDS = 1800
IMPLAUSIBLE_LOW = -29.0  # the unit shows -30 for a sensor that is not connected
IMPLAUSIBLE_HIGH = 60.0

REASON_IMPLAUSIBLE = "implausibel"
REASON_DEVIATION = "abweichung_wetterdienst"


class OutdoorCheck:
    """Tracks the deviation between the unit's outdoor sensor and the weather."""

    def __init__(self) -> None:
        self.problem: bool | None = None
        self.reason: str | None = None
        self.diff: float | None = None
        self._since: datetime | None = None

    def update(self, fresh: float | None, weather: float | None, now: datetime) -> None:
        self.diff = None
        self.reason = None
        if fresh is None:
            self.problem = None
            self._since = None
            return
        if fresh <= IMPLAUSIBLE_LOW or fresh >= IMPLAUSIBLE_HIGH:
            self.problem = True
            self.reason = REASON_IMPLAUSIBLE
            self._since = None
            return
        if weather is None:
            self.problem = False
            self._since = None
            return
        self.diff = round(fresh - weather, 1)
        if abs(self.diff) <= MAX_DIFF_K:
            self.problem = False
            self._since = None
            return
        if self._since is None:
            self._since = now
        if (now - self._since).total_seconds() >= HOLD_SECONDS:
            self.problem = True
            self.reason = REASON_DEVIATION
        else:
            self.problem = False
