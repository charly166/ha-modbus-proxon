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
    .intro { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; }
    .intro .left { min-width: 0; }
    svg.device { flex: none; width: 210px; height: auto; margin: 8px 4px 14px 0; overflow: visible; }
    svg.device .lbl { font-size: 9px; font-weight: 700; letter-spacing: .08em; fill: var(--muted); }
    svg.device .disp { font-size: 12px; font-weight: 700; fill: #e9eef4; }
    @media (max-width: 600px) { svg.device { display: none; } }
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
    .card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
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
    svg.schema { width: 100%; height: auto; display: block; margin: 4px 0 8px; overflow: visible; }
    svg text { fill: var(--text); font-family: inherit; }
    svg .t-label { font-size: 11px; font-weight: 600; letter-spacing: .08em; fill: var(--muted); }
    svg .t-val { font-size: 26px; font-weight: 700; }
    svg .t-small { font-size: 11px; fill: var(--muted); }
    .dash { stroke: var(--duct-dash); stroke-width: 2.5; stroke-linecap: round; stroke-dasharray: 2 10; fill: none;
      animation: flow var(--flow, 1.6s) linear infinite; }
    .still .dash { animation: none; }
    @keyframes flow { to { stroke-dashoffset: -24; } }
    .blades { transform-box: fill-box; transform-origin: center; animation: spin var(--spin, 1s) linear infinite; }
    .blades.stopped { animation: none; }
    @keyframes spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .dash, .blades { animation: none; } }
    .pills { display: flex; flex-wrap: wrap; gap: 8px; }
    .pill { padding: 6px 12px; border-radius: 999px; border: 1px solid var(--line); background: var(--chip); font-size: 13px; }
    .pill .k { color: var(--muted); }
    .pill b { font-weight: 600; }
    .pill.hidden { display: none; }
    .badge { display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; border-radius: 999px; font-size: 12px;
      font-weight: 600; background: rgba(242,153,74,.18); color: var(--text); }
    .badge.hidden { display: none; }
    .water { display: flex; gap: 24px; align-items: center; margin: 16px 0 12px; }
    .tank { position: relative; flex: none; width: 104px; height: 236px; border-radius: 52px; overflow: hidden;
      border: 1px solid var(--line); box-shadow: inset 0 0 0 4px rgba(255,255,255,.08), var(--shadow);
      color: #fff; font-size: 11px; text-align: center; }
    .tank .fill { position: absolute; inset: 0; }
    .tank .cap { position: absolute; top: 14px; left: 0; right: 0; font-weight: 700; font-size: 10px; opacity: .85; }
    .tank .m { position: absolute; top: 44%; left: 0; right: 0; }
    .tank .u { position: absolute; bottom: 16%; left: 0; right: 0; }
    .tank b { display: block; font-size: 12px; }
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
    .rooms { display: grid; grid-template-columns: repeat(auto-fill, minmax(168px, 1fr)); gap: 14px; }
    .room { border-radius: 24px; padding: 14px 14px 12px; }
    .room .top { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .room .name { font-weight: 600; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .room .icons { display: inline-flex; gap: 2px; color: var(--muted); --mdc-icon-size: 18px; flex: none; }
    .room .icons button { border: none; background: none; padding: 2px; color: inherit; cursor: pointer; border-radius: 6px; }
    .room .icons button[disabled] { cursor: default; }
    .room .icons .ready { color: var(--warm); }
    .room .icons .heating { color: var(--hot); }
    .room .icons .locked { color: var(--bad); }
    .room .icons .hidden { display: none; }
    .room .ist { font-size: 32px; font-weight: 700; margin: 8px 0 10px; letter-spacing: -.02em; }
    .room .ist small { font-size: 16px; font-weight: 600; vertical-align: top; margin-left: 1px; }
    .room .ctl { display: flex; align-items: center; justify-content: space-between; }
    .room .soll { text-align: center; line-height: 1.1; }
    .room .soll .k { display: block; font-size: 11px; color: var(--muted); }
    .room .soll .v { font-size: 15px; font-weight: 700; }
    .room .soll .v.sent { opacity: .6; }
    .room.off { opacity: .7; }
    .unavailable { opacity: .45; }
    .sheet-wrap { position: fixed; inset: 0; z-index: 10; display: none; align-items: center; justify-content: center;
      background: rgba(0,0,0,.35); padding: 16px; }
    .sheet-wrap.open { display: flex; }
    .sheet { width: min(440px, 100%); max-height: 90vh; overflow: auto; }
    .sheet h3 { margin: 0 0 4px; font-size: 18px; }
    .seg { display: flex; flex-wrap: wrap; gap: 8px; margin: 10px 0 18px; }
    .seg button { flex: 1 1 auto; min-width: 48px; padding: 10px 14px; border-radius: 14px; border: 1px solid var(--line);
      background: var(--btn); color: var(--text); font-size: 15px; font-weight: 600; cursor: pointer; }
    .seg button.on { background: var(--ok); color: #fff; border-color: transparent; }
    .seg button[disabled] { opacity: .4; cursor: default; }
    .close { float: right; }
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

  const FAN = `<g><circle r="13" fill="var(--glass-hi)" stroke="var(--line)"/><g class="blades">
    <path d="M0 0 C-3 -5 -2 -10 0 -10 C2 -10 3 -5 0 0Z M0 0 C5 -1 9 2 8 4 C7 6 2 4 0 0Z M0 0 C-2 4 -7 6 -8 4 C-9 2 -5 -1 0 0Z"
      fill="var(--text)" transform="scale(1.05)"/></g></g>`;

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
      const roomTile = (r) => `
        <div class="card room" data-room="${r.i}">
          <div class="top"><span class="name">${esc(r.name)}</span>
            <span class="icons">
              <ha-icon class="lock hidden" icon="mdi:lock-outline"></ha-icon>
              <button class="heat" title="Heizelement"><ha-icon icon="mdi:radiator"></ha-icon></button>
            </span></div>
          <div class="ist">–</div>
          <div class="ctl"><button class="round minus" aria-label="kälter">−</button>
            <div class="soll"><span class="k">Soll</span><span class="v">–</span></div>
            <button class="round plus" aria-label="wärmer">+</button></div>
        </div>`;

      this.shadowRoot.innerHTML = `
        <style>${CSS}</style>
        <div class="backdrop"></div>
        <div class="page">
          <div class="intro"><div class="left">
          <header><ha-menu-button class="menu"></ha-menu-button><h1>Zuhause</h1></header>
          <div class="chips">
            <span class="chip" id="c-out"><span class="k">Außen</span><b>–</b></span>
            <span class="chip" id="c-op"><span class="k">Betrieb</span><b>–</b></span>
            <span class="chip" id="c-state"><span class="dot"></span><b>–</b></span>
            <span class="chip hidden" id="c-boost"><span class="k">Intensivlüftung</span><b>–</b></span>
            <span class="chip hidden" id="c-cool"><span class="k">Kühlung</span><b>freigegeben</b></span>
          </div>
          </div>${this._device()}</div>
          <div class="grid">
            <div class="card" id="unit">
              <div class="card-head">
                <div><div class="label">Lüftungsanlage</div>
                  <div class="sub tap" id="u-level">–</div></div>
                <span class="toggle-pill">Intensivlüftung <button class="switch" id="u-boost" aria-label="Intensivlüftung"></button></span>
              </div>
              ${this._schema()}
              <div class="pills">
                <span class="pill" id="p-comp"><span class="k">Kompressor</span> <b>–</b></span>
                <span class="pill hidden" id="p-wrg"><span class="k">Wärmerückgewinnung</span> <b>–</b></span>
                <span class="pill hidden" id="p-hum"><span class="k">Feuchte</span> <b>–</b></span>
                <span class="pill hidden" id="p-co2"><span class="k">CO₂</span> <b>–</b></span>
              </div>
            </div>
            <div class="card" id="water">
              <div class="card-head"><div class="label">Warmwasser</div>
                <span class="badge hidden" id="w-badge"><ha-icon icon="mdi:fire" style="--mdc-icon-size:14px"></ha-icon><span>–</span></span></div>
              <div class="water">
                <div class="tank"><div class="fill" id="w-fill"></div>
                  <div class="cap">${TANK_LITERS} l</div>
                  <div class="m">Mitte<b id="w-mid">–</b></div><div class="u">Unten<b id="w-bot">–</b></div></div>
                <div class="facts">
                  <div><div class="big" id="w-liters">–</div><div class="sub" id="w-liters-sub">warm genug zum Duschen</div></div>
                  <div><div class="big" id="w-minutes">–</div><div class="sub">Duschen bei ${SHOWER_TEMP} °C (geschätzt)</div></div>
                  <div><div class="big" id="w-temp">–</div><div class="sub">Speicher Mitte</div></div>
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
            <h3>Lüftung</h3>
            <div class="label" style="margin-top:14px">Lüftungsstufe</div>
            <div class="seg" id="s-level"></div>
            <div class="label">Betriebsart</div>
            <div class="seg" id="s-mode"></div>
          </div>
        </div>`;

      this._menu = this._$("ha-menu-button");
      this._menu.hass = this._hass;
      this._menu.narrow = this._narrow;
      this._wire();
    }

    _device() {
      // our own drawing of the installation (no manufacturer images): the FWT unit with its four air ducts
      // (extract, supply, fresh, exhaust) and the T300 tank beside it, coloured live by their temperatures
      const duct = (x, id, label) => `
        <rect x="${x}" y="0" width="18" height="74" fill="#b9c0c8" id="${id}"/>
        ${[14, 34, 54].map((y) => `<rect x="${x - 1}" y="${y}" width="20" height="3" fill="rgba(0,0,0,.12)"/>`).join("")}
        <text x="${x + 9}" y="-6" text-anchor="middle" class="lbl">${label}</text>`;
      return `
        <svg class="device" viewBox="0 -16 262 196" aria-hidden="true">
          <defs>
            <linearGradient id="dvBody" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stop-color="#f4f6f8"/><stop offset="1" stop-color="#c9cfd6"/></linearGradient>
            <linearGradient id="dvTank" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stop-color="#aeb5bd"/><stop offset=".45" stop-color="#eef1f4"/><stop offset="1" stop-color="#9aa2ab"/></linearGradient>
            <linearGradient id="dvWater" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" id="dvW0" stop-color="#8a94a0"/><stop offset="1" id="dvW1" stop-color="#8a94a0"/></linearGradient>
          </defs>
          <line x1="0" y1="176" x2="262" y2="176" stroke="var(--line)" stroke-width="2"/>
          ${duct(22, "dv-ab", "AB")}${duct(52, "dv-zu", "ZU")}${duct(82, "dv-fr", "FR")}${duct(112, "dv-fo", "FO")}
          <rect x="8" y="70" width="140" height="100" rx="12" fill="url(#dvBody)" stroke="rgba(0,0,0,.18)"/>
          <rect x="18" y="80" width="84" height="54" rx="8" fill="#1d232c"/>
          <text x="60" y="104" text-anchor="middle" class="disp" id="dv-level">–</text>
          <text x="60" y="122" text-anchor="middle" class="disp" style="font-size:9px;opacity:.7" id="dv-mode"></text>
          <circle cx="126" cy="90" r="5" id="dv-led" fill="#8a94a0"/>
          <text x="140" y="164" text-anchor="end" class="lbl" style="fill:#5d6670">FWT 2.0</text>
          <rect x="12" y="170" width="8" height="6" fill="#7d858e"/><rect x="136" y="170" width="8" height="6" fill="#7d858e"/>
          <rect x="176" y="18" width="70" height="152" rx="20" fill="url(#dvTank)" stroke="rgba(0,0,0,.18)"/>
          <rect x="176" y="18" width="70" height="20" rx="10" fill="#2a313b"/>
          <rect x="203" y="52" width="16" height="92" rx="8" fill="rgba(0,0,0,.12)"/>
          <rect x="205" y="54" width="12" height="88" rx="6" fill="url(#dvWater)"/>
          <text x="211" y="162" text-anchor="middle" class="lbl" style="fill:#5d6670">T300</text>
        </svg>`;
    }

    _schema() {
      // two ducts crossing in the heat exchanger, drawn in the direction the air flows:
      // A: extract air (house, top left) -> exhaust air (outside, bottom right)
      // B: fresh air (outside, top right) -> supply air (house, bottom left)
      const A = "M40 70 H200 C262 70 270 130 300 160 C330 190 338 250 400 250 H560";
      const B = "M560 70 H400 C338 70 330 130 300 160 C270 190 262 250 200 250 H40";
      return `
        <svg class="schema" viewBox="0 0 600 320" id="schema">
          <defs>
            <linearGradient id="gA" gradientUnits="userSpaceOnUse" x1="40" y1="0" x2="560" y2="0">
              <stop offset="0" id="gA0"/><stop offset="1" id="gA1"/></linearGradient>
            <linearGradient id="gB" gradientUnits="userSpaceOnUse" x1="560" y1="0" x2="40" y2="0">
              <stop offset="0" id="gB0"/><stop offset="1" id="gB1"/></linearGradient>
          </defs>
          <rect x="215" y="62" width="170" height="196" rx="26" fill="var(--hx)" stroke="var(--line)"/>
          <path d="${A}" stroke="url(#gA)" stroke-width="16" fill="none" stroke-linecap="round" opacity=".9"/>
          <path d="${B}" stroke="url(#gB)" stroke-width="16" fill="none" stroke-linecap="round" opacity=".9"/>
          <g id="dashes"><path class="dash" d="${A}" id="dA"/><path class="dash" d="${B}" id="dB"/></g>
          <rect x="286" y="146" width="28" height="28" rx="5" transform="rotate(45 300 160)" fill="var(--glass-hi)" stroke="var(--line)"/>
          <text x="300" y="196" text-anchor="middle" class="t-small">Wärmetauscher</text>
          <rect id="hp" x="226" y="236" width="18" height="28" rx="5" fill="#8a94a0"/>
          <text x="235" y="282" text-anchor="middle" class="t-small" id="hp-t">Wärmepumpe</text>
          <g transform="translate(110 250)" id="fan-zu">${FAN}</g>
          <g transform="translate(490 250)" id="fan-ab">${FAN}</g>
          <text x="110" y="226" text-anchor="middle" class="t-small" id="rpm-zu">–</text>
          <text x="490" y="226" text-anchor="middle" class="t-small" id="rpm-ab">–</text>
          <text x="40" y="26" class="t-label">ABLUFT</text><text x="40" y="54" class="t-val" id="t-abluft">–</text>
          <text x="560" y="26" text-anchor="end" class="t-label">FRISCHLUFT</text>
          <text x="560" y="54" text-anchor="end" class="t-val" id="t-frisch">–</text>
          <text x="40" y="288" class="t-label">ZULUFT</text><text x="40" y="314" class="t-val" id="t-zuluft">–</text>
          <text x="560" y="288" text-anchor="end" class="t-label">FORTLUFT</text>
          <text x="560" y="314" text-anchor="end" class="t-val" id="t-fort">–</text>
          <text x="40" y="164" class="t-label">HAUS</text>
          <text x="560" y="164" text-anchor="end" class="t-label">AUSSEN</text>
        </svg>`;
    }

    _wire() {
      const root = this.shadowRoot;
      root.getElementById("u-boost").addEventListener("click", () => {
        const id = this._id("boost");
        if (id) this._call("switch", "toggle", { entity_id: id });
      });
      root.getElementById("u-level").addEventListener("click", () => this._openSheet());
      root.getElementById("s-close").addEventListener("click", () => this._closeSheet());
      root.getElementById("sheet").addEventListener("click", (e) => {
        if (e.target.id === "sheet") this._closeSheet();
      });
      root.getElementById("h-switch").addEventListener("click", () => {
        const id = this._id("heat_all");
        if (id && id.startsWith("switch.")) this._call("switch", "toggle", { entity_id: id });
      });

      const water = (delta) => {
        const id = this._id("water_target");
        const s = this._st(id);
        if (!s) return;
        const a = s.attributes;
        this._step("water", num(s), delta * (a.step || 1), a.min ?? 0, a.max ?? 100, (v) =>
          this._call("number", "set_value", { entity_id: id, value: v })
        );
      };
      root.getElementById("w-minus").addEventListener("click", () => water(-1));
      root.getElementById("w-plus").addEventListener("click", () => water(1));

      root.querySelectorAll(".room").forEach((tile) => {
        const room = this._cfg.rooms[Number(tile.dataset.room)];
        const step = (delta) => {
          const id = room.entities.climate;
          const s = this._st(id);
          if (!s) return;
          const a = s.attributes;
          const target = a.temperature ?? null;
          this._step(`room${tile.dataset.room}`, target, delta * (a.target_temp_step || 1), a.min_temp, a.max_temp, (v) =>
            this._call("climate", "set_temperature", { entity_id: id, temperature: v })
          );
        };
        tile.querySelector(".minus").addEventListener("click", () => step(-1));
        tile.querySelector(".plus").addEventListener("click", () => step(1));
        tile.querySelector(".heat").addEventListener("click", () => {
          if (room.entities.heat) this._call("switch", "toggle", { entity_id: room.entities.heat });
        });
      });
    }

    _openSheet() {
      this._sheetOpen = true;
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
      this._updateDevice();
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

    _updateUnit() {
      const t = {
        abluft: num(this._role("abluft")),
        zuluft: num(this._role("zuluft")),
        frisch: num(this._role("frischluft")),
        fort: num(this._role("fortluft")),
      };
      const root = this.shadowRoot;
      this._set("#t-abluft", this._deg(t.abluft));
      this._set("#t-zuluft", this._deg(t.zuluft));
      this._set("#t-frisch", this._deg(t.frisch));
      this._set("#t-fort", this._deg(t.fort));
      root.getElementById("gA0").setAttribute("stop-color", tempColor(t.abluft));
      root.getElementById("gA1").setAttribute("stop-color", tempColor(t.fort));
      root.getElementById("gB0").setAttribute("stop-color", tempColor(t.frisch));
      root.getElementById("gB1").setAttribute("stop-color", tempColor(t.zuluft));

      const rpmZu = num(this._role("fan_zu"));
      const rpmAb = num(this._role("fan_ab"));
      this._set("#rpm-zu", rpmZu === null ? "" : `${this._fmt(rpmZu, 0)} U/min`);
      this._set("#rpm-ab", rpmAb === null ? "" : `${this._fmt(rpmAb, 0)} U/min`);
      [
        ["#fan-zu .blades", rpmZu],
        ["#fan-ab .blades", rpmAb],
      ].forEach(([sel, rpm]) => {
        const el = this._$(sel);
        el.classList.toggle("stopped", !rpm);
        if (rpm) el.style.setProperty("--spin", `${Math.max(0.25, 900 / rpm).toFixed(2)}s`);
      });
      const rpm = Math.max(rpmZu || 0, rpmAb || 0);
      const schema = this._$("#schema");
      schema.classList.toggle("still", !rpm);
      if (rpm) schema.style.setProperty("--flow", `${Math.max(0.4, 2600 / rpm).toFixed(2)}s`);

      const komp = num(this._role("komp_rpm"));
      const vier = this._role("vierwege");
      const cooling = vier && vier.state === "kuehlen";
      const hp = this._$("#hp");
      hp.setAttribute("fill", komp ? (cooling ? "var(--cool)" : "var(--warm)") : "#8a94a0");
      this._set("#hp-t", komp ? (cooling ? "Wärmepumpe kühlt" : "Wärmepumpe heizt") : "Wärmepumpe aus");
      this._set("#p-comp b", komp ? `${this._fmt(komp, 0)} U/min` : "aus");

      // heat recovery from the extract air: share of the indoor/outdoor difference it gives up
      const wrgOk = t.abluft !== null && t.frisch !== null && t.fort !== null && t.abluft - t.frisch >= 3;
      this._$("#p-wrg").classList.toggle("hidden", !wrgOk);
      if (wrgOk) {
        const eta = Math.min(Math.max((t.abluft - t.fort) / (t.abluft - t.frisch), 0), 1);
        this._set("#p-wrg b", `${Math.round(eta * 100)} %`);
      }
      const hum = num(this._role("humidity"));
      this._$("#p-hum").classList.toggle("hidden", hum === null);
      if (hum !== null) this._set("#p-hum b", `${this._fmt(hum, 0)} %`);
      const co2 = num(this._role("co2"));
      this._$("#p-co2").classList.toggle("hidden", !co2);
      if (co2) this._set("#p-co2 b", `${this._fmt(co2, 0)} ppm`);

      const level = num(this._role("level"));
      this._set("#u-level", level === null ? "antippen zum Einstellen" : `Stufe ${level} · antippen zum Einstellen`);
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

    _updateDevice() {
      const color = (role) => tempColor(num(this._role(role)));
      [["#dv-ab", "abluft"], ["#dv-zu", "zuluft"], ["#dv-fr", "frischluft"], ["#dv-fo", "fortluft"]].forEach(([sel, role]) =>
        this._$(sel).setAttribute("fill", color(role))
      );
      const root = this.shadowRoot;
      root.getElementById("dvW0").setAttribute("stop-color", tempColor(num(this._role("water")), 30, 50));
      root.getElementById("dvW1").setAttribute("stop-color", tempColor(num(this._role("water_bottom")), 30, 50));
      const level = num(this._role("level"));
      this._set("#dv-level", level === null ? "–" : `Stufe ${level}`);
      const mode = this._role("mode");
      this._set("#dv-mode", mode ? this._stateText(mode) : "");
      const fault = num(this._role("stoerung"));
      this._$("#dv-led").setAttribute("fill", fault ? "var(--bad)" : fault === null ? "#8a94a0" : "var(--ok)");
    }

    _updateWater() {
      const mid = num(this._role("water"));
      const bot = num(this._role("water_bottom"));
      this._set("#w-mid", this._deg(mid));
      this._set("#w-bot", this._deg(bot));
      this._set("#w-temp", this._deg(mid));
      this._$("#w-fill").style.background = `linear-gradient(180deg, ${tempColor(mid, 30, 50)}, ${tempColor(bot, 30, 50)})`;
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
      const p = this._pendingValue("water", num(target));
      this._set("#w-target", p.value === null ? "–" : this._deg(p.value, 0));
      this._$("#w-target").classList.toggle("sent", p.sent);
      const a = (target && target.attributes) || {};
      this._$("#w-minus").disabled = p.value === null || p.value <= (a.min ?? -Infinity);
      this._$("#w-plus").disabled = p.value === null || p.value >= (a.max ?? Infinity);
    }

    _updateRooms() {
      this.shadowRoot.querySelectorAll(".room").forEach((tile) => {
        const idx = tile.dataset.room;
        const room = this._cfg.rooms[Number(idx)];
        const c = this._st(room.entities.climate);
        const unavailable = !c || c.state === "unavailable";
        tile.classList.toggle("unavailable", unavailable);
        tile.classList.toggle("off", !!c && c.state === "off");
        const a = (c && c.attributes) || {};
        const ist = a.current_temperature ?? null;
        const istEl = tile.querySelector(".ist");
        const istHtml = ist === null ? "–" : `${esc(this._fmt(ist))}<small>°</small>`;
        if (istEl.innerHTML !== istHtml) istEl.innerHTML = istHtml;

        const step = a.target_temp_step || 1;
        const p = this._pendingValue(`room${idx}`, a.temperature ?? null);
        const v = tile.querySelector(".soll .v");
        const txt = p.value === null ? "–" : this._deg(p.value, step < 1 ? 1 : 0);
        if (v.textContent !== txt) v.textContent = txt;
        v.classList.toggle("sent", p.sent);
        tile.querySelector(".minus").disabled = unavailable || p.value === null || p.value <= (a.min_temp ?? -Infinity);
        tile.querySelector(".plus").disabled = unavailable || p.value === null || p.value >= (a.max_temp ?? Infinity);

        const heat = this._st(room.entities.heat);
        const status = this._st(room.entities.heat_status);
        const btn = tile.querySelector(".heat");
        btn.classList.toggle("ready", !!heat && heat.state === "on");
        btn.classList.toggle("heating", !!status && status.state === "on");
        btn.disabled = !heat || heat.state === "unavailable";
        btn.title = !heat
          ? "kein Heizelement"
          : status && status.state === "on"
            ? "Heizelement heizt – antippen zum Sperren"
            : heat.state === "on"
              ? "Heizelement freigegeben – antippen zum Sperren"
              : "Heizelement gesperrt – antippen zum Freigeben";

        const lock = this._st(room.entities.lock);
        const lockEl = tile.querySelector(".lock");
        lockEl.classList.toggle("hidden", !lock);
        const locked = !!lock && lock.state === "on";
        lockEl.classList.toggle("locked", locked);
        lockEl.setAttribute("icon", locked ? "mdi:lock" : "mdi:lock-open-variant-outline");
        lockEl.title = locked ? "Bedienteil gesperrt" : "Bedienteil frei";
      });
    }

    _updateSheet() {
      const level = this._role("level");
      const segL = this._$("#s-level");
      if (level) {
        const a = level.attributes;
        const cur = num(level);
        const values = [];
        for (let v = a.min ?? 1; v <= (a.max ?? 4); v += a.step || 1) values.push(v);
        const html = values
          .map((v) => `<button data-v="${v}" class="${v === cur ? "on" : ""}">${this._fmt(v, 0)}</button>`)
          .join("");
        if (segL.innerHTML !== html) {
          segL.innerHTML = html;
          segL.querySelectorAll("button").forEach((b) =>
            b.addEventListener("click", () =>
              this._call("number", "set_value", { entity_id: this._id("level"), value: Number(b.dataset.v) })
            )
          );
        }
      }
      const mode = this._role("mode");
      const segM = this._$("#s-mode");
      if (mode) {
        const html = (mode.attributes.options || [])
          .map(
            (o) => `<button data-v="${esc(o)}" class="${o === mode.state ? "on" : ""}">${esc(this._stateText(mode, o))}</button>`
          )
          .join("");
        if (segM.innerHTML !== html) {
          segM.innerHTML = html;
          segM.querySelectorAll("button").forEach((b) =>
            b.addEventListener("click", () =>
              this._call("select", "select_option", { entity_id: this._id("mode"), option: b.dataset.v })
            )
          );
        }
      }
    }
  }

  if (!customElements.get("proxon-fwt-panel")) customElements.define("proxon-fwt-panel", ProxonFwtPanel);
})();
