"""Pure rules for "Who is this for?" audiences (owner request 13 Dec, part C1).

An audience is::

    {"include": [Clause, ...], "exclude": [Clause, ...]}
    Clause = {"conditions": [Condition, ...]}

A person is in the audience when they match at least one include clause and no
exclude clause. A clause matches when every one of its conditions matches.
The default screen builds one include clause with one condition; the advanced
view adds more conditions ("and") or more clauses ("or").

Condition types (``type``):

- ``everyone``: every current employee (never candidates).
- ``teams``: ``team_ids``; an active member of any of them.
- ``people``: ``employee_ids`` (employees or candidates), at most 1000.
- ``job_title`` / ``seniority`` / ``stack``: ``values``, matched without case
  against the employee's job title, professional seniority or stack.
- ``team_role``: ``role`` = ``members`` | ``leaders``, optional ``team_ids``.
  Leaders are team owners whose admin account is linked to the employee.
- ``joined_within_days``: ``days``; start date (or record creation) within N days.
- ``employed_over_months``: ``months``; start date more than N months ago.
- ``candidates``: ``scope`` = ``all`` | ``teams`` | ``positions`` with
  ``team_ids`` (team applied to) or ``positions``. Open candidates only
  (no outcome yet). A clause with a candidates condition may hold only
  candidate conditions and ``people``.

Nobody archived, deleted or marked not hired is ever in an audience (enforced
in ``app.services.assessment_audience``). This module has no I/O.
"""

from dataclasses import dataclass
from uuid import UUID

MAX_CLAUSES = 10
MAX_CONDITIONS = 8
MAX_IDS = 1000
MAX_VALUES = 50
MAX_DAYS = 3650
MAX_MONTHS = 600

STAFF_TYPES = {
    "everyone",
    "teams",
    "job_title",
    "seniority",
    "stack",
    "team_role",
    "joined_within_days",
    "employed_over_months",
}
CANDIDATE_TYPES = {"candidates"}
SHARED_TYPES = {"people"}
TYPES = STAFF_TYPES | CANDIDATE_TYPES | SHARED_TYPES
VALUE_TYPES = {"job_title", "seniority", "stack"}


class AudienceError(ValueError):
    """An invalid audience. The message is safe to show to HR."""


@dataclass(frozen=True)
class Condition:
    type: str
    team_ids: tuple[UUID, ...] = ()
    employee_ids: tuple[UUID, ...] = ()
    values: tuple[str, ...] = ()
    role: str | None = None
    days: int | None = None
    months: int | None = None
    scope: str | None = None
    positions: tuple[str, ...] = ()

    def as_json(self) -> dict:
        data: dict = {"type": self.type}
        if self.type == "teams" or (self.type == "team_role" and self.team_ids):
            data["team_ids"] = [str(value) for value in self.team_ids]
        if self.type == "people":
            data["employee_ids"] = [str(value) for value in self.employee_ids]
        if self.type in VALUE_TYPES:
            data["values"] = list(self.values)
        if self.type == "team_role":
            data["role"] = self.role
        if self.type == "joined_within_days":
            data["days"] = self.days
        if self.type == "employed_over_months":
            data["months"] = self.months
        if self.type == "candidates":
            data["scope"] = self.scope
            if self.scope == "teams":
                data["team_ids"] = [str(value) for value in self.team_ids]
            if self.scope == "positions":
                data["positions"] = list(self.positions)
        return data


@dataclass(frozen=True)
class Clause:
    conditions: tuple[Condition, ...]

    @property
    def for_candidates(self) -> bool:
        return any(condition.type in CANDIDATE_TYPES for condition in self.conditions)

    def as_json(self) -> dict:
        return {"conditions": [condition.as_json() for condition in self.conditions]}


@dataclass(frozen=True)
class Audience:
    include: tuple[Clause, ...]
    exclude: tuple[Clause, ...] = ()

    def as_json(self) -> dict:
        return {
            "include": [clause.as_json() for clause in self.include],
            "exclude": [clause.as_json() for clause in self.exclude],
        }

    @property
    def is_everyone(self) -> bool:
        return any(
            any(condition.type == "everyone" for condition in clause.conditions)
            for clause in self.include
        )

    @property
    def reaches_candidates(self) -> bool:
        return any(clause.for_candidates for clause in self.include) or any(
            condition.type == "people" for clause in self.include for condition in clause.conditions
        )

    def team_ids(self) -> set[UUID]:
        found: set[UUID] = set()
        for clause in (*self.include, *self.exclude):
            for condition in clause.conditions:
                found.update(condition.team_ids)
        return found

    def employee_ids(self) -> set[UUID]:
        found: set[UUID] = set()
        for clause in (*self.include, *self.exclude):
            for condition in clause.conditions:
                found.update(condition.employee_ids)
        return found


