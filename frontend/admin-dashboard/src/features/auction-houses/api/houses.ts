import { withQuery } from "@/api/client";
import type {
  AccountList,
  AdminStatus,
  Board,
  ColumnWanted,
  Directory,
  HouseCard,
  HouseList,
  HouseNotices,
  ManagedColumn,
  Team,
} from "../model/types";
import { columnQuery } from "../model/column-page";
import type { ArmsBody, HouseCreateBody, HouseUpdateBody } from "../model/requests";
import { get, part, send } from "./http";

export const readStatus = (signal?: AbortSignal) => get<AdminStatus>("/status", signal);
export const listHouses = (status: "active" | "archived", signal?: AbortSignal) =>
  get<HouseList>(withQuery("", { status }), signal);
export const readBoard = (houseId: string, signal?: AbortSignal) =>
  get<Board>(`/${part(houseId)}/board`, signal);
export const readColumn = (
  houseId: string,
  columnId: string,
  wanted: ColumnWanted,
  start: number,
  signal?: AbortSignal,
) =>
  get<ManagedColumn>(
    `/${part(houseId)}/columns/${part(columnId)}${columnQuery(wanted, start)}`,
    signal,
  );
export const readDirectory = (signal?: AbortSignal) => get<Directory>("/directory", signal);
export const createHouse = (body: HouseCreateBody) => send<HouseCard>("POST", "", body);
export const updateHouse = (houseId: string, body: HouseUpdateBody) =>
  send<HouseCard>("PATCH", `/${part(houseId)}`, body);
export const saveArms = (teamId: string, body: ArmsBody) =>
  send<Team>("PUT", `/teams/${part(teamId)}/arms`, body);
/** Dashboard accounts and the employees they belong to. Company admins only. */
export const readAccounts = (signal?: AbortSignal) => get<AccountList>("/accounts", signal);
export const linkAccount = (accountId: string, employeeId: string) =>
  send<AccountList>("PUT", `/accounts/${part(accountId)}/employee`, { employee_id: employeeId });
export const unlinkAccount = (accountId: string) =>
  send<AccountList>("DELETE", `/accounts/${part(accountId)}/employee`);
/** A manager's own house notices, for those who have no dashboard to read them in. */
export const managerNotices = {
  notices: (before?: string) => get<HouseNotices>(withQuery("/notices", { before })),
  noticesSeen: async (what: { notice_id: string } | { all: true }) => {
    await send("POST", "/notices/seen", what);
  },
};
