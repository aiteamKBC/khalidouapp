import { Award, Bell, BadgeCheck, Boxes, Coins, Columns3, FileText, Gauge, Gavel, HeartHandshake, Mail, Send, ShieldAlert, Sparkles, Trophy, type LucideIcon } from "lucide-react";
import type { Text } from "./i18n";
import type { Name } from "./kit";

/**
 * The settings catalogue. One entry is one rule: its key, type, default and the
 * levels that may set it. The screen in settings.tsx is generated from this list.
 * M1 moves the same list to the server, which validates and resolves every key.
 */
const T = (en: string, ar: string): Text => ({ en, ar });
export type Level = "company" | "house" | "task";
export type Value = boolean | number | null | string | string[] | Column[] | Metric[] | Name;
export type Metric = { id: string; name: Name; active: boolean };
export type Meaning = "auction" | "held" | "working" | "submitted" | "review" | "done";
export type Column = { id: string; name: Name; meaning: Meaning };
export type Option = { value: string; label: Text };
export type Setting = {
  key: string; group: string; label: Text; help?: Text; levels: Level[]; value: Value;
  /** Shown only while another setting is on or has a value. */
  needs?: string;
} & (
  | { type: "switch" }
  | { type: "choice"; options: Option[] }
  | { type: "field" }
  | { type: "number"; unit: Text; min: number; max: number; none?: Text }
  | { type: "name" }
  | { type: "people" }
  | { type: "event"; options: Option[] }
  | { type: "metrics" }
  | { type: "columns" }
);

export const FIELD_OPTIONS: Option[] = [
  { value: "off", label: T("Hidden", "مخفي") }, { value: "shown", label: T("Optional", "اختياري") }, { value: "required", label: T("Required", "إلزامي") },
];
export const MEANINGS: Record<Meaning, Text> = {
  auction: T("Open for bids", "مفتوحة للعروض"), held: T("Given to someone, not started", "مُسندة ولم تبدأ"), working: T("Being worked on", "قيد العمل"),
  submitted: T("Handed in", "سُلّمت"), review: T("With an acceptor", "لدى المراجع"), done: T("Accepted by everyone", "قَبِلها الجميع"),
};
/** Drag rules follow what a column means, so they work with any columns a house sets. */
export const OWN_MOVES: Meaning[] = ["held", "working"];
export const GROUPS: { id: string; icon: LucideIcon; name: Text; about: Text }[] = [
  { id: "form", icon: FileText, name: T("Task form", "نموذج المهمة"), about: T("Which fields a manager sees when publishing. The title is always required.", "الحقول التي يراها المدير عند النشر. العنوان إلزامي دائمًا.") },
  { id: "metrics", icon: Gauge, name: T("Metrics", "المقاييس"), about: T("Scored from 0 to 10 on each task to inform bidders. They never calculate points.", "تُقيَّم من 0 إلى 10 لكل مهمة لإعلام المتقدمين، ولا تُحتسب منها النقاط.") },
  { id: "points", icon: Coins, name: T("Points and deadline", "النقاط والموعد"), about: T("The limits a bid must stay inside.", "الحدود التي يلتزم بها كل عرض.") },
  { id: "auction", icon: Gavel, name: T("Auction", "المزاد"), about: T("How long bidding stays open and who takes part.", "مدة المزاد ومن يشارك فيه.") },
  { id: "bid", icon: Mail, name: T("Bid form", "نموذج العرض"), about: T("What a bidder can send to convince the manager.", "ما يرسله المتقدم لإقناع المدير.") },
  { id: "award", icon: Award, name: T("Award and workload", "الترسية وحجم العمل"), about: T("Choosing a winner and giving work directly.", "اختيار الفائز وإسناد العمل مباشرة.") },
  { id: "requests", icon: Send, name: T("Requests from employees", "طلبات الموظفين"), about: T("Work an employee asks to do without an auction, for something urgent or agreed in person.", "عمل يطلب الموظف تنفيذه دون مزاد، لأمر عاجل أو متفق عليه مباشرة.") },
  { id: "helpers", icon: HeartHandshake, name: T("Helpers", "المساعدون"), about: T("Sharing work and points with others in the house.", "تقاسم العمل والنقاط مع آخرين في الدار.") },
  { id: "acceptance", icon: BadgeCheck, name: T("Acceptance and tickets", "القبول والتذاكر"), about: T("Who checks the work before points are posted.", "من يراجع العمل قبل إضافة النقاط.") },
  { id: "bonus", icon: Sparkles, name: T("Bonus and creativity", "المكافأة والإبداع"), about: T("Extra points at final acceptance.", "نقاط إضافية عند القبول النهائي.") },
  { id: "kinds", icon: Boxes, name: T("Bulk, split and routine", "الكميات والأجزاء والمتكررة"), about: T("Extra kinds of task this house may publish.", "أنواع إضافية من المهام يمكن للدار نشرها.") },
  { id: "strikes", icon: ShieldAlert, name: T("Strikes and bans", "الإنذارات والحظر"), about: T("Strikes count across every house, so only the company sets the limit. Only admins lift a ban, which resets the strikes to zero.", "تُحتسب الإنذارات في كل الدور، لذلك تحدد الشركة وحدها الحد. ولا يرفع الحظر إلا المسؤولون، وعندها تعود الإنذارات إلى صفر.") },
  { id: "notifications", icon: Bell, name: T("Notifications", "الإشعارات"), about: T("Which people are told about each event.", "من يصله إشعار بكل حدث.") },
  { id: "board", icon: Columns3, name: T("Board columns", "أعمدة اللوحة"), about: T("Name and order the columns. What a column means decides which moves are allowed.", "سمِّ الأعمدة ورتّبها. معنى العمود يحدد الحركات المسموحة.") },
  { id: "visibility", icon: Trophy, name: T("Leaderboard and statistics", "الصدارة والإحصائيات"), about: T("Who sees results and how people are compared.", "من يرى النتائج وكيف تتم المقارنة.") },
];

