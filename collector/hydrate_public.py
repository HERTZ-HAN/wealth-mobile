"""Recover ignored Pages assets using only fixed public URLs, never executable JS."""

from __future__ import annotations

from hashlib import sha256
from http.client import HTTPException
from pathlib import Path
import sys
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    __package__ = "collector"

from .refresh_public import PUBLIC_DATA_DIR, SNAPSHOTS, write_manifest
from .snapshot_io import DOMAIN, parse_object, read_object, validate_desktop, write_atomic

PAGES = "https://hertz-han.github.io/wealth-mobile/data/"
LARGE = ("desktop", "lei")
RECOVERY_ERRORS = (OSError, HTTPException, ValueError, KeyError, TypeError, AttributeError)


class FixedOrigin(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ValueError("Unexpected Pages redirect")


def download(name: str) -> bytes:
    if name not in ("manifest.json", *(SNAPSHOTS[key][0] for key in LARGE)):
        raise ValueError("Unrecognized asset")
    url = PAGES + name
    limit = 64 * 1024 if name == "manifest.json" else 32 * 1024 * 1024
    request = Request(url, headers={"Cache-Control": "no-cache"})
    with build_opener(FixedOrigin).open(request, timeout=20) as response:
        if response.geturl() != url or response.status != 200:
            raise ValueError("Unexpected Pages response")
        body = response.read(limit + 1)
    if len(body) > limit:
        raise ValueError("Oversize Pages response")
    return body


def validate_snapshot(name: str, body: bytes, expected: dict) -> None:
    if expected.get("available") and not expected.get("sha256"):
        raise ValueError("Missing published digest")
    if expected.get("sha256") and sha256(body).hexdigest() != expected["sha256"]:
        raise ValueError("Snapshot digest mismatch")
    obj = parse_object(body, SNAPSHOTS[name][1])
    if name == "desktop":
        validate_desktop(obj)
    else:
        from .lei.refresh_lei_public import validate_board
        validate_board(obj)


def hydrate(directory: Path = PUBLIC_DATA_DIR, *, check_remote: bool = True) -> bool:
    """Recover missing files. An uncertain recovery must not erase a live site."""
    path = directory / "manifest.json"
    try:
        known = read_object(path)
    except RECOVERY_ERRORS:
        known = {}
    fetch_manifest = check_remote or not known or any(
        not (directory / SNAPSHOTS[key][0]).is_file() for key in LARGE
    )
    remote = {}
    no_remote_manifest = False
    if fetch_manifest:
        try:
            candidate = parse_object(download(path.name))
            if candidate.get("schema_version") != 1 or candidate.get("domain") != DOMAIN:
                raise ValueError("Unexpected manifest")
            if not all(isinstance(candidate.get(key), dict) for key in LARGE):
                raise ValueError("Invalid target metadata")
            remote = candidate
        except RECOVERY_ERRORS as exc:
            no_remote_manifest = isinstance(exc, HTTPError) and exc.code == 404
            print(f"[restore] Manifest unavailable ({type(exc).__name__}). Using local metadata.", file=sys.stderr)

    ready = True
    for name in LARGE:
        file = directory / SNAPSHOTS[name][0]
        expected = (remote or known).get(name) or {}
        if not isinstance(expected, dict):
            expected = {}
        if file.is_file():
            try:
                # A scheduled build already owns a newer file than the last published digest.
                validate_snapshot(name, file.read_bytes(), expected if check_remote else {})
                continue
            except RECOVERY_ERRORS as exc:
                print(f"[restore] {name} needs recovery ({type(exc).__name__}).", file=sys.stderr)
        try:
            body = download(file.name)
            validate_snapshot(name, body, expected)
            write_atomic(file, body)
            print(f"[restore] Recovered {file.name} ({len(body)} bytes).", file=sys.stderr)
        except RECOVERY_ERRORS as exc:
            # A verified 404 before first publication is legitimate. On ambiguous
            # failures build the manifest and run tests, but hold the Pages swap.
            absent = isinstance(exc, HTTPError) and exc.code == 404
            if file.exists() or not absent or (expected.get("available") and not no_remote_manifest):
                ready = False
            print(f"[restore] {file.name} unavailable ({type(exc).__name__}).", file=sys.stderr)
    write_manifest(directory)
    return ready


if __name__ == "__main__":
    ready = hydrate(check_remote="--push" in sys.argv)
    if not ready:
        print("::warning::Recovery incomplete. Keeping the existing Pages deployment.", file=sys.stderr)
    print(f"publish_pages={str(ready).lower()}")
