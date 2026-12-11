"""Polite, cached HTTP for the spike.

Every successful response is stored under cache/<source>/<sha256>.json. The key is
the method, URL and sorted parameters, i.e. exactly the inputs that determine the
response. Entries never expire on their own: delete cache/<source>/ or pass
--refresh to refetch. In offline mode a cache miss is an error, so a rerun can
prove it needs no network.
"""
from __future__ import annotations

import hashlib
import json
import os
import random
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

import requests

USER_AGENT = "music-visual-spike/0.1"
TIMEOUT_S = 60
MAX_ATTEMPTS = 5
# 500 is not retried: Wikidata answers a query timeout with 500 and repeating an
# over-budget query only wastes its quota.
# 206: Virtuoso (DBpedia) sends a partial result when its own time limit hits; it is
# retried and never stored.
RETRY_STATUS = {206, 429, 502, 503, 504}
# 401/403 mean the service rejects this client (e.g. it wants contact details in the
# User-Agent). The spike must not invent any, so the source is abandoned.
REJECT_STATUS = {401, 403}

CACHE_DIR = Path(__file__).resolve().parent.parent / "cache"


class SourceBlocked(RuntimeError):
    """The service rejected the client; stop using that source."""


class CacheMiss(RuntimeError):
    """Offline mode and the response is not cached."""


class Source:
    """One remote service with its own rate limit and parallelism cap."""

    def __init__(self, name: str, min_interval_s: float = 0.0, max_parallel: int = 1,
                 offline: bool = False, refresh: bool = False):
        self.name = name
        self.min_interval_s = min_interval_s
        self.offline = offline
        self.refresh = refresh
        self._slots = threading.BoundedSemaphore(max_parallel)
        self._clock = threading.Lock()
        self._last_start = 0.0
        self.dir = CACHE_DIR / name
        self.dir.mkdir(parents=True, exist_ok=True)
        self.stats = {"hits": 0, "network": 0}
        self._stats_lock = threading.Lock()
        self._session = requests.Session()
        self._session.headers["User-Agent"] = USER_AGENT

    def _key(self, method: str, url: str, params: dict | None, data: dict | None) -> str:
        ident = json.dumps([method, url, sorted((params or {}).items()),
                            sorted((data or {}).items())], ensure_ascii=False)
        return hashlib.sha256(ident.encode()).hexdigest()

    def _bump(self, what: str) -> None:
        with self._stats_lock:
            self.stats[what] += 1

    def _wait_turn(self) -> None:
        if not self.min_interval_s:
            return
        with self._clock:
            now = time.monotonic()
            wait = self._last_start + self.min_interval_s - now
            if wait > 0:
                time.sleep(wait)
            self._last_start = time.monotonic()

    def get(self, url: str, params: dict | None = None, data: dict | None = None,
            accept: str = "application/json", as_text: bool = False):
        """Return the parsed JSON body (or text). POST is used only for SPARQL
        queries too long for a URL; both are read-only."""
        method = "POST" if data else "GET"
        path = self.dir / f"{self._key(method, url, params, data)}.json"
        if path.exists() and not self.refresh:
            self._bump("hits")
            return json.loads(path.read_text())["body"]
        if self.offline:
            raise CacheMiss(f"{self.name}: not cached: {url} {params or data}")

        last_err = "no attempt"
        timeouts = 0
        for attempt in range(MAX_ATTEMPTS):
            with self._slots:
                self._wait_turn()
                try:
                    resp = self._session.request(
                        method, url, params=params, data=data, timeout=TIMEOUT_S,
                        headers={"Accept": accept})
                except requests.Timeout as exc:
                    timeouts += 1
                    last_err = f"{type(exc).__name__}: {exc}"
                    resp = None
                    if timeouts >= 2:
                        raise RuntimeError(f"{self.name}: timed out twice for {url}") from exc
                except requests.RequestException as exc:
                    last_err = f"{type(exc).__name__}: {exc}"
                    resp = None
            if resp is not None:
                if resp.status_code in REJECT_STATUS:
                    raise SourceBlocked(f"{self.name} rejected the client with HTTP "
                                        f"{resp.status_code}: {resp.text[:200]}")
                if resp.status_code == 200:
                    try:
                        # strict=False: Wikidata sometimes emits raw control characters
                        # inside label strings, which strict JSON rejects.
                        body = resp.text if as_text else json.loads(resp.text, strict=False)
                    except ValueError as exc:
                        # A cut-off or garbled body: retry rather than cache it.
                        last_err = f"unparseable body ({exc}), {len(resp.text)} chars"
                        body = None
                    if body is not None:
                        self._store(path, method, url, params, data, body)
                        self._bump("network")
                        return body
                    delay = 2.0 ** (attempt + 1)
                    time.sleep(delay)
                    continue
                last_err = f"HTTP {resp.status_code}: {resp.text[:200]}"
                if resp.status_code not in RETRY_STATUS:
                    raise RuntimeError(f"{self.name}: {last_err} for {url} {params or data}")
            # Backoff with jitter; honour Retry-After when the service sends it.
            delay = min(60.0, 2.0 ** (attempt + 1)) + random.random()
            if resp is not None and resp.headers.get("Retry-After", "").isdigit():
                delay = max(delay, float(resp.headers["Retry-After"]))
            time.sleep(delay)
        raise RuntimeError(f"{self.name}: gave up after {MAX_ATTEMPTS} attempts "
                           f"({last_err}) for {url} {params or data}")

    def _store(self, path: Path, method, url, params, data, body) -> None:
        record = {
            "request": {"method": method, "url": url, "params": params, "data": data},
            "fetched_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "body": body,
        }
        tmp = path.with_suffix(f".tmp{os.getpid()}{threading.get_ident()}")
        tmp.write_text(json.dumps(record, ensure_ascii=False))
        tmp.replace(path)  # atomic: parallel workers never see a half-written file

    def fetched_at(self, url: str, params: dict | None = None,
                   data: dict | None = None) -> str | None:
        method = "POST" if data else "GET"
        path = self.dir / f"{self._key(method, url, params, data)}.json"
        if path.exists():
            return json.loads(path.read_text())["fetched_at"]
        return None
