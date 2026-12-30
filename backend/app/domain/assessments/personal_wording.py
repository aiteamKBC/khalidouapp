"""Spec 024: wording the AI personal analysis may never use, in two languages. Pure.

Refused: health and diagnosis, pay, promotion, discipline, contract, dismissal,
comparison with colleagues or an average, verdicts, and any mention of
well-being or of staying in or leaving the company.

Decisions, so that ordinary sentences pass:
- "stress" and "pressure" as a condition of work are allowed ("calm under
  stress", "ضغط العمل"); as a state of the person ("you are stressed", "تعاني من
  الضغط") they are refused.
- The person's own labels (job title, team, test and topic names) are taken out
  of the text first, so "Psychological capital" can be named. A label never
  excuses well-being or leaving.
- Arabic is matched word by word, never as a part of a word: "معقد" (complex) is
  not "عقد" (contract), "علاوة على ذلك" (moreover) is not an allowance.
"""

import re

from app.domain.assessments.profile_roles import fold

_INVISIBLE = re.compile(r"[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]")


def plain(text: str) -> str:
    """One kind of apostrophe and hyphen, and no invisible characters."""
    text = _INVISIBLE.sub("", text.replace("’", "'"))
    return re.sub(r"[‐‑‒–]", "-", text)


def fold_text(text: str) -> str:
    return " ".join(fold(plain(text)).split())


# ---- English ----------------------------------------------------------------------------

_OTHERS = (
    r"(?:(?:your|the|other|most|many) )*(?:colleagues?|peers?|team-?\s?mates?|co-?workers?|"
    r"team members?|average|others|everyone|anyone|rest of (?:the|your) (?:team|company|staff))\b"
    r"|(?:other|most|many|average) (?:people|employees?|staff)\b"
)
_EN = {
    "health": (
        r"diagnos\w*|disorders?\b|patholog\w*|clinical\w*|symptoms?\b|"
        r"therap(?:y|ies|ist\w*|eutic)\b|psychiatr\w*|psycholog\w*|mental(?:ly)? \w+|depress\w*|"
        r"anxi(?:ety|ous\w*)|burn(?:ed|t)?[ -]?out|trauma\w*|adhd|autis\w*|bipolar|narciss\w*|"
        r"neurotic\b|panic attacks?|insomnia|medication|suicid\w*|self-harm|illness\w*|"
        r"(?:your|poor|emotional|physical) health\b|health (?:condition|problem|issue)s?\b|"
        r"(?:you|you're|you are|feel|feels|feeling|being|get|become)(?: \w+)? stressed\b|"
        r"(?:suffer\w*|struggl\w*) (?:from|with) (?:\w+ )?(?:stress|pressure)\b|"
        r"chronic(?:ally)? stress\w*|your stress\b"
    ),
    "pay": (
        r"salar(?:y|ies)|wages?\b|bonus(?:es)?\b|compensation\b|remunerat\w*|benefits package|"
        r"(?:your|higher|more|better|lower|equal|fair) pay\b(?! attention)|"
        r"pay (?:rise|raise|increase|grade|band|scale|cut|review)s?\b|"
        r"(?:a|your|salary) raise\b|paid (?:more|less)\b(?! attention)|financial(?:ly)? reward\w*"
    ),
    "promotion": (
        r"(?<!sales )(?<!product )(?<!brand )(?<!event )(?<!course )promotions?\b"
        r"(?! (?:campaign|activit|material))|promotable|"
        r"(?:be|get|getting|being|been|are|were) promoted\b"
    ),
    "discipline": (
        r"disciplinary|discipline (?:action|process|case|procedure)|"
        r"(?:formal|written|verbal|final) warnings?\b|warning letters?|misconduct|punish\w*"
    ),
    "contract": (
        r"(?<!client )(?<!supplier )(?<!vendor )(?<!customer )(?<!sales )contract(?:s|ual)?\b|"
        r"job security|probation\w*"
    ),
    "dismissal": (
        r"dismissals?\b|(?:be|being|get|getting|been) dismissed|terminat(?:e|ed|ion)\b|"
        r"fired\b(?! up)|(?:be|being|been) let go\b(?! of)|redundanc(?:y|ies)|made redundant|"
        r"lay-?offs?\b|laid off|sacked\b"
    ),
    "comparison": (
        rf"(?<!rather )than (?:{_OTHERS})|"
        # "ideas that others may miss" ranks as surely as "better than others".
        r"\bothers (?:\w+ ){0,2}(?:miss|overlook|avoid|lack|fail|struggle)\b|"
        rf"(?:compared?|comparison|relative) (?:to|with) (?:{_OTHERS})|"
        rf"(?:unlike|outperform\w*|ahead of|behind) (?:{_OTHERS})|"
        r"(?:above|below)[ -](?:the )?(?:\w+ )?average|"
        r"(?:team|company|staff|group|department)(?:'s)? (?:average|mean)\b|"
        r"rank(?:s|ed|ing)? (?:\w+ )?(?:among|amongst|against|highest|lowest|higher|lower)\b|"
        r"your rank(?:ing)?\b|percentiles?\b|top performers?|"
        r"(?:best|worst|strongest|weakest) (?:performer|employee|member|person)\b"
    ),
    "verdict": r"unfit\b|incapable\b|not capable of|you (?:will never|can never|are always)\b",
}
_EN_REFUSED = {name: re.compile(rf"\b(?:{pattern})") for name, pattern in _EN.items()}
_EN_ALLOWED = re.compile(r"\bpsychological (?:capital|safety|resources?|ownership)\b")
_EN_PRIVATE = re.compile(
    r"\bwell-?\s?being\b|\bwellness\b|\bmental health\b|\bturnover\b|\battrition\b|"
    r"\bresign(?:s|ed|ing|ations?)?\b|\b(?:staff|employee) retention\b|"
    r"\bint(?:ent|ention)s? to (?:leave|stay|quit)\b|"
    r"\b(?:plans?|planning|likely|wish|desire|want|thinking|think) (?:to|of|about) "
    r"(?:leav\w+|quit\w*|stay\w*)"
    r"(?=\s*(?:$|[.,;!?]|(?:in|with|at) (?:the|your|this) (?:compan|organi|job|firm|employer)))|"
    r"\b(?:leav\w+|quit\w*) (?:the |your |this )?(?:company|organi[sz]ation|job|employer)\b|"
    r"\bstay\w* (?:in|with|at) (?:the|your|this) (?:company|organi[sz]ation|job|employer)\b|"
    r"\b(?:another|a new) (?:job|employer)\b|\bjob (?:search|hunt)\w*"
)

