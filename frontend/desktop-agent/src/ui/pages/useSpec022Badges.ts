import { useCallback, useEffect, useRef, useState } from "react";

const POLL_MS = 5 * 60_000;
const FOCUS_MIN_GAP_MS = 30_000;

export type Spec022Badges = {
  /** Exams ready and items due (server `badge`). */
  assessments: number;
  /** A job description waits for this employee. */
  jobDescriptionWaiting: boolean;
};

const EMPTY: Spec022Badges = { assessments: 0, jobDescriptionWaiting: false };

/**
 * Nav badges for Assessments and Profile: every 5 minutes and when the window
 * gets focus. A failed load keeps the last known badges; nothing here blocks
 * the tracker.
 */
export function useSpec022Badges(identity: string | null) {
  const [badges, setBadges] = useState<Spec022Badges>(EMPTY);
  const lastLoad = useRef(0);
  const generation = useRef(0);

  const refresh = useCallback(async () => {
    const api = window.khaliduo;
    if (!identity || !api?.assessmentsSummary || !api.getProfile) return;
    const started = generation.current;
    lastLoad.current = Date.now();
    const [summary, profile] = await Promise.allSettled([api.assessmentsSummary(), api.getProfile()]);
    if (started !== generation.current) return;
    setBadges((previous) => ({
      assessments:
        summary.status === "fulfilled" && summary.value.success && summary.value.data
          ? Math.max(0, Number(summary.value.data.badge) || 0)
          : previous.assessments,
      jobDescriptionWaiting:
        profile.status === "fulfilled" && profile.value.success && profile.value.data
          ? Boolean(profile.value.data.job_description?.pending)
          : previous.jobDescriptionWaiting,
    }));
  }, [identity]);

  useEffect(() => {
    generation.current += 1;
    setBadges(EMPTY);
    if (!identity) return undefined;
    void refresh();
    const timer = window.setInterval(() => void refresh(), POLL_MS);
    const onFocus = () => {
      if (Date.now() - lastLoad.current >= FOCUS_MIN_GAP_MS) void refresh();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [identity, refresh]);

  return { badges, refresh };
}
