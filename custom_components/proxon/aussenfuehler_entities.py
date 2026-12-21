"""Outdoor sensor check entities, fed by aussenfuehler.py once per poll."""

from __future__ import annotations

import logging
from dataclasses import dataclass

from homeassistant.components.binary_sensor import (
    BinarySensorDeviceClass,
    BinarySensorEntity,
    BinarySensorEntityDescription,
)
from homeassistant.components.sensor import (
    SensorEntity,
    SensorEntityDescription,
    SensorStateClass,
)
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util
from homeassistant.util.unit_conversion import TemperatureConverter

from .aussenfuehler import CONF_WEATHER, OutdoorCheck
from .entity import ProxonEntity, ProxonEntityDescription

_LOGGER = logging.getLogger(__name__)

_SOURCE = {"component": "zu_abluft", "field": "proxon_temperatur_frischluft", "has_entity_name": True}
PROBLEM_KEY = "proxon_aussenfuehler_auffaellig"
DEVIATION_KEY = "proxon_aussenfuehler_abweichung"


class AussenfuehlerPruefung:
    """Reads the outdoor sensor and the weather once per poll."""

    def __init__(self, hass: HomeAssistant, coordinator) -> None:
        self.hass = hass
        self.coordinator = coordinator
        self.check = OutdoorCheck()
        self.fresh: float | None = None
        self.weather: float | None = None
        self.weather_entity: str | None = None

    async def async_start(self) -> None:
        entry = self.coordinator.config_entry
        entry.async_on_unload(self.coordinator.async_add_listener(self._update))

    def _weather_state(self):
        configured = self.coordinator.config_entry.options.get(CONF_WEATHER)
        if configured:
            return self.hass.states.get(configured)
        states = self.hass.states.async_all("weather")
        return states[0] if states else None

    def _weather_celsius(self) -> float | None:
        state = self._weather_state()
        self.weather_entity = state.entity_id if state else None
        if state is None:
            return None
        attrs = state.attributes
        try:
            value = float(attrs.get("temperature"))
        except (TypeError, ValueError):
            return None
        unit = attrs.get("temperature_unit") or self.hass.config.units.temperature_unit
        try:
            return round(TemperatureConverter.convert(value, unit, "°C"), 1)
        except Exception:  # noqa: BLE001 - an unknown unit only means no comparison this cycle
            return None

    def _fresh_celsius(self) -> float | None:
        data, device = self.coordinator.data, self.coordinator.device
        if data is None or "zu_abluft" in data.failed:
            return None
        value = device.zu_abluft.proxon_temperatur_frischluft
        return None if value is None else float(value)

    def _update(self) -> None:
        try:
            self.fresh = self._fresh_celsius()
            self.weather = self._weather_celsius()
        except Exception:  # noqa: BLE001 - values that cannot be read only mean no check this cycle
            _LOGGER.debug("Outdoor check values not readable", exc_info=True)
            self.fresh = self.weather = None
        self.check.update(self.fresh, self.weather, dt_util.utcnow())


def _pruefung(entity) -> AussenfuehlerPruefung:
    return entity.coordinator.config_entry.runtime_data.aussenfuehler


@dataclass(frozen=True, kw_only=True)
class _BinaryDescription(BinarySensorEntityDescription, ProxonEntityDescription):
    pass


@dataclass(frozen=True, kw_only=True)
class _SensorDescription(SensorEntityDescription, ProxonEntityDescription):
    pass


class ProxonAussenfuehlerProblem(ProxonEntity, BinarySensorEntity):
    """On when the outdoor sensor is implausible or far from the weather for a while."""

    entity_description: _BinaryDescription

    @property
    def available(self) -> bool:
        return True

    @property
    def is_on(self) -> bool | None:
        return _pruefung(self).check.problem

    @property
    def extra_state_attributes(self) -> dict:
        p = _pruefung(self)
        return {
            "grund": p.check.reason,
            "frischluft": p.fresh,
            "wetterdienst": p.weather,
            "wetter_entitaet": p.weather_entity,
            "abweichung": p.check.diff,
        }


class ProxonAussenfuehlerDeviation(ProxonEntity, SensorEntity):
    """Outdoor sensor minus weather temperature (K)."""

    entity_description: _SensorDescription

    @property
    def available(self) -> bool:
        return True

    @property
    def native_value(self) -> float | None:
        return _pruefung(self).check.diff


def aussenfuehler_entities(coordinator) -> tuple[list, list]:
    """(binary sensors, sensors)."""
    problem = _BinaryDescription(
        key=PROBLEM_KEY,
        translation_key=PROBLEM_KEY,
        device_class=BinarySensorDeviceClass.PROBLEM,
        **_SOURCE,
    )
    deviation = _SensorDescription(
        key=DEVIATION_KEY,
        translation_key=DEVIATION_KEY,
        native_unit_of_measurement="K",
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=1,
        **_SOURCE,
    )
    return [ProxonAussenfuehlerProblem(coordinator, problem)], [ProxonAussenfuehlerDeviation(coordinator, deviation)]
