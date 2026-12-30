"""Which AI features are set up (spec 024 phase 7). HR and General Admin only.

Only the names of the settings that are still empty are returned: never a
value, a key or a part of one.
"""

from app.core.config import settings
from app.services.assessment_access import AssessmentAccess

KEY = "OPENAI_API_KEY"
PLAN_MODEL = "OPENAI_PLAN_MODEL"


def _features() -> list[tuple[str, str, str]]:
    """(feature, its own model setting, the value). Each falls back to the plan model."""
    return [
        ("plans", PLAN_MODEL, settings.openai_plan_model),
        ("survey_reading", "OPENAI_SURVEY_MODEL", settings.openai_survey_model),
        ("report_summary", "OPENAI_REPORT_MODEL", settings.openai_report_model),
        ("written_marking", "OPENAI_MARKING_MODEL", settings.openai_marking_model),
        ("personal_analysis", "OPENAI_PERSONAL_MODEL", settings.openai_personal_model),
    ]


def read(access: AssessmentAccess) -> dict:
    access.require_hr()
    has_key = bool(settings.openai_api_key.get_secret_value().strip())
    plan_model = settings.openai_plan_model.strip()
    rows = []
    for key, name, value in _features():
        own = value.strip()
        missing = [] if has_key else [KEY]
        if not own and not plan_model:
            missing.append(name)
        rows.append(
            {
                "key": key,
                "ready": not missing,
                "missing": missing,
                "uses_fallback": bool(name != PLAN_MODEL and not own and plan_model),
            }
        )
    return {"features": rows}
