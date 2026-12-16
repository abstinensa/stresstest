import asyncio
import json

import httpx
import pytest
from fastapi.testclient import TestClient

import app as app_module

ORGNR = "123456785"


class FakeResponse:
    def __init__(self, status_code, body=b"", is_redirect=False):
        self.status_code = status_code
        self.is_redirect = is_redirect
        self._body = body

    async def aiter_bytes(self, chunk_size=None):
        if self._body:
            yield self._body

    async def aclose(self):
        return None


class FakeStream:
    def __init__(self, response):
        self.response = response

    async def __aenter__(self):
        return self.response

    async def __aexit__(self, exc_type, exc, tb):
        return False


class FakeClient:
    created = 0
    urls = []
    client_kwargs = None
    stream_kwargs = None
    response = FakeResponse(200, b'{"navn": "Eksempel"}')

    def __init__(self, *args, **kwargs):
        type(self).created += 1
        type(self).client_kwargs = kwargs

    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc, tb):
        return False

    def stream(self, method, url, headers=None, **kwargs):
        type(self).urls.append(url)
        type(self).stream_kwargs = kwargs
        return FakeStream(type(self).response)


@pytest.fixture
def client():
    with TestClient(app_module.app) as test_client:
        yield test_client


@pytest.fixture(autouse=True)
def _reset_state(monkeypatch):
    app_module._hits.clear()
    original_limit = app_module.RATE_LIMIT
    original_max = app_module.MAX_RESPONSE_BYTES
    FakeClient.created = 0
    FakeClient.urls = []
    FakeClient.client_kwargs = None
    FakeClient.stream_kwargs = None
    FakeClient.response = FakeResponse(200, b'{"navn": "Eksempel"}')
    monkeypatch.setattr(app_module.httpx, "AsyncClient", FakeClient)
    yield
    app_module.RATE_LIMIT = original_limit
    app_module.MAX_RESPONSE_BYTES = original_max
    app_module._hits.clear()


def test_orgnr_checksum():
    assert app_module.valid_orgnr("974760673")
    assert app_module.valid_orgnr(ORGNR)
    assert not app_module.valid_orgnr("123456789")
    assert not app_module.valid_orgnr("12345678")
    assert not app_module.valid_orgnr("1234567890")
    assert not app_module.valid_orgnr("abcdefghi")
    assert not app_module.valid_orgnr("９７４７６０６７３")
    assert not app_module.valid_orgnr("974760673\n")

    rejected_ten = False
    for prefix in range(10_000_000, 10_000_200):
        digits = f"{prefix:08d}"
        total = sum(int(digit) * weight for digit, weight in zip(digits, app_module.ORGNR_WEIGHTS))
        remainder = total % 11
        check = 0 if remainder == 0 else 11 - remainder
        if check == 10:
            assert not app_module.valid_orgnr(digits + "0")
            rejected_ten = True
            break
    assert rejected_ten


def test_safe_brreg_url_stays_on_the_registry_host():
    assert app_module.safe_brreg_url(app_module.brreg_enhet_url(ORGNR))
    assert app_module.safe_brreg_url(app_module.brreg_regnskap_url(ORGNR))
    assert not app_module.safe_brreg_url("http://data.brreg.no/enhetsregisteret/api/enheter/" + ORGNR)
    assert not app_module.safe_brreg_url("https://data.brreg.no:8443/x")
    assert not app_module.safe_brreg_url("https://user:pass@data.brreg.no/x")
    assert not app_module.safe_brreg_url("https://evil.example/x")
    assert not app_module.safe_brreg_url("https://data.brreg.no.evil.example/x")
    assert not app_module.safe_brreg_url("https://127.0.0.1/x")
    assert not app_module.safe_brreg_url("not a url")


def test_rate_limit_key_ignores_forwarded_header_from_a_public_peer():
    assert app_module.rate_limit_key("8.8.8.8", "9.9.9.9") == "8.8.8.8"
    assert app_module.rate_limit_key("10.0.0.8", "1.2.3.4, 9.9.9.9") == "9.9.9.9"
    assert app_module.rate_limit_key("127.0.0.1", None) == "127.0.0.1"
    assert app_module.rate_limit_key("testclient", "8.8.8.8") == "8.8.8.8"


def test_invalid_orgnr_never_calls_upstream(client):
    response = client.get("/api/enhet/123456789")
    assert response.status_code == 400
    assert response.json()["feil"]
    assert FakeClient.created == 0

    response = client.get("/api/regnskap/..%2F..%2Fsecret")
    assert response.status_code in (400, 404)
    assert FakeClient.created == 0

    response = client.get("/api/enhet/123456785%0d%0a")
    assert response.status_code in (400, 404)
    assert FakeClient.created == 0


