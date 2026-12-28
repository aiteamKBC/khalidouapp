import type { Text } from "./i18n";

// Synthetic sample data only. No real employee, task or result appears here.
const T = (en: string, ar: string): Text => ({ en, ar });
export const START = Date.now();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const at = (ms: number) => new Date(START + ms);
export const monthBack = (n: number) => {
  const d = new Date(START);
  return new Date(d.getFullYear(), d.getMonth() - n, 1);
};

export type TeamId = "ai" | "design" | "coaching" | "content" | "data";
export const TEAMS: Record<TeamId, { name: Text; members: number }> = {
  ai: { name: T("AI", "الذكاء الاصطناعي"), members: 7 },
  design: { name: T("Design", "التصميم"), members: 6 },
  coaching: { name: T("Coaching", "التدريب"), members: 9 },
  content: { name: T("Content", "المحتوى"), members: 5 },
  data: { name: T("Data", "البيانات"), members: 4 },
};
export const TEAM_IDS = Object.keys(TEAMS) as TeamId[];

export type Person = { id: string; name: Text; team: TeamId };
const P = (id: string, en: string, ar: string, team: TeamId): Person => ({ id, name: T(en, ar), team });
export const PEOPLE: Person[] = [
  P("nour", "Nour Halabi", "نور حلبي", "design"),
  P("tarek", "Tarek Mansi", "طارق منسي", "ai"),
  P("salma", "Salma Reyad", "سلمى رياض", "design"),
  P("ziad", "Ziad Khoury", "زياد خوري", "ai"),
  P("dalia", "Dalia Nassar", "داليا نصار", "ai"),
  P("yusuf", "Yusuf Amer", "يوسف عامر", "design"),
  P("hana", "Hana Qasim", "هنا قاسم", "coaching"),
  P("rami", "Rami Badran", "رامي بدران", "ai"),
  P("lina", "Lina Sabbagh", "لينا صباغ", "design"),
  P("fares", "Fares Wahba", "فارس وهبة", "coaching"),
  P("mira", "Mira Toma", "ميرا توما", "content"),
  P("adam", "Adam Rizk", "آدم رزق", "data"),
];
/** Employees who appear only in searches; staff.ts fills this in. */
export const OTHERS: Person[] = [];
export const person = (id: string) => PEOPLE.find((p) => p.id === id) ?? OTHERS.find((p) => p.id === id) ?? PEOPLE[0]!;
export const ME = "nour";

export type HouseId = "ai" | "design" | "studio" | "coaching" | "general";
export type House = {
  id: HouseId; name: Text; teams: TeamId[]; managers: string[];
  live: number; nextClose: number | null; stages: [number, number, number, number, number, number];
};
export const HOUSES: House[] = [
  { id: "studio", name: T("AI + Design", "الذكاء + التصميم"), teams: ["ai", "design"], managers: ["dalia"], live: 3, nextClose: 47 * 60_000, stages: [3, 2, 2, 1, 1, 2] },
  { id: "ai", name: T("AI", "الذكاء الاصطناعي"), teams: ["ai"], managers: ["dalia", "ziad"], live: 5, nextClose: 5.4 * HOUR, stages: [5, 4, 6, 2, 3, 18] },
  { id: "design", name: T("Design", "التصميم"), teams: ["design"], managers: ["salma"], live: 2, nextClose: 28 * HOUR, stages: [2, 3, 5, 1, 0, 14] },
  { id: "coaching", name: T("Coaching", "التدريب"), teams: ["coaching"], managers: ["fares"], live: 0, nextClose: null, stages: [0, 2, 3, 0, 1, 9] },
  { id: "general", name: T("General", "العامة"), teams: ["ai", "design", "coaching", "content", "data"], managers: ["hana"], live: 1, nextClose: 3.2 * DAY, stages: [1, 1, 0, 0, 0, 6] },
];
export const house = (id: HouseId) => HOUSES.find((h) => h.id === id) ?? HOUSES[0]!;

export type Stage = "available" | "taken" | "progress" | "submitted" | "review" | "done";
export const STAGES: { id: Stage; name: Text }[] = [
  { id: "available", name: T("Available", "متاحة") },
  { id: "taken", name: T("Taken", "مُسندة") },
  { id: "progress", name: T("In progress", "قيد التنفيذ") },
  { id: "submitted", name: T("Submitted", "مُسلَّمة") },
  { id: "review", name: T("Under review", "قيد المراجعة") },
  { id: "done", name: T("Done", "مكتملة") },
];

