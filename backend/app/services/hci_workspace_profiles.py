"""Shared photo and employment facts on the canonical, scoped HR identity."""

import base64
import binascii
from hashlib import sha256
from io import BytesIO
import warnings

from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy import select

from app.core.exceptions import ApiError
from app.models import Employee
from app.services.employee_archive import staff_clause
from app.services.audit import record_audit_log
from app.services.hci_foundation import commit
from app.services.permissions import require_capability
from app.services.employee_profiles import read_source
from app.services.hci_reporting import scoped_assignments
from app.services.hci_workspace import summary_for
from datetime import UTC, datetime
from app.services.team_scope import apply_employee_scope


def employee_record(db, context, employee_id, *, lock=False):
    context.require("hci.profiles.view")
    statement = apply_employee_scope(
        select(Employee).where(
            Employee.id == employee_id,
            Employee.company_id == context.admin.company_id,
            staff_clause(),
        ),
        db,
        context.admin,
        Employee.id,
    )
    # No identity/key field changes. NO KEY UPDATE still serializes photo CAS,
    # while allowing employee FK checks from tracking and demonstration inserts.
    employee = db.scalar(
        statement.with_for_update(of=Employee, key_share=True) if lock else statement
    )
    if employee is None:
        raise ApiError(
            "HCI_PROFILE_NOT_FOUND", "Employee profile was not found in your scope.", 404
        )
    return employee


def photo_revision(employee):
    return sha256((employee.avatar_url or "").encode()).hexdigest()


def profile_data(employee):
    return {
        "id": str(employee.id),
        "start_date": employee.start_date.isoformat() if employee.start_date else None,
        "end_date": employee.last_working_day.isoformat() if employee.last_working_day else None,
        "photo_url": employee.avatar_url,
        "photo_revision": photo_revision(employee),
        "source": "hr_employee",
    }


def read(db, context, employee_id):
    return {
        **read_source(db, context.admin, employee_id, active_only=False),
        **profile_data(employee_record(db, context, employee_id)),
        "progress": summary_for(db, scoped_assignments(db, context, employee_id), datetime.now(UTC))
        if "hci.results.view" in context.capabilities
        else None,
        "can_manage_demo": bool(
            context.admin.is_super_admin and context.admin.employee_id == employee_id
        ),
    }


def normalized_photo(value):
    if value is None:
        return None
    try:
        header, encoded = value.split(",", 1)
        allowed = {
            "data:image/jpeg;base64": "JPEG",
            "data:image/png;base64": "PNG",
            "data:image/webp;base64": "WEBP",
        }
        if header not in allowed:
            raise ValueError()
        raw = base64.b64decode(encoded, validate=True)
        if not raw or len(raw) > 1_400_000:
            raise ValueError()
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(BytesIO(raw)) as image:
                if image.format != allowed[header] or image.width * image.height > 16_000_000:
                    raise ValueError()
                image.load()
                image = ImageOps.exif_transpose(image).convert("RGB")
                image.thumbnail((512, 512))
                output = BytesIO()
                image.save(output, "JPEG", quality=85, optimize=True)
        return "data:image/jpeg;base64," + base64.b64encode(output.getvalue()).decode("ascii")
    except (
        ValueError,
        binascii.Error,
        OSError,
        UnidentifiedImageError,
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
    ):
        raise ApiError(
            "HCI_INVALID_PHOTO",
            "Choose a valid JPEG, PNG or WebP image, at most 1.4 MB and 16 megapixels.",
            422,
        ) from None


def save_photo(db, context, employee_id, payload):
    context.require("hci.profiles.manage")
    require_capability(context.admin, "people.manage")
    value = normalized_photo(payload.photo_url)
    employee = employee_record(db, context, employee_id, lock=True)
    if photo_revision(employee) != payload.expected_revision:
        raise ApiError(
            "HCI_REVISION_CONFLICT", "This photo changed. Refresh before replacing it.", 409
        )
    employee.avatar_url = value
    record_audit_log(
        db,
        context.admin,
        action="hci.employee_photo_updated",
        entity_type="employee",
        entity_id=employee.id,
        details={"photo_present": value is not None},
    )
    commit(db)
    return read(db, context, employee_id)
