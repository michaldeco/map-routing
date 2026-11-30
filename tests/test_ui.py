"""`map-routing ui` and the logging of the server commands, without starting a server."""

import asyncio
import logging

import pytest
import uvicorn
from fastapi.testclient import TestClient
from typer.testing import CliRunner
from uvicorn.config import LOGGING_CONFIG
from uvicorn.logging import DefaultFormatter

from map_routing import cli, server
from map_routing.api.app import create_app
from map_routing.settings import Settings


@pytest.fixture
def web_dir(tmp_path):
    """A stand-in for the built web app (web/dist)."""
    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text("<!doctype html><title>map-routing</title>")
    (tmp_path / "assets" / "app.js").write_text("console.log('app')")
    return tmp_path


def test_one_server_serves_the_web_app_and_the_api(web_dir, tmp_path):
    settings = Settings(data_dir=tmp_path / "data", user_agent="test")
    client = TestClient(create_app(settings, web_dir=web_dir))
    assert "<title>map-routing</title>" in client.get("/").text
    assert client.get("/assets/app.js").text == "console.log('app')"
    assert client.get("/api/health").json()["status"] == "ok"  # the API comes first


def test_ui_explains_how_to_build_a_missing_web_app(tmp_path):
    result = CliRunner().invoke(cli.app, ["ui", "--web-dir", str(tmp_path)])
    assert result.exit_code == 2
    assert "make web-build" in result.output


def test_ui_serves_the_web_app_and_opens_the_browser(web_dir, monkeypatch):
    served = {}
    monkeypatch.setattr(server, "serve", lambda app, port, open_url: served.update(locals()))
    result = CliRunner().invoke(cli.app, ["ui", "--web-dir", str(web_dir), "--port", "8123"])
    assert result.exit_code == 0, result.output
    assert served["port"] == 8123
    assert served["open_url"] == "http://127.0.0.1:8123"
    assert "<title>map-routing</title>" in TestClient(served["app"]).get("/").text

    CliRunner().invoke(cli.app, ["ui", "--web-dir", str(web_dir), "--no-browser"])
    assert served["open_url"] is None


def test_the_browser_opens_only_once_the_server_listens(monkeypatch):
    opened = []
    monkeypatch.setattr("webbrowser.open", opened.append)

    def start(listens: bool):
        """Our server's startup, with uvicorn's own part replaced: it either listens
        or, like uvicorn when the port is taken, stops the program."""

        async def uvicorn_startup(self, sockets=None):
            if not listens:
                raise SystemExit(3)
            self.started = True

        monkeypatch.setattr(uvicorn.Server, "startup", uvicorn_startup)
        config = uvicorn.Config(app=None, port=8000)
        asyncio.run(server.BrowserServer(config, "http://127.0.0.1:8000").startup())

    start(listens=True)
    assert opened == ["http://127.0.0.1:8000"]

    with pytest.raises(SystemExit):
        start(listens=False)
    assert opened == ["http://127.0.0.1:8000"]  # no second browser window


def test_our_loggers_print_once_from_info_up_through_uvicorns_handler():
    config = server.logging_config()
    assert config["loggers"]["map_routing"] == {
        "handlers": ["app"],
        "level": "INFO",  # INFO too, not only WARNING
        "propagate": False,  # printed once, not again by the root logger
    }
    assert config["handlers"]["app"]["formatter"] == "app"


def test_our_messages_look_like_uvicorns_with_their_source():
    record = logging.LogRecord(
        "map_routing.api.scenarios", logging.WARNING, __file__, 1, "skipping x", None, None
    )
    line = DefaultFormatter(server.APP_FORMAT, use_colors=False).format(record)
    assert line == "WARNING:  map_routing.api.scenarios: skipping x"


def test_uvicorns_own_configuration_stays_unchanged():
    before = repr(LOGGING_CONFIG)
    server.logging_config()
    assert repr(LOGGING_CONFIG) == before
