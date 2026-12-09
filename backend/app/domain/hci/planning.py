"""Instrument identifiers are source requirements, never employee title inference."""

TEMPLATES = (
    {
        "kind": "onboarding",
        "title": "New employee onboarding",
        "required_codes": ["PCO", "RIA", "BFT", "ASP", "VER", "NVR", "LOG", "ENG", "PSY"],
        "optional_codes": ["TEC", "MWB"],
        "sessions": [
            "Orientation and preferences",
            "Reasoning",
            "English",
            "Role competence when applicable",
            "Psychological resources",
        ],
        "note": "Use several short sessions. Optional well-being requires separate consent and a care pathway; technical eligibility is explicitly configured.",
    },
    {
        "kind": "monthly_organisation",
        "title": "Monthly organisational feedback",
        "required_codes": ["JS", "PEOU", "PU", "TI", "OJ", "SS", "HRE"],
        "optional_codes": [],
        "sessions": ["Organisational feedback"],
        "note": "Combined M4/M5 package; preserve separate source dimensions. This deployment is confidential and identity-linked, with continuing screenshots.",
    },
    {
        "kind": "monthly_development",
        "title": "Monthly development check-in",
        "required_codes": ["PSY", "RCL", "CPC"],
        "optional_codes": ["MWB"],
        "sessions": ["Resources and development"],
        "note": "MWB is optional and requires an approved care pathway.",
    },
    {
        "kind": "quarterly_pco",
        "title": "Quarterly orientation review",
        "required_codes": ["PCO"],
        "optional_codes": [],
        "sessions": ["Orientation review"],
        "note": "Revisit the onboarding baseline; do not infer change without considering measurement error.",
    },
    {
        "kind": "annual_asp",
        "title": "Optional annual aspirations",
        "required_codes": ["ASP"],
        "optional_codes": [],
        "sessions": ["Career aspirations"],
        "note": "Optional annual career conversation.",
    },
    {
        "kind": "purposeful_retest",
        "title": "Purposeful alternate-form retest",
        "required_codes": [],
        "optional_codes": ["ENG", "TEC", "VER", "NVR", "LOG"],
        "sessions": ["Alternate reviewed form"],
        "note": "Document the development purpose and use an alternate reviewed question set; no frequent high-stakes retesting.",
    },
)


def validate_template(kind: str, codes: list[str]):
    template = next(row for row in TEMPLATES if row["kind"] == kind)
    actual = set(codes)
    if not set(template["required_codes"]) <= actual or not actual <= set(
        template["required_codes"] + template["optional_codes"]
    ):
        raise ValueError(
            "Include every required source instrument and only the template's optional instruments."
        )
    if len(actual) != len(codes):
        raise ValueError("A package cannot repeat the same instrument.")
