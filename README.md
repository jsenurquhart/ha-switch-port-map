# Switch Port Map card for Home Assistant

A live front-panel port map for a **Cisco SG350-28P** (or any SNMP-capable managed switch) in Home Assistant.

Port numbers, labels, link speed and blinking activity lights for every port, refreshed every **10 seconds** over SNMP. It's one Python script and one custom Lovelace card: no HACS, no add-ons, no pip installs.

- **10 s** poll interval
- **1** SNMP request per port
- **0** dependencies

![Switch Port Map card showing a Cisco SG350-28P front panel with link and activity lights, and a port reference list grouped by device type](docs/screenshot.png)

*The card running on sample data, with made-up devices and addresses.*

## How it works

```mermaid
flowchart LR
    A["Switch<br/>SNMP v2c, read-only,<br/>answers only the HA IP"] --> B["switch_ports.py<br/>status, speed, duplex,<br/>byte counters for 28 ports"]
    B --> C["command_line sensor<br/>sensor.core_switch_ports<br/>attribute: ports"]
    C --> D["Custom card<br/>draws the front panel,<br/>traffic rate → blink speed"]
```

| Piece | File | Where it goes |
|---|---|---|
| Poller script | [`scripts/switch_ports.py`](scripts/switch_ports.py) | `/config/scripts/switch_ports.py` |
| Sensor | [`packages/core_switch.yaml`](packages/core_switch.yaml) | `/config/packages/` |
| Card | [`www/switch-port-map-card.js`](www/switch-port-map-card.js) | `/config/www/` |
| Card config | [`examples/card.yaml`](examples/card.yaml) | your dashboard |
| Optional extra sensors | [`packages/core_switch_extras.yaml`](packages/core_switch_extras.yaml) | `/config/packages/` |

---

## Step 1: Turn on SNMP on the switch

Create a **read-only** community and limit it to your Home Assistant host. SNMP v2c sends the community string in plain text, so don't reuse a password for it.

Over SSH or the console ([`examples/sg350-snmp.cli`](examples/sg350-snmp.cli)):

```text
configure terminal
snmp-server server
snmp-server community YOUR-RO-STRING ro 192.168.1.10
end
write memory
```

Replace `YOUR-RO-STRING` with your community and `192.168.1.10` with your Home Assistant IP.

In the web UI, the same settings are under **Security → TCP/UDP Services → SNMP Service** and **SNMP → Communities** (Basic, Read Only, management station = your HA IP).

> **Port numbering:** on the SG350-28P the SNMP ifIndex equals the port number: gi1–gi24 are 1–24, and the four uplinks are 25–28. On other models, check first:
>
> ```sh
> snmpwalk -v2c -c YOUR-RO-STRING 192.168.1.2 1.3.6.1.2.1.2.2.1.2
> ```

## Step 2: Add the poller script

Copy [`scripts/switch_ports.py`](scripts/switch_ports.py) to `/config/scripts/switch_ports.py`, and set `HOST` at the top to your switch's IP.

It speaks raw SNMP over UDP using only the Python standard library, so it runs inside the HA container without any installs. It reads the community from `secrets.yaml` and keeps the previous byte counters in `/tmp` to work out kbit/s.

Add the community to `/config/secrets.yaml`:

```yaml
switch_snmp_community: YOUR-RO-STRING
```

Test it from the HA terminal:

```sh
python3 /config/scripts/switch_ports.py
```

You should get one line of JSON such as `{"up": 12, "ports": {"1": {"s": "up", "spd": 1000, ...}}}`. Run it twice to see the `rx`/`tx` rates appear.

## Step 3: Create the sensor

If you don't use packages yet, add this to `configuration.yaml`:

```yaml
homeassistant:
  packages: !include_dir_named packages
```

Then copy [`packages/core_switch.yaml`](packages/core_switch.yaml) to `/config/packages/core_switch.yaml`:

```yaml
command_line:
  - sensor:
      name: "Core Switch Ports"
      unique_id: core_switch_ports
      command: "python3 /config/scripts/switch_ports.py"
      scan_interval: 10
      command_timeout: 8
      value_template: "{{ value_json.up }}"
      unit_of_measurement: "ports up"
      json_attributes:
        - ports
      icon: mdi:switch

recorder:
  exclude:
    entities:
      - sensor.core_switch_ports
```

The state is the number of ports up; the per-port data lives in the `ports` attribute. The recorder exclusion matters: without it HA writes a large attribute blob to the database every 10 seconds.

Restart Home Assistant. The attribute looks like:

```json
{"1": {"s": "up", "spd": 1000, "dx": "full", "rx": 812, "tx": 95}, "3": {"s": "down"}}
```

