import { useCallback, useEffect, useRef, useState } from "react";
import { useText } from "../kit/i18n";
import { ChevronLeft, ChevronRight, RefreshCw, X } from "../kit/icons";
import { Button, Skeleton } from "../kit/kit";
import { queue } from "../model/queue";
import type { ReviewClient, ReviewShot } from "../model/types";
import { useSeen } from "./parts";

const inTurn = queue(4);

/** A small picture's address, released when it is replaced or leaves the screen. */
function useThumb(client: ReviewClient, taskId: string, shotId: string, wanted: boolean) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!wanted) return;
    let here = true,
      mine: string | null = null;
    setUrl(null);
    setFailed(false);
    inTurn(
      () => client.reviewShot(taskId, shotId, "thumbnail"),
      () => here,
    ).then(
      (fresh) => {
        if (!fresh) return;
        if (!here) return URL.revokeObjectURL(fresh);
        mine = fresh;
        setUrl(fresh);
      },
      () => {
        if (here) setFailed(true);
      },
    );
    return () => {
      here = false;
      if (mine) URL.revokeObjectURL(mine);
    };
  }, [client, taskId, shotId, wanted]);
  return { url, failed };
}

/** The large pictures of one opening: each is read once, however often the reader goes back to it, and all are released on closing. */
function useLarge(client: ReviewClient, taskId: string, shotId: string) {
  const [read, setRead] = useState<Record<string, string | null>>({});
  const kept = useRef(new Map<string, string | null>());
  const open = useRef(false);
  const load = useCallback(
    (id: string) => {
      if (kept.current.has(id)) return;
      const pictures = kept.current;
      pictures.set(id, null);
      const show = (url: string | null) => setRead((all) => ({ ...all, [id]: url }));
      client.reviewShot(taskId, id, "file").then(
        (url) => {
          if (!open.current || kept.current !== pictures) return URL.revokeObjectURL(url);
          pictures.set(id, url);
          show(url);
        },
        () => {
          if (open.current && kept.current === pictures) {
            pictures.delete(id);
            show(null);
          }
        },
      );
    },
    [client, taskId],
  );
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
      for (const url of kept.current.values()) if (url) URL.revokeObjectURL(url);
      kept.current = new Map();
    };
  }, [load]);
  useEffect(() => {
    load(shotId);
  }, [load, shotId]);
  const retry = () => {
    setRead(({ [shotId]: _failed, ...rest }) => rest);
    load(shotId);
  };
  return { url: read[shotId] ?? null, failed: read[shotId] === null, retry };
}

/** Pictures taken while the task was selected. The list is read when this part is reached, each small
 *  picture when it is near the screen, and a large one only when it is opened. */
