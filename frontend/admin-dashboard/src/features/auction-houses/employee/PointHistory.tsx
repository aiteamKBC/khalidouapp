import { useCallback, useEffect, useRef, useState } from "react";
import { useText } from "../kit/i18n";
import { Button, Crest, Failed, Skeleton } from "../kit/kit";
import { explain } from "../model/errors";
import { exact } from "../model/helper-shares";
import { withNewest, withOlder } from "../model/house-notices";
import type { EmployeeClient, Name, PointEntry, PointHistory as History } from "../model/types";

/** Every piece of work that gave the reader points, newest first. `version` changes when the balance was read again. */
export function PointHistory({ client, version }: { client: EmployeeClient; version: unknown }) {
  const { t, l } = useText();
  const [list, setList] = useState<History | null>(null);
  const [trouble, setTrouble] = useState<Name | null>(null);
  const [more, setMore] = useState<"loading" | Name | null>(null);
  const items = useRef<HTMLOListElement>(null);
  const ticket = useRef(0);
  const load = useCallback(async () => {
    const mine = ++ticket.current;
    try {
      const fresh = await client.pointHistory();
      if (mine === ticket.current) {
        setList((old) => withNewest(old, fresh));
        setTrouble(null);
      }
    } catch (error) {
      if (mine === ticket.current) setTrouble(explain(error));
    }
  }, [client]);
  useEffect(() => {
    void load();
  }, [load, version]);
  const older = async () => {
    if (!list?.next || more === "loading") return;
    const at = list.items.length;
    setMore("loading");
    try {
      const page = await client.pointHistory(list.next);
      setList((old) => (old ? withOlder(old, page) : page));
      setMore(null);
      // The button moves down or goes away; reading goes on where the new lines start.
      requestAnimationFrame(() =>
        (items.current?.children[at] as HTMLElement | undefined)?.focus({ preventScroll: true }),
      );
    } catch (error) {
      setMore(explain(error));
    }
  };
  return (
    <div
      className="raised point-history"
      role="group"
      aria-label={t("Points history", "سجل النقاط")}
    >
      <h2 className="mid">{t("Where your points came from", "من أين جاءت نقاطك")}</h2>
      {!list ? (
        trouble ? (
          <Failed message={l(trouble)} onRetry={() => void load()} />
        ) : (
          <div role="status">
            <span className="sr">{t("Loading the history", "جارٍ تحميل السجل")}</span>
            {[0, 1, 2].map((key) => (
              <Skeleton
                key={key}
                style={{ display: "block", height: 58, marginBottom: 8, borderRadius: 12 }}
              />
            ))}
          </div>
        )
      ) : list.items.length === 0 ? (
        <p className="hint mid">
          {t(
            "Nothing here yet. Points are added when your finished work is accepted.",
            "لا شيء هنا بعد. تُضاف النقاط عند قبول عملك المكتمل.",
          )}
        </p>
      ) : (
        <>
          <ol ref={items}>
            {list.items.map((entry) => (
              <Entry key={entry.id} entry={entry} />
            ))}
          </ol>
          {more && more !== "loading" && (
            <p className="form-refused" role="alert">
              {l(more)}
            </p>
          )}
          {list.next && (
            <Button
              className="history-more"
              disabled={more === "loading"}
              onClick={() => void older()}
            >
              {more === "loading" ? t("Loading…", "جارٍ التحميل…") : t("Show more", "عرض المزيد")}
            </Button>
          )}
        </>
      )}
    </div>
  );
}

function Entry({
  entry: { task, house, at, percent, bonus, points, role },
}: {
  entry: PointEntry;
}) {
  const { t, l, day } = useText();
  const share =
    role === "helper"
      ? t(`You helped, ${exact(percent)}% share`, `ساعدت بحصة ${exact(percent)}%`)
      : percent !== 100
        ? t(`Your share, ${exact(percent)}%`, `حصتك ${exact(percent)}%`)
        : null;
  return (
    <li tabIndex={-1}>
      <Crest house={house} size={30} />
      <div>
        <strong dir="auto">{task.title}</strong>
        <small>
          <span>{l(house.name)}</span>
          <span>{day(at)}</span>
          {share && <span>{share}</span>}
          {bonus > 0 && (
            <span className="is-bonus">
              {t(`${exact(bonus)} of these from a bonus`, `منها ${exact(bonus)} مكافأة`)}
            </span>
          )}
        </small>
      </div>
      <b>
        <bdi className="num">
          {points > 0 && "+"}
          {exact(points)}
        </bdi>
        <span className="sr"> {t("points", "نقطة")}</span>
      </b>
    </li>
  );
}
