import type { CancelStrikeBody, GiveStrikeBody, LiftBanBody } from "../model/requests";
import type { StrikeBoard, StrikePeople } from "../model/types";
import { get, part, send } from "./http";

export const readStrikes = (signal?: AbortSignal) => get<StrikeBoard>("/strikes", signal);
/** Who can be given one in this house, without the reader. */
export const readStrikePeople = (houseId: string, signal?: AbortSignal) =>
  get<StrikePeople>(`/${part(houseId)}/strikes/people`, signal);
export const giveStrike = (body: GiveStrikeBody) => send<StrikeBoard>("POST", "/strikes", body);
export const cancelStrike = (strikeId: string, body: CancelStrikeBody) =>
  send<StrikeBoard>("POST", `/strikes/${part(strikeId)}/cancel`, body);
export const liftBan = (employeeId: string, body: LiftBanBody) =>
  send<StrikeBoard>("POST", `/bans/${part(employeeId)}/lift`, body);
