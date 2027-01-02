"""English and Arabic words of the detailed part of the monthly report (spec 024, phase 8)."""

DETAIL_LABELS = {
    "en": {
        "people_title": "Monthly questionnaire report with names",
        "people_footer": (
            "Strictly confidential. HR and General Admin only. It names people and their scores: "
            "do not forward it."
        ),
        "hidden_mark": "few",
        "hidden_note": (
            "Few: not shown, because the figure could point to one person. The report with names "
            "has it."
        ),
        "people_row": "People",
        "people_done": "Answered all",
        "people_part": "Part-way",
        "people_none": "Not started",
        "people_never": "Given none",
        "people_note": (
            "People are the active staff of today. Given none: no questionnaire was open for them "
            "this month."
        ),
        "questionnaires": "Questionnaires",
        "summary": "Main findings",
        "low_good": "{topic} (low is good)",
        "no_team_people": "the people without a team",
        "strongest": "Strongest topics",
        "weakest": "Weakest topics",
        "summary_note": (
            "Topics where a score has a good and a bad side, best and worst first for the company."
        ),
        "ai_title": "Summary written by AI",
        "ai_note": (
            "Written from averages and counts only, without names. Tests marked as never sent to "
            "the AI are not in it. Check it against the figures."
        ),
        "ai_stale": "Some figures changed after this text was written.",
        "ai_missing": (
            "No AI summary in this language was made for this month. HR can ask for one on the "
            "insights page."
        ),
        "ai_changes": "What changed",
        "ai_stands": "What stands out",
        "ai_watch": "What to watch",
        "figures": "All figures",
        "figures_note": (
            "Every questionnaire of the month. Median: half of the people are under it. Low and "
            "high: people at 5 or under and at 8 or over on a 1 to 10 scale."
        ),
        "median": "Median",
        "lowest": "Lowest",
        "highest": "Highest",
        "low_n": "Low",
        "high_n": "High",
        "group_company": "About the company",
        "group_checkin": "Check-ins",
        "group_profile": "About the person",
        "person_teams": "Check-ins and profiles by team",
        "team_reading": "Each team in short",
        "team_reading_note": (
            "Strongest and weakest topic of each team, and where it is furthest behind the company."
        ),
        "team": "Team",
        "team_best": "Strongest",
        "team_worst": "Weakest",
        "team_gap": "Furthest behind the company",
        "versus": "{topic} {mean} (company {company})",
        "with_mean": "{topic} {mean}",
        "questions": "Questions",
        "questions_note": (
            "The questions with the highest and lowest averages in each questionnaire. ↺ A "
            "question worded the other way round: its answers are turned round, as in the score."
        ),
        "questions_high": "Highest averages",
        "questions_low": "Lowest averages",
        "questions_all": "All questions",
        "related": "Topics that move together",
        "related_note": (
            "People who score high on one also tend to score high (together) or low (opposite) on "
            "the other. This does not show that one causes the other. At least {n} people have "
            "both scores."
        ),
        "no_related": "No two topics of different questionnaires move clearly together.",
        "together": "Together",
        "opposite": "Opposite",
        "strength": "Strength",
        "people_n": "People",
        "quality": "How far to trust the figures",
        "q_flagged": (
            "{n} of {total} answered questionnaires need checking, from {people} people: {fast} "
            "answered too fast, {same} with the same answer throughout."
        ),
        "q_none": "None of the {total} answered questionnaires looks rushed or repeated.",
        "q_na": "“Does not apply” was chosen {n} times. It is left out of every average.",
        "q_named": (
            "The questionnaires are answered with a name, so some people may answer more "
            "kindly than they feel."
        ),
        "q_wellbeing": "Well-being is left out: the person who made this report may not see it.",
        "q_clean": "Averages without the answers that need checking",
        "q_clean_note": "Only topics whose average changes.",
        "q_with": "All answers",
        "q_without": "Without them",
        "follow": "Suggested follow-ups",
        "follow_note": "Worked out from the figures by fixed rules, not by AI. HR decides.",
        "follow_none": "Nothing in the figures asks for a follow-up.",
        "f_people": "Talk in private with the {n} people listed as first priority.",
        "f_quality": "Check the {n} questionnaires that look rushed or repeated before acting on them.",
        "f_company": "Look into {topic} across the company: average {mean}.",
        "f_team": "Look into {topic} in {team}: average {mean}, company {company}.",
        "f_remind": "Remind {team}: {n} of {total} questionnaires are answered.",
        "method": "How the scores are read",
        "method_note": (
            "HR sets this for each questionnaire. The line is where a result asks for attention, "
            "on a 1 to 10 scale where 10 is good; {gap} points further is a strong signal."
        ),
        "test": "Questionnaire",
        "direction": "A high score is",
        "line": "Line",
        "d_higher": "good",
        "d_lower": "bad",
        "d_neutral": "neither",
        "d_default": "{text} (not set by HR)",
        "d_mixed": "{text}; differs for {topics}",
        "attention": "People who may need attention",
        "attention_note": (
            "From the scores at or past each questionnaire's line. This is a reason to talk, not "
            "a judgement, and never a reason for discipline. Questionnaires where a high score is "
            "neither good nor bad are not used."
        ),
        "p_first": "First priority: strong signals",
        "p_second": "Second priority: one strong or several signals",
        "p_light": "Light check: one signal",
        "no_attention": "Nobody is at or past a line.",
        "strong": "strong",
        "check_first": "Some of their answers look rushed or repeated. Check first.",
        "more": "and {n} more",
        "by_test": "People at or past the line, by topic",
        "checking": "Answers that need checking",
        "no_checking": "No answers need checking.",
        "flag_too_fast": "answered too fast",
        "flag_same_answer": "the same answer throughout",
        "unfinished": "Unfinished questionnaires",
        "list_part": "Part-way",
        "list_none": "Not started",
        "list_never": "Given none this month",
        "list_done": "Answered all they were given",
        "answered_of": "{n} of {total} answered",
        "left": "Left: {tests}",
        "opened": "Opened, not sent: {tests}",
        "nobody": "Nobody.",
    },
    "ar": {
        "people_title": "تقرير الاستبيانات الشهري بالأسماء",
        "people_footer": (
            "سري للغاية. للموارد البشرية والمدير العام فقط. يذكر أسماء الأشخاص ودرجاتهم: "
            "لا تُعِد إرساله."
        ),
        "hidden_mark": "قليل",
        "hidden_note": (
            "قليل: غير معروض لأن الإجابات قليلة وقد يدل الرقم على شخص بعينه. الرقم موجود في التقرير "
            "بالأسماء."
        ),
        "people_row": "الأشخاص",
        "people_done": "أجابوا عن الكل",
        "people_part": "أجابوا عن البعض",
        "people_none": "لم يبدأوا",
        "people_never": "لم يُرسل إليهم",
        "people_note": (
            "الأشخاص هم الموظفون النشطون اليوم. لم يُرسل إليهم: لم يكن لهم استبيان مفتوح هذا الشهر."
        ),
        "questionnaires": "الاستبيانات",
        "summary": "أهم النتائج",
        "low_good": "{topic} (المنخفض جيد)",
        "no_team_people": "الأشخاص بلا فريق",
        "strongest": "أقوى المحاور",
        "weakest": "أضعف المحاور",
        "summary_note": "المحاور التي لدرجتها جانب جيد وجانب سيئ، مرتبة على مستوى الشركة.",
        "ai_title": "ملخص كتبه الذكاء الاصطناعي",
        "ai_note": (
            "كُتب من المتوسطات والأعداد فقط دون أسماء. لا يشمل الاستبيانات التي لا تُرسل إلى الذكاء "
            "الاصطناعي. راجعه مع الأرقام."
        ),
        "ai_stale": "تغيّرت بعض الأرقام بعد كتابة هذا النص.",
        "ai_missing": (
            "لا يوجد ملخص بهذه اللغة لهذا الشهر. يمكن للموارد البشرية طلبه من صفحة التحليلات."
        ),
        "ai_changes": "ما الذي تغيّر",
        "ai_stands": "ما يلفت الانتباه",
        "ai_watch": "ما يجب متابعته",
        "figures": "جميع الأرقام",
        "figures_note": (
            "كل استبيانات الشهر. الوسيط: نصف الأشخاص أقل منه. منخفض ومرتفع: عدد من درجتهم 5 أو أقل "
            "و8 أو أكثر على مقياس من 1 إلى 10."
        ),
        "median": "الوسيط",
        "lowest": "الأدنى",
        "highest": "الأعلى",
        "low_n": "منخفض",
        "high_n": "مرتفع",
        "group_company": "عن الشركة",
        "group_checkin": "المتابعة الدورية",
        "group_profile": "عن الشخص",
        "person_teams": "المتابعة الدورية والملفات الشخصية حسب الفريق",
        "team_reading": "كل فريق باختصار",
        "team_reading_note": "أقوى محور وأضعف محور لكل فريق، وأين يتأخر أكثر عن الشركة.",
        "team": "الفريق",
        "team_best": "الأقوى",
        "team_worst": "الأضعف",
        "team_gap": "الأكثر تأخرًا عن الشركة",
        "versus": "{topic} {mean} (الشركة {company})",
        "with_mean": "{topic} {mean}",
        "questions": "الأسئلة",
        "questions_note": (
            "الأسئلة ذات أعلى وأدنى متوسط في كل استبيان. ↺ سؤال صياغته معكوسة: تُقلب إجاباته كما في "
            "الدرجة."
        ),
        "questions_high": "أعلى المتوسطات",
        "questions_low": "أدنى المتوسطات",
        "questions_all": "جميع الأسئلة",
        "related": "محاور تتحرك معًا",
        "related_note": (
            "من ترتفع درجته في أحدهما تميل درجته في الآخر إلى الارتفاع (معًا) أو الانخفاض (عكسيًا). "
            "لا يعني هذا أن أحدهما سبب الآخر. لدى {n} أشخاص على الأقل الدرجتان."
        ),
        "no_related": "لا يوجد محوران من استبيانين مختلفين يتحركان معًا بوضوح.",
        "together": "معًا",
        "opposite": "عكسيًا",
        "strength": "القوة",
        "people_n": "الأشخاص",
        "quality": "مدى الثقة في الأرقام",
        "q_flagged": (
            "{n} من {total} استبيان مُجاب يحتاج إلى مراجعة، من {people} أشخاص: {fast} بإجابة سريعة "
            "جدًا، و{same} بالإجابة نفسها في كل الأسئلة."
        ),
        "q_none": "لا يبدو أي من الاستبيانات المُجابة ({total}) متسرعًا أو مكررًا.",
        "q_na": "اختيرت «لا ينطبق» {n} مرة، وهي خارج كل المتوسطات.",
        "q_named": "يُجاب عن الاستبيانات بالاسم، لذلك قد يجيب بعض الأشخاص بألطف مما يشعرون.",
        "q_wellbeing": "الرفاه غير مدرج: لا يملك مُعد هذا التقرير صلاحية رؤيته.",
        "q_clean": "المتوسطات دون الإجابات التي تحتاج إلى مراجعة",
        "q_clean_note": "المحاور التي يتغير متوسطها فقط.",
        "q_with": "كل الإجابات",
        "q_without": "بدونها",
        "follow": "متابعات مقترحة",
        "follow_note": "محسوبة من الأرقام بقواعد ثابتة وليس بالذكاء الاصطناعي. القرار للموارد البشرية.",
        "follow_none": "لا يوجد في الأرقام ما يستدعي المتابعة.",
        "f_people": "تحدث على انفراد مع الأشخاص المذكورين في الأولوية الأولى، وعددهم {n}.",
        "f_quality": "راجع الاستبيانات التي تبدو متسرعة أو مكررة ({n}) قبل الاعتماد عليها.",
        "f_company": "ابحث في {topic} على مستوى الشركة: المتوسط {mean}.",
        "f_team": "ابحث في {topic} لدى {team}: المتوسط {mean}، والشركة {company}.",
        "f_remind": "ذكّر {team}: أُجيب عن {n} من {total} استبيان.",
        "method": "كيف تُقرأ الدرجات",
        "method_note": (
            "تحدد الموارد البشرية هذا لكل استبيان. الحد هو الدرجة التي تستدعي الانتباه على مقياس من 1 "
            "إلى 10 حيث 10 جيد، والابتعاد عنه {gap} درجة إضافية إشارة قوية."
        ),
        "test": "الاستبيان",
        "direction": "الدرجة المرتفعة",
        "line": "الحد",
        "d_higher": "جيدة",
        "d_lower": "سيئة",
        "d_neutral": "لا جيدة ولا سيئة",
        "d_default": "{text} (لم تحددها الموارد البشرية)",
        "d_mixed": "{text}، وتختلف في {topics}",
        "attention": "أشخاص قد يحتاجون إلى اهتمام",
        "attention_note": (
            "من الدرجات التي وصلت إلى حد كل استبيان أو تجاوزته. هذا سبب للحديث وليس حكمًا، ولا يكون "
            "أبدًا سببًا لإجراء تأديبي. لا تُستخدم الاستبيانات التي لا تكون درجتها جيدة أو سيئة."
        ),
        "p_first": "الأولوية الأولى: إشارات قوية",
        "p_second": "الأولوية الثانية: إشارة قوية واحدة أو عدة إشارات",
        "p_light": "مراجعة خفيفة: إشارة واحدة",
        "no_attention": "لم يصل أحد إلى أي حد.",
        "strong": "قوية",
        "check_first": "تبدو بعض الإجابات متسرعة أو مكررة. راجعها أولًا.",
        "more": "و{n} أخرى",
        "by_test": "الأشخاص عند الحد أو بعده حسب المحور",
        "checking": "إجابات تحتاج إلى مراجعة",
        "no_checking": "لا توجد إجابات تحتاج إلى مراجعة.",
        "flag_too_fast": "إجابة سريعة جدًا",
        "flag_same_answer": "الإجابة نفسها في كل الأسئلة",
        "unfinished": "استبيانات غير مكتملة",
        "list_part": "أجابوا عن البعض",
        "list_none": "لم يبدأوا",
        "list_never": "لم يُرسل إليهم شيء هذا الشهر",
        "list_done": "أجابوا عن كل ما أُرسل إليهم",
        "answered_of": "أُجيب عن {n} من {total}",
        "left": "المتبقي: {tests}",
        "opened": "فُتح ولم يُرسل: {tests}",
        "nobody": "لا أحد.",
    },
}
