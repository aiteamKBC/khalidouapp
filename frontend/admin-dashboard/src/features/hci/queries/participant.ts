import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { jwtSubjectScopeKey } from "@/lib/private-query-scope";
import { ApiClientError } from "@/api/client";
import * as api from "../delivery-api";
import type { Assignment } from "../model/delivery";

export const participantAccessDenied = (error: unknown) =>
  error instanceof ApiClientError && [401, 403, 404].includes(error.status);

export function useOwnAssessments(token: string, page: number, view = "all", enabled = true) {
  return useQuery({
    queryKey: ["hci-me", jwtSubjectScopeKey(token), "list", page, view],
    queryFn: ({ signal }) => api.ownList(token, page, signal, view),
    enabled,
    retry: false,
    staleTime: 15000,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}
export function useOwnDevelopment(token: string, page: number) {
  return useQuery({
    queryKey: ["hci-me", jwtSubjectScopeKey(token), "development-actions", page],
    queryFn: ({ signal }) => api.ownDevelopment(token, page, signal),
    retry: false,
    staleTime: 15000,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}
export function useOwnAssessment(token: string, id: string) {
  return useQuery({
    queryKey: ["hci-me", jwtSubjectScopeKey(token), "assignment", id],
    queryFn: ({ signal }) => api.ownDetail(token, id, signal),
    enabled: Boolean(id),
    retry: false,
    staleTime: 15000,
    gcTime: 0,
    refetchOnWindowFocus: true,
  });
}
export function useOwnFigure(token: string, id: string, asset: string) {
  return useQuery({
    queryKey: ["hci-me", jwtSubjectScopeKey(token), "figure", id, asset],
    queryFn: ({ signal }) => api.ownFigure(token, id, asset, signal),
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}
export function useParticipantActions(token: string) {
  const client = useQueryClient();
  const scope = jwtSubjectScopeKey(token);
  return async (id: string, action: "start" | "answers" | "submit" | "withdraw", body: unknown) => {
    const value = await api.ownWrite(token, id, action, body);
    await client.invalidateQueries({ queryKey: ["hci-me", scope] });
    return value;
  };
}
export function useResponseUpload(token: string) {
  return (id: string, item: string, file: File) => api.uploadResponse(token, id, item, file);
}
export function useOwnResponseFile(token: string, id: string, asset: string) {
  return useQuery({
    queryKey: ["hci-me", jwtSubjectScopeKey(token), "response-file", id, asset],
    queryFn: ({ signal }) => api.ownResponseFile(token, id, asset, signal),
    enabled: Boolean(asset),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}

export function useAssessmentEditor(token: string, initial: Assignment) {
  const [answers, setAnswers] = useState(initial.answers ?? {});
  const [saved, setSaved] = useState(JSON.stringify(initial.answers ?? {}));
  const [status, setStatus] = useState<"saved" | "saving" | "error" | "conflict">("saved");
  const [message, setMessage] = useState("");
  const revision = useRef(initial.revision);
  const latest = useRef(answers);
  latest.current = answers;
  const pending = useRef<Promise<Assignment> | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const dirty = JSON.stringify(answers) !== saved;
  async function persist(submit = false): Promise<Assignment> {
    // Serialize saves and final submission. Every request uses the last accepted revision.
    if (pending.current) await pending.current;
    if (pending.current) return persist(submit);
    if (!alive.current) throw new DOMException("Assessment closed.", "AbortError");
    const snapshot = { ...latest.current };
    setStatus("saving");
    const work = api.ownWrite(token, initial.id, submit ? "submit" : "answers", {
      expected_revision: revision.current,
      answers: snapshot,
    });
    pending.current = work;
    try {
      const result = await work;
      if (alive.current) {
        revision.current = result.revision;
        setSaved(JSON.stringify(snapshot));
        setStatus("saved");
        setMessage(submit ? "Assessment submitted." : "Answers saved.");
      }
      return result;
    } catch (error) {
      if (alive.current) {
        setStatus(
          error instanceof ApiClientError && error.code === "HCI_REVISION_CONFLICT"
            ? "conflict"
            : "error",
        );
        setMessage(
          error instanceof Error
            ? error.message
            : "Could not save. Your answers remain in this open page.",
        );
      }
      throw error;
    } finally {
      if (pending.current === work) pending.current = null;
    }
  }
  useEffect(() => {
    if (
      !dirty ||
      status === "saving" ||
      status === "error" ||
      status === "conflict" ||
      initial.status !== "in_progress"
    )
      return;
    const timer = window.setTimeout(() => {
      void persist().catch(() => undefined);
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [answers, dirty, status, initial.status]);
  return {
    answers,
    dirty,
    status,
    message,
    revision,
    persist,
    answer: (id: string, value: string | number | null) =>
      setAnswers((old) => ({ ...old, [id]: value })),
  };
}
