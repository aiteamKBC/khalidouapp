"""Arabic wording for the fixed texts the server sends to employees. Pure rules.

The English originals live next to the code that uses them (privacy notices,
consent, purposes, exam-device rules, the staff-survey notice). The Arabic here
says the same thing, nothing more. A text HR typed themselves has no Arabic
version: ``arabic_for`` returns "" and the screen falls back to the English
text, marked as English.
"""

from app.domain.assessments import survey_anonymity
from app.domain.hci import privacy

IDENTITY_LINKED_NOTICE_AR = (
    "هذا التقييم سري ومرتبط بملفك الوظيفي: تُحفظ إجاباتك ونتائجك مع اسمك. يمكن لفريق "
    "الموارد البشرية الاطلاع عليها، ولا يمكن لقادة الفرق رؤية إجابات الاستبيانات. يستمر "
    "تتبع العمل والتقاط لقطات الشاشة أثناء إجابتك، لذا قد يرى الأشخاص المخولون بمراجعة "
    "لقطات شاشة العمل الإجابات الظاهرة على الشاشة. تُحفظ الإجابات والنتائج إلى أن يحذفها "
    "فريق الموارد البشرية أو أحد المسؤولين. المشاركة اختيارية، ويمكنك الاعتذار أو الانسحاب."
)

CHECKIN_NOTICE_AR = (
    "هذه المتابعة الشهرية سرية ومرتبطة بملفك الوظيفي: تُحفظ إجاباتك ونتائجك مع اسمك ولا "
    "يطّلع عليها إلا فريق الموارد البشرية. أسئلة الرفاه النفسي اختيارية وخاصة، ولا يراها "
    "قادة الفرق أبداً. يتوقف التقاط لقطات الشاشة ما دامت هذه المتابعة مفتوحة في تطبيق "
    "Khaliduo، ولا يتغير احتساب وقت العمل. تُحفظ الإجابات والنتائج إلى أن يحذفها فريق "
    "الموارد البشرية أو أحد المسؤولين. المشاركة اختيارية، ويمكنك الاعتذار أو الانسحاب."
)

# Spec 024: the sentences the personal tests add to the two notices above.
AI_SUMMARY_SENTENCE_AR = (
    "يُعدّ ملخص بمساعدة الذكاء الاصطناعي من درجات محاورك في هذا الاختبار، من دون اسمك ومن دون "
    "إجاباتك عن الأسئلة المفردة. يمكنك أنت وفريق الموارد البشرية والإدارة العامة الاطلاع "
    "عليه، ولا يمكن لقائد فريقك رؤيته."
)
NO_AI_SENTENCE_AR = (
    "لا تُستخدم إجاباتك ونتائجك في هذا الاختبار في أي ملخص بمساعدة الذكاء الاصطناعي."
)

DEFAULT_CONSENT_AR = (
    "المشاركة اختيارية. تُحفظ إجاباتك مع ملفك الوظيفي، ولا يطّلع عليها إلا من يسمح لهم "
    "فريق الموارد البشرية."
)

SURVEY_NOTICE_DEFAULT_AR = (
    "لا يحفظ هذا الاستبيان الشهري للموظفين اسمك ولا رقمك الوظيفي مع إجاباتك. يحتفظ "
    "Khaliduo بسجل منفصل (نعم/لا) يبيّن أنك أجبت هذا الشهر، فقط لإيقاف التذكيرات ومنع "
    "الإجابة مرتين. يستطيع فريق الموارد البشرية رؤية النتائج، كمتوسطات للفرق وللشركة، "
    "بمجرد أن ترسل إجاباتك. اختيار فريقك اختياري؛ ومن دونه تُحتسب إجاباتك على مستوى "
    "الشركة فقط. في فريق صغير، أو ما دام عدد من أجابوا قليلاً، قد يمكن التعرّف على "
    "إجاباتك. يتوقف التقاط لقطات الشاشة ما دام هذا الاستبيان مفتوحاً."
)

# Plain purpose lines, one per kind (English, Arabic).
PURPOSES = {
    "questionnaire": (
        "Helps you and HR understand your strengths, interests and preferences, "
        "for your own development.",
        "يساعدك ويساعد فريق الموارد البشرية على فهم نقاط قوتك واهتماماتك وتفضيلاتك، لأغراض تطويرك.",
    ),
    "checkin": (
        "A short monthly check-in on how work is going for you, used for your development.",
        "متابعة شهرية قصيرة لكيف تسير أمور عملك، تُستخدم لأغراض تطويرك.",
    ),
    "wellbeing": (
        "An optional, private check on how you are feeling. It is not a diagnosis.",
        "متابعة اختيارية وخاصة لشعورك العام. وهي ليست تشخيصاً.",
    ),
    "conduct": (
        "Checks your understanding of how we work together, so HR can support you.",
        "يتحقق من فهمك لطريقة عملنا معاً، ليتمكن فريق الموارد البشرية من دعمك.",
    ),
}
DEFAULT_PURPOSE = PURPOSES["questionnaire"]

STATION_RULES_AR = [
    "يبدأ المؤقت عند الضغط على «ابدأ» ولا يتوقف أبداً.",
    "تُحفظ إجاباتك أولاً بأول. يمكنك تعليم الأسئلة والعودة إليها.",
    "عند انتهاء الوقت تُسلَّم إجاباتك المحفوظة تلقائياً.",
    "لا تظهر درجتك في صفحة الاختبار، وتظهر في «تقييماتي».",
    "النسخ واللصق معطّلان. اترك هاتفك مع المشرف.",
]
CANDIDATE_STATION_RULES_AR = [
    STATION_RULES_AR[0],
    STATION_RULES_AR[1],
    STATION_RULES_AR[2],
    "لن تُعرض عليك أي درجة، لا في صفحة الاختبار ولا في أي مكان آخر.",
    STATION_RULES_AR[4],
]


def purpose_for(kind: str | None) -> tuple[str, str]:
    return PURPOSES.get(kind or "", DEFAULT_PURPOSE)


def arabic_for(english: str | None) -> str:
    """The Arabic version of a fixed server text, or "" when it has none."""
    if not english:
        return ""
    known = {
        privacy.IDENTITY_LINKED_NOTICE: IDENTITY_LINKED_NOTICE_AR,
        privacy.CHECKIN_NOTICE: CHECKIN_NOTICE_AR,
        privacy.PERSONAL_NOTICE: f"{IDENTITY_LINKED_NOTICE_AR} {AI_SUMMARY_SENTENCE_AR}",
        privacy.PERSONAL_NO_AI_NOTICE: f"{IDENTITY_LINKED_NOTICE_AR} {NO_AI_SENTENCE_AR}",
        privacy.PERSONAL_CHECKIN_NOTICE: f"{CHECKIN_NOTICE_AR} {AI_SUMMARY_SENTENCE_AR}",
        privacy.CHECKIN_NO_AI_NOTICE: f"{CHECKIN_NOTICE_AR} {NO_AI_SENTENCE_AR}",
        survey_anonymity.SURVEY_NOTICE_DEFAULT: SURVEY_NOTICE_DEFAULT_AR,
        "Taking part is voluntary. Your answers are stored with your employee profile and "
        "only people allowed by HR can read them.": DEFAULT_CONSENT_AR,
    }
    known.update({en: ar for en, ar in PURPOSES.values()})
    return known.get(english.strip(), "")
