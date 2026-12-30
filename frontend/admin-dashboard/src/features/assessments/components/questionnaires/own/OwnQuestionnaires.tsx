// Spec 024 phase 4: the two readers of the same view. The portal reads with the
// employee's own token; HR and General Admin read one employee and may ask for a
// new analysis. A team leader's screen never mounts either.
import { useState } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/admin/button";
import { useAdminLanguage } from "../../../i18n/admin";
import type { Lang } from "../../../model/questionnaire-insights";
import {
  analysisBusy,
  canWriteAnalysis,
  initialLanguage,
  type OwnView,
} from "../../../model/own-results";
import {
  useOwnQuestionnaires,
  usePersonQuestionnaires,
  useWritePersonAnalysis,
} from "../../../queries/own-results";
import { OwnFrame, OwnResultsView, ownStrings, type OwnReader } from "./OwnResultsView";
import type { ReactNode } from "react";

function OwnShell({
  query,
  lang,
  setLang,
  reader,
  analysisAction,
}: {
  query: UseQueryResult<OwnView>;
  lang: Lang;
  setLang: (lang: Lang) => void;
  reader: OwnReader;
  analysisAction?: (view: OwnView) => ReactNode;
}) {
  const t = ownStrings(lang);
  const retry = (
    <button type="button" className="qz-link" onClick={() => void query.refetch()}>
      {t.retry}
    </button>
  );
  return (
    <OwnFrame lang={lang} setLang={setLang} reader={reader}>
      {query.isPending ? (
        <div role="status" aria-label={t.loading} className="qz-body">
          <span className="qz-skel" style={{ height: 150 }} />
          <span className="qz-skel" style={{ height: 240 }} />
        </div>
      ) : !query.data ? (
        <p role="alert" className="qz-alert">
          {t.failed} {retry}
        </p>
      ) : (
        <>
          {query.isError ? (
            <p role="alert" className="qz-alert">
              {t.stale} {retry}
            </p>
          ) : null}
          <OwnResultsView
            view={query.data}
            lang={lang}
            reader={reader}
            analysisAction={analysisAction?.(query.data)}
          />
        </>
      )}
    </OwnFrame>
  );
}

/** Portal: the signed-in employee's own results, in the saved language first. */
export default function OwnQuestionnaires({ token }: { token: string }) {
  const query = useOwnQuestionnaires(token);
  const [chosen, setChosen] = useState<Lang | null>(null);
  return (
    <OwnShell
      query={query}
      lang={chosen ?? initialLanguage(query.data)}
      setLang={setChosen}
      reader="self"
    />
  );
}

/** Dashboard, HR and General Admin: the same view of one employee. */
export function PersonQuestionnaires({ employeeId }: { employeeId: string }) {
  const query = usePersonQuestionnaires(employeeId);
  const write = useWritePersonAnalysis(employeeId);
  const admin = useAdminLanguage();
  const [chosen, setChosen] = useState<Lang | null>(null);
  const lang = chosen ?? admin.language;
  const t = ownStrings(lang);
  return (
    <OwnShell
      query={query}
      lang={lang}
      setLang={setChosen}
      reader="hr"
      analysisAction={(view) =>
        view.analysis.state === "not_configured" ||
        view.analysis.state === "waiting_for_answers" ? null : (
          <Button
            variant="outline"
            size="sm"
            loading={write.isPending || analysisBusy(view.analysis.state)}
            disabled={write.isPending || !canWriteAnalysis(view)}
            onClick={() =>
              write.mutate(undefined, {
                onSuccess: () => toast.success(t.analysis.requested),
                onError: () => toast.error(t.analysis.failed),
              })
            }
          >
            {t.analysis.write}
          </Button>
        )
      }
    />
  );
}
