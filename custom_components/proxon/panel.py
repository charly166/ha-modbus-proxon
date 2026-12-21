"""The "Proxon FWT" page in the sidebar (frontend/proxon-fwt-panel.js).

The page draws the unit live from Home Assistant's states: the air paths with
their temperatures, filters, fans and heat pump (every part opens its details
and settings), the T300 hot water tank and every room as a tile,
grouped by floor. It only changes things through the normal actions of our own
entities (climate.set_temperature, switch.turn_on, number.set_value, ...).

Entity IDs differ between installations (renamed, legacy numbered IDs), so the
page gets them resolved here by unique_id (= description key) and never guesses
them in the browser. Rooms come from the configured zones, their floor from the
zone's Home Assistant area. One page for the first config entry; it is
registered again on every setup (zones or entity IDs may have changed) and
removed when that entry unloads.
"""

from __future__ import annotations

import hashlib
from pathlib import Path
from typing import Any

from homeassistant.components import frontend, panel_custom
from homeassistant.components.http import StaticPathConfig
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import floor_registry as fr
from homeassistant.loader import async_get_integration

from .const import DOMAIN
from .coordinator import ProxonConfigEntry
from .zeitprogramm import async_register_websocket

# not "proxon"/"proxon-panel": the cloud integration proxon_control uses those, and both may be installed
PANEL_PATH = "proxon-fwt"
COMPONENT = "proxon-fwt-panel"
_FILE = Path(__file__).parent / "frontend" / f"{COMPONENT}.js"
_URL = f"/proxon_frontend/{COMPONENT}.js"
_DATA_STATIC = f"{DOMAIN}_panel_static"
_DATA_OWNER = f"{DOMAIN}_panel_owner"

# role on the page -> unique_id of the entity that provides it
CENTRAL_KEYS: dict[str, str] = {
    "frischluft": "proxon_temperatur_frischluft",
    "zuluft": "proxon_temperatur_zuluft",
    "abluft": "proxon_temperatur_abluft",
    "fortluft": "proxon_temperatur_fortluft",
    "fan_zu": "proxon_akt_drehzahl_zuluftventilator",
    "fan_ab": "proxon_akt_drehzahl_abluftventilator",
    "komp_rpm": "proxon_akt_drehzahl_kompressor",
    "vierwege": "proxon_vierwegeventil_text",
    "humidity": "proxon_luftfeuchte_wohnzimmer",
    "co2": "proxon_co2_wohnzimmer",
    "level": "proxon_luefterstufe",
    "mode": "proxon_betriebsart",
    "betrieb": "proxon_aktueller_betrieb_text",
    "stoerung": "proxon_stoerung",
    "filter": "proxon_filter_wechsel_faellig",
    "boost": "proxon_intensivlueftung",
    "boost_left": "proxon_intensivlueftung_restzeit",
    "kuehlung": "proxon_kuehlung",
    "heat_all": "proxon_heizelemente_global",
    "water": "proxon_ist_temperatur_wasser",
    "water_bottom": "proxon_ist_temperatur_wasser_unten",
    "water_target": "proxon_soll_temperatur_wasser",
    "water_pump": "proxon_kompressor_status",
    "water_heater": "proxon_heizstab_status",
    "boost_duration": "proxon_intensivlueftung_dauer",
    "filter_left": "proxon_filter_resttage",
    "filter_days": "proxon_filter_tage",
    "filter_life": "proxon_standzeit_fwt_geraetefilter",
    "fan_zu_volt": "proxon_akt_ventilator_spannung_zuluft",
    "fan_ab_volt": "proxon_akt_ventilator_spannung_abluft",
    "fan_zu_level": "proxon_lueftungsstufe_ventilator_zuluft",
    "fan_ab_level": "proxon_akt_ventilator_stufe_abluft",
    "bypass": "proxon_bypass",
    "bypass_min": "proxon_minimum_frischlufttemperatur_bypass_aus",
    "bypass_hyst": "proxon_bypasstemperatur_hysterese",
    "bypass_runtime": "proxon_bypass_laufzeit_an_aus",
    "t5": "proxon_t5_vorverdampfer",
    "t6": "proxon_t6_verdampfer",
    "t10": "proxon_t10_kondensator",
    "t11": "proxon_t11_sauggas_nach_verdampfer",
    "t12": "proxon_t12_vor_kondensator",
    "t13": "proxon_t13_kompressor",
    "p14": "proxon_p14_nd_verdampfer",
    "komp_load": "proxon_akt_leistung_kompressor",
    "power": "proxon_stromaufnahme_total",
    "energy": "proxon_energie_total",
    "water_mode": "proxon_betriebsart_t300",
    "water_rod": "proxon_heizstab",
    "water_rod_temp": "proxon_heizstab_temperatur",
    "legionella": "proxon_legionellaschutz",
    "price": "proxon_strompreis",
    "water_filter": "proxon_filterwechselintervall_t300",
    "co2_ext": "proxon_co2_extern",
    "co2_auto": "proxon_co2_regelung",
    "co2_auto_limit": "proxon_co2_regelung_schwelle",
    "co2_auto_level": "proxon_co2_regelung_stufe",
    "air_volume": "proxon_luftmenge",
    "heat_hx": "proxon_waermeleistung_tauscher",
    "heat_hp": "proxon_waermeleistung_waermepumpe",
    "heat_share": "proxon_anteil_waermetauscher",
    "cop": "proxon_cop_gesamt",
    "heat_hx_today": "proxon_waerme_tauscher_heute",
    "heat_hp_today": "proxon_waerme_waermepumpe_heute",
    "cop_today": "proxon_cop_heute",
    "heat_price": "proxon_waermepreis_heute",
    "airflow_1": "proxon_luftmenge_stufe_1",
    "airflow_2": "proxon_luftmenge_stufe_2",
    "airflow_3": "proxon_luftmenge_stufe_3",
    "airflow_4": "proxon_luftmenge_stufe_4",
    "outdoor_check": "proxon_aussenfuehler_auffaellig",
    "boost_15": "proxon_intensivlueftung_15_min",
    "boost_30": "proxon_intensivlueftung_30_min",
    "boost_45": "proxon_intensivlueftung_45_min",
}

