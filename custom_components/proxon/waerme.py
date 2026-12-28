# Large parts of this file are taken from heat.py of Proxon Control
# (https://github.com/Olf1337/ha-proxon-control) and adapted. Original license:
#
# MIT License
#
# Copyright (c) 2026 Florian Eisenberg
#
# Permission is hereby granted, free of charge, to any person obtaining a copy
# of this software and associated documentation files (the "Software"), to deal
# in the Software without restriction, including without limitation the rights
# to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
# copies of the Software, and to permit persons to whom the Software is
# furnished to do so, subject to the following conditions:
#
# The above copyright notice and this permission notice shall be included in all
# copies or substantial portions of the Software.
#
# THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
# IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
# FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
# AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
# LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
# OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
# SOFTWARE.

"""Heat of the supply air: how much comes from the heat exchanger and how much from the heat pump.

The unit measures the fresh air (T3), the air after the exchanger (T12) and the supply air (T1) and
reports the running fan level, but not the air volume. Supply and extract air carry the same air, so
the temperature steps say where the heat comes from; the power needs the air volume of the running
level, which the installer set when commissioning (see the commissioning report). It is kept here as
four numbers, with an estimate until it is entered.

The unit has no meter for the compressor alone, only the whole unit's power. The COP is therefore
"whole unit": all the supply air's heat for the electricity of the whole unit (fans included), like the
datasheet's "COP Gesamt-Unit".

No Home Assistant imports in the calculation, so it can be tested on its own.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime

# Heat a cubic metre of air carries per kelvin: density 1.2 kg/m3 x 1005 J/(kg K), in W per (m3/h) and K.
AIR_W_PER_M3H_K = 1.2 * 1005 / 3600
LEVELS = (1, 2, 3, 4)
DEFAULT_AIRFLOW = {1: 150.0, 2: 200.0, 3: 250.0, 4: 300.0}  # estimate until the real values are entered
MIN_POWER_W = 50.0  # below this the unit does not heat, no COP
MIN_DAY_WH = 100.0  # electricity needed before a day's COP is shown
MIN_HEAT_WH = 500.0  # heat needed before a price per kWh of heat is shown
MAX_GAP_SECONDS = 15 * 60  # a longer break between two readings is not integrated


@dataclass(frozen=True)
class Reading:
    """What one poll tells: temperatures, running level and power. ``None`` = not available."""

    t_fresh: float | None
    t_after_exchanger: float | None
    t_supply: float | None
    level: int | None
    power_w: float | None
    compressor_running: bool


def heat_now(r: Reading, airflow: dict[int, float]) -> dict[str, float | None]:
    """The heat in the supply air right now; empty while a value is missing or the unit does not ventilate."""
    if None in (r.t_fresh, r.t_after_exchanger, r.t_supply) or r.level not in LEVELS:
        return {}
    volume = float(airflow.get(r.level, DEFAULT_AIRFLOW[r.level]))
    per_k = volume * AIR_W_PER_M3H_K
    # Cooling or bypass would give negative steps: nothing is counted as heat then.
    hx_k = max(0.0, r.t_after_exchanger - r.t_fresh)
    hp_k = max(0.0, r.t_supply - r.t_after_exchanger)
    out: dict[str, float | None] = {
        "luftmenge": volume,
        "tauscher_w": float(round(per_k * hx_k)),
        "waermepumpe_w": float(round(per_k * hp_k)),
        "anteil_tauscher": round(100 * hx_k / (hx_k + hp_k), 1) if hx_k + hp_k > 0.5 else None,
        "cop": None,
    }
    if r.compressor_running and r.power_w is not None and r.power_w >= MIN_POWER_W:
        out["cop"] = round(per_k * (hx_k + hp_k) / r.power_w, 2)
    return out


@dataclass
class HeatDay:
    day: str = ""
    seen: str | None = None
    hp_wh: float = 0.0
    hx_wh: float = 0.0
    el_wh: float = 0.0
    cost: float = 0.0  # what the electricity cost today, in the currency's unit
    yesterday: dict | None = None


class HeatTracker:
    """Today's heat of exchanger and heat pump, the unit's electricity, and what follows from them."""

    def __init__(self) -> None:
        self.d = HeatDay()

    def load(self, data) -> None:
        if isinstance(data, dict):
            self.d = HeatDay(**{k: v for k, v in data.items() if k in HeatDay.__dataclass_fields__})

    def dump(self) -> dict:
        return dict(vars(self.d))

    def update(
        self,
        now_values: dict,
        power_w: float | None,
        now: datetime,
        price_per_kwh: float | None = None,
        max_gap: float = MAX_GAP_SECONDS,
    ) -> dict[str, float | None]:
        d, day = self.d, now.date().isoformat()
        last = datetime.fromisoformat(d.seen) if d.seen else None
        if d.day != day:
            if d.day:
                d.yesterday = self._totals()
            d.day, d.hp_wh, d.hx_wh, d.el_wh, d.cost = day, 0.0, 0.0, 0.0, 0.0
            last = None  # the part before midnight is left out (a reading or two)
        if now_values:
            if last is not None and 0 < (now - last).total_seconds() <= max_gap:
                hours = (now - last).total_seconds() / 3600
                d.hp_wh += (now_values.get("waermepumpe_w") or 0.0) * hours
                d.hx_wh += (now_values.get("tauscher_w") or 0.0) * hours
                el_wh = max(0.0, power_w or 0.0) * hours
                d.el_wh += el_wh
                if price_per_kwh is not None:
                    d.cost += el_wh / 1000 * price_per_kwh
            d.seen = now.isoformat()
        else:
            d.seen = None
        return self._totals()

    def _totals(self) -> dict[str, float | None]:
        d = self.d
        heat_wh = d.hp_wh + d.hx_wh
        return {
            "waerme_tauscher": round(d.hx_wh / 1000, 2),
            "waerme_waermepumpe": round(d.hp_wh / 1000, 2),
            "cop": round(heat_wh / d.el_wh, 2) if d.el_wh >= MIN_DAY_WH else None,
            # What a kWh of the day's heat cost (all the unit's electricity / all its heat), in cents.
            "waermepreis": round(100 * d.cost / (heat_wh / 1000), 1) if d.cost > 0 and heat_wh >= MIN_HEAT_WH else None,
        }