export type Back = { who: string; reason: Text; bids: { who: string; points: number; deadline: number }[] };
export type Task = {
  /** The last person did not finish it and it came back to the manager. */ back?: Back;
  id: string; house: HouseId; title: Text; detail: Text; stage: Stage;
  min: number; max: number; agreed?: number; bidders: number;
  opened?: number; closes?: number; deadline: number; negotiable: boolean;
  owner?: string; tickets?: number; metrics?: { name: Text; score: number }[];
  priority?: "high"; checklist?: [number, number]; blocked?: boolean;
  /** Bulk: how many units. min and max are then the points for one unit. */
  units?: number; unit?: Text; least?: number; most?: number;
  /** Split: the parts, each with its own range. */
  parts?: Part[];
  /** One awarded piece of a bulk or split task. */
  from?: { title: Text; n?: number; of?: number };
  /** One version of a routine task. */
  version?: { routine: string; n: number };
};
export type Part = { id: string; title: Text; min: number; max: number; deadline: number };
/** Written the way it follows a number: 300 photos, 300 صورة. */
export const PHOTOS = T("photos", "صورة");
const COURSE_PARTS: Part[] = [
  { id: "header", title: T("Header", "رأس الصفحة"), min: 20, max: 40, deadline: 6 * DAY },
  { id: "footer", title: T("Footer", "تذييل الصفحة"), min: 10, max: 20, deadline: 6 * DAY },
  { id: "pages", title: T("Page templates", "قوالب الصفحات"), min: 50, max: 90, deadline: 12 * DAY },
  { id: "search", title: T("Course search", "البحث عن الدورات"), min: 30, max: 60, deadline: 14 * DAY },
];
export const METRICS = [T("Difficulty", "الصعوبة"), T("Urgency", "الاستعجال"), T("Creativity", "الإبداع"), T("Research", "البحث")];
const M = (...scores: number[]) => scores.map((score, i) => ({ name: METRICS[i]!, score }));

