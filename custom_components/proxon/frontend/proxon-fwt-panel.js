/*
 * The "Proxon FWT" page in the sidebar (shipped with the "HA Proxon FWT 2.0 Modbus" integration).
 *
 * A plain web component without a build step or libraries. panel.py hands over the
 * entity IDs by role (resolved from their unique_ids) and the rooms with their floor;
 * every value is read live from `hass`, every change goes through the normal action
 * of the entity (climate.set_temperature, switch.toggle, number.set_value, ...).
 *
 * The DOM is built once and then only updated in place, so presses, hover and the
 * running animations survive the frequent state updates.
 */
(() => {
  const SEND_DELAY_MS = 600; // collect further -/+ presses before writing the register
  const PENDING_MAX_MS = 15000; // stop showing the local value if the state never follows
  const TANK_LITERS = 300; // T300
  const SHOWER_TEMP = 40; // °C at the shower head
  const SHOWER_FLOW = 8; // l/min
  const COLD_WATER = 10; // °C mixed in at the shower

  const VENT_CONTROLS = [["level", "Lüftungsstufe"], ["mode", "Betriebsart"], ["boost", "Intensivlüftung"]];
  const AIR_VALUES = [["abluft", "Abluft"], ["frischluft", "Frischluft"], ["t12", "Vor dem Verflüssiger (T12)"], ["zuluft", "Zuluft"], ["fortluft", "Fortluft"]];

  // detail sheets: what a part does, its values [role, label] and what can be set there
  const TOPICS = {
    unit: {
      title: "Lüftung",
      info: "Lüftungsstufe und Betriebsart der Anlage.",
      controls: [...VENT_CONTROLS, ["boost_duration", "Dauer Intensivlüftung"], ["kuehlung", "Kühlung"]],
      values: [["betrieb", "Aktueller Betrieb"], ["boost_left", "Restzeit Intensivlüftung"]],
    },
    air: {
      title: "Luftwege",
      info: "Abluft kommt aus den Räumen und verlässt das Haus als Fortluft. Frischluft von außen wird erwärmt und als Zuluft in die Räume geblasen.",
      values: [...AIR_VALUES, ["humidity", "Luftfeuchte"], ["co2", "CO₂"]],
    },
    filter: {
      title: "Gerätefilter",
      info: "Die Filter halten Staub von Wärmetauscher und Räumen fern. Standzeit und Nutzzeit stammen aus der Anlage.",
      values: [["filter_left", "Restlaufzeit"], ["filter_days", "Seit dem letzten Wechsel"], ["filter_life", "Standzeit"]],
    },
    fan_ab: {
      title: "Abluftventilator",
      info: "Saugt die verbrauchte Luft aus den Räumen.",
      controls: VENT_CONTROLS,
      values: [["fan_ab", "Drehzahl"], ["fan_ab_volt", "Spannung"], ["fan_ab_level", "Aktuelle Stufe"]],
    },
    fan_zu: {
      title: "Zuluftventilator",
      info: "Holt die Frischluft von außen und bläst sie in die Räume.",
      controls: VENT_CONTROLS,
      values: [["fan_zu", "Drehzahl"], ["fan_zu_volt", "Spannung"], ["fan_zu_level", "Aktuelle Stufe"]],
    },
    hx: {
      title: "Wärmetauscher",
      info: "Die Abluft gibt ihre Wärme an die Frischluft ab, ohne dass sich die Luftströme mischen. Der Anteil ist aus den Temperaturen berechnet.",
      values: [["recovery", "Wärmerückgewinnung"], ...AIR_VALUES],
    },
    bypass: {
      title: "Bypass",
      info: "Bei offenem Bypass strömt die Frischluft am Wärmetauscher vorbei, zum Beispiel zum Kühlen in Sommernächten.",
      controls: [
        ["bypass_min", "Min. Frischlufttemperatur"],
        ["bypass_hyst", "Hysterese"],
        ["bypass_runtime", "Laufzeit der Klappe"],
      ],
      values: [["bypass", "Zustand"], ["frischluft", "Frischluft"], ["abluft", "Abluft"]],
    },
    condenser: {
      title: "Verflüssiger",
      info: "Hier gibt die Wärmepumpe ihre Wärme an die Zuluft ab (im Kühlbetrieb umgekehrt).",
      values: [["t10", "Verflüssiger (T10)"], ["t12", "Luft davor (T12)"], ["zuluft", "Zuluft danach"], ["vierwege", "4-Wegeventil"]],
    },
    evaporator: {
      title: "Verdampfer",
      info: "Hier holt die Wärmepumpe Restwärme aus der Fortluft (im Kühlbetrieb umgekehrt).",
      values: [["t5", "Vor dem Verdampfer (T5)"], ["t6", "Verdampfer (T6)"], ["t11", "Sauggas danach (T11)"], ["p14", "Niederdruck (P14)"], ["fortluft", "Fortluft"]],
    },
    compressor: {
      title: "Wärmepumpe",
      info: "Der Kompressor treibt den Kältekreis an und läuft nur, wenn geheizt oder gekühlt wird.",
      controls: [["kuehlung", "Kühlung"]],
      values: [["komp_rpm", "Drehzahl"], ["komp_load", "Leistung Kompressor"], ["t13", "Verdichtertemperatur (T13)"], ["power", "Stromaufnahme"], ["energy", "Energieverbrauch"], ["vierwege", "4-Wegeventil"]],
    },
    water: {
      title: "Warmwasser (T300)",
      info: "Der Ladezustand ist der Mittelwert beider Fühler zwischen Kaltwasser (10 °C) und Solltemperatur.",
      controls: [
        ["water_target", "Solltemperatur"],
        ["water_mode", "Betriebsart"],
        ["water_rod", "Heizstab"],
        ["water_rod_temp", "Heizstab-Temperatur"],
        ["legionella", "Legionellenschutz"],
      ],
      values: [["water", "Speicher Mitte"], ["water_bottom", "Speicher unten"], ["charge", "Ladezustand"]],
    },
  };

  const CSS = `
    :host {
      --bg: #eef1f5; --text: #1b1f24; --muted: #5d6670; --glass: rgba(255,255,255,.58);
      --glass-hi: rgba(255,255,255,.85); --line: rgba(20,30,40,.10); --chip: rgba(255,255,255,.62);
      --btn: rgba(20,30,40,.07); --btn-hover: rgba(20,30,40,.13); --duct-dash: rgba(255,255,255,.9);
      --hx: rgba(255,255,255,.35); --warm: #f2994a; --hot: #e5533d; --cool: #5b9bd5; --ok: #2fb67c; --bad: #e5533d;
      --shadow: 0 10px 30px rgba(30,40,60,.10);
      display: block; min-height: 100vh; color: var(--text); background: var(--bg);
      font-family: var(--paper-font-body1_-_font-family, Roboto, "Segoe UI", system-ui, sans-serif);
      position: relative; overflow-x: hidden;
    }
    :host([dark]) {
      --bg: #0e1116; --text: #eef1f5; --muted: #9aa4ae; --glass: rgba(40,46,56,.55);
      --glass-hi: rgba(70,78,90,.55); --line: rgba(255,255,255,.10); --chip: rgba(40,46,56,.7);
      --btn: rgba(255,255,255,.08); --btn-hover: rgba(255,255,255,.16); --duct-dash: rgba(255,255,255,.85);
      --hx: rgba(255,255,255,.07); --shadow: 0 10px 30px rgba(0,0,0,.35);
    }
    .backdrop { position: fixed; inset: 0; pointer-events: none; z-index: 0;
      background:
        radial-gradient(40vw 40vw at 0% 30%, rgba(242,153,74,.28), transparent 70%),
        radial-gradient(35vw 35vw at 15% 100%, rgba(47,182,124,.18), transparent 70%),
        radial-gradient(45vw 45vw at 100% 85%, rgba(91,155,213,.30), transparent 70%); }
    .page { position: relative; z-index: 1; max-width: 1200px; margin: 0 auto; padding: 16px 24px 40px; box-sizing: border-box; }
    header { display: flex; align-items: center; gap: 8px; min-height: 56px; }
    header h1 { font-size: 24px; font-weight: 700; margin: 0; letter-spacing: -.01em; }
    .menu { display: none; }
    :host([narrow]) .menu { display: block; margin-left: -12px; }
    .chips { display: flex; flex-wrap: wrap; gap: 8px; margin: 6px 0 18px; }
    .chip { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 999px;
      background: var(--chip); border: 1px solid var(--line); font-size: 13px; backdrop-filter: blur(16px);
      -webkit-backdrop-filter: blur(16px); white-space: nowrap; }
    .chip .k { color: var(--muted); }
    .chip b { font-weight: 600; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--ok); }
    .chip.bad .dot { background: var(--bad); }
    .chip.hidden { display: none; }
    .grid { display: grid; grid-template-columns: minmax(0, 1.45fr) minmax(0, 1fr); gap: 20px; }
    @media (max-width: 900px) { .grid { grid-template-columns: minmax(0, 1fr); } }
    .card { position: relative; border-radius: 28px; padding: 18px 20px; box-sizing: border-box;
      background: linear-gradient(180deg, var(--glass-hi), var(--glass) 30%);
      border: 1px solid var(--line); box-shadow: var(--shadow);
      backdrop-filter: blur(24px) saturate(1.4); -webkit-backdrop-filter: blur(24px) saturate(1.4); }
    .card-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 12px; }
    .label { font-size: 12px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); }
    .sub { font-size: 12px; color: var(--muted); margin-top: 6px; }
    .tap { cursor: pointer; }
    .tap:hover { color: var(--text); }
    .toggle-pill { display: inline-flex; align-items: center; gap: 10px; padding: 6px 8px 6px 14px; border-radius: 999px;
      border: 1px solid var(--line); background: var(--chip); font-size: 13px; font-weight: 600; }
    .switch { position: relative; width: 46px; height: 28px; border-radius: 999px; background: var(--btn-hover);
      border: none; padding: 0; cursor: pointer; transition: background .2s; flex: none; }
    .switch::after { content: ""; position: absolute; top: 3px; left: 3px; width: 22px; height: 22px; border-radius: 50%;
      background: #fff; box-shadow: 0 1px 3px rgba(0,0,0,.3); transition: transform .25s cubic-bezier(.3,1.4,.5,1); }
    .switch.on { background: var(--ok); }
    .switch.on::after { transform: translateX(18px); }
    .switch[disabled] { cursor: default; opacity: .6; }
    svg.schema { width: 100%; max-width: 540px; height: auto; display: block; margin: 6px auto 10px; overflow: visible; }
    svg text { font-family: inherit; }
    svg .t-label { font-size: 11px; font-weight: 700; letter-spacing: .08em; fill: var(--muted); }
    svg .t-val { font-size: 22px; font-weight: 700; fill: var(--text); }
    svg .t-dev { fill: #2a313b; }
    svg .t-disp { fill: #e9eef4; font-weight: 700; }
    svg .t-in { fill: #aab4c0; font-size: 12.5px; }
    svg .t-inv { fill: #e9eef4; font-size: 13px; font-weight: 600; }
    .hit { cursor: pointer; outline: none; }
    .hit:hover, .hit:focus-visible { filter: brightness(1.25) drop-shadow(0 0 5px rgba(255,255,255,.45)); }
    .blades { transform-box: fill-box; transform-origin: center; animation: spin var(--spin, 1.2s) linear infinite; }
    .still .blades { animation: none; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .dash { stroke: rgba(255,255,255,.9); stroke-width: 3; stroke-linecap: round; stroke-dasharray: 2 12; fill: none;
      animation: flow var(--flow, 1.6s) linear infinite; }
    .still .dash { animation: none; }
    @keyframes flow { to { stroke-dashoffset: -28; } }
    @media (prefers-reduced-motion: reduce) { .dash, .blades { animation: none; } }
    .pills { display: flex; flex-wrap: wrap; gap: 8px; }
    .pill { padding: 6px 12px; border-radius: 999px; border: 1px solid var(--line); background: var(--chip); font-size: 13px;
      color: var(--text); font-family: inherit; cursor: pointer; }
    .pill:hover { background: var(--btn-hover); }
    .pill .k { color: var(--muted); }
    .pill b { font-weight: 600; }
    .pill.hidden { display: none; }
    .badge { display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border-radius: 999px; font-size: 12px;
      font-weight: 600; background: rgba(242,153,74,.18); color: var(--text); }
    .badge.hidden { display: none; }
    .water { display: flex; gap: 24px; align-items: center; margin: 16px 0 12px; }
    svg.tank { flex: none; width: 112px; height: auto; }
    .facts { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
    .big { font-size: 30px; font-weight: 700; letter-spacing: -.01em; line-height: 1.1; }
    .facts .sub { margin-top: 2px; font-size: 13px; }
    .row { display: flex; align-items: center; justify-content: space-between; gap: 12px; border-top: 1px solid var(--line);
      padding-top: 12px; margin-top: 4px; }
    .row .k { color: var(--muted); font-size: 14px; }
    .stepper { display: inline-flex; align-items: center; gap: 10px; }
    .stepper .val { min-width: 3.2em; text-align: center; font-size: 20px; font-weight: 700; }
    .stepper .val.sent { opacity: .6; }
    .round { width: 40px; height: 40px; border-radius: 50%; border: none; background: var(--btn); color: var(--text);
      font-size: 22px; line-height: 1; cursor: pointer; display: inline-flex; align-items: center; justify-content: center;
      transition: background .15s, transform .1s; padding: 0; }
    .round:hover { background: var(--btn-hover); }
    .round:active { transform: scale(.92); }
    .round[disabled] { opacity: .35; cursor: default; }
    .wide { margin-top: 20px; display: flex; align-items: center; gap: 14px; padding: 14px 20px; }
    .wide .txt { flex: 1; min-width: 0; }
    .wide .t { font-weight: 600; font-size: 15px; }
    .ico { width: 36px; height: 36px; border-radius: 12px; display: inline-flex; align-items: center; justify-content: center;
      background: rgba(229,83,61,.16); color: var(--hot); flex: none; --mdc-icon-size: 20px; }
    h2 { font-size: 17px; font-weight: 700; margin: 26px 0 12px; }
    .rooms { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 14px;
      --ha-card-background: transparent; --ha-card-border-width: 0; --ha-card-box-shadow: none; }
    .rc { border-radius: 24px; overflow: hidden; border: 1px solid var(--line); box-shadow: var(--shadow);
      background: linear-gradient(180deg, var(--glass-hi), var(--glass) 30%);
      backdrop-filter: blur(24px) saturate(1.4); -webkit-backdrop-filter: blur(24px) saturate(1.4); }
    .unavailable { opacity: .45; }
    .sheet-wrap { position: fixed; inset: 0; z-index: 10; display: none; align-items: center; justify-content: center;
      background: rgba(0,0,0,.35); padding: 16px; }
    .sheet-wrap.open { display: flex; }
    .sheet { width: min(440px, 100%); max-height: 90vh; overflow: auto; background: #fff; }
    :host([dark]) .sheet { background: #1b212b; }
    @media (max-width: 500px) { .page { padding: 12px 12px 32px; } #unit { padding: 14px 10px; } }
    .sheet h3 { margin: 0 0 4px; font-size: 18px; }
    .seg { display: flex; flex-wrap: wrap; gap: 8px; margin: 10px 0 18px; }
    .seg button { flex: 1 1 auto; min-width: 48px; padding: 10px 14px; border-radius: 14px; border: 1px solid var(--line);
      background: var(--btn); color: var(--text); font-size: 15px; font-weight: 600; cursor: pointer; }
    .seg button.on { background: var(--ok); color: #fff; border-color: transparent; }
    .seg button[disabled] { opacity: .4; cursor: default; }
    .close { float: right; }
    .info { font-size: 13px; color: var(--muted); line-height: 1.45; margin: 6px 0 12px; }
    .vrow { display: flex; width: 100%; justify-content: space-between; gap: 12px; padding: 10px 0; border: none;
      border-top: 1px solid var(--line); background: none; color: var(--text); font: inherit; font-size: 14px; text-align: left; }
    button.vrow { cursor: pointer; }
    .vrow .k { color: var(--muted); }
    .vrow b { white-space: nowrap; }
    .ctl { border-top: 1px solid var(--line); padding: 10px 0; display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .ctl.block { display: block; }
    .ctl.block .seg { margin: 8px 0 0; }
    .ctl .k { font-size: 14px; }
    .hidden { display: none !important; }
    svg.tank { cursor: pointer; }
    footer { margin-top: 28px; text-align: center; font-size: 11px; color: var(--muted); }
  `;

  const esc = (v) =>
    String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const num = (state) => {
    if (!state || state.state === "unavailable" || state.state === "unknown") return null;
    const v = Number(state.state);
    return Number.isFinite(v) ? v : null;
  };

  // warm orange, cold blue, in between mixed; lo/hi: the range from fully cold to fully warm
  const tempColor = (t, lo = 5, hi = 25) => {
    if (t === null) return "#8a94a0";
    const k = Math.min(Math.max((t - lo) / (hi - lo), 0), 1);
    const a = [91, 155, 213], b = [242, 153, 74];
    return `rgb(${a.map((x, i) => Math.round(x + (b[i] - x) * k)).join(",")})`;
  };

  class ProxonFwtPanel extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: "open" });
      this._pending = {}; // key -> {value, timer, until, sent}
      this._built = false;
    }

    set panel(panel) {
      this._cfg = (panel && panel.config) || {};
      this._built = false;
      this._render();
    }

    set narrow(narrow) {
      this._narrow = narrow;
      this.toggleAttribute("narrow", !!narrow);
      if (this._menu) this._menu.narrow = narrow;
    }

    set hass(hass) {
      this._hass = hass;
      this.toggleAttribute("dark", !!(hass.themes && hass.themes.darkMode));
      if (this._menu) this._menu.hass = hass;
      this._render();
    }

    disconnectedCallback() {
      Object.values(this._pending).forEach((p) => clearTimeout(p.timer));
      this._pending = {};
    }

    // ---- helpers ---------------------------------------------------------------------------
    _id(role) {
      return (this._cfg.entities || {})[role];
    }
    _st(entityId) {
      return entityId ? this._hass.states[entityId] : undefined;
    }
    _role(role) {
      return this._st(this._id(role));
    }
    _fmt(value, digits = 1) {
      if (value === null || value === undefined) return "–";
      const lang = (this._hass.locale && this._hass.locale.language) || this._hass.language || "de";
      return Number(value).toLocaleString(lang, { minimumFractionDigits: digits, maximumFractionDigits: digits });
    }
    _deg(value, digits = 1) {
      return value === null ? "–" : `${this._fmt(value, digits)}°`;
    }
    _stateText(stateObj, state) {
      if (!stateObj) return "–";
      if (this._hass.formatEntityState) return this._hass.formatEntityState(stateObj, state);
      return state ?? stateObj.state;
    }
    _call(domain, service, data) {
      return this._hass.callService(domain, service, data).catch((err) => {
        // eslint-disable-next-line no-console
        console.error("Proxon:", err);
        alert(`Proxon: ${err && err.message ? err.message : err}`);
      });
    }
    _$(sel) {
      return this.shadowRoot.querySelector(sel);
    }
    _set(sel, text) {
      const el = this._$(sel);
      if (el && el.textContent !== text) el.textContent = text;
    }

    // value chosen with -/+ but not yet written / not yet confirmed by the state
    _pendingValue(key, current) {
      const p = this._pending[key];
      if (!p) return { value: current, sent: false };
      if ((p.sent && current === p.value) || Date.now() > p.until) {
        delete this._pending[key];
        return { value: current, sent: false };
      }
      return { value: p.value, sent: p.sent };
    }
    _step(key, current, delta, min, max, send) {
      const base = this._pending[key] ? this._pending[key].value : current;
      if (base === null) return;
      const value = Math.round(Math.min(Math.max(base + delta, min), max) * 10) / 10;
      const p = this._pending[key] || {};
      clearTimeout(p.timer);
      this._pending[key] = {
        value,
        sent: false,
        until: Date.now() + PENDING_MAX_MS,
        timer: setTimeout(() => {
          const q = this._pending[key];
          if (!q) return;
          q.sent = true;
          q.until = Date.now() + PENDING_MAX_MS;
          send(value);
          this._update();
        }, SEND_DELAY_MS),
      };
      this._update();
    }

    // ---- building ----------------------------------------------------------------------------
    _render() {
      if (!this._hass || !this._cfg) return;
      if (!this._built) this._build();
      this._update();
    }

    _floors() {
      const groups = new Map();
      (this._cfg.rooms || []).forEach((room, i) => {
        const key = room.floor || "";
        if (!groups.has(key)) groups.set(key, { name: room.floor || "Räume", level: room.level, rooms: [] });
        groups.get(key).rooms.push({ ...room, i });
      });
      // ground floor first, then upwards, then the basement levels, rooms without a floor last
      const order = (g) => (g.level === null || g.level === undefined ? 1000 : g.level >= 0 ? g.level : 100 - g.level);
      return [...groups.values()].sort((a, b) => order(a) - order(b));
    }

    _build() {
      this._built = true;
      const floors = this._floors();
      const roomTile = (r) => `<div class="rc" data-room="${r.i}"></div>`;

      this.shadowRoot.innerHTML = `
        <style>${CSS}</style>
        <div class="backdrop"></div>
        <div class="page">
          <header><ha-menu-button class="menu"></ha-menu-button><h1>Zuhause</h1></header>
          <div class="chips">
            <span class="chip" id="c-out"><span class="k">Außen</span><b>–</b></span>
            <span class="chip" id="c-op"><span class="k">Betrieb</span><b>–</b></span>
            <span class="chip" id="c-state"><span class="dot"></span><b>–</b></span>
            <span class="chip hidden" id="c-boost"><span class="k">Intensivlüftung</span><b>–</b></span>
            <span class="chip hidden" id="c-cool"><span class="k">Kühlung</span><b>freigegeben</b></span>
          </div>
          <div class="grid">
            <div class="card" id="unit">
              <div class="card-head">
                <div><div class="label">Lüftungsanlage</div>
                  <div class="sub tap" id="u-level">–</div></div>
                <span class="toggle-pill">Intensivlüftung <button class="switch" id="u-boost" aria-label="Intensivlüftung"></button></span>
              </div>
              ${this._schema()}
              <div class="pills">
                ${[
                  ["p-hp", "compressor", ""],
                  ["p-comp", "compressor", "Kompressor"],
                  ["p-t13", "compressor", "Verdichter"],
                  ["p-p14", "evaporator", "Sauggas"],
                  ["p-power", "compressor", "Leistung"],
                  ["p-bypass", "bypass", "Bypass"],
                  ["p-filter", "filter", "Filter"],
                  ["p-wrg", "hx", "Wärmerückgewinnung"],
                  ["p-hum", "air", "Feuchte"],
                  ["p-co2", "air", "CO₂"],
                ]
                  .map(([id, topic, k]) => `<button class="pill hidden" id="${id}" data-topic="${topic}">${k ? `<span class="k">${k}</span> ` : ""}<b>–</b></button>`)
                  .join("")}
              </div>
            </div>
            <div class="card" id="water">
              <div class="card-head"><div><div class="label">Warmwasser</div><div class="sub tap" data-topic="water">antippen zum Einstellen</div></div>
                <span class="badge hidden" id="w-badge"><ha-icon icon="mdi:fire" style="--mdc-icon-size:14px"></ha-icon><span>–</span></span></div>
              <div class="water">
                ${this._tank()}
                <div class="facts">
                  <div><div class="big" id="w-liters">–</div><div class="sub" id="w-liters-sub">warm genug zum Duschen</div></div>
                  <div><div class="big" id="w-minutes">–</div><div class="sub">Duschen bei ${SHOWER_TEMP} °C (geschätzt)</div></div>
                  <div><div class="big" id="w-charge">–</div><div class="sub">Ladezustand</div></div>
                </div>
              </div>
              <div class="row"><span class="k">Soll</span>
                <span class="stepper"><button class="round" id="w-minus" aria-label="kälter">−</button>
                  <span class="val" id="w-target">–</span>
                  <button class="round" id="w-plus" aria-label="wärmer">+</button></span></div>
            </div>
          </div>
          <div class="card wide" id="heat-all">
            <span class="ico"><ha-icon icon="mdi:radiator"></ha-icon></span>
            <div class="txt"><div class="t">Wärmeelemente aller Räume</div><div class="sub" id="h-count">–</div></div>
            <button class="switch" id="h-switch" aria-label="Wärmeelemente aller Räume"></button>
          </div>
          ${floors
            .map((f) => `<h2>${esc(f.name)}</h2><div class="rooms">${f.rooms.map(roomTile).join("")}</div>`)
            .join("")}
          <footer>${esc(this._cfg.title || "Proxon")} · ${esc(this._cfg.version || "")}</footer>
        </div>
        <div class="sheet-wrap" id="sheet">
          <div class="card sheet">
            <button class="round close" id="s-close" aria-label="Schließen">×</button>
            <h3 id="s-title"></h3>
            <div class="info" id="s-info"></div>
            <div id="s-body"></div>
          </div>
        </div>`;

      this._mountRoomCards();
      this._menu = this._$("ha-menu-button");
      this._menu.hass = this._hass;
      this._menu.narrow = this._narrow;
      this._wire();
    }

    // the room tiles are the integration's own Lovelace card (custom:proxon-room-card, loaded with the integration)
    _mountRoomCards() {
      this._cards = [];
      const mount = () => {
        this.shadowRoot.querySelectorAll(".rc").forEach((slot) => {
          const room = this._cfg.rooms[Number(slot.dataset.room)];
          if (!room.entities.climate) return;
          const card = document.createElement("proxon-room-card");
          card.setConfig({ entity: room.entities.climate, name: room.name });
          card.hass = this._hass;
          slot.appendChild(card);
          this._cards.push(card);
        });
      };
      if (customElements.get("proxon-room-card")) mount();
      else customElements.whenDefined("proxon-room-card").then(mount);
    }

    _schema() {
      // our own cutaway drawing of the FWT unit (no manufacturer images): the two inlets come in at the top, cross in
      // the heat exchanger and leave at the bottom, each after its coil of the heat pump. Every path is drawn in the
      // direction the air flows, so the dashes run the right way. Parts with data-topic open their detail sheet.
      const paths = {
        ab: "M100 48 V186 C100 214 130 205 160 220 L190 235",
        fr: "M340 48 V186 C340 214 310 205 280 220 L250 235",
        hxab: "M150 215 L290 285",
        hxfr: "M290 215 L150 285",
        fo: "M250 265 L280 280 C310 295 340 286 340 318 V468",
        zu: "M190 265 L160 280 C130 295 100 286 100 318 V376",
        zu2: "M100 376 V468",
      };
      const streams = [
        "M100 48 V186 C100 214 130 205 160 220 L280 280 C310 295 340 286 340 318 V468",
        "M340 48 V186 C340 214 310 205 280 220 L160 280 C130 295 100 286 100 318 V468",
      ];
      const duct = (id) => `
        <path d="${paths[id]}" fill="none" stroke="#8a94a0" stroke-width="24" id="d-${id}"/>`;
      const air = (id, topic, label, x, y) => `
        <g class="hit" data-topic="${topic}" tabindex="0" role="button" aria-label="${label}">
          <text x="${x}" y="${y}" text-anchor="middle" class="t-label">${label}</text>
          <text x="${x}" y="${y + 24}" text-anchor="middle" class="t-val" id="t-${id}">–</text>
        </g>`;
      const filter = (x) => `
        <g class="hit" data-topic="filter" tabindex="0" role="button" aria-label="Filter">
          <rect x="${x - 20}" y="92" width="40" height="16" rx="4" fill="#3a434f" stroke="#aab4c0"/>
          <path d="M${x - 14} 106 l8 -12 M${x - 4} 106 l8 -12 M${x + 6} 106 l8 -12" stroke="#aab4c0" stroke-width="1.5" id="fl-${x}"/>
          <text x="${x + (x < 220 ? -26 : 26)}" y="104" text-anchor="${x < 220 ? "end" : "start"}" class="t-in">Filter</text>
        </g>`;
      const fan = (id, x) => `
        <g class="hit" data-topic="fan_${id}" tabindex="0" role="button" aria-label="Ventilator">
          <circle cx="${x}" cy="148" r="22" fill="#2a313b" stroke="#aab4c0" stroke-width="1.5"/>
          <g class="blades">
            <circle cx="${x}" cy="148" r="18" fill="none"/>
            ${[0, 90, 180, 270].map((a) => `<ellipse cx="${x}" cy="138" rx="6" ry="9" fill="#cfd6de" transform="rotate(${a} ${x} 148)"/>`).join("")}
            <circle cx="${x}" cy="148" r="4" fill="#2a313b"/>
          </g>
          <text x="${x + (x < 220 ? 28 : -28)}" y="152" text-anchor="${x < 220 ? "start" : "end"}" class="t-inv" id="rpm-${id}"></text>
        </g>`;
      const coil = (id, x, label) => `
        <g class="hit" data-topic="${id === "con" ? "condenser" : "evaporator"}" tabindex="0" role="button" aria-label="${label}">
          <rect x="${x - 20}" y="350" width="40" height="52" rx="8" fill="#1d232c" stroke="#8a94a0" stroke-width="2" id="coil-${id}"/>
          <path d="M${x - 9} 358 l18 8 l-18 8 l18 8 l-18 8 l18 8" fill="none" stroke="#8a94a0" stroke-width="2.5" id="coil-${id}-p"/>
          <text x="${x + (x < 220 ? 28 : -28)}" y="372" text-anchor="${x < 220 ? "start" : "end"}" class="t-inv">${label}</text>
          <text x="${x + (x < 220 ? 28 : -28)}" y="388" text-anchor="${x < 220 ? "start" : "end"}" class="t-in" id="coil-${id}-t"></text>
        </g>`;
      return `
        <svg class="schema" viewBox="0 0 440 522" id="schema">
          <defs>
            <linearGradient id="dvBody" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stop-color="#f4f6f8"/><stop offset="1" stop-color="#c3cad2"/></linearGradient>
            ${["ab", "fr"]
              .map(
                (id) => `<linearGradient id="g-${id}" gradientUnits="userSpaceOnUse" x1="${id === "ab" ? 177 : 263}" y1="0" x2="${id === "ab" ? 263 : 177}" y2="0">
              <stop offset="0" id="g-${id}0" stop-color="#8a94a0"/><stop offset="1" id="g-${id}1" stop-color="#8a94a0"/></linearGradient>`
              )
              .join("")}
            <clipPath id="hxClip"><polygon points="220,188 286,250 220,312 154,250"/></clipPath>
          </defs>
          <rect x="24" y="60" width="392" height="400" rx="24" fill="url(#dvBody)" stroke="rgba(0,0,0,.18)"/>
          <rect x="34" y="70" width="372" height="372" rx="16" fill="#1d232c"/>
          <path d="M116 402 V420 H202 M238 420 H324 V402" fill="none" stroke="#8a94a0" stroke-width="2" stroke-dasharray="4 4"/>
          ${["ab", "fr", "fo", "zu", "zu2"].map(duct).join("")}
          <g class="hit" data-topic="hx" tabindex="0" role="button" aria-label="Wärmetauscher">
            <polygon points="220,188 286,250 220,312 154,250" fill="#2a313b"/>
            <g clip-path="url(#hxClip)">
              ${["hxfr", "hxab"]
                .map((id) => `<path d="${paths[id]}" fill="none" stroke="url(#g-${id.slice(2)})" stroke-width="24"/>`)
                .join("")}
            </g>
            <polygon points="220,188 286,250 220,312 154,250" fill="none" stroke="#aab4c0" stroke-width="1.5"/>
            <text x="220" y="334" text-anchor="middle" class="t-inv">Wärmetauscher</text>
            <text x="220" y="350" text-anchor="middle" class="t-in" id="hx-eta"></text>
          </g>
          <g style="pointer-events:none">${streams.map((d) => `<path class="dash" d="${d}"/>`).join("")}</g>
          ${filter(100)}${filter(340)}
          ${fan("ab", 100)}${fan("zu", 340)}
          <g class="hit" data-topic="unit" tabindex="0" role="button" aria-label="Lüftung einstellen">
            <rect x="143" y="80" width="154" height="52" rx="10" fill="#0e1116" stroke="#aab4c0"/>
            <circle cx="285" cy="91" r="4" id="dv-led" fill="#8a94a0"/>
            <text x="220" y="105" text-anchor="middle" class="t-disp" style="font-size:17px" id="dv-level">–</text>
            <text x="220" y="123" text-anchor="middle" class="t-in" id="dv-mode"></text>
          </g>
          <g class="hit" data-topic="bypass" tabindex="0" role="button" aria-label="Bypass">
            <rect x="180" y="162" width="80" height="20" rx="10" fill="#2a313b" stroke="#8a94a0" id="bp"/>
            <text x="220" y="176" text-anchor="middle" class="t-in" id="bp-t">Bypass</text>
          </g>
          <g class="hit" data-topic="air" tabindex="0" role="button" aria-label="Luft vor dem Verflüssiger">
            <rect x="75" y="306" width="50" height="22" rx="11" fill="#0e1116" stroke="#8a94a0" id="mid-box"/>
            <text x="100" y="321" text-anchor="middle" class="t-inv" id="mid-t"></text>
          </g>
          ${coil("con", 100, "Verflüssiger")}${coil("eva", 340, "Verdampfer")}
          <g class="hit" data-topic="compressor" tabindex="0" role="button" aria-label="Kompressor">
            <circle cx="220" cy="414" r="18" fill="#2a313b" stroke="#8a94a0" stroke-width="2" id="hp"/>
            <circle cx="220" cy="414" r="6" fill="#8a94a0" id="hp-dot"/>
            <text x="220" y="454" text-anchor="middle" class="t-dev" style="font-size:11px;font-weight:600" id="hp-t"></text>
          </g>
          ${air("ab", "air", "ABLUFT", 100, 14)}${air("fr", "air", "FRISCHLUFT", 340, 14)}
          ${air("zu", "air", "ZULUFT", 100, 486)}${air("fo", "air", "FORTLUFT", 340, 486)}
        </svg>`;
    }

    _tank() {
      // the T300 tank: water column coloured from the middle to the bottom sensor's temperature
      return `
        <svg class="tank" viewBox="0 0 120 290" aria-hidden="true">
          <defs>
            <linearGradient id="tkBody" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stop-color="#a9b1ba"/><stop offset=".45" stop-color="#eef1f4"/><stop offset="1" stop-color="#959ea8"/></linearGradient>
            <linearGradient id="tkWater" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" id="tkW0" stop-color="#8a94a0"/><stop offset="1" id="tkW1" stop-color="#8a94a0"/></linearGradient>
          </defs>
          <rect x="2" y="2" width="116" height="280" rx="34" fill="url(#tkBody)" stroke="rgba(0,0,0,.18)"/>
          <rect x="2" y="2" width="116" height="30" rx="15" fill="#2a313b"/>
          <text x="60" y="22" text-anchor="middle" class="t-disp" style="font-size:10px">${TANK_LITERS} l</text>
          <text x="60" y="56" text-anchor="middle" class="t-dev" style="font-size:13px;font-weight:700" id="w-mid">–</text>
          <rect x="46" y="64" width="28" height="170" rx="14" fill="rgba(0,0,0,.12)"/>
          <rect x="49" y="67" width="22" height="164" rx="11" fill="url(#tkWater)"/>
          <text x="60" y="254" text-anchor="middle" class="t-dev" style="font-size:13px;font-weight:700" id="w-bot">–</text>
          <text x="60" y="272" text-anchor="middle" class="t-dev" style="font-size:10px;font-weight:700;letter-spacing:.08em">T300</text>
        </svg>`;
    }

    _wire() {
      const root = this.shadowRoot;
      root.getElementById("u-boost").addEventListener("click", () => {
        const id = this._id("boost");
        if (id) this._call("switch", "toggle", { entity_id: id });
      });
      root.getElementById("u-level").addEventListener("click", () => this._openSheet("unit"));
      const topicOf = (e) => e.composedPath().find((el) => el.dataset && el.dataset.topic);
      const page = root.querySelector(".page");
      page.addEventListener("click", (e) => {
        const el = topicOf(e);
        if (el) this._openSheet(el.dataset.topic);
      });
      page.addEventListener("keydown", (e) => {
        const el = (e.key === "Enter" || e.key === " ") && topicOf(e);
        if (el && el.tagName.toLowerCase() === "g") {
          e.preventDefault();
          this._openSheet(el.dataset.topic);
        }
      });
      root.querySelector("svg.tank").addEventListener("click", () => this._openSheet("water"));
      root.getElementById("s-close").addEventListener("click", () => this._closeSheet());
      root.getElementById("sheet").addEventListener("click", (e) => {
        if (e.target.id === "sheet") this._closeSheet();
      });
      root.getElementById("h-switch").addEventListener("click", () => {
        const id = this._id("heat_all");
        if (id && id.startsWith("switch.")) this._call("switch", "toggle", { entity_id: id });
      });

      root.getElementById("w-minus").addEventListener("click", () => this._stepNumber("water_target", -1));
      root.getElementById("w-plus").addEventListener("click", () => this._stepNumber("water_target", 1));
    }

    _stepNumber(role, direction) {
      const id = this._id(role);
      const s = this._st(id);
      if (!s) return;
      const a = s.attributes;
      this._step(role, num(s), direction * (a.step || 1), a.min ?? 0, a.max ?? 100, (v) =>
        this._call("number", "set_value", { entity_id: id, value: v })
      );
    }

    // a value row per role (opens Home Assistant's own dialog with the history), then the controls; the control
    // follows the entity's domain, so a read-only variant of a switch (write permission) is shown as a value
    _openSheet(topic) {
      const def = TOPICS[topic];
      if (!def) return;
      this._sheetOpen = true;
      this._topic = def;
      this._set("#s-title", def.title);
      this._set("#s-info", def.info);
      const body = this._$("#s-body");
      const values = [...(def.values || [])];
      const controls = [];
      (def.controls || []).forEach(([role, label]) => {
        const domain = (this._id(role) || "").split(".")[0];
        if (["number", "select", "switch"].includes(domain)) controls.push([role, label, domain]);
        else if (domain) values.push([role, label]);
      });
      const valueRow = ([role, label]) =>
        `<button class="vrow" data-more="${role}"><span class="k">${esc(label)}</span><b>–</b></button>`;
      const controlRow = ([role, label, domain]) => {
        const segmented = domain === "select" || role === "level";
        const widget = segmented
          ? '<div class="seg"></div>'
          : domain === "switch"
            ? `<button class="switch" data-toggle="${role}" aria-label="${esc(label)}"></button>`
            : `<span class="stepper"><button class="round" data-step="-1" aria-label="weniger">−</button><span class="val">–</span><button class="round" data-step="1" aria-label="mehr">+</button></span>`;
        return `<div class="ctl ${segmented ? "block" : ""}" data-ctl="${role}"><span class="k">${esc(label)}</span>${widget}</div>`;
      };
      body.innerHTML = controls.map(controlRow).join("") + values.map(valueRow).join("");
      body.querySelectorAll("[data-more]").forEach((row) =>
        row.addEventListener("click", () => {
          const id = this._id(row.dataset.more);
          if (!id) return; // computed values have no history of their own
          this._closeSheet();
          this.dispatchEvent(new CustomEvent("hass-more-info", { bubbles: true, composed: true, detail: { entityId: id } }));
        })
      );
      body.querySelectorAll("[data-toggle]").forEach((b) =>
        b.addEventListener("click", () => this._call("switch", "toggle", { entity_id: this._id(b.dataset.toggle) }))
      );
      body.querySelectorAll("[data-step]").forEach((b) =>
        b.addEventListener("click", () => this._stepNumber(b.closest("[data-ctl]").dataset.ctl, Number(b.dataset.step)))
      );
      this._$("#sheet").classList.add("open");
      this._update();
    }
    _closeSheet() {
      this._sheetOpen = false;
      this._$("#sheet").classList.remove("open");
    }

    // ---- updating ----------------------------------------------------------------------------
    _update() {
      if (!this._built || !this._hass) return;
      this._updateStatus();
      this._updateUnit();
      this._updateWater();
      this._updateRooms();
      if (this._sheetOpen) this._updateSheet();
    }

    _updateStatus() {
      const frisch = num(this._role("frischluft"));
      this._set("#c-out b", this._deg(frisch));
      this._set("#c-op b", this._stateText(this._role("betrieb")));
      const fault = num(this._role("stoerung"));
      const filter = this._role("filter");
      const bad = (fault !== null && fault !== 0) || (filter && filter.state === "on");
      this._$("#c-state").classList.toggle("bad", !!bad);
      this._set(
        "#c-state b",
        fault !== null && fault !== 0 ? "Störung" : filter && filter.state === "on" ? "Filter wechseln" : "Alles in Ordnung"
      );
      const boost = this._role("boost");
      const left = num(this._role("boost_left"));
      const boostOn = boost && boost.state === "on";
      this._$("#c-boost").classList.toggle("hidden", !boostOn);
      if (boostOn) this._set("#c-boost b", left ? `noch ${left} Min.` : "läuft");
      const cool = this._role("kuehlung");
      this._$("#c-cool").classList.toggle("hidden", !(cool && cool.state === "on"));
    }

    // heat recovery: how much of the indoor/outdoor difference the fresh air gains in the exchanger (T12 sits behind it,
    // before the condenser). Not from the exhaust air: with the heat pump running that gets colder than outside.
    _recovery() {
      const ab = num(this._role("abluft"));
      const fr = num(this._role("frischluft"));
      const mid = num(this._role("t12"));
      const bypass = this._role("bypass");
      if (ab === null || fr === null || mid === null || ab - fr < 3 || (bypass && bypass.state === "on")) return null;
      return Math.round(Math.min(Math.max((mid - fr) / (ab - fr), 0), 1) * 100);
    }

    // charge of the tank: mean of both sensors between cold water and the target temperature
    _charge() {
      const mid = num(this._role("water"));
      const bot = num(this._role("water_bottom"));
      const target = num(this._role("water_target"));
      if (mid === null || bot === null || target === null || target <= COLD_WATER) return null;
      return Math.round(Math.min(Math.max(((mid + bot) / 2 - COLD_WATER) / (target - COLD_WATER), 0), 1) * 100);
    }

    _stateTextOf(role) {
      const s = this._role(role);
      return s && num(s) !== null ? this._stateText(s) : "";
    }

    _updateUnit() {
      const t = {
        ab: num(this._role("abluft")),
        zu: num(this._role("zuluft")),
        fr: num(this._role("frischluft")),
        fo: num(this._role("fortluft")),
      };
      Object.entries(t).forEach(([id, value]) => {
        this._set(`#t-${id}`, this._deg(value));
        this._$(`#d-${id}`).setAttribute("stroke", tempColor(value));
      });

      const rpmZu = num(this._role("fan_zu"));
      const rpmAb = num(this._role("fan_ab"));
      this._set("#rpm-zu", rpmZu === null ? "" : `${this._fmt(rpmZu, 0)} U/min`);
      this._set("#rpm-ab", rpmAb === null ? "" : `${this._fmt(rpmAb, 0)} U/min`);
      const rpm = Math.max(rpmZu || 0, rpmAb || 0);
      const schema = this._$("#schema");
      schema.classList.toggle("still", !rpm);
      if (rpm) {
        schema.style.setProperty("--flow", `${Math.max(0.4, 2600 / rpm).toFixed(2)}s`);
        schema.style.setProperty("--spin", `${Math.max(0.5, 2400 / rpm).toFixed(2)}s`);
      }

      // air between heat exchanger and condenser (T12), colours inside the exchanger
      const mid = num(this._role("t12"));
      this._set("#mid-t", this._deg(mid));
      this._$("#mid-box").parentNode.classList.toggle("hidden", mid === null);
      const grad = (id, value) => this._$(`#${id}`).setAttribute("stop-color", tempColor(value));
      grad("g-ab0", t.ab);
      grad("g-ab1", t.fo);
      grad("g-fr0", t.fr);
      grad("g-fr1", mid ?? t.zu);
      this._$("#d-zu").setAttribute("stroke", tempColor(mid ?? t.zu));
      this._$("#d-zu2").setAttribute("stroke", tempColor(t.zu));

      const komp = num(this._role("komp_rpm"));
      const vier = this._role("vierwege");
      const cooling = vier && vier.state === "kuehlen";
      const off = "#8a94a0";
      // heating: the condenser warms the supply air, the evaporator takes the heat from the exhaust air
      const colors = { con: cooling ? "var(--cool)" : "var(--warm)", eva: cooling ? "var(--warm)" : "var(--cool)" };
      Object.entries(colors).forEach(([id, color]) => {
        this._$(`#coil-${id}`).style.stroke = komp ? color : off;
        this._$(`#coil-${id}-p`).style.stroke = komp ? color : off;
      });
      this._set("#coil-con-t", this._stateTextOf("t10"));
      this._set("#coil-eva-t", this._stateTextOf("t6"));
      this._$("#hp").style.stroke = komp ? "var(--warm)" : off;
      this._$("#hp-dot").style.fill = komp ? "var(--warm)" : off;
      this._set("#hp-t", komp ? `${this._fmt(komp, 0)} U/min` : "Kompressor aus");

      const lift = t.zu !== null && mid !== null ? t.zu - mid : null;
      const hpText = !komp
        ? "Wärmepumpe aus"
        : `Wärmepumpe ${cooling ? "kühlt" : "heizt"}${lift === null ? "" : ` ${lift > 0 ? "+" : ""}${this._fmt(lift, 1)}°`}`;
      const pill = (id, text) => {
        const el = this._$(`#${id}`);
        el.classList.toggle("hidden", text === null);
        if (text !== null) this._set(`#${id} b`, text);
      };
      const known = (role) => (num(this._role(role)) === null ? null : this._stateTextOf(role));
      pill("p-hp", this._role("komp_rpm") ? hpText : null);
      pill("p-comp", komp === null ? null : komp ? `${this._fmt(komp, 0)} U/min` : "aus");
      pill("p-t13", known("t13"));
      pill("p-p14", known("p14"));
      pill("p-power", known("power"));
      const bypass = this._role("bypass");
      const bpText = bypass && ["on", "off"].includes(bypass.state) ? (bypass.state === "on" ? "offen" : "zu") : null;
      pill("p-bypass", bpText);
      this._set("#bp-t", bpText ? `Bypass ${bpText}` : "Bypass");
      this._$("#bp").style.stroke = bpText === "offen" ? "var(--ok)" : off;
      const days = num(this._role("filter_left"));
      pill("p-filter", days === null ? null : days > 0 ? `noch ${this._fmt(days, 0)} Tage` : "wechseln");

      const level = num(this._role("level"));
      this._set("#dv-level", level === null ? "–" : `Stufe ${level}`);
      const mode = this._role("mode");
      this._set("#dv-mode", mode ? this._stateText(mode) : "");
      const fault = num(this._role("stoerung"));
      this._$("#dv-led").setAttribute("fill", fault ? "var(--bad)" : fault === null ? "#8a94a0" : "var(--ok)");

      const eta = this._recovery();
      pill("p-wrg", eta === null ? null : `${eta} %`);
      this._set("#hx-eta", eta === null ? "" : `${eta} % zurückgewonnen`);
      const hum = num(this._role("humidity"));
      pill("p-hum", hum === null ? null : `${this._fmt(hum, 0)} %`);
      const co2 = num(this._role("co2"));
      pill("p-co2", co2 ? `${this._fmt(co2, 0)} ppm` : null);

      this._set("#u-level", "Teile der Anlage antippen für Details und Einstellungen");
      const boost = this._role("boost");
      const sw = this._$("#u-boost");
      sw.classList.toggle("on", !!(boost && boost.state === "on"));
      sw.disabled = !boost || boost.state === "unavailable";

      // heating elements of all rooms
      const rooms = this._cfg.rooms || [];
      const withHeat = rooms.filter((r) => r.entities.heat);
      const on = withHeat.filter((r) => (this._st(r.entities.heat) || {}).state === "on").length;
      this._set("#h-count", `${on} von ${withHeat.length} Räumen an`);
      const all = this._role("heat_all");
      const hs = this._$("#h-switch");
      hs.classList.toggle("on", !!(all && all.state === "on"));
      hs.disabled = !all || !this._id("heat_all").startsWith("switch.") || all.state === "unavailable";
      hs.title = hs.disabled && all ? "nur mit Modbus-Schreibrecht 2 schaltbar" : "";
    }

    _updateWater() {
      const mid = num(this._role("water"));
      const bot = num(this._role("water_bottom"));
      this._set("#w-mid", this._deg(mid));
      this._set("#w-bot", this._deg(bot));
      const charge = this._charge();
      this._set("#w-charge", charge === null ? "–" : `${charge} %`);
      this.shadowRoot.getElementById("tkW0").setAttribute("stop-color", tempColor(mid, 30, 50));
      this.shadowRoot.getElementById("tkW1").setAttribute("stop-color", tempColor(bot, 30, 50));
      // estimate: the upper and lower half of the tank at their sensor's temperature; a half warm enough
      // for a shower counts with the amount of shower water it gives when mixed with cold water
      const halves = [mid, bot];
      let hot = 0;
      let mixed = 0;
      halves.forEach((temp) => {
        if (temp !== null && temp >= SHOWER_TEMP) {
          hot += TANK_LITERS / 2;
          mixed += ((TANK_LITERS / 2) * (temp - COLD_WATER)) / (SHOWER_TEMP - COLD_WATER);
        }
      });
      const known = mid !== null && bot !== null;
      this._set("#w-liters", known ? `≈ ${hot} l` : "–");
      this._set("#w-minutes", known ? `${Math.round(mixed / SHOWER_FLOW)} Min.` : "–");

      const pump = this._role("water_pump");
      const heater = this._role("water_heater");
      const badge = this._$("#w-badge");
      const text = heater && heater.state === "on" ? "Heizstab heizt" : pump && pump.state === "on" ? "Wärmepumpe läuft" : "";
      badge.classList.toggle("hidden", !text);
      this._set("#w-badge span", text);

      const target = this._role("water_target");
      const p = this._pendingValue("water_target", num(target));
      this._set("#w-target", p.value === null ? "–" : this._deg(p.value, 0));
      this._$("#w-target").classList.toggle("sent", p.sent);
      const a = (target && target.attributes) || {};
      this._$("#w-minus").disabled = p.value === null || p.value <= (a.min ?? -Infinity);
      this._$("#w-plus").disabled = p.value === null || p.value >= (a.max ?? Infinity);
    }

    _updateRooms() {
      (this._cards || []).forEach((card) => {
        card.hass = this._hass;
      });
    }

    _updateSheet() {
      const body = this._$("#s-body");
      body.querySelectorAll("[data-more]").forEach((row) => {
        const role = row.dataset.more;
        const computed = role === "recovery" ? this._recovery() : role === "charge" ? this._charge() : undefined;
        const s = this._role(role);
        const missing = computed === undefined ? !s : computed === null;
        row.classList.toggle("hidden", missing);
        const text = missing ? "–" : computed === undefined ? this._stateText(s) : `${computed} %`;
        const b = row.querySelector("b");
        if (b.textContent !== text) b.textContent = text;
      });
      body.querySelectorAll("[data-ctl]").forEach((row) => {
        const role = row.dataset.ctl;
        const s = this._role(role);
        row.classList.toggle("hidden", !s || s.state === "unavailable");
        if (!s) return;
        const seg = row.querySelector(".seg");
        const toggle = row.querySelector("[data-toggle]");
        if (seg) this._updateSegments(seg, role, s);
        else if (toggle) toggle.classList.toggle("on", s.state === "on");
        else {
          const p = this._pendingValue(role, num(s));
          const val = row.querySelector(".val");
          const unit = s.attributes.unit_of_measurement || "";
          const digits = (s.attributes.step || 1) < 1 ? 1 : 0;
          val.textContent = p.value === null ? "–" : `${this._fmt(p.value, digits)} ${unit}`.trim();
          val.classList.toggle("sent", p.sent);
        }
      });
    }

    _updateSegments(seg, role, s) {
      const a = s.attributes;
      let options;
      if (role === "level") {
        options = [];
        for (let v = a.min ?? 1; v <= (a.max ?? 4); v += a.step || 1) options.push([v, this._fmt(v, 0), v === num(s)]);
      } else options = (a.options || []).map((o) => [o, this._stateText(s, o), o === s.state]);
      const html = options.map(([v, text, on]) => `<button data-v="${esc(v)}" class="${on ? "on" : ""}">${esc(text)}</button>`).join("");
      if (seg.innerHTML === html) return;
      seg.innerHTML = html;
      seg.querySelectorAll("button").forEach((b) =>
        b.addEventListener("click", () =>
          role === "level"
            ? this._call("number", "set_value", { entity_id: this._id(role), value: Number(b.dataset.v) })
            : this._call("select", "select_option", { entity_id: this._id(role), option: b.dataset.v })
        )
      );
    }
  }

  if (!customElements.get("proxon-fwt-panel")) customElements.define("proxon-fwt-panel", ProxonFwtPanel);
})();
