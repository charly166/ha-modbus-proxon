"""Electricity price per kWh, used by the Energie tab of the Proxon FWT page.

The unit does not know a price; the value is only kept in Home Assistant.
"""

from __future__ import annotations

from dataclasses import dataclass

from homeassistant.components.number import (
    NumberEntity,
    NumberEntityDescription,
    NumberMode,
)
from homeassistant.helpers.restore_state import RestoreEntity

from .entity import ProxonEntity, ProxonEntityDescription

DEFAULT_PRICE = 0.30


@dataclass(frozen=True, kw_only=True)
class _StrompreisDescription(NumberEntityDescription, ProxonEntityDescription):
    """Entity description for the electricity price."""


class ProxonStrompreisNumber(ProxonEntity, NumberEntity, RestoreEntity):
    """Strompreis je kWh in der Währung von Home Assistant."""

    entity_description: _StrompreisDescription
    _attr_native_min_value = 0
    _attr_native_max_value = 2
    _attr_native_step = 0.01
    _attr_mode = NumberMode.BOX
    _price = DEFAULT_PRICE

    async def async_added_to_hass(self) -> None:
        await super().async_added_to_hass()
        if (last := await self.async_get_last_state()) is None:
            return
        try:
            self._price = float(last.state)
        except (TypeError, ValueError):
            return

    @property
    def available(self) -> bool:
        return True  # independent of the connection to the unit

    @property
    def native_unit_of_measurement(self) -> str:
        return f"{self.hass.config.currency}/kWh"

    @property
    def native_value(self) -> float:
        return self._price

    async def async_set_native_value(self, value: float) -> None:
        self._price = round(value, 4)
        self.async_write_ha_state()


STROMPREIS_DESCRIPTION = _StrompreisDescription(
    key="proxon_strompreis",
    translation_key="proxon_strompreis",
    component="sonstiges_input",
    field="proxon_stromaufnahme_total",
    has_entity_name=True,
)
