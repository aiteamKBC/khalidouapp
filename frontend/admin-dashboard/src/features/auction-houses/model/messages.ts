import { explain as shared } from "./errors.ts";
import { HouseError, type Name } from "./types.ts";

type Failure = { code: string; message: string; details?: Record<string, unknown> };
const say = (en: string, ar: string): Name => ({ en, ar });

const KNOWN: Record<string, Name> = {
  NETWORK_ERROR: say(
    "The server could not be reached. Check your connection and try again.",
    "تعذّر الوصول إلى الخادم. تحقّق من اتصالك ثم حاول مرة أخرى.",
  ),
  NETWORK_TIMEOUT: say(
    "The server took too long to answer. Try again.",
    "استغرق الخادم وقتًا طويلًا. حاول مرة أخرى.",
  ),
  AUTH_SESSION_ENDED: say(
    "Your session has ended. Sign in again to continue.",
    "انتهت جلستك. سجّل الدخول مرة أخرى للمتابعة.",
  ),
  NOT_FOUND: say("This is no longer available to you.", "لم يعد هذا متاحًا لك."),
  HOUSE_ARCHIVED: say(
    "This house is archived. An admin can bring it back in settings.",
    "هذه الدار مؤرشفة. يمكن لأحد المسؤولين إعادة تفعيلها من الإعدادات.",
  ),
  DEADLINE_BEFORE_START: say(
    "The deadline is before the start date. Choose a later deadline.",
    "موعد التسليم قبل تاريخ البدء. اختر موعدًا لاحقًا.",
  ),
  DEPENDENCY_NOT_IN_HOUSE: say(
    "One of the chosen tasks was archived or left this house. Choose again.",
    "إحدى المهام المختارة أُرشفت أو لم تعد في هذه الدار. اختر من جديد.",
  ),
  INVALID_SETTING: say(
    "One of these values is not allowed. Check it and save again.",
    "إحدى القيم غير مسموح بها. راجعها ثم احفظ من جديد.",
  ),
  HOUSE_NOT_FOUND: say(
    "This house was removed, or you no longer manage it.",
    "أُزيلت هذه الدار أو لم تعد من مديريها.",
  ),
  TASK_NOT_FOUND: say(
    "This task was archived, or you no longer manage its house.",
    "أُرشفت هذه المهمة أو لم تعد من مديري دارها.",
  ),
  ADMINS_ONLY: say("Only company admins can do this.", "هذا الإجراء لمسؤولي الشركة فقط."),
  DIRECT_ASSIGNMENT_OFF: say(
    "This house no longer allows giving a task to someone directly. Turn it on in the house settings.",
    "لم تعد هذه الدار تسمح بإسناد المهام مباشرة. فعّل ذلك من إعدادات الدار.",
  ),
  ACCOUNT_NOT_LINKED: say(
    "Your dashboard account is not linked to your employee record yet. Sign out and sign in again to link it.",
    "حسابك في لوحة التحكم غير مرتبط بسجلك كموظف بعد. سجّل الخروج ثم الدخول من جديد لربطه.",
  ),
  MANAGER_NOT_LINKED: say(
    "This person also has a manager account that is not linked to their employee record. An admin links it under Accounts in the settings before they can take on work here.",
    "لدى هذا الشخص حساب إدارة غير مرتبط بسجله كموظف. يربطه أحد المسؤولين من تبويب الحسابات في الإعدادات قبل أن يستلم عملًا هنا.",
  ),
  MANAGERS_NOT_LINKED: say(
    "Managers can bid only when every manager of the house is linked to an employee. Link the account under Accounts in the settings, or turn off bidding by managers first.",
    "لا يمكن للمديرين تقديم العروض إلا إذا كان كل مديري الدار مرتبطين بسجلات موظفين. اربط الحساب من تبويب الحسابات في الإعدادات، أو أوقف تقديم المديرين للعروض أولًا.",
  ),
  NOT_A_HOUSE_MANAGER: say(
    "You do not manage a house with this sign-in. If you have a dashboard account, sign in to the dashboard.",
    "لا تدير أي دار بهذا الدخول. إن كان لديك حساب في لوحة التحكم، فسجّل الدخول إليها.",
  ),
  INVALID_MANAGER: say(
    "One of these people can no longer manage a house. Choose again.",
    "لم يعد بإمكان أحد هؤلاء إدارة دار. اختر من جديد.",
  ),
  EMPLOYEE_ALREADY_LINKED: say(
    "This employee already has a linked dashboard account. Unlink that one first.",
    "لهذا الموظف حساب مرتبط بالفعل في لوحة التحكم. ألغِ ربطه أولًا.",
  ),
  EMPLOYEE_HAS_OWN_ACCOUNT: say(
    "Another dashboard account has this employee's email address. Link that account instead.",
    "يوجد حساب آخر في لوحة التحكم ببريد هذا الموظف. اربط ذلك الحساب بدلًا من هذا.",
  ),
  ACCOUNT_ALREADY_LINKED: say(
    "This account was linked by someone else meanwhile. Open the list again.",
    "ربط شخص آخر هذا الحساب في هذه الأثناء. افتح القائمة من جديد.",
  ),
  ACCOUNT_PROTECTED: say("You cannot change this account.", "لا يمكنك تغيير هذا الحساب."),
  ACCOUNT_NOT_FOUND: say("This account was removed or deactivated.", "حُذف هذا الحساب أو أُوقف."),
  EMPLOYEE_NOT_FOUND: say("This employee is no longer active.", "لم يعد هذا الموظف نشطًا."),
  NOT_IN_HOUSE: say(
    "This person cannot take work in this house any more. Choose someone else.",
    "لم يعد بإمكان هذا الشخص العمل في هذه الدار. اختر شخصًا آخر.",
  ),
  POINTS_PRECISION: say(
    "This house does not accept that fraction of a point.",
    "لا تقبل هذه الدار هذا الكسر من النقطة.",
  ),
  FIELD_REQUIRED: say(
    "This house requires this field. Fill it in.",
    "هذا الحقل إلزامي في هذه الدار. املأه للمتابعة.",
  ),
  FIELD_HIDDEN: say(
    "The house settings changed while you were writing, and one of these fields is now hidden. Check the form and try again.",
    "تغيّرت إعدادات الدار أثناء الكتابة وأصبح أحد الحقول مخفيًا. راجع النموذج ثم حاول مرة أخرى.",
  ),
  UNKNOWN_METRIC: say(
    "The metrics of this house changed while you were writing. Check the scores and try again.",
    "تغيّرت مقاييس الدار أثناء الكتابة. راجع التقييمات ثم حاول مرة أخرى.",
  ),
  TASK_HAS_HOLDER: say(
    "Someone already holds this task, so it cannot be published for bids.",
    "أُسندت هذه المهمة بالفعل، فلا يمكن طرحها في مزاد.",
  ),
  AUCTION_LIVE: say(
    "This task has a live auction. Choose a bid or cancel the auction first.",
    "لهذه المهمة مزاد قائم. اختر عرضًا أو ألغِ المزاد أولًا.",
  ),
  AUCTION_NOT_FOUND: say(
    "This task has not been published for bids.",
    "لم تُطرح هذه المهمة في مزاد.",
  ),
  AUCTION_CLOSED: say(
    "This auction has already ended. The page now shows its latest state.",
    "انتهى هذا المزاد بالفعل. تعرض الصفحة الآن آخر حالة له.",
  ),
  AUCTION_STILL_OPEN: say(
    "The auction is still open. Close it first, then award the task.",
    "ما زال المزاد مفتوحًا. أغلقه أولًا ثم أرسِ المهمة.",
  ),
  BID_NOT_AVAILABLE: say(
    "This bid was withdrawn or already decided. Choose another one.",
    "سُحب هذا العرض أو حُسم بالفعل. اختر عرضًا آخر.",
  ),
  CHOICE_REASON_REQUIRED: say(
    "A lower bid is available. Write why this one should win.",
    "يوجد عرض أقل. اكتب سبب اختيار هذا العرض.",
  ),
  CLOSING_TIME: say(
    "Choose a time after the present closing time and within 30 days.",
    "اختر وقتًا بعد موعد الإغلاق الحالي وخلال 30 يومًا.",
  ),
  AUDIENCE_NOT_IN_HOUSE: say(
    "Someone or a team you chose no longer takes part in this house. Choose again.",
    "أحد المختارين لم يعد مشاركًا في هذه الدار. اختر من جديد.",
  ),
  TOO_MANY_FILES: say(
    "A task takes up to 20 files. Remove some and try again.",
    "تقبل المهمة حتى 20 ملفًا. أزل بعضها ثم حاول مرة أخرى.",
  ),
  ROUTINE_NOT_FOUND: say(
    "This routine task is no longer available to you.",
    "لم تعد هذه المهمة المتكررة متاحة لك.",
  ),
  ROUTINE_STOPPED: say(
    "This task was stopped from repeating. Start it again on its page, then publish the next version.",
    "أُوقف تكرار هذه المهمة. استأنف التكرار من صفحتها ثم انشر النسخة التالية.",
  ),
  ROUTINES_OFF: say(
    "Routine tasks are turned off in this house. Turn them on in the house settings.",
    "المهام المتكررة غير مفعّلة في هذه الدار. فعّلها من إعدادات الدار.",
  ),
  VERSION_EXISTS: say(
    "Someone already published this version. See it on the routine's page before you publish another one.",
    "سبق أن نُشرت هذه النسخة. راجعها في صفحة المهمة المتكررة قبل نشر نسخة أخرى.",
  ),
  VERSION_UNFINISHED: say(
    "The last version is not finished. This house publishes the next one after the last is accepted.",
    "لم تكتمل النسخة السابقة. لا تنشر هذه الدار نسخة جديدة قبل قبول السابقة.",
  ),
  UNKNOWN_FILE: say(
    "One of the copied files is no longer on the last version. Remove it here, or add the file again.",
    "أحد الملفات المنسوخة لم يعد موجودًا في النسخة السابقة. أزله من هنا أو أضف الملف من جديد.",
  ),
  ALREADY_ROUTINE: say(
    "This task already belongs to a routine task.",
    "هذه المهمة تابعة لمهمة متكررة بالفعل.",
  ),
  PIECE_OF_TASK: say(
    "This is one piece of a larger task. Make the larger task a routine instead.",
    "هذه حصة من مهمة أكبر. اجعل المهمة الأكبر متكررة بدلًا منها.",
  ),
  OWN_ASSIGNMENT: say(
    "You cannot give work to yourself. Ask another manager or an admin.",
    "لا يمكنك إسناد العمل إلى نفسك. اطلب ذلك من مدير آخر أو أحد المسؤولين.",
  ),
  POINTS_SEALED: say(
    "You may still bid on related work, so its points are hidden from you and another manager or an admin has to do this.",
    "ما زال بإمكانك التقديم على عمل مرتبط بهذه المهمة، لذلك نقاطها مخفية عنك، ويتولى هذا الإجراء مدير آخر أو أحد المسؤولين.",
  ),
  BIDS_SEALED: say(
    "These bids are sealed to you while you may still bid on this task or another version of it. Another manager or an admin can open them and decide.",
    "تبقى هذه العروض مغلقة أمامك ما دام بإمكانك التقديم على هذه المهمة أو على نسخة أخرى منها. يمكن لمدير آخر أو أحد المسؤولين فتحها واتخاذ القرار.",
  ),
  CONFIRM_CLOSES: say(
    "This also closes work nobody has taken yet. Read what will be closed, then confirm.",
    "تُغلق الأرشفة أيضًا عملًا لم يأخذه أحد بعد. راجع ما سيُغلق ثم أكّد.",
  ),
  BANNED: say(
    "This person is banned from bidding, and the ban stands on this strike. Lift the ban instead: it resets every strike.",
    "هذا الشخص محظور من التقديم والحظر قائم على هذا الإنذار. ارفع الحظر بدلًا من ذلك، فتعود كل الإنذارات إلى صفر.",
  ),
  BIDDER_BANNED: say(
    "This person is banned from bidding, so the bid is set aside until an admin lifts the ban. Choose another one.",
    "صاحب هذا العرض محظور من التقديم، فالعرض موضوع جانبًا حتى يرفع أحد المسؤولين الحظر. اختر عرضًا آخر.",
  ),
  STRIKES_OFF: say(
    "The company does not use strikes at the moment. An admin can turn them on in the settings.",
    "لا تستخدم الشركة الإنذارات حاليًا. يمكن لأحد المسؤولين تفعيلها من الإعدادات.",
  ),
  STRIKES_CHANGED: say(
    "The number of strikes changed while you were writing, so nothing was given. Look at the seal again, then decide.",
    "تغيّر عدد الإنذارات أثناء الكتابة، فلم يُعطَ أي إنذار. انظر إلى الختم من جديد ثم قرّر.",
  ),
  ALREADY_BANNED: say(
    "This person is already banned from bidding, so nothing was given.",
    "هذا الشخص محظور من التقديم بالفعل، فلم يُعطَ أي إنذار.",
  ),
  OWN_STRIKE: say(
    "You cannot change your own strikes or ban. Ask another manager or an admin.",
    "لا يمكنك تغيير إنذاراتك أو حظرك. اطلب ذلك من مدير آخر أو أحد المسؤولين.",
  ),
  NOT_BANNED: say(
    "This person is no longer banned. The page now shows the latest state.",
    "لم يعد هذا الشخص محظورًا. تعرض الصفحة الآن آخر حالة.",
  ),
  STRIKE_NOT_FOUND: say(
    "This strike is no longer available to you.",
    "لم يعد هذا الإنذار متاحًا لك.",
  ),
  STRIKE_ENDED: say(
    "This strike no longer counts. The page now shows the latest state.",
    "لم يعد هذا الإنذار محسوبًا. تعرض الصفحة الآن آخر حالة.",
  ),
  NO_HOLDER: say(
    "Nobody holds this task any more. It now shows its latest state.",
    "لم يعد أحد ينفّذ هذه المهمة. تعرض المهمة الآن آخر حالة لها.",
  ),
  OWN_REQUEST: say(
    "This is your own request, so another manager of the house or an admin decides about it.",
    "هذا طلبك أنت، لذلك يقرر بشأنه مدير آخر للدار أو أحد المسؤولين.",
  ),
  SELF_ACCEPTOR: say(
    "The person who asked cannot accept their own work. Choose someone else.",
    "لا يقبل صاحب الطلب عمله بنفسه. اختر شخصًا آخر.",
  ),
  REQUEST_CHANGED: say(
    "Someone answered this request in the meantime. Read it as it is now, then decide.",
    "ردّ شخص آخر على هذا الطلب في هذه الأثناء. راجعه كما هو الآن ثم قرر.",
  ),
  REQUEST_CLOSED: say(
    "This request is already settled. The page now shows its latest state.",
    "انتهى هذا الطلب بالفعل. تعرض الصفحة الآن آخر حالة له.",
  ),
  REQUEST_NOT_FOUND: say(
    "This request is no longer available to you.",
    "لم يعد هذا الطلب متاحًا لك.",
  ),
  DEPENDENCY_CYCLE: say(
    "That task already waits for this one, directly or through others, so this one cannot wait for it.",
    "تلك المهمة تنتظر هذه المهمة، مباشرة أو عبر مهام أخرى، فلا يمكن أن تنتظرها هذه.",
  ),
};