const ALL: Level[] = ["company", "house", "task"];
const HOUSE: Level[] = ["company", "house"];
const COMPANY: Level[] = ["company"];
type Extra = Pick<Setting, "help" | "needs">;
const on = (key: string, group: string, label: Text, value: boolean, levels: Level[], extra: Extra = {}): Setting => ({ key, group, label, value, levels, type: "switch", ...extra });
const field = (key: string, group: string, label: Text, value: string, levels: Level[] = HOUSE, extra: Extra = {}): Setting => ({ key, group, label, value, levels, type: "field", ...extra });
const num = (key: string, group: string, label: Text, value: number | null, unit: Text, min: number, max: number, levels: Level[], extra: Extra & { none?: Text } = {}): Setting => ({ key, group, label, value, unit, min, max, levels, type: "number", ...extra });
const pick = (key: string, group: string, label: Text, value: string, options: Option[], levels: Level[], extra: Extra = {}): Setting => ({ key, group, label, value, options, levels, type: "choice", ...extra });

const ROLES = {
  bidders: T("People who may bid", "من يحق لهم التقديم"), entrants: T("Everyone who bid", "كل من قدّم عرضًا"), holder: T("Person doing the work", "منفّذ المهمة"),
  helpers: T("Helpers", "المساعدون"), acceptors: T("Next acceptor", "المراجع التالي"), managers: T("House managers", "مديرو الدار"), admins: T("Admins", "مسؤولو الشركة"),
} satisfies Record<string, Text>;
const event = (id: string, label: Text, roles: (keyof typeof ROLES)[], value: (keyof typeof ROLES)[]): Setting => ({
  key: `notifications.${id}`, group: "notifications", label, levels: HOUSE, type: "event", value: [...value],
  options: roles.map((role) => ({ value: role, label: ROLES[role] })),
});
const HOURS = T("hours", "ساعة"), PERCENT = T("%", "%"), UNITS = T("units", "وحدة");
const VISIBLE: Option[] = [{ value: "everyone", label: T("Everyone", "الجميع") }, { value: "managers", label: T("Managers and admins", "المديرون والمسؤولون") }];

