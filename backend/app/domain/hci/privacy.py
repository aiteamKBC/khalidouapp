"""Participant privacy notices for spec 013 open assessments.

Two kinds of open assessment exist:
- identity-linked questionnaires, conduct papers and the monthly check-in: the
  answers are stored against the employee's profile;
- the anonymous monthly staff survey: no name or employee ID is stored with the
  answers (its notice lives in ``app.domain.assessments.survey_anonymity``).

Tracker screenshots pause while the staff survey or the monthly wellbeing
check-in is open and continue during everything else.
"""

IDENTITY_LINKED_NOTICE = (
    "This assessment is confidential and linked to your employee profile: your answers "
    "and results are stored with your name. HR can see them; team leaders cannot see "
    "questionnaire answers. Work tracking and screenshots continue while you answer, so "
    "people authorised to review workplace screenshots may see answers that are on "
    "screen. Answers and results are kept until HR or an administrator deletes them. "
    "Participation is voluntary; you can decline or withdraw."
)

CHECKIN_NOTICE = (
    "This monthly check-in is confidential and linked to your employee profile: your "
    "answers and results are stored with your name and only HR can see them. The "
    "wellbeing questions are optional and private; team leaders never see them. "
    "Screenshots are paused while this check-in is open in the Khaliduo app; work "
    "tracking time is unchanged. Answers and results are kept until HR or an "
    "administrator deletes them. Participation is voluntary; you can decline or withdraw."
)

# Older callers (hci_delivery) import this name for identity-linked campaigns.
TRACKED_CONFIDENTIAL_NOTICE = IDENTITY_LINKED_NOTICE

# ---- spec 024: personal tests, with the AI-assisted summary ------------------------------

AI_SUMMARY_SENTENCE = (
    "An AI-assisted summary is produced from your topic scores in this test, without your "
    "name or your answers to single questions. You, HR and General Admin can see it; your "
    "team leader cannot."
)
NO_AI_SENTENCE = "Your answers and results in this test are not used for any AI-assisted summary."

PERSONAL_NOTICE = f"{IDENTITY_LINKED_NOTICE} {AI_SUMMARY_SENTENCE}"
PERSONAL_NO_AI_NOTICE = f"{IDENTITY_LINKED_NOTICE} {NO_AI_SENTENCE}"
PERSONAL_CHECKIN_NOTICE = f"{CHECKIN_NOTICE} {AI_SUMMARY_SENTENCE}"
CHECKIN_NO_AI_NOTICE = f"{CHECKIN_NOTICE} {NO_AI_SENTENCE}"


def notice_text(*, checkin: bool, family: str | None, ai_excluded: bool) -> str:
    """The notice of a new campaign. ``checkin`` = screenshots pause while it is open."""
    if family != "person":
        return CHECKIN_NOTICE if checkin else IDENTITY_LINKED_NOTICE
    if ai_excluded:
        return CHECKIN_NO_AI_NOTICE if checkin else PERSONAL_NO_AI_NOTICE
    return PERSONAL_CHECKIN_NOTICE if checkin else PERSONAL_NOTICE
