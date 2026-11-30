"""Logging for the commands that run a server (`api`, `ui`).

uvicorn configures only its own loggers, so without this our messages (e.g. "skipping
a broken scenario") reach Python's last-resort handler: shown without level or source,
and only from WARNING up. Here our `map_routing` loggers get uvicorn's console handler
and look like its own lines, with the logger name added:

    WARNING:  map_routing.api.scenarios: skipping data/scenarios/x: ...

A `NullHandler` would be the opposite of what we want: it silences the messages.
"""

import copy
from typing import Any

from uvicorn.config import LOGGING_CONFIG

#: Our loggers' format: uvicorn's coloured level prefix, then where the message is from.
APP_FORMAT = "%(levelprefix)s %(name)s: %(message)s"


def logging_config(level: str = "info") -> dict[str, Any]:
    """uvicorn's logging configuration plus our `map_routing` loggers at `level`.

    Pass it to `uvicorn.run(log_config=...)`, which applies it when the server starts.
    """
    config = copy.deepcopy(LOGGING_CONFIG)  # uvicorn's module-level dict stays untouched
    config["formatters"]["app"] = {**config["formatters"]["default"], "fmt": APP_FORMAT}
    config["handlers"]["app"] = {**config["handlers"]["default"], "formatter": "app"}
    config["loggers"]["map_routing"] = {
        "handlers": ["app"],
        "level": level.upper(),
        "propagate": False,  # printed once, by our handler
    }
    return config