ZONE_KEYS: dict[str, str] = {
    "climate": "proxon_climate_{slug}",
    "heat": "proxon_heizelement_{slug}",
    "heat_status": "proxon_heizelement_status_{slug}",
    "lock": "proxon_tastensperre_{slug}",
}


def panel_config(hass: HomeAssistant, entry: ProxonConfigEntry) -> dict[str, Any]:
    """Entity IDs by role and the rooms with their floor, for the page."""
    registry = er.async_get(hass)
    by_uid = {e.unique_id: e.entity_id for e in er.async_entries_for_config_entry(registry, entry.entry_id)}
    areas = ar.async_get(hass)
    floors = fr.async_get(hass)

    rooms = []
    for zone in entry.runtime_data.zones:
        area = areas.async_get_area(zone.area_id) if zone.area_id else None
        floor = floors.async_get_floor(area.floor_id) if area and area.floor_id else None
        rooms.append(
            {
                "name": zone.name,
                "kind": zone.kind,
                "floor": floor.name if floor else None,
                "level": floor.level if floor else None,
                "entities": {
                    role: eid
                    for role, key in ZONE_KEYS.items()
                    if (eid := by_uid.get(key.format(slug=zone.slug)))
                },
            }
        )
    return {
        "title": entry.title,
        "entry_id": entry.entry_id,
        "entities": {role: eid for role, key in CENTRAL_KEYS.items() if (eid := by_uid.get(key))},
        "rooms": rooms,
    }


async def async_register(hass: HomeAssistant, entry: ProxonConfigEntry) -> None:
    """Show the page in the sidebar (the first config entry owns it)."""
    owner = hass.data.get(_DATA_OWNER)
    if owner and owner != entry.entry_id and hass.config_entries.async_get_entry(owner):
        return
    if not hass.data.get(_DATA_STATIC):  # a static path can only be registered once per run
        await hass.http.async_register_static_paths([StaticPathConfig(_URL, str(_FILE), cache_headers=False)])
        hass.data[_DATA_STATIC] = True
    async_register_websocket(hass)
    version = (await async_get_integration(hass, DOMAIN)).version
    # the content fingerprint makes the browser load a changed script even without a new version
    fingerprint = await hass.async_add_executor_job(lambda: hashlib.sha256(_FILE.read_bytes()).hexdigest()[:10])
    frontend.async_remove_panel(hass, PANEL_PATH, warn_if_unknown=False)
    await panel_custom.async_register_panel(
        hass,
        frontend_url_path=PANEL_PATH,
        webcomponent_name=COMPONENT,
        sidebar_title="Proxon FWT",
        sidebar_icon="bha:heat-pump",
        module_url=f"{_URL}?v={version}-{fingerprint}",
        config={**panel_config(hass, entry), "version": version},
        require_admin=False,
    )
    hass.data[_DATA_OWNER] = entry.entry_id


def async_unregister(hass: HomeAssistant, entry: ProxonConfigEntry) -> None:
    """Remove the page when the entry that owns it unloads."""
    if hass.data.get(_DATA_OWNER) != entry.entry_id:
        return
    frontend.async_remove_panel(hass, PANEL_PATH, warn_if_unknown=False)
    hass.data.pop(_DATA_OWNER, None)
