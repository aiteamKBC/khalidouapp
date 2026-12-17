"""Spec 020 part 3: HR corrects a released result, or re-marks it from the current keys.

Contract: specs/020-choices-and-remark/contracts.md section 3. HR authority
(HR or general admin with company scope, or the Super Admin) only; anyone else
gets 403, never 404, since the routes do not reveal anything about the attempt.

- A correction sets marks and feedback per question. Written questions (and
  every question on a test marked by people) keep their mark in the sealed
  result's ``marks``; a keyed question's 0-1 mark goes to ``key_overrides``,
  which ``assessment_results._shares`` uses instead of the frozen key. The
  total, section scores and pass / not yet are recalculated with the release
  formula (``assessment_results._rescore``).
- A re-mark uses the latest published version's sealed keys
  (``HciScoringDefinition``) for questions present in both versions
  (``domain.assessments.remark``). The preview hash covers the rows, both
  totals, the attempt revision and the version, so an apply refuses when
  anything moved.
- Every changed question gets an ``assessment_mark_corrections`` row (old and
  new mark, totals before and after, who, when); the reason is sealed. The
  history is HR only; the person tested never sees it, nor any key.
- The audit log holds ids and counts only: no reason text, no marks, no keys.
"""

import hashlib
import json
from decimal import Decimal
from uuid import UUID, uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session, undefer

from app.core.exceptions import ApiError
from app.core.hci_private import seal, unseal
from app.domain.assessments import levels
from app.domain.assessments import remark as remark_rules
from app.models import AdminUser
from app.models.assessments import (
    AssessmentExamRequest,
    AssessmentItemMark,
    AssessmentMarkCorrection,
)
from app.models.hci_content import HciContentVersion, HciInstrument
from app.models.hci_delivery import HciAssignment, HciScoringDefinition
from app.schemas.assessment_corrections import RemarkApply, ResultCorrection
from app.services import assessment_exams as core
from app.services import assessment_log
from app.services import assessment_results as results
from app.services.assessment_access import AssessmentAccess
from app.services.audit import record_audit_log
from app.services.hci_foundation import commit, revision_matches

HISTORY_LIMIT = 500
CENT = Decimal("0.01")


# ---- loading ------------------------------------------------------------------


def _load(db: Session, access: AssessmentAccess, attempt_id: UUID, *, lock: bool = False):
    access.require_hr()
    company = access.admin.company_id
    query = (
        select(HciAssignment, AssessmentExamRequest, HciInstrument)
        .join(AssessmentExamRequest, AssessmentExamRequest.id == HciAssignment.exam_request_id)
        .join(HciInstrument, HciInstrument.id == AssessmentExamRequest.instrument_id)
        .options(
            undefer(HciAssignment.encrypted_form),
            undefer(HciAssignment.encrypted_answers),
            undefer(HciAssignment.encrypted_result),
        )
        .where(
            HciAssignment.id == attempt_id,
            HciAssignment.company_id == company,
            AssessmentExamRequest.company_id == company,
            HciInstrument.company_id == company,
            HciAssignment.track == "exam",
            HciAssignment.status == "submitted",
        )
    )
    if lock:
        query = query.with_for_update(of=HciAssignment)
    found = db.execute(query).first()
    if found is None:
        raise ApiError("ASSESSMENT_ATTEMPT_NOT_FOUND", "This attempt was not found.", 404)
    attempt, request, instrument = found
    if (
        attempt.result_released_at is None
        or attempt.reset_at is not None
        or not attempt.encrypted_result
    ):
        raise ApiError(
            "ASSESSMENT_NOT_RELEASED",
            "Only a released result that still counts can be corrected.",
            409,
        )
    return attempt, request, instrument


def _decimal(value) -> Decimal:
    return Decimal(str(value)).quantize(CENT)