/** The server uses one code for every kind of work a house has turned off. Where only a routine can be meant, say so. */
export const aboutRoutine = (error: unknown): unknown =>
  error instanceof HouseError && error.code === "KIND_OFF"
    ? new HouseError("ROUTINES_OFF", error.message, error.details)
    : error;

/** What to tell the person. Codes we know are said in both languages; anything else keeps the server's words. */
/** What was asked for is gone or was never this person's: asking again gives the same answer. */
export const isMissing = (error: unknown) =>
  /(^|_)NOT_FOUND$/.test((error as Partial<Failure> | null)?.code ?? "");

export function explain(error: unknown): Name {
  const { code, message, details = {} } = (error ?? {}) as Partial<Failure>;
  const open = Number(details.open_tasks),
    limit = Number(details.limit);
  const counted = Number.isFinite(open) && Number.isFinite(limit);
  if (code === "OPEN_TASK_LIMIT")
    return counted
      ? say(
          `This person holds ${open} open tasks and the house limit is ${limit}. Choose someone else.`,
          `لدى هذا الشخص ${open} من المهام المفتوحة وحد الدار ${limit}. اختر شخصًا آخر.`,
        )
      : say(
          "This person is at the house's open-task limit. Choose someone else.",
          "بلغ هذا الشخص حد المهام المفتوحة في الدار. اختر شخصًا آخر.",
        );
  if (code === "LIMIT_REASON_REQUIRED")
    return counted
      ? say(
          `This person holds ${open} open tasks and the house limit is ${limit}. Write why this task should go to them anyway.`,
          `لدى هذا الشخص ${open} من المهام المفتوحة وحد الدار ${limit}. اكتب سبب إسناد المهمة إليه رغم ذلك.`,
        )
      : say(
          "This person is at the open-task limit. Write why this task should go to them anyway.",
          "بلغ هذا الشخص حد المهام المفتوحة. اكتب سبب إسناد المهمة إليه رغم ذلك.",
        );
  if (code === "CREST_TAKEN" && typeof details.team_name === "string")
    return say(
      `${details.team_name} already uses this colour and shape. Choose another pair.`,
      `يستخدم فريق ${details.team_name} هذا اللون والشكل. اختر غيرهما.`,
    );
  const known = code ? KNOWN[code] : undefined;
  if (known) return known;
  return shared(error);
}
