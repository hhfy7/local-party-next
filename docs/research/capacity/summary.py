"""Regenerate the CSV from the gzip JSON lines. Quantiles use nearest rank."""

import csv
import gzip
import itertools
import json
import math
import sys
from pathlib import Path
from statistics import mean


def q(values, p=99):
    x = sorted(values)
    return x[math.ceil(len(x) * p / 100) - 1] if x else None


def summarize(path):
    with gzip.open(path) as f:
        data = [json.loads(line) for line in f]
    config = data[0]["config"]
    n = int(config[0])
    start, end = [r for r in data if "phase" in r]
    a, b = start["at"], end["at"]
    rows = [x for d in data for x in d.get("rows", [])]

    # Earlier logs could carry an unmatched control across a reconnect.
    # TCP cannot deliver the old connection's event on the new socket.
    # Rebind only when the new connection has exactly one such command.
    commands, resumed, by_kind = {}, {}, {}
    result_repairs = 0
    for row in rows:
        t, kind, room, _, uid = row
        if kind == "resume":
            resumed[room] = t
        elif kind in ("play", "pause", "seek"):
            commands[uid] = row
            by_kind.setdefault((room, kind), []).append(row)
        elif kind == "delivered" and uid in commands:
            old = commands[uid]
            since = resumed.get(room, 0)
            if old[0] < since:
                candidates = [
                    v for v in by_kind[room, old[1]] if v[0] >= since and v[3]
                ]
                if len(candidates) == 1:
                    new = candidates[0]
                    row[3], row[4] = t - new[0], new[4]
                    result_repairs += 1

    def part(k):
        return [d for d in data if k in d and a <= d["at"] < b]

    result = {
        "run": path.name.split(".jsonl")[0],
        "n": n,
        "online": end["online"],
        "repairs": result_repairs,
        "seconds": (b - a) / 1000,
    }

    def describe(name, values):
        values = list(values)
        result[name + "N"] = len(values)
        for p in [50, 95, 99, 100]:
            result[name + str(p)] = q(values, p)

    def rates(data, key, fn):
        return [
            (fn(y[key]) - fn(x[key])) * 1000 / (y["at"] - x["at"])
            for x, y in itertools.pairwise(data)
        ]

    net, srv, cli = part("net"), part("cpu"), part("clientCPU")
    for label, key, items, fn in [
        ("server", "cpu", srv, lambda c: sum(c.values()) / 10000),
        ("client", "clientCPU", cli, lambda c: sum(c.values()) / 10000),
        ("router", "router", net, lambda c: 100 * c[0]),
    ]:
        cpu = rates(items, key, fn)
        result[label + "CPU"] = mean(cpu)
        result[label + "PeakCPU"] = max(cpu)
    for name, k, items in [
        ("rss", "rss", srv),
        ("heap", "heap", srv),
        ("clientRSS", "clientRSS", cli),
        ("dbMiB", "bytes", srv),
    ]:
        result[name] = max(r[k] for r in items) / 2**20
    result["routerMiB"] = max(r["router"][1] for r in net) / 1024
    result["maxVmMiB"] = max(r["vm"]["VmPeak"] for r in net) / 1024
    result["maxRSSMiB"] = max(r["vm"]["VmHWM"] for r in net) / 1024
    result["rssDeltaMiB"] = (srv[-1]["rss"] - srv[0]["rss"]) / 2**20
    result["clientWorst99"] = max(r["client99"] for r in cli) / 1e6
    describe("lag", (max(0, v) / 1000 for r in srv for v in r["lags"]))
    result["loopMax"] = max(r["maxns"] for r in srv) / 1e6
    for k in ("tx", "rx"):
        result[k] = mean(rates(cli, k, float))
    for idx, k in [(0, "out"), (1, "offered"), (5, "in")]:
        result[k] = mean(r["net"][idx] for r in net) * 8 / 1e6
    result["first30Mbps"] = (
        mean(r["net"][0] for r in net if r["at"] < a + 30000) * 8 / 1e6
    )
    result["last30Mbps"] = (
        mean(r["net"][0] for r in net if r["at"] >= b - 30000) * 8 / 1e6
    )
    result["perRoomBps"] = result["out"] * 125000 / n
    result["out95"] = q([r["net"][0] for r in net], 95) * 8 / 1e6
    result["queueMaxMs"] = max(r["net"][4] for r in net)
    result["warmDrop"] = sum(r["net"][3] for r in data if "net" in r and r["at"] < a)
    result["warmQ"] = max(r["net"][4] for r in data if "net" in r and r["at"] < a)
    result["tailDrop"] = sum(r["net"][3] for r in net)
    result["randomDrop"] = sum(r["net"][6] for r in net)
    health = [r["health"] for r in data if "health" in r]
    integrity = next(r for r in data if "tables" in r)
    result.update(integrity["tables"])
    result["healthMin"] = min(r["health"]["activeRooms"] for r in part("health"))
    result["pending"] = max(r["health"]["pendingWrites"] for r in part("health"))
    db = [v for r in srv for v in r["db"]]
    result["dbRate"] = len(db) / len(srv)
    result["dbErrors"] = sum(bool(v[2]) for r in data for v in r.get("db", []))
    result["storageOK"] = (
        not any("drainError" in d for d in data)
        and integrity["integrity"] == "ok"
        and all(
            r["storageWritable"] and r["storageWorkerAlive"] and not r["dropped"]
            for r in health
        )
        and not result["dbErrors"]
        and n == result["sessions"] == result["room_snapshots"]
    )
    describe("db", (v[1] / 1000 for v in db))
    describe("batch", (v[1] / 1000 for v in db if v[0] == "checkpoint" and v[3] == n))
    describe(
        "dbCreate",
        (v[1] / 1000 for r in data for v in r.get("db", []) if v[0] == "create"),
    )
    for k in ["create_room", "join_room", "resume", "cold"]:
        describe(k, (v for _, event, _, v, _ in rows if event == k))
    events = [r for r in rows if a <= r[0] < b]
    errors = [r for r in rows if r[1] == "error"]
    result["errorN"] = len(errors)
    for tag in ("chat", "resume", "disconnect", "kicked", "cold"):
        result[tag + "Errors"] = sum(r[4].startswith(tag + " ") for r in errors)
    sent = {
        r[4]: r[1]
        for r in events
        if r[1] in ("play", "pause", "seek", "heartbeat") and r[3]
    }
    chat = {r[4] for r in events if r[1] == "chat"}
    for k in ["play", "pause", "seek", "heartbeat", "break"]:
        result[k] = sum(r[1] == k for r in events)
    result["disconnectedCmd"] = sum(
        result[k] for k in ("play", "pause", "seek", "heartbeat")
    ) - len(sent)
    result["breaksTotal"] = sum(r[1] == "break" for r in rows)
    result["chat"] = len(chat)
    result["expected"] = len(sent)
    describe("playback", (r[3] for r in rows if r[1] == "delivered" and r[4] in sent))
    describe(
        "control",
        (
            r[3]
            for r in rows
            if r[1] == "delivered" and sent.get(r[4]) in ("play", "pause", "seek")
        ),
    )
    for k in ["chatRx", "chatAck"]:
        describe(k, (r[3] for r in rows if r[1] == k and r[4] in chat))
    describe("skew", (r[3] for r in events if r[1] == "skew"))
    result["miss"] = len(sent) - result["playbackN"]
    # A global percentile can hide a consistently poor room.
    per_room = [[] for _ in range(n)]
    for _, key, i, v, uid in rows:
        if key == "delivered" and uid in sent:
            per_room[i].append(v)
    tails = [q(v, 95) for v in per_room if v]
    result["roomsWithRx"] = len(tails)
    result["roomsOver300"] = n - sum(v <= 300 for v in tails)
    result["worstRoom95"] = max(tails, default=None)
    result["room95p99"] = q(tails)
    result["playbackRate"] = result["playbackN"] / result["seconds"]
    received = {
        k: {r[4] for r in rows if r[1] == k} for k in ("chatRx", "chatAck", "delivered")
    }
    result["missChatRx"] = len(chat - received["chatRx"])
    result["missChatAck"] = len(chat - received["chatAck"])
    result["missChat"] = len(chat - (received["chatRx"] & received["chatAck"]))
    breaks = {}
    for t, k, i, _, _ in rows:
        if k == "break":
            breaks.setdefault(i, []).append(t)

    def interrupted(row):
        return any(0 <= t - row[0] <= 600 for t in breaks.get(row[2], []))

    result["nearBreakChat"] = sum(
        interrupted(r)
        for r in events
        if r[1] == "chat" and r[4] not in received["chatRx"] & received["chatAck"]
    )
    result["nearBreakCmd"] = sum(
        interrupted(r)
        for r in events
        if r[1] in ("play", "pause", "seek", "heartbeat")
        and r[3]
        and r[4] not in received["delivered"]
    )
    result["largeSkew"] = sum(r[3] > 500 for r in events if r[1] == "skew")
    last = {
        r[4]
        for r in events
        if r[0] >= b - 10000 and r[1] in ("play", "pause", "seek", "heartbeat") and r[3]
    }
    describe("last10", (r[3] for r in rows if r[1] == "delivered" and r[4] in last))
    result["last10miss"] = len(last) - result["last10N"]
    describe(
        "resumeFull",
        (
            t - max(z for z in breaks[i] if z <= t)
            for t, k, i, _, _ in rows
            if k == "resume"
        ),
    )
    recovered = {i: t for t, k, i, _, _ in rows if k == "resume"}
    result["openBreaks"] = sum(
        1
        for i, ts in breaks.items()
        for t in ts
        if a <= t < b and recovered.get(i, 0) < t
    )

    # The observation tail can contain fresh disconnects without time to recover.
    # Only score recoveries for breaks that began during the measured interval.
    result["recovered"] = result["break"] - result["openBreaks"]
    describe(
        "rejoin",
        (
            recovered[i] - t
            for i, ts in breaks.items()
            for t in ts
            if a <= t < b and recovered.get(i, 0) >= t
        ),
    )
    result["onlineFraction"] = (
        sum(r[4] for r in events if r[1] == "skew") / result["skewN"]
    )
    result["ratePerRoom"] = result["playbackN"] / result["seconds"] / n
    result["controlMiss"] = sum(
        k != "heartbeat" and id_ not in received["delivered"] for id_, k in sent.items()
    )

    def within(k, x, y):
        return result[k + "N"] > 0 and result[k + "95"] <= x and result[k + "99"] <= y

    result["quality"] = (
        result["storageOK"]
        and result["healthMin"] == n
        and result["online"] >= 1.99 * n
        and not result["errorN"]
        and result["miss"] <= 0.005 * len(sent)
        and not result["missChat"]
        and not result["openBreaks"]
        and (result["rejoin99"] or 0) <= 3000
        and result["onlineFraction"] >= 0.99
        and all(
            within(k, 300, 600) for k in ["playback", "control", "chatRx", "chatAck"]
        )
        and within("skew", 250, 500)
        and result["lag99"] <= 20
        and result["tailDrop"] == 0
    )
    result["normal"] = (
        result["quality"]
        and result["out"] <= 0.8 * float(config[4])
        and result["serverCPU"] <= 70
        and result["maxRSSMiB"] <= 1536
    )
    return {k: round(v, 4) if type(v) == float else v for k, v in result.items()}


if __name__ == "__main__":
    rows = [
        summarize(p) for p in sorted(Path(__file__).with_name("raw").glob("*.jsonl.gz"))
    ]
    writer = csv.DictWriter(sys.stdout, rows[0].keys(), lineterminator="\n")
    writer.writeheader()
    writer.writerows(sorted(rows, key=lambda r: r["n"]))