def test_proxy_uses_exact_registry_url_and_does_not_follow_redirects(client):
    enhet = client.get(f"/api/enhet/{ORGNR}")
    assert enhet.status_code == 200
    assert enhet.json()["navn"] == "Eksempel"
    assert FakeClient.urls == [f"https://data.brreg.no/enhetsregisteret/api/enheter/{ORGNR}"]
    assert FakeClient.client_kwargs["follow_redirects"] is False
    assert FakeClient.stream_kwargs["follow_redirects"] is False

    regnskap_body = json.dumps([{"regnskapstype": "SELSKAP"}]).encode()
    FakeClient.response = FakeResponse(200, regnskap_body)
    regnskap = client.get(f"/api/regnskap/{ORGNR}")
    assert regnskap.status_code == 200
    assert regnskap.json() == [{"regnskapstype": "SELSKAP"}]
    assert FakeClient.urls[-1] == f"https://data.brreg.no/regnskapsregisteret/regnskap/{ORGNR}"


def test_upstream_bodies_and_errors_are_not_reflected(client):
    FakeClient.response = FakeResponse(404, b'{"detail":"hidden-upstream-body"}')
    missing = client.get(f"/api/enhet/{ORGNR}")
    assert missing.status_code == 404
    assert "hidden-upstream-body" not in missing.text

    FakeClient.response = FakeResponse(302, b"https://evil.example/landed", is_redirect=True)
    redirected = client.get(f"/api/enhet/{ORGNR}")
    assert redirected.status_code == 502
    assert "evil.example" not in redirected.text

    FakeClient.response = FakeResponse(200, b"<html>marker-not-json</html>")
    invalid = client.get(f"/api/enhet/{ORGNR}")
    assert invalid.status_code == 502
    assert "marker-not-json" not in invalid.text

    FakeClient.response = FakeResponse(200, b"123")
    scalar = client.get(f"/api/enhet/{ORGNR}")
    assert scalar.status_code == 502

    app_module.MAX_RESPONSE_BYTES = 8
    FakeClient.response = FakeResponse(200, b'{"navn":"this is definitely larger than eight bytes"}')
    oversized = client.get(f"/api/enhet/{ORGNR}")
    assert oversized.status_code == 502
    assert "definitely" not in oversized.text


def test_exception_text_is_not_returned(client, monkeypatch):
    class BoomClient:
        def __init__(self, *args, **kwargs):
            raise httpx.ConnectError("UPSTREAM_DETAIL_SHOULD_NOT_LEAK")

    monkeypatch.setattr(app_module.httpx, "AsyncClient", BoomClient)
    response = client.get(f"/api/enhet/{ORGNR}")
    assert response.status_code == 502
    assert "UPSTREAM_DETAIL_SHOULD_NOT_LEAK" not in response.text
    assert response.headers["cache-control"] == "no-store"


def test_off_host_proxy_does_not_connect():
    async def request():
        return await app_module._proxy("https://evil.example/marker-host")

    response = asyncio.run(request())
    assert response.status_code == 502
    assert b"evil.example" not in response.body
    assert b"marker-host" not in response.body
    assert FakeClient.created == 0


def test_rate_limit_blocks_before_upstream(client):
    app_module.RATE_LIMIT = 2
    assert client.get(f"/api/enhet/{ORGNR}").status_code == 200
    assert client.get(f"/api/enhet/{ORGNR}").status_code == 200
    blocked = client.get(f"/api/enhet/{ORGNR}")
    assert blocked.status_code == 429
    assert blocked.headers["retry-after"]
    assert FakeClient.created == 2

    app_module._hits.clear()
    app_module.RATE_LIMIT = 1
    assert client.get("/api/enhet/123").status_code == 400
    assert client.get(f"/api/enhet/{ORGNR}").status_code == 429
    assert FakeClient.created == 2


def test_json_name_stays_json(client):
    payload = {"navn": "<img src=x>"}
    FakeClient.response = FakeResponse(200, json.dumps(payload).encode())
    response = client.get(f"/api/enhet/{ORGNR}")
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("application/json")
    assert response.json()["navn"] == payload["navn"]


def test_security_headers_and_closed_docs(client):
    page = client.get("/")
    assert page.status_code == 200
    policy = page.headers["content-security-policy"]
    assert "script-src 'self'" in policy
    assert "unsafe-inline" not in policy
    assert "unsafe-eval" not in policy
    assert "frame-ancestors 'none'" in policy
    assert page.headers["x-content-type-options"] == "nosniff"
    assert page.headers["x-frame-options"] == "DENY"
    assert page.headers["referrer-policy"] == "no-referrer"
    assert "/static/app.js" in page.text
    assert "/static/vendor/chart.umd.js" in page.text

    script = client.get("/static/app.js")
    assert script.status_code == 200
    assert script.headers["content-type"].startswith("text/javascript")
    assert script.headers["x-content-type-options"] == "nosniff"

    for path in ("/docs", "/redoc", "/openapi.json"):
        assert client.get(path).status_code == 404


def test_guardrail_script_passes():
    import runpy

    try:
        runpy.run_path("scripts/check_unsafe_patterns.py", run_name="__main__")
    except SystemExit as exc:
        assert exc.code in (0, None)
