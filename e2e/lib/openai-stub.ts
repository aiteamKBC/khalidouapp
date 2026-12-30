// Loopback stand-in for the OpenAI chat completions API (spec 013 plans).
//
// The backend's OPENAI_BASE_URL points here in every e2e run, so no test ever
// reaches the real service or needs a real key. It answers with a fixed,
// valid development plan in the language(s) named in the request's data block,
// and keeps the last request body so a test can check what would have been
// sent (GET /__e2e/last). POST /__e2e/mode {"kind":"fail"} makes it return 500.
//
// Spec 016: a request whose response schema is named "assessment_report" gets
// a fixed manager summary (no digits, no refused words) in the report language.
//
// Run: node lib/openai-stub.ts <listenPort>
import http from "node:http";

const listenPort = Number(process.argv[2]);
let mode: { kind: "ok" } | { kind: "fail" } = { kind: "ok" };
let last: unknown = null;
let calls = 0;

function planBody(language: string) {
  const ar = language === "ar";
  return {
    summary: ar
      ? "خطة هذا الشهر تركز على خطوة واحدة واضحة."
      : "This month focuses on one clear next step.",
    focus_areas: [
      {
        subject: ar ? "المهارة الأساسية" : "Core skill",
        current_level: 1,
        target_level: 2,
        why: ar
          ? "النتيجة الأخيرة تقترح ذلك."
          : "Your latest result suggests it.",
      },
    ],
    exams_to_request: [],
    study_actions: [1, 2, 3].map((n) => ({
      action: ar ? `نشاط دراسي ${n}` : `Study activity ${n}`,
      estimated_hours: n,
      focus_area: ar ? "المهارة الأساسية" : "Core skill",
    })),
    carry_over: [],
  };
}

function reportBody(language: string) {
  const ar = language === "ar";
  return {
    overview: ar
      ? "أداء متوازن في الاختبارات المختارة مع نقاط واضحة للمتابعة."
      : "Balanced work across the chosen tests with clear points to follow up.",
    strengths: [
      ar
        ? "إجابات دقيقة في الأسئلة المباشرة."
        : "Accurate answers on direct questions.",
    ],
    needs_checking: [
      ar
        ? "مراجعة الأسئلة المكتوبة مع المصحح."
        : "Review the written answers with the marker.",
    ],
    next_step: ar
      ? "ناقش النتائج مع الموظف واتفقا على خطوة تدريب واحدة."
      : "Discuss the results together and agree one training step.",
  };
}

const movedText = (move: Record<string, string>, ar: boolean) =>
  ({
    rose: ar ? `${move.topic}: ارتفعت النتيجة.` : `${move.topic} rose.`,
    fell: ar ? `${move.topic}: انخفضت النتيجة.` : `${move.topic} fell.`,
  })[move.direction as "rose" | "fell"] ?? (ar ? `${move.topic}: لا تغيير.` : `${move.topic}: no earlier change.`);

// Spec 024: the personal analysis, the month reading and the team mix reading.
function personalBody(ar: boolean, system: string) {
  // One honest change per move the system worked out.
  const block = JSON.parse(system.split("PERSON DATA:\n")[1]?.split("\n\nOUTPUT FORMAT")[0] ?? "{}");
  const changes = (block.moves ?? []).slice(0, 6).map((move: Record<string, string>) => ({
    test: move.test,
    topic: move.topic,
    direction: move.direction,
    text: movedText(move, ar),
  }));
  return ar
    ? {
        overview: "تميل النتائج إلى الفضول وتنظيم العمل، مع ارتياح للمهام الواضحة.",
        strengths: ["تنظيم العمل وإنهاء المهام.", "الاهتمام بالتعلم."],
        working_style: "يفيد العمل على مراحل واضحة مع وقت كافٍ للتركيز.",
        suits_him: ["مهام تحتاج إلى بحث وتحليل.", "بيئة عمل هادئة ومنظمة."],
        growth_areas: ["عرض الأفكار أمام مجموعة أكبر."],
        next_steps: ["اختيار مهارة واحدة للتدريب هذا الشهر.", "طلب ملاحظات بعد كل عرض قصير."],
        changes,
      }
    : {
        overview: "The results lean towards curiosity and organised work, with comfort in clear tasks.",
        strengths: ["Organising work and finishing tasks.", "Interest in learning."],
        working_style: "Working in clear stages with time to focus is likely to help.",
        suits_him: ["Tasks that need research and analysis.", "A calm and organised workplace."],
        growth_areas: ["Presenting ideas to a larger group."],
        next_steps: ["Choose one skill to practise this month.", "Ask for feedback after each short talk."],
        changes,
      };
}