def _scored(packet: dict, marker_mode: str, answers: dict, result: dict) -> list[dict]:
    """Every scored question with its current mark, in paper order."""
    human = {
        item["original_id"]: (Decimal(str(low)), Decimal(str(high)))
        for item, low, high in results.human_items(packet, marker_mode)
    }
    keys = packet["rules"].get("keys", {})
    marks = result.get("marks") or {}
    overrides = result.get("key_overrides") or {}
    output = []
    for number, item in enumerate(packet["items"], start=1):
        key = item["original_id"]
        if key in human:
            low, high = human[key]
            mark = _decimal(marks[key]) if marks.get(key) is not None else None
            person_marked = True
        elif item["kind"] in results.AUTO_KINDS:
            low, high, person_marked = Decimal(0), Decimal(1), False
            if key in overrides:
                mark = _decimal(overrides[key])
            else:
                correct = levels.is_objective_correct(item, answers.get(key), keys.get(key))
                mark = _decimal(1 if correct else 0)
        else:
            continue
        output.append(
            {
                "item": item,
                "item_id": key,
                "number": number,
                "kind": item["kind"],
                "low": low,
                "high": high,
                "mark": mark,
                "keyed": not person_marked,
            }
        )
    return output


def _number(value) -> float | None:
    return float(value) if value is not None else None


# ---- read ---------------------------------------------------------------------


def correction(db: Session, access: AssessmentAccess, attempt_id: UUID) -> dict:
    attempt, _, instrument = _load(db, access, attempt_id)
    packet = results.packet_of(attempt)
    answers, _ = results.answers_of(attempt)
    result = results.result_of(attempt)
    item_feedback = result.get("item_feedback") or {}
    return {
        "attempt_id": str(attempt.id),
        "revision": attempt.revision,
        "released_at": core.iso(attempt.result_released_at),
        "corrected_at": core.iso(attempt.result_corrected_at),
        "score_total": core.score_number(attempt.score_total),
        "passed": attempt.passed,
        "items": [
            {
                "item_id": row["item_id"],
                "number": row["number"],
                "kind": row["kind"],
                "min_mark": float(row["low"]),
                "max_mark": float(row["high"]),
                "mark_step": 1.0
                if row["keyed"]
                else float(results.mark_step(packet, row["item_id"]) or 1),
                "mark": _number(row["mark"]),
                "feedback": item_feedback.get(row["item_id"], ""),
                "keyed": row["keyed"],
            }
            for row in _scored(packet, instrument.marker_mode, answers, result)
        ],
        "feedback": result.get("feedback", ""),
    }


def history(db: Session, access: AssessmentAccess, attempt_id: UUID) -> list[dict]:
    access.require_hr()
    company = access.admin.company_id
    attempt = db.scalar(
        select(HciAssignment)
        .options(undefer(HciAssignment.encrypted_form))
        .where(
            HciAssignment.id == attempt_id,
            HciAssignment.company_id == company,
            HciAssignment.track == "exam",
        )
    )
    if attempt is None:
        raise ApiError("ASSESSMENT_ATTEMPT_NOT_FOUND", "This attempt was not found.", 404)
    numbers = {
        item["original_id"]: number
        for number, item in enumerate(results.packet_of(attempt)["items"], start=1)
    }
    rows = db.execute(
        select(AssessmentMarkCorrection, AdminUser.name)
        .join(AdminUser, AdminUser.id == AssessmentMarkCorrection.corrected_by_admin_user_id)
        .where(
            AssessmentMarkCorrection.company_id == company,
            AssessmentMarkCorrection.attempt_id == attempt.id,
        )
        .order_by(AssessmentMarkCorrection.corrected_at.desc(), AssessmentMarkCorrection.item_id)
        .limit(HISTORY_LIMIT)
    ).all()
    reasons: dict = {}
    output = []
    for row, name in rows:
        if row.batch_id not in reasons:
            reasons[row.batch_id] = unseal(
                row.encrypted_reason, company, attempt.id, "mark_correction"
            ).get("reason", "")
        output.append(
            {
                "batch_id": str(row.batch_id),
                "kind": row.kind,
                "item_id": row.item_id or None,
                "number": numbers.get(row.item_id),
                "old_mark": _number(row.old_mark),
                "new_mark": _number(row.new_mark),
                "old_total": _number(row.old_total),
                "new_total": _number(row.new_total),
                "by": {"id": str(row.corrected_by_admin_user_id), "name": name},
                "at": core.iso(row.corrected_at),
                "reason": reasons[row.batch_id],
            }
        )
    return output


# ---- writing ------------------------------------------------------------------


