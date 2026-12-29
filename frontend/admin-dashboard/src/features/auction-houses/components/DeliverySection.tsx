import { useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useText } from "../kit/i18n";
import { BadgeCheck, Hourglass, SearchCheck, Sparkles } from "../kit/icons";
import { Badge, Field } from "../kit/kit";
import { HiddenValue } from "../kit/routines";
import { showsReviews } from "../model/access";
import { myTurn, openTickets, presentStep, waitingReasons } from "../model/delivery";
import { explain } from "../model/messages";
import type { HouseCard, Posted, Step, TaskDetail } from "../model/types";
import { useReviewClient } from "../queries/reviews";
import { saveDeliveryFile, useRefreshAuction, useTaskActions } from "../queries/tasks";
import { Chain, PayoutList, SubmissionList, TicketDesk } from "../review/parts";
import { useAuction } from "./AuctionLayout";
import { PanelForm, useRefusals } from "./panel-form";

/** Handing in and accepting, as the manager follows it: whose turn it is, what was handed in, the tickets and,
 *  at the end, the points posted. `skip` is the button that passes over the person whose turn it is. */
export function DeliverySection({ task, skip }: { task: TaskDetail; skip?: ReactNode }) {
  const { t, l } = useText();
  const { status, notify } = useAuction();
  const { delivery } = task;
  const reasons = waitingReasons(task);
  const turn = showsReviews(status) && myTurn(delivery, status.account_id);
  const open = async (submissionId: string, fileId: string, name: string) => {
    try {
      await saveDeliveryFile(task.id, submissionId, fileId, name);
    } catch (error) {
      notify({
        bad: true,
        house: task.house,
        title: t("The file was not downloaded", "لم يُنزَّل الملف"),
        body: l(explain(error)),
      });
    }
  };
  return (
    <section
      className="delivery"
      data-state={delivery.state}
      aria-label={t("Delivery and acceptance", "التسليم والقبول")}
    >
      <h3>
        <Headline task={task} />
      </h3>
      <Explained task={task} />
      {delivery.chain.length > 0 && <Chain steps={delivery.chain} />}
      {reasons.length > 0 && (
        <div className="delivery-waits">
          <strong>
            <Hourglass size={16} />
            {delivery.submissions.length
              ? t("Before it can be handed in again", "قبل التسليم من جديد")
              : t("Before it can be handed in", "قبل التسليم")}
          </strong>
          <ul>
            {reasons.map(({ id, text }) => (
              <li key={id}>{l(text)}</li>
            ))}
          </ul>
        </div>
      )}
      {(turn || skip) && (
        <div className="row">
          {turn && (
            <Link to="/auction-houses/reviews" search={{ task: task.id }} className="btn btn-solid">
              <SearchCheck size={16} />
              {delivery.state === "review"
                ? t("Check the work", "راجع العمل")
                : t("Open the review", "افتح المراجعة")}
            </Link>
          )}
          {skip}
        </div>
      )}
      {delivery.posted && <PostedPoints posted={delivery.posted} />}
      {delivery.tickets.length > 0 && <Tickets task={task} />}
      {delivery.submissions.length > 0 && (
        <div className="delivery-part">
          <h4>{t("What was handed in", "ما سُلّم")}</h4>
          <SubmissionList
            submissions={delivery.submissions}
            onOpen={(submissionId, fileId, name) => void open(submissionId, fileId, name)}
          />
        </div>
      )}
    </section>
  );
}

function Headline({ task: { delivery } }: { task: TaskDetail }) {
  const { t } = useText();
  if (delivery.state === "accepted") return <>{t("Accepted", "قُبل العمل")}</>;
  if (delivery.state === "returned")
    return <>{t("Sent back with tickets", "أُعيد العمل مع تذاكر")}</>;
  if (delivery.state === "none") return <>{t("Not handed in yet", "لم يُسلَّم العمل بعد")}</>;
  const step = presentStep(delivery);
  return (
    <>
      {step && !step.last && step.person
        ? t(`Waiting for ${step.person.name}`, `بانتظار ${step.person.name}`)
        : t("Waiting for a house manager", "بانتظار أحد مديري الدار")}
    </>
  );
}

/** One sentence on what happens next, so nobody has to know the process by heart. */
function Explained({ task }: { task: TaskDetail }) {
  const { t, count } = useText();
  const { delivery, holder } = task;
  const step = presentStep(delivery),
    open = openTickets(delivery),
    who = holder?.name;
  const tickets = count(open, ["ticket", "tickets"], ["تذكرة واحدة", "تذكرتان", "تذاكر", "تذكرة"]);
  const said =
    delivery.state === "review"
      ? step?.last
        ? t(
            "This is the last step. Accepting the work posts the points.",
            "هذه هي الخطوة الأخيرة. قبول العمل يسجّل النقاط.",
          )
        : t(
            "The work moves on when this person accepts it.",
            "ينتقل العمل إلى الخطوة التالية بعد قبوله.",
          )
      : delivery.state === "returned"
        ? open
          ? t(
              `${tickets} not closed yet. ${who ?? "The person doing the work"} fixes what is missing and hands in again.`,
              `لم تُغلق بعد: ${tickets}. يُصلح ${who ?? "منفّذ المهمة"} المطلوب ثم يُسلَّم العمل من جديد.`,
            )
          : t(
              `Every ticket is closed. The work waits for ${who ?? "the person doing it"} to hand it in again.`,
              `أُغلقت كل التذاكر. ينتظر العمل تسليمه من جديد من ${who ?? "منفّذ المهمة"}.`,
            )
        : delivery.state === "none"
          ? t("These people accept the work, in this order.", "يقبل العمل هؤلاء بهذا الترتيب.")
          : null;
  return said && <p className="hint">{said}</p>;
}

