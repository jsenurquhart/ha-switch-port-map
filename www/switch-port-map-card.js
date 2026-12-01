// Switch Port Map card — front-panel drawing of the core switch with live link/activity lights.
// Port labels come from the card config. Live data comes from `ports_entity` (default
// sensor.core_switch_ports, attribute `ports`: {n: {s, spd, dx, rx, tx}}), falling back to the
// per-port sensor.switch_port_<n>_* up/down sensors.
//
// type: custom:switch-port-map-card
// title: Core Switch
// subtitle: Cisco SG350-28P · 192.168.1.2
// ports:
//   1: { cls: smart, name: PoE camera, sub: .20 · PoE, detail: Front door camera, addr: 192.168.1.20 }
//   ...
// stats: [sensor.core_switch_uptime, ...]   (optional header chips)

const GROUPS = {
  infra: "Network infrastructure",
  smart: "Smart home / cameras",
  pc: "Computers",
  unknown: "Unknown / needs attention",
};

// Below this much traffic (kbit/s) a port counts as idle: broadcasts alone are ~5 kbit/s.
const ACTIVE_KBPS = 20;

const speedLabel = (mbps) => (!mbps ? "" : mbps >= 1000 ? `${mbps / 1000}G` : `${mbps}M`);
const rate = (kbps) => (kbps == null ? "–" : kbps >= 1000 ? `${(kbps / 1000).toFixed(1)}M` : `${kbps}k`);

class SwitchPortMapCard extends HTMLElement {
  setConfig(config) {
    if (!config.ports) throw new Error("ports is required");
    this._config = {
      total: 24, uplinks: [25, 26, 27, 28], sfp: [27, 28],
      ports_entity: "sensor.core_switch_ports", ...config,
    };
    this._built = null;
  }

  getCardSize() { return 9; }
  getGridOptions() { return { columns: "full", min_columns: 12 }; }

  set hass(hass) {
    this._hass = hass;
    const dark = !!hass.themes?.darkMode;
    if (this._built !== dark) {
      this._build(dark);
      this._built = dark;
      this._sig = null;
    }
    const live = hass.states[this._config.ports_entity];
    const sig = JSON.stringify([live?.last_updated, (this._config.stats || []).map((e) => hass.states[e]?.state),
      Object.keys(this._config.ports).map((n) => this._fallback(n))]);
    if (sig !== this._sig) {
      this._sig = sig;
      this._update();
    }
  }

  _entity(n) {
    const prefix = `sensor.switch_port_${n}_`;
    return Object.keys(this._hass.states).find((e) => e.startsWith(prefix));
  }

  _fallback(n) {
    const e = this._entity(n);
    return e ? this._hass.states[e].state : null;
  }

  // {s, spd, dx, rx, tx} for a port, from the combined sensor or the per-port sensor
  _live(n) {
    const all = this._hass.states[this._config.ports_entity]?.attributes?.ports;
    if (all && all[n]) return all[n];
    const s = this._fallback(n);
    return s ? { s } : null;
  }

  _portHtml(n, bottom) {
    const p = this._config.ports[n];
    const sfp = this._config.sfp.includes(n);
    const label = p ? `${p.name}<small>${p.sub || ""}</small>` : sfp ? "SFP<small>free</small>" : "free";
    const cls = `port ${p ? "used " + (p.cls || "unknown") : "free"}${bottom ? " bot" : ""}${sfp ? " sfp" : ""}`;
    return `<div class="${cls}" data-port="${n}">
      <div class="num">${n}</div>
      <div class="jack"><i class="led link"></i><i class="led act"></i><span class="spd"></span></div>
      <div class="tag">${label}</div>
    </div>`;
  }