def _set_marks(
    db: Session,
    access: AssessmentAccess,
    attempt: HciAssignment,
    result: dict,
    changes: list[tuple[dict, Decimal]],
    current,
) -> None:
    """Write new marks into the sealed result and keep written-answer mark rows
    (AI marking) consistent: the earlier mark moves to the sealed history."""
    rows = results.item_marks(db, attempt.company_id, [attempt.id]) if changes else {}
    for row, new in changes:
        key = row["item_id"]
        if row["keyed"]:
            result.setdefault("key_overrides", {})[key] = str(new)
            continue
        result.setdefault("marks", {})[key] = str(new)
        result.setdefault("mark_sources", {})[key] = "person"
        mark_row: AssessmentItemMark | None = rows.get((attempt.id, key))
        if mark_row is None:
            continue
        entries = results._history(attempt, mark_row)
        if mark_row.mark is not None:
            reason = (
                unseal(mark_row.encrypted_reason, attempt.company_id, attempt.id, "item_mark").get(
                    "reason", ""
                )
                if mark_row.encrypted_reason
                else ""
            )
            entries.append(
                {
                    "mark": str(mark_row.mark),
                    "source": mark_row.source,
                    "model": mark_row.model,
                    "at": core.iso(mark_row.marked_at),
                    "by": str(mark_row.marked_by_admin_user_id)
                    if mark_row.marked_by_admin_user_id
                    else None,
                    "reason": reason,
                }
            )
        mark_row.encrypted_history = seal(
            entries, attempt.company_id, attempt.id, "item_mark_history"
        )
        mark_row.mark = new
        mark_row.state, mark_row.source, mark_row.encrypted_reason = "person", "person", None
        mark_row.claim_token = mark_row.claimed_at = None
        mark_row.marked_by_admin_user_id = access.admin.id
        mark_row.marked_at = mark_row.updated_at = current


def _record(
    db: Session,
    access: AssessmentAccess,
    attempt: HciAssignment,
    *,
    kind: str,
    reason: str,
    entries: list[tuple[str, Decimal | None, Decimal | None]],
    old_total,
    current,
    keys_version_id: UUID | None = None,
) -> UUID:
    batch = uuid4()
    sealed = seal({"reason": reason}, attempt.company_id, attempt.id, "mark_correction")
    for item_id, old, new in entries:
        db.add(
            AssessmentMarkCorrection(
                company_id=attempt.company_id,
                attempt_id=attempt.id,
                batch_id=batch,
                kind=kind,
                item_id=item_id,
                old_mark=old,
                new_mark=new,
                old_total=old_total,
                new_total=attempt.score_total,
                keys_version_id=keys_version_id,
                encrypted_reason=sealed,
                corrected_by_admin_user_id=access.admin.id,
                corrected_at=current,
            )
        )
    return batch


def _check_step(packet: dict, row: dict, new: Decimal) -> None:
    """A keyed question is right (1) or wrong (0); a person-marked one moves in
    its marking step from the bottom of its range (same step as AI marking)."""
    if row["keyed"]:
        if new not in (Decimal(0), Decimal(1)):
            raise ApiError(
                "ASSESSMENT_MARK_OFF_STEP",
                f"Question {row['number']} is right (1) or wrong (0).",
                422,
            )
        return
    step = Decimal(str(results.mark_step(packet, row["item_id"])))
    if step <= 0:
        step = Decimal(1)
    units = (new - row["low"]) / step
    if units != units.to_integral_value():
        raise ApiError(
            "ASSESSMENT_MARK_OFF_STEP",
            f"The mark for question {row['number']} must move in steps of {step.normalize()}.",
            422,
        )