export const TASKS: Task[] = [
  { id: "t1", house: "studio", title: T("Illustrated onboarding for the exam portal", "شاشات ترحيب مصوّرة لبوابة الاختبارات"), detail: T("Five screens that explain the exam flow to a first-time candidate. Reuse the existing portal components; the illustrations are new.", "خمس شاشات تشرح خطوات الاختبار لمرشح يدخل لأول مرة. استخدم مكونات البوابة الحالية، والرسومات جديدة."), stage: "available", min: 40, max: 90, bidders: 2, opened: -23 * HOUR, closes: 47 * 60_000, deadline: 9 * DAY, negotiable: true, metrics: M(6, 7, 9, 4) },
  { id: "t2", house: "studio", title: T("Prompt library for the design team", "مكتبة أوامر جاهزة لفريق التصميم"), detail: T("Collect, test and document thirty prompts the team can use for image work.", "جمع ثلاثين أمرًا يستخدمها الفريق في أعمال الصور، مع اختبارها وتوثيقها."), stage: "available", min: 25, max: 60, bidders: 4, opened: -20 * HOUR, closes: 7.6 * HOUR, deadline: 12 * DAY, negotiable: false, metrics: M(4, 3, 6, 8) },
  { id: "t3", house: "studio", title: T("Alt text for the photo archive", "نصوص بديلة لأرشيف الصور"), detail: T("Write short, accurate descriptions for the images used on public pages.", "كتابة أوصاف قصيرة ودقيقة للصور المستخدمة في الصفحات العامة."), stage: "available", min: 15, max: 35, bidders: 0, opened: -4 * HOUR, closes: 2.8 * DAY, deadline: 15 * DAY, negotiable: true, metrics: M(2, 4, 2, 3) },
  { id: "t4", house: "studio", title: T("Icon set for course categories", "مجموعة أيقونات لتصنيفات الدورات"), detail: T("Twenty-four icons in one stroke weight.", "أربع وعشرون أيقونة بسُمك خط واحد."), stage: "taken", min: 30, max: 70, agreed: 55, bidders: 3, deadline: 6 * DAY, negotiable: false, owner: "salma" },
  { id: "t5", house: "studio", title: T("Slide template with chart styles", "قالب عروض بأنماط الرسوم البيانية"), detail: T("One master template with light and dark charts.", "قالب رئيسي واحد برسوم فاتحة وداكنة."), stage: "taken", min: 20, max: 45, agreed: 30, bidders: 2, deadline: 8 * DAY, negotiable: false, owner: "yusuf", blocked: true },
  { id: "t14", house: "studio", title: T("Badge artwork for finished courses", "تصميم أوسمة إتمام الدورات"), detail: T("Eight badges, one per level.", "ثمانية أوسمة، واحد لكل مستوى."), stage: "taken", min: 20, max: 50, agreed: 34, bidders: 3, deadline: 7 * DAY, negotiable: false, owner: "nour" },
  { id: "t6", house: "studio", title: T("Course page header and hero", "رأس صفحة الدورة والواجهة الرئيسية"), detail: T("Desktop and mobile header for the new course pages.", "رأس الصفحة لنسختي الكمبيوتر والهاتف في صفحات الدورات الجديدة."), stage: "progress", min: 45, max: 80, agreed: 62, bidders: 5, deadline: 2 * DAY, negotiable: false, owner: "nour", tickets: 2, checklist: [5, 8], priority: "high" },
  { id: "t7", house: "studio", title: T("Classify support questions by topic", "تصنيف أسئلة الدعم حسب الموضوع"), detail: T("Label six months of questions and report accuracy.", "تصنيف أسئلة ستة أشهر مع تقرير بالدقة."), stage: "progress", min: 50, max: 100, agreed: 85, bidders: 3, deadline: 5 * DAY, negotiable: false, owner: "rami", checklist: [2, 6] },
  { id: "t8", house: "studio", title: T("Email banners for the spring intake", "بانرات البريد لدفعة الربيع"), detail: T("Six banners in two sizes.", "ستة بانرات بمقاسين."), stage: "submitted", min: 20, max: 40, agreed: 28, bidders: 4, deadline: 1 * DAY, negotiable: false, owner: "lina" },
  { id: "t9", house: "studio", title: T("Voice-over cleanup tool", "أداة تنقية التعليق الصوتي"), detail: T("Remove noise and even out levels in recorded lessons.", "إزالة الضوضاء وموازنة مستوى الصوت في الدروس المسجلة."), stage: "review", min: 60, max: 120, agreed: 95, bidders: 2, deadline: 1.5 * DAY, negotiable: false, owner: "tarek" },
  { id: "t10", house: "studio", title: T("Landing page copy test", "اختبار نصوص الصفحة الرئيسية"), detail: T("Two versions with a short result note.", "نسختان مع ملاحظة قصيرة بالنتيجة."), stage: "done", min: 15, max: 30, agreed: 24, bidders: 2, deadline: -3 * DAY, negotiable: false, owner: "ziad" },
  { id: "t11", house: "studio", title: T("Certificate artwork", "تصميم الشهادات"), detail: T("Three certificate levels ready for print.", "ثلاثة مستويات من الشهادات جاهزة للطباعة."), stage: "done", min: 35, max: 60, agreed: 48, bidders: 4, deadline: -6 * DAY, negotiable: false, owner: "nour" },
  { id: "t12", house: "design", title: T("Poster series for the open day", "سلسلة ملصقات لليوم المفتوح"), detail: T("Four posters that work together on one wall.", "أربعة ملصقات تتكامل على جدار واحد."), stage: "available", min: 30, max: 75, bidders: 1, opened: -20 * HOUR, closes: 28 * HOUR, deadline: 11 * DAY, negotiable: true, metrics: M(5, 5, 9, 2) },
  { id: "t15", house: "studio", title: T("Retouch the graduation photos", "تنقيح صور حفل التخرج"), detail: T("Straighten, correct the colour and remove dust. Take as many as you can finish by the deadline.", "ضبط الميل وتصحيح الألوان وإزالة الشوائب. خذ العدد الذي يمكنك إنهاؤه قبل الموعد."), stage: "available", min: 0.1, max: 0.3, units: 1000, unit: PHOTOS, least: 50, most: 400, bidders: 3, opened: -19 * HOUR, closes: 4.6 * HOUR, deadline: 10 * DAY, negotiable: true, metrics: M(3, 6, 2, 1) },
  { id: "t16", house: "studio", title: T("New course website", "موقع الدورات الجديد"), detail: T("Four parts that share one design. Bid on the ones you want, or take the whole site.", "أربعة أجزاء بتصميم واحد. قدّم على ما يناسبك منها أو على الموقع كاملًا."), stage: "available", min: 110, max: 210, parts: COURSE_PARTS, bidders: 4, opened: -10 * HOUR, closes: 1.7 * DAY, deadline: 14 * DAY, negotiable: true, metrics: M(8, 6, 7, 4) },
  { id: "t17", house: "studio", title: T("Retouch the workshop photos", "تنقيح صور ورش العمل"), detail: T("Your 120 photos from the workshop archive.", "حصتك 120 صورة من أرشيف ورش العمل."), stage: "progress", min: 0.1, max: 0.3, units: 120, unit: PHOTOS, from: { title: T("Workshop photos, 800 in total", "صور ورش العمل، 800 في المجموع") }, agreed: 18, bidders: 5, deadline: 4 * DAY, negotiable: false, owner: "nour", checklist: [3, 6] },
  { id: "t18", house: "studio", title: T("Results page", "صفحة النتائج"), detail: T("The page a learner sees after an exam.", "الصفحة التي يراها المتعلم بعد الاختبار."), stage: "taken", min: 25, max: 50, from: { title: T("Exam portal pages", "صفحات بوابة الاختبارات"), n: 2, of: 3 }, agreed: 38, bidders: 3, deadline: 8 * DAY, negotiable: false, owner: "nour" },
  { id: "t19", house: "studio", title: T("Weekly newsletter", "النشرة الأسبوعية"), detail: T("Layout, two illustrations and the send test. The text arrives on Sunday morning.", "التصميم ورسمان واختبار الإرسال. يصل النص صباح الأحد."), stage: "available", min: 30, max: 60, version: { routine: "news", n: 6 }, bidders: 3, opened: -5 * HOUR, closes: 19 * HOUR, deadline: 5 * DAY, negotiable: true, metrics: M(4, 7, 6, 2) },
  { id: "t13", house: "general", title: T("Host the January welcome session", "تقديم لقاء الترحيب لشهر يناير"), detail: T("Forty minutes, slides provided.", "أربعون دقيقة، والعرض جاهز."), stage: "available", min: 10, max: 20, bidders: 6, opened: -1 * DAY, closes: 3.2 * DAY, deadline: 14 * DAY, negotiable: false, metrics: M(2, 4, 3, 1) },
];

