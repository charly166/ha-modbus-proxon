"""Ventilation by a CO2 sensor from elsewhere in Home Assistant (e.g. a weather station).

The unit's own CO2 control only reads its built-in sensor, which many units do
not have. The sensors chosen under "Konfigurieren" are therefore evaluated here:
the switch "CO2-Regelung" raises the fan level while the highest value is at or
above the threshold and puts the previous level back once it has fallen by
HYSTERESIS ppm. It writes only at these two moments, so a level set by hand in
between stays. Active state and previous level survive a restart.

In ECO Komfort the unit chooses the fan level itself and ignores a written one.
There the control starts the Intensivlüftung instead (always level 4) and ends it
once the value has fallen. It restarts the run when its time is up, but not when
somebody switched it off, and it leaves a run started by somebody else alone.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import datetime, timedelta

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
from homeassistant.components.switch import SwitchEntity, SwitchEntityDescription
from homeassistant.core import callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.helpers.restore_state import RestoreEntity
from homeassistant.util import dt as dt_util

from .const import DOMAIN
from .entity import ProxonEntity, ProxonEntityDescription

_LOGGER = logging.getLogger(__name__)

CONF_CO2_SENSORS = "co2_sensors"
HYSTERESIS = 100
DEFAULT_THRESHOLD = 1000
DEFAULT_LEVEL = 3
MODE_ECO_COMFORT = 3  # value of the Betriebsart register
BOOST_MINUTES = 30
BOOST_GRACE = timedelta(minutes=2)  # the unit counts in whole minutes and reports late

SENSOR_KEY = "proxon_co2_extern"
SWITCH_KEY = "proxon_co2_regelung"
THRESHOLD_KEY = "proxon_co2_regelung_schwelle"
LEVEL_KEY = "proxon_co2_regelung_stufe"


@dataclass(frozen=True)
class Step:
    """What to do now: ``write`` a fan level (or nothing) and the new memory."""

    write: int | None
    active: bool
    previous: int | None


def decide(
    value: float | None, threshold: float, high: int, current: int | None, active: bool, previous: int | None
) -> Step:
    """One evaluation; without a value or a current level nothing changes."""
    if value is None or current is None:
        return Step(None, active, previous)
    if not active and value >= threshold:
        if current >= high:  # already ventilating at least that strongly
            return Step(None, False, None)
        return Step(high, True, current)
    if active and value <= threshold - HYSTERESIS:
        return release(high, current, previous)
    return Step(None, active, previous)


def release(high: int, current: int | None, previous: int | None) -> Step:
    """End a raised phase; the old level only comes back if nobody changed ours."""
    return Step(previous if current == high else None, False, None)


@dataclass(frozen=True)
class Boost:
    """Intensivlüftung step: ``write`` minutes (0 ends it) or nothing, and the new memory."""

    write: int | None
    since: datetime | None  # start of our running Intensivlüftung
    paused: bool  # somebody switched ours off: wait until the value has fallen


def decide_boost(
    value: float | None, threshold: float, remaining: int | None, foreign: bool,
    since: datetime | None, paused: bool, now: datetime,
) -> Boost:
    """One evaluation in ECO Komfort; without a value or remaining time nothing changes."""
    if value is None or remaining is None:
        return Boost(None, since, paused)
    low = value <= threshold - HYSTERESIS
    if paused:
        return Boost(None, None, not low)
    if since is None:
        if value >= threshold and remaining == 0:
            return Boost(BOOST_MINUTES, now, False)
        return Boost(None, None, False)
    foreign = foreign or remaining > BOOST_MINUTES
    if low:
        return Boost(0 if remaining and not foreign else None, None, False)
    if foreign:
        return Boost(None, None, False)
    if remaining == 0:
        elapsed = now - since
        if elapsed < BOOST_GRACE:
            return Boost(None, since, False)
        if elapsed >= timedelta(minutes=BOOST_MINUTES) - BOOST_GRACE:
            return Boost(BOOST_MINUTES, now, False)
        return Boost(None, None, True)
    return Boost(None, since, False)


def highest(states) -> float | None:
    values = []
    for state in states:
        try:
            values.append(float(state.state))
        except (AttributeError, TypeError, ValueError):
            continue
    return max(values) if values else None


def configured_sensors(entry) -> list[str]:
    return list(entry.options.get(CONF_CO2_SENSORS) or [])


class _Co2Entity(ProxonEntity):
    """Independent of the unit's connection; follows the chosen sensors."""

    @property
    def available(self) -> bool:
        return True

    @property
    def _co2(self) -> float | None:
        return highest(self.hass.states.get(e) for e in configured_sensors(self.coordinator.config_entry))

    def _track_sensors(self, action) -> None:
        self.async_on_remove(
            async_track_state_change_event(self.hass, configured_sensors(self.coordinator.config_entry), action)
        )


