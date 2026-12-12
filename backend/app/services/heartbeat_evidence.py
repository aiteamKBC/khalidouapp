"""Select only heartbeat evidence consumed by the canonical timeline.

Diagnostic frames remain intact in the ledger. Re-reading their unrelated
fields for every prior checkpoint adds transfer/JSON decoding work to each
new heartbeat. This SQL expression narrows reads, without coercing the types
that the evidence validator deliberately distinguishes.
"""

from sqlalchemy import JSON, String
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.sql.functions import FunctionElement


HEARTBEAT_EVIDENCE_FIELDS = (
    "active_seconds",
    "idle_seconds",
    "status",
    "agent_version",
    "observation_run_id",
    "observed_idle_seconds",
    "state_snapshot",
    "input_integrity",
)


class heartbeat_evidence_payload(FunctionElement):
    type = JSON()
    inherit_cache = True


@compiles(heartbeat_evidence_payload)
def _unprojected_payload(element, compiler, **kw):
    # Keep other dialects compatible; the supported production/test databases
    # have explicit implementations below.
    return compiler.process(next(iter(element.clauses)), **kw)


@compiles(heartbeat_evidence_payload, "postgresql")
def _postgres_payload(element, compiler, **kw):
    payload = next(iter(element.clauses))
    condition = f"json_typeof({compiler.process(payload, **kw)}) = 'object'"
    columns = ", ".join(f'"{key}" json' for key in HEARTBEAT_EVIDENCE_FIELDS)
    # Preserve null/scalar/array source shapes as well as every JSON value type.
    # Text extraction or numeric casts would change evidence validity.
    return (
        f"CASE WHEN {condition} "
        # A JSON column is parsed for each -> extraction. Expand the record
        # once, retaining JSON-typed fields (not text/bool/number casts), then
        # serialize only those fields. Read-only production samples showed
        # repeated -> calls could cost more than transferring the raw frame.
        f"THEN (SELECT row_to_json(_heartbeat_evidence) "
        f"FROM json_to_record({compiler.process(payload, **kw)}) "
        f"AS _heartbeat_evidence({columns})) "
        f"ELSE {compiler.process(payload, **kw)} END"
    )


@compiles(heartbeat_evidence_payload, "sqlite")
def _sqlite_payload(element, compiler, **kw):
    payload = next(iter(element.clauses))
    condition = f"json_type({compiler.process(payload, **kw)}) = 'object'"
    fields = ", ".join(
        f"{compiler.render_literal_value(key, String())}, "
        f"{compiler.process(payload, **kw)} -> {compiler.render_literal_value(f'$.{key}', String())}"
        for key in HEARTBEAT_EVIDENCE_FIELDS
    )
    # SQLite's -> returns JSON (including true/false and nested structures).
    # json_extract would turn booleans into integers, breaking typed snapshots.
    return (
        f"CASE WHEN {condition} "
        f"THEN json_object({fields}) ELSE {compiler.process(payload, **kw)} END"
    )
