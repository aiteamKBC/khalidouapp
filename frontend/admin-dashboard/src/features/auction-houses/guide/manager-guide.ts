/** The guide for the people who run a house. Rules a house can change say so. */
import { say, type Chapter, type ManagerChapterId } from "./content.ts";

export const MANAGER_GUIDE: Chapter<ManagerChapterId>[] = [
  {
    id: "houses",
    art: "banners",
    title: say("Houses and the board", "الدور واللوحة"),
    lead: say(
      "A house belongs to one team or several. Its managers publish tasks, choose winners and accept the work.",
      "الدار لفريق واحد أو لعدة فرق. ينشر مديروها المهام ويختارون الفائزين ويقبلون العمل.",
    ),
    blocks: [
      { kind: "path" },
      {
        kind: "facts",
        title: say("The board", "اللوحة"),
        items: [
          say(
            "Press a house in [[Auction houses]] to open its board. Press a card to open the task.",
            "اضغط دارًا في [[دور المزادات]] لفتح لوحتها. اضغط بطاقة لفتح المهمة.",
          ),
          say(
            "Cards move as the work goes on. Only the person doing the work drags one.",
            "تنتقل البطاقات مع تقدّم العمل، ولا يسحبها إلا من ينفّذ المهمة.",
          ),
          say(
            "A long column shows its first cards. [[See more]] under them opens all of it, as cards or as a list you can search, filter and sort.",
            "يعرض العمود الطويل أول بطاقاته. اضغط [[عرض المزيد]] تحتها لفتح كل ما فيه، بطاقات أو قائمة تبحث فيها وتصفّيها وترتّبها.",
          ),
          say(
            "[[Waiting for a choice]] and [[Came back to you]] mark cards that need you.",
            "[[بانتظار الاختيار]] و[[عادت إليك]] تدلان على بطاقات تحتاج إليك.",
          ),
        ],
      },
      {
        kind: "facts",
        title: say("Who runs a house", "من يدير الدار"),
        items: [
          say(
            "Admins open houses: press [[New house]], give it a name, [[Teams]] and [[Managers]], then press [[Create the house]].",
            "يفتح المسؤولون الدور: اضغط [[دار جديدة]]، وحدّد الاسم و[[الفرق]] و[[المديرون]]، ثم اضغط [[أنشئ الدار]].",
          ),
          say(
            "Managers are chosen from the employees. Leaders of the chosen teams are suggested first, and search finds anyone else.",
            "يُختار المديرون من الموظفين. يُقترح قادة الفرق المختارة أولًا، ويمكن العثور على غيرهم بالبحث.",
          ),
          say(
            "A manager without a dashboard account opens [[Manage houses]] from their own employee portal, or from Work in the tracker.",
            "المدير الذي ليس لديه حساب في لوحة التحكم يفتح [[إدارة الدور]] من بوابة الموظف الخاصة به، أو من العمل في المتتبّع.",
          ),
        ],
      },
    ],
  },
  {
    id: "publish",
    art: "scroll",
    title: say("Publish a task", "انشر مهمة"),
    lead: say(
      "On the board press [[New task]]. Only the title is always required.",
      "في اللوحة اضغط [[مهمة جديدة]]. العنوان وحده إلزامي دائمًا.",
    ),
    blocks: [
      {
        kind: "steps",
        items: [
          say(
            "Choose [[Publish for bids]] to get sealed bids, or [[Give to a person]] to set the person and points yourself.",
            "اختر [[انشرها للعروض]] لتصلك عروض مغلقة، أو [[أسندها لشخص]] لتحدد الشخص والنقاط بنفسك.",
          ),
          say(
            "For bids, set [[Minimum points]], [[Maximum points]], [[Auction length]] and [[Who may bid]].",
            "للعروض حدّد [[الحد الأدنى للنقاط]] و[[الحد الأقصى للنقاط]] و[[مدة المزاد]] و[[من يحق له التقديم]].",
          ),
          say(
            "Add the deadline, files, metrics or checklist you need. [[Bidders may propose another date]] makes the date negotiable.",
            "أضف ما تحتاج إليه من موعد وملفات ومقاييس وخطوات. خيار [[يمكن للمتقدمين اقتراح موعد آخر]] يجعل الموعد قابلًا للتفاوض.",
          ),
          say(
            "Check [[Who accepts the work]], then press [[Publish]] or [[Give the task]].",
            "راجع [[من يقبل العمل]]، ثم اضغط [[انشر المزاد]] أو [[أسند المهمة]].",
          ),
        ],
      },
      {
        kind: "facts",
        items: [
          say(
            "An auction runs for 24 hours, unless your house changes it.",
            "مدة المزاد 24 ساعة، ما لم تغيّر دارك ذلك.",
          ),
          say(
            "When you change a house rule here, choose [[This task only]] or [[House default]].",
            "عندما تغيّر هنا قاعدة من قواعد الدار، اختر [[هذه المهمة فقط]] أو [[إعداد الدار]].",
          ),
          say(
            "Nobody gives work to themselves. Another manager or an admin does it.",
            "لا يُسند أحد العمل إلى نفسه، بل يفعل ذلك مدير آخر أو مسؤول.",
          ),
        ],
      },
    ],
  },
  {
    id: "award",
    art: "gavel",
    title: say("Choose the winner", "اختر الفائز"),
    lead: say(
      "You decide. The lowest bid does not win by itself.",
      "القرار لك، ولا يفوز أقل عرض تلقائيًا.",
    ),
    blocks: [
      {
        kind: "steps",
        items: [
          say(
            "Open the task. Press [[Open the bids]], or [[Compare and choose]] once the auction has closed.",
            "افتح المهمة واضغط [[افتح العروض]]، أو [[قارن واختر]] بعد إغلاق المزاد.",
          ),
          say(
            "Compare the points, the date and the proposal of each person.",
            "قارن النقاط والموعد ونص العرض لكل شخص.",
          ),
          say(
            "Press [[Choose this bid]]. If it is not the lowest, write why, unless your house changes it.",
            "اضغط [[اختر هذا العرض]]. إذا لم يكن الأقل فاكتب السبب، ما لم تغيّر دارك ذلك.",
          ),
          say("Press [[Award the task]].", "اضغط [[أرسِ المهمة]]."),
        ],
      },
      {
        kind: "facts",
        items: [
          say(
            "The auction must close before you award. Inside the task you can [[Close now]], [[Add time]] or [[Cancel the auction]].",
            "يجب أن يُغلق المزاد قبل الترسية. داخل المهمة أزرار [[أغلق الآن]] و[[أضف وقتًا]] و[[ألغِ المزاد]].",
          ),
          say(
            "Nobody bid? [[Open again with more time]], or cancel and change the terms.",
            "لم يتقدم أحد؟ اضغط [[أعد فتحه بوقت إضافي]]، أو ألغِه وغيّر الشروط.",
          ),
          say(
            "If the house limits open tasks, choosing someone at the limit needs a reason or is not allowed.",
            "إذا وضعت الدار حدًا للمهام المفتوحة، فاختيار من بلغ الحد يحتاج إلى سبب أو لا يُسمح به.",
          ),
          say(
            "Where managers may bid, the bids stay closed to you until you press [[Read the bids]]. You can then no longer bid on that task.",
            "إذا كان التقديم مسموحًا للمديرين، تبقى العروض مغلقة أمامك حتى تضغط [[اقرأ العروض]]. بعدها لا يمكنك التقديم على تلك المهمة.",
          ),
        ],
      },
    ],
  },
  {
    id: "lots",
    art: "rail",
    title: say("Bulk and split tasks", "مهام الكميات والأجزاء"),
    lead: say(
      "[[Kind of task]] in the publish form decides how the work is divided. A house can turn these kinds off.",
      "[[نوع المهمة]] في نموذج النشر يحدد كيف يُقسَّم العمل. يمكن للدار إيقاف هذه الأنواع.",
    ),
    blocks: [
      {
        kind: "facts",
        items: [
          say(
            "[[Many of the same]]: set the quantity, what you count, the points for each one, and how many one person may take.",
            "[[كمية من الشيء نفسه]]: حدّد الكمية ووحدة العد ونقاط كل وحدة والكمية المسموحة للشخص.",
          ),
          say(
            "[[In parts]]: name each part and give it its own points and, if you like, its own date.",
            "[[على أجزاء]]: سمِّ كل جزء وحدّد نقاطه، وموعده إن أردت.",
          ),
        ],
      },
      {
        kind: "steps",
        title: say("Award them", "الترسية"),
        items: [
          say(
            "For a quantity, accept as many bids as you need. The cloth shows what is left.",
            "في الكميات اقبل ما تحتاج إليه من العروض. يعرض الشريط ما بقي.",
          ),
          say(
            "For parts, choose a bid for each part, or one bid for the [[Whole task]].",
            "في الأجزاء اختر عرضًا لكل جزء، أو عرضًا واحدًا لـ[[المهمة كاملة]].",
          ),
          say(
            "Decide about the rest: [[Put back in auction]], [[Assign to someone]] or [[Not needed]].",
            "قرّر بشأن المتبقي: [[أعده إلى المزاد]] أو [[أسنده إلى شخص]] أو [[لم يعد مطلوبًا]].",
          ),
        ],
      },
      {
        kind: "note",
        text: say(
          "Each quantity or part you award becomes its own card on the board. A split task won whole stays one card.",
          "كل كمية أو جزء ترسيه يصبح بطاقة مستقلة على اللوحة. أما المهمة التي فاز بها شخص واحد كاملة فتبقى بطاقة واحدة.",
        ),
      },
    ],
  },
  {
    id: "routines",
    art: "flag",
    title: say("Routine tasks", "المهام المتكررة"),
    lead: say(
      "Use a routine for work that comes back. Nothing repeats by itself: you publish each version.",
      "استخدم المهمة المتكررة لعمل يعود من جديد. لا شيء يتكرر تلقائيًا، فأنت من ينشر كل نسخة.",
    ),
    blocks: [
      {
        kind: "steps",
        items: [
          say(
            "Turn on [[Make this a routine task]] at the end of a new task. For a task that exists, open it and press [[Make it a routine]].",
            "فعّل [[اجعلها مهمة متكررة]] في نهاية المهمة الجديدة. وللمهمة الموجودة افتحها واضغط [[اجعلها متكررة]].",
          ),
          say(
            "When you need it again, open [[Routine tasks]] on the board and publish the next version.",
            "عندما تحتاج إليها من جديد افتح [[المهام المتكررة]] من اللوحة وانشر النسخة التالية.",
          ),
          say(
            "The form is filled in from the last version. Change what is different, then publish.",
            "يأتي النموذج معبأً من النسخة السابقة. غيّر المختلف ثم انشر.",
          ),
        ],
      },
      {
        kind: "facts",
        items: [
          say(
            "[[See results]] compares the versions. A version counts once it is accepted.",
            "[[اعرض النتائج]] يقارن بين النسخ. تُحسب النسخة بعد قبولها.",
          ),
          say(
            "If the last version is not finished, you get a warning. A house can stop you from publishing instead.",
            "إذا لم تكتمل النسخة الأخيرة فسيظهر لك تنبيه. ويمكن للدار منع النشر بدلًا من ذلك.",
          ),
          say(
            "[[Stop repeating this task]] ends new versions. The results stay, and you can start again.",
            "[[أوقف تكرار هذه المهمة]] يوقف النسخ الجديدة. تبقى النتائج ويمكنك الاستئناف لاحقًا.",
          ),
        ],
      },
    ],
  },
  {
    id: "requests",
    art: "envelope",
    title: say("Answer requests for work", "الرد على طلبات العمل"),
    lead: say(
      "Employees can ask to do a task without an auction. Their requests wait in [[Requests]].",
      "يمكن للموظفين طلب تنفيذ مهمة دون مزاد. تنتظر طلباتهم في [[الطلبات]].",
    ),
    blocks: [
      {
        kind: "steps",
        items: [
          say(
            "Open a request and read what is asked, the points and how many open tasks the person holds.",
            "افتح الطلب واقرأ المطلوب والنقاط وعدد المهام المفتوحة لدى الموظف.",
          ),
          say(
            "Press [[Agree as asked]] and the work can start at once.",
            "اضغط [[وافق كما هو]] ليبدأ العمل فورًا.",
          ),
          say(
            "Or press [[Change something]] to set the points, the dates, [[Who accepts the work]] or [[Rules for this task]].",
            "أو اضغط [[عدّل شيئًا]] لتحدد النقاط أو المواعيد أو [[من يقبل العمل]] أو [[قواعد هذه المهمة]].",
          ),
          say(
            "Or press [[Decline]] and write the reason. The employee sees it.",
            "أو اضغط [[ارفض]] واكتب السبب. يظهر السبب للموظف.",
          ),
        ],
      },
      {
        kind: "facts",
        items: [
          say(
            "If you change anything, the employee has to say yes before the work is theirs. A house can ask for that yes every time.",
            "إذا غيّرت أي شيء فلا يصبح العمل للموظف إلا بعد موافقته. ويمكن للدار طلب هذه الموافقة في كل مرة.",
          ),
          say(
            "The person who asked can never be one of the people who accept the work.",
            "لا يمكن أن يكون صاحب الطلب أحد من يقبلون العمل.",
          ),
          say(
            "Your own request is decided by another manager or an admin.",
            "طلبك أنت يقرر بشأنه مدير آخر أو أحد المسؤولين.",
          ),
          say(
            "Agreed work is on the board marked [[Requested]], and statistics count it under [[From requests]].",
            "يظهر العمل المتفق عليه على اللوحة بعلامة [[بطلب من الموظف]]، وتحسبه الإحصائيات ضمن [[من الطلبات]].",
          ),
        ],
      },
    ],
  },
  {
    id: "follow",
    art: "anvil",
    title: say("While the work is on", "أثناء تنفيذ العمل"),
    lead: say(
      "Open a card to see the files, steps, shares, comments and [[What happened so far]].",
      "افتح البطاقة لترى الملفات والخطوات والحصص والتعليقات و[[ما حدث حتى الآن]].",
    ),
    blocks: [
      {
        kind: "facts",
        items: [
          say(
            "[[Edit]] changes the task and [[Rules for this task]] its rules. Once someone holds the work, a new deadline, metrics or rules need a reason.",
            "[[تعديل]] يغيّر المهمة و[[قواعد هذه المهمة]] تغيّر قواعدها. بعد أن يستلم شخص العمل يحتاج تغيير الموعد أو المقاييس أو القواعد إلى سبب.",
          ),
          say(
            "[[Reassign]] gives the work to someone else and takes it off the first person's list.",
            "[[إعادة إسناد]] تنقل العمل إلى شخص آخر وتزيله من قائمة الأول.",
          ),
          say(
            "[[Change shares]] sets the helpers' shares yourself, with a reason. The new shares count at once.",
            "[[تعديل الحصص]] يتيح لك تحديد حصص المساعدين بنفسك مع كتابة السبب. تسري الحصص الجديدة فورًا.",
          ),
          say(
            "[[Archive]] takes the task off the board. Tracked time stays.",
            "[[أرشفة]] تزيل المهمة من اللوحة، ويبقى الوقت المسجّل.",
          ),
        ],
      },
      {
        kind: "note",
        text: say(
          "While an auction runs, and after work comes back until someone else has it, only managers read what you write under [[Comments]]. Tick [[Show to the person doing the work]] to let them read it.",
          "أثناء المزاد، وبعد عودة العمل وحتى يستلمه شخص آخر، يقرأ المديرون فقط ما تكتبه في [[التعليقات]]. حدّد [[أظهره لمن ينفّذ العمل]] ليقرأه من ينفّذه.",
        ),
      },
    ],
  },
  {
    id: "accept",
    art: "lens",
    title: say("Accept the work", "اقبل العمل"),
    lead: say(
      "Work that waits for you is in [[Work to review]]. A house manager is always the last to accept.",
      "العمل الذي ينتظرك موجود في [[أعمال للمراجعة]]. مدير الدار هو آخر من يقبل دائمًا.",
    ),
    blocks: [
      {
        kind: "steps",
        items: [
          say(
            "Choose the work and read [[What was handed in]]. You also see the time and screenshots of the task, unless your house changes it.",
            "اختر العمل واقرأ [[ما تم تسليمه]]. يظهر لك أيضًا وقت المهمة ولقطاتها، ما لم تغيّر دارك ذلك.",
          ),
          say(
            "If something is wrong, press [[Open a ticket]]. The work goes back to the person.",
            "إذا وجدت خطأ فاضغط [[افتح تذكرة]]. يعود العمل إلى من نفّذه.",
          ),
          say(
            "When it is solved, press [[Close ticket]]. If not, press [[Still broken]].",
            "عند حلها اضغط [[أغلق التذكرة]]، وإلا فاضغط [[لم تُحل بعد]].",
          ),
          say(
            "At the last step you may add a [[Bonus]], up to 20% and with a reason, unless your house changes it.",
            "في الخطوة الأخيرة يمكنك إضافة [[المكافأة]] حتى 20% مع ذكر السبب، ما لم تغيّر دارك ذلك.",
          ),
          say(
            "Accept. The points are posted at once and divided by the shares.",
            "اقبل العمل. تُضاف النقاط فورًا وتُقسَّم حسب الحصص.",
          ),
        ],
      },
      {
        kind: "facts",
        items: [
          say(
            "The work can be accepted only when every ticket is closed and it is handed in again.",
            "لا يُقبل العمل إلا بعد إغلاق كل التذاكر وإعادة تسليمه.",
          ),
          say(
            "If someone before you cannot answer, open the task and press [[Skip this step]]. Write why.",
            "إذا تعذّر الرد من شخص قبلك فافتح المهمة واضغط [[تخطَّ هذه الخطوة]] واكتب السبب.",
          ),
          say(
            "You cannot accept work you did or helped with.",
            "لا يمكنك قبول عمل نفّذته أو ساعدت فيه.",
          ),
        ],
      },
    ],
  },
  {
    id: "takeback",
    art: "torn",
    title: say("Take work back", "استرجع العمل"),
    lead: say(
      "Use this when the person is not going to finish.",
      "استخدم ذلك عندما لن يُكمل الشخص العمل.",
    ),
    blocks: [
      {
        kind: "steps",
        items: [
          say(
            "Open the task and press [[Take the work back]]. Write why, unless your house changes it. The person reads it.",
            "افتح المهمة واضغط [[استرجع العمل]]. اكتب السبب، ما لم تغيّر دارك ذلك. سيقرؤه الشخص.",
          ),
          say(
            "Open the card marked [[Came back to you]] to see who had the work and who bid before.",
            "افتح البطاقة التي عليها [[عادت إليك]] لترى من كان لديه العمل ومن سبق أن قدّم.",
          ),
          say(
            "Use [[Give it to someone who bid before]], [[Give it to someone]] or [[Put it back in auction]].",
            "استخدم [[امنحه لمن سبق أن قدّم]] أو [[امنحه لأحد الأعضاء]] أو [[أعدها إلى المزاد]].",
          ),
        ],
      },
      {
        kind: "facts",
        items: [
          say(
            "Nobody gets points for work you take back, helpers included.",
            "لا يحصل أحد على نقاط عن العمل المسترجع، ومنهم المساعدون.",
          ),
          say("Files, comments and tracked time stay.", "تبقى الملفات والتعليقات والوقت المسجّل."),
          say(
            "It gives no strike. That is a separate decision.",
            "لا يُعطى إنذار بسبب ذلك، فهذا قرار منفصل.",
          ),
        ],
      },
    ],
  },
  {
    id: "strikes",
    art: "wax",
    title: say("Strikes and bans", "الإنذارات والحظر"),
    lead: say(
      "Only a person gives a strike. A missed deadline never does.",
      "لا يُعطى الإنذار إلا بقرار من شخص، ولا يعطيه فوات الموعد أبدًا.",
    ),
    blocks: [
      {
        kind: "steps",
        items: [
          say(
            "On [[Strikes]], or inside a task, press [[Give a strike]].",
            "في [[الإنذارات]] أو داخل المهمة اضغط [[أعطِ إنذارًا]].",
          ),
          say(
            "Choose the person and write [[What happened]]. They read exactly this.",
            "اختر الشخص واكتب [[ما الذي حدث]]. سيقرأ النص كما هو.",
          ),
          say(
            "The seal shows where this strike leaves them. Then press [[Give the strike]].",
            "يوضح الختم أثر هذا الإنذار. بعدها اضغط [[أعطِ الإنذار]].",
          ),
        ],
      },
      {
        kind: "facts",
        items: [
          say(
            "Strikes from every house count together. At three a person cannot bid in any house, unless the company sets another number.",
            "تُجمع الإنذارات من كل الدور. عند ثلاثة لا يستطيع الشخص التقديم في أي دار، ما لم تحدد الشركة رقمًا آخر.",
          ),
          say(
            "Only an admin can press [[Lift the ban]], which starts the person again from zero, or [[Cancel this strike]].",
            "المسؤول وحده يستخدم [[ارفع الحظر]]، فيبدأ الشخص من الصفر، أو [[ألغِ هذا الإنذار]].",
          ),
          say(
            "A banned person finishes the work they hold. You can still give them work directly.",
            "يُكمل الشخص المحظور العمل الذي لديه، وما زال بإمكانك إسناد العمل إليه مباشرة.",
          ),
          say(
            "Bids sent before a ban are set aside until it is lifted, unless the company changes it.",
            "العروض المرسلة قبل الحظر توضع جانبًا حتى رفعه، ما لم تغيّر الشركة ذلك.",
          ),
        ],
      },
    ],
  },
  {
    id: "results",
    art: "laurel",
    title: say("Leaderboard and statistics", "الصدارة والإحصائيات"),
    lead: say(
      "Both pages work for one house or for [[All houses]], by month or for [[All time]].",
      "تعمل الصفحتان لدار واحدة أو لـ[[كل الدور]]، حسب الشهر أو عبر [[كل الأوقات]].",
    ),
    blocks: [
      {
        kind: "facts",
        items: [
          say(
            "The [[Leaderboard]] ranks people by the points posted for them.",
            "[[لوحة الصدارة]] ترتّب الأشخاص حسب النقاط المضافة لهم.",
          ),
          say(
            "[[Statistics]] sorts everyone against the average: [[Ahead]], [[On track]] or [[Behind]].",
            "[[الإحصائيات]] تصنّف الجميع مقارنة بالمتوسط: [[متقدمون]] أو [[في المسار]] أو [[متأخرون]].",
          ),
          say(
            "[[All measures]] adds bids, on-time work, returns, tickets, strikes and time, so points are not read alone.",
            "[[كل المقاييس]] تضيف العروض والتسليم في الموعد والإعادة والتذاكر والإنذارات والوقت، حتى لا تُقرأ النقاط وحدها.",
          ),
          say("[[Export CSV]] saves the table as a file.", "[[تصدير CSV]] يحفظ الجدول في ملف."),
          say(
            "Employees see the leaderboard and their own statistics, unless your house changes it.",
            "يرى الموظفون لوحة الصدارة وإحصائياتهم الخاصة، ما لم تغيّر دارك ذلك.",
          ),
        ],
      },
      {
        kind: "note",
        text: say(
          "Points are recognition only. They never change attendance, hours or pay.",
          "النقاط تقدير فقط، ولا تؤثر في الحضور أو الساعات أو الراتب.",
        ),
      },
    ],
  },
  {
    id: "settings",
    art: "keys",
    title: say("Settings", "الإعدادات"),
    lead: say(
      "Rules have three levels: company, house and task. The one closest to the task wins.",
      "للقواعد ثلاثة مستويات: الشركة والدار والمهمة. والأقرب إلى المهمة هو الذي يسري.",
    ),
    blocks: [
      {
        kind: "steps",
        items: [
          say("Press [[Settings]] on the board of the house.", "اضغط [[الإعدادات]] في لوحة الدار."),
          say(
            "Choose a section, or type in [[Find a setting]].",
            "اختر قسمًا، أو اكتب في [[ابحث عن إعداد]].",
          ),
          say(
            "Change what you need, then press [[Save changes]].",
            "غيّر ما تحتاج إليه، ثم اضغط [[احفظ التغييرات]].",
          ),
        ],
      },
      {
        kind: "facts",
        items: [
          say(
            "A rule your house has not set follows the company. Each rule says where its value comes from.",
            "القاعدة التي لم تحددها دارك تتبع الشركة. توضح كل قاعدة مصدر قيمتها.",
          ),
          say(
            "[[Board columns]] names and orders the columns. [[Notifications]] decides who is told about each event.",
            "[[أعمدة اللوحة]] تسمّي الأعمدة وترتّبها. [[الإشعارات]] تحدد من يصله خبر كل حدث.",
          ),
          say(
            "[[Recent changes]] shows who changed a rule, and when.",
            "[[آخر التغييرات]] تعرض من غيّر القاعدة ومتى.",
          ),
          say(
            "Under [[Accounts]] admins say which employee each dashboard account belongs to. Without that, the app cannot tell when a manager is bidding on their own task.",
            "في [[الحسابات]] يحدد المسؤولون صاحب كل حساب في لوحة التحكم. ومن دون ذلك لا يعرف النظام متى يقدّم المدير عرضًا على مهمة يديرها.",
          ),
          say(
            "Only admins change the company rules, [[Team crests]] and [[Houses]]. Only the company sets the number of strikes for a ban.",
            "المسؤولون وحدهم يغيّرون قواعد الشركة و[[شارات الفرق]] و[[الدور]]. والشركة وحدها تحدد عدد الإنذارات المؤدي إلى الحظر.",
          ),
        ],
      },
    ],
  },
];