function readingBody(ar: boolean, mix: boolean, figures: string) {
  const payload = JSON.parse(figures.split("\n\n")[0]);
  const changes = (payload.topics as Array<Record<string, string>>)
    .filter((topic) => topic.direction)
    .slice(0, 2)
    .map(({ topic, direction }) => ({ about: payload.team ?? payload.about, topic, direction, text: movedText({ topic, direction }, ar) }));
  const line = (en: string, arabic: string) => [ar ? arabic : en];
  const summary = ar ? "صورة مستقرة مع تغير واضح في موضوعين." : "A steady picture with a clear change in two topics.";
  const watch = line("Keep an eye on support from managers.", "متابعة الدعم من المديرين.");
  return mix
    ? { summary, strengths: line("Organised and curious.", "تنظيم وفضول."), gaps: line("Few people lean towards sales work.", "قلة الميل إلى أعمال البيع."), watch }
    : { summary, changes, stands_out: line("Answers on fairness are split.", "الإجابات عن العدالة منقسمة."), watch };
}

function reply(res: http.ServerResponse, content: string) {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(
    JSON.stringify({
      id: "stub",
      object: "chat.completion",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content },
          finish_reason: "stop",
        },
      ],
    }),
  );
}

const server = http.createServer((req, res) => {
  const url = req.url ?? "/";
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    if (url.startsWith("/__e2e/")) {
      if (req.method === "POST" && url === "/__e2e/mode")
        mode = JSON.parse(body);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ mode, calls, last }));
      return;
    }
    if (req.method !== "POST" || !url.endsWith("/chat/completions")) {
      res.writeHead(404).end();
      return;
    }
    calls += 1;
    try {
      last = JSON.parse(body);
    } catch {
      last = null;
    }
    if (mode.kind === "fail") {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "stub failure" } }));
      return;
    }
    // The data block sits inside the message text, so search the decoded text.
    const request = last as {
      messages?: { content?: string }[];
      response_format?: { json_schema?: { name?: string } };
    } | null;
    const messages = request?.messages ?? [];
    const text = messages.map((m) => m.content ?? "").join("\n");
    if (request?.response_format?.json_schema?.name === "assessment_report") {
      const language = /"report_language":\s*"(en|ar)"/.exec(text)?.[1] ?? "en";
      reply(res, JSON.stringify(reportBody(language)));
      return;
    }
    const schema = request?.response_format?.json_schema?.name;
    if (schema === "personal_analysis") {
      reply(res, JSON.stringify(personalBody(/"output_language":\s*"ar"/.test(text), messages[0]?.content ?? "")));
      return;
    }
    if (schema === "questionnaire_reading") {
      reply(res, JSON.stringify(readingBody(text.includes("natural Modern Standard Arabic"), text.includes("mix of working traits"), messages[1]?.content ?? "{}")));
      return;
    }
    const match = /"output_language":\s*"(en|ar|both)"/.exec(text);
    const choice = match?.[1] ?? "en";
    const languages = choice === "both" ? ["en", "ar"] : [choice];
    const plans = Object.fromEntries(languages.map((l) => [l, planBody(l)]));
    const content = JSON.stringify({
      plans,
      note_for_team_leader: "Stub plan for tests.",
    });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        id: "stub",
        object: "chat.completion",
        choices: [
          {
            index: 0,
            message: { role: "assistant", content },
            finish_reason: "stop",
          },
        ],
      }),
    );
  });
});

server.listen(listenPort, "127.0.0.1");
