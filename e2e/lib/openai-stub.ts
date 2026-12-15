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
