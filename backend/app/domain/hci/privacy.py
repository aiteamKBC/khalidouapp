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
