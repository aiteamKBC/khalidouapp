"""A JSON body that travels with files: one form field holds the JSON, the others the files."""

import json
from collections.abc import Iterable
from typing import TypeVar

from fastapi import UploadFile
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, ValidationError

from app.services.auction_files import Upload

Body = TypeVar("Body", bound=BaseModel)


def read_json(model: type[Body], text: str) -> Body:
    """Refuses exactly as FastAPI refuses a plain JSON body, so a form reads one kind of answer."""
    try:
        return model.model_validate(json.loads(text))
    except json.JSONDecodeError as error:
        raise RequestValidationError(
            [
                {
                    "type": "json_invalid",
                    "loc": ("body", error.pos),
                    "msg": "JSON decode error",
                    "input": {},
                    "ctx": {"error": error.msg},
                }
            ]
        ) from None
    except ValidationError as error:
        raise RequestValidationError(
            [
                {**one, "loc": ("body", *one["loc"])}
                for one in error.errors(include_url=False)
            ]
        ) from None


def uploads(files: Iterable[UploadFile] | None) -> list[Upload]:
    return [Upload(file.filename, file.content_type, file.file) for file in files or ()]