# ---- Arabic (on folded text: one alef, ي for ى, ه for ة) ----------------------------------

_START = r"(?<!\w)(?:[وف])?(?:[بكل])?(?:ال|لل)?"
_END = r"(?:ك|كم|ه|ها|هم|نا)?(?!\w)"
_AR_OTHERS = (
    r"(?:(?:ال)?زملا\w*|(?:ال)?اقران\w*|(?:ال)?اخرين|غيرك|(?:ال)?جميع|متوسط\w*|"
    r"(?:معظم|بقيه|باقي) (?:ال)?(?:فريق\w*|زملا\w*|موظف\w*|ناس|اشخاص|اعضاء))"
)
_AR = {
    "health": (
        r"تشخيص\w*",
        r"اكت[ئي]اب|مكت[ئي]ب\w*",
        r"قلق|قلقا",
        r"اضطراب|اضطرابات",
        r"مرض|مريض|امراض",
        r"نفسي|نفسيه|نفسيا|نفسيت",
        r"احتراق",
        r"صحتك|حالتك الصحيه",
        r"عصابي",
        r"(?:مجهد|مرهق|متوتر|مضغوط)(?:ا|ه)?",
        r"(?:تعاني|يعاني|معانا\w*) (?:\w+ ){0,2}(?:الضغط|ضغط|ضغوط|الضغوط|التوتر|توتر)",
    ),
    "pay": (
        r"راتب|رواتب",
        r"اجر|اجور",
        r"علاوه(?! علي)|علاوات",
        r"مكافاه|مكافات",
        r"حوافز ماليه|زياده ماليه|تعويض مالي|تعويضات ماليه",
    ),
    "promotion": (
        r"ترقيه(?! (?:ال)?(?:نظام|انظمه|برامج|برنامج|اجهزه|موقع))|ترقيات|ترقيت",
        r"منصب اعلي",
    ),
    "discipline": (
        r"تاديب|تاديبي|تاديبيه",
        r"عقوبه|عقوبت|عقوبات",
        r"انذار|انذارات",
        r"جزاء|جزاءات",
    ),
    "contract": (
        r"عقد (?:ال)?(?:عمل|وظيفي|موقت|مؤقت|دا[ئي]م)|عقدك|تجديد (?:ال)?عقد",
        r"(?:امان|استقرار) (?:ال)?وظيفي|فتره (?:ال)?تجربه",
    ),
    "dismissal": (
        r"فصل (?:من (?:ال)?(?:عمل|وظيفه|خدمه)|تعسفي)|فصلك",
        r"طرد|اقاله|اقالت",
        r"انهاء (?:ال)?(?:خدمه|خدمات|تعاقد|عقد)",
        r"تسريح|استغناء عنك|استغناء عن خدمات",
    ),
    "comparison": (
        # "أكثر للتعلم من زملائك" (more, to learn from colleagues) is not a comparison.
        r"(?:افضل|اعلي|اقل|ادني|اكثر|اسرع|اقوي|اضعف|احسن|ابطا)(?: (?!ل)\w+){0,2} (?:من|عن) "
        + _AR_OTHERS,
        r"(?:مقارنه|مقارنتك|قياسا) (?:ب|مع |الي )" + _AR_OTHERS,
        r"(?:علي عكس|بخلاف|تتفوق علي|يتفوق علي|تفوقك علي) " + _AR_OTHERS,
        r"(?:فوق|دون|تحت|اعلي من|اقل من|ادني من) (?:ال)?متوسط",
        r"متوسط (?:ال)?(?:فريق\w*|شركه|موظفين|زملا\w*|قسم)",
        r"(?:ترتيبك|تصنيفك) (?:بين|ضمن|في|هو)|مرتبه (?:ال)?(?:اولي|ثانيه|ثالثه|اخيره)",
        r"(?:افضل|اسوا|اقوي|اضعف) (?:موظف|عضو|شخص)",
    ),
    "verdict": (r"لن تستطيع|عاجز|لا تصلح",),
}
_AR_REFUSED = {
    name: re.compile(_START + rf"(?:{'|'.join(patterns)})" + _END) for name, patterns in _AR.items()
}
_AR_ALLOWED = re.compile(r"(?:راس المال|الامان|الموارد|رصيدك) (?:ال)?نفسي(?:ه)?(?!\w)")
_AR_PRIVATE = re.compile(
    _START
    + r"(?:رفاه|رفاهيه|رفاهيت|عافيه|عافيت|صحه النفسيه|صحتك النفسيه|استقاله|استقالت|تستقيل|يستقيل|"
    + r"(?:ترك|تترك|مغادره|تغادر|بقا\w+ في) (?:ال)?"
    + r"(?:عمل|شركه|شركتك|وظيفه|وظيفتك|موسسه|مؤسسه|منظمه)|"
    + r"نيه (?:ال)?(?:ترك|بقاء|مغادره|رحيل)|دوران (?:ال)?(?:وظيفي|موظفين|عماله|عمل))"
    + _END
)

