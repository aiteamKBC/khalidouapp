"""The auction-house rule list (spec 023, plan section 4).

One entry is one rule: its key, type, default and the levels that may set it.
The settings screens are generated from this list, so a new rule needs one entry
here and no new screen. Pure data; validation and resolution are in ``settings``.
"""

from dataclasses import dataclass
from typing import Any


COMPANY = "company"
HOUSE = "house"
TASK = "task"
ALL_LEVELS = (COMPANY, HOUSE, TASK)
HOUSE_LEVELS = (COMPANY, HOUSE)
COMPANY_ONLY = (COMPANY,)

# What a board column means. Names and order are settings; meanings are not, because
# the work itself passes through them.
MEANINGS = ("auction", "held", "working", "submitted", "review", "done")


@dataclass(frozen=True)
class Text:
    en: str
    ar: str


T = Text


@dataclass(frozen=True)
class Option:
    value: str
    label: Text


@dataclass(frozen=True)
class Group:
    id: str
    icon: str
    name: Text
    about: Text


@dataclass(frozen=True)
class Setting:
    key: str
    group: str
    kind: str  # switch | field | choice | number | name | people | event | metrics | columns
    label: Text
    default: Any
    levels: tuple[str, ...]
    help: Text | None = None
    # Shown only while another setting is on or has a value.
    needs: str | None = None
    options: tuple[Option, ...] = ()
    unit: Text | None = None
    minimum: int | None = None
    maximum: int | None = None
    # When present the number may be empty, and this is what empty means.
    none: Text | None = None



FIELD_OPTIONS = (
    Option("off", T("Hidden", "مخفي")),
    Option("shown", T("Optional", "اختياري")),
    Option("required", T("Required", "إلزامي")),
)

MEANING_NAMES = {
    "auction": T("Open for bids", "مفتوحة للعروض"),
    "held": T("Given to someone, not started", "مُسندة ولم تبدأ"),
    "working": T("Being worked on", "قيد العمل"),
    "submitted": T("Handed in", "سُلّمت"),
    "review": T("With an acceptor", "لدى المراجع"),
    "done": T("Accepted by everyone", "قَبِلها الجميع"),
}

GROUPS = (
    Group(
        "form",
        "file",
        T("Task form", "نموذج المهمة"),
        T("Which fields a manager sees when publishing. The title is always required.", "الحقول التي يراها المدير عند النشر. العنوان إلزامي دائمًا."),
    ),
    Group(
        "metrics",
        "gauge",
        T("Metrics", "المقاييس"),
        T("Scored from 0 to 10 on each task to inform bidders. They never calculate points.", "تُقيَّم من 0 إلى 10 لكل مهمة لإعلام المتقدمين، ولا تُحتسب منها النقاط."),
    ),
    Group(
        "points",
        "coins",
        T("Points and deadline", "النقاط والموعد"),
        T("The limits a bid must stay inside.", "الحدود التي يلتزم بها كل عرض."),
    ),
    Group(
        "auction",
        "gavel",
        T("Auction", "المزاد"),
        T("How long bidding stays open and who takes part.", "مدة المزاد ومن يشارك فيه."),
    ),
    Group(
        "bid",
        "mail",
        T("Bid form", "نموذج العرض"),
        T("What a bidder can send to convince the manager.", "ما يرسله المتقدم لإقناع المدير."),
    ),
    Group(
        "award",
        "award",
        T("Award and workload", "الترسية وحجم العمل"),
        T("Choosing a winner and giving work directly.", "اختيار الفائز وإسناد العمل مباشرة."),
    ),
    Group(
        "helpers",
        "handshake",
        T("Helpers", "المساعدون"),
        T("Sharing work and points with others in the house.", "تقاسم العمل والنقاط مع آخرين في الدار."),
    ),
    Group(
        "acceptance",
        "accept",
        T("Acceptance and tickets", "القبول والتذاكر"),
        T("Who checks the work before points are posted.", "من يراجع العمل قبل إضافة النقاط."),
    ),
    Group(
        "bonus",
        "sparkles",
        T("Bonus and creativity", "المكافأة والإبداع"),
        T("Extra points at final acceptance.", "نقاط إضافية عند القبول النهائي."),
    ),
    Group(
        "kinds",
        "boxes",
        T("Bulk, split and routine", "الكميات والأجزاء والمتكررة"),
        T("Extra kinds of task this house may publish.", "أنواع إضافية من المهام يمكن للدار نشرها."),
    ),
    Group(
        "strikes",
        "shield",
        T("Strikes and bans", "الإنذارات والحظر"),
        T("Strikes count across every house, so only the company sets the limit. Only admins lift a ban, which resets the strikes to zero.", "تُحتسب الإنذارات في كل الدور، لذلك تحدد الشركة وحدها الحد. ولا يرفع الحظر إلا المسؤولون، وعندها تعود الإنذارات إلى صفر."),
    ),
    Group(
        "notifications",
        "bell",
        T("Notifications", "الإشعارات"),
        T("Which people are told about each event.", "من يصله إشعار بكل حدث."),
    ),
    Group(
        "board",
        "columns",
        T("Board columns", "أعمدة اللوحة"),
        T("Name and order the columns. What a column means decides which moves are allowed.", "سمِّ الأعمدة ورتّبها. معنى العمود يحدد الحركات المسموحة."),
    ),
    Group(
        "visibility",
        "trophy",
        T("Leaderboard and statistics", "الصدارة والإحصائيات"),
        T("Who sees results and how people are compared.", "من يرى النتائج وكيف تتم المقارنة."),
    ),
)

