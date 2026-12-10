"""Heat and COP entities, fed by waerme.py once per poll."""

from __future__ import annotations

import logging
from dataclasses import dataclass

from homeassistant.components.number import (
    NumberEntity,
    NumberEntityDescription,
    NumberMode,
)
from homeassistant.components.sensor import (
    SensorDeviceClass,
    SensorEntity,
    SensorEntityDescription,
    SensorStateClass,
)
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.restore_state import RestoreEntity
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .const import DOMAIN
from .entity import ProxonEntity, ProxonEntityDescription
from .waerme import DEFAULT_AIRFLOW, LEVELS, HeatTracker, Reading, heat_now

_LOGGER = logging.getLogger(__name__)

STORE_VERSION = 1
SAVE_DELAY = 60
_SOURCE = {"component": "zu_abluft", "field": "proxon_temperatur_zuluft", "has_entity_name": True}


class WaermeRechner:
    """Calculates once per poll and keeps the day's totals over a restart."""

    def __init__(self, hass: HomeAssistant, coordinator) -> None:
        self.hass = hass
        self.coordinator = coordinator
        self.tracker = HeatTracker()
        self.airflow: dict[int, float] = dict(DEFAULT_AIRFLOW)
        self.now: dict[str, float | None] = {}
        self.totals: dict[str, float | None] = self.tracker._totals()
        self._store = Store(hass, STORE_VERSION, f"{DOMAIN}_waerme_{coordinator.config_entry.entry_id}")

    async def async_start(self) -> None:
        self.tracker.load(await self._store.async_load())
        self.totals = self.tracker._totals()
        entry = self.coordinator.config_entry
        entry.async_on_unload(self.coordinator.async_add_listener(self._update))
        entry.async_on_unload(self._flush)

    def _flush(self) -> None:
        self._store.async_delay_save(self.tracker.dump, 0)

    def _reading(self) -> Reading | None:
        data, device = self.coordinator.data, self.coordinator.device
        if data is None or {"zu_abluft", "betriebswerte", "sonstiges_input"} & data.failed:
            return None
        level = device.sonstiges_input.proxon_lueftungsstufe_ventilator_zuluft
        rpm = device.betriebswerte.akt_drehzahl_kompressor
        return Reading(
            t_fresh=device.zu_abluft.proxon_temperatur_frischluft,
            t_after_exchanger=device.betriebswerte.t12_vor_kondensator,
            t_supply=device.zu_abluft.proxon_temperatur_zuluft,
            level=int(level) if level is not None else None,
            power_w=device.sonstiges_input.proxon_stromaufnahme_total,
            compressor_running=bool(rpm and rpm > 0),
        )

    def _price(self) -> float | None:
        registry = er.async_get(self.hass)
        if not (entity_id := registry.async_get_entity_id("number", DOMAIN, "proxon_strompreis")):
            return None
        try:
            return float(self.hass.states.get(entity_id).state)
        except (AttributeError, TypeError, ValueError):
            return None

    def _update(self) -> None:
        reading = None
        try:
            reading = self._reading()
        except Exception:  # noqa: BLE001 - a value that cannot be read only means no heat this cycle
            _LOGGER.debug("Heat values not readable", exc_info=True)
        self.now = heat_now(reading, self.airflow) if reading else {}
        self.totals = self.tracker.update(
            self.now, reading.power_w if reading else None, dt_util.now(), self._price()
        )
        self._store.async_delay_save(self.tracker.dump, SAVE_DELAY)


@dataclass(frozen=True, kw_only=True)
class _SensorDescription(SensorEntityDescription, ProxonEntityDescription):
    source: str  # "now" or "totals"
    value_key: str


class ProxonWaermeSensor(ProxonEntity, SensorEntity):
    entity_description: _SensorDescription

    @property
    def available(self) -> bool:
        return True

    @property
    def native_value(self) -> float | None:
        rechner = self.coordinator.config_entry.runtime_data.waerme
        return getattr(rechner, self.entity_description.source).get(self.entity_description.value_key)


def _sensor(key, source, value_key, unit, device_class=None, state_class=SensorStateClass.MEASUREMENT, precision=None):
    return _SensorDescription(
        key=key,
        translation_key=key,
        source=source,
        value_key=value_key,
        native_unit_of_measurement=unit,
        device_class=device_class,
        state_class=state_class,
        suggested_display_precision=precision,
        **_SOURCE,
    )


SENSORS = (
    _sensor("proxon_luftmenge", "now", "luftmenge", "m³/h", SensorDeviceClass.VOLUME_FLOW_RATE, precision=0),
    _sensor("proxon_waermeleistung_tauscher", "now", "tauscher_w", "W", SensorDeviceClass.POWER, precision=0),
    _sensor("proxon_waermeleistung_waermepumpe", "now", "waermepumpe_w", "W", SensorDeviceClass.POWER, precision=0),
    _sensor("proxon_anteil_waermetauscher", "now", "anteil_tauscher", "%", precision=0),
    _sensor("proxon_cop_gesamt", "now", "cop", None, precision=2),
    _sensor(
        "proxon_waerme_tauscher_heute", "totals", "waerme_tauscher", "kWh", SensorDeviceClass.ENERGY,
        SensorStateClass.TOTAL_INCREASING, 2,
    ),
    _sensor(
        "proxon_waerme_waermepumpe_heute", "totals", "waerme_waermepumpe", "kWh", SensorDeviceClass.ENERGY,
        SensorStateClass.TOTAL_INCREASING, 2,
    ),
    _sensor("proxon_cop_heute", "totals", "cop", None, precision=2),
    _sensor("proxon_waermepreis_heute", "totals", "waermepreis", "ct/kWh", precision=1),
)


@dataclass(frozen=True, kw_only=True)
class _NumberDescription(NumberEntityDescription, ProxonEntityDescription):
    level: int


class ProxonLuftmengeNumber(ProxonEntity, NumberEntity, RestoreEntity):
    """Air volume (m³/h) of one fan level, from the commissioning report; kept in Home Assistant only."""

    entity_description: _NumberDescription
    _attr_mode = NumberMode.BOX

    @property
    def _rechner(self) -> WaermeRechner:
        return self.coordinator.config_entry.runtime_data.waerme

    async def async_added_to_hass(self) -> None:
        await super().async_added_to_hass()
        if (last := await self.async_get_last_state()) is None:
            return
        try:
            self._rechner.airflow[self.entity_description.level] = self._clamp(float(last.state))
        except (TypeError, ValueError):
            return

    def _clamp(self, value: float) -> float:
        return float(min(max(value, self.native_min_value), self.native_max_value))

    @property
    def available(self) -> bool:
        return True

    @property
    def native_value(self) -> float:
        return self._rechner.airflow[self.entity_description.level]

    async def async_set_native_value(self, value: float) -> None:
        self._rechner.airflow[self.entity_description.level] = self._clamp(value)
        self.async_write_ha_state()


NUMBERS = tuple(
    _NumberDescription(
        key=f"proxon_luftmenge_stufe_{level}",
        translation_key=f"proxon_luftmenge_stufe_{level}",
        level=level,
        native_min_value=50,
        native_max_value=600,
        native_step=5,
        native_unit_of_measurement="m³/h",
        **_SOURCE,
    )
    for level in LEVELS
)


def waerme_sensors(coordinator) -> list:
    return [ProxonWaermeSensor(coordinator, d) for d in SENSORS]


def waerme_numbers(coordinator) -> list:
    return [ProxonLuftmengeNumber(coordinator, d) for d in NUMBERS]
