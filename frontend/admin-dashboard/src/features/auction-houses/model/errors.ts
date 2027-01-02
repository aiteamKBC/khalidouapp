/** What went wrong, in words a person can act on. The server's codes never reach the screen. */
import { HouseError, type Name } from "./types.ts";

const SAY: Record<string, Name> = {
  STALE_TASK: {
    en: "The task changed. Reopen it to review the changes.",
    ar: "تم تعديل المهمة. افتحها من جديد لمراجعة التعديلات.",
  },
  LINK_REQUIRED: {
    en: "Include a link in your delivery note.",
    ar: "أضف رابط التسليم في الملاحظة.",
  },
  FILE_REQUIRED: { en: "Attach a file to your delivery.", ar: "أرفق ملف التسليم." },
  CHECKLIST_INCOMPLETE: {
    en: "Complete the checklist before delivery.",
    ar: "أكمل قائمة التحقق قبل التسليم.",
  },
  CHECKLIST_REQUIRED: {
    en: "Add at least one required checklist item.",
    ar: "أضف بندا لقائمة التحقق.",
  },
  DOCUMENTATION_OFF: { en: "Turn on delivery documentation first.", ar: "فعل توثيق التسليم أولا." },
  EXTENSION_STALE: { en: "Refresh to see the latest request.", ar: "حدث لعرض آخر طلب." },
  LATER_REQUIRED: { en: "Choose a later deadline.", ar: "اختر موعدا بعد الموعد الحالي." },
  INVALID_END: {
    en: "End after at least one repeat, within a year.",
    ar: "اختر نهاية تشمل تكرارا واحدا على الأقل خلال سنة.",
  },
  MANUAL_ONLY: {
    en: "Use manual publishing with dependencies, split lots or changed house defaults.",
    ar: "استخدم النشر اليدوي مع الاعتماد على مهام أخرى أو الأجزاء أو تغيير إعدادات الفريق.",
  },
  ONLY_HOLDER_MOVES: {
    en: "Only the person doing the work can move it.",
    ar: "لا ينقل البطاقة إلا من ينفّذ المهمة.",
  },
  MOVE_IS_A_DECISION: {
    en: "This step has its own button inside the task. A card cannot be dragged there.",
    ar: "لهذه الخطوة زر خاص داخل المهمة، ولا تتم بسحب البطاقة.",
  },
  TASK_BLOCKED: {
    en: "This task is blocked. Remove the block first.",
    ar: "هذه المهمة متوقفة. أزل سبب التوقف أولًا.",
  },
  WAITING_FOR_DEPENDENCIES: {
    en: "This task waits for other work. Open it to see which tasks must finish first.",
    ar: "تنتظر هذه المهمة عملًا آخر. افتحها لترى المهام التي يجب أن تكتمل أولًا.",
  },
  NOT_FOUND: {
    en: "This is no longer available to you. It may have been given to someone else or archived.",
    ar: "لم يعد هذا متاحًا لك. ربما أُسند إلى شخص آخر أو أُرشف.",
  },
  TASK_NOT_FOUND: {
    en: "This task is no longer available to you. It may have been given to someone else or archived.",
    ar: "لم تعد هذه المهمة متاحة لك. ربما أُسندت إلى شخص آخر أو أُرشفت.",
  },
  HOUSE_NOT_FOUND: {
    en: "You no longer take part in this house.",
    ar: "لم تعد مشاركًا في هذه الدار.",
  },
  COLUMN_NOT_FOUND: {
    en: "This column was removed from the board. Refresh and try again.",
    ar: "أُزيل هذا العمود من اللوحة. حدّث الصفحة ثم حاول مرة أخرى.",
  },
  TASK_FINISHED: {
    en: "This task is finished, so it can no longer change.",
    ar: "اكتملت هذه المهمة، فلا يمكن تعديلها.",
  },
  TASK_ARCHIVED: {
    en: "This task is archived, so it can no longer change.",
    ar: "هذه المهمة مؤرشفة، فلا يمكن تعديلها.",
  },
  CHECKLIST_LOCKED: {
    en: "You can tick steps here, but only a house manager can change the list.",
    ar: "يمكنك تعليم الخطوات هنا، أما تعديل القائمة فلمدير الدار فقط.",
  },
  CHECKLIST_ITEM_NOT_FOUND: {
    en: "This step was already removed.",
    ar: "حُذفت هذه الخطوة بالفعل.",
  },
  CHECKLIST_ITEM_LOCKED: {
    en: "A manager added this step. You can tick it, but only a manager can change or delete it.",
    ar: "أضافت إدارة الدار هذه الخطوة. يمكنك تعليمها، أما تعديلها أو حذفها فلإدارة الدار فقط.",
  },
  BLOCK_NOT_ALLOWED: {
    en: "Only a house manager can mark this work as blocked or remove the block.",
    ar: "لا يحدد المهمة كمتوقفة أو يزيل التوقف إلا مدير الدار.",
  },
  NOT_BLOCKED: { en: "This task is not blocked any more.", ar: "لم تعد هذه المهمة متوقفة." },
  FIELD_HIDDEN: {
    en: "This house no longer uses this part of a task.",
    ar: "لم تعد هذه الدار تستخدم هذا الجزء من المهمة.",
  },
  ATTACHMENT_NOT_FOUND: { en: "This file is no longer here.", ar: "لم يعد هذا الملف موجودًا." },
  ATTACHMENT_FILE_NOT_FOUND: { en: "This file is unavailable.", ar: "هذا الملف غير متاح." },
  ATTACHMENT_TOO_LARGE: {
    en: "A file can be up to 20 MB. Choose a smaller one.",
    ar: "الحد الأقصى لحجم الملف 20 ميغابايت. اختر ملفًا أصغر.",
  },
  EMPTY_ATTACHMENT: {
    en: "This file is empty. Choose another one.",
    ar: "هذا الملف فارغ. اختر ملفًا آخر.",
  },
  AUCTION_NOT_FOUND: {
    en: "This auction is no longer available to you.",
    ar: "لم يعد هذا المزاد متاحًا لك.",
  },
  AUCTION_CLOSED: {
    en: "This auction has closed, so it takes no more bids.",
    ar: "أُغلق هذا المزاد ولم يعد يستقبل العروض.",
  },
  ALREADY_BID: {
    en: "You already sent a bid on this task, and a bid is final.",
    ar: "سبق أن أرسلت عرضًا على هذه المهمة، والعرض نهائي.",
  },
  BID_WITHDRAWN: {
    en: "You withdrew a bid on this task before, so you cannot bid on it again. Other auctions are still open to you.",
    ar: "سبق سحب عرضك على هذه المهمة، فلا يمكن التقديم عليها مرة أخرى. المزادات الأخرى ما زالت متاحة لك.",
  },
  POINTS_PRECISION: {
    en: "This house does not accept that fraction of a point.",
    ar: "لا تقبل هذه الدار هذا الكسر من النقطة.",
  },
  DEADLINE_NOT_NEGOTIABLE: {
    en: "The deadline of this task is fixed. Your bid can only use that date.",
    ar: "موعد هذه المهمة ثابت، ولا يقبل العرض موعدًا غيره.",
  },
  DEADLINE_REASON_REQUIRED: {
    en: "Explain why another date is better.",
    ar: "المطلوب توضيح سبب اقتراح موعد آخر.",
  },
  DEADLINE_PAST: {
    en: "This date has passed. Choose today or later.",
    ar: "انقضى هذا التاريخ. المتاح من اليوم فصاعدًا.",
  },
  WITHDRAWAL_OFF: {
    en: "This house does not allow a bid to be withdrawn. Your bid still stands.",
    ar: "لا تسمح هذه الدار بسحب العروض. عرضك ما زال قائمًا.",
  },
  NOT_BID: { en: "You have no bid to withdraw here.", ar: "ليس لديك عرض هنا لسحبه." },
  SHARE_PERCENT: {
    en: "This share is not possible. Enter a whole percent from 1 to 99.",
    ar: "هذه الحصة غير ممكنة. المطلوب نسبة صحيحة من 1 إلى 99.",
  },
  SHARE_SAME: {
    en: "This is the share they already have. Change the percent or the job.",
    ar: "هذه هي الحصة الحالية نفسها. يلزم تعديل النسبة أو وصف العمل.",
  },
  SHARE_NOT_FOUND: {
    en: "This share is not here any more. It was answered, changed or taken back.",
    ar: "لم تعد هذه الحصة موجودة. ربما رُدّ عليها أو عُدّلت أو سُحبت.",
  },
  NOT_IN_HOUSE: {
    en: "This person does not take part in the house any more. Choose someone else.",
    ar: "لم يعد هذا الشخص مشاركًا في الدار. يلزم اختيار شخص آخر.",
  },
  OFFER_CHANGED: {
    en: "This offer changed while you were reading it. Look at it again before you answer.",
    ar: "تغيّر هذا العرض أثناء قراءته. يلزم الاطلاع عليه من جديد قبل الرد.",
  },
  HELPERS_OFF: {
    en: "This house does not allow helpers on this task.",
    ar: "لا تسمح هذه الدار بمساعدين في هذه المهمة.",
  },
  SHARES_LOCKED: {
    en: "This work was handed in, so its shares are fixed. A manager can still change them.",
    ar: "سُلّم هذا العمل، لذلك ثبتت حصصه. يمكن لأحد المديرين تعديلها.",
  },
  NO_HOLDER: {
    en: "Nobody has this work yet, so there is nothing to share.",
    ar: "لم يُسند هذا العمل إلى أحد بعد، فلا توجد نقاط لتقسيمها.",
  },
  WORK_HANDED_IN: {
    en: "This work was handed in, so it cannot change while it is being checked.",
    ar: "سُلّم هذا العمل، فلا يمكن تعديله أثناء مراجعته.",
  },
  BIDS_SEALED: {
    en: "Read the bids before you choose a winner. After that you can no longer bid on this task.",
    ar: "يلزم الاطلاع على العروض قبل اختيار الفائز، وبعدها لا يمكنك التقديم على هذه المهمة.",
  },
  AUCTION_ENDED: { en: "This auction has already ended.", ar: "انتهى هذا المزاد بالفعل." },
  BID_NOT_SAVED: {
    en: "Your bid was not sent. Try again.",
    ar: "لم يُرسل عرضك. يمكن إعادة المحاولة.",
  },
  SCREENSHOT_NOT_FOUND: {
    en: "This picture is no longer available.",
    ar: "لم تعد هذه الصورة متاحة.",
  },
  SHARES_NOT_SETTLED: {
    en: "An offered share still waits for an answer. Settle every share first.",
    ar: "ما زالت هناك حصة معروضة دون رد. يلزم حسم كل الحصص أولًا.",
  },
  OWN_WORK: {
    en: "You have a part in this work, so another manager or an admin has to do this.",
    ar: "لك نصيب في هذا العمل، لذلك يتولى هذا الإجراء مدير آخر أو أحد المسؤولين.",
  },
  POINTS_POSTED: {
    en: "The points of this task are already posted, so they can no longer change.",
    ar: "سُجّلت نقاط هذه المهمة بالفعل، فلا يمكن تعديلها.",
  },
  TICKETS_OPEN: {
    en: "A ticket is still open. Close every ticket before you accept the work.",
    ar: "ما زالت هناك تذكرة مفتوحة. يلزم إغلاق كل التذاكر قبل قبول العمل.",
  },
  REVIEW_NOT_FOUND: {
    en: "This work does not wait for you any more. It was accepted, sent back or passed to someone else.",
    ar: "لم يعد هذا العمل بانتظارك. ربما قُبل أو أُعيد أو انتقل إلى شخص آخر.",
  },
  DELIVERY_CHANGED: {
    en: "This work moved on while you were reading. Look at where it stands now, then decide.",
    ar: "تغيّرت حالة هذا العمل أثناء قراءته. يلزم الاطلاع على حالته الحالية قبل القرار.",
  },
  ALREADY_HANDED_IN: {
    en: "This work is already handed in. It waits for the person who accepts it.",
    ar: "سُلّم هذا العمل بالفعل، وهو بانتظار من يقبله.",
  },
  WORK_RETURNED: {
    en: "This work was sent back. It has to be handed in again before it can be accepted.",
    ar: "أُعيد هذا العمل، ويلزم تسليمه من جديد قبل قبوله.",
  },
  NOT_IN_REVIEW: {
    en: "This work does not wait for acceptance now.",
    ar: "هذا العمل ليس بانتظار القبول الآن.",
  },
  TICKET_NOT_FOUND: { en: "This ticket is not here any more.", ar: "لم تعد هذه التذكرة موجودة." },
  NOT_SAVED: {
    en: "Something else changed at the same moment, so nothing was saved. Try again.",
    ar: "حدث تغيير آخر في اللحظة نفسها، فلم يُحفظ شيء. يمكن إعادة المحاولة.",
  },
  INVALID_PAGE: {
    en: "The next part of the list could not be found. Open the list again.",
    ar: "تعذّر العثور على بقية القائمة. يلزم فتح القائمة من جديد.",
  },
  NOT_LAST_STEP: {
    en: "Only the last person to accept can add a bonus.",
    ar: "لا يضيف المكافأة إلا آخر من يقبل العمل.",
  },
  BONUS_REASON_REQUIRED: {
    en: "Write the reason for the bonus. This house asks for one.",
    ar: "المطلوب كتابة سبب المكافأة، فهو إلزامي في هذه الدار.",
  },
  CREATIVITY_REQUIRED: {
    en: "This house accepts only work marked as creative. Mark it, or open a ticket and say what is missing.",
    ar: "لا تقبل هذه الدار إلا العمل المحدد كعمل إبداعي. يمكن تحديده كذلك، أو فتح تذكرة توضح ما ينقصه.",
  },
  LAST_STEP: {
    en: "The last step belongs to the house managers and cannot be skipped.",
    ar: "الخطوة الأخيرة لمديري الدار ولا يمكن تخطيها.",
  },
  TICKETS_OFF: {
    en: "This house does not use tickets. Leave a comment on the task instead.",
    ar: "لا تستخدم هذه الدار التذاكر. يمكن ترك تعليق على المهمة بدلًا منها.",
  },
  NOT_YOUR_TICKET: {
    en: "Only the person who opened this ticket can close it or open it again.",
    ar: "لا يغلق هذه التذكرة أو يعيد فتحها إلا من فتحها.",
  },
  TICKET_CLOSED: {
    en: "This ticket is closed, so nobody can write on it. Open a new one if something is still wrong.",
    ar: "أُغلقت هذه التذكرة ولا يمكن الكتابة فيها. يمكن فتح تذكرة جديدة إذا بقي شيء يحتاج إلى إصلاح.",
  },
  OWN_BID: {
    en: "You bid on this task, so another manager or an admin decides about it.",
    ar: "لديك عرض على هذه المهمة، لذلك يتولى القرار فيها مدير آخر أو أحد المسؤولين.",
  },
  BIDS_READ: {
    en: "You read the bids on this task, so you cannot bid on it.",
    ar: "سبق أن اطلعت على عروض هذه المهمة، فلا يمكنك التقديم عليها.",
  },
  NOT_SIGNED_IN: {
    en: "Sign in again, then try once more.",
    ar: "يلزم تسجيل الدخول من جديد ثم إعادة المحاولة.",
  },
  WRITE_FAILED: {
    en: "The file could not be saved there. Choose another folder.",
    ar: "تعذّر حفظ الملف في هذا المكان. يلزم اختيار مجلد آخر.",
  },
  NETWORK: {
    en: "The server could not be reached. Check your connection and try again.",
    ar: "تعذّر الوصول إلى الخادم. يلزم التحقق من الاتصال ثم إعادة المحاولة.",
  },
  FILE_UNREADABLE: {
    en: "One of the files could not be read. It may have been moved or deleted. Remove it and attach it again.",
    ar: "تعذّرت قراءة أحد الملفات، وربما نُقل أو حُذف. يلزم إزالته ثم إرفاقه من جديد.",
  },
  DEPENDENCY_CYCLE: {
    en: "These tasks would wait for each other. Choose another task.",
    ar: "ستنتظر المهمتان بعضهما. اختر مهمة أخرى.",
  },
  NETWORK_ERROR: {
    en: "The server could not be reached. Check your connection and try again.",
    ar: "تعذّر الوصول إلى الخادم. تحقق من اتصالك ثم حاول مرة أخرى.",
  },
  NETWORK_TIMEOUT: {
    en: "The server took too long to answer. Try again.",
    ar: "تأخر رد الخادم. حاول مرة أخرى.",
  },
  // Leaderboard and statistics (M7).
  BAD_PERIOD: {
    en: "This month cannot be shown. Choose a month that has started, or all time.",
    ar: "لا يمكن عرض هذا الشهر. اختر شهرًا بدأ بالفعل أو كل الأوقات.",
  },
  PERSON_NOT_FOUND: {
    en: "This person's statistics are not available to you here. Choose someone else, or another house.",
    ar: "إحصائيات هذا الشخص غير متاحة لك هنا. اختر شخصًا آخر أو دارًا أخرى.",
  },
  // Bulk and split tasks (M4).
  KIND_OFF: {
    en: "This house no longer offers this kind of task. Choose another one.",
    ar: "لم تعد هذه الدار تتيح هذا النوع من المهام. اختر نوعًا آخر.",
  },
  ALREADY_CUT: {
    en: "Some of this task was already given out. Decide about what is left instead.",
    ar: "وُزّع جزء من هذه المهمة بالفعل. اتخذ قرارًا بشأن المتبقي بدلًا من ذلك.",
  },
  USE_REST: {
    en: "This task is given out in pieces. Use “What is left” to hand out the rest.",
    ar: "تُوزَّع هذه المهمة على حصص. استخدم «المتبقي» لإسناد ما بقي.",
  },
  TASK_SETTLED: {
    en: "Everything in this task was given out, so it can no longer change. Open one of its pieces instead.",
    ar: "وُزّعت هذه المهمة بالكامل، فلا يمكن تعديلها. افتح إحدى حصصها بدلًا من ذلك.",
  },
  BID_KIND: {
    en: "This auction takes another kind of bid. Refresh and try again.",
    ar: "يقبل هذا المزاد نوعًا آخر من العروض. حدّث الصفحة ثم حاول مرة أخرى.",
  },
  UNKNOWN_PART: {
    en: "One of the parts is no longer in this auction. Refresh and choose again.",
    ar: "لم يعد أحد الأجزاء ضمن هذا المزاد. حدّث الصفحة ثم اختر من جديد.",
  },
  AWARD_CHANGED: {
    en: "The bids changed while you were choosing. Look at them again.",
    ar: "تغيّرت العروض أثناء الاختيار. راجعها مرة أخرى.",
  },
  REST_CHANGED: {
    en: "What is left has changed. Look at it again.",
    ar: "تغيّر المتبقي. راجعه مرة أخرى.",
  },
  TOO_MANY_LOTS: {
    en: "This makes more than 50 lots. Choose a larger lot.",
    ar: "ينتج عن هذا أكثر من 50 حصة. اختر حجمًا أكبر للحصة.",
  },
  // Work asked for without an auction.
  REQUESTS_OFF: {
    en: "This house does not take requests at the moment. Choose another house, or ask its manager.",
    ar: "لا تستقبل هذه الدار طلبات حاليًا. اختر دارًا أخرى أو راجع مديرها.",
  },
  REQUEST_LIMIT: {
    en: "You have as many requests waiting as this house allows. Wait for an answer, or take one back.",
    ar: "بلغت الحد الأقصى للطلبات المنتظرة في هذه الدار. انتظر الرد أو اسحب طلبًا.",
  },
  BANNED_FROM_ASKING: {
    en: "You are banned from bidding, and this house takes no requests during a ban.",
    ar: "أنت محظور من التقديم، ولا تستقبل هذه الدار طلبات أثناء الحظر.",
  },
  OWN_TASK_LIMIT: {
    en: "You hold as many open tasks as this house allows. Finish one, then accept this.",
    ar: "بلغت حد المهام المفتوحة في هذه الدار. أنهِ إحداها ثم اقبل هذا الطلب.",
  },
  REQUEST_CHANGED: {
    en: "A manager answered this request in the meantime. Read it as it is now, then decide.",
    ar: "وصل رد مدير على هذا الطلب في هذه الأثناء. راجعه كما هو الآن ثم قرر.",
  },
  REQUEST_CLOSED: {
    en: "This request is already settled, so it can no longer change.",
    ar: "انتهى هذا الطلب بالفعل، فلا يمكن تعديله.",
  },
  REQUEST_NOT_FOUND: {
    en: "This request is no longer available to you.",
    ar: "لم يعد هذا الطلب متاحًا لك.",
  },
  POINTS_TOO_LARGE: {
    en: "The total comes to more than 1,000,000 points. Lower the points or the quantity.",
    ar: "يتجاوز الإجمالي 1,000,000 نقطة. قلّل النقاط أو الكمية.",
  },
};
const UNKNOWN: Name = {
  en: "The change could not be completed. Try again in a moment.",
  ar: "تعذّر إتمام العملية. حاول مرة أخرى بعد قليل.",
};