SETTINGS = (
    Setting(
        key="task_form.description",
        group="form",
        kind="field",
        label=T("Description", "الوصف"),
        default="shown",
        levels=HOUSE_LEVELS,
    ),
    Setting(
        key="task_form.attachments",
        group="form",
        kind="field",
        label=T("Photos and files", "الصور والملفات"),
        default="shown",
        levels=HOUSE_LEVELS,
    ),
    Setting(
        key="task_form.metrics",
        group="form",
        kind="field",
        label=T("Metrics", "المقاييس"),
        default="shown",
        levels=HOUSE_LEVELS,
    ),
    Setting(
        key="task_form.deadline",
        group="form",
        kind="field",
        label=T("Deadline", "موعد التسليم"),
        default="shown",
        levels=HOUSE_LEVELS,
    ),
    Setting(
        key="task_form.priority",
        group="form",
        kind="field",
        label=T("Priority", "الأولوية"),
        default="shown",
        levels=HOUSE_LEVELS,
    ),
    Setting(
        key="task_form.labels",
        group="form",
        kind="field",
        label=T("Labels", "التصنيفات"),
        default="shown",
        levels=HOUSE_LEVELS,
    ),
    Setting(
        key="task_form.estimate",
        group="form",
        kind="field",
        label=T("Time estimate", "الوقت المتوقع"),
        default="shown",
        levels=HOUSE_LEVELS,
    ),
    Setting(
        key="task_form.checklist",
        group="form",
        kind="field",
        label=T("Checklist", "قائمة التحقق"),
        default="shown",
        levels=HOUSE_LEVELS,
    ),
    Setting(
        key="task_form.dependencies",
        group="form",
        kind="field",
        label=T("Dependencies", "الاعتماد على مهام أخرى"),
        default="shown",
        levels=HOUSE_LEVELS,
    ),
    Setting(
        key="metrics.list",
        group="metrics",
        kind="metrics",
        label=T("Metrics in use", "المقاييس المستخدمة"),
        default=[
            {"id": "m1", "name": {"en": "Difficulty", "ar": "الصعوبة"}, "active": True},
            {"id": "m2", "name": {"en": "Urgency", "ar": "الاستعجال"}, "active": True},
            {"id": "m3", "name": {"en": "Creativity", "ar": "الإبداع"}, "active": True},
            {"id": "m4", "name": {"en": "Research", "ar": "البحث"}, "active": True},
        ],
        levels=ALL_LEVELS,
    ),
    Setting(
        key="points.use_minimum",
        group="points",
        kind="switch",
        label=T("Minimum points", "حد أدنى للنقاط"),
        default=True,
        levels=ALL_LEVELS,
        help=T("Refuse bids under a minimum the manager sets.", "رفض العروض الأقل من الحد الذي يحدده المدير."),
    ),
    Setting(
        key="points.use_maximum",
        group="points",
        kind="switch",
        label=T("Maximum points", "حد أقصى للنقاط"),
        default=True,
        levels=ALL_LEVELS,
    ),
    Setting(
        key="points.precision",
        group="points",
        kind="choice",
        label=T("Points are", "النقاط"),
        default="whole",
        levels=HOUSE_LEVELS,
        options=(
            Option("whole", T("Whole numbers", "أرقام صحيحة")),
            Option("half", T("Half points", "أنصاف نقاط")),
        ),
    ),
    Setting(
        key="deadline.negotiable",
        group="points",
        kind="switch",
        label=T("Bidders may propose another deadline", "يمكن للمتقدمين اقتراح موعد آخر"),
        default=True,
        levels=ALL_LEVELS,
    ),
    Setting(
        key="auction.length_hours",
        group="auction",
        kind="number",
        label=T("Auction length", "مدة المزاد"),
        default=24,
        levels=ALL_LEVELS,
        unit=T("hours", "ساعة"),
        minimum=1,
        maximum=720,
    ),
    Setting(
        key="auction.audience",
        group="auction",
        kind="choice",
        label=T("Who may bid", "من يحق له التقديم"),
        default="house",
        levels=ALL_LEVELS,
        options=(
            Option("house", T("Everyone in the house", "كل أعضاء الدار")),
            Option("teams", T("Chosen teams", "فرق محددة")),
            Option("people", T("Chosen people", "أشخاص محددون")),
        ),
    ),
    Setting(
        key="auction.managers_may_bid",
        group="auction",
        kind="switch",
        label=T("Managers and admins may bid too", "يمكن للمديرين والمسؤولين التقديم أيضًا"),
        default=False,
        levels=HOUSE_LEVELS,
        help=T("They can read every bid in the house, so leave this off to keep bidding fair.", "يمكنهم قراءة كل عروض الدار، فاترك هذا الخيار متوقفًا ليبقى التقديم عادلًا."),
    ),
    Setting(
        key="auction.show_bidder_count",
        group="auction",
        kind="switch",
        label=T("Show how many people are bidding", "إظهار عدد المتقدمين"),
        default=True,
        levels=ALL_LEVELS,
        help=T("Bidders never see names or offers, whatever you choose here.", "لا يرى المتقدمون الأسماء أو العروض مهما كان اختيارك."),
    ),
    Setting(
        key="auction.allow_withdrawal",
        group="auction",
        kind="switch",
        label=T("A bid can be withdrawn", "يمكن سحب العرض"),
        default=True,
        levels=ALL_LEVELS,
        help=T("Someone who withdraws cannot bid on that task again.", "من يسحب عرضه لا يمكنه التقديم على المهمة مرة أخرى."),
    ),
    Setting(
        key="auction.close_reminder_hours",
        group="auction",
        kind="number",
        label=T("Remind before closing", "تذكير قبل الإغلاق"),
        default=1,
        levels=HOUSE_LEVELS,
        unit=T("hours", "ساعة"),
        minimum=1,
        maximum=72,
        none=T("No reminder", "بدون تذكير"),
    ),
    Setting(
        key="auction.closing_soon_hours",
        group="auction",
        kind="number",
        label=T("Count as closing soon", "يُعد قريب الإغلاق"),
        default=6,
        levels=HOUSE_LEVELS,
        help=T("The clock lights up and the auction counts under “Closing soon”.", "يضيء العدّاد ويُحسب المزاد ضمن «تُغلق قريبًا»."),
        unit=T("hours before closing", "ساعة قبل الإغلاق"),
        minimum=1,
        maximum=72,
    ),
    Setting(
        key="bid_form.deadline",
        group="bid",
        kind="field",
        label=T("Proposed deadline", "الموعد المقترح"),
        default="shown",
        levels=ALL_LEVELS,
        help=T("Appears only when the deadline is negotiable.", "يظهر فقط عندما يكون الموعد قابلًا للتفاوض."),
    ),
    Setting(
        key="bid_form.text",
        group="bid",
        kind="field",
        label=T("Written proposal", "نص العرض"),
        default="shown",
        levels=ALL_LEVELS,
    ),
    Setting(
        key="bid_form.link",
        group="bid",
        kind="field",
        label=T("Link", "رابط"),
        default="shown",
        levels=ALL_LEVELS,
    ),
    Setting(
        key="bid_form.files",
        group="bid",
        kind="field",
        label=T("Files", "ملفات"),
        default="shown",
        levels=ALL_LEVELS,
    ),
    Setting(
        key="bid_form.max_files",
        group="bid",
        kind="number",
        label=T("Files per bid", "عدد الملفات لكل عرض"),
        default=5,
        levels=HOUSE_LEVELS,
        unit=T("files", "ملفات"),
        minimum=1,
        maximum=20,
    ),
    Setting(
        key="bid_form.max_file_mb",
        group="bid",
        kind="number",
        label=T("Largest file", "أكبر حجم للملف"),
        default=20,
        levels=HOUSE_LEVELS,
        help=T("Task attachments accept up to 20 MB, so this cannot go higher.", "تقبل مرفقات المهام حتى 20 ميجابايت، فلا يمكن تجاوز ذلك."),
        unit=T("MB", "ميجابايت"),
        minimum=1,
        maximum=20,
    ),
    Setting(
        key="award.reason_for_non_lowest",
        group="award",
        kind="switch",
        label=T("Ask why when the lowest bid does not win", "طلب السبب إذا لم يفز أقل عرض"),
        default=True,
        levels=HOUSE_LEVELS,
    ),
    Setting(
        key="award.show_open_tasks",
        group="award",
        kind="switch",
        label=T("Show each bidder's open tasks", "إظهار المهام المفتوحة لكل متقدم"),
        default=True,
        levels=HOUSE_LEVELS,
    ),
    Setting(
        key="work.max_open_tasks",
        group="award",
        kind="number",
        label=T("Open tasks one person may hold", "المهام المفتوحة للشخص الواحد"),
        default=None,
        levels=HOUSE_LEVELS,
        help=T("Counts tasks in this house.", "تُحتسب مهام هذه الدار."),
        unit=T("tasks", "مهام"),
        minimum=1,
        maximum=50,
        none=T("No limit", "بدون حد"),
    ),
    Setting(
        key="work.limit_action",
        group="award",
        kind="choice",
        label=T("When a bidder is at the limit", "عندما يبلغ المتقدم الحد"),
        default="warn",
        levels=HOUSE_LEVELS,
        help=T("To override, the manager writes a reason. It is kept with the award.", "للتجاوز يكتب المدير سببًا يُحفظ مع قرار الترسية."),
        needs="work.max_open_tasks",
        options=(
            Option("warn", T("Warn, manager can override", "تحذير، ويمكن للمدير التجاوز")),
            Option("block", T("Block", "منع")),
        ),
    ),
    Setting(
        key="assignment.direct",
        group="award",
        kind="switch",
        label=T("Managers may assign without an auction", "يمكن للمدير الإسناد دون مزاد"),
        default=True,
        levels=HOUSE_LEVELS,
    ),
    Setting(
        key="work.holder_edits_checklist",
        group="award",
        kind="switch",
        label=T("The person doing the work can add checklist steps", "يمكن لمنفّذ المهمة إضافة خطوات إلى قائمة التحقق"),
        default=True,
        levels=HOUSE_LEVELS,
        help=T("They can always tick steps, and can never reword or delete a manager's step.", "يمكنه دائمًا تعليم الخطوات كمنجزة، ولا يمكنه أبدًا تعديل خطوة أضافها المدير أو حذفها."),
    ),
    Setting(
        key="work.holder_can_block",
        group="award",
        kind="switch",
        label=T("The person doing the work can mark it blocked", "يمكن لمنفّذ المهمة وضع علامة متوقفة عليها"),
        default=True,
        levels=HOUSE_LEVELS,
    ),
    Setting(
        key="work.dependencies_block_start",
        group="award",
        kind="switch",
        label=T("Work waits for the tasks it depends on", "لا يبدأ العمل قبل اكتمال المهام التي يعتمد عليها"),
        default=False,
        levels=ALL_LEVELS,
        help=T("When on, the card cannot move to a working column until those tasks are accepted.", "عند التفعيل لا تنتقل البطاقة إلى عمود عمل حتى تُقبل تلك المهام."),
    ),
    Setting(
        key="helpers.allowed",
        group="helpers",
        kind="switch",
        label=T("The winner may add helpers", "يمكن للفائز إضافة مساعدين"),
        default=True,
        levels=ALL_LEVELS,
    ),
    Setting(
        key="helpers.must_accept",
        group="helpers",
        kind="switch",
        label=T("A helper must accept the share", "يجب أن يقبل المساعد حصته"),
        default=True,
        levels=HOUSE_LEVELS,
        needs="helpers.allowed",
    ),
    Setting(
        key="helpers.manager_approves",
        group="helpers",
        kind="switch",
        label=T("The manager approves helpers", "يوافق المدير على المساعدين"),
        default=False,
        levels=HOUSE_LEVELS,
        needs="helpers.allowed",
    ),
    Setting(
        key="acceptance.steps",
        group="acceptance",
        kind="people",
        label=T("Who accepts, in order", "من يقبل العمل، بالترتيب"),
        default=[],
        levels=ALL_LEVELS,
        help=T("The house manager is always the last step.", "مدير الدار هو الخطوة الأخيرة دائمًا."),
    ),
    Setting(
        key="acceptance.documentation",
        group="acceptance",
        kind="field",
        label=T("Documentation when submitting", "التوثيق عند التسليم"),
        default="required",
        levels=ALL_LEVELS,
    ),
    Setting(
        key="tickets.enabled",
        group="acceptance",
        kind="switch",
        label=T("Acceptors can open tickets", "يمكن للمراجعين فتح تذاكر"),
        default=True,
        levels=ALL_LEVELS,
    ),
    Setting(
        key="bonus.enabled",
        group="bonus",
        kind="switch",
        label=T("Allow a bonus", "السماح بمكافأة"),
        default=True,
        levels=ALL_LEVELS,
    ),
    Setting(
        key="bonus.max_percent",
        group="bonus",
        kind="number",
        label=T("Largest bonus", "أكبر مكافأة"),
        default=20,
        levels=ALL_LEVELS,
        needs="bonus.enabled",
        unit=T("%", "%"),
        minimum=1,
        maximum=100,
    ),
    Setting(
        key="bonus.reason_required",
        group="bonus",
        kind="switch",
        label=T("Ask for a reason", "طلب السبب"),
        default=True,
        levels=HOUSE_LEVELS,
        needs="bonus.enabled",
    ),
    Setting(
        key="creativity.mode",
        group="bonus",
        kind="choice",
        label=T("Creativity", "الإبداع"),
        default="optional",
        levels=ALL_LEVELS,
        options=(
            Option("off", T("Not used", "غير مستخدم")),
            Option("optional", T("Bonus only", "للمكافأة فقط")),
            Option("required", T("Required", "إلزامي")),
        ),
    ),
    Setting(
        key="bulk.allowed",
        group="kinds",
        kind="switch",
        label=T("Bulk tasks", "مهام الكميات"),
        default=True,
        levels=HOUSE_LEVELS,
    ),
    Setting(
        key="bulk.unit_name",
        group="kinds",
        kind="name",
        label=T("Usual unit", "الوحدة المعتادة"),
        default={"en": "photo", "ar": "صورة"},
        levels=ALL_LEVELS,
        needs="bulk.allowed",
    ),
    Setting(
        key="bulk.min_quantity",
        group="kinds",
        kind="number",
        label=T("Smallest quantity per person", "أقل كمية للشخص"),
        default=1,
        levels=ALL_LEVELS,
        needs="bulk.allowed",
        unit=T("units", "وحدة"),
        minimum=1,
        maximum=100000,
    ),
    Setting(
        key="bulk.max_quantity",
        group="kinds",
        kind="number",
        label=T("Largest quantity per person", "أكبر كمية للشخص"),
        default=None,
        levels=ALL_LEVELS,
        needs="bulk.allowed",
        unit=T("units", "وحدة"),
        minimum=1,
        maximum=100000,
        none=T("No limit", "بدون حد"),
    ),
    Setting(
        key="split.allowed",
        group="kinds",
        kind="switch",
        label=T("Split a task into parts", "تقسيم المهمة إلى أجزاء"),
        default=True,
        levels=HOUSE_LEVELS,
    ),
    Setting(
        key="routine.allowed",
        group="kinds",
        kind="switch",
        label=T("Routine tasks", "المهام المتكررة"),
        default=True,
        levels=HOUSE_LEVELS,
    ),
    Setting(
        key="strikes.enabled",
        group="strikes",
        kind="switch",
        label=T("Use strikes", "استخدام الإنذارات"),
        default=True,
        levels=COMPANY_ONLY,
    ),
    Setting(
        key="strikes.ban_at",
        group="strikes",
        kind="number",
        label=T("Ban from bidding at", "الحظر من التقديم عند"),
        default=3,
        levels=COMPANY_ONLY,
        needs="strikes.enabled",
        unit=T("strikes", "إنذارات"),
        minimum=1,
        maximum=20,
    ),
    Setting(
        key="strikes.who_gives",
        group="strikes",
        kind="choice",
        label=T("Who may give a strike", "من يمكنه إعطاء إنذار"),
        default="managers",
        levels=COMPANY_ONLY,
        needs="strikes.enabled",
        options=(
            Option("admins", T("Admins only", "المسؤولون فقط")),
            Option("managers", T("Managers and admins", "المديرون والمسؤولون")),
        ),
    ),
    Setting(
        key="strikes.reason_required",
        group="strikes",
        kind="switch",
        label=T("A strike needs a reason", "الإنذار يحتاج إلى سبب"),
        default=True,
        levels=COMPANY_ONLY,
        needs="strikes.enabled",
    ),
    Setting(
        key="notifications.auction_opened",
        group="notifications",
        kind="event",
        label=T("New auction", "مزاد جديد"),
        default=["bidders"],
        levels=HOUSE_LEVELS,
        options=(
            Option("bidders", T("People who may bid", "من يحق لهم التقديم")),
            Option("managers", T("House managers", "مديرو الدار")),
        ),
    ),
    Setting(
        key="notifications.auction_closing",
        group="notifications",
        kind="event",
        label=T("Auction about to close", "مزاد على وشك الإغلاق"),
        default=["bidders", "managers"],
        levels=HOUSE_LEVELS,
        options=(
            Option("bidders", T("People who may bid", "من يحق لهم التقديم")),
            Option("managers", T("House managers", "مديرو الدار")),
        ),
    ),
    Setting(
        key="notifications.auction_closed",
        group="notifications",
        kind="event",
        label=T("Auction closed", "أُغلق المزاد"),
        default=["managers"],
        levels=HOUSE_LEVELS,
        options=(
            Option("managers", T("House managers", "مديرو الدار")),
            Option("admins", T("Admins", "مسؤولو الشركة")),
        ),
    ),
    Setting(
        key="notifications.result",
        group="notifications",
        kind="event",
        label=T("Result: won or lost", "النتيجة: فوز أو خسارة"),
        default=["entrants"],
        levels=HOUSE_LEVELS,
        options=(
            Option("entrants", T("Everyone who bid", "كل من قدّم عرضًا")),
            Option("managers", T("House managers", "مديرو الدار")),
        ),
    ),
    Setting(
        key="notifications.assigned",
        group="notifications",
        kind="event",
        label=T("Task assigned directly", "إسناد مباشر"),
        default=["holder"],
        levels=HOUSE_LEVELS,
        options=(
            Option("holder", T("Person doing the work", "منفّذ المهمة")),
            Option("managers", T("House managers", "مديرو الدار")),
        ),
    ),
    Setting(
        key="notifications.share_offered",
        group="notifications",
        kind="event",
        label=T("Helper share offered", "عرض حصة على مساعد"),
        default=["helpers", "managers"],
        levels=HOUSE_LEVELS,
        options=(
            Option("helpers", T("Helpers", "المساعدون")),
            Option("managers", T("House managers", "مديرو الدار")),
        ),
    ),
    Setting(
        key="notifications.review_waiting",
        group="notifications",
        kind="event",
        label=T("Work waiting for review", "عمل بانتظار المراجعة"),
        default=["acceptors"],
        levels=HOUSE_LEVELS,
        options=(
            Option("acceptors", T("Next acceptor", "المراجع التالي")),
            Option("managers", T("House managers", "مديرو الدار")),
        ),
    ),
    Setting(
        key="notifications.ticket",
        group="notifications",
        kind="event",
        label=T("Ticket opened or closed", "فتح تذكرة أو إغلاقها"),
        default=["holder", "acceptors"],
        levels=HOUSE_LEVELS,
        options=(
            Option("holder", T("Person doing the work", "منفّذ المهمة")),
            Option("helpers", T("Helpers", "المساعدون")),
            Option("acceptors", T("Next acceptor", "المراجع التالي")),
            Option("managers", T("House managers", "مديرو الدار")),
        ),
    ),
    Setting(
        key="notifications.accepted",
        group="notifications",
        kind="event",
        label=T("Work accepted, points posted", "قبول العمل وإضافة النقاط"),
        default=["holder", "helpers"],
        levels=HOUSE_LEVELS,
        options=(
            Option("holder", T("Person doing the work", "منفّذ المهمة")),
            Option("helpers", T("Helpers", "المساعدون")),
            Option("managers", T("House managers", "مديرو الدار")),
        ),
    ),
    Setting(
        key="notifications.strike",
        group="notifications",
        kind="event",
        label=T("Strike, ban or ban lifted", "إنذار أو حظر أو رفع حظر"),
        default=["holder", "admins"],
        levels=HOUSE_LEVELS,
        options=(
            Option("holder", T("Person doing the work", "منفّذ المهمة")),
            Option("managers", T("House managers", "مديرو الدار")),
            Option("admins", T("Admins", "مسؤولو الشركة")),
        ),
    ),
    Setting(
        key="notifications.comment",
        group="notifications",
        kind="event",
        label=T("New comment on a task", "تعليق جديد على مهمة"),
        default=["holder", "managers"],
        levels=HOUSE_LEVELS,
        options=(
            Option("holder", T("Person doing the work", "منفّذ المهمة")),
            Option("helpers", T("Helpers", "المساعدون")),
            Option("managers", T("House managers", "مديرو الدار")),
        ),
    ),
    Setting(
        key="notifications.blocked",
        group="notifications",
        kind="event",
        label=T("Work blocked or unblocked", "توقف العمل أو استئنافه"),
        default=["holder", "managers"],
        levels=HOUSE_LEVELS,
        options=(
            Option("holder", T("Person doing the work", "منفّذ المهمة")),
            Option("managers", T("House managers", "مديرو الدار")),
            Option("admins", T("Admins", "مسؤولو الشركة")),
        ),
    ),
    Setting(
        key="board.columns",
        group="board",
        kind="columns",
        label=T("Columns", "الأعمدة"),
        default=[
            {"id": "c1", "name": {"en": "Available", "ar": "متاحة"}, "meaning": "auction"},
            {"id": "c2", "name": {"en": "Taken", "ar": "مُسندة"}, "meaning": "held"},
            {"id": "c3", "name": {"en": "In progress", "ar": "قيد التنفيذ"}, "meaning": "working"},
            {"id": "c4", "name": {"en": "Submitted", "ar": "مُسلَّمة"}, "meaning": "submitted"},
            {"id": "c5", "name": {"en": "Under review", "ar": "قيد المراجعة"}, "meaning": "review"},
            {"id": "c6", "name": {"en": "Done", "ar": "مكتملة"}, "meaning": "done"},
        ],
        levels=HOUSE_LEVELS,
    ),
    Setting(
        key="board.follow_working_on",
        group="board",
        kind="switch",
        label=T("Move the card when someone picks “Working on this now”", "نقل البطاقة عند اختيار «أعمل عليها الآن»"),
        default=True,
        levels=HOUSE_LEVELS,
    ),
    Setting(
        key="leaderboard.visible_to",
        group="visibility",
        kind="choice",
        label=T("Leaderboard", "لوحة الصدارة"),
        default="everyone",
        levels=HOUSE_LEVELS,
        options=(
            Option("everyone", T("Everyone", "الجميع")),
            Option("managers", T("Managers and admins", "المديرون والمسؤولون")),
        ),
    ),
    Setting(
        key="statistics.visible_to",
        group="visibility",
        kind="choice",
        label=T("Statistics about everyone", "إحصائيات الجميع"),
        default="managers",
        levels=HOUSE_LEVELS,
        options=(
            Option("everyone", T("Everyone", "الجميع")),
            Option("managers", T("Managers and admins", "المديرون والمسؤولون")),
        ),
    ),
    Setting(
        key="statistics.own",
        group="visibility",
        kind="switch",
        label=T("Employees see their own statistics", "يرى الموظف إحصائياته الخاصة"),
        default=True,
        levels=HOUSE_LEVELS,
    ),
    Setting(
        key="statistics.average",
        group="visibility",
        kind="choice",
        label=T("Compare people with the average of", "مقارنة الأشخاص بمتوسط"),
        default="house",
        levels=COMPANY_ONLY,
        options=(
            Option("house", T("Their house", "دارهم")),
            Option("company", T("The company", "الشركة")),
        ),
    ),
    Setting(
        key="statistics.far_above",
        group="visibility",
        kind="number",
        label=T("Far above average from", "أعلى بكثير من المتوسط ابتداءً من"),
        default=150,
        levels=HOUSE_LEVELS,
        unit=T("%", "%"),
        minimum=101,
        maximum=1000,
    ),
    Setting(
        key="statistics.above",
        group="visibility",
        kind="number",
        label=T("Above average from", "أعلى من المتوسط ابتداءً من"),
        default=115,
        levels=HOUSE_LEVELS,
        unit=T("%", "%"),
        minimum=100,
        maximum=999,
    ),
    Setting(
        key="statistics.below",
        group="visibility",
        kind="number",
        label=T("Below average under", "أقل من المتوسط تحت"),
        default=85,
        levels=HOUSE_LEVELS,
        unit=T("%", "%"),
        minimum=1,
        maximum=100,
    ),
)

BY_KEY = {item.key: item for item in SETTINGS}