def _uuids(raw, field: str) -> tuple[UUID, ...]:
    if not isinstance(raw, list) or not raw:
        raise AudienceError(f"Choose at least one entry for {field}.")
    if len(raw) > MAX_IDS:
        raise AudienceError(f"Choose at most {MAX_IDS} entries for {field}.")
    try:
        values = tuple(dict.fromkeys(UUID(str(value)) for value in raw))
    except (TypeError, ValueError):
        raise AudienceError(f"An entry in {field} is not valid.") from None
    return values


def _texts(raw, field: str) -> tuple[str, ...]:
    if not isinstance(raw, list) or not raw:
        raise AudienceError(f"Give at least one value for {field}.")
    if len(raw) > MAX_VALUES:
        raise AudienceError(f"Give at most {MAX_VALUES} values for {field}.")
    values = []
    for value in raw:
        if not isinstance(value, str) or not value.strip() or len(value.strip()) > 255:
            raise AudienceError(f"A value for {field} is not valid.")
        values.append(value.strip())
    return tuple(dict.fromkeys(values))


def _number(raw, field: str, highest: int) -> int:
    if type(raw) is not int or not 1 <= raw <= highest:
        raise AudienceError(f"{field} must be a whole number from 1 to {highest}.")
    return raw


def parse_condition(raw) -> Condition:
    if not isinstance(raw, dict) or raw.get("type") not in TYPES:
        raise AudienceError("Choose who this is for.")
    kind = raw["type"]
    if kind == "everyone":
        return Condition("everyone")
    if kind == "teams":
        return Condition("teams", team_ids=_uuids(raw.get("team_ids"), "teams"))
    if kind == "people":
        return Condition("people", employee_ids=_uuids(raw.get("employee_ids"), "people"))
    if kind in VALUE_TYPES:
        label = {"job_title": "job title", "seniority": "seniority", "stack": "stack"}[kind]
        return Condition(kind, values=_texts(raw.get("values"), label))
    if kind == "team_role":
        role = raw.get("role")
        if role not in {"members", "leaders"}:
            raise AudienceError("Choose members or team leaders.")
        teams = raw.get("team_ids")
        return Condition("team_role", role=role, team_ids=_uuids(teams, "teams") if teams else ())
    if kind == "joined_within_days":
        return Condition(kind, days=_number(raw.get("days"), "Days", MAX_DAYS))
    if kind == "employed_over_months":
        return Condition(kind, months=_number(raw.get("months"), "Months", MAX_MONTHS))
    scope = raw.get("scope")
    if scope == "all":
        return Condition("candidates", scope="all")
    if scope == "teams":
        return Condition("candidates", scope="teams", team_ids=_uuids(raw.get("team_ids"), "teams"))
    if scope == "positions":
        return Condition(
            "candidates", scope="positions", positions=_texts(raw.get("positions"), "position")
        )
    raise AudienceError("Choose which candidates.")


def parse_clause(raw) -> Clause:
    if not isinstance(raw, dict) or not isinstance(raw.get("conditions"), list):
        raise AudienceError("An audience part is not valid.")
    items = raw["conditions"]
    if not items:
        raise AudienceError("An audience part needs at least one condition.")
    if len(items) > MAX_CONDITIONS:
        raise AudienceError(f"An audience part takes at most {MAX_CONDITIONS} conditions.")
    conditions = tuple(parse_condition(item) for item in items)
    kinds = {condition.type for condition in conditions}
    if kinds & CANDIDATE_TYPES and kinds & STAFF_TYPES:
        raise AudienceError("Candidates cannot be combined with employee conditions in one part.")
    if "everyone" in kinds and len(conditions) > 1:
        raise AudienceError("Everyone cannot be combined with other conditions in one part.")
    return Clause(conditions)