@dataclass(frozen=True, kw_only=True)
class _SensorDescription(SensorEntityDescription, ProxonEntityDescription):
    """Highest CO2 value of the chosen sensors."""


class ProxonCo2Sensor(_Co2Entity, SensorEntity):
    entity_description: _SensorDescription
    _attr_device_class = SensorDeviceClass.CO2
    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_native_unit_of_measurement = "ppm"

    async def async_added_to_hass(self) -> None:
        await super().async_added_to_hass()
        self._track_sensors(callback(lambda event: self.async_write_ha_state()))

    @property
    def native_value(self) -> float | None:
        return self._co2


@dataclass(frozen=True, kw_only=True)
class _NumberDescription(NumberEntityDescription, ProxonEntityDescription):
    """Threshold or fan level of the CO2 control, kept in Home Assistant only."""

    default: int
    attribute: str  # on runtime_data


class ProxonCo2Number(ProxonEntity, NumberEntity, RestoreEntity):
    entity_description: _NumberDescription
    _attr_mode = NumberMode.BOX

    async def async_added_to_hass(self) -> None:
        await super().async_added_to_hass()
        if (last := await self.async_get_last_state()) is None:
            return
        try:
            await self.async_set_native_value(float(last.state))
        except (TypeError, ValueError):
            return

    @property
    def available(self) -> bool:
        return True

    @property
    def native_value(self) -> float:
        return getattr(self.coordinator.config_entry.runtime_data, self.entity_description.attribute)

    async def async_set_native_value(self, value: float) -> None:
        value = int(min(max(value, self.native_min_value), self.native_max_value))
        setattr(self.coordinator.config_entry.runtime_data, self.entity_description.attribute, value)
        self.async_write_ha_state()


@dataclass(frozen=True, kw_only=True)
class _SwitchDescription(SwitchEntityDescription, ProxonEntityDescription):
    """The CO2 control itself."""


