import json
from typing import TypeVar

from fastapi import Request
from pydantic import BaseModel, ValidationError

from app.core.exceptions import ApiError

T = TypeVar("T", bound=BaseModel)


async def read_bounded(request: Request, limit: int) -> bytes:
    value = bytearray()
    async for chunk in request.stream():
        if len(value) + len(chunk) > limit:
            raise ApiError("HCI_PACKAGE_TOO_LARGE", "This package exceeds the upload limit.", 413)
        value.extend(chunk)
    return bytes(value)


async def read_package(request: Request, schema: type[T], limit: int = 4 * 1024 * 1024) -> T:
    if request.headers.get("content-type", "").split(";")[0].lower() != "application/json":
        raise ApiError("HCI_JSON_REQUIRED", "Upload a JSON content package.", 415)
    content = await read_bounded(request, limit)
    try:
        return schema.model_validate(json.loads(content))
    except (ValueError, UnicodeError, RecursionError, ValidationError):
        # Never echo assessor answers, question bodies or raw input into errors.
        raise ApiError(
            "HCI_INVALID_PACKAGE", "The package does not match the required content format.", 422
        ) from None
