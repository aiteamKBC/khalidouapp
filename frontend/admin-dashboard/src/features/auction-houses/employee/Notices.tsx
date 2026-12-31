import { useCallback, useEffect, useRef, useState } from "react";
import { useText } from "../kit/i18n";
import { Bell, CheckCheck, RefreshCw } from "../kit/icons";
import { Button, Skeleton, Popup } from "../kit/kit";
import { explain } from "../model/errors";
import { markRead, noticeSays, unreadLabel, withNewest, withOlder } from "../model/house-notices";
import type { EmployeeClient, HouseNotice, HouseNotices, Name } from "../model/types";
import { useQuietRefresh } from "./useQuietRefresh";
import "./employee.css";

const EVERY = 60_000;

/** The list behind the bell. Only a host with `client.notices` has one: the tracker. */
export function useHouseNotices(client: Pick<EmployeeClient, "notices" | "noticesSeen">) {
  const [list, setList] = useState<HouseNotices | null>(null);
  const [trouble, setTrouble] = useState<Name | null>(null);
  const [busy, setBusy] = useState(false);
  const newest = useRef(0);
  const has = Boolean(client.notices);
  const load = useCallback(async () => {
    if (!client.notices) return;
    const mine = ++newest.current;
    try {
      const fresh = await client.notices();
      if (mine !== newest.current) return;
      setList((old) => withNewest(old, fresh));
      setTrouble(null);
    } catch (error) {
      if (mine === newest.current) setTrouble(explain(error));
    }
  }, [client]);
  useEffect(() => {
    void load();
  }, [load]);
  useQuietRefresh(() => void load(), EVERY, has);
  const older = async () => {
    if (busy || !client.notices || !list?.next) return;
    setBusy(true);
    try {
      const page = await client.notices(list.next);
      setList((old) => old && withOlder(old, page));
      setTrouble(null);
    } catch (error) {
      setTrouble(explain(error));
    }
    setBusy(false);
  };
  /** Shown as read at once. If it was not saved, the next read brings the truth back. */
  const read = async (what: { notice_id: string } | { all: true }) => {
    newest.current++;
    setList((old) => old && markRead(old, what));
    try {
      await client.noticesSeen?.(what);
      setTrouble(null);
    } catch (error) {
      if ("all" in what) setTrouble(explain(error));
      void load();
    }
  };
  /** The screens marked a task's notices themselves. */
  const taskSeen = useCallback((taskId: string) => {
    newest.current++;
    setList((old) => old && markRead(old, { task_id: taskId }));
  }, []);
  return { has, list, trouble, busy, load, older, read, taskSeen };
}
type Hook = ReturnType<typeof useHouseNotices>;

export function NoticeBell({ unread, onOpen }: { unread: number; onOpen: () => void }) {
  const { t, count } = useText();
  return (
    <button
      type="button"
      className="notice-bell"
      aria-haspopup="dialog"
      onClick={onOpen}
      aria-label={
        unread
          ? t(`Notices, ${unread} unread`, `الإشعارات، غير مقروء: ${unread}`)
          : t("Notices", "الإشعارات")
      }
      title={
        unread
          ? count(
              unread,
              ["unread notice", "unread notices"],
              [
                "إشعار واحد غير مقروء",
                "إشعاران غير مقروءين",
                "إشعارات غير مقروءة",
                "إشعارًا غير مقروء",
              ],
            )
          : t("Notices", "الإشعارات")
      }
    >
      <Bell size={20} />
      {unread > 0 && (
        <span className="view-count num" aria-hidden="true">
          {unreadLabel(unread)}
        </span>
      )}
    </button>
  );
}

export function NoticePanel({
  notices,
  onClose,
  onOpen,
}: {
  notices: Hook;
  onClose: () => void;
  onOpen: (notice: HouseNotice) => void;
}) {
  const { t, l, lang, dateTime } = useText();
  const { list, trouble, busy } = notices;
  const { load } = notices;
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <Popup title={t("Notices", "الإشعارات")} icon={<Bell size={30} />} narrow onClose={onClose}>
      <div className="notices-in">
        {(list?.unread_count ?? 0) > 0 && (
          <div className="notices-head">
            <Button
              kind="quiet"
              icon={<CheckCheck size={17} />}
              onClick={() => void notices.read({ all: true })}
            >
              {t("Mark all as read", "حدّد الكل كمقروء")}
            </Button>
          </div>
        )}
        {trouble && (
          <p className="notices-trouble" role="alert">
            {l(trouble)}
            <Button kind="quiet" icon={<RefreshCw size={15} />} onClick={() => void load()}>
              {t("Try again", "حاول مرة أخرى")}
            </Button>
          </p>
        )}
        {!list ? (
          !trouble && (
            <div className="notices-list" role="status" aria-busy="true">
              <span className="sr">{t("Loading the notices", "جارٍ تحميل الإشعارات")}</span>
              {[0, 1, 2, 3].map((key) => (
                <Skeleton key={key} style={{ height: 72, borderRadius: 12 }} />
              ))}
            </div>
          )
        ) : list.items.length === 0 ? (
          <p className="notices-none">
            {t(
              "Nothing yet. News about your tasks, bids and shares appears here.",
              "لا شيء بعد. تظهر هنا أخبار مهامك وعروضك وحصصك.",
            )}
          </p>
        ) : (
          <ul className="notices-list">
            {list.items.map((notice) => {
              const says = noticeSays(notice, lang);
              return (
                <li key={notice.id}>
                  <button
                    type="button"
                    data-unread={!notice.read || undefined}
                    onClick={() => {
                      onClose();
                      onOpen(notice);
                    }}
                  >
                    <span lang={says.lang} dir={says.lang === "ar" ? "rtl" : "ltr"}>
                      <strong>{says.title}</strong>
                      <span>{says.message}</span>
                    </span>
                    <small>
                      {!notice.read && <b>{t("New", "جديد")}</b>}
                      {dateTime(notice.created_at)}
                    </small>
                  </button>
                </li>
              );
            })}
            {list.next && (
              <li>
                <Button
                  className="btn-wide"
                  aria-disabled={busy}
                  onClick={() => void notices.older()}
                >
                  {busy
                    ? t("Loading…", "جارٍ التحميل…")
                    : t("Show older notices", "اعرض إشعارات أقدم")}
                </Button>
              </li>
            )}
          </ul>
        )}
      </div>
    </Popup>
  );
}