class ProxonCo2Switch(_Co2Entity, SwitchEntity, RestoreEntity):
    entity_description: _SwitchDescription

    def __init__(self, coordinator, description) -> None:
        super().__init__(coordinator, description)
        self._enabled = False
        self._active = False
        self._previous: int | None = None
        self._since: datetime | None = None
        self._paused = False
        self._busy = False

    async def async_added_to_hass(self) -> None:
        await super().async_added_to_hass()
        if (last := await self.async_get_last_state()) is not None:
            self._enabled = last.state == "on"
            self._active = bool(last.attributes.get("angehoben"))
            self._previous = last.attributes.get("vorherige_stufe")
            self._since = dt_util.parse_datetime(last.attributes.get("intensiv_seit") or "")
            self._paused = bool(last.attributes.get("pausiert"))
            if self._since is not None:
                self._active = False

        @callback
        def _changed(event) -> None:
            self.hass.async_create_task(self._evaluate())

        self._track_sensors(_changed)

    @property
    def is_on(self) -> bool:
        return self._enabled

    @property
    def extra_state_attributes(self) -> dict:
        return {
            "angehoben": self._active or self._since is not None,
            "vorherige_stufe": self._previous,
            "intensiv_seit": self._since.isoformat() if self._since else None,
            "pausiert": self._paused,
        }

    @callback
    def _handle_coordinator_update(self) -> None:
        # also on every poll: the threshold may have changed, or a write failed before
        self.hass.async_create_task(self._evaluate())
        super()._handle_coordinator_update()

    @property
    def _current_level(self) -> int | None:
        if not self.coordinator.last_update_success:
            return None
        return self.coordinator.device.lueftung.proxon_luefterstufe

    async def _apply(self, step: Step) -> None:
        if step.write is not None:
            try:
                await self.coordinator.device.lueftung.write("proxon_luefterstufe", int(step.write))
            except Exception as err:
                self.coordinator.record_write_error(self.entity_description.key, err)
                raise
        self._active, self._previous = step.active, step.previous
        self.async_write_ha_state()
        if step.write is not None:
            await self.coordinator.async_request_refresh()

    @property
    def _eco_comfort(self) -> bool:
        return self.coordinator.device.lueftung.proxon_betriebsart == MODE_ECO_COMFORT

    @property
    def _remaining(self) -> int | None:
        if not self.coordinator.last_update_success:
            return None
        return self.coordinator.device.lueftung.proxon_intensivlueftung_restzeit

    @property
    def _foreign_run(self) -> bool:
        # every Intensivlüftung switch notes itself here; our own runs do not
        return self.coordinator.config_entry.runtime_data.intensiv_origin is not None

    async def _apply_boost(self, step: Boost) -> None:
        if step.write is not None:
            try:
                await self.coordinator.device.lueftung.write("proxon_intensivlueftung_restzeit", step.write)
            except Exception as err:
                self.coordinator.record_write_error(self.entity_description.key, err)
                raise
        self._since, self._paused = step.since, step.paused
        self.async_write_ha_state()
        if step.write is not None:
            await self.coordinator.async_request_refresh()

    async def _end_boost(self) -> None:
        """Stop our own Intensivlüftung and forget it."""
        remaining = self._remaining
        ours = self._since is not None and remaining and remaining <= BOOST_MINUTES and not self._foreign_run
        await self._apply_boost(Boost(0 if ours else None, None, False))

    async def _evaluate(self) -> None:
        if not self._enabled or self._busy or not self.coordinator.last_update_success:
            return
        self._busy = True
        try:
            await self._regulate()
        except Exception:  # noqa: BLE001 - recorded above, tried again at the next poll
            _LOGGER.warning("CO2-Regelung: Lueftung konnte nicht geschrieben werden", exc_info=True)
        finally:
            self._busy = False

    async def _regulate(self) -> None:
        runtime = self.coordinator.config_entry.runtime_data
        if self._eco_comfort:
            if self._active:  # raised by level before the mode changed
                await self._apply(release(runtime.co2_level, self._current_level, self._previous))
            step = decide_boost(
                self._co2, runtime.co2_threshold, self._remaining, self._foreign_run,
                self._since, self._paused, dt_util.utcnow(),
            )
            if (step.write, step.since, step.paused) != (None, self._since, self._paused):
                await self._apply_boost(step)
            return
        if self._since is not None or self._paused:  # the mode changed away from ECO Komfort
            await self._end_boost()
        step = decide(
            self._co2, runtime.co2_threshold, runtime.co2_level, self._current_level, self._active, self._previous
        )
        if (step.write, step.active, step.previous) != (None, self._active, self._previous):
            await self._apply(step)

    async def async_turn_on(self, **kwargs) -> None:
        self._enabled = True
        self.async_write_ha_state()
        await self._evaluate()

    async def async_turn_off(self, **kwargs) -> None:
        self._enabled = False
        if self._active:
            level = self.coordinator.config_entry.runtime_data.co2_level
            await self._apply(release(level, self._current_level, self._previous))
        if self._since is not None or self._paused:
            await self._end_boost()
        self.async_write_ha_state()


_SOURCE = {"component": "lueftung", "field": "proxon_luefterstufe", "has_entity_name": True}
SENSOR = _SensorDescription(key=SENSOR_KEY, translation_key=SENSOR_KEY, **_SOURCE)
SWITCH = _SwitchDescription(key=SWITCH_KEY, translation_key=SWITCH_KEY, **_SOURCE)
NUMBERS = (
    _NumberDescription(
        key=THRESHOLD_KEY,
        translation_key=THRESHOLD_KEY,
        native_min_value=500,
        native_max_value=2000,
        native_step=50,
        native_unit_of_measurement="ppm",
        default=DEFAULT_THRESHOLD,
        attribute="co2_threshold",
        **_SOURCE,
    ),
    _NumberDescription(
        key=LEVEL_KEY,
        translation_key=LEVEL_KEY,
        native_min_value=2,
        native_max_value=4,
        native_step=1,
        default=DEFAULT_LEVEL,
        attribute="co2_level",
        **_SOURCE,
    ),
)


def _entities(coordinator, platform: str, key: str, build) -> list:
    """``build()`` if sensors are chosen; otherwise remove what an earlier choice created."""
    if configured_sensors(coordinator.config_entry):
        return build()
    registry = er.async_get(coordinator.hass)
    if entity_id := registry.async_get_entity_id(platform, DOMAIN, key):
        registry.async_remove(entity_id)
    return []


def co2_sensors(coordinator) -> list:
    return _entities(coordinator, "sensor", SENSOR_KEY, lambda: [ProxonCo2Sensor(coordinator, SENSOR)])


def co2_switches(coordinator) -> list:
    return _entities(coordinator, "switch", SWITCH_KEY, lambda: [ProxonCo2Switch(coordinator, SWITCH)])


def co2_numbers(coordinator) -> list:
    return [
        entity
        for d in NUMBERS
        for entity in _entities(coordinator, "number", d.key, lambda d=d: [ProxonCo2Number(coordinator, d)])
    ]
