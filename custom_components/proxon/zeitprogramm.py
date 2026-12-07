"""Week programme, night setback, CO2/humidity thresholds and clock of the FWT.

These are some 120 holding registers that only the Einstellungen tab of the
"Proxon FWT" page needs, so they are read on demand instead of being polled and
get no entities. All of them are writable only with Modbus write permission 2
(Excel register list: "R | R | R/W").

Register layout: 4x0508..4x0612 hold 7 days (Monday first) x 3 phases of
[start hour, start minute, end hour, end minute, fan level (0 = no action)],
4x0613 switches the programme on, 4x0614..4x0619 the night setback.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

import voluptuous as vol

from homeassistant.components import websocket_api
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util import dt as dt_util

from .const import DOMAIN
from .tastensperre import writable_at

WEEK_START = 508
PHASES = 3
PHASE_SIZE = 5
DAY_SIZE = PHASES * PHASE_SIZE
WEEK_ENABLED = 613
NIGHT_START = 614  # start h, start min, end h, end min, temperature x100, enabled
NIGHT_SIZE = 6
CO2_LIMIT = 117
HUMIDITY_LIMIT = 118
CLOCK_START = 451  # minute, hour, weekday (1 = Monday), day, month, year (two digits)
CLOCK_SIZE = 6

TIME = vol.All(str, vol.Match(r"^([01]\d|2[0-3]):[0-5]\d$"))


def _time(hour: int, minute: int) -> str:
    return f"{min(max(hour, 0), 23):02d}:{min(max(minute, 0), 59):02d}"


def _parts(value: str) -> list[int]:
    hour, minute = value.split(":")
    return [int(hour), int(minute)]


def decode_week(registers: list[int]) -> list[list[dict[str, Any]]]:
    """The 105 week registers as 7 days of 3 phases."""
    days = []
    for day in range(7):
        phases = []
        for phase in range(PHASES):
            start = day * DAY_SIZE + phase * PHASE_SIZE
            on_h, on_m, off_h, off_m, level = registers[start : start + PHASE_SIZE]
            phases.append({"start": _time(on_h, on_m), "end": _time(off_h, off_m), "level": level})
        days.append(phases)
    return days


def encode_day(phases: list[dict[str, Any]]) -> list[int]:
    """The 15 registers of one day."""
    return [v for p in phases for v in (*_parts(p["start"]), *_parts(p["end"]), p["level"])]


def decode_night(registers: list[int]) -> dict[str, Any]:
    on_h, on_m, off_h, off_m, temperature, enabled = registers
    return {
        "start": _time(on_h, on_m),
        "end": _time(off_h, off_m),
        "temperature": temperature / 100,
        "enabled": bool(enabled),
    }


def encode_clock(now: datetime) -> list[int]:
    return [now.minute, now.hour, now.isoweekday(), now.day, now.month, now.year % 100]


def _runtime(hass: HomeAssistant, entry_id: str):
    entry = hass.config_entries.async_get_entry(entry_id)
    if entry is None or entry.domain != DOMAIN or entry.state is not ConfigEntryState.LOADED:
        raise HomeAssistantError("Die Proxon-Integration ist nicht geladen.")
    return entry.runtime_data


async def _read(runtime) -> dict[str, Any]:
    unit = runtime.device.modbus_unit
    week = await unit.read_holding_registers(WEEK_START, 7 * DAY_SIZE + 1)
    night = await unit.read_holding_registers(NIGHT_START, NIGHT_SIZE)
    limits = await unit.read_holding_registers(CO2_LIMIT, 2)
    clock = await unit.read_holding_registers(CLOCK_START, CLOCK_SIZE)
    return {
        "writable": writable_at(runtime.write_level),
        "enabled": bool(week[-1]),
        "days": decode_week(week[:-1]),
        "night": decode_night(night),
        "co2": limits[0],
        "humidity": limits[1],
        "clock": {"time": _time(clock[1], clock[0]), "weekday": clock[2], "day": clock[3], "month": clock[4]},
    }


async def _write(runtime, address: int, values: list[int]) -> None:
    """Write register by register, only those that change."""
    if not writable_at(runtime.write_level):
        raise HomeAssistantError("Dafür braucht die Anlage das Modbus-Schreibrecht 2.")
    unit = runtime.device.modbus_unit
    current = await unit.read_holding_registers(address, len(values))
    for offset, (old, new) in enumerate(zip(current, values)):
        if old != new:
            await unit.write_register(address + offset, new)


async def async_apply(runtime, change: dict[str, Any]) -> None:
    """Write the parts of ``change`` to the unit."""
    if "days" in change:
        for day, phases in change["days"].items():
            await _write(runtime, WEEK_START + int(day) * DAY_SIZE, encode_day(phases))
    if "enabled" in change:
        await _write(runtime, WEEK_ENABLED, [int(change["enabled"])])
    if night := change.get("night"):
        if "start" in night:
            await _write(runtime, NIGHT_START, _parts(night["start"]))
        if "end" in night:
            await _write(runtime, NIGHT_START + 2, _parts(night["end"]))
        if "temperature" in night:
            await _write(runtime, NIGHT_START + 4, [round(night["temperature"] * 100)])
        if "enabled" in night:
            await _write(runtime, NIGHT_START + 5, [int(night["enabled"])])
    if "co2" in change:
        await _write(runtime, CO2_LIMIT, [change["co2"]])
    if "humidity" in change:
        await _write(runtime, HUMIDITY_LIMIT, [change["humidity"]])
    if change.get("set_clock"):
        await _write(runtime, CLOCK_START, encode_clock(dt_util.now()))


# Home Assistant's command schemas let unknown keys through, also in nested dicts; a day "7" would
# then be written over the registers behind the week, so these refuse extra keys themselves.
PHASE = vol.Schema(
    {
        vol.Required("start"): TIME,
        vol.Required("end"): TIME,
        vol.Required("level"): vol.All(int, vol.Range(min=0, max=4)),
    },
    extra=vol.PREVENT_EXTRA,
)
DAYS = vol.Schema(
    {vol.In([str(d) for d in range(7)]): vol.All([PHASE], vol.Length(min=PHASES, max=PHASES))},
    extra=vol.PREVENT_EXTRA,
)
NIGHT = vol.Schema(
    {
        vol.Optional("start"): TIME,
        vol.Optional("end"): TIME,
        vol.Optional("temperature"): vol.All(vol.Coerce(float), vol.Range(min=10, max=30)),
        vol.Optional("enabled"): bool,
    },
    extra=vol.PREVENT_EXTRA,
)


@websocket_api.websocket_command(
    {vol.Required("type"): "proxon/program/get", vol.Required("entry_id"): str}
)
@websocket_api.async_response
async def _ws_get(hass: HomeAssistant, connection, msg) -> None:
    try:
        connection.send_result(msg["id"], await _read(_runtime(hass, msg["entry_id"])))
    except Exception as err:  # noqa: BLE001 - any Modbus error goes back to the page
        connection.send_error(msg["id"], "read_failed", str(err))


@websocket_api.websocket_command(
    {
        vol.Required("type"): "proxon/program/set",
        vol.Required("entry_id"): str,
        vol.Optional("enabled"): bool,
        vol.Optional("days"): DAYS,
        vol.Optional("night"): NIGHT,
        vol.Optional("co2"): vol.All(int, vol.Range(min=400, max=1500)),
        vol.Optional("humidity"): vol.All(int, vol.Range(min=0, max=100)),
        vol.Optional("set_clock"): bool,
    }
)
@websocket_api.async_response
async def _ws_set(hass: HomeAssistant, connection, msg) -> None:
    try:
        runtime = _runtime(hass, msg["entry_id"])
        await async_apply(runtime, msg)
        connection.send_result(msg["id"], await _read(runtime))
    except Exception as err:  # noqa: BLE001
        connection.send_error(msg["id"], "write_failed", str(err))


@callback
def async_register_websocket(hass: HomeAssistant) -> None:
    """Register both commands (registering again replaces them)."""
    websocket_api.async_register_command(hass, _ws_get)
    websocket_api.async_register_command(hass, _ws_set)