  _build(dark) {
    const c = this._config;
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });

    let bank = "";
    for (let n = 1; n <= c.total; n++) bank += this._portHtml(n, n % 2 === 0);
    const uplinks = c.uplinks.map((n) => this._portHtml(n, n % 2 === 0)).join("");

    const used = Object.keys(c.ports).map(Number);
    const free = [];
    for (let n = 1; n <= c.total; n++) if (!used.includes(n)) free.push(n);

    const groups = Object.entries(GROUPS).map(([cls, title]) => {
      const rows = Object.entries(c.ports).filter(([, p]) => (p.cls || "unknown") === cls);
      if (!rows.length) return "";
      return `<section class="group ${cls}"><h2>${title}</h2><ul>${rows.map(([n, p]) =>
        `<li data-port="${n}"><b>gi${n}</b><span>${p.detail || p.name}${p.addr ? `<small>${p.addr}</small>` : ""}</span>
          <em class="live"></em></li>`).join("")}</ul></section>`;
    }).join("");

    this.shadowRoot.innerHTML = `<style>${STYLE}</style>
      <ha-card class="${dark ? "dark" : ""}">
        <header>
          <div>
            <h1>${c.title || "Core Switch"}</h1>
            ${c.subtitle ? `<div class="sub">${c.subtitle}</div>` : ""}
          </div>
          <div class="chips"></div>
        </header>
        <div class="panel-scroll"><div class="panel">
          <div class="brand">${c.model || "SG350-28P"}</div>
          <div class="bank">${bank}</div>
          <div class="uplinks">${uplinks}</div>
        </div></div>
        <div class="legend">
          <span class="infra"><i></i>Infrastructure</span>
          <span class="smart"><i></i>Smart home / cameras</span>
          <span class="pc"><i></i>Computers</span>
          <span><i class="led link g1"></i>1 Gbit link</span>
          <span><i class="led link g100"></i>100 / 10 Mbit link</span>
          <span><i class="led act on" style="--blink:.5s"></i>Activity</span>
        </div>
        <div class="ref">${groups}
          <section class="group free"><h2>Free</h2><ul>
            <li><b>RJ45</b><span>${free.join(", ")}</span><em>PoE</em></li>
            <li><b>SFP</b><span>${c.sfp.join(", ")}</span><em>fiber</em></li>
          </ul></section>
        </div>
      </ha-card>`;

    this.shadowRoot.addEventListener("click", (ev) => {
      const el = ev.target.closest("[data-port], [data-entity]");
      if (!el) return;
      const id = el.dataset.entity || (this._config.ports[el.dataset.port] && this._entity(el.dataset.port));
      if (id) this.dispatchEvent(new CustomEvent("hass-more-info", {
        detail: { entityId: id }, bubbles: true, composed: true,
      }));
    });
  }

  _update() {
    const c = this._config;
    const h = this._hass;
    const root = this.shadowRoot;
    let up = 0, used = 0;

    root.querySelectorAll(".port").forEach((el) => {
      const n = el.dataset.port;
      const p = c.ports[n];
      const l = this._live(n);
      const link = el.querySelector(".link"), act = el.querySelector(".act"), spd = el.querySelector(".spd");
      const isUp = l?.s === "up";
      if (p) { used++; if (isUp) up++; }

      link.className = "led link " + (!l ? "" : isUp ? (l.spd >= 1000 ? "g1" : "g100") : p ? "down" : "");
      spd.textContent = isUp ? speedLabel(l.spd) : "";
      const kbps = (l?.rx || 0) + (l?.tx || 0);
      if (isUp && kbps >= ACTIVE_KBPS) {
        // Busier port -> faster blink (1.2s idle-ish down to 0.12s at ~100 Mbit/s)
        const blink = Math.max(0.12, 1.2 - Math.log10(kbps / ACTIVE_KBPS) * 0.3);
        act.className = "led act on";
        act.style.setProperty("--blink", `${blink.toFixed(2)}s`);
      } else {
        act.className = "led act";
      }
      el.title = `gi${n}: ${p ? p.detail || p.name : "free"}` +
        (isUp ? ` — ${speedLabel(l.spd)} ${l.dx || ""}, ↓${rate(l.rx)} ↑${rate(l.tx)}bit/s` : l ? " — no link" : "");
    });

    root.querySelectorAll("li[data-port]").forEach((li) => {
      const l = this._live(li.dataset.port);
      const em = li.querySelector(".live");
      if (!l) { em.textContent = "—"; return; }
      em.innerHTML = l.s === "up"
        ? `<span class="st up">${speedLabel(l.spd) || "up"}</span>${l.dx === "half" ? " half" : ""}` +
          (l.rx != null ? ` · ↓${rate(l.rx)} ↑${rate(l.tx)}` : "")
        : `<span class="st down">down</span>`;
    });

    const chips = (c.stats || []).map((e) => {
      const s = h.states[e];
      if (!s) return "";
      const unit = s.attributes.unit_of_measurement || "";
      const name = (s.attributes.friendly_name || e).replace(/^Core Switch /, "");
      return `<span class="chip" data-entity="${e}"><b>${s.state}${unit ? " " + unit : ""}</b> ${name}</span>`;
    }).join("");
    root.querySelector(".chips").innerHTML =
      `<span class="chip ${up < used ? "bad" : "ok"}" data-entity="${c.ports_entity}"><b>${up}/${used}</b> ports up</span>${chips}`;
  }
}

