"""
Stresstest-Simulator for Foretak — FastAPI-app.

Serverer dashboardet og henter offentlige regnskapsdata fra Brønnøysundregistrene.

Kjør lokalt:
    uvicorn app:app --reload

Deploy på Render:
    Se render.yaml
"""

import ipaddress
import json
import logging
import os
import re
import time
from pathlib import Path

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

logger = logging.getLogger("stresstest")

BRREG_HOST = "data.brreg.no"
BRREG_ENHET = "https://data.brreg.no/enhetsregisteret/api/enheter/{orgnr}"
BRREG_REGNSKAP = "https://data.brreg.no/regnskapsregisteret/regnskap/{orgnr}"
TIMEOUT = 15.0
MAX_RESPONSE_BYTES = 2_000_000
ORGNR_RE = re.compile(r"^[0-9]{9}$")
ORGNR_WEIGHTS = (3, 2, 7, 6, 5, 4, 3, 2)
RATE_LIMIT_MAX_KEYS = 10_000
STATIC_DIR = Path(__file__).parent / "static"

SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": (
        "default-src 'self'; "
        "script-src 'self'; "
        "style-src 'self'; "
        "img-src 'self' data:; "
        "connect-src 'self'; "
        "font-src 'self'; "
        "object-src 'none'; "
        "base-uri 'self'; "
        "frame-ancestors 'none'; "
        "form-action 'self'"
    ),
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "X-Permitted-Cross-Domain-Policies": "none",
}

NO_STORE = {"Cache-Control": "no-store"}


def _bounded_int(raw: str | None, default: int, low: int, high: int) -> int:
    try:
        value = int(raw) if raw is not None else default
    except ValueError:
        return default
    return max(low, min(value, high))


def _bounded_float(raw: str | None, default: float, low: float, high: float) -> float:
    try:
        value = float(raw) if raw is not None else default
    except ValueError:
        return default
    return max(low, min(value, high))


RATE_LIMIT = _bounded_int(os.environ.get("STRESSTEST_RATE_LIMIT"), 60, 1, 1000)
RATE_WINDOW_SECONDS = _bounded_float(os.environ.get("STRESSTEST_RATE_WINDOW"), 60.0, 1.0, 3600.0)

_hits: dict[str, list[float]] = {}

app = FastAPI(
    title="Stresstest-Simulator for Foretak",
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)


class SecurityHeadersMiddleware:
    def __init__(self, asgi_app):
        self.asgi_app = asgi_app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.asgi_app(scope, receive, send)
            return

        async def send_with_security_headers(message):
            if message["type"] == "http.response.start":
                headers = list(message.get("headers", []))
                present = {name.lower() for name, _ in headers}
                for name, value in SECURITY_HEADERS.items():
                    encoded_name = name.lower().encode("ascii")
                    if encoded_name not in present:
                        headers.append((encoded_name, value.encode("ascii")))
                message["headers"] = headers
            await send(message)

        await self.asgi_app(scope, receive, send_with_security_headers)


app.add_middleware(SecurityHeadersMiddleware)


def valid_orgnr(orgnr: str) -> bool:
    if not ORGNR_RE.fullmatch(orgnr):
        return False
    total = sum(int(digit) * weight for digit, weight in zip(orgnr[:8], ORGNR_WEIGHTS))
    remainder = total % 11
    check = 0 if remainder == 0 else 11 - remainder
    if check == 10:
        return False
    return check == int(orgnr[8])


def _is_global_ip(value: str) -> bool:
    try:
        return ipaddress.ip_address(value.strip().strip("[]")).is_global
    except ValueError:
        return False


def rate_limit_key(peer: str | None, forwarded_for: str | None) -> str:
    """Identify the caller.

    A public peer is used as-is so a client cannot pick a bucket by sending
    X-Forwarded-For. Behind a private reverse proxy the rightmost global
    address in that header is the client the proxy saw.
    """
    peer_host = (peer or "unknown").strip() or "unknown"
    if _is_global_ip(peer_host) or not forwarded_for:
        return peer_host
    parts = [part.strip() for part in forwarded_for.split(",") if part.strip()]
    for candidate in reversed(parts[-8:]):
        if _is_global_ip(candidate):
            return candidate
    return peer_host