export const CATALOGUE: Setting[] = [
  field("task_form.description", "form", T("Description", "الوصف"), "shown"),
  field("task_form.attachments", "form", T("Photos and files", "الصور والملفات"), "shown"),
  field("task_form.metrics", "form", T("Metrics", "المقاييس"), "shown"),
  field("task_form.deadline", "form", T("Deadline", "موعد التسليم"), "shown"),
  field("task_form.priority", "form", T("Priority", "الأولوية"), "shown"),
  field("task_form.labels", "form", T("Labels", "التصنيفات"), "shown"),
  field("task_form.estimate", "form", T("Time estimate", "الوقت المتوقع"), "shown"),
  field("task_form.checklist", "form", T("Checklist", "قائمة التحقق"), "shown"),
  field("task_form.dependencies", "form", T("Dependencies", "الاعتماد على مهام أخرى"), "shown"),

  { key: "metrics.list", group: "metrics", label: T("Metrics in use", "المقاييس المستخدمة"), levels: ALL, type: "metrics", value: [
    { id: "m1", name: T("Difficulty", "الصعوبة"), active: true }, { id: "m2", name: T("Urgency", "الاستعجال"), active: true }, { id: "m3", name: T("Creativity", "الإبداع"), active: true }, { id: "m4", name: T("Research", "البحث"), active: true }] },

  on("points.use_minimum", "points", T("Minimum points", "حد أدنى للنقاط"), true, ALL, { help: T("Refuse bids under a minimum the manager sets.", "رفض العروض الأقل من الحد الذي يحدده المدير.") }),
  on("points.use_maximum", "points", T("Maximum points", "حد أقصى للنقاط"), true, ALL),
  pick("points.precision", "points", T("Points are", "النقاط"), "whole", [{ value: "whole", label: T("Whole numbers", "أرقام صحيحة") }, { value: "half", label: T("Half points", "أنصاف نقاط") }], HOUSE),
  on("deadline.negotiable", "points", T("Bidders may propose another deadline", "يمكن للمتقدمين اقتراح موعد آخر"), true, ALL),

  num("auction.length_hours", "auction", T("Auction length", "مدة المزاد"), 24, HOURS, 1, 720, ALL),
  pick("auction.audience", "auction", T("Who may bid", "من يحق له التقديم"), "house", [{ value: "house", label: T("Everyone in the house", "كل أعضاء الدار") }, { value: "teams", label: T("Chosen teams", "فرق محددة") }, { value: "people", label: T("Chosen people", "أشخاص محددون") }], ALL),
  on("auction.show_bidder_count", "auction", T("Show how many people are bidding", "إظهار عدد المتقدمين"), true, ALL, { help: T("Bidders never see names or offers, whatever you choose here.", "لا يرى المتقدمون الأسماء أو العروض مهما كان اختيارك.") }),
  on("auction.allow_withdrawal", "auction", T("A bid can be withdrawn", "يمكن سحب العرض"), true, ALL, { help: T("Someone who withdraws cannot bid on that task again.", "من يسحب عرضه لا يمكنه التقديم على المهمة مرة أخرى.") }),
  num("auction.close_reminder_hours", "auction", T("Remind before closing", "تذكير قبل الإغلاق"), 1, HOURS, 1, 72, HOUSE, { none: T("No reminder", "بدون تذكير") }),

  field("bid_form.deadline", "bid", T("Proposed deadline", "الموعد المقترح"), "shown", ALL, { help: T("Appears only when the deadline is negotiable.", "يظهر فقط عندما يكون الموعد قابلًا للتفاوض.") }),
  field("bid_form.text", "bid", T("Written proposal", "نص العرض"), "shown", ALL),
  field("bid_form.link", "bid", T("Link", "رابط"), "shown", ALL),
  field("bid_form.files", "bid", T("Files", "ملفات"), "shown", ALL),
  num("bid_form.max_files", "bid", T("Files per bid", "عدد الملفات لكل عرض"), 5, T("files", "ملفات"), 1, 20, HOUSE),
  num("bid_form.max_file_mb", "bid", T("Largest file", "أكبر حجم للملف"), 20, T("MB", "ميجابايت"), 1, 20, HOUSE, { help: T("Task attachments accept up to 20 MB, so this cannot go higher.", "تقبل مرفقات المهام حتى 20 ميجابايت، فلا يمكن تجاوز ذلك.") }),

  on("award.reason_for_non_lowest", "award", T("Ask why when the lowest bid does not win", "طلب السبب إذا لم يفز أقل عرض"), true, HOUSE),
  on("award.show_open_tasks", "award", T("Show each bidder's open tasks", "إظهار المهام المفتوحة لكل متقدم"), true, HOUSE),
  num("work.max_open_tasks", "award", T("Open tasks one person may hold", "المهام المفتوحة للشخص الواحد"), null, T("tasks", "مهام"), 1, 50, HOUSE, { none: T("No limit", "بدون حد"), help: T("Counts tasks in this house.", "تُحتسب مهام هذه الدار.") }),
  pick("work.limit_action", "award", T("When a bidder is at the limit", "عندما يبلغ المتقدم الحد"), "warn", [{ value: "warn", label: T("Warn, manager can override", "تحذير، ويمكن للمدير التجاوز") }, { value: "block", label: T("Block", "منع") }], HOUSE, { needs: "work.max_open_tasks", help: T("To override, the manager writes a reason. It is kept with the award.", "للتجاوز يكتب المدير سببًا يُحفظ مع قرار الترسية.") }),
  on("assignment.direct", "award", T("Managers may assign without an auction", "يمكن للمدير الإسناد دون مزاد"), true, HOUSE),

  on("requests.allowed", "requests", T("Employees can ask to do a task", "يمكن للموظفين طلب تنفيذ مهمة"), true, HOUSE, { help: T("A manager of the house agrees, changes or declines each request.", "يوافق مدير الدار على كل طلب أو يعدّله أو يرفضه.") }),
  pick("requests.employee_accepts", "requests", T("The employee confirms the terms", "تأكيد الموظف للشروط"), "changed", [{ value: "changed", label: T("Only when the manager changed something", "فقط عندما يغيّر المدير شيئًا") }, { value: "always", label: T("Always", "دائمًا") }], HOUSE, { needs: "requests.allowed" }),
  on("requests.track_while_waiting", "requests", T("Work on it while the request waits", "العمل على المهمة أثناء انتظار الطلب"), true, HOUSE, { needs: "requests.allowed" }),
  num("requests.max_waiting", "requests", T("Requests one person may have waiting", "الطلبات المنتظرة للشخص الواحد"), null, T("requests", "طلبات"), 1, 50, HOUSE, { needs: "requests.allowed", none: T("No limit", "بدون حد"), help: T("Counts the requests in this house that no manager has answered yet.", "تُحتسب طلبات هذه الدار التي لم يرد عليها أي مدير بعد.") }),
  on("requests.banned_may_request", "requests", T("Someone banned from bidding can still ask", "يمكن للمحظور من التقديم أن يطلب مهمة"), true, HOUSE, { needs: "requests.allowed", help: T("The manager who answers sees that they are banned.", "يظهر الحظر للمدير الذي يرد على الطلب.") }),
  on("helpers.allowed", "helpers", T("The winner may add helpers", "يمكن للفائز إضافة مساعدين"), true, ALL),
  on("helpers.must_accept", "helpers", T("A helper must accept the share", "يجب أن يقبل المساعد حصته"), true, HOUSE, { needs: "helpers.allowed" }),
  num("helpers.max_people", "helpers", T("Helpers on one task", "عدد المساعدين في المهمة"), null, T("people", "أشخاص"), 1, 50, ALL, { needs: "helpers.allowed", none: T("No limit", "بدون حد") }),
  num("helpers.keep_percent", "helpers", T("Least the winner keeps", "أقل ما يحتفظ به الفائز"), 10, PERCENT, 1, 99, ALL, { needs: "helpers.allowed" }),
  on("helpers.manager_approves", "helpers", T("The manager approves helpers", "يوافق المدير على المساعدين"), false, HOUSE, { needs: "helpers.allowed" }),

  { key: "acceptance.steps", group: "acceptance", label: T("Who accepts, in order", "من يقبل العمل، بالترتيب"), help: T("The house manager is always the last step.", "مدير الدار هو الخطوة الأخيرة دائمًا."), levels: ALL, type: "people", value: [] },
  field("acceptance.documentation", "acceptance", T("Documentation when submitting", "التوثيق عند التسليم"), "required", ALL),
  on("acceptance.show_screenshots", "acceptance", T("Managers and admins see the task's screenshots", "يرى المديرون والمسؤولون لقطات المهمة"), true, HOUSE),
  on("acceptance.employee_screenshots", "acceptance", T("Employees who accept work see its screenshots", "يرى الموظف المراجع لقطات المهمة"), false, HOUSE),
  on("tickets.enabled", "acceptance", T("Acceptors can open tickets", "يمكن للمراجعين فتح تذاكر"), true, ALL),

  on("bonus.enabled", "bonus", T("Allow a bonus", "السماح بمكافأة"), true, ALL),
  num("bonus.max_percent", "bonus", T("Largest bonus", "أكبر مكافأة"), 20, PERCENT, 1, 100, ALL, { needs: "bonus.enabled" }),
  on("bonus.reason_required", "bonus", T("Ask for a reason", "طلب السبب"), true, HOUSE, { needs: "bonus.enabled" }),
  pick("creativity.mode", "bonus", T("Creativity", "الإبداع"), "optional", [{ value: "off", label: T("Not used", "غير مستخدم") }, { value: "optional", label: T("Bonus only", "للمكافأة فقط") }, { value: "required", label: T("Required", "إلزامي") }], ALL),

  on("bulk.allowed", "kinds", T("Bulk tasks", "مهام الكميات"), true, HOUSE),
  { key: "bulk.unit_name", group: "kinds", label: T("Usual unit", "الوحدة المعتادة"), levels: ALL, type: "name", value: T("photos", "صورة"), needs: "bulk.allowed", help: T("As you write it after a number: 300 photos.", "كما تكتبها بعد الرقم: 300 صورة.") },
  num("bulk.min_quantity", "kinds", T("Smallest quantity per person", "أقل كمية للشخص"), 1, UNITS, 1, 100000, ALL, { needs: "bulk.allowed" }),
  num("bulk.max_quantity", "kinds", T("Largest quantity per person", "أكبر كمية للشخص"), null, UNITS, 1, 100000, ALL, { needs: "bulk.allowed", none: T("No limit", "بدون حد") }),
  pick("bulk.award_fewer", "kinds", T("When fewer are left than a bid asks for", "عندما يقل المتبقي عن المطلوب في العرض"), "asked", [{ value: "asked", label: T("Give the rest if the bidder agreed", "إعطاء المتبقي إن وافق صاحب العرض") }, { value: "always", label: T("Always give the rest", "إعطاء المتبقي دائمًا") }, { value: "never", label: T("Only full bids", "العروض الكاملة فقط") }], ALL, { needs: "bulk.allowed" }),
  num("bulk.relist_lot", "kinds", T("Lot size when the rest goes back in auction", "حجم الحصة عند إعادة المتبقي إلى المزاد"), null, UNITS, 1, 100000, ALL, { needs: "bulk.allowed", none: T("All of it as one lot", "المتبقي كله حصة واحدة") }),
  on("split.allowed", "kinds", T("Split a task into parts", "تقسيم المهمة إلى أجزاء"), true, HOUSE),
  on("split.whole_bids", "kinds", T("Bidders may bid on the whole task", "يمكن التقديم على المهمة كاملة"), true, ALL, { needs: "split.allowed" }),
  on("routine.allowed", "kinds", T("Routine tasks", "المهام المتكررة"), true, HOUSE),
  pick("routine.overlap", "kinds", T("New version while the last is not finished", "نسخة جديدة قبل اكتمال السابقة"), "warn", [{ value: "warn", label: T("Warn, and let the manager publish", "تنبيه المدير مع السماح بالنشر") }, { value: "block", label: T("Wait until the last is accepted", "الانتظار حتى قبول السابقة") }], ALL, { needs: "routine.allowed" }),

  on("strikes.enabled", "strikes", T("Use strikes", "استخدام الإنذارات"), true, COMPANY),
  num("strikes.ban_at", "strikes", T("Ban from bidding at", "الحظر من التقديم عند"), 3, T("strikes", "إنذارات"), 1, 20, COMPANY, { needs: "strikes.enabled" }),
  pick("strikes.who_gives", "strikes", T("Who may give a strike", "من يمكنه إعطاء إنذار"), "managers", VISIBLE.map((option) => (option.value === "everyone" ? { value: "admins", label: T("Admins only", "المسؤولون فقط") } : option)), COMPANY, { needs: "strikes.enabled" }),
  on("strikes.reason_required", "strikes", T("A strike needs a reason", "الإنذار يحتاج إلى سبب"), true, COMPANY, { needs: "strikes.enabled" }),

  event("auction_opened", T("New auction", "مزاد جديد"), ["bidders", "managers"], ["bidders"]),
  event("auction_closing", T("Auction about to close", "مزاد على وشك الإغلاق"), ["bidders", "managers"], ["bidders", "managers"]),
  event("auction_closed", T("Auction closed", "أُغلق المزاد"), ["managers", "admins"], ["managers"]),
  event("result", T("Result: won or lost", "النتيجة: فوز أو خسارة"), ["entrants", "managers"], ["entrants"]),
  event("assigned", T("Task assigned directly", "إسناد مباشر"), ["holder", "managers"], ["holder"]),
  event("share_offered", T("Helper share offered", "عرض حصة على مساعد"), ["helpers", "managers"], ["helpers", "managers"]),
  event("share_answered", T("Helper accepted or declined", "قبول المساعد أو رفضه"), ["holder", "managers"], ["holder", "managers"]),
  event("review_waiting", T("Work waiting for review", "عمل بانتظار المراجعة"), ["acceptors", "managers"], ["acceptors"]),
  event("ticket", T("Ticket opened or closed", "فتح تذكرة أو إغلاقها"), ["holder", "helpers", "acceptors", "managers"], ["holder", "acceptors"]),
  event("accepted", T("Work accepted, points posted", "قبول العمل وإضافة النقاط"), ["holder", "helpers", "managers"], ["holder", "helpers"]),
  event("strike", T("Strike, ban or ban lifted", "إنذار أو حظر أو رفع حظر"), ["holder", "managers", "admins"], ["holder", "admins"]),

  { key: "board.columns", group: "board", label: T("Columns", "الأعمدة"), levels: HOUSE, type: "columns", value: [
    { id: "c1", name: T("Available", "متاحة"), meaning: "auction" }, { id: "c2", name: T("Taken", "مُسندة"), meaning: "held" }, { id: "c3", name: T("In progress", "قيد التنفيذ"), meaning: "working" },
    { id: "c4", name: T("Submitted", "مُسلَّمة"), meaning: "submitted" }, { id: "c5", name: T("Under review", "قيد المراجعة"), meaning: "review" }, { id: "c6", name: T("Done", "مكتملة"), meaning: "done" }] },
  on("board.follow_working_on", "board", T("Move the card when someone picks \u201cWorking on this now\u201d", "نقل البطاقة عند اختيار \u00abأعمل عليها الآن\u00bb"), true, HOUSE),

  pick("leaderboard.visible_to", "visibility", T("Leaderboard", "لوحة الصدارة"), "everyone", VISIBLE, HOUSE),
  pick("statistics.visible_to", "visibility", T("Statistics about everyone", "إحصائيات الجميع"), "managers", VISIBLE, HOUSE),
  on("statistics.own", "visibility", T("Employees see their own statistics", "يرى الموظف إحصائياته الخاصة"), true, HOUSE),
  pick("statistics.average", "visibility", T("Compare people with the average of", "مقارنة الأشخاص بمتوسط"), "house", [{ value: "house", label: T("Their house", "دارهم") }, { value: "company", label: T("The company", "الشركة") }], COMPANY),
  num("statistics.far_above", "visibility", T("Far above average from", "أعلى بكثير من المتوسط ابتداءً من"), 150, PERCENT, 101, 1000, HOUSE),
  num("statistics.above", "visibility", T("Above average from", "أعلى من المتوسط ابتداءً من"), 115, PERCENT, 100, 999, HOUSE),
  num("statistics.below", "visibility", T("Below average under", "أقل من المتوسط تحت"), 85, PERCENT, 1, 100, HOUSE),
];
