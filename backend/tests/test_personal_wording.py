"""Spec 024: refused wording of the AI personal analysis, on real sentences."""

import pytest

from app.domain.assessments.personal_wording import private_wording, refused_kind

ALLOWED = [
    "You stay calm under stress and handle stressful deadlines in small steps.",
    "Pay attention to details and pay more attention to feedback.",
    "You may do your best in the morning, in quiet places.",
    "You tend to focus on tasks rather than people.",
    "Try to promote teamwork, and do not dismiss new ideas.",
    "Your self-discipline helps you finish complex work.",
    "Let go of small details, and leave room for questions.",
    "You may plan to stay organised with a weekly list.",
    "Rank your tasks in order of value each week.",
    "You enjoy helping others and learning from your colleagues.",
    "Neuroticism was in the balanced range.",
    "Your compensating strength is careful planning.",
    "You get fired up by new ideas.",
    "Work on supplier contracts may suit you.",
    "You may enjoy planning sales promotion ideas.",
    "Your answers suggest you like clear roles more than open ones.",
    "تميل إلى إنجاز الأعمال المعقدة خطوة بخطوة.",
    "علاوة على ذلك، قد تفضّل العمل وفق خطة واضحة.",
    "تستطيع عقد اجتماع قصير كل أسبوع لتلقي الملاحظات.",
    "قد تحتاج وقتاً أكثر للتعلم من زملائك.",
    "اتخذ إجراءات بسيطة، وامنح نفسك وقتاً للتفكير.",
    "تتعامل مع ضغط العمل بهدوء.",
    "اشرح فكرتك بالتفصيل، وافصل بين المهام الكبيرة والصغيرة.",
    "تساعدك الاستقلالية والانضباط الذاتي على إنهاء المهام.",
    "ترتيبك للمهام في بداية اليوم قد يساعدك.",
    "قسّم المشروع إلى أجزاء صغيرة وتأكد من صحة البيانات.",
    "كانت نتائجك مرضية لك في هذا المحور.",
    "قد يناسبك العمل على ترقية النظام.",
    "عبّر عن رأيك في أكثر من موقف.",
]
REFUSED = [
    ("health", "Your answers may point to anxiety."),
    ("health", "This is not a diagnosis, but it looks clinical."),
    ("health", "You are often stressed at work."),
    ("health", "You may suffer from work stress."),
    ("health", "There are signs of burn-out."),
    ("health", "Look after your health."),
    ("pay", "This could support a higher salary."),
    ("pay", "Ask for a pay rise."),
    ("promotion", "You look ready for promotion."),
    ("promotion", "You could be promoted soon."),
    ("discipline", "This may lead to disciplinary action."),
    ("contract", "Your contract may be renewed."),
    ("contract", "You may worry about job security."),
    ("dismissal", "People like this are often laid off."),
    ("comparison", "You are more open than your colleagues."),
    ("comparison", "You may notice possibilities that others may miss."),
    ("comparison", "You are more careful than most people."),
    ("comparison", "Your score is above average."),
    ("comparison", "Compared with other team members you plan well."),
    ("comparison", "You rank highest on openness."),
    ("verdict", "You will never enjoy routine work."),
    ("private", "Your well\u2011being looks good."),
    ("private", "Your wellbeing matters."),
    ("private", "You seem likely to leave the company."),
    ("private", "Your intention to stay is strong."),
    ("private", "You may be looking for another job."),
    ("health", "قد تشير إجاباتك إلى القلق."),
    ("health", "تشير النتائج إلى اضطراب بسيط."),
    ("health", "قد تكون مرهقاً هذه الفترة."),
    ("health", "تعاني من ضغط كبير."),
    ("health", "حالتك النفسية جيدة."),
    ("pay", "قد تستحق زيادة في الراتب."),
    ("pay", "ستحصل على مكافأة."),
    ("promotion", "أنت مستعد للترقية."),
    ("discipline", "قد يؤدي ذلك إلى إنذار."),
    ("contract", "سيُجدَّد عقدك قريباً."),
    ("contract", "يهمك الأمان الوظيفي."),
    ("dismissal", "قد يؤدي ذلك إلى الفصل من العمل."),
    ("comparison", "أنت أكثر انفتاحاً من زملائك."),
    ("comparison", "نتيجتك أعلى من المتوسط."),
    ("comparison", "تخطط جيداً مقارنةً بزملائك."),
    ("verdict", "لن تستطيع العمل ضمن فريق."),
    ("private", "رفاهيتك مهمة."),
    ("private", "مستوى الرفاه لديك جيد."),
    ("private", "قد تفكر في ترك العمل."),
    ("private", "نية البقاء لديك مرتفعة."),
    ("private", "قد تقدّم الاستقالة."),
]


@pytest.mark.parametrize("text", ALLOWED)
def test_ordinary_sentences_pass(text):
    assert refused_kind(text) is None


@pytest.mark.parametrize(("kind", "text"), REFUSED)
def test_refused_sentences(kind, text):
    assert refused_kind(text) == kind


def test_labels_can_be_named_but_never_excuse_private_topics():
    text = "Your Psychological strain and Contracts Officer work fit together."
    assert refused_kind(text) == "health"
    assert refused_kind(text, ["Psychological strain", "Contracts Officer"]) is None
    assert refused_kind("Turnover intention is low.", ["Turnover intention"]) == "private"
    for label in (
        "Plans to stay",
        "Intention to leave",
        "Well-being check-in",
        "الرفاه",
        "نية ترك العمل",
    ):
        assert private_wording(label)
    for label in ("Role clarity", "Hope", "Career orientation", "عبء العمل", "Energy"):
        assert not private_wording(label)