def correct(
    db: Session, access: AssessmentAccess, attempt_id: UUID, payload: ResultCorrection
) -> dict:
    attempt, request, instrument = _load(db, access, attempt_id, lock=True)
    revision_matches(attempt.revision, payload.expected_revision)
    packet = results.packet_of(attempt)
    answers, _ = results.answers_of(attempt)
    result = results.result_of(attempt)
    scored = {
        row["item_id"]: row for row in _scored(packet, instrument.marker_mode, answers, result)
    }
    given = {mark.item_id: mark for mark in payload.marks}
    if len(given) != len(payload.marks):
        raise ApiError("ASSESSMENT_MARKS_INCOMPLETE", "Give each question once.", 422)
    unknown = set(given) - set(scored)
    if unknown:
        raise ApiError(
            "ASSESSMENT_MARK_UNKNOWN_ITEM", "A question is not a scored part of this test.", 422
        )
    changes: list[tuple[dict, Decimal]] = []
    entries: list[tuple[str, Decimal | None, Decimal | None]] = []
    item_feedback = dict(result.get("item_feedback") or {})
    for key, mark in given.items():
        row = scored[key]
        new = _decimal(mark.mark)
        if not row["low"] <= new <= row["high"]:
            raise ApiError(
                "ASSESSMENT_MARK_OUT_OF_RANGE",
                f"The mark for question {row['number']} is outside its range.",
                422,
            )
        if new != row["mark"]:
            _check_step(packet, row, new)
        feedback_changed = False
        if mark.feedback is not None:
            text = mark.feedback.strip()
            feedback_changed = text != item_feedback.get(key, "")
            if text:
                item_feedback[key] = text
            else:
                item_feedback.pop(key, None)
        if new != row["mark"]:
            changes.append((row, new))
            entries.append((key, row["mark"], new))
        elif feedback_changed:
            entries.append((key, row["mark"], new))
    overall_changed = False
    if payload.feedback is not None:
        text = payload.feedback.strip()
        overall_changed = text != (result.get("feedback") or "")
        result["feedback"] = text
    if not entries and not overall_changed:
        raise ApiError("ASSESSMENT_CORRECTION_EMPTY", "Nothing was changed.", 422)
    if overall_changed and not entries:
        entries.append(("", None, None))
    result["item_feedback"] = item_feedback
    current = core.now()
    old_total = attempt.score_total
    _set_marks(db, access, attempt, result, changes, current)
    results._rescore(attempt, instrument, packet, answers, result)
    attempt.result_corrected_at = current
    attempt.revision += 1
    batch = _record(
        db,
        access,
        attempt,
        kind="correction",
        reason=payload.reason,
        entries=entries,
        old_total=old_total,
        current=current,
    )
    record_audit_log(
        db,
        access.admin,
        "assessments.result.corrected",
        "hci_assignment",
        entity_id=attempt.id,
        details={
            "request_id": str(request.id),
            "batch_id": str(batch),
            "kind": "correction",
            "marks_changed": len(changes),
            "rows": len(entries),
            "feedback_changed": overall_changed,
        },
    )
    _log_change(db, access, attempt, instrument, "result_corrected", len(changes), batch)
    commit(db)
    return correction(db, access, attempt.id)


# ---- re-mark from the current keys ----------------------------------------------


def _latest(db: Session, company: UUID, instrument_id: UUID):
    """The latest published version of the test with its items and sealed rules."""
    version_id = core.published_version_ids(db, company, [instrument_id]).get(instrument_id)
    if version_id is None:
        raise ApiError(
            "ASSESSMENT_NO_PUBLISHED_VERSION", "This test has no published version now.", 409
        )
    version = db.scalar(
        select(HciContentVersion)
        .options(undefer(HciContentVersion.items))
        .where(HciContentVersion.id == version_id, HciContentVersion.company_id == company)
    )
    definition = db.scalar(
        select(HciScoringDefinition)
        .options(undefer(HciScoringDefinition.encrypted_rules))
        .where(
            HciScoringDefinition.company_id == company,
            HciScoringDefinition.version_id == version_id,
        )
    )
    rules = (
        unseal(definition.encrypted_rules, company, version_id, "scoring")
        if definition is not None
        else {}
    )
    items = {item["original_id"]: item for item in (version.items or [])}
    return version, items, rules.get("keys", {}) or {}


def _plan(db: Session, attempt: HciAssignment, instrument: HciInstrument) -> dict:
    packet = results.packet_of(attempt)
    answers, _ = results.answers_of(attempt)
    result = results.result_of(attempt)
    version, latest_items, latest_keys = _latest(db, attempt.company_id, instrument.id)
    scored = _scored(packet, instrument.marker_mode, answers, result)
    rows, changes = [], []
    for row in scored:
        key = row["item_id"]
        status, after = remark_rules.remark_item(
            then_kind=row["kind"],
            person_marked=not row["keyed"],
            before=row["mark"] if row["mark"] is not None else row["low"],
            low=row["low"],
            high=row["high"],
            answer=answers.get(key),
            latest_item=latest_items.get(key),
            latest_key=latest_keys.get(key),
            then_item=row["item"],
        )
        after = _decimal(after)
        rows.append(
            {
                "item_id": key,
                "number": row["number"],
                "before": _number(row["mark"]),
                "after": float(after),
                "max": float(row["high"]),
                "status": status,
            }
        )
        if status in ("changed", "same"):
            changes.append((row, after, latest_keys.get(key)))
    # The total after: the same formula as release, with the new marks.
    marks = {k: Decimal(v) for k, v in (result.get("marks") or {}).items()}
    overrides = dict(result.get("key_overrides") or {})
    for row, after, _ in changes:
        if row["keyed"]:
            overrides[row["item_id"]] = str(after)
        else:
            marks[row["item_id"]] = after
    shares = results._shares(packet, answers, instrument.marker_mode, marks, overrides)
    after_total = results._total(packet, shares) if shares else None
    preview = {
        "attempt_id": str(attempt.id),
        "revision": attempt.revision,
        "from_version": str(attempt.version_id) if attempt.version_id else packet.get("version_id"),
        "to_version": str(version.id),
        "to_version_label": version.label,
        "rows": rows,
        "before_total": core.score_number(attempt.score_total),
        "after_total": core.score_number(after_total),
    }
    preview["preview_hash"] = preview_hash(preview)
    return {"preview": preview, "changes": changes, "version": version, "result": result}


