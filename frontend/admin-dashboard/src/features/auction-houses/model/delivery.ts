/** Where a piece of work stands between the person doing it and the people who accept it. */
import type { Delivery, Name, Step, TaskDetail, WaitingFor } from "./types";

/** The step whose turn it is, while the work is with the acceptors or on its way back from them. */
export const presentStep = ({ chain }: Delivery): Step | null =>
  chain.find((step) => step.state === "now") ?? null;
export const openTickets = ({ tickets }: Delivery): number =>
  tickets.filter((ticket) => ticket.state !== "closed").length;

/** Whether the reader is the one to decide: a named account on its own step, or anyone who runs the house on the last. */
export function myTurn(delivery: Delivery, me: string | undefined): boolean {
  const step =
    delivery.state === "review" || delivery.state === "returned" ? presentStep(delivery) : null;
  if (!step) return false;
  return step.last || (step.person?.kind === "admin" && step.person.id === me);
}

const WAITING: Record<WaitingFor, Name> = {
  blocked: { en: "Someone has to remove the block.", ar: "إزالة سبب التوقف." },
  dependencies: {
    en: "The tasks it depends on have to finish.",
    ar: "اكتمال المهام التي تعتمد عليها.",
  },
  tickets: { en: "Every ticket has to be marked as fixed.", ar: "إصلاح كل التذاكر المفتوحة." },
  shares: { en: "Every offered share needs an answer.", ar: "الرد على كل الحصص المعروضة." },
};
/** What stands between this work and being handed in, most pressing first. A reason this list does not know is left out. */
export const waitingReasons = ({
  delivery,
}: Pick<TaskDetail, "delivery">): { id: WaitingFor; text: Name }[] =>
  delivery.waiting_for.flatMap((id) =>
    Object.hasOwn(WAITING, id) ? [{ id, text: WAITING[id] }] : [],
  );
