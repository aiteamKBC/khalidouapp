"""Runtime capabilities supplied by HTTP handlers, tests or maintenance jobs."""

from collections.abc import Callable, Mapping
from typing import Any, Protocol


class PeerAddress(Protocol):
    @property
    def host(self) -> str: ...


class RequestMetadata(Protocol):
    """Metadata for edge concerns such as auditing and proxy-aware rate limits."""

    @property
    def client(self) -> PeerAddress | None: ...

    @property
    def headers(self) -> Mapping[str, str]: ...


class TaskScheduler(Protocol):
    """Schedule a callback without depending on FastAPI's task implementation."""

    def add_task(self, func: Callable[..., Any], *args: Any, **kwargs: Any) -> None: ...
