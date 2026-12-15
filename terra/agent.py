"""Read-only Terra telemetry agent for a machine you own or administer."""
import argparse
import hashlib
import hmac
import json
import logging
import os
import platform
import re
import time
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

import psutil

LOG = logging.getLogger("terra.agent")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def config():
    device = os.environ["TERRA_DEVICE_ID"]
    key = os.environ["TERRA_DEVICE_KEY"]
    url = os.environ["TERRA_AGENT_URL"].rstrip("/")
    target = urlsplit(url)
    if not re.fullmatch(r"[a-zA-Z0-9_-]{1,48}", device) or not re.fullmatch(r"[0-9a-f]{64}", key):
        raise ValueError("Invalid device identity or key")
    local = target.hostname in ("127.0.0.1", "::1", "localhost")
    if not target.hostname or target.username or target.password or target.query or target.fragment or target.path:
        raise ValueError("Specify an HTTPS origin without path or credentials")
    if target.scheme != "https" and not (local and target.scheme == "http"):
        raise ValueError("HTTPS required for remote agents")
    interval = int(os.getenv("TERRA_AGENT_INTERVAL") or "30")
    if not 10 <= interval <= 300:
        raise ValueError("Agent interval must be between 10 and 300 seconds")
    names = json.loads(os.getenv("TERRA_AGENT_PROCESSES") or "[]")
    if not isinstance(names, list) or len(names) > 32 or any(
            not isinstance(n, str) or not re.fullmatch(r"[a-zA-Z0-9_. -]{1,64}", n) for n in names):
        raise ValueError("Invalid process allowlist")
    disk = os.getenv("TERRA_AGENT_DISK") or str(Path.home().anchor)
    return device, key, url, interval, names, disk


def collect(names, disk):
    platform_name = platform.system()
    if platform_name not in ("Windows", "Linux", "Darwin"):
        platform_name = "Other"
    processes = {name: "not_running" for name in names}
    if names:
        unknown = False
        wanted = {name.casefold(): name for name in names}
        for proc in psutil.process_iter(["name"], ad_value=None):
            try:
                name = proc.info["name"]
                if name is None:
                    unknown = True
                elif name.casefold() in wanted:
                    processes[wanted[name.casefold()]] = "running"
            except (psutil.AccessDenied, psutil.NoSuchProcess):
                unknown = True
        if unknown:
            processes = {k: "unknown" if v == "not_running" else v for k, v in processes.items()}
    return {"platform": platform_name, "cpu_percent": psutil.cpu_percent(interval=0.2),
            "ram_percent": psutil.virtual_memory().percent, "disk_percent": psutil.disk_usage(disk).percent,
            "uptime_seconds": max(0, int(time.time() - psutil.boot_time())), "processes": processes}


def signed_request(device, key, url, payload, stamp=None):
    stamp = str(int(time.time()) if stamp is None else stamp)
    body = json.dumps(payload, allow_nan=False, separators=(",", ":")).encode()
    signed = b"terra-heartbeat-v1\n" + device.encode("ascii") + b"\n" + stamp.encode("ascii") + b"\n" + body
    signature = hmac.new(bytes.fromhex(key), signed, hashlib.sha256).hexdigest()
    return Request(url + "/api/agent/" + device + "/heartbeat", data=body,
                   headers={"Content-Type": "application/json", "X-Terra-Timestamp": stamp,
                            "X-Terra-Signature": signature}, method="POST")


def run(once=False):
    device, key, url, interval, names, disk = config()
    opener = build_opener(ProxyHandler({}), NoRedirect())
    while True:
        try:
            request = signed_request(device, key, url, collect(names, disk))
            with opener.open(request, timeout=10) as response:
                if response.status != 200:
                    raise OSError("Unexpected HTTP status")
            LOG.info("Heartbeat accepted")
            if once:
                return 0
        except HTTPError as exc:
            LOG.warning("Heartbeat rejected: HTTP %s", exc.code)
            exc.close()
            if once:
                return 1
        except (OSError, ValueError, psutil.Error):
            LOG.warning("Telemetry or connection failed")
            if once:
                return 1
        time.sleep(interval)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--once", action="store_true", help="Send one heartbeat and exit")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO)
    raise SystemExit(run(args.once))