export type Bid = { who: string; points: number; deadline?: number; proposal: Text; link?: string; file?: string; onTime: number; done: number; open: number };
export const CLOSED_LOT = {
  title: T("Interactive campus map", "خريطة تفاعلية للمقر"),
  house: "studio" as HouseId, min: 60, max: 120, deadline: 14 * DAY,
  bids: [
    { who: "ziad", points: 72, proposal: T("I would adapt the floor plan we already have in SVG. Rooms are clickable from the first week, search follows in the second.", "سأعتمد على مخطط الأدوار الموجود لدينا بصيغة SVG. تصبح الغرف قابلة للنقر من الأسبوع الأول، ثم يأتي البحث في الثاني."), onTime: 71, done: 9, open: 1 },
    { who: "salma", points: 88, deadline: 10 * DAY, proposal: T("Two routes are drawn already and linked below. I will test both with five visitors before building, so we only build one.", "رسمتُ مسارين بالفعل وهما في الرابط. سأختبرهما مع خمسة زوار قبل التنفيذ حتى ننفذ مسارًا واحدًا فقط."), link: "figma.example/campus-map", file: "campus-routes.pdf", onTime: 96, done: 21, open: 3 },
    { who: "rami", points: 110, deadline: 18 * DAY, proposal: T("Includes live room availability. It needs four more days because the booking data has to be cleaned first.", "يشمل عرض الغرف المتاحة لحظيًا. يحتاج أربعة أيام إضافية لأن بيانات الحجز تحتاج إلى تنظيف أولًا."), file: "availability-notes.pdf", onTime: 88, done: 14, open: 2 },
  ] as Bid[],
};