def parse(raw) -> Audience:
    """Validate a stored or submitted audience. Raises AudienceError."""
    if not isinstance(raw, dict) or set(raw) - {"include", "exclude"}:
        raise AudienceError("The audience is not valid.")
    include = raw.get("include")
    exclude = raw.get("exclude") or []
    if not isinstance(include, list) or not include:
        raise AudienceError("Choose who this is for.")
    if not isinstance(exclude, list):
        raise AudienceError("The exceptions are not valid.")
    if len(include) + len(exclude) > MAX_CLAUSES:
        raise AudienceError(f"An audience takes at most {MAX_CLAUSES} parts.")
    return Audience(
        include=tuple(parse_clause(item) for item in include),
        exclude=tuple(parse_clause(item) for item in exclude),
    )


def canonical(audience: Audience) -> str:
    """The same text for the same audience, whatever order its parts were saved in."""

    def condition(value: Condition) -> str:
        data = {
            key: sorted(item) if isinstance(item, list) else item
            for key, item in value.as_json().items()
        }
        return repr(sorted(data.items()))

    def side(clauses: tuple[Clause, ...]) -> list[list[str]]:
        return sorted(sorted({condition(item) for item in part.conditions}) for part in clauses)

    return repr((side(audience.include), side(audience.exclude)))


EVERYONE = Audience(include=(Clause((Condition("everyone"),)),))


def check_leader_scope(audience: Audience, led_team_ids: set[UUID]) -> None:
    """C6: a team leader's audience stays inside the teams he leads.

    Never everyone, never candidates, never another team. Every include clause
    must name his teams (teams or team_role with team_ids) or specific people;
    people are then checked against his teams' members by the service, which
    also intersects every result with them.
    """
    if not led_team_ids:
        raise AudienceError("You do not lead a team, so you cannot assign tests.")
    if audience.is_everyone:
        raise AudienceError("Only HR can assign a test to everyone.")
    if any(clause.for_candidates for clause in (*audience.include, *audience.exclude)):
        raise AudienceError("Only HR can assign a test to candidates.")
    if not audience.team_ids() <= led_team_ids:
        raise AudienceError("Choose only teams you lead.")
    for clause in audience.include:
        scoped = any(
            (condition.type in {"teams", "team_role"} and condition.team_ids)
            or condition.type == "people"
            for condition in clause.conditions
        )
        if not scoped:
            raise AudienceError("Start each part with one of your teams or with named people.")


def _join(names: list[str]) -> str:
    names = [name for name in names if name]
    if len(names) <= 1:
        return names[0] if names else ""
    if len(names) == 2:
        return f"{names[0]} and {names[1]}"
    if len(names) > 3:
        return f"{names[0]}, {names[1]} and {len(names) - 2} more"
    return f"{', '.join(names[:-1])} and {names[-1]}"


def _team_names(ids, teams: dict) -> str:
    return _join([teams.get(identity, "a removed team") for identity in ids])


def describe_condition(condition: Condition, teams: dict) -> str:
    kind = condition.type
    if kind == "everyone":
        return "everyone"
    if kind == "teams":
        return _team_names(condition.team_ids, teams)
    if kind == "people":
        count = len(condition.employee_ids)
        return "1 named person" if count == 1 else f"{count} named people"
    if kind == "job_title":
        return f"job title {_join(list(condition.values))}"
    if kind == "seniority":
        return f"{_join(list(condition.values))} seniority"
    if kind == "stack":
        return f"stack {_join(list(condition.values))}"
    if kind == "team_role":
        who = "team leaders" if condition.role == "leaders" else "team members"
        return f"{who} of {_team_names(condition.team_ids, teams)}" if condition.team_ids else who
    if kind == "joined_within_days":
        return f"joined in the last {condition.days} days"
    if kind == "employed_over_months":
        return f"employed over {condition.months} months"
    if condition.scope == "teams":
        return f"candidates for {_team_names(condition.team_ids, teams)}"
    if condition.scope == "positions":
        return f"candidates for {_join(list(condition.positions))}"
    return "all open candidates"


def describe_clause(clause: Clause, teams: dict) -> str:
    return ", ".join(describe_condition(condition, teams) for condition in clause.conditions)


def describe(audience: Audience, teams: dict) -> str:
    """One short phrase for lists, e.g. "Sales and Support, except team leaders".

    ``teams`` maps team id to name. Sentence case, no counts of people (the
    screens show the live count next to it).
    """
    text = "; or ".join(describe_clause(clause, teams) for clause in audience.include)
    if audience.exclude:
        text += ", except " + "; ".join(
            describe_clause(clause, teams) for clause in audience.exclude
        )
    return text[:1].upper() + text[1:]