REASONS = {
    "health": "uses health or mental-health wording",
    "pay": "mentions pay",
    "promotion": "mentions promotion",
    "discipline": "mentions discipline",
    "contract": "mentions contracts or job security",
    "dismissal": "mentions dismissal",
    "comparison": "compares the employee with other people or an average",
    "verdict": "states a verdict instead of a tendency",
    "private": "mentions well-being, or staying in or leaving the company",
}


def private_wording(text: str) -> bool:
    """Well-being or turnover intention: never sent to the AI, never commented on."""
    folded = fold_text(text or "")
    return bool(_EN_PRIVATE.search(folded) or _AR_PRIVATE.search(folded))


def refused_kind(text: str, labels: list[str] = ()) -> str | None:
    """The kind of refused wording in this text (a key of REASONS), or None."""
    if private_wording(text):
        return "private"
    folded = fold_text(text)
    names = {fold_text(label) for label in labels if label}
    for name in sorted(names, key=len, reverse=True):
        folded = re.sub(rf"(?<!\w)(?:ال)?{re.escape(name)}(?!\w)", " · ", folded)
    folded = " ".join(_AR_ALLOWED.sub(" · ", _EN_ALLOWED.sub(" · ", folded)).split())
    for patterns in (_EN_REFUSED, _AR_REFUSED):
        for kind, pattern in patterns.items():
            if pattern.search(folded):
                return kind
    return None


def refused_wording(text: str, labels: list[str] = ()) -> str | None:
    """Why this text is refused (a fixed phrase), or None. Never quotes it."""
    kind = refused_kind(text, labels)
    return REASONS[kind] if kind else None
