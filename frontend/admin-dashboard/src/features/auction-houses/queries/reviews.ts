import { useCallback, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { reviewCalls } from "../api/reviews";
import type { AdminStatus, ReviewClient } from "../model/types";
import { useHouseKeys } from "./keys";
import { spokenIn } from "./tasks";

/** The review calls for this account, with refusals in the person's language. A decision also refreshes the
 *  task, its board and the count beside the link, because each of them shows it. */
export function useReviewClient(lang: "en" | "ar"): ReviewClient {
  const client = useQueryClient();
  const keys = useHouseKeys();
  const scope = JSON.stringify(keys.root);
  return useMemo(() => {
    const spoken = spokenIn(lang);
    const changed = (taskId: string) => {
      for (const queryKey of [keys.task(taskId), keys.boards, keys.lists, keys.status])
        void client.invalidateQueries({ queryKey });
    };
    const deciding = <A extends unknown[], R>(run: (taskId: string, ...rest: A) => Promise<R>) => {
      const say = spoken(run);
      return async (taskId: string, ...rest: A): Promise<R> => {
        try {
          return await say(taskId, ...rest);
        } finally {
          // Also after a refusal: it usually means the work moved on meanwhile.
          changed(taskId);
        }
      };
    };
    return {
      reviews: spoken(reviewCalls.reviews),
      review: spoken(reviewCalls.review),
      acceptWork: deciding(reviewCalls.acceptWork),
      openTicket: deciding(reviewCalls.openTicket),
      replyAsReviewer: deciding(reviewCalls.replyAsReviewer),
      reviewShots: spoken(reviewCalls.reviewShots),
      reviewShot: spoken(reviewCalls.reviewShot),
      openReviewFile: spoken(reviewCalls.openReviewFile),
    };
    // `scope` is the content of `keys`, which is a new object on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, lang, scope]);
}

/** The queue has just been read, so the count beside every link to it is known without asking again. */
export function useReviewCount() {
  const client = useQueryClient();
  const keys = useHouseKeys();
  const scope = JSON.stringify(keys.root);
  return useCallback(
    (waiting: number) =>
      client.setQueryData<AdminStatus>(keys.status, (now) =>
        now && now.review_count !== waiting ? { ...now, review_count: waiting } : now,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [client, scope],
  );
}
