"""Linux only. Two private TCP stacks joined by an IP packet scheduler."""

import fcntl
import gzip
import heapq
import json
import os
import random
import resource
import select
import shutil
import sqlite3
import struct
import subprocess as sp
import sys
import tempfile
import time
from pathlib import Path

here = Path(__file__).resolve().parent
root = here.parents[2]
if os.getuid() != 0:
    os.execvp("unshare", ["unshare", "-Urn", sys.executable, *sys.argv])
# Never configure or launch in a pre-existing network.
links = json.loads(sp.check_output(["ip", "-j", "link"]))
if len(links) != 1 or links[0]["ifname"] != "lo" or "UP" in links[0]["flags"]:
    raise RuntimeError("expected an unused network namespace")
n, seconds, profile, seed, mbps = sys.argv[1:6]
spread = int(sys.argv[6]) if len(sys.argv) > 6 else 8
assert 1 <= spread <= 60
n, seconds, seed, mbps = int(n), int(seconds), int(seed), float(mbps)
assert (
    profile in ("mixed", "good", "rough", "cold")
    and 0 < n <= 1500
    and seconds >= 10
    and mbps > 0
)
label = f"{n}-{seconds}-{profile}-{seed}-{mbps:g}"
if spread != 8:
    label += f"-s{spread}"
out = here / "raw" / f"{label}.jsonl.gz"
out.parent.mkdir(exist_ok=True)
if out.exists():
    raise FileExistsError(out)
rng = random.Random(seed)
cpus = sorted(os.sched_getaffinity(0))
server_cpu, router_cpu, *client_cpus = cpus
assert client_cpus
node = shutil.which("node")


def tun(ip):
    fd = os.open("/dev/net/tun", os.O_RDWR | os.O_NONBLOCK)
    fcntl.ioctl(fd, 0x400454CA, struct.pack("16sH", b"tun0", 0x1001))
    for cmd in [
        "link set lo up",
        f"addr add 10.78.0.{ip}/24 dev tun0",
        "link set tun0 up",
    ]:
        sp.run(["ip", *cmd.split()], check=True)
    return fd


def limit():
    os.sched_setaffinity(0, [server_cpu])
    resource.setrlimit(resource.RLIMIT_AS, (2**31, 2**31))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))


