"""`map-routing ui` and the logging of the server commands, without starting a server."""

import logging
import logging.config
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from typer.testing import CliRunner
from uvicorn.config import LOGGING_CONFIG

from map_routing import cli
from map_routing.api.app import create_app
from map_routing.logs import logging_config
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
    monkeypatch.setattr(cli, "serve", lambda app, port, open_url: served.update(locals()))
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
    checks = iter([False, False, True])  # starting, starting, listening

    class Server:
        should_exit = False

        @property
        def started(self):
            return next(checks)

    cli.open_when_started(Server(), "http://127.0.0.1:8000", poll_s=0)
    assert opened == ["http://127.0.0.1:8000"]

    # The server stopped before it listened (e.g. the port was taken): no browser.
    cli.open_when_started(SimpleNamespace(started=False, should_exit=True), "x", poll_s=0)
    assert opened == ["http://127.0.0.1:8000"]


@pytest.fixture
def restore_logging():
    """`dictConfig` changes global logging: it gives our and uvicorn's loggers handlers
    that write to this test's captured stderr, which is closed afterwards. Put every
    logger it configures back as it was, so later tests log normally."""
    saved = {}
    for name in ["map_routing", *LOGGING_CONFIG["loggers"]]:
        logger = logging.getLogger(name)
        saved[name] = (logger.handlers[:], logger.propagate, logger.level)
    yield
    for name, (handlers, propagate, level) in saved.items():
        logger = logging.getLogger(name)
        logger.handlers[:] = handlers
        logger.propagate = propagate
        logger.setLevel(level)


def test_our_messages_look_like_uvicorns_with_their_source(capsys, restore_logging):
    logging.config.dictConfig(logging_config())
    logging.getLogger("map_routing.api.scenarios").warning("skipping x")
    logging.getLogger("map_routing.api.scenarios").info("loaded y")
    err = capsys.readouterr().err
    assert "WARNING:  map_routing.api.scenarios: skipping x" in err
    assert "INFO:     map_routing.api.scenarios: loaded y" in err  # INFO too, not only WARNING
    assert err.count("skipping x") == 1  # printed once, not again by the root logger


def test_uvicorns_own_configuration_stays_unchanged():
    before = repr(LOGGING_CONFIG)
    logging_config()
    assert repr(LOGGING_CONFIG) == before