export type BulkOffer = { who: string; units: number; price: number; fewer: boolean; proposal: Text; onTime: number; open: number; deadline?: number };
export const BULK_LOT = {
  title: T("Retouch the open day photos", "تنقيح صور اليوم المفتوح"), house: "studio" as HouseId, units: 1000, unit: PHOTOS, min: 0.1, max: 0.3, deadline: 10 * DAY,
  bids: [
    { who: "lina", units: 100, price: 0.12, fewer: true, proposal: T("I did last year's set and still have the colour presets.", "نفذتُ مجموعة العام الماضي وما زلت أحتفظ بإعدادات الألوان."), onTime: 85, open: 2 },
    { who: "salma", units: 300, price: 0.15, deadline: 7 * DAY, fewer: true, proposal: T("Fifty a day, sorted by hall so they can go online as I finish.", "خمسون صورة يوميًا مرتبة حسب القاعة لتُنشر أولًا بأول."), onTime: 96, open: 3 },
    { who: "tarek", units: 250, price: 0.17, fewer: false, proposal: T("I would batch the colour work with a script. It only pays off from 250 up.", "سأعالج الألوان دفعة واحدة بأداة برمجية، ولا يفيد ذلك بأقل من 250."), onTime: 91, open: 1 },
    { who: "ziad", units: 200, price: 0.18, deadline: 4 * DAY, fewer: true, proposal: T("Free this week, so you would have them in four days.", "متفرغ هذا الأسبوع، وستصلك خلال أربعة أيام."), onTime: 71, open: 1 },
    { who: "yusuf", units: 350, price: 0.24, deadline: 13 * DAY, fewer: true, proposal: T("Includes cropping each photo for the site and for print.", "يشمل قص كل صورة للموقع وللطباعة."), onTime: 58, open: 2 },
  ] as BulkOffer[],
};
export const PARTS_LOT = {
  title: T("New alumni website", "موقع الخريجين الجديد"), house: "studio" as HouseId, parts: COURSE_PARTS.map((part) => (part.id === "search" ? { ...part, title: T("Alumni search", "البحث عن الخريجين") } : part)),
  bids: [
    { who: "nour", picks: { header: 26 }, proposal: T("I built the course page header, so this one starts from tested parts.", "نفذتُ رأس صفحة الدورة، فسأبدأ من مكونات مجرَّبة."), onTime: 89, open: 4 },
    { who: "lina", picks: { header: 30, pages: 78 }, dates: { pages: 9 * DAY }, proposal: T("Header and templates together keep the spacing consistent.", "تنفيذ الرأس والقوالب معًا يحافظ على اتساق المسافات."), onTime: 85, open: 2 },
    { who: "tarek", picks: { pages: 64, search: 47 }, proposal: T("Templates first, then search on top of the same data.", "القوالب أولًا، ثم البحث فوق البيانات نفسها."), onTime: 91, open: 1 },
    { who: "rami", picks: { search: 41 }, dates: { search: 17 * DAY }, proposal: T("Search by year, city and course, with spelling mistakes handled.", "بحث بالسنة والمدينة والدورة مع معالجة الأخطاء الإملائية."), onTime: 88, open: 2 },
    { who: "salma", whole: 148, deadline: 12 * DAY, proposal: T("One person, one design. I would deliver the header and footer in the first week.", "شخص واحد وتصميم واحد. سأسلّم الرأس والتذييل في الأسبوع الأول."), onTime: 96, open: 3 },
    { who: "yusuf", whole: 162, proposal: T("Includes moving the old alumni pages across.", "يشمل نقل صفحات الخريجين القديمة."), onTime: 58, open: 2 },
  ] as { who: string; picks?: Record<string, number>; dates?: Record<string, number>; whole?: number; deadline?: number; proposal: Text; onTime: number; open: number }[],
};

export type ReviewItem = { id: string; title: Text; who: string; house: HouseId; points: number; submitted: number; step: number; chain: string[]; tickets: number; tracked: string; note: Text; revision: number };
export const REVIEWS: ReviewItem[] = [
  { id: "r1", title: T("Voice-over cleanup tool", "أداة تنقية التعليق الصوتي"), who: "tarek", house: "studio", points: 95, submitted: -5 * HOUR, step: 0, chain: ["nour", "dalia"], tickets: 0, tracked: "14:20", revision: 2, note: T("Noise removal and level matching both work on the twelve sample lessons. Settings are in the read-me. Lesson 7 still has a faint hum because the source is damaged.", "تعمل إزالة الضوضاء وموازنة الصوت على الدروس الاثني عشر التجريبية. الإعدادات في ملف القراءة. ما زال في الدرس 7 طنين خفيف لأن المصدر تالف.") },
  { id: "r2", title: T("Email banners for the spring intake", "بانرات البريد لدفعة الربيع"), who: "lina", house: "studio", points: 28, submitted: -26 * HOUR, step: 0, chain: ["dalia"], tickets: 0, tracked: "5:45", revision: 1, note: T("Six banners in both sizes, exported and named by course.", "ستة بانرات بالمقاسين، مُصدَّرة ومسمّاة حسب الدورة.") },
  { id: "r3", title: T("Course page header and hero", "رأس صفحة الدورة والواجهة الرئيسية"), who: "nour", house: "studio", points: 62, submitted: -31 * HOUR, step: 1, chain: ["ziad", "dalia"], tickets: 2, tracked: "11:05", revision: 1, note: T("Header and hero for desktop and mobile, with the sticky state.", "الرأس والواجهة الرئيسية لنسختي الكمبيوتر والهاتف، مع حالة التثبيت.") },
];

