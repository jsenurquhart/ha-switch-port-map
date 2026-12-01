#!/usr/bin/env python3
"""Poll the core switch (SNMP v2c) for every port's link, speed, duplex and traffic.

Prints one JSON object for a command_line sensor:
  {"up": 12, "ports": {"1": {"s": "up", "spd": 100, "dx": "full", "rx": 812, "tx": 95}, ...}}
rx/tx are kbit/s since the previous poll (counters kept in /tmp between runs).
Raw SNMP over UDP so it needs nothing beyond the Python standard library.
"""
import json
import os
import re
import socket
import time

HOST = "192.168.1.2"  # your switch IP
PORTS = range(1, 29)
STATE_FILE = "/tmp/switch_ports_counters.json"

OIDS = {
    "s": "1.3.6.1.2.1.2.2.1.8.{n}",         # ifOperStatus: 1 up, 2 down
    "spd": "1.3.6.1.2.1.31.1.1.1.15.{n}",   # ifHighSpeed (Mbit/s)
    "dx": "1.3.6.1.2.1.10.7.2.1.19.{n}",    # dot3StatsDuplexStatus: 2 half, 3 full
    "in": "1.3.6.1.2.1.31.1.1.1.6.{n}",     # ifHCInOctets
    "out": "1.3.6.1.2.1.31.1.1.1.10.{n}",   # ifHCOutOctets
}


def community():
    with open("/config/secrets.yaml") as f:
        m = re.search(r"^switch_snmp_community:\s*['\"]?([^'\"\n]+)", f.read(), re.M)
    return m.group(1).strip()


def _len(n):
    if n < 128:
        return bytes([n])
    b = n.to_bytes((n.bit_length() + 7) // 8, "big")
    return bytes([0x80 | len(b)]) + b


def _tlv(t, v):
    return bytes([t]) + _len(len(v)) + v


def _oid(s):
    p = [int(x) for x in s.split(".")]
    b = bytes([40 * p[0] + p[1]])
    for x in p[2:]:
        o = [x & 0x7F]
        x >>= 7
        while x:
            o.insert(0, 0x80 | (x & 0x7F))
            x >>= 7
        b += bytes(o)
    return _tlv(6, b)


def _dec(b, i=0):
    t, l = b[i], b[i + 1]
    i += 2
    if l & 0x80:
        n = l & 0x7F
        l = int.from_bytes(b[i:i + n], "big")
        i += n
    return t, b[i:i + l], i + l


def snmp_get(comm, oids):
    vb = b"".join(_tlv(0x30, _oid(o) + b"\x05\x00") for o in oids)
    pdu = _tlv(0xA0, _tlv(2, b"\x01") + _tlv(2, b"\x00") + _tlv(2, b"\x00") + _tlv(0x30, vb))
    msg = _tlv(0x30, _tlv(2, b"\x01") + _tlv(4, comm.encode()) + pdu)
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.settimeout(3)
    try:
        s.sendto(msg, (HOST, 161))
        r = s.recv(65535)
    finally:
        s.close()
    _, m, _ = _dec(r)
    _, _, i = _dec(m)
    _, _, i = _dec(m, i)
    _, pdu, _ = _dec(m, i)
    _, _, j = _dec(pdu)
    _, _, j = _dec(pdu, j)
    _, _, j = _dec(pdu, j)
    _, vbl, _ = _dec(pdu, j)
    out, k = [], 0
    while k < len(vbl):
        _, vb, k = _dec(vbl, k)
        _, _, x = _dec(vb)
        t, v, _ = _dec(vb, x)
        out.append(int.from_bytes(v, "big") if t in (2, 0x41, 0x42, 0x43, 0x46) else None)
    return out


def main():
    comm = community()
    raw = {}
    for n in PORTS:  # one request per port keeps each packet small
        vals = snmp_get(comm, [o.format(n=n) for o in OIDS.values()])
        raw[n] = dict(zip(OIDS, vals))
    now = time.time()

    try:
        with open(STATE_FILE) as f:
            prev = json.load(f)
    except (OSError, ValueError):
        prev = {}
    dt = now - prev.get("t", 0)

    ports = {}
    for n, r in raw.items():
        up = r["s"] == 1
        p = {"s": "up" if up else "down"}
        if up:
            p["spd"] = r["spd"] or 0
            p["dx"] = {2: "half", 3: "full"}.get(r["dx"], "")
            old = prev.get("c", {}).get(str(n))
            if old and 0 < dt < 600 and r["in"] >= old[0] and r["out"] >= old[1]:
                p["rx"] = round((r["in"] - old[0]) * 8 / dt / 1000)
                p["tx"] = round((r["out"] - old[1]) * 8 / dt / 1000)
        ports[str(n)] = p

    with open(STATE_FILE, "w") as f:
        json.dump({"t": now, "c": {str(n): [r["in"], r["out"]] for n, r in raw.items()}}, f)

    print(json.dumps({"up": sum(p["s"] == "up" for p in ports.values()), "ports": ports}))


if __name__ == "__main__":
    main()