export function Shots({
  client,
  taskId,
  total,
}: {
  client: ReviewClient;
  taskId: string;
  total: number;
}) {
  const { t, count } = useText();
  const [items, setItems] = useState<ReviewShot[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "ready" | "failed">("idle");
  const [large, setLarge] = useState<number | null>(null);
  const busy = useRef(false);
  const load = useCallback(
    async (before?: string) => {
      if (busy.current) return;
      busy.current = true;
      setState("loading");
      try {
        const page = await client.reviewShots(taskId, before);
        setItems((all) =>
          before
            ? [...all, ...page.items.filter((one) => !all.some((it) => it.id === one.id))]
            : page.items,
        );
        setNext(page.next);
        setState("ready");
      } catch {
        setState("failed");
      }
      busy.current = false;
    },
    [client, taskId],
  );
  const ref = useSeen<HTMLElement>(() => {
    if (total > 0) void load();
  });
  if (total === 0)
    return (
      <p className="hint">
        {t(
          "No screenshots were taken while this task was selected.",
          "لم تُؤخذ لقطات أثناء اختيار هذه المهمة.",
        )}
      </p>
    );
  return (
    <figure className="shots" ref={ref}>
      <figcaption>
        {t("Taken while this task was selected: ", "أُخذت أثناء اختيار هذه المهمة: ")}
        {count(total, ["screenshot", "screenshots"], ["لقطة واحدة", "لقطتان", "لقطات", "لقطة"])}
      </figcaption>
      <div className="shot-grid" aria-busy={state === "loading"}>
        {items.map((shot, i) => (
          <Thumb
            key={shot.id}
            client={client}
            taskId={taskId}
            shot={shot}
            onOpen={() => setLarge(i)}
          />
        ))}
        {(state === "idle" || (state === "loading" && !items.length)) &&
          Array.from({ length: Math.min(total, 6) }, (_, i) => (
            <span key={i} className="shot-tile">
              <Skeleton style={{ aspectRatio: "16 / 10", height: "auto", borderRadius: 8 }} />
            </span>
          ))}
      </div>
      {state === "failed" && (
        <p className="row shot-more" role="alert">
          {t("The screenshots could not be loaded.", "تعذّر تحميل اللقطات.")}
          <Button icon={<RefreshCw size={15} />} onClick={() => void load(next ?? undefined)}>
            {t("Try again", "حاول مرة أخرى")}
          </Button>
        </p>
      )}
      {next && state !== "failed" && (
        <Button
          className="shot-more"
          aria-disabled={state === "loading"}
          onClick={() => void load(next)}
        >
          {state === "loading"
            ? t("Loading…", "جارٍ التحميل…")
            : t("Show older screenshots", "اعرض لقطات أقدم")}
        </Button>
      )}
      {large !== null && items[large] && (
        <Large
          client={client}
          taskId={taskId}
          shots={items}
          at={large}
          onMove={setLarge}
          onClose={() => setLarge(null)}
        />
      )}
    </figure>
  );
}

function Thumb({
  client,
  taskId,
  shot,
  onOpen,
}: {
  client: ReviewClient;
  taskId: string;
  shot: ReviewShot;
  onOpen: () => void;
}) {
  const { t, dateTime } = useText();
  const [near, setNear] = useState(false);
  const ref = useSeen<HTMLButtonElement>(() => setNear(true));
  const { url, failed } = useThumb(client, taskId, shot.id, near);
  const when = dateTime(shot.captured_at);
  return (
    <button
      ref={ref}
      type="button"
      className="shot-tile"
      onClick={onOpen}
      aria-label={t(
        `Open the screenshot of ${shot.person.name}, ${when}`,
        `افتح لقطة ${shot.person.name}، ${when}`,
      )}
    >
      {url ? (
        <img src={url} alt="" />
      ) : failed ? (
        <span className="shot-none">{t("No preview", "لا معاينة")}</span>
      ) : (
        <Skeleton style={{ aspectRatio: "16 / 10", height: "auto", borderRadius: 8 }} />
      )}
      <small className="num">{when}</small>
    </button>
  );
}

/** One picture at full size. A native dialog keeps the focus inside; the arrow keys follow the reading direction. */
function Large({
  client,
  taskId,
  shots,
  at,
  onMove,
  onClose,
}: {
  client: ReviewClient;
  taskId: string;
  shots: ReviewShot[];
  at: number;
  onMove: (at: number) => void;
  onClose: () => void;
}) {
  const { t, lang, dateTime } = useText();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const shot = shots[at]!;
  const { url, failed, retry } = useLarge(client, taskId, shot.id);
  const go = (by: 1 | -1) => {
    if (shots[at + by]) onMove(at + by);
  };
  const when = dateTime(shot.captured_at);
  return (
    <dialog
      ref={ref}
      className="shot-large"
      aria-label={t("Screenshot", "لقطة الشاشة")}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current) ref.current?.close();
      }}
      onKeyDown={(event) => {
        const forward = lang === "ar" ? "ArrowLeft" : "ArrowRight",
          backward = lang === "ar" ? "ArrowRight" : "ArrowLeft";
        if (event.key === forward) go(1);
        if (event.key === backward) go(-1);
      }}
    >
      <div className="shot-frame">
        <header>
          <p role="status">
            <strong dir="auto">{shot.person.name}</strong> <span>{when}</span>
          </p>
          <span className="num" dir="ltr">
            {at + 1}/{shots.length}
          </span>
          <button
            type="button"
            className="icon"
            aria-disabled={at === 0}
            aria-label={t("Newer screenshot", "اللقطة الأحدث")}
            onClick={() => go(-1)}
          >
            <ChevronLeft size={20} className="flip" />
          </button>
          <button
            type="button"
            className="icon"
            aria-disabled={at === shots.length - 1}
            aria-label={t("Older screenshot", "اللقطة الأقدم")}
            onClick={() => go(1)}
          >
            <ChevronRight size={20} className="flip" />
          </button>
          <button
            type="button"
            className="icon"
            aria-label={t("Close", "إغلاق")}
            onClick={() => ref.current?.close()}
          >
            <X size={20} />
          </button>
        </header>
        <div className="shot-picture" aria-busy={!url && !failed}>
          {url ? (
            <img
              src={url}
              alt={t(`Screen of ${shot.person.name}, ${when}`, `شاشة ${shot.person.name}، ${when}`)}
            />
          ) : failed ? (
            <div role="alert">
              <p>{t("This screenshot could not be loaded.", "تعذّر تحميل هذه اللقطة.")}</p>
              <Button onClick={retry}>{t("Try again", "حاول مرة أخرى")}</Button>
            </div>
          ) : (
            <p role="status">{t("Loading the screenshot…", "جارٍ تحميل اللقطة…")}</p>
          )}
        </div>
      </div>
    </dialog>
  );
}
