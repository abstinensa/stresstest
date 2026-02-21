"""
Stresstest-Simulator for Foretak — FastAPI-app.

Serverer dashboardet og proxyer forespørsler til Brønnøysundregistrene.

Kjør lokalt:
    uvicorn app:app --reload

Deploy på Render:
    Se render.yaml
"""

from pathlib import Path

import httpx
from fastapi import FastAPI
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

app = FastAPI(title="Stresstest-Simulator for Foretak")

BRREG_ENHET = "https://data.brreg.no/enhetsregisteret/api/enheter/{}"
BRREG_REGNSKAP = "https://data.brreg.no/regnskapsregisteret/regnskap/{}"
TIMEOUT = 15.0

STATIC_DIR = Path(__file__).parent / "static"


@app.get("/")
async def index():
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/api/enhet/{orgnr}")
async def hent_enhet(orgnr: str):
    return await _proxy(BRREG_ENHET.format(orgnr))


@app.get("/api/regnskap/{orgnr}")
async def hent_regnskap(orgnr: str):
    return await _proxy(BRREG_REGNSKAP.format(orgnr))


async def _proxy(url: str):
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT) as client:
            resp = await client.get(url, headers={
                "Accept": "application/json",
                "User-Agent": "StressTestForetakProxy/1.0",
            })
            if resp.status_code == 200:
                return JSONResponse(content=resp.json(), status_code=200)
            return JSONResponse(
                content={"feil": f"BRREG svarte med {resp.status_code}"},
                status_code=resp.status_code,
            )
    except httpx.TimeoutException:
        return JSONResponse(
            content={"feil": "Tidsavbrudd ved kontakt med BRREG"},
            status_code=504,
        )
    except Exception as e:
        return JSONResponse(
            content={"feil": str(e)},
            status_code=502,
        )


app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")