def _prune_hits(now: float) -> None:
    if len(_hits) <= RATE_LIMIT_MAX_KEYS:
        return
    window_start = now - RATE_WINDOW_SECONDS
    for key, stamps in list(_hits.items()):
        fresh = [stamp for stamp in stamps if stamp >= window_start]
        if fresh:
            _hits[key] = fresh
        else:
            del _hits[key]
    overflow = len(_hits) - RATE_LIMIT_MAX_KEYS
    if overflow <= 0:
        return
    oldest = sorted(_hits.items(), key=lambda item: item[1][-1])[:overflow]
    for key, _stamp in oldest:
        del _hits[key]


def allow_request(key: str) -> bool:
    now = time.monotonic()
    _prune_hits(now)
    window_start = now - RATE_WINDOW_SECONDS
    recent = [stamp for stamp in _hits.get(key, ()) if stamp >= window_start]
    if len(recent) >= RATE_LIMIT:
        _hits[key] = recent
        return False
    recent.append(now)
    _hits[key] = recent
    return True


def safe_brreg_url(url: str) -> bool:
    try:
        parsed = httpx.URL(url)
    except Exception:
        return False
    return (
        parsed.scheme == "https"
        and parsed.host == BRREG_HOST
        and parsed.port is None
        and not parsed.userinfo
    )


def brreg_enhet_url(orgnr: str) -> str:
    return BRREG_ENHET.format(orgnr=orgnr)


def brreg_regnskap_url(orgnr: str) -> str:
    return BRREG_REGNSKAP.format(orgnr=orgnr)


def _json(content: dict | list, status_code: int) -> JSONResponse:
    return JSONResponse(content=content, status_code=status_code, headers=dict(NO_STORE))


def _invalid_orgnr() -> JSONResponse:
    return _json(
        {"feil": "Organisasjonsnummer må være 9 siffer og ha gyldig kontrollsiffer"},
        400,
    )


def _rate_limited() -> JSONResponse:
    response = _json({"feil": "For mange forespørsler. Prøv igjen om litt."}, 429)
    response.headers["Retry-After"] = str(int(RATE_WINDOW_SECONDS))
    return response


def _upstream_error(status_code: int = 502) -> JSONResponse:
    return _json(
        {"feil": "Kunne ikke hente data fra Brønnøysundregistrene"},
        status_code,
    )


async def _proxy(url: str):
    if not safe_brreg_url(url):
        logger.warning("Blocked a request that was not aimed at Brønnøysund")
        return _upstream_error(502)
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT, follow_redirects=False) as client:
            async with client.stream(
                "GET",
                url,
                headers={
                    "Accept": "application/json",
                    "User-Agent": "StressTestForetakProxy/1.0",
                },
                follow_redirects=False,
            ) as resp:
                if resp.is_redirect or resp.status_code != 200:
                    if resp.status_code in (400, 404):
                        return _json(
                            {"feil": "Foretaket ble ikke funnet i Brønnøysundregistrene"},
                            404,
                        )
                    return _upstream_error(502)
                chunks: list[bytes] = []
                total = 0
                async for chunk in resp.aiter_bytes():
                    total += len(chunk)
                    if total > MAX_RESPONSE_BYTES:
                        return _upstream_error(502)
                    chunks.append(chunk)
        try:
            data = json.loads(b"".join(chunks))
        except json.JSONDecodeError:
            return _upstream_error(502)
        if not isinstance(data, (dict, list)):
            return _upstream_error(502)
        return _json(data, 200)
    except httpx.TimeoutException:
        return _json({"feil": "Tidsavbrudd ved kontakt med Brønnøysundregistrene"}, 504)
    except httpx.HTTPError:
        logger.warning("BRREG request failed")
        return _upstream_error(502)
    except Exception:
        logger.exception("Unexpected BRREG proxy failure")
        return _upstream_error(502)


def _guard(orgnr: str, request: Request):
    key = rate_limit_key(
        request.client.host if request.client else None,
        request.headers.get("x-forwarded-for"),
    )
    if not allow_request(key):
        return _rate_limited()
    if not valid_orgnr(orgnr):
        return _invalid_orgnr()
    return None


@app.get("/")
async def index():
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/api/enhet/{orgnr}")
async def hent_enhet(orgnr: str, request: Request):
    blocked = _guard(orgnr, request)
    if blocked is not None:
        return blocked
    return await _proxy(brreg_enhet_url(orgnr))


@app.get("/api/regnskap/{orgnr}")
async def hent_regnskap(orgnr: str, request: Request):
    blocked = _guard(orgnr, request)
    if blocked is not None:
        return blocked
    return await _proxy(brreg_regnskap_url(orgnr))


app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")
