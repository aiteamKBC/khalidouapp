"""The task form's rules: which fields a house asks for, and how points are written."""

from collections.abc import Mapping
from decimal import Decimal
from typing import Any

from sqlalchemy import exists, select
from sqlalchemy.orm import Session

from app.core.exceptions import ApiError
from app.domain.auction_houses.catalogue import BY_KEY
from app.models import Task, TaskAttachment, TaskChecklistItem, TaskDependency, TaskMetricScore
from app.schemas.auction_houses import TaskFields

ATTACHMENTS = "task_form.attachments"
# Request field -> its rule. The title has none: it is always required. Files have their own check.
FORM_RULES = {
    "description": "task_form.description",
    "metrics": "task_form.metrics",
    "deadline": "task_form.deadline",
    "priority": "task_form.priority",
    "labels": "task_form.labels",
    "estimated_minutes": "task_form.estimate",
    "checklist": "task_form.checklist",
    "depends_on": "task_form.dependencies",
}
# Fields of a saved task that live in their own table.
SAVED_APART = {
    "metrics": TaskMetricScore.task_id,
    "checklist": TaskChecklistItem.task_id,
    "depends_on": TaskDependency.task_id,
}
POINT_STEPS = {"whole": Decimal(1), "half": Decimal("0.5")}


def field_hidden(field: str, key: str) -> ApiError:
    label = BY_KEY[key].label.en
    return ApiError(
        "FIELD_HIDDEN",
        f"This house does not use “{label}”. Turn it on in the house settings first.",
        422,
        {"field": field},
    )


def field_required(field: str, key: str) -> ApiError:
    return ApiError(
        "FIELD_REQUIRED",
        f"Fill in “{BY_KEY[key].label.en}”. This house requires it.",
        422,
        {"field": field},
    )


def check_form(body: TaskFields, values: Mapping[str, Any], *, creating: bool) -> None:
    for field, key in FORM_RULES.items():
        if field not in type(body).model_fields:
            continue
        filled = getattr(body, field) not in (None, "", [])
        if filled and values[key] == "off":
            raise field_hidden(field, key)
        asked = creating or field in body.model_fields_set
        if asked and not filled and values[key] == "required":
            raise field_required(field, key)


def check_new_files(values: Mapping[str, Any], count: int) -> None:
    """Files sent together with a new task."""
    if count and values[ATTACHMENTS] == "off":
        raise field_hidden("attachments", ATTACHMENTS)
    if not count and values[ATTACHMENTS] == "required":
        raise field_required("attachments", ATTACHMENTS)


def _has(db: Session, column: Any, task: Task) -> bool:
    return bool(db.scalar(select(exists().where(column == task.id))))


def check_saved_files(db: Session, task: Task, values: Mapping[str, Any]) -> None:
    if values[ATTACHMENTS] == "required" and not _has(db, TaskAttachment.task_id, task):
        raise field_required("attachments", ATTACHMENTS)


def check_saved_form(db: Session, task: Task, values: Mapping[str, Any]) -> None:
    """An existing task has what the house requires today.

    A field that was filled before the house hid it is left alone: the form no longer shows it,
    so nobody could empty it.
    """
    for field, key in FORM_RULES.items():
        if values[key] != "required":
            continue
        column = SAVED_APART.get(field)
        if not (_has(db, column, task) if column is not None else getattr(task, field)):
            raise field_required(field, key)
    check_saved_files(db, task, values)


def check_dates(task: Task) -> None:
    if task.start_date and task.deadline and task.deadline < task.start_date:
        raise ApiError(
            "DEADLINE_BEFORE_START",
            "The deadline is before the start date. Choose a later deadline.",
            422,
            {"field": "deadline"},
        )


def check_points(points: Decimal, values: Mapping[str, Any], field: str = "points") -> None:
    precision = values["points.precision"]
    if points % POINT_STEPS[precision]:
        raise ApiError(
            "POINTS_PRECISION",
            "Points in this house are whole numbers."
            if precision == "whole"
            else "Points in this house go up in halves, such as 12 or 12.5.",
            422,
            {"field": field},
        )
