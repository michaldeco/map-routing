"""Running the local server for the `api` and `ui` commands: where it listens, its
logging, and opening the browser once it is ready.

Logging: uvicorn configures only its own loggers, so without this our messages (e.g.
"skipping a broken scenario") reach Python's last-resort handler: shown without level
or source, and only from WARNING up. Here our `map_routing` loggers get uvicorn's
console handler and look like its own lines, with the logger name added:

    WARNING:  map_routing.api.scenarios: skipping data/scenarios/x: ...

A `NullHandler` would be the opposite of what we want: it silences the messages.

This module imports uvicorn, so the CLI imports it only when a server starts; other
commands stay fast.
"""

import copy
import webbrowser
from typing import Any

import uvicorn
from uvicorn.config import LOGGING_CONFIG

HOST = "127.0.0.1"  # this machine only: the API has no authentication
#: Our loggers' format: uvicorn's coloured level prefix, then where the message is from.
APP_FORMAT = "%(levelprefix)s %(name)s: %(message)s"
#: Our messages from INFO up; uvicorn's own lines only from WARNING (see below).
APP_LEVEL = "INFO"


def logging_config() -> dict[str, Any]:
    """uvicorn's logging configuration plus our `map_routing` loggers. uvicorn applies
    it when the server starts."""
    config = copy.deepcopy(LOGGING_CONFIG)  # uvicorn's module-level dict stays untouched
    config["formatters"]["app"] = {**config["formatters"]["default"], "fmt": APP_FORMAT}
    config["handlers"]["app"] = {**config["handlers"]["default"], "formatter": "app"}
    config["loggers"]["map_routing"] = {
        "handlers": ["app"],
        "level": APP_LEVEL,
        "propagate": False,  # printed once, by our handler
    }
    return config


def server_options(port: int) -> dict[str, Any]:
    """Options both commands give uvicorn, so they listen and log the same way."""
    return {
        "host": HOST,
        "port": port,
        "log_config": logging_config(),
        "log_level": "warning",  # uvicorn's own lines: only problems
    }


class BrowserServer(uvicorn.Server):
    """A uvicorn server that opens `open_url` in the browser once it listens. Opening
    it earlier could show a "cannot connect" page. If the server cannot start (e.g.
    the port is taken), uvicorn stops inside `startup`, so no browser opens."""

    def __init__(self, config: uvicorn.Config, open_url: str | None) -> None:
        super().__init__(config)
        self.open_url = open_url

    async def startup(self, sockets: Any = None) -> None:
        await super().startup(sockets)
        if self.open_url and self.started:
            webbrowser.open(self.open_url)


def serve(app: Any, port: int, open_url: str | None) -> None:
    """Run `app` until Ctrl+C, opening `open_url` (if given) once it listens."""
    BrowserServer(uvicorn.Config(app, **server_options(port)), open_url).run()
