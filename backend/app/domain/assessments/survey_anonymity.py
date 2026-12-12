"""What may be stored together for the anonymous monthly staff survey.

The answers table holds no employee, device, IP, session or timestamp; the
participation flag holds no response reference and no timestamp. Tests pin the
column sets so a later change cannot silently re-link them.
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

# Draft wording, pending the owner's exact text (plan.md section 7).
SURVEY_NOTICE_DEFAULT = (
    "This monthly staff survey does not store your name or employee ID with your "
    "answers. Khaliduo keeps a separate yes/no record that you answered this month, "
    "only to stop reminders and prevent answering twice. Choosing your team is "
    "optional; without it your answers count company-wide only. Results are shown "
    "for any group, even a small one, so someone may be able to guess an answer in "
    "a small team. Screenshots are paused while this survey is open."
)


def assert_anonymous_payload(payload: dict) -> None:
    """Refuse a response payload that carries identity or timing fields."""
    present = FORBIDDEN_RESPONSE_KEYS & set(payload)
    if present:
        raise ValueError("Anonymous answers cannot include identity or timing fields.")


def can_show_group(response_count: int) -> bool:
    return response_count >= MINIMUM_GROUP_SIZE
