"""Streaming album ids from MusicBrainz URL relationships. Ids only: a URL is read, the id kept,
everything else (slug, storefront, query, host) dropped."""
from __future__ import annotations

import re
from urllib.parse import parse_qs, unquote, urlsplit

PLATFORMS = ("spotify", "apple", "tidal", "youtube")

SPOTIFY_HOSTS = {"open.spotify.com", "play.spotify.com", "embed.spotify.com"}
APPLE_HOSTS = {"music.apple.com", "itunes.apple.com", "geo.music.apple.com", "geo.itunes.apple.com",
               "classical.music.apple.com", "embed.music.apple.com", "beta.music.apple.com"}
TIDAL_HOSTS = {"tidal.com", "www.tidal.com", "listen.tidal.com", "store.tidal.com", "embed.tidal.com",
               "desktop.tidal.com", "listen.tidalhifi.com", "tidalhifi.com", "www.tidalhifi.com"}
YOUTUBE_HOSTS = {"music.youtube.com", "www.youtube.com", "youtube.com", "m.youtube.com"}

# Substrings that let SQL discard most URLs before Python parses them.
HOST_HINTS = ("spotify.com", "apple.com", "tidal.com", "tidalhifi.com", "youtube.com")

_SPOTIFY_ID = re.compile(r"[A-Za-z0-9]{22}")
_DIGITS = re.compile(r"\d{1,15}")
_APPLE_ID = re.compile(r"(?:id)?(\d{1,15})")
_YT_ALBUM_LIST = re.compile(r"OLAK5uy_[A-Za-z0-9_-]{20,40}")
_STOREFRONT = re.compile(r"[a-z]{2}")


def _split(url: str) -> tuple[str, list[str], dict[str, list[str]]] | None:
    try:
        parts = urlsplit(url.strip())
    except ValueError:
        return None
    if parts.scheme.lower() not in ("http", "https") or not parts.hostname:
        return None
    segments = [unquote(s) for s in parts.path.split("/") if s]
    return parts.hostname.lower(), segments, parse_qs(parts.query)


def spotify_album_id(host: str, segments: list[str]) -> str | None:
    if host not in SPOTIFY_HOSTS:
        return None
    # open.spotify.com/intl-pt/album/<id> and /embed/album/<id> carry a prefix segment.
    if segments and (segments[0].startswith("intl-") or segments[0] == "embed"):
        segments = segments[1:]
    if len(segments) >= 2 and segments[0] == "album" and _SPOTIFY_ID.fullmatch(segments[1]):
        return segments[1]
    return None


def apple_album_id(host: str, segments: list[str], query: dict[str, list[str]]) -> str | None:
    """music.apple.com/<cc>/album/<slug>/<id>, the slug-less form, itunes.apple.com/<cc>/album/<slug>/id<id>
    and the old viewAlbum?id=<id>. A `?i=` track id is ignored: the album id is in the path."""
    if host not in APPLE_HOSTS:
        return None
    if segments and segments[-1].lower() == "viewalbum":
        value = (query.get("id") or [""])[0]
        return value if _DIGITS.fullmatch(value) else None
    if segments and _STOREFRONT.fullmatch(segments[0]):
        segments = segments[1:]
    if len(segments) < 2 or segments[0] != "album":
        return None
    match = _APPLE_ID.fullmatch(segments[-1])
    return match.group(1) if match else None


def tidal_album_id(host: str, segments: list[str]) -> str | None:
    """tidal.com/album/<id>, tidal.com/browse/album/<id>, listen.tidal.com/album/<id>,
    store.tidal.com/<cc>/album/<id>, tidal.com/<cc>/store/album/<id>."""
    if host not in TIDAL_HOSTS:
        return None
    for i, segment in enumerate(segments):
        if segment == "album":
            if not all(s in ("browse", "store") or _STOREFRONT.fullmatch(s) for s in segments[:i]):
                return None
            nxt = segments[i + 1] if i + 1 < len(segments) else ""
            return nxt if _DIGITS.fullmatch(nxt) else None
    return None


def youtube_album_playlist_id(host: str, segments: list[str], query: dict[str, list[str]]) -> str | None:
    """Auto-generated album playlists have list ids starting OLAK5uy_; user playlists do not."""
    if host not in YOUTUBE_HOSTS or not segments or segments[0] not in ("playlist", "watch"):
        return None
    for value in query.get("list", []):
        if _YT_ALBUM_LIST.fullmatch(value):
            return value
    return None


def extract(url: str | None) -> tuple[str, str] | None:
    """(platform, id) when the URL points at an album on a known platform, else None."""
    if not isinstance(url, str):
        return None
    split = _split(url)
    if split is None:
        return None
    host, segments, query = split
    for platform, found in (("spotify", spotify_album_id(host, segments)),
                            ("apple", apple_album_id(host, segments, query)),
                            ("tidal", tidal_album_id(host, segments)),
                            ("youtube", youtube_album_playlist_id(host, segments, query))):
        if found:
            return platform, found
    return None