function PostedPoints({ posted }: { posted: Posted }) {
  const { t, points, dateTime } = useText();
  return (
    <div className="delivery-part">
      <h4>{t("Points posted", "النقاط المسجّلة")}</h4>
      <p className="posted-total">
        {posted.total === null ? <HiddenValue /> : <b>{points(posted.total)}</b>}
        {posted.bonus_percent > 0 && (
          <Badge tone="good">
            {t(`with a ${posted.bonus_percent}% bonus`, `شاملة مكافأة ${posted.bonus_percent}%`)}
          </Badge>
        )}
        {posted.creative && (
          <Badge tone="info" icon={<Sparkles size={13} />}>
            {t("Creative work", "عمل إبداعي")}
          </Badge>
        )}
        <small>{dateTime(posted.posted_at)}</small>
      </p>
      {posted.bonus_reason && (
        <p dir="auto">
          <b>{t("Reason for the bonus: ", "سبب المكافأة: ")}</b>
          {posted.bonus_reason}
        </p>
      )}
      <PayoutList payouts={posted.payouts} />
    </div>
  );
}

/** Read-only, except for a ticket the server lets this reader answer: their own, or one whose opener has left. */
function Tickets({ task }: { task: TaskDetail }) {
  const { t, lang } = useText();
  const client = useReviewClient(lang);
  const { tickets } = task.delivery;
  const mayAnswer = tickets.some(({ can }) => can.reply || can.close || can.reopen);
  return (
    <div className="delivery-part">
      <h4>{t("Tickets", "التذاكر")}</h4>
      <TicketDesk
        tickets={tickets}
        onReply={
          mayAnswer
            ? async (ticketId, body) => {
                await client.replyAsReviewer(task.id, ticketId, body);
              }
            : undefined
        }
      />
    </div>
  );
}

/** Passing over the named person whose turn it is. */
export function SkipForm({
  house,
  task,
  step: present,
  reason,
  setReason,
  back,
}: {
  house: HouseCard;
  task: TaskDetail;
  step: Step;
  reason: string;
  setReason: (reason: string) => void;
  back: () => void;
}) {
  const { t } = useText();
  const { notify } = useAuction();
  const { skipStep } = useTaskActions(house.id);
  const { attempt, refused, show, clear, refuse } = useRefusals();
  // The turn this question is about. A newer answer may already name the next person, who was not asked about.
  const [step] = useState(present);
  const refresh = useRefreshAuction();
  const empty = !reason.trim();
  const who = step.person?.name ?? t("this person", "هذا الشخص");
  const open = openTickets(task.delivery);
  return (
    <PanelForm
      title={t(`Skip ${who}?`, `هل تتخطى دور ${who}؟`)}
      submit={t("Skip this step", "تخطَّ هذه الخطوة")}
      busyText={t("Skipping", "جارٍ التخطي")}
      attempt={attempt}
      error={refused.general}
      back={back}
      onSubmit={async () => {
        clear();
        if (empty) return show();
        try {
          await skipStep.mutateAsync({
            taskId: task.id,
            body: { step_id: step.id ?? "", reason: reason.trim() },
          });
          notify({ title: t("Step skipped", "تم تخطي الخطوة"), body: task.title, house });
          back();
        } catch (error) {
          refuse(error);
          refresh(task.id);
        }
      }}
    >
      <p>
        {t(
          "The work goes to the next person without this acceptance. This cannot be undone.",
          "ينتقل العمل إلى الشخص التالي دون هذا القبول، ولا يمكن التراجع عن ذلك.",
        )}
      </p>
      {open > 0 && (
        <p className="limit-note">
          <BadgeCheck size={16} />
          {t(
            "Tickets that are not closed pass to you, so you can close them.",
            "تنتقل إليك التذاكر غير المغلقة لتتمكن من إغلاقها.",
          )}
        </p>
      )}
      <Field
        label={t("Reason (required)", "السبب (إلزامي)")}
        error={
          attempt && empty
            ? t("Write why this step is skipped.", "اكتب سبب تخطي هذه الخطوة.")
            : undefined
        }
        hint={t("Kept in the task's history.", "يُحفظ في سجل المهمة.")}
      >
        {(id, note) => (
          <textarea
            id={id}
            aria-describedby={note}
            aria-invalid={Boolean(attempt && empty)}
            aria-required
            maxLength={1000}
            className="input"
            rows={3}
            dir="auto"
            value={reason}
            onChange={(event) => {
              clear();
              setReason(event.target.value);
            }}
          />
        )}
      </Field>
    </PanelForm>
  );
}
