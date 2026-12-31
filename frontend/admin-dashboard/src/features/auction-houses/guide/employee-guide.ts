/** The guide for the people who bid and do the work. Rules a house can change say so. */
import { say, type Chapter, type EmployeeChapterId } from "./content.ts";

export const EMPLOYEE_GUIDE: Chapter<EmployeeChapterId>[] = [
  {
    id: "start",
    art: "banners",
    title: say("How it works", "كيف تسير الأمور"),
    lead: say(
      "An auction house is where your teams get tasks for points. You offer to do a task for a number of points, a manager chooses, and the winner does the work.",
      "دار المزادات هي المكان الذي تستلم فيه فرقك المهام مقابل نقاط. تعرض تنفيذ المهمة مقابل عدد من النقاط، ويختار المدير، ثم ينفّذ الفائز العمل.",
    ),
    blocks: [
      { kind: "path" },
      {
        kind: "facts",
        title: say("Where things are", "أين تجد كل شيء"),
        items: [
          say("[[My work]] has the tasks you hold now.", "[[أعمالي]] فيها المهام التي لديك الآن."),
          say(
            "[[Auctions]] has the tasks you can bid on.",
            "[[المزادات]] فيها المهام التي يمكنك التقديم عليها.",
          ),
          say(
            "[[To review]] appears when someone's work waits for you to check it.",
            "[[للمراجعة]] يظهر عندما ينتظر عمل شخص آخر مراجعتك.",
          ),
          say(
            "[[Leaderboard]] and [[My statistics]] show results, unless your house closes them.",
            "[[لوحة الصدارة]] و[[إحصائياتي]] تعرضان النتائج، ما لم تغلقهما دارك.",
          ),
        ],
      },
    ],
  },
  {
    id: "find",
    art: "gavel",
    title: say("Find an auction", "ابحث عن مزاد"),
    lead: say(
      "Open [[Auctions]]. The one that closes soonest comes first.",
      "افتح [[المزادات]]. الأقرب إغلاقًا يظهر أولًا.",
    ),
    blocks: [
      {
        kind: "steps",
        items: [
          say(
            "If you are in several houses, press a crest to see one house, or [[All]] for every house.",
            "إذا كنت في أكثر من دار، اضغط شارة لعرض دار واحدة، أو [[الكل]] لعرض كل الدور.",
          ),
          say(
            "Read the card: the points, the deadline and the time left.",
            "اقرأ البطاقة: النقاط وموعد التسليم والوقت المتبقي.",
          ),
          say(
            "Press [[Prepare a bid]] to read the whole task and write your bid.",
            "اضغط [[تجهيز العرض]] لقراءة المهمة كاملة وكتابة عرضك.",
          ),
        ],
      },
      {
        kind: "facts",
        items: [
          say(
            "The envelopes show how many people bid, never who. A house can hide the number too.",
            "تعرض المظاريف عدد المتقدمين دون أسمائهم. ويمكن للدار إخفاء العدد أيضًا.",
          ),
          say(
            "After an auction closes, only people who bid can open it. Yours are under [[Your past bids]].",
            "بعد إغلاق المزاد لا يفتحه إلا من قدّم فيه. تجد مزاداتك في [[عروضك السابقة]].",
          ),
        ],
      },
    ],
  },
  {
    id: "bid",
    art: "envelope",
    title: say("Send a sealed bid", "أرسل عرضًا مغلقًا"),
    lead: say(
      "Your bid is sealed. Other people who bid never see it. Only the house managers and company admins can open it.",
      "عرضك مغلق ولا يراه المتقدمون الآخرون أبدًا. لا يفتحه إلا إدارة الدار وإدارة الشركة.",
    ),
    blocks: [
      {
        kind: "steps",
        items: [
          say(
            "Set your points under [[I will do it for]]. The form shows the lowest and highest, if the task has limits.",
            "حدّد نقاطك في [[أنفّذها مقابل]]. يعرض النموذج الأدنى والأقصى إذا كانت للمهمة حدود.",
          ),
          say(
            "If the date can change, you may propose another one and explain it in [[Why this date]].",
            "إذا كان الموعد قابلًا للتفاوض، يمكنك اقتراح غيره وتوضيح السبب في [[سبب هذا الموعد]].",
          ),
          say(
            "Tell the manager [[Why you]]. You can add a link and files, unless your house changes the form.",
            "أخبر المدير [[لماذا أنت]]. يمكنك إضافة رابط وملفات، ما لم تغيّر دارك النموذج.",
          ),
          say(
            "Press [[Review my bid]], check everything, then seal it.",
            "اضغط [[مراجعة العرض]] وراجع كل شيء، ثم أغلق عرضك.",
          ),
        ],
      },
      {
        kind: "note",
        text: say(
          "You have one bid on a task. Once sealed, it cannot be changed. [[Withdraw]] takes it back, unless your house turns that off, but you can never bid on that task again.",
          "لك عرض واحد على المهمة، ولا يمكن تعديله بعد إغلاقه. زر [[سحب العرض]] يسحبه، ما لم توقف دارك ذلك، لكن لن يمكنك التقديم على هذه المهمة مرة أخرى.",
        ),
      },
      {
        kind: "facts",
        title: say("After it closes", "بعد الإغلاق"),
        items: [
          say(
            "The manager chooses. The lowest bid does not win by itself.",
            "المدير هو من يختار، ولا يفوز أقل عرض تلقائيًا.",
          ),
          say(
            "Open the auction again to see the result. If you won, press [[Open the work]].",
            "افتح المزاد من جديد لترى النتيجة. إذا فزت فاضغط [[فتح المهمة في أعمالي]].",
          ),
          say(
            "A bid you did not finish is kept on this device.",
            "العرض الذي لم تكمله يبقى محفوظًا على هذا الجهاز.",
          ),
        ],
      },
    ],
  },
  {
    id: "lots",
    art: "scroll",
    title: say("Bid on a quantity or parts", "قدّم على كمية أو أجزاء"),
    lead: say(
      "Some tasks are many of the same thing, such as 300 photos. Others are cut into parts. You still send one sealed bid.",
      "بعض المهام كمية من الشيء نفسه، مثل 300 صورة، وبعضها مقسّم إلى أجزاء. وفي الحالتين ترسل عرضًا مغلقًا واحدًا.",
    ),
    blocks: [
      {
        kind: "steps",
        title: say("A quantity", "على كمية"),
        items: [
          say(
            "Choose how many you want, then the [[Points for each one]]. The total is under them.",
            "اختر العدد الذي تريده، ثم [[النقاط لكل وحدة]]. يظهر الإجمالي تحتهما.",
          ),
          say(
            "If the form asks, say if you accept fewer: [[If fewer are left, I'll take what remains at the same points each]].",
            "إذا سألك النموذج فوضّح هل تقبل عددًا أقل: [[إن بقي عدد أقل، آخذ المتبقي بالنقاط نفسها لكل وحدة]].",
          ),
          say("Press [[Review and seal]].", "اضغط [[مراجعة العرض وإغلاقه]]."),
        ],
      },
      {
        kind: "steps",
        title: say("Parts", "على أجزاء"),
        items: [
          say(
            "Press each part you want and set its points. Each part is decided separately, so you may win some and not others.",
            "اضغط كل جزء تريده وحدّد نقاطه. يُحسم كل جزء على حدة، فقد تفوز ببعضها دون غيرها.",
          ),
          say(
            "Or choose [[The whole task]], where the house allows it, and give one total. You win every part or none.",
            "أو اختر [[المهمة كاملة]]، إذا سمحت الدار، وحدّد إجماليًا واحدًا. تفوز بكل الأجزاء أو لا شيء.",
          ),
          say("Press [[Review and seal]].", "اضغط [[مراجعة العرض وإغلاقه]]."),
        ],
      },
      {
        kind: "note",
        text: say("What you win appears in [[My work]].", "ما تفوز به يظهر في [[أعمالي]]."),
      },
    ],
  },
  {
    id: "work",
    art: "anvil",
    title: say("Do the work", "نفّذ العمل"),
    lead: say(
      "Tasks you win, and tasks a manager gives you, are in [[My work]]. Press a card to open it.",
      "المهام التي تفوز بها والتي يسندها إليك مدير موجودة في [[أعمالي]]. اضغط البطاقة لفتحها.",
    ),
    blocks: [
      {
        kind: "steps",
        items: [
          say(
            "Press [[Start work]]. You can also choose one house and drag the card to the next column.",
            "اضغط [[ابدأ العمل]]. يمكنك أيضًا اختيار دار واحدة وسحب البطاقة إلى العمود التالي.",
          ),
          say(
            "A long column shows its first tasks. Press [[See more]] under them for all of it, as cards or as a list you can search, filter and sort.",
            "يعرض العمود الطويل أول مهامه. اضغط [[عرض المزيد]] تحتها لترى كل ما فيه، بطاقات أو قائمة تبحث فيها وتصفّيها وترتّبها.",
          ),
          say(
            "Press [[Working on this now]] to link your time to the task. Your tracker has to be running.",
            "اضغط [[أعمل على هذا الآن]] لربط وقتك بالمهمة. يجب أن يكون المتتبّع يعمل.",
          ),
          say(
            "Tick the steps in the [[Checklist]] as you finish them.",
            "علّم الخطوات في [[قائمة الخطوات]] كلما أنهيت واحدة.",
          ),
        ],
      },
      {
        kind: "facts",
        items: [
          say(
            "If something stops you, press [[Report a block]] and write why, unless your house leaves that to managers.",
            "إذا أوقفك شيء فاضغط [[أبلِغ عن عائق]] واكتب السبب، ما لم تترك دارك ذلك للمديرين.",
          ),
          say(
            "Ask questions under [[Comments]], then press [[Send comment]].",
            "اطرح أسئلتك في [[التعليقات]] ثم اضغط [[أرسل التعليق]].",
          ),
          say(
            "Choose [[No task]] when you do something else. Your time is still counted.",
            "اختر [[دون مهمة]] عندما تعمل على شيء آخر. يُحتسب وقتك في كل الأحوال.",
          ),
        ],
      },
    ],
  },
  {
    id: "helpers",
    art: "rail",
    title: say("Helpers and shares", "المساعدون والحصص"),
    lead: say(
      "You can share a task you hold, and its points, with people in the same house, unless your house changes it.",
      "يمكنك أن تشارك مهمة لديك ونقاطها مع أشخاص من الدار نفسها، ما لم تغيّر دارك ذلك.",
    ),
    blocks: [
      {
        kind: "steps",
        title: say("Ask for help", "اطلب المساعدة"),
        items: [
          say(
            "Open the task and press [[Share this work]].",
            "افتح المهمة واضغط [[شارك هذا العمل]].",
          ),
          say(
            "Choose people under [[Add a helper]]. Set each share and, if you like, what they will do.",
            "اختر الأشخاص من [[أضف مساعدًا]]. حدّد حصة كل شخص، واكتب المطلوب منه إن أردت.",
          ),
          say(
            "Press [[Send the offer]]. Helpers answer before they start, unless your house changes it.",
            "اضغط [[أرسل العرض]]. يرد المساعدون قبل أن يبدؤوا، ما لم تغيّر دارك ذلك.",
          ),
        ],
      },
      {
        kind: "steps",
        title: say("When someone asks you", "عندما يُطلب منك"),
        items: [
          say(
            "Press [[See the offer]] at the top of [[My work]].",
            "اضغط [[افتح العرض]] أعلى [[أعمالي]].",
          ),
          say(
            "Check the share and its points, then press [[Accept the share]] or [[Decline]].",
            "راجع الحصة ونقاطها، ثم اضغط [[اقبل الحصة]] أو [[ارفض]].",
          ),
        ],
      },
      {
        kind: "facts",
        items: [
          say(
            "The person who holds the task keeps at least 10%, unless your house changes it.",
            "يحتفظ صاحب المهمة بنسبة 10% على الأقل، ما لم تغيّر دارك ذلك.",
          ),
          say(
            "Every share must be accepted or taken back before the work is handed in. After that only a manager can change shares.",
            "يجب قبول كل حصة أو سحبها قبل تسليم العمل. بعد ذلك لا يغيّر الحصص إلا مدير.",
          ),
          say(
            "Helpers see the task in their own work. Only its holder hands it in.",
            "تظهر المهمة للمساعدين ضمن أعمالهم، ولا يسلّمها إلا صاحبها.",
          ),
        ],
      },
    ],
  },
  {
    id: "requests",
    art: "envelope",
    title: say("Ask for work yourself", "اطلب عملًا بنفسك"),
    lead: say(
      "For work you were told about directly, or work that cannot wait for an auction. A manager of the house answers.",
      "للعمل الذي كُلّفت به مباشرة أو الذي لا يحتمل انتظار مزاد. يرد عليك أحد مديري الدار.",
    ),
    blocks: [
      {
        kind: "steps",
        items: [
          say(
            "In [[My work]] press [[Ask to do a task]]. If you are in several houses, choose the one the work belongs to.",
            "في [[أعمالي]] اضغط [[اطلب تنفيذ مهمة]]. إذا كنت في أكثر من دار، اختر الدار التي يتبعها العمل.",
          ),
          say(
            "Write the title. Add the deadline, files and [[Points you ask for]] if you want, then press [[Send the request]].",
            "اكتب العنوان. أضف الموعد والملفات و[[النقاط التي تطلبها]] إن أردت، ثم اضغط [[أرسل الطلب]].",
          ),
          say(
            "Follow the answer in [[My requests]]. If the manager changed something, press [[Accept the changes]] or [[Say no]].",
            "تابع الرد في [[طلباتي]]. إذا غيّر المدير شيئًا، اضغط [[اقبل التغييرات]] أو [[ارفض]].",
          ),
        ],
      },
      {
        kind: "facts",
        items: [
          say(
            "If the work is urgent, choose it in [[Working on this now]] while you wait, unless your house turned that off.",
            "إذا كان العمل عاجلًا، اختره في [[أعمل على هذا الآن]] أثناء الانتظار، ما لم توقف دارك ذلك.",
          ),
          say(
            "There are no points until the request is agreed. After that they are posted when the work is accepted, as on any task.",
            "لا نقاط قبل الاتفاق على الطلب. بعد ذلك تُسجَّل عند قبول العمل كأي مهمة.",
          ),
          say(
            "If it is declined, you see the reason and your time stays in your hours without a task.",
            "إذا رُفض الطلب فسترى السبب، ويبقى وقتك ضمن ساعاتك دون مهمة.",
          ),
          say(
            "While it waits you can press [[Take the request back]].",
            "أثناء الانتظار يمكنك الضغط على [[اسحب الطلب]].",
          ),
        ],
      },
    ],
  },
  {
    id: "handin",
    art: "flag",
    title: say("Hand in the work", "سلّم العمل"),
    lead: say(
      "When you finish, send the work to the people who check it.",
      "عندما تنتهي، أرسل العمل إلى من يراجعه.",
    ),
    blocks: [
      {
        kind: "steps",
        items: [
          say("Open the task and press [[Hand in the work]].", "افتح المهمة واضغط [[سلّم العمل]]."),
          say(
            "Write [[What you did]], attach a file, or both. One of them is needed, unless your house changes it.",
            "اكتب [[ما أُنجز]] أو أرفق ملفًا أو كليهما. يلزم أحدهما، ما لم تغيّر دارك ذلك.",
          ),
          say(
            "Press [[Hand in the work]] under the form to send it.",
            "اضغط [[سلّم العمل]] أسفل النموذج لإرساله.",
          ),
        ],
      },
      {
        kind: "facts",
        items: [
          say(
            "If something is in the way, the form lists it under [[Before you can hand it in]].",
            "إذا بقي ما يمنع التسليم فسيعرضه النموذج تحت [[قبل التسليم]].",
          ),
          say(
            "Each person accepts in turn. A house manager is always last.",
            "يقبل كل شخص في دوره، ومدير الدار هو الأخير دائمًا.",
          ),
          say("Points are added after the last person accepts.", "تُضاف النقاط بعد قبول آخر شخص."),
        ],
      },
    ],
  },
  {
    id: "tickets",
    art: "ticket",
    title: say("Tickets", "التذاكر"),
    lead: say(
      "A ticket names one thing to fix. When someone opens one, the work comes back to you.",
      "التذكرة تحدد شيئًا واحدًا يحتاج إلى إصلاح. عندما يفتح أحدهم تذكرة يعود العمل إليك.",
    ),
    blocks: [
      {
        kind: "steps",
        items: [
          say(
            "Open the task and read each ticket under [[Tickets]].",
            "افتح المهمة واقرأ كل تذكرة في [[التذاكر]].",
          ),
          say(
            "Fix the problem, say what you changed in [[Your reply]], and press [[Mark fixed]].",
            "أصلح المشكلة، واكتب ما غيّرته في [[ردك]]، ثم اضغط [[حدّدها كمُصلَحة]].",
          ),
          say(
            "When every ticket is marked fixed, press [[Hand in again]].",
            "عندما تحدّد كل التذاكر كمُصلَحة، اضغط [[أعد التسليم]].",
          ),
        ],
      },
      {
        kind: "facts",
        items: [
          say(
            "The person who opened a ticket closes it. If the problem is still there, they open it again.",
            "يغلق التذكرة من فتحها. وإذا بقيت المشكلة فسيعيد فتحها.",
          ),
          say("Some houses do not use tickets.", "بعض الدور لا تستخدم التذاكر."),
        ],
      },
    ],
  },
  {
    id: "points",
    art: "coins",
    title: say("Points and results", "النقاط والنتائج"),
    lead: say(
      "You get points when your finished work is accepted. Helpers get their share at the same moment.",
      "تحصل على النقاط عند قبول عملك المكتمل، ويحصل المساعدون على حصصهم في اللحظة نفسها.",
    ),
    blocks: [
      {
        kind: "facts",
        items: [
          say(
            "[[My points]] shows your balance, this month, your best month and the [[Points history]].",
            "[[نقاطي]] تعرض رصيدك وهذا الشهر وأفضل شهر و[[سجل النقاط]].",
          ),
          say(
            "[[Waiting for acceptance]] is work you handed in that is not accepted yet.",
            "[[بانتظار القبول]] هو عمل سلّمته ولم يُقبل بعد.",
          ),
          say(
            "The last person to accept may add a bonus, where the house allows it.",
            "يمكن لآخر من يقبل العمل إضافة مكافأة، إذا سمحت الدار.",
          ),
          say(
            "The [[Leaderboard]] ranks people by month or for [[All time]].",
            "[[لوحة الصدارة]] ترتّب الأشخاص حسب الشهر أو عبر [[كل الأوقات]].",
          ),
          say(
            "[[My statistics]] compares you with the average. It can stay hidden while fewer than three people have points.",
            "[[إحصائياتي]] تقارنك بالمتوسط. قد يبقى المتوسط مخفيًا ما دام أقل من ثلاثة أشخاص لديهم نقاط.",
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
    id: "strikes",
    art: "wax",
    title: say("Strikes and bans", "الإنذارات والحظر"),
    lead: say(
      "A manager or an admin gives a strike by hand. Nothing gives one by itself, not even a missed deadline.",
      "يعطي المدير أو المسؤول الإنذار يدويًا. لا يُعطى أي إنذار تلقائيًا، حتى عند فوات الموعد.",
    ),
    blocks: [
      {
        kind: "facts",
        items: [
          say(
            "Strikes from every house count together. At three you cannot bid in any house, unless your company sets another number.",
            "تُجمع الإنذارات من كل الدور. عند ثلاثة لا يمكنك التقديم في أي دار، ما لم تحدد الشركة رقمًا آخر.",
          ),
          say(
            "If you have any, they are in [[My points]]. Press [[Read the reasons]] to see what each one was for.",
            "إذا كان لديك إنذارات فستجدها في [[نقاطي]]. اضغط [[قراءة الأسباب]] لترى سبب كل إنذار.",
          ),
          say(
            "A ban stops only bidding. Finish the work you hold as usual.",
            "الحظر يوقف التقديم فقط. أكمل العمل الذي لديك كالمعتاد.",
          ),
          say(
            "Only an admin can lift a ban. Your strikes then start again from zero.",
            "لا يرفع الحظر إلا مسؤول، وعندها تبدأ إنذاراتك من الصفر.",
          ),
        ],
      },
      {
        kind: "note",
        text: say(
          "A manager can take work back when it is not going to be finished. You get no points for it, but it is not a strike.",
          "يمكن للمدير استرجاع عمل لن يكتمل. لا تحصل على نقاط عنه، لكنه ليس إنذارًا.",
        ),
      },
    ],
  },
  {
    id: "review",
    art: "lens",
    title: say("Check someone's work", "راجع عمل شخص آخر"),
    lead: say(
      "[[To review]] appears once work waits for you to accept it.",
      "يظهر [[للمراجعة]] عندما ينتظر عمل قبولك.",
    ),
    blocks: [
      {
        kind: "steps",
        items: [
          say(
            "Choose the work. Compare [[What was handed in]] with [[What was asked]].",
            "اختر العمل، وقارن [[ما تم تسليمه]] مع [[المطلوب]].",
          ),
          say(
            "If something is wrong, press [[Open a ticket]] and say what to change. Open one ticket for each problem.",
            "إذا وجدت خطأ فاضغط [[افتح تذكرة]] واكتب المطلوب تعديله. افتح تذكرة لكل مشكلة.",
          ),
          say(
            "When it is solved, press [[Close ticket]]. If not, press [[Still broken]].",
            "عند حلها اضغط [[أغلق التذكرة]]، وإلا فاضغط [[لم تُحل بعد]].",
          ),
          say(
            "After the work is handed in again and your tickets are closed, press [[Accept and pass on]].",
            "بعد إعادة تسليم العمل وإغلاق تذاكرك اضغط [[اقبل ومرّر العمل]].",
          ),
        ],
      },
      {
        kind: "note",
        text: say(
          "Nobody accepts work they did or helped with.",
          "لا يقبل أحد عملًا نفّذه أو ساعد فيه.",
        ),
      },
    ],
  },
];