/** Monthly points, oldest first; the last value is the current month. */
export type Row = { who: string; months: number[]; done: number; won: number; bids: number; onTime: number; returns: number; tickets: number; strikes: number; hours: number; houses: Partial<Record<HouseId, number>> };
const R = (who: string, months: number[], won: number, bids: number, done: number, onTime: number, returns: number, tickets: number, strikes: number, hours: number, houses: Row["houses"]): Row =>
  ({ who, months, won, bids, done, onTime, returns, tickets, strikes, hours, houses });
export const ROWS: Row[] = [
  R("salma", [120, 145, 160, 190, 210, 262], 24, 31, 21, 96, 1, 3, 0, 148, { design: 0.6, studio: 0.4 }),
  R("tarek", [90, 130, 150, 170, 205, 231], 22, 35, 19, 91, 3, 7, 0, 156, { ai: 0.7, studio: 0.3 }),
  R("nour", [60, 95, 110, 150, 172, 188], 17, 27, 15, 89, 2, 5, 0, 131, { design: 0.45, studio: 0.4, general: 0.15 }),
  R("rami", [140, 120, 135, 140, 150, 142], 16, 24, 14, 88, 2, 4, 0, 139, { ai: 0.65, studio: 0.35 }),
  R("hana", [80, 90, 105, 100, 120, 128], 14, 19, 13, 93, 0, 1, 0, 112, { coaching: 0.8, general: 0.2 }),
  R("lina", [70, 85, 80, 95, 110, 119], 13, 22, 12, 85, 1, 4, 0, 120, { design: 0.7, studio: 0.3 }),
  R("ziad", [150, 140, 155, 130, 125, 108], 12, 29, 9, 71, 4, 9, 1, 118, { ai: 0.8, studio: 0.2 }),
  R("mira", [40, 60, 75, 90, 85, 96], 10, 14, 9, 90, 1, 2, 0, 98, { general: 1 }),
  R("fares", [95, 80, 90, 85, 70, 74], 8, 12, 7, 82, 1, 3, 0, 90, { coaching: 1 }),
  R("adam", [30, 45, 50, 60, 72, 66], 7, 16, 6, 86, 0, 2, 0, 74, { general: 1 }),
  R("yusuf", [85, 90, 70, 60, 55, 41], 6, 21, 4, 58, 5, 8, 3, 95, { design: 0.5, studio: 0.5 }),
  R("dalia", [20, 35, 30, 40, 38, 33], 4, 6, 4, 100, 0, 0, 0, 40, { ai: 1 }),
];
export const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

export type Entry = { title: Text; house: HouseId; daysAgo: number; share: number; bonus: number; points: number };
export const LEDGER: Entry[] = [
  { title: T("Certificate artwork", "تصميم الشهادات"), house: "studio", daysAgo: 4, share: 100, bonus: 5, points: 53 },
  { title: T("Workshop signage", "لافتات ورشة العمل"), house: "design", daysAgo: 9, share: 100, bonus: 0, points: 46 },
  { title: T("Newsletter layout", "تنسيق النشرة البريدية"), house: "design", daysAgo: 15, share: 60, bonus: 0, points: 33 },
  { title: T("Welcome session slides", "عرض لقاء الترحيب"), house: "general", daysAgo: 21, share: 100, bonus: 3, points: 31 },
  { title: T("Quiz result illustrations", "رسومات نتائج الاختبارات"), house: "studio", daysAgo: 24, share: 50, bonus: 0, points: 25 },
];

/** Sample month-by-month split of a person's results, for the change arrows on the statistics tiles. */
export const monthly = (row: Row, month: number) => {
  const share = (row.months[month] ?? 0) / sum(row.months);
  return { done: Math.round(row.done * share), onTime: Math.min(100, row.onTime + [-5, -3, 1, -2, -4, 2][month]!) };
};