def _log_change(
    db: Session,
    access: AssessmentAccess,
    attempt: HciAssignment,
    instrument: HciInstrument,
    event_type: str,
    changed: int,
    batch,
) -> None:
    """Spec 021: one Logs entry per correction or re-mark (counts, never marks)."""
    word = "corrected" if event_type == "result_corrected" else "re-marked"
    assessment_log.activity(
        db,
        event_type,
        company_id=attempt.company_id,
        summary=f"Result {word} ({changed} mark(s) changed)",
        employee_id=attempt.employee_id,
        attempt_id=attempt.id,
        instrument_id=instrument.id,
        admin_user_id=access.admin.id,
        details={"marks_changed": changed, "batch_id": str(batch)},
    )


def preview_hash(preview: dict) -> str:
    """sha256 over the rows, both totals, the revision and the versions."""
    body = {
        key: preview[key]
        for key in ("rows", "before_total", "after_total", "revision", "from_version", "to_version")
    }
    text = json.dumps(body, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def remark_preview(db: Session, access: AssessmentAccess, attempt_id: UUID) -> dict:
    attempt, _, instrument = _load(db, access, attempt_id)
    return _plan(db, attempt, instrument)["preview"]


def remark(db: Session, access: AssessmentAccess, attempt_id: UUID, payload: RemarkApply) -> dict:
    attempt, request, instrument = _load(db, access, attempt_id, lock=True)
    revision_matches(attempt.revision, payload.expected_revision)
    plan = _plan(db, attempt, instrument)
    if plan["preview"]["preview_hash"] != payload.preview_hash:
        raise ApiError(
            "ASSESSMENT_REMARK_CHANGED",
            "The result or the test's keys changed since the preview. Preview again.",
            409,
        )
    moved = [(row, after, key) for row, after, key in plan["changes"] if after != row["mark"]]
    if not moved:
        raise ApiError("ASSESSMENT_REMARK_NOTHING", "Re-marking changes no mark.", 422)
    result = plan["result"]
    current = core.now()
    old_total = attempt.score_total
    _set_marks(db, access, attempt, result, [(row, after) for row, after, _ in moved], current)
    remark_keys = result.setdefault("remark_keys", {})
    for row, _, key in moved:
        if row["keyed"]:
            remark_keys[row["item_id"]] = key
    answers, _ = results.answers_of(attempt)
    results._rescore(attempt, instrument, results.packet_of(attempt), answers, result)
    attempt.result_corrected_at = current
    attempt.revision += 1
    batch = _record(
        db,
        access,
        attempt,
        kind="remark",
        reason=payload.reason,
        entries=[(row["item_id"], row["mark"], after) for row, after, _ in moved],
        old_total=old_total,
        current=current,
        keys_version_id=plan["version"].id,
    )
    record_audit_log(
        db,
        access.admin,
        "assessments.result.corrected",
        "hci_assignment",
        entity_id=attempt.id,
        details={
            "request_id": str(request.id),
            "batch_id": str(batch),
            "kind": "remark",
            "marks_changed": len(moved),
            "needs_person": sum(
                1 for row in plan["preview"]["rows"] if row["status"] == "needs_person"
            ),
            "keys_version_id": str(plan["version"].id),
        },
    )
    _log_change(db, access, attempt, instrument, "result_remarked", len(moved), batch)
    commit(db)
    return correction(db, access, attempt.id)
