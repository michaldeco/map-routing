"""FastAPI application: read-only endpoints for the web app.

Run it with `map-routing api` (development, next to Vite's dev server) or
`map-routing ui` (the API and the built web app from one server). It binds to
127.0.0.1 only; there is no authentication.

`create_app` only assembles the app: the store (on `app.state`, see
`dependencies.py`), error handlers and one router per resource. A new view adds a
router module and one `include_router` line here.
"""

import logging
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from map_routing import __version__
from map_routing.api import areas, scenarios
from map_routing.api.data import BrokenData, DataStore, NotFound
from map_routing.settings import Settings, load_settings

log = logging.getLogger(__name__)


def create_app(settings: Settings | None = None, web_dir: Path | None = None) -> FastAPI:
    """The API; with `web_dir` (the built web app, `web/dist`), also the web app at `/`."""
    app = FastAPI(
        title="map-routing",
        version=__version__,
        summary="Read-only API for the map-routing web app.",
    )
    app.state.store = DataStore(settings or load_settings())

    @app.exception_handler(NotFound)
    async def not_found(_: Request, exc: NotFound) -> JSONResponse:
        return JSONResponse(status_code=404, content={"detail": str(exc)})

    @app.exception_handler(BrokenData)
    async def broken_data(request: Request, exc: BrokenData) -> JSONResponse:
        # A server-side data problem (500), but with a message that says what to fix.
        # Logged as well: the person who can fix the data watches the terminal, not
        # the browser's network tab.
        log.error("%s %s: %s", request.method, request.url.path, exc)
        return JSONResponse(status_code=500, content={"detail": str(exc)})

    @app.get("/api/health", tags=["health"])
    def health() -> dict[str, str]:
        return {"status": "ok", "version": __version__}

    app.include_router(areas.router)
    app.include_router(scenarios.router)
    if web_dir is not None:
        # Mounted last, so /api/... is matched by the routers first. `html=True` serves
        # index.html for `/`; the app has a single page, so no other paths are needed.
        app.mount("/", StaticFiles(directory=web_dir, html=True), name="web")
    return app


def app_factory():
    """Entry point for uvicorn (`--factory`), using settings from the environment."""
    return create_app(load_settings())