## Step 4: Install the card

1. Copy [`www/switch-port-map-card.js`](www/switch-port-map-card.js) to `/config/www/switch-port-map-card.js`.
2. Go to **Settings → Dashboards → ⋮ → Resources → Add resource**.
3. URL: `/local/switch-port-map-card.js?v=1`, type **JavaScript module**.

Bump `?v=` after every edit so browsers fetch the new copy.

## Step 5: Add the card and label your ports

Add a **Manual** card with [`examples/card.yaml`](examples/card.yaml):

```yaml
type: custom:switch-port-map-card
title: Core Switch
subtitle: Cisco SG350-28P · https://192.168.1.2
stats:                      # optional header chips, any entities
  - sensor.core_switch_router_uplink_in
  - sensor.core_switch_router_uplink_out
  - sensor.core_switch_poe_power
  - sensor.core_switch_uptime
ports:
  "1":  { cls: smart, name: PoE camera, sub: .20 · PoE, detail: Front door camera, addr: 192.168.1.20 }
  "6":  { cls: infra, name: Access point, sub: .5 · Living rm, detail: Mesh AP, living room, addr: 192.168.1.5 }
  "9":  { cls: pc,    name: Desktop, sub: .30, detail: Office desktop, addr: 192.168.1.30 }
  "25": { cls: infra, name: Server, sub: .10 · HA, detail: Home server running HA, addr: 192.168.1.10 }
  "26": { cls: infra, name: Router, sub: .1 · uplink, detail: Router, internet uplink, addr: 192.168.1.1 }
```

Ports you leave out show as **free**.

| Port key | Meaning |
|---|---|
| `cls` | Colour group: `infra`, `smart`, `pc` or `unknown` |
| `name` | Label on the port |
| `sub` | Small second line on the port |
| `detail` | Text in the reference list and tooltip |
| `addr` | IP shown in the reference list |

| Card option | Default |
|---|---|
| `total` | `24` |
| `uplinks` | `[25, 26, 27, 28]` |
| `sfp` | `[27, 28]` |
| `model` | `SG350-28P` |
| `ports_entity` | `sensor.core_switch_ports` |

**Reading the card:** the left LED is green for a 1 Gbit link, amber for 100/10 Mbit, red when a labelled port is down. The right LED blinks with traffic: faster blinking means more traffic. Hover a port for speed, duplex and rates.

Clicking a port opens the more-info dialog for a `sensor.switch_port_<n>_*` entity if you have one. The card also falls back to those sensors if the combined sensor is missing.

## Optional: header chips and per-port sensors

The `stats` chips are ordinary HA entities. [`packages/core_switch_extras.yaml`](packages/core_switch_extras.yaml) has SNMP sensors for:

- switch uptime (days)
- PoE power draw (W)
- router uplink throughput in and out (Mbit/s, byte counter on port 26 plus a `derivative` sensor)
- a per-port up/down sensor (copy it for each port you want alerts or click-through on)

Change `host:` and the port number (`.26`) to match your setup.

## OIDs used

Append `.<port>` to the per-port OIDs.

| Value | OID | Name |
|---|---|---|
| Link up/down | `1.3.6.1.2.1.2.2.1.8` | ifOperStatus |
| Speed, Mbit/s | `1.3.6.1.2.1.31.1.1.1.15` | ifHighSpeed |
| Duplex | `1.3.6.1.2.1.10.7.2.1.19` | dot3StatsDuplexStatus |
| Bytes in / out | `1.3.6.1.2.1.31.1.1.1.6` / `.10` | ifHCInOctets / ifHCOutOctets |
| PoE draw, W | `1.3.6.1.2.1.105.1.3.1.1.4.1` | pethMainPseConsumptionPower |

## Other switches

These are standard MIB-II and PoE MIB OIDs, so other managed switches (Netgear, TP-Link Omada, UniFi) should work after changing:

- `HOST` and `PORTS` in `switch_ports.py`
- `total`, `uplinks`, `sfp` and `model` in the card config

## Troubleshooting

| Symptom | Check |
|---|---|
| Sensor is `unknown` | Run the script from the HA terminal. A timeout means SNMP is off, the community is wrong, or the switch isn't allowing your HA IP. |
| No `rx`/`tx` values | Normal on the first run: rates need two polls. |
| Wrong ports light up | Your switch's ifIndex doesn't match port numbers; check with `snmpwalk` (Step 1). |
| Card says "Custom element doesn't exist" | Resource not added, or the browser cached an old copy: bump `?v=` and hard-refresh. |
| Database growing fast | The `recorder: exclude` block is missing. |

Works on Home Assistant 2025 and later.

## License

MIT, see [LICENSE](LICENSE).
