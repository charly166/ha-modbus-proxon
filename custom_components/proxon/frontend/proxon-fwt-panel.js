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
    svg.schema { width: 100%; height: auto; display: block; margin: 6px 0 10px; overflow: visible; }
    svg text { font-family: inherit; }
    svg .t-label { font-size: 11px; font-weight: 700; letter-spacing: .08em; fill: var(--muted); }
    svg .t-val { font-size: 22px; font-weight: 700; fill: var(--text); }
    svg .t-dev { fill: #2a313b; }
    svg .t-disp { fill: #e9eef4; font-weight: 700; }
    .dash { stroke: rgba(255,255,255,.9); stroke-width: 3; stroke-linecap: round; stroke-dasharray: 2 12; fill: none;
      animation: flow var(--flow, 1.6s) linear infinite; }
    .still .dash { animation: none; }
    @keyframes flow { to { stroke-dashoffset: -28; } }
    @media (prefers-reduced-motion: reduce) { .dash { animation: none; } }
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
    .rooms { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 14px;
      --ha-card-background: transparent; --ha-card-border-width: 0; --ha-card-box-shadow: none; }
    .rc { border-radius: 24px; overflow: hidden; border: 1px solid var(--line); box-shadow: var(--shadow);
      background: linear-gradient(180deg, var(--glass-hi), var(--glass) 30%);
      backdrop-filter: blur(24px) saturate(1.4); -webkit-backdrop-filter: blur(24px) saturate(1.4); }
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
      // our own drawing of the installation (no manufacturer images): the FWT unit with its four air ducts on
      // top and the T300 tank beside it. Ducts and tank are coloured by their live temperatures; the dashes
      // run in the direction the air flows (extract and fresh air into the unit, supply and exhaust air out).
      const ducts = [
        ["ab", "ABLUFT", 95, "in"],
        ["zu", "ZULUFT", 175, "out"],
        ["fr", "FRISCHLUFT", 255, "in"],
        ["fo", "FORTLUFT", 335, "out"],
      ];
      const duct = ([id, label, x, dir]) => `
        <rect x="${x - 18}" y="74" width="36" height="88" fill="#8a94a0" id="d-${id}"/>
        ${[94, 118, 142].map((y) => `<rect x="${x - 20}" y="${y}" width="40" height="4" fill="rgba(0,0,0,.14)"/>`).join("")}
        <path class="dash" d="${dir === "in" ? `M${x} 74 V162` : `M${x} 162 V74`}"/>
        <text x="${x}" y="30" text-anchor="middle" class="t-label">${label}</text>
        <text x="${x}" y="60" text-anchor="middle" class="t-val" id="t-${id}">–</text>`;
      return `
        <svg class="schema" viewBox="0 0 600 360" id="schema">
          <defs>
            <linearGradient id="dvBody" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stop-color="#f4f6f8"/><stop offset="1" stop-color="#c3cad2"/></linearGradient>
            <linearGradient id="dvTank" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stop-color="#a9b1ba"/><stop offset=".45" stop-color="#eef1f4"/><stop offset="1" stop-color="#959ea8"/></linearGradient>
            <linearGradient id="dvWater" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" id="dvW0" stop-color="#8a94a0"/><stop offset="1" id="dvW1" stop-color="#8a94a0"/></linearGradient>
          </defs>
          <line x1="20" y1="352" x2="580" y2="352" stroke="var(--line)" stroke-width="2"/>
          ${ducts.map(duct).join("")}
          <rect x="40" y="160" width="350" height="186" rx="18" fill="url(#dvBody)" stroke="rgba(0,0,0,.18)"/>
          <rect x="58" y="178" width="186" height="104" rx="12" fill="#1d232c"/>
          <text x="151" y="222" text-anchor="middle" class="t-disp" style="font-size:24px" id="dv-level">–</text>
          <text x="151" y="250" text-anchor="middle" class="t-disp" style="font-size:12px;opacity:.75" id="dv-mode"></text>
          <circle cx="366" cy="184" r="7" id="dv-led" fill="#8a94a0"/>
          <rect x="262" y="206" width="16" height="26" rx="4" id="hp" fill="#8a94a0"/>
          <text x="286" y="224" class="t-dev" style="font-size:12px;font-weight:600" id="hp-t">Wärmepumpe</text>
          <text x="262" y="258" class="t-dev" style="font-size:11px" id="rpm-zu"></text>
          <text x="262" y="276" class="t-dev" style="font-size:11px" id="rpm-ab"></text>
          <text x="374" y="334" text-anchor="end" class="t-dev" style="font-size:11px;font-weight:700;letter-spacing:.08em">FWT 2.0</text>
          <rect x="48" y="344" width="14" height="8" fill="#7d858e"/><rect x="368" y="344" width="14" height="8" fill="#7d858e"/>
          <rect x="440" y="70" width="120" height="276" rx="34" fill="url(#dvTank)" stroke="rgba(0,0,0,.18)"/>
          <rect x="440" y="70" width="120" height="30" rx="15" fill="#2a313b"/>
          <rect x="486" y="128" width="28" height="170" rx="14" fill="rgba(0,0,0,.12)"/>
          <rect x="489" y="131" width="22" height="164" rx="11" fill="url(#dvWater)"/>
          <text x="500" y="122" text-anchor="middle" class="t-dev" style="font-size:12px;font-weight:700" id="dv-wmid">–</text>
          <text x="500" y="316" text-anchor="middle" class="t-dev" style="font-size:12px;font-weight:700" id="dv-wbot">–</text>
          <text x="500" y="336" text-anchor="middle" class="t-dev" style="font-size:11px;font-weight:700;letter-spacing:.08em">T300</text>
          <text x="500" y="30" text-anchor="middle" class="t-label">WARMWASSER</text>
          <text x="500" y="60" text-anchor="middle" class="t-val" id="t-w">–</text>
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
        ab: num(this._role("abluft")),
        zu: num(this._role("zuluft")),
        fr: num(this._role("frischluft")),
        fo: num(this._role("fortluft")),
      };
      Object.entries(t).forEach(([id, value]) => {
        this._set(`#t-${id}`, this._deg(value));
        this._$(`#d-${id}`).setAttribute("fill", tempColor(value));
      });

      const rpmZu = num(this._role("fan_zu"));
      const rpmAb = num(this._role("fan_ab"));
      this._set("#rpm-zu", rpmZu === null ? "" : `Zuluftlüfter ${this._fmt(rpmZu, 0)} U/min`);
      this._set("#rpm-ab", rpmAb === null ? "" : `Abluftlüfter ${this._fmt(rpmAb, 0)} U/min`);
      const rpm = Math.max(rpmZu || 0, rpmAb || 0);
      const schema = this._$("#schema");
      schema.classList.toggle("still", !rpm);
      if (rpm) schema.style.setProperty("--flow", `${Math.max(0.4, 2600 / rpm).toFixed(2)}s`);

      const komp = num(this._role("komp_rpm"));
      const vier = this._role("vierwege");
      const cooling = vier && vier.state === "kuehlen";
      this._$("#hp").setAttribute("fill", komp ? (cooling ? "var(--cool)" : "var(--warm)") : "#8a94a0");
      this._set("#hp-t", komp ? (cooling ? "Wärmepumpe kühlt" : "Wärmepumpe heizt") : "Wärmepumpe aus");
      this._set("#p-comp b", komp ? `${this._fmt(komp, 0)} U/min` : "aus");

      const level = num(this._role("level"));
      this._set("#dv-level", level === null ? "–" : `Stufe ${level}`);
      const mode = this._role("mode");
      this._set("#dv-mode", mode ? this._stateText(mode) : "");
      const fault = num(this._role("stoerung"));
      this._$("#dv-led").setAttribute("fill", fault ? "var(--bad)" : fault === null ? "#8a94a0" : "var(--ok)");

      const mid = num(this._role("water"));
      const bot = num(this._role("water_bottom"));
      this._set("#t-w", this._deg(mid));
      this._set("#dv-wmid", this._deg(mid));
      this._set("#dv-wbot", this._deg(bot));
      this.shadowRoot.getElementById("dvW0").setAttribute("stop-color", tempColor(mid, 30, 50));
      this.shadowRoot.getElementById("dvW1").setAttribute("stop-color", tempColor(bot, 30, 50));

      // heat recovery from the extract air: share of the indoor/outdoor difference it gives up
      const wrgOk = t.ab !== null && t.fr !== null && t.fo !== null && t.ab - t.fr >= 3;
      this._$("#p-wrg").classList.toggle("hidden", !wrgOk);
      if (wrgOk) {
        const eta = Math.min(Math.max((t.ab - t.fo) / (t.ab - t.fr), 0), 1);
        this._set("#p-wrg b", `${Math.round(eta * 100)} %`);
      }
      const hum = num(this._role("humidity"));
      this._$("#p-hum").classList.toggle("hidden", hum === null);
      if (hum !== null) this._set("#p-hum b", `${this._fmt(hum, 0)} %`);
      const co2 = num(this._role("co2"));
      this._$("#p-co2").classList.toggle("hidden", !co2);
      if (co2) this._set("#p-co2 b", `${this._fmt(co2, 0)} ppm`);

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
      (this._cards || []).forEach((card) => {
        card.hass = this._hass;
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
