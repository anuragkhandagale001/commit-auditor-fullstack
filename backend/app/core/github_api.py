"""Cached GitHub REST API client with ETag and rate-limit awareness."""

from __future__ import annotations

import hashlib
import threading
import time
from dataclasses import dataclass
from typing import Any

import requests


class GitHubAPIError(Exception):
    """Non-recoverable GitHub API error."""


class GitHubRateLimitError(GitHubAPIError):
    def __init__(self, message: str, reset_at: str | None = None):
        super().__init__(message)
        self.reset_at = reset_at


class EmptyRepoAPIError(GitHubAPIError):
    """GitHub returned 409 for an empty repository commits listing."""


@dataclass
class _CacheEntry:
    data: Any
    etag: str | None
    expires_at: float


_CACHE: dict[str, _CacheEntry] = {}
_CACHE_LOCK = threading.Lock()


class GitHubAPIClient:
    BASE = "https://api.github.com"

    def __init__(
        self,
        token: str | None = None,
        ttl_seconds: int = 300,
        timeout: int = 12,
    ) -> None:
        self.token = (token or "").strip() or None
        self.ttl = ttl_seconds
        self.timeout = timeout
        self._token_fp = hashlib.sha256(
            (self.token or "anonymous").encode()
        ).hexdigest()[:12]
        self.rate_limit_remaining: int | None = None
        self.rate_limit_limit: int | None = None
        self.rate_limit_reset: int | None = None
        self._local = threading.local()

    @property
    def token_fp(self) -> str:
        return self._token_fp

    def _session(self) -> requests.Session:
        s = getattr(self._local, "session", None)
        if s is None:
            s = requests.Session()
            self._local.session = s
        return s

    def _headers(self, etag: str | None = None) -> dict:
        h = {
            "Accept": "application/vnd.github+json",
            "User-Agent": "CommitAuditor/1.0",
        }
        if self.token:
            h["Authorization"] = f"Bearer {self.token}"
        if etag:
            h["If-None-Match"] = etag
        return h

    def _key(self, url: str, params: dict | None) -> str:
        items = tuple(sorted((params or {}).items()))
        return f"{self._token_fp}:{url}:{items}"

    def _update_rate(self, headers) -> None:
        rem = headers.get("X-RateLimit-Remaining")
        lim = headers.get("X-RateLimit-Limit")
        reset = headers.get("X-RateLimit-Reset")
        if rem is not None:
            try:
                self.rate_limit_remaining = int(rem)
            except Exception:
                pass
        if lim is not None:
            try:
                self.rate_limit_limit = int(lim)
            except Exception:
                pass
        if reset is not None:
            try:
                self.rate_limit_reset = int(reset)
            except Exception:
                pass

    def get_json(self, path_or_url: str, params: dict | None = None) -> Any:
        url = (
            path_or_url
            if path_or_url.startswith("http")
            else f"{self.BASE}{path_or_url}"
        )
        key = self._key(url, params)
        now = time.time()

        entry = None
        with _CACHE_LOCK:
            e = _CACHE.get(key)
            if e and e.expires_at > now:
                entry = e
            elif e:
                _CACHE.pop(key, None)

        headers = self._headers(entry.etag if entry else None)
        try:
            resp = self._session().get(
                url, params=params, headers=headers, timeout=self.timeout
            )
        except requests.RequestException as exc:
            raise GitHubAPIError(f"Network error calling GitHub API: {exc}") from exc

        self._update_rate(resp.headers)

        if resp.status_code == 304 and entry is not None:
            with _CACHE_LOCK:
                entry.expires_at = time.time() + self.ttl
                _CACHE[key] = entry
            return entry.data

        if resp.status_code == 304:
            raise GitHubAPIError("Unexpected 304 without cached response")

        if resp.status_code in (403, 429):
            text = resp.text or ""
            remaining = resp.headers.get("X-RateLimit-Remaining")
            if remaining == "0" or resp.status_code == 429 or "rate limit" in text.lower():
                raise GitHubRateLimitError(
                    "GitHub API rate limit exceeded. Add a Personal Access Token or try again later.",
                    reset_at=resp.headers.get("X-RateLimit-Reset"),
                )
            raise GitHubAPIError(f"GitHub API forbidden (403): {text[:200]}")

        if resp.status_code == 404:
            raise GitHubAPIError(
                "GitHub resource not found (404). Check the URL or whether the repo is private."
            )
        if resp.status_code == 409:
            raise EmptyRepoAPIError("Repository is empty.")
        if not resp.ok:
            raise GitHubAPIError(
                f"GitHub API error {resp.status_code}: {(resp.text or '')[:200]}"
            )

        data = resp.json()
        etag = resp.headers.get("ETag")
        with _CACHE_LOCK:
            _CACHE[key] = _CacheEntry(
                data=data, etag=etag, expires_at=time.time() + self.ttl
            )
        return data