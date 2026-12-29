import { useCallback, useMemo } from "react";
import { Link } from "@tanstack/react-router";
import { useText } from "../kit/i18n";
import { ChevronLeft, SearchCheck } from "../kit/icons";
import { reviewsOnly, showsReviews } from "../model/access";
import { useReviewClient, useReviewCount } from "../queries/reviews";
import { ReviewScreen, type ReviewNotice } from "../review/ReviewScreen";
import { LanguageButton, useAuction } from "./AuctionLayout";

/** Work waiting for this account to accept it. The screen itself is the one every acceptor uses. */
export function ReviewsPage({ taskId }: { taskId?: string }) {
  const { t, lang } = useText();
  const { status, notify } = useAuction();
  const client = useReviewClient(lang);
  const count = useReviewCount();
  const onCount = useCallback((waiting: number) => void count(waiting), [count]);
  const wanted = useMemo(() => (taskId ? { taskId } : null), [taskId]);
  return (
    <ReviewScreen
      client={client}
      active
      wanted={wanted}
      onCount={onCount}
      notify={(notice: ReviewNotice) => notify(notice)}
      tabs={
        <>
          {!reviewsOnly(status) && (
            <Link to="/auction-houses" className="btn btn-quiet back">
              <ChevronLeft size={18} />
              <span>{t("Houses", "الدور")}</span>
            </Link>
          )}
          <LanguageButton />
        </>
      }
    />
  );
}

/** The way to that page, with how much waits there. */
export function ReviewsLink() {
  const { t, count } = useText();
  const { status } = useAuction();
  if (!showsReviews(status)) return null;
  const waiting = status.review_count;
  return (
    <Link
      to="/auction-houses/reviews"
      className="btn btn-plain bar-reviews"
      title={t("Work to review", "أعمال للمراجعة")}
    >
      <SearchCheck size={16} />
      <span className="bar-word">{t("Work to review", "أعمال للمراجعة")}</span>
      {waiting > 0 && (
        <>
          <span className="view-count num" aria-hidden="true">
            {waiting}
          </span>
          <span className="sr">
            {count(
              waiting,
              ["waits for you", "wait for you"],
              ["عمل واحد بانتظارك", "عملان بانتظارك", "أعمال بانتظارك", "عملًا بانتظارك"],
            )}
          </span>
        </>
      )}
    </Link>
  );
}