def write(f, **v):
    print(
        json.dumps(dict(at=time.time_ns() // 1000000, **v), separators=(",", ":")),
        file=f,
        flush=True,
    )


def route(s, c, client, server, log):
    clock = time.monotonic
    end = clock() + 100 + seconds + n / 10
    next_sample = clock() + 1
    available = 0
    events = []
    seq = 0
    stats = [0] * 7
    # Keep per-flow propagation ordered. Loss is independent of queue overflow.
    due = {}
    draining = False
    while server.poll() is None:
        if client.poll() is not None and not draining:
            server.terminate()
            draining = True
        now = clock()
        if now > end:
            raise RuntimeError("deadline or server exit")
        while events and events[0][0] <= now:
            _, _, dest, data = heapq.heappop(events)
            os.write(dest, data)
            if dest == c:
                stats[0] += len(data)
        if now >= next_sample:
            ru = resource.getrusage(resource.RUSAGE_SELF)
            status = Path(f"/proc/{server.pid}/status").read_text().splitlines()
            write(
                log,
                net=stats,
                router=[ru.ru_utime + ru.ru_stime, ru.ru_maxrss],
                vm={
                    r.split(":")[0]: int(r.split()[1])
                    for r in status
                    if r.startswith(("VmPeak", "VmSize", "VmHWM"))
                },
            )
            next_sample += 1
            stats = [0] * 7
        timeout = min(0.02, max(0, events[0][0] - now)) if events else 0.02
        for fd in select.select([s, c], [], [], timeout)[0]:
            for _ in range(64):
                try:
                    data = os.read(fd, 65536)
                except BlockingIOError:
                    break
                now = clock()
                down = fd == s
                if data[0] >> 4 == 6:
                    continue  # IPv6 link-local discovery
                assert data[0] == 69 and len(data) <= 1500
                port = int.from_bytes(data[22:24] if down else data[20:22], "big")
                slow = profile == "rough" or (profile != "good" and port % 10 == 0)
                at = now
                if down:
                    stats[1] += len(data)
                    stats[2] += 1
                    at = max(available, now) + len(data) * 8 / (mbps * 1e6)
                    if at - now > 1:
                        stats[3] += 1
                        continue
                    available = at
                    stats[4] = max(stats[4], round(1000 * (at - now), 2))
                else:
                    stats[5] += len(data)
                if slow and rng.random() < 0.003:
                    stats[6] += 1
                    continue
                jitter = rng.uniform(55, 135) if slow else rng.uniform(13, 27)
                key = (fd, port)
                due[key] = max(due.get(key, 0), at + jitter / 1000)
                seq += 1
                heapq.heappush(events, (due[key], seq, c if down else s, data))


def stop(p):
    if p and p.poll() is None:
        p.terminate()
        try:
            p.wait(10)
        except sp.TimeoutExpired:
            p.kill()
            p.wait()


print(label, flush=True)
(root / "test-results").mkdir(exist_ok=True)
with tempfile.TemporaryDirectory(dir=root / "test-results") as d:
    work = Path(d)
    db = work / "lab.sqlite"
    s = tun(1)
    env = {
        "MALLOC_ARENA_MAX": "2",
        "NODE_ENV": "production",
        "CLIENT_DIST": str(root / "packages/client/dist"),
        "PORT": "4300",
        "LP_DATABASE": str(db),
        "LP_TRUSTED_PROXY": "10.78.0.2",
        "HOME": d,
    }
    with (
        (work / "app").open("w") as app,
        (work / "router").open("w") as log,
        (work / "client").open("w") as output,
    ):
        server = sp.Popen(
            [
                node,
                "--max-old-space-size=512",
                "--import",
                str(here / "observe.mjs"),
                str(root / "packages/server/dist/app.cjs"),
            ],
            cwd=d,
            stdout=app,
            stderr=sp.STDOUT,
            preexec_fn=limit,  # noqa: PLW1509 - single-threaded router
            env=env,
        )
        client = None
        try:
            os.unshare(os.CLONE_NEWNET)
            c = tun(2)
            for _ in range(100):
                if "server.listening" in (work / "app").read_text():
                    break
                if server.poll() is not None:
                    raise RuntimeError("startup failed")
                time.sleep(0.05)
            else:
                raise RuntimeError("startup timeout")
            write(
                log,
                config=sys.argv[1:],
                node=sp.check_output([node, "-v"], text=True).strip(),
                commit=sp.check_output(
                    ["git", "rev-parse", "HEAD"], cwd=root, text=True
                ).strip(),
                cpus=cpus,
            )
            client = sp.Popen(
                [node, str(here / "watch.mjs"), *sys.argv[1:]],
                cwd=d,
                stdout=output,
                env={"HOME": d},
                preexec_fn=lambda: os.sched_setaffinity(0, client_cpus),  # noqa: PLW1509 - single-threaded router
            )
            os.sched_setaffinity(0, [router_cpu])
            route(s, c, client, server, log)
            if client.poll() != 0:
                raise RuntimeError("client failed")
        except BaseException:
            print((work / "app").read_text()[-1400:])
            raise
        finally:
            stop(client)
            stop(server)
        if server.returncode:
            print("drain failed", server.returncode)
            write(log, drainError=server.returncode)
        conn = sqlite3.connect(db)
        write(
            log,
            integrity=conn.execute("pragma integrity_check").fetchone()[0],
            tables={
                t: conn.execute("select count(*) from " + t).fetchone()[0]
                for t in ["sessions", "events", "room_snapshots"]
            },
            logBytes=(work / "app").stat().st_size,
        )
        conn.close()
    with gzip.open(out, "xb", compresslevel=5) as f:
        for name in ["router", "server", "client"]:
            with (work / name).open("rb") as data:
                shutil.copyfileobj(data, f)