const STYLE = `
ha-card {
  --chassis: #2b3138; --chassis-edge: #1d2228; --jack: #11151a; --jack-free: #3a424b;
  --infra: #2f6fb5; --infra-soft: #e3edf8; --smart: #1f8a63; --smart-soft: #e0f3eb;
  --pc: #7a5bb0; --pc-soft: #ece6f6; --unknown: #b7791f; --unknown-soft: #fbf0dc;
  --free: #8a949e; --free-soft: #eef0f2; --up: #2fb36d; --down: #e0453a;
  --led-g1: #3ee07a; --led-g100: #ffb020; --led-act: #7fe08a;
  --ink: var(--primary-text-color); --muted: var(--secondary-text-color); --line: var(--divider-color);
  padding: 16px; display: grid; gap: 14px;
}
ha-card.dark {
  --chassis: #2a3138; --chassis-edge: #0d1013; --jack: #0a0c0f; --jack-free: #3d464f;
  --infra: #6fa8e6; --infra-soft: #1d2d40; --smart: #4cc495; --smart-soft: #17322a;
  --pc: #ad92de; --pc-soft: #2a2340; --unknown: #e3a64a; --unknown-soft: #3a2d17;
  --free-soft: #242b32;
}
header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px 16px; }
h1 { margin: 0; font-size: 1.35rem; font-weight: 600; }
.sub { color: var(--muted); font-size: 0.8rem; font-family: ui-monospace, Menlo, monospace; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.chip { font-size: 0.78rem; color: var(--muted); border: 1px solid var(--line); border-radius: 999px; padding: 3px 10px; cursor: pointer; white-space: nowrap; }
.chip b { color: var(--ink); font-weight: 600; }
.chip.ok b { color: var(--up); } .chip.bad b { color: var(--down); }

.panel-scroll { overflow-x: auto; padding-bottom: 4px; }
.panel { min-width: 900px; background: var(--chassis); border: 2px solid var(--chassis-edge); border-radius: 6px;
  padding: 14px 16px 12px; display: grid; grid-template-columns: auto 1fr auto; gap: 16px; align-items: center; }
.brand { color: #c9d1d9; font-size: 0.8rem; letter-spacing: 0.12em; text-transform: uppercase; writing-mode: vertical-rl; transform: rotate(180deg); opacity: 0.8; }
.bank { display: grid; grid-template-columns: repeat(12, 1fr); grid-template-rows: auto auto; grid-auto-flow: column; gap: 6px; }
.uplinks { display: grid; grid-template-columns: repeat(2, 62px); grid-template-rows: auto auto; grid-auto-flow: column; gap: 6px; padding-left: 12px; border-left: 1px dashed #59626c; }
.port { display: grid; gap: 3px; }
.port.used { cursor: pointer; }
.num { font-family: ui-monospace, Menlo, monospace; font-size: 0.68rem; color: #c9d1d9; text-align: center; font-weight: 600; }
.jack { height: 30px; border-radius: 3px; background: var(--jack); border: 2px solid var(--c, var(--jack-free)); position: relative; }
.jack::after { content: ""; position: absolute; left: 50%; bottom: 3px; width: 40%; height: 7px; transform: translateX(-50%); border: 1.5px solid #3c444d; border-top: 0; }
.port.sfp .jack { height: 22px; } .port.sfp .jack::after { display: none; }
.jack .led { position: absolute; top: 3px; }
.jack .link { left: 4px; } .jack .act { right: 4px; }
.spd { position: absolute; left: 0; right: 0; top: 2px; text-align: center; font-family: ui-monospace, Menlo, monospace;
  font-size: 0.58rem; font-weight: 600; color: #c9d1d9; line-height: 1; pointer-events: none; }
.port.sfp .spd { top: 5px; }

.led { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: #262c33; }
.led.g1 { background: var(--led-g1); box-shadow: 0 0 6px var(--led-g1); }
.led.g100 { background: var(--led-g100); box-shadow: 0 0 6px var(--led-g100); }
.led.down { background: var(--down); box-shadow: 0 0 6px var(--down); }
.led.act.on { animation: blink var(--blink, .6s) steps(2, jump-none) infinite; }
@keyframes blink { 0% { background: var(--led-act); box-shadow: 0 0 6px var(--led-act); } 100% { background: #262c33; box-shadow: none; } }
.port.free .led:not(.g1):not(.g100):not(.on) { opacity: 0.4; }

.tag { min-height: 44px; border-radius: 2px; padding: 3px 3px 4px; background: var(--soft, var(--free-soft)); color: var(--ink);
  border-top: 3px solid var(--c, var(--free)); font-weight: 600; font-size: 0.72rem; line-height: 1.1; text-align: center; overflow-wrap: anywhere; }
.tag small { display: block; font-family: ui-monospace, Menlo, monospace; font-weight: 400; font-size: 0.6rem; color: var(--muted); margin-top: 2px; }
.port.free .tag { color: var(--muted); font-weight: 500; }
.bot .tag { order: 2; } .bot .jack { order: 1; } .bot .num { order: 3; }
.infra { --c: var(--infra); --soft: var(--infra-soft); }
.smart { --c: var(--smart); --soft: var(--smart-soft); }
.pc { --c: var(--pc); --soft: var(--pc-soft); }
.unknown { --c: var(--unknown); --soft: var(--unknown-soft); }
.group.free { --c: var(--free); }

.legend { display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: 0.8rem; color: var(--muted); }
.legend span { display: inline-flex; align-items: center; gap: 6px; }
.legend span > i:not(.led) { width: 12px; height: 12px; border-radius: 2px; background: var(--soft); border-top: 3px solid var(--c); }

.ref { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 14px 24px; }
.group h2 { font-size: 0.8rem; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--c);
  margin: 0 0 4px; padding-bottom: 4px; border-bottom: 2px solid var(--c); }
.group ul { list-style: none; margin: 0; padding: 0; }
.group li { display: grid; grid-template-columns: 2.6rem 1fr auto; gap: 10px; align-items: baseline; padding: 5px 0;
  border-bottom: 1px solid var(--line); font-size: 0.85rem; cursor: pointer; }
.group li b { font-family: ui-monospace, Menlo, monospace; font-size: 0.8rem; }
.group li span small { display: block; font-family: ui-monospace, Menlo, monospace; font-size: 0.7rem; color: var(--muted); }
.group li em { font-style: normal; font-family: ui-monospace, Menlo, monospace; font-size: 0.72rem; color: var(--muted); white-space: nowrap; }
.st.up { color: var(--up); font-weight: 600; } .st.down { color: var(--down); font-weight: 600; }
`;

customElements.define("switch-port-map-card", SwitchPortMapCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: "switch-port-map-card", name: "Switch Port Map", description: "Front-panel port map with live link, speed and activity lights" });
