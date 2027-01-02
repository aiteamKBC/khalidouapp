import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { useText } from "../kit/i18n";

type Speech = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: () => void;
  onresult: (event: {
    resultIndex: number;
    results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }>;
  }) => void;
  onerror: (event: { error: string }) => void;
  onend: () => void;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
export type Engine = new () => Speech;
type Phase = "idle" | "starting" | "listening" | "stopping";
type Translate = (en: string, ar: string) => string;

function explain(code: string, t: Translate) {
  switch (code) {
    case "unsupported":
      return t(
        "Open this form in Chrome for dictation, or type below.",
        "افتح النموذج في كروم للإملاء أو اكتب بالأسفل.",
      );
    case "policy":
      return t(
        "Microphone blocked on this page. Open the new task link directly in your browser.",
        "الميكروفون محظور في الصفحة. افتح رابط المهمة الجديدة مباشرة في المتصفح.",
      );
    case "not-allowed":
      return t(
        "Microphone access blocked. Allow Microphone in this site's settings and check the system permission, then try again.",
        "الميكروفون محظور. اسمح بالميكروفون من إعدادات الموقع والنظام ثم حاول مرة أخرى.",
      );
    case "service-not-allowed":
    case "network":
      return t(
        "Speech service unavailable. Check the connection or use keyboard dictation in the text box.",
        "خدمة الإملاء غير متاحة. راجع الاتصال أو استخدم إملاء لوحة المفاتيح داخل المربع.",
      );
    case "audio-capture":
      return t(
        "No working microphone found. Check your input device and try again.",
        "تعذر الوصول للميكروفون. راجع جهاز إدخال الصوت ثم حاول مرة أخرى.",
      );
    case "no-speech":
      return t(
        "No speech detected. Check your microphone and try again.",
        "لم نسمع كلاما. تأكد من الميكروفون وحاول مرة أخرى.",
      );
    case "language-not-supported":
      return t(
        "This browser cannot dictate in this language. Try another language.",
        "المتصفح لا يدعم الإملاء بهذه اللغة. جرب لغة أخرى.",
      );
    default:
      return t(
        "Dictation stopped. Your text is still here. Try again or type below.",
        "توقف الإملاء. النص ما زال هنا. حاول مرة أخرى أو اكتب بالأسفل.",
      );
  }
}

export function useDraftDictation(lang: string, set: Dispatch<SetStateAction<string>>) {
  const { t } = useText();
  const [phase, change] = useState<Phase>("idle");
  const [error, fail] = useState("");
  const [interim, preview] = useState("");
  const active = useRef<Speech | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const host =
    typeof window === "undefined"
      ? undefined
      : (window as Window & { SpeechRecognition?: Engine; webkitSpeechRecognition?: Engine });
  const Engine = host?.SpeechRecognition ?? host?.webkitSpeechRecognition;

  useEffect(
    () => () => {
      const mic = active.current;
      active.current = null;
      clearTimeout(timer.current);
      mic?.abort();
    },
    [],
  );

  function finish(code = "", abort = false) {
    const mic = active.current;
    active.current = null;
    clearTimeout(timer.current);
    change("idle");
    preview("");
    fail(code);
    if (abort) mic?.abort();
  }

  function record() {
    const current = active.current;
    if (current) {
      if (phase === "starting") return finish("", true);
      if (phase === "stopping") return;
      change("stopping");
      timer.current = setTimeout(() => {
        if (active.current === current) finish("timeout", true);
      }, 8000);
      try {
        current.stop();
      } catch {
        finish("stopped", true);
      }
      return;
    }
    if (!Engine) return;
    const policy = (
      document as Document & { featurePolicy?: { allowsFeature: (key: string) => boolean } }
    ).featurePolicy;
    if (policy && !policy.allowsFeature("microphone")) return fail("policy");
    fail("");
    change("starting");
    try {
      const mic = new Engine();
      active.current = mic;
      mic.lang = lang;
      mic.continuous = true;
      mic.interimResults = true;
      let heard = false;
      mic.onstart = () => {
        if (active.current !== mic) return;
        clearTimeout(timer.current);
        change("listening");
      };
      mic.onresult = (event) => {
        if (active.current !== mic) return;
        const results = Array.from(event.results);
        const final = results
          .slice(event.resultIndex)
          .filter((row) => row.isFinal)
          .map((row) => row[0].transcript)
          .join(" ")
          .trim();
        preview(
          results
            .filter((row) => !row.isFinal)
            .map((row) => row[0].transcript)
            .join(" ")
            .slice(0, 2000),
        );
        if (final) {
          heard = true;
          set((old) => (old + " " + final).trim().slice(0, 2000));
        }
      };
      mic.onerror = (event) => {
        if (active.current === mic) finish(event.error || "failed");
      };
      mic.onend = () => {
        if (active.current === mic) finish(heard ? "" : "no-speech");
      };
      timer.current = setTimeout(() => {
        if (active.current === mic) finish("timeout", true);
      }, 30000);
      mic.start();
    } catch (e) {
      finish(e instanceof DOMException && e.name === "NotAllowedError" ? "not-allowed" : "failed");
    }
  }

  const problem = !Engine || !!error;
  const message = problem
    ? explain(Engine ? error : "unsupported", t)
    : phase === "starting"
      ? t("Allow microphone access if prompted…", "اسمح باستخدام الميكروفون إذا طلب المتصفح…")
      : phase === "listening"
        ? t(
            "Listening… Speak now, then stop dictation.",
            "الميكروفون يعمل. اتكلم ثم اضغط وقف الإملاء.",
          )
        : "";
  return {
    supported: !!Engine,
    phase,
    listening: phase !== "idle",
    record,
    cancel: () => finish("", true),
    message,
    problem,
    interim,
  };
}