/** Any host's failure as the one error the screens understand. */
export function toHouseError(error: unknown): HouseError {
  if (error instanceof HouseError) return error;
  const { code, message, details } = (error ?? {}) as {
    code?: unknown;
    message?: unknown;
    details?: unknown;
  };
  if (typeof code !== "string" || typeof message !== "string")
    return new HouseError("UNKNOWN", UNKNOWN.en);
  return new HouseError(
    code,
    message,
    details && typeof details === "object" ? (details as Record<string, unknown>) : {},
  );
}

/** Known codes read naturally in both languages. Otherwise English keeps the server's own sentence. */
export function explain(error: unknown): Name {
  const known = toHouseError(error);
  const limit = Number(known.details.limit ?? NaN);
  if (known.code === "BID_TOO_LOW")
    return Number.isFinite(limit)
      ? { en: `The lowest bid here is ${limit} points.`, ar: `أقل عرض مقبول هنا ${limit} نقطة.` }
      : {
          en: "This is below the lowest points for this task.",
          ar: "هذا أقل من الحد الأدنى لنقاط المهمة.",
        };
  if (known.code === "BID_TOO_HIGH")
    return Number.isFinite(limit)
      ? { en: `The highest bid here is ${limit} points.`, ar: `أعلى عرض مقبول هنا ${limit} نقطة.` }
      : {
          en: "This is above the highest points for this task.",
          ar: "هذا أعلى من الحد الأقصى لنقاط المهمة.",
        };
  const many = Number.isFinite(limit) ? limit.toLocaleString("en-GB") : null;
  if (known.code === "UNITS_TOO_FEW")
    return many
      ? { en: `The least one person may take here is ${many}.`, ar: `أقل كمية للشخص هنا ${many}.` }
      : {
          en: "This is less than one person may take here.",
          ar: "هذه الكمية أقل من المسموح للشخص هنا.",
        };
  if (known.code === "UNITS_TOO_MANY")
    return many
      ? { en: `The most one person may take here is ${many}.`, ar: `أكبر كمية للشخص هنا ${many}.` }
      : {
          en: "This is more than one person may take here.",
          ar: "هذه الكمية أكبر من المسموح للشخص هنا.",
        };
  if (known.code === "UNITS_FIXED")
    return many
      ? {
          en: `This lot was cut from a larger task, so it stays at ${many}.`,
          ar: `اقتُطعت هذه الحصة من مهمة أكبر، لذلك تبقى كميتها ${many}.`,
        }
      : {
          en: "This lot was cut from a larger task, so its quantity cannot change.",
          ar: "اقتُطعت هذه الحصة من مهمة أكبر، فلا يمكن تغيير كميتها.",
        };
  const most = Number(known.details.most ?? NaN);
  if (known.code === "SHARES_TOO_LARGE")
    return Number.isFinite(most)
      ? {
          en: `Helpers can have ${most}% together at most. Lower a share.`,
          ar: `الحد الأقصى لمجموع حصص المساعدين ${most}%. يلزم خفض إحدى الحصص.`,
        }
      : {
          en: "The shares are too large together. Lower one of them.",
          ar: "مجموع الحصص أكبر من المسموح. يلزم خفض إحداها.",
        };
  if (known.code === "TOO_MANY_HELPERS")
    return Number.isFinite(limit)
      ? {
          en: `This house allows at most ${limit} ${limit === 1 ? "helper" : "helpers"} on one task.`,
          ar: `الحد الأقصى لعدد المساعدين في المهمة الواحدة هنا: ${limit}.`,
        }
      : {
          en: "This task has as many helpers as the house allows.",
          ar: "بلغت هذه المهمة الحد الأقصى لعدد المساعدين في الدار.",
        };
  if (known.code === "BONUS_TOO_LARGE")
    return !Number.isFinite(most)
      ? {
          en: "This bonus is above what the house allows. Lower it.",
          ar: "هذه المكافأة أكبر مما تسمح به الدار. يلزم خفضها.",
        }
      : most > 0
        ? {
            en: `The largest bonus here is ${most}%. Lower it.`,
            ar: `أكبر مكافأة هنا ${most}%. يلزم خفضها.`,
          }
        : {
            en: "This house does not give a bonus. Accept the work without one.",
            ar: "لا تمنح هذه الدار مكافآت. يمكن قبول العمل دون مكافأة.",
          };
  if (known.code === "TOO_MANY_FILES")
    return Number.isFinite(limit)
      ? {
          en: `You can add up to ${limit} files here. Remove some.`,
          ar: `الحد الأقصى هنا ${limit} من الملفات. يلزم إزالة بعضها.`,
        }
      : {
          en: "There are too many files. Remove some.",
          ar: "عدد الملفات أكبر من المسموح. يلزم إزالة بعضها.",
        };
  if (known.code === "FIELD_REQUIRED") {
    const field = String(known.details.field ?? "");
    if (/documentation|note$/.test(field))
      return {
        en: "This house asks for documentation. Describe what was done, or attach it.",
        ar: "التوثيق إلزامي في هذه الدار. المطلوب وصف ما أُنجز أو إرفاقه.",
      };
    if (/creativity/.test(field))
      return {
        en: "This house asks what makes the work creative. Write it before you hand in.",
        ar: "تطلب هذه الدار توضيح الجانب الإبداعي في العمل. المطلوب كتابته قبل التسليم.",
      };
  }
  const said = SAY[known.code];
  if (said) return said;
  // "API 502: Bad Gateway" is a proxy talking, not a sentence for a person.
  if (known.code === "API_ERROR" || !known.message.trim()) return UNKNOWN;
  return { en: known.message, ar: UNKNOWN.ar };
}
