"""Design and language pass: the Word importer writes short, clean instructions
in English and Arabic instead of copying the paper's front matter, and keeps
the worded scale ends, the not-applicable choice and Arabic section names.
Arabic versions of the fixed server texts are returned to employees."""

from app.domain.assessments import arabic, instructions
from app.domain.assessments.survey_anonymity import SURVEY_NOTICE_DEFAULT
from app.domain.hci import privacy, projection
from app.services import assessment_import as importer
from test_assessment_import import docx

# What the KBC papers open with; none of it may reach an employee.
FRONT_MATTER = [
    "01 Employee Profiling",
    "PILOT • DEVELOPMENT USE ONLY",
    "Synthetic Traits",
    "سمات تجريبية",
    "Administration: quarterly, 10 minutes, by HR.",
    "Employee ID: ________  Department: ________  Date: ________",
    "Confidential development record. The employee identifier is held separately.",
    "How accurately does each statement describe you?",
    "إلى أي مدى تصف كل عبارة سلوكك؟",
    "Response anchors",
    "Questionnaire items (20 items)",
]
LEAKS = [
    "Employee Profiling",
    "PILOT",
    "Administration",
    "Employee ID",
    "Confidential development",
    "Response anchors",
    "Questionnaire items",
    "Openness",
    "Calm",
]


def rating_paper():
    anchors = [
        ["Score", "English anchor", "Arabic"],
        ["1", "Very inaccurate", "غير دقيق إطلاقاً"],
        ["10", "Very accurate", "دقيق جداً"],
    ]
    items = [["ID", "English", "العربية", "1–10 / N/A"]] + [
        [f"TR{n:02}", f"Statement {n}", f"عبارة {n}", ""] for n in range(1, 7)
    ]
    dimensions = [
        ["Dimension", "البعد", "Items", "Minimum"],
        ["Openness", "الانفتاح", "TR01–TR03", "2/3"],
        ["Calm", "الهدوء", "TR04-TR06", "2/3"],
    ]
    return docx(FRONT_MATTER, [anchors, items, dimensions])


def test_front_matter_never_reaches_the_instructions():
    parsed = importer.parse_word("TR - Synthetic Traits.docx", rating_paper())
    for leak in LEAKS:
        assert leak not in parsed.instructions, leak
    assert "Employee ID" not in parsed.instructions_ar
    # what it is, how to answer, how long it takes, in each language
    assert parsed.instructions.startswith("These questions are about Synthetic Traits.")
    assert "How accurately does each statement describe you?" in parsed.instructions
    assert "1 (Very inaccurate) to 10 (Very accurate)" in parsed.instructions
    assert "Not applicable" in parsed.instructions
    assert "It takes about 2 minutes." in parsed.instructions  # 6 items x 10 s, minimum 2
    assert parsed.title_ar == "سمات تجريبية"
    assert "1 (غير دقيق إطلاقاً) إلى 10 (دقيق جداً)" in parsed.instructions_ar
    assert "«لا ينطبق»" in parsed.instructions_ar
    assert "دقيقتين" in parsed.instructions_ar


def test_rating_items_keep_anchors_na_and_arabic_sections():
    parsed = importer.parse_word("TR - Synthetic Traits.docx", rating_paper())
    first, last = parsed.items[0], parsed.items[-1]
    assert first["scale_labels"] == {
        "min": "Very inaccurate",
        "max": "Very accurate",
        "min_ar": "غير دقيق إطلاقاً",
        "max_ar": "دقيق جداً",
    }
    assert all(item["allow_na"] for item in parsed.items)
    assert (first["section"], first["section_ar"]) == ("Openness", "الانفتاح")
    assert (last["section"], last["section_ar"]) == ("Calm", "الهدوء")


def test_inline_anchors_and_heading_sections():
    """The CPR/WSP layout: anchors written in the stem, a heading pair before each table."""
    paper = docx(
        [
            "PILOT • ALL ROLES • VOLUNTARY DEVELOPMENT",
            "Work Values",
            "قيم العمل",
            "How important is each feature?",
            "Select one integer from 1 (not important at all) to 10 (extremely important). "
            "N/A or skip is unscored.",
            "اختر عدداً صحيحاً من 1 (غير مهم إطلاقاً) إلى 10 (مهم للغاية).",
        ],
        [
            [["ID", "English", "العربية", "1–10"], ["WV01", "Learning", "التعلم", ""]],
        ],
    )
    parsed = importer.parse_word("WV - Work Values EN-AR.docx", paper)
    assert parsed.title == "Work Values"  # the " EN-AR" tag is dropped
    assert parsed.title_ar == "قيم العمل"
    item = parsed.items[0]
    assert item["scale_labels"] == {
        "min": "Not important at all",
        "max": "Extremely important",
        "min_ar": "غير مهم إطلاقاً",
        "max_ar": "مهم للغاية",
    }
    assert item["allow_na"] is True
    assert "PILOT" not in parsed.instructions


def test_minutes_and_arabic_detection():
    assert instructions.minutes_for(1) == 2
    assert instructions.minutes_for(30) == 5
    assert instructions.is_arabic("سمات الشخصية") and not instructions.is_arabic("Traits")
    assert instructions.question_stem("How often? Rate it.", "?") == "How often?"


def test_choice_instructions_keep_latin_letters_in_arabic():
    english, arabic_text = instructions.choice_instructions(
        title="Verbal Reasoning", title_ar="الاستدلال اللفظي", item_count=10
    )
    assert english.startswith("This is the Verbal Reasoning test.")
    assert "A to D" in english and "A إلى D" in arabic_text
    assert "10 أسئلة" in arabic_text


def test_fixed_server_texts_have_arabic_versions():
    for english in (
        privacy.IDENTITY_LINKED_NOTICE,
        privacy.CHECKIN_NOTICE,
        SURVEY_NOTICE_DEFAULT,
        arabic.purpose_for("questionnaire")[0],
    ):
        translated = arabic.arabic_for(english)
        assert translated and instructions.is_arabic(translated)
    # HR's own wording has no translation: the screen shows it in English, marked.
    assert arabic.arabic_for("Our own notice written by HR.") == ""
    assert len(arabic.STATION_RULES_AR) == 5 and len(arabic.CANDIDATE_STATION_RULES_AR) == 5


def test_purpose_lines_are_plain():
    for kind in ("questionnaire", "checkin", "wellbeing", "conduct", None):
        english, arabic_text = arabic.purpose_for(kind)
        assert "spec" not in english.lower() and "(" not in english
        assert instructions.is_arabic(arabic_text)


def test_arabic_items_show_the_arabic_section_and_keep_the_english_key():
    item = {
        "original_id": "TR01",
        "kind": "scale",
        "prompt": "Statement",
        "prompt_ar": "عبارة",
        "section": "Openness",
        "section_ar": "الانفتاح",
        "scale_min": 1,
        "scale_max": 10,
    }
    shown = projection.employee_item(item, "ar")
    assert shown["section"] == "الانفتاح" and shown["section_en"] == "Openness"
    assert projection.employee_item(item, "en")["section"] == "Openness"
