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

  const TABS = [["home", "Zuhause"], ["energy", "Energie"], ["settings", "Einstellungen"]];
  // quick actions: [role of the switch, icon, label, minutes] - the unit counts the time down itself
  const QUICK_ACTIONS = [
    ["boost_15", "mdi:weather-windy", "Stoßlüften", 15],
    ["boost_30", "mdi:pot-steam", "Kochen", 30],
    ["boost_45", "mdi:shower-head", "Duschen", 45],
    ["boost", "mdi:account-group", "Besuch", 60],
  ];
  const HOLD_MS = 5 * 60 * 1000; // how long the last good value of a flickering sensor stays on the start page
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
      values: [...AIR_VALUES, ["humidity", "Luftfeuchte"], ["co2", "CO₂ (Anlage)"], ["co2_ext", "CO₂ (externer Sensor)"]],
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
    header { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-height: 56px; margin-bottom: 8px; }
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
    .chip.warn { border-color: var(--bad); }
    .chip.warn .k { color: var(--bad); }
    .quick { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: -8px 0 18px; }
    .quick .qk { font-size: 12px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; color: var(--muted);
      margin-right: 4px; }
    .qa { display: inline-flex; align-items: center; gap: 8px; padding: 8px 14px; border-radius: 999px; font: inherit;
      font-size: 13px; color: var(--text); cursor: pointer; background: var(--chip); border: 1px solid var(--line);
      backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px); }
    .qa:hover { background: var(--btn-hover); }
    .qa b { font-weight: 600; }
    .qa .m { color: var(--muted); }
    .qa.on { border-color: var(--ok); background: var(--btn-hover); }
    .qa:disabled { opacity: .5; cursor: default; }
    .quick.hidden { display: none; }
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
    .stepper .val { min-width: 3.2em; text-align: center; white-space: nowrap; font-size: 20px; font-weight: 700; }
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
    header h1 { flex: 1; }
    .tabs { display: inline-flex; gap: 4px; padding: 4px; border-radius: 14px; background: var(--btn); }
    .tabs button { border: none; background: none; color: var(--muted); font: inherit; font-size: 13px; font-weight: 600;
      padding: 7px 14px; border-radius: 10px; cursor: pointer; }
    .tabs button.on { background: var(--glass-hi); color: var(--text); box-shadow: 0 1px 4px rgba(0,0,0,.18); }
    [hidden] { display: none !important; }
    .settings { display: grid; grid-template-columns: 230px minmax(0, 1fr); gap: 20px; align-items: start; }
    .side { display: flex; flex-direction: column; gap: 4px; padding: 10px; }
    .side button { display: flex; align-items: center; gap: 10px; padding: 11px 12px; border: none; border-radius: 16px; background: none;
      color: var(--text); font: inherit; font-size: 14px; font-weight: 600; text-align: left; cursor: pointer; --mdc-icon-size: 20px; }
    .side button.on { background: var(--btn-hover); }
    @media (max-width: 760px) {
      .settings { grid-template-columns: minmax(0, 1fr); }
      .side { flex-direction: row; flex-wrap: wrap; }
      .side button { padding: 8px 10px; font-size: 13px; }
    }
    .settings h3 { margin: 0 0 12px; font-size: 18px; }
    .busy .body { opacity: .55; pointer-events: none; }
    .notice { font-size: 13px; padding: 10px 12px; border-radius: 12px; background: rgba(242,153,74,.18); margin-bottom: 10px; }
    input[type="time"], select { font: inherit; font-size: 14px; color: var(--text); background: var(--btn); border: 1px solid var(--line);
      border-radius: 10px; padding: 7px 8px; color-scheme: light; }
    :host([dark]) input[type="time"], :host([dark]) select { color-scheme: dark; }
    input:disabled, select:disabled, .save:disabled { opacity: .55; }
    .day { display: flex; align-items: center; gap: 10px; width: 100%; padding: 6px 0; border: none; background: none; color: var(--text);
      font: inherit; font-size: 13px; cursor: pointer; }
    .day > span:first-child { width: 2em; text-align: left; }
    .day .line { position: relative; flex: 1; height: 22px; border-radius: 6px; background: var(--btn); overflow: hidden; }
    .day[aria-expanded="true"] .line { outline: 2px solid var(--ok); }
    .day i { position: absolute; top: 0; bottom: 0; font-style: normal; font-size: 12px; line-height: 22px; color: #fff; text-align: center; overflow: hidden; }
    .day i.l1 { background: #6da7ec; } .day i.l2 { background: #3987e5; } .day i.l3 { background: #256abf; } .day i.l4 { background: #184f95; }
    .settings .hours { display: flex; justify-content: space-between; font-size: 11px; color: var(--muted); margin: 2px 0 10px 2.8em; }
    .editor { padding: 6px 0 12px; }
    .phase { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 5px 0; font-size: 13px; }
    .phase .k { width: 4.5em; color: var(--muted); }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
    .save { padding: 9px 14px; border-radius: 12px; border: none; background: var(--ok); color: #fff; font: inherit; font-size: 13px;
      font-weight: 600; cursor: pointer; }
    .save.plain { background: var(--btn); color: var(--text); }
    a.save { text-decoration: none; white-space: nowrap; }
    .ctl .grow { flex: 1; min-width: 0; }
    .info a { color: var(--series, #3987e5); }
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
          <header><ha-menu-button class="menu"></ha-menu-button><h1 id="title">Zuhause</h1>
            <nav class="tabs">${TABS.map(([id, label]) => `<button data-tab="${id}">${label}</button>`).join("")}</nav></header>
          <div id="tab-home">
          <div class="chips">
            <span class="chip" id="c-out"><span class="k">Außen</span><b>–</b></span>
            <span class="chip" id="c-op"><span class="k">Betrieb</span><b>–</b></span>
            <span class="chip" id="c-state"><span class="dot"></span><b>–</b></span>
            <span class="chip hidden" id="c-boost"><span class="k">Intensivlüftung</span><b>–</b></span>
            <span class="chip hidden" id="c-cool"><span class="k">Kühlung</span><b>freigegeben</b></span>
            <span class="chip warn hidden" id="c-outcheck"><span class="k">Außenfühler</span><b>prüfen</b></span>
          </div>
          <div class="quick hidden" id="quick">
            <span class="qk">Schnell lüften</span>
            ${QUICK_ACTIONS.map(
              ([role, icon, label, min]) =>
                `<button class="qa hidden" data-qa="${role}" title="${label}, ${min} Min. Intensivlüftung"><ha-icon icon="${icon}" style="--mdc-icon-size:18px"></ha-icon><b>${label}</b><span class="m">${min} Min.</span></button>`
            ).join("")}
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
          </div>
          <div id="tab-energy" hidden></div>
          <div id="tab-settings" hidden></div>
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
      this._energy = document.createElement("proxon-fwt-energy");
      this._energy.setup(this._cfg);
      this._$("#tab-energy").appendChild(this._energy);
      this._settings = new Settings(this, this._$("#tab-settings"));
      this.shadowRoot.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => this._showTab(b.dataset.tab)));
      this._showTab(this._tab || "home");
      this._menu = this._$("ha-menu-button");
      this._menu.hass = this._hass;
      this._menu.narrow = this._narrow;
      this._wire();
    }

    _showTab(tab) {
      this._tab = tab;
      TABS.forEach(([id, label]) => {
        this._$(`#tab-${id}`).hidden = id !== tab;
        this._$(`[data-tab="${id}"]`).classList.toggle("on", id === tab);
        if (id === tab) this._set("#title", label);
      });
      this._energy.active = tab === "energy";
      if (tab === "settings") this._settings.show();
      if (this._hass) this._update();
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
      root.getElementById("quick").addEventListener("click", (e) => {
        const btn = e.composedPath().find((el) => el.dataset && el.dataset.qa);
        const id = btn && this._id(btn.dataset.qa);
        if (id) this._call("switch", "toggle", { entity_id: id });
      });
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
      this._set("#s-title", def.title);
      this._set("#s-info", def.info);
      this._fillControls(this._$("#s-body"), def);
      this._$("#sheet").classList.add("open");
      this._update();
    }

    _fillControls(body, def) {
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
      if (this._energy) {
        this._energy.toggleAttribute("dark", this.hasAttribute("dark"));
        this._energy.hass = this._hass;
      }
      if (this._sheetOpen) this._updateControls(this._$("#s-body"));
      if (this._tab === "settings") this._settings.update();
    }

    _updateStatus() {
      const frisch = num(this._role("frischluft"));
      this._set("#c-out b", this._deg(frisch));
      // a short gap in the unit's answer must not read "nicht verfügbar": keep the last value for a few minutes
      const op = this._role("betrieb");
      if (op && op.state !== "unavailable" && op.state !== "unknown") {
        this._opLast = { text: this._stateText(op), at: Date.now() };
      }
      const opHeld = this._opLast && Date.now() - this._opLast.at < HOLD_MS;
      this._set("#c-op b", this._opLast && (opHeld || (op && op.state !== "unavailable" && op.state !== "unknown")) ? this._opLast.text : op ? "keine Daten" : "–");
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
      const quick = this._$("#quick");
      let any = false;
      quick.querySelectorAll(".qa").forEach((btn) => {
        const st = this._role(btn.dataset.qa);
        btn.classList.toggle("hidden", !st);
        any = any || !!st;
        btn.classList.toggle("on", !!st && st.state === "on");
        btn.disabled = !st || st.state === "unavailable";
      });
      quick.classList.toggle("hidden", !any);
      const check = this._role("outdoor_check");
      this._$("#c-outcheck").classList.toggle("hidden", !(check && check.state === "on"));
      if (check && check.state === "on") {
        const a = check.attributes || {};
        this._$("#c-outcheck").title =
          a.grund === "implausibel"
            ? "Der Außenfühler meldet einen unmöglichen Wert (nicht angeschlossen oder defekt?)"
            : `Außenfühler ${this._fmt(a.frischluft)}° gegen Wetterdienst ${this._fmt(a.wetterdienst)}° (${a.wetter_entitaet || ""})`;
      }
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
      pill("p-filter", days === null ? null : days > 0 ? `noch ${this._fmt(days, 0)} ${Math.round(days) === 1 ? "Tag" : "Tage"}` : "wechseln");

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
      const co2 = num(this._role("co2")) || num(this._role("co2_ext"));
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

    _updateControls(body) {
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

  // ---- Einstellungen tab ---------------------------------------------------------------------------------
  const WEEKDAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];
  const SECTIONS = [
    ["vent", "mdi:fan", "Lüftung"],
    ["week", "mdi:calendar-week", "Wochenprogramm"],
    ["night", "mdi:weather-night", "Nachtabsenkung"],
    ["water", "mdi:water-boiler", "Warmwasser"],
    ["cool", "mdi:snowflake", "Kühlen & Bypass"],
    ["auto", "mdi:robot", "Automationen"],
  ];
  const BLUEPRINT_URL = "https://github.com/charly166/ha-modbus-proxon/blob/main/blueprints/automation/";
  const BLUEPRINTS = [
    ["proxon_urlaub", "mdi:bag-suitcase", "Urlaub", "Kleine Lüftungsstufe und weniger Warmwasser, solange Urlaub ist."],
    ["proxon_feuchte_boost", "mdi:water-percent", "Feuchte-Boost", "Intensivlüftung, wenn es im Bad feucht wird."],
    ["proxon_abwesenheit", "mdi:home-export-outline", "Niemand zu Hause", "Drosselt die Lüftung, wenn alle weg sind."],
    ["proxon_aussenluft", "mdi:smog", "Schlechte Außenluft", "Weniger Frischluft bei Feinstaub, Pollen oder Rauch."],
    ["proxon_filter_erinnerung", "mdi:air-filter", "Filter-Erinnerung", "Meldet täglich, solange der Filterwechsel fällig ist."],
  ];
  const ENTITY_SECTIONS = {
    vent: [
      ...VENT_CONTROLS,
      ["boost_duration", "Dauer Intensivlüftung"],
      ["co2_auto", "CO₂-Regelung (externer Sensor)"],
      ["co2_auto_limit", "CO₂-Regelung ab"],
      ["co2_auto_level", "CO₂-Regelung: Stufe"],
      ["airflow_1", "Luftmenge Stufe 1 (m³/h)"],
      ["airflow_2", "Luftmenge Stufe 2 (m³/h)"],
      ["airflow_3", "Luftmenge Stufe 3 (m³/h)"],
      ["airflow_4", "Luftmenge Stufe 4 (m³/h)"],
    ],
    water: [
      ["water_target", "Solltemperatur"],
      ["water_mode", "Betriebsart"],
      ["water_rod", "Heizstab"],
      ["water_rod_temp", "Heizstab-Temperatur"],
      ["legionella", "Legionellenschutz"],
      ["water_filter", "Filterwechselintervall"],
    ],
    cool: [
      ["kuehlung", "Kühlung"],
      ["bypass_min", "Bypass: min. Frischlufttemperatur"],
      ["bypass_hyst", "Bypass: Hysterese"],
      ["bypass_runtime", "Bypass: Laufzeit der Klappe"],
    ],
  };
  const NEEDS_PROGRAM = ["vent", "week", "night"];

  const minutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  // [from, to] in percent of the day; a phase over midnight gives two parts, start = end none
  const parts = (start, end) => {
    const a = (minutes(start) / 1440) * 100;
    const b = (minutes(end) / 1440) * 100;
    return a === b ? [] : a < b ? [[a, b]] : [[a, 100], [0, b]];
  };

  // lives in the panel's shadow root and shares its control rows
  class Settings {
    constructor(panel, root) {
      this.panel = panel;
      this.root = root;
      this.section = "vent";
      this.day = null; // opened day of the week programme
      this.program = null;
      root.innerHTML = `
        <div class="settings">
          <nav class="card side">${SECTIONS.map(
            ([id, icon, label]) => `<button data-section="${id}"><ha-icon icon="${icon}"></ha-icon><span>${label}</span></button>`
          ).join("")}</nav>
          <div class="body"></div>
        </div>`;
      this.body = root.querySelector(".body");
      root.querySelectorAll("[data-section]").forEach((b) =>
        b.addEventListener("click", () => {
          this.section = b.dataset.section;
          this.day = null;
          this.render();
          this.panel._update();
        })
      );
    }

    show() {
      this.render();
      this.load();
    }

    async send(message) {
      const hass = this.panel._hass;
      return hass.callWS({ ...message, entry_id: this.panel._cfg.entry_id });
    }

    async load() {
      try {
        this.program = await this.send({ type: "proxon/program/get" });
        this.error = null;
      } catch (err) {
        this.error = err.message || String(err);
      }
      this.render();
      this.panel._update();
    }

    async save(change) {
      if (this.busy) return;
      this.busy = true;
      this.root.classList.add("busy");
      try {
        this.program = await this.send({ type: "proxon/program/set", ...change });
      } catch (err) {
        alert(`Proxon: ${err.message || err}`);
        await this.load();
      }
      this.busy = false;
      this.root.classList.remove("busy");
      this.render();
      this.panel._update();
    }

    // called on every state update; only the entity rows follow the states, the forms stay untouched
    update() {
      const rows = this.body.querySelector(".entities");
      if (rows) this.panel._updateControls(rows);
    }

    render() {
      this.root.querySelectorAll("[data-section]").forEach((b) => b.classList.toggle("on", b.dataset.section === this.section));
      const title = SECTIONS.find(([id]) => id === this.section)[2];
      this.body.innerHTML = `<div class="card"><h3>${title}</h3><div class="entities"></div><div class="program"></div></div>`;
      const controls = ENTITY_SECTIONS[this.section];
      const values = this.section === "vent" ? [["co2_ext", "CO₂ (externer Sensor)"]] : [];
      if (controls) this.panel._fillControls(this.body.querySelector(".entities"), { controls, values });
      if (this.section === "vent") {
        this.body.querySelector(".entities").insertAdjacentHTML(
          "beforeend",
          `<div class="info">${
            this.panel._id("co2_auto")
              ? "Die Regelung hebt die Stufe an, solange der höchste CO₂-Wert über der Grenze liegt, und stellt danach die vorherige wieder ein. In ECO Komfort wählt die Anlage die Stufe selbst: Dort startet die Regelung stattdessen die Intensivlüftung (Stufe 4)."
              : "Du kannst auch einen eigenen CO₂-Sensor nutzen, z. B. von einer Wetterstation."
          } Die Sensoren werden im Setup der Integration ausgewählt (Zahnrad „Konfigurieren“): <a href="/config/integrations/integration/proxon">Sensoren wählen</a></div>`
        );
      }
      if (this.section === "auto") return this._auto(this.body.querySelector(".program"));
      if (!NEEDS_PROGRAM.includes(this.section)) return;
      const box = this.body.querySelector(".program");
      if (this.error) box.innerHTML = `<div class="info">Die Werte konnten nicht gelesen werden: ${esc(this.error)}</div>`;
      else if (!this.program) box.innerHTML = `<div class="info">Wird aus der Anlage gelesen …</div>`;
      else {
        this[`_${this.section}`](box);
        if (!this.program.writable) {
          box.insertAdjacentHTML(
            "afterbegin",
            `<div class="notice">${this.section === "vent" ? "Die Grenzwerte unten" : "Diese Werte"} sind hier nur lesbar. Zum Ändern braucht die Anlage das Modbus-Schreibrecht 2.</div>`
          );
          box.querySelectorAll("input, select, button.save, button.switch, .stepper button").forEach((el) => (el.disabled = true));
        }
      }
    }

    _stepper(box, id, value, step, min, max, text, send) {
      const row = box.querySelector(`[data-own="${id}"]`);
      const val = row.querySelector(".val");
      val.textContent = text(value);
      row.querySelectorAll("button").forEach((b) =>
        b.addEventListener("click", () => {
          value = Math.min(Math.max(value + Number(b.dataset.d) * step, min), max);
          val.textContent = text(value);
          clearTimeout(this.timer);
          this.timer = setTimeout(() => send(value), SEND_DELAY_MS);
        })
      );
    }

    _stepperRow(id, label, hint) {
      return `<div class="ctl" data-own="${id}"><span class="k">${label}${hint ? `<div class="sub">${hint}</div>` : ""}</span>
        <span class="stepper"><button class="round" data-d="-1" aria-label="weniger">−</button><span class="val"></span>
        <button class="round" data-d="1" aria-label="mehr">+</button></span></div>`;
    }

    // blueprints from the repository; Home Assistant's import dialog opens through My Home Assistant
    _auto(box) {
      box.innerHTML = `<div class="info">Vorlagen für Automationen. „Importieren“ öffnet den Dialog von Home Assistant; danach legst du daraus unter Einstellungen → Automationen eine Automation an.</div>
        ${BLUEPRINTS.map(([file, icon, name, text]) => {
          const url = `https://my.home-assistant.io/redirect/blueprint_import/?blueprint_url=${encodeURIComponent(`${BLUEPRINT_URL}${file}.yaml`)}`;
          return `<div class="ctl"><ha-icon icon="${icon}"></ha-icon><span class="k grow">${name}<div class="sub">${text}</div></span>
            <a class="save plain" href="${url}" target="_blank" rel="noreferrer">Importieren</a></div>`;
        }).join("")}
        <div class="actions"><a class="save plain" href="/config/automation/dashboard">Zu den Automationen</a></div>`;
    }

    _vent(box) {
      const p = this.program;
      const builtIn = !!num(this.panel._role("co2")); // 0 ppm: the unit has no CO2 sensor of its own
      box.innerHTML =
        (builtIn ? this._stepperRow("co2", "CO₂-Schwelle der Anlage", "Darüber lüftet die Anlage auf Stufe 4.") : "") +
        this._stepperRow("humidity", "Feuchte-Schwelle", "Bei niedriger Feuchte bzw. CO₂ lüftet die Anlage auf Stufe 2.");
      if (builtIn) this._stepper(box, "co2", p.co2, 50, 400, 1500, (v) => `${v} ppm`, (v) => this.save({ co2: v }));
      this._stepper(box, "humidity", p.humidity, 5, 0, 100, (v) => `${v} %`, (v) => this.save({ humidity: v }));
    }

    _night(box) {
      const n = this.program.night;
      box.innerHTML = `
        <div class="ctl"><span class="k">Nachtabsenkung</span><button class="switch ${n.enabled ? "on" : ""}" aria-label="Nachtabsenkung"></button></div>
        <div class="ctl"><span class="k">Beginn</span><input type="time" id="n-start" value="${n.start}"></div>
        <div class="ctl"><span class="k">Ende</span><input type="time" id="n-end" value="${n.end}"></div>
        ${this._stepperRow("night", "Nachttemperatur")}`;
      box.querySelector(".switch").addEventListener("click", () => this.save({ night: { enabled: !n.enabled } }));
      ["start", "end"].forEach((key) =>
        box.querySelector(`#n-${key}`).addEventListener("change", (e) => e.target.value && this.save({ night: { [key]: e.target.value } }))
      );
      this._stepper(box, "night", n.temperature, 0.5, 10, 30, (v) => `${this.panel._fmt(v, 1)} °C`, (v) =>
        this.save({ night: { temperature: v } })
      );
    }

    _week(box) {
      const p = this.program;
      const bars = (day) =>
        day
          .filter((ph) => ph.level)
          .flatMap((ph) => parts(ph.start, ph.end).map(([a, b]) => `<i class="l${ph.level}" style="left:${a}%;width:${b - a}%" title="${ph.start}–${ph.end}: Stufe ${ph.level}">${ph.level}</i>`))
          .join("");
      const editor = (day, i) => `
        <div class="editor">
          ${day
            .map(
              (ph, n) => `<div class="phase" data-phase="${n}"><span class="k">Phase ${n + 1}</span>
                <input type="time" data-f="start" value="${ph.start}" aria-label="Beginn"> – <input type="time" data-f="end" value="${ph.end}" aria-label="Ende">
                <select data-f="level" aria-label="Stufe">${[0, 1, 2, 3, 4]
                  .map((v) => `<option value="${v}" ${v === ph.level ? "selected" : ""}>${v ? `Stufe ${v}` : "keine"}</option>`)
                  .join("")}</select></div>`
            )
            .join("")}
          <div class="actions"><button class="save" data-save="${i}">${WEEKDAYS[i]} speichern</button>
            <button class="save plain" data-save="all">Auf alle Tage übernehmen</button></div>
        </div>`;
      box.innerHTML = `
        <div class="ctl"><span class="k">Wochenprogramm</span><button class="switch ${p.enabled ? "on" : ""}" aria-label="Wochenprogramm"></button></div>
        ${p.days
          .map(
            (day, i) => `<button class="day" data-day="${i}" aria-expanded="${this.day === i}"><span>${WEEKDAYS[i].slice(0, 2)}</span><span class="line">${bars(day)}</span></button>
              ${this.day === i ? editor(day, i) : ""}`
          )
          .join("")}
        <div class="hours"><span>0 Uhr</span><span>12 Uhr</span><span>24 Uhr</span></div>
        <div class="ctl"><span class="k">Uhr der Anlage<div class="sub">${WEEKDAYS[p.clock.weekday - 1] || ""}, ${p.clock.day}.${p.clock.month}., ${p.clock.time} Uhr</div></span>
          <button class="save plain" id="clock">Uhr stellen</button></div>`;
      box.querySelector(".switch").addEventListener("click", () => this.save({ enabled: !p.enabled }));
      box.querySelector("#clock").addEventListener("click", () => this.save({ set_clock: true }));
      box.querySelectorAll("[data-day]").forEach((b) =>
        b.addEventListener("click", () => {
          const i = Number(b.dataset.day);
          this.day = this.day === i ? null : i;
          this.render();
        })
      );
      box.querySelectorAll("[data-save]").forEach((b) =>
        b.addEventListener("click", () => {
          const phases = [...box.querySelectorAll("[data-phase]")].map((row) => ({
            start: row.querySelector('[data-f="start"]').value || "00:00",
            end: row.querySelector('[data-f="end"]').value || "00:00",
            level: Number(row.querySelector('[data-f="level"]').value),
          }));
          const days = b.dataset.save === "all" ? [0, 1, 2, 3, 4, 5, 6] : [Number(b.dataset.save)];
          this.save({ days: Object.fromEntries(days.map((d) => [String(d), phases])) });
        })
      );
    }
  }

  // ---- Energie tab ---------------------------------------------------------------------------------------
  const REFRESH_MS = 5 * 60 * 1000; // long-term statistics grow hourly, the day's history all the time
  const RANGES = [["week", "Woche"], ["month", "Monat"], ["year", "Jahr"]];
  const RUNS = [
    ["komp_rpm", "Wärmepumpe Lüftung", (s) => Number(s) > 0],
    ["water_pump", "Wärmepumpe Warmwasser", (s) => s === "on"],
    ["water_heater", "Heizstab Warmwasser", (s) => s === "on"],
  ];
  const DAY_MS = 86400000;

  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const monday = (d) => addDays(d, -((d.getDay() + 6) % 7));

  // first day, day after the last one and the slots (days or months) of the shown week/month/year
  const periodOf = (range, offset, now) => {
    if (range === "week") {
      const from = addDays(monday(now), 7 * offset);
      return { from, to: addDays(from, 7), slots: Array.from({ length: 7 }, (_, i) => addDays(from, i)) };
    }
    if (range === "month") {
      const from = new Date(now.getFullYear(), now.getMonth() + offset, 1);
      const to = new Date(from.getFullYear(), from.getMonth() + 1, 1);
      const days = Math.round((to - from) / DAY_MS);
      return { from, to, slots: Array.from({ length: days }, (_, i) => addDays(from, i)) };
    }
    const year = now.getFullYear() + offset;
    return { from: new Date(year, 0, 1), to: new Date(year + 1, 0, 1), slots: Array.from({ length: 12 }, (_, i) => new Date(year, i, 1)) };
  };

  // axis maximum and step: 1, 2 or 5 times a power of ten, at most four steps
  const niceScale = (max) => {
    const raw = (max || 1) / 4;
    const pow = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 5, 10].map((f) => f * pow).find((s) => s >= raw);
    return { step, top: Math.max(step, Math.ceil((max || 1) / step) * step) };
  };

  // history rows -> [{from, to, state}] in ms, clipped to [start, end]
  const spans = (rows, start, end) =>
    (rows || []).map((row, i) => ({
      state: row.s,
      from: Math.max(row.lu * 1000, start),
      to: i + 1 < rows.length ? Math.max(rows[i + 1].lu * 1000, start) : end,
    }));

  const ENERGY_CSS = `
    :host { display: block; min-height: 0; background: none; --series: #2a78d6; }
    :host([dark]) { --series: #3987e5; }
    .stack { display: flex; flex-direction: column; gap: 20px; }
    .hero { font-size: 36px; font-weight: 700; letter-spacing: -.02em; line-height: 1.1; margin-top: 6px; }
    .hero small { font-size: 16px; font-weight: 600; color: var(--muted); margin-left: 4px; }
    .controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .controls .round { width: 34px; height: 34px; font-size: 18px; }
    .chart { position: relative; margin-top: 12px; }
    .chart svg { display: block; width: 100%; overflow: visible; }
    .chart .grid-line { stroke: var(--line); stroke-width: 1; }
    .chart .tick { font-size: 11px; fill: var(--muted); }
    .chart .bar { fill: var(--series); }
    .chart .bar.running { opacity: .55; }
    .chart .area { fill: var(--series); opacity: .18; }
    .chart .line { fill: none; stroke: var(--series); stroke-width: 2; stroke-linejoin: round; }
    .chart .cross { stroke: var(--muted); stroke-width: 1; }
    .chart .col { fill: transparent; }
    .chart .col:hover { fill: var(--btn); }
    .tip { position: absolute; top: 0; transform: translateX(-50%); pointer-events: none; white-space: nowrap; z-index: 2;
      padding: 6px 10px; border-radius: 10px; font-size: 12px; background: var(--bg); border: 1px solid var(--line); box-shadow: var(--shadow); }
    .empty { padding: 28px 0; text-align: center; color: var(--muted); font-size: 14px; }
    details { margin-top: 10px; font-size: 13px; color: var(--muted); }
    summary { cursor: pointer; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; color: var(--text); font-variant-numeric: tabular-nums; }
    td { padding: 4px 0; border-top: 1px solid var(--line); }
    td + td { text-align: right; }
    .two { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 20px; align-items: start; }
    .sum { display: flex; justify-content: space-between; gap: 12px; padding: 10px 0; border-top: 1px solid var(--line); }
    .sum:first-of-type { margin-top: 10px; }
    .sum b { white-space: nowrap; }
    .sum .sub { margin-top: 2px; }
    .track { position: relative; height: 8px; border-radius: 4px; background: var(--btn); margin-top: 6px; overflow: hidden; }
    .track i { position: absolute; top: 0; bottom: 0; background: var(--series); }
    .run { padding: 10px 0; border-top: 1px solid var(--line); }
    .run:first-of-type { margin-top: 10px; }
    .run .head { display: flex; justify-content: space-between; gap: 12px; }
    .run b { white-space: nowrap; }
    .hours { display: flex; justify-content: space-between; font-size: 11px; color: var(--muted); margin-top: 4px; }
    .note { font-size: 12px; color: var(--muted); line-height: 1.5; text-align: center; }
  `;

  class ProxonFwtEnergy extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: "open" });
      this._range = "week";
      this._offset = 0;
    }

    setup(cfg) {
      this._cfg = cfg;
    }

    set hass(hass) {
      this._hass = hass;
      if (!this._active) return;
      if (!this._built) this._build();
      if (!this._loadedAt || Date.now() - this._loadedAt > REFRESH_MS) this._load();
      this._live();
    }

    set active(active) {
      this._active = active;
    }

    connectedCallback() {
      if (!this._resize && window.ResizeObserver) {
        this._resize = new ResizeObserver(() => {
          if (this._built && this.offsetWidth && this.offsetWidth !== this._width) this._draw();
        });
        this._resize.observe(this);
      }
    }

    disconnectedCallback() {
      if (this._resize) this._resize.disconnect();
      this._resize = null;
    }

    _id(role) {
      return (this._cfg.entities || {})[role];
    }
    _st(role) {
      const id = this._id(role);
      return id ? this._hass.states[id] : undefined;
    }
    _$(sel) {
      return this.shadowRoot.querySelector(sel);
    }
    _lang() {
      return (this._hass.locale && this._hass.locale.language) || this._hass.language || "de";
    }
    _fmt(value, digits = 1) {
      return value === null ? "–" : value.toLocaleString(this._lang(), { minimumFractionDigits: digits, maximumFractionDigits: digits });
    }
    _kwh(value) {
      return value === null ? "–" : `${this._fmt(value, value < 100 ? 1 : 0)} kWh`;
    }
    _money(kwh) {
      const price = num(this._st("price"));
      if (kwh === null || price === null) return "";
      const currency = (this._hass.config && this._hass.config.currency) || "EUR";
      return (kwh * price).toLocaleString(this._lang(), { style: "currency", currency });
    }
    _date(d, options) {
      return d.toLocaleDateString(this._lang(), options);
    }

    _build() {
      this._built = true;
      this.shadowRoot.innerHTML = `
        <style>${CSS}${ENERGY_CSS}</style>
        <div class="stack">
          <div class="card">
            <div class="card-head">
              <div><div class="label" id="c-label">–</div><div class="hero" id="c-total">–</div><div class="sub" id="c-cost"></div></div>
              <div class="controls">
                <nav class="tabs">${RANGES.map(([id, label]) => `<button data-range="${id}">${label}</button>`).join("")}</nav>
                <button class="round" data-move="-1" aria-label="früher">‹</button>
                <button class="round" data-move="1" aria-label="später">›</button>
              </div>
            </div>
            <div class="chart" id="bars"></div>
            <details><summary>Werte als Tabelle</summary><table id="table"></table></details>
          </div>
          <div class="two">
            <div class="card">
              <div class="label">Kosten</div>
              <div id="sums"></div>
              <div class="row" id="price-row"><span class="k">Strompreis je kWh</span>
                <span class="stepper"><button class="round" data-price="-1" aria-label="günstiger">−</button>
                  <span class="val" id="price">–</span>
                  <button class="round" data-price="1" aria-label="teurer">+</button></span></div>
            </div>
            <div class="card">
              <div class="label">Leistung heute</div>
              <div class="hero" id="p-now">–</div>
              <div class="chart" id="power"></div>
            </div>
          </div>
          <div class="card">
            <div class="label">Laufzeit heute</div>
            <div id="runs"></div>
          </div>
          <div class="card" id="heat-card" hidden>
            <div class="label">Wärme</div>
            <div id="heat"></div>
            <div class="note">Aus den Temperaturen von Frischluft, nach Wärmetauscher und Zuluft sowie der Luftmenge der laufenden Stufe berechnet.
              Die Luftmenge steht im Einregulierungsprotokoll; bis du sie unter Einstellungen → Lüftung einträgst, gelten Schätzwerte.
              Der COP gilt für das ganze Gerät einschließlich Ventilatoren.</div>
          </div>
          <div class="note">Gemessen wird die Stromaufnahme, die die Anlage meldet; Home Assistant summiert sie zum Verbrauch.
            Die Tageswerte stammen aus der Langzeitstatistik und wachsen stündlich.</div>
        </div>`;
      this.shadowRoot.querySelectorAll("[data-range]").forEach((b) =>
        b.addEventListener("click", () => {
          this._range = b.dataset.range;
          this._offset = 0;
          this._load();
        })
      );
      this.shadowRoot.querySelectorAll("[data-move]").forEach((b) =>
        b.addEventListener("click", () => {
          this._offset = Math.min(0, this._offset + Number(b.dataset.move));
          this._load();
        })
      );
      this.shadowRoot.querySelectorAll("[data-price]").forEach((b) =>
        b.addEventListener("click", () => {
          const current = this._price ?? num(this._st("price"));
          if (current === null) return;
          this._price = Math.max(0, Math.round((current + Number(b.dataset.price) / 100) * 100) / 100);
          clearTimeout(this._priceTimer);
          this._priceTimer = setTimeout(() => {
            this._hass
              .callService("number", "set_value", { entity_id: this._id("price"), value: this._price })
              .catch((err) => alert(`Proxon: ${err.message || err}`))
              .finally(() => (this._price = undefined));
          }, SEND_DELAY_MS);
          this._live();
        })
      );
    }

    async _statistics(from, to, period) {
      const id = this._id("energy");
      const result = await this._hass.callWS({
        type: "recorder/statistics_during_period",
        start_time: from.toISOString(),
        end_time: to.toISOString(),
        statistic_ids: [id],
        period,
        types: ["change"],
        units: { energy: "kWh" },
      });
      return (result[id] || []).map((r) => ({ start: new Date(r.start), kwh: Math.max(r.change || 0, 0) }));
    }

    async _load() {
      this._loadedAt = Date.now();
      const run = (this._run = (this._run || 0) + 1);
      const now = new Date();
      const period = periodOf(this._range, this._offset, now);
      this.shadowRoot.querySelectorAll("[data-range]").forEach((b) => b.classList.toggle("on", b.dataset.range === this._range));
      this._$('[data-move="1"]').disabled = this._offset >= 0;
      try {
        if (!this._id("energy")) throw new Error("Der Sensor „Energieverbrauch“ ist deaktiviert.");
        const newYear = new Date(now.getFullYear(), 0, 1);
        const today = startOfDay(now);
        const ids = RUNS.map(([role]) => this._id(role)).concat(this._id("power")).filter(Boolean);
        const [shown, days, history] = await Promise.all([
          this._statistics(period.from, period.to, this._range === "year" ? "month" : "day"),
          this._statistics(monday(now) < newYear ? monday(now) : newYear, addDays(today, 1), "day"),
          this._hass.callWS({
            type: "history/history_during_period",
            start_time: today.toISOString(),
            entity_ids: ids,
            minimal_response: true,
            no_attributes: true,
            significant_changes_only: false,
          }),
        ]);
        if (run !== this._run) return; // a newer request is on its way
        this._data = { period, shown, days, history, today, error: null };
      } catch (err) {
        if (run !== this._run) return;
        this._data = { period, shown: [], days: [], history: {}, today: startOfDay(now), error: err.message || String(err) };
      }
      this._draw();
      this._live();
    }

    // the values that follow the states: current power, price and the costs
    _live() {
      if (!this._built) return;
      const power = num(this._st("power"));
      this._$("#p-now").innerHTML = power === null ? "–" : `${esc(this._fmt(power, 0))}<small>W</small>`;
      const price = this._price ?? num(this._st("price"));
      this._$("#price-row").hidden = !this._st("price");
      this._$("#price").textContent = price === null ? "–" : this._fmt(price, 2);
      this._heat();
      if (this._data) this._sums();
    }

    // heat of exchanger and heat pump now and today, from the calculated sensors
    _heat() {
      const card = this._$("#heat-card");
      const value = (role, digits, unit) => {
        const n = num(this._st(role));
        return n === null ? "–" : `${this._fmt(n, digits)} ${unit}`;
      };
      card.hidden = !this._id("heat_hx");
      if (card.hidden) return;
      const rows = [
        ["Wärmetauscher", value("heat_hx", 0, "W"), value("heat_hx_today", 2, "kWh")],
        ["Wärmepumpe", value("heat_hp", 0, "W"), value("heat_hp_today", 2, "kWh")],
        ["Anteil Wärmetauscher", value("heat_share", 0, "%"), ""],
        ["COP Gesamtgerät", value("cop", 2, ""), value("cop_today", 2, "") + " heute"],
        ["Wärmepreis heute", value("heat_price", 1, "ct/kWh"), ""],
        ["Luftmenge", value("air_volume", 0, "m³/h"), ""],
      ];
      this._$("#heat").innerHTML = rows
        .map(([label, now, today]) => `<div class="sum"><div>${esc(label)}${today ? `<div class="sub">${esc(today)}</div>` : ""}</div><b>${esc(now)}</b></div>`)
        .join("");
    }

    _sums() {
      const { days, shown } = this._data;
      const now = new Date();
      const total = (from) => (days.length ? days.filter((d) => d.start >= from).reduce((sum, d) => sum + d.kwh, 0) : null);
      const today = startOfDay(now);
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
      const newYear = new Date(now.getFullYear(), 0, 1);
      const first = days.find((d) => d.start >= newYear);
      const since = first && first.start > newYear ? ` (seit ${this._date(first.start, { day: "2-digit", month: "2-digit" })})` : "";
      const month = this._date(now, { month: "long" });
      const rows = [
        ["Heute", total(today)],
        ["Diese Woche", total(monday(now))],
        [month, total(monthStart)],
        [`${now.getFullYear()}${since}`, total(newYear)],
      ];
      // projection of the running month from the days that have data; too uncertain in its first days
      const begin = first && first.start > monthStart ? first.start : monthStart;
      const elapsed = (now - begin) / DAY_MS;
      const length = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
      if (elapsed >= 3 && total(monthStart)) rows.push([`${month}, hochgerechnet`, (total(monthStart) / elapsed) * length]);
      this._$("#sums").innerHTML = rows
        .map(([label, kwh]) => `<div class="sum"><div>${esc(label)}<div class="sub">${esc(this._kwh(kwh))}</div></div><b>${esc(this._money(kwh))}</b></div>`)
        .join("");
      const shownTotal = shown.length ? shown.reduce((sum, d) => sum + d.kwh, 0) : null;
      this._$("#c-total").innerHTML =
        shownTotal === null ? "–" : `${esc(this._fmt(shownTotal, shownTotal < 100 ? 1 : 0))}<small>kWh</small>`;
      this._$("#c-cost").textContent = this._money(shownTotal);
    }

    _draw() {
      if (!this._data) return;
      this._width = this.offsetWidth;
      this._drawBars();
      this._drawPower();
      this._drawRuns();
    }

    _periodLabel(from) {
      if (this._range === "year") return String(from.getFullYear());
      if (this._range === "month") return this._date(from, { month: "long", year: "numeric" });
      const day = { day: "numeric", month: "short" };
      return this._offset === 0 ? "Diese Woche" : `${this._date(from, day)} – ${this._date(addDays(from, 6), day)}`;
    }

    // gridlines and y labels shared by both charts
    _axis(scale, width, left, height, digits) {
      let out = "";
      for (let v = 0; v <= scale.top + scale.step / 2; v += scale.step) {
        const y = height - (v / scale.top) * height;
        out += `<line class="grid-line" x1="${left}" y1="${y}" x2="${width}" y2="${y}"/>
          <text class="tick" x="${left - 6}" y="${y + 4}" text-anchor="end">${esc(this._fmt(v, digits))}</text>`;
      }
      return out;
    }

    _tooltip(box, x, width, text) {
      let tip = box.querySelector(".tip");
      if (!text) return tip && tip.remove();
      if (!tip) tip = box.appendChild(Object.assign(document.createElement("div"), { className: "tip" }));
      tip.textContent = text;
      const half = tip.offsetWidth / 2;
      tip.style.left = `${Math.min(Math.max(x, half), width - half)}px`;
    }

    _drawBars() {
      const { period, shown, error } = this._data;
      const box = this._$("#bars");
      this._$("#c-label").textContent = this._periodLabel(period.from);
      const key = (d) => (this._range === "year" ? `${d.getFullYear()}-${d.getMonth()}` : d.toDateString());
      const values = new Map(shown.map((d) => [key(d.start), d.kwh]));
      const name = (d) =>
        this._range === "year" ? this._date(d, { month: "long" }) : this._date(d, { weekday: "short", day: "numeric", month: "numeric" });
      this._$("#table").innerHTML = period.slots
        .filter((d) => values.has(key(d)))
        .map((d) => `<tr><td>${esc(name(d))}</td><td>${esc(this._kwh(values.get(key(d))))}</td><td>${esc(this._money(values.get(key(d))))}</td></tr>`)
        .join("");
      if (error || !shown.length) {
        box.innerHTML = `<div class="empty">${esc(error || "Für diesen Zeitraum gibt es keine Daten.")}</div>`;
        return;
      }
      const width = box.clientWidth || 600;
      const left = 36;
      const height = 180;
      const scale = niceScale(Math.max(...values.values()));
      const slot = (width - left) / period.slots.length;
      const bar = Math.min(24, Math.max(3, slot - 2));
      const nowKey = key(new Date());
      const every = this._range === "month" ? Math.ceil(24 / slot) : 1;
      const columns = period.slots.map((d, i) => {
        const x = left + i * slot;
        const kwh = values.get(key(d));
        const h = kwh ? Math.max((kwh / scale.top) * height, 1) : 0;
        const r = Math.min(4, bar / 2, h);
        const bx = x + (slot - bar) / 2;
        const label =
          this._range === "week" ? this._date(d, { weekday: "short" }) : this._range === "month" ? d.getDate() : this._date(d, { month: "narrow" });
        return `<rect class="col" x="${x}" y="0" width="${slot}" height="${height}" data-i="${i}"/>
          ${h ? `<path class="bar ${key(d) === nowKey ? "running" : ""}" pointer-events="none" d="M${bx} ${height} v${r - h} q0 ${-r} ${r} ${-r} h${bar - 2 * r} q${r} 0 ${r} ${r} v${h - r} z"/>` : ""}
          ${i % every === 0 ? `<text class="tick" x="${x + slot / 2}" y="${height + 16}" text-anchor="middle">${esc(label)}</text>` : ""}`;
      });
      box.innerHTML = `<svg viewBox="0 0 ${width} ${height + 20}" height="${height + 20}" role="img" aria-label="Verbrauch in Kilowattstunden">
        ${this._axis(scale, width, left, height, scale.step < 1 ? 1 : 0)}${columns.join("")}</svg>`;
      box.querySelectorAll(".col").forEach((col) => {
        const d = period.slots[Number(col.dataset.i)];
        const show = () => {
          const kwh = values.has(key(d)) ? values.get(key(d)) : null;
          const text = `${name(d)}: ${this._kwh(kwh)}${kwh === null ? "" : ` · ${this._money(kwh)}`}${key(d) === nowKey ? " (läuft)" : ""}`;
          this._tooltip(box, left + (Number(col.dataset.i) + 0.5) * slot, width, text);
        };
        col.addEventListener("pointerenter", show);
        col.addEventListener("click", show);
        col.addEventListener("pointerleave", () => this._tooltip(box));
      });
    }

    // power of the day as 5 minute means, weighted by how long each value held
    _drawPower() {
      const { history, today } = this._data;
      const box = this._$("#power");
      const bucket = 5 * 60 * 1000;
      const start = today.getTime();
      const sum = new Array(288).fill(0);
      const time = new Array(288).fill(0);
      spans(history[this._id("power")], start, Date.now()).forEach((span) => {
        const watts = Number(span.state);
        if (!Number.isFinite(watts)) return;
        for (let i = Math.floor((span.from - start) / bucket); i < 288 && start + i * bucket < span.to; i++) {
          const part = Math.min(span.to, start + (i + 1) * bucket) - Math.max(span.from, start + i * bucket);
          sum[i] += watts * part;
          time[i] += part;
        }
      });
      const points = sum.map((v, i) => (time[i] ? [i, v / time[i]] : null)).filter(Boolean);
      if (points.length < 2) {
        box.innerHTML = `<div class="empty">Noch keine Messwerte für heute.</div>`;
        return;
      }
      const width = box.clientWidth || 400;
      const left = 44;
      const height = 130;
      const scale = niceScale(Math.max(...points.map((p) => p[1])));
      const x = (i) => left + ((i + 0.5) / 288) * (width - left);
      const y = (w) => height - (w / scale.top) * height;
      const line = points.map(([i, w], n) => `${n ? "L" : "M"}${x(i).toFixed(1)} ${y(w).toFixed(1)}`).join("");
      const hours = [0, 6, 12, 18, 24]
        .map((h) => `<text class="tick" x="${left + (h / 24) * (width - left)}" y="${height + 16}" text-anchor="${h === 24 ? "end" : "middle"}">${h} Uhr</text>`)
        .join("");
      box.innerHTML = `<svg viewBox="0 0 ${width} ${height + 20}" height="${height + 20}" role="img" aria-label="Leistung heute in Watt">
        ${this._axis(scale, width, left, height, 0)}${hours}
        <path class="area" d="${line}L${x(points[points.length - 1][0])} ${height}L${x(points[0][0])} ${height}Z"/>
        <path class="line" d="${line}"/>
        <line class="cross" y1="0" y2="${height}" visibility="hidden"/></svg>`;
      const svg = box.querySelector("svg");
      const cross = box.querySelector(".cross");
      const move = (e) => {
        const at = ((e.clientX - svg.getBoundingClientRect().left - left) / (width - left)) * 288;
        const [i, w] = points.reduce((a, b) => (Math.abs(b[0] - at) < Math.abs(a[0] - at) ? b : a));
        cross.setAttribute("x1", x(i));
        cross.setAttribute("x2", x(i));
        cross.setAttribute("visibility", "visible");
        const clock = new Date(start + i * bucket).toLocaleTimeString(this._lang(), { hour: "2-digit", minute: "2-digit" });
        this._tooltip(box, x(i), width, `${clock} · ${this._fmt(w, 0)} W`);
      };
      svg.addEventListener("pointermove", move);
      svg.addEventListener("pointerdown", move);
      svg.addEventListener("pointerleave", () => {
        cross.setAttribute("visibility", "hidden");
        this._tooltip(box);
      });
    }

    // hours and starts since midnight, with a bar showing when it ran
    _drawRuns() {
      const { history, today } = this._data;
      const start = today.getTime();
      const end = Date.now();
      const rows = RUNS.filter(([role]) => this._id(role)).map(([role, label, isOn]) => {
        let ran = 0;
        let starts = 0;
        let was = null; // null until the first known state: running at midnight is not a start
        const blocks = []; // [from, to] of the running times, neighbouring rows joined
        spans(history[this._id(role)], start, end).forEach((span) => {
          if (span.state === "unavailable" || span.state === "unknown") return;
          const on = isOn(span.state);
          if (on) {
            ran += span.to - span.from;
            if (was === false) starts += 1;
            const last = blocks[blocks.length - 1];
            if (last && span.from - last[1] < 1000) last[1] = span.to;
            else blocks.push([span.from, span.to]);
          }
          was = on;
        });
        const percent = (ms) => ((ms / DAY_MS) * 100).toFixed(2);
        const bars = blocks.map(([from, to]) => `<i style="left:${percent(from - start)}%;width:${percent(to - from)}%"></i>`).join("");
        const known = was !== null;
        const summary = known ? `${this._fmt(ran / 3600000, 1)} h · ${starts} ${starts === 1 ? "Start" : "Starts"}` : "–";
        return `<div class="run"><div class="head"><span>${label}</span><b>${esc(summary)}</b></div><div class="track">${bars}</div></div>`;
      });
      this._$("#runs").innerHTML = rows.join("") + `<div class="hours"><span>0 Uhr</span><span>12 Uhr</span><span>24 Uhr</span></div>`;
    }
  }

  if (!customElements.get("proxon-fwt-energy")) customElements.define("proxon-fwt-energy", ProxonFwtEnergy);

  if (!customElements.get("proxon-fwt-panel")) customElements.define("proxon-fwt-panel", ProxonFwtPanel);
})();
