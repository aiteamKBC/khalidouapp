"""What may be stored together for the monthly staff survey.

The answers table holds no employee, device, IP, session or timestamp; the
participation flag holds no response reference and no timestamp. The two are
written in separate transactions. Tests pin the column sets so a later change
cannot silently re-link them. Results are live (owner decision, 13 Dec 2026), so
with few answers a response may be recognisable; the notice says so.
"""

RESPONSE_COLUMNS = frozenset({"id", "company_id", "window_id", "team_id", "encrypted_answers"})
PARTICIPATION_COLUMNS = frozenset({"id", "company_id", "window_id", "employee_id"})
FORBIDDEN_RESPONSE_KEYS = frozenset(
    {
        "employee_id",
        "employee_code",
        "email",
        "name",
        "device_id",
        "ip",
        "ip_address",
        "user_agent",
        "session_id",
        "created_at",
        "updated_at",
        "submitted_at",
        "participation_id",
    }
)
# Owner decision (12 Dec 2026): no minimum group size for this survey.
MINIMUM_GROUP_SIZE = 1
# Instruments answered together as one monthly survey, in display order.
STAFF_SURVEY_CODES = ("JS", "PEOU", "PU", "TI", "OJ", "SS", "HRE")
SURVEY_OPEN_DAY, SURVEY_OPEN_DAYS = 10, 7
CHECKIN_OPEN_DAY, CHECKIN_OPEN_DAYS = 20, 7

# Owner decision 13 Dec 2026: results are live, so the notice says HR sees them
# as soon as an answer is submitted, and that few answers may be recognisable.
SURVEY_NOTICE_DEFAULT = (
    "This monthly staff survey does not store your name or employee ID with your "
    "answers. Khaliduo keeps a separate yes/no record that you answered this month, "
    "only to stop reminders and prevent answering twice. HR can see the results, as "
    "team and company averages, as soon as you submit. Choosing your team is "
    "optional; without it your answers count company-wide only. In a small team, or "
    "while only a few people have answered, your answers may be recognisable. "
    "Screenshots are paused while this survey is open."
)


def assert_anonymous_payload(payload: dict) -> None:
    """Refuse a response payload that carries identity or timing fields."""
    present = FORBIDDEN_RESPONSE_KEYS & set(payload)
    if present:
        raise ValueError("Anonymous answers cannot include identity or timing fields.")


def can_show_group(response_count: int) -> bool:
    return response_count >= MINIMUM_GROUP_SIZE


# Phrases that would promise more than the survey can keep (spec 013 section 1):
# with no minimum group size, a small team's answers may be recognisable.
OVERPROMISING_PHRASES = (
    "never be recognis",
    "never be recogniz",
    "never be identif",
    "never be traced",
    "cannot be identified",
    "can't be identified",
    "cannot be recognised",
    "cannot be recognized",
    "completely anonymous",
    "fully anonymous",
    "100% anonymous",
)


def notice_problems(text: str) -> list[str]:
    """Reasons an HR-written survey notice cannot be saved (empty when it is fine)."""
    lowered = " ".join(text.lower().split())
    problems = []
    if "name" not in lowered:
        problems.append("Say that your name is not stored with the answers.")
    if " id" not in f" {lowered}".replace("(", " ").replace("/", " "):
        problems.append("Say that your employee ID is not stored with the answers.")
    if any(phrase in lowered for phrase in OVERPROMISING_PHRASES):
        problems.append(
            "Do not promise that answers can never be recognised; results are shown for "
            "any group, even a small one."
        )
    return problems


def dimension_key(instrument_code: str, dimension: str) -> str:
    """Stable insight key: one mean per scoring dimension per instrument."""
    return f"{instrument_code}:{dimension}"


def dimension_means(scored: list[dict[str, dict[str, float | None]]]) -> dict[str, float | None]:
    """Mean of each dimension over the responses that produced a score.

    ``scored`` holds one mapping per response: ``{dimension_key: score|None}``.
    No minimum group size (owner decision): one response gives its own value.
    A dimension nobody scored is ``None``, never zero.
    """
    totals: dict[str, list[float]] = {}
    for response in scored:
        for key, value in response.items():
            bucket = totals.setdefault(key, [])
            if value is not None:
                bucket.append(float(value))
    return {
        key: (round(sum(values) / len(values), 2) if values else None)
        for key, values in sorted(totals.items())
    }
