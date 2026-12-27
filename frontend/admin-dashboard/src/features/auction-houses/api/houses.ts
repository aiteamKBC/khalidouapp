import { withQuery } from "@/api/client";
import type { AdminStatus, Board, Directory, HouseCard, HouseList, Team } from "../model/types";
import type { ArmsBody, HouseCreateBody, HouseUpdateBody } from "../model/requests";
import { get, part, send } from "./http";

export const readStatus = (signal?: AbortSignal) => get<AdminStatus>("/status", signal);
export const listHouses = (status: "active" | "archived", signal?: AbortSignal) =>
  get<HouseList>(withQuery("", { status }), signal);
export const readBoard = (houseId: string, signal?: AbortSignal) => get<Board>(`/${part(houseId)}/board`, signal);
export const readDirectory = (signal?: AbortSignal) => get<Directory>("/directory", signal);
export const createHouse = (body: HouseCreateBody) => send<HouseCard>("POST", "", body);
export const updateHouse = (houseId: string, body: HouseUpdateBody) => send<HouseCard>("PATCH", `/${part(houseId)}`, body);
export const saveArms = (teamId: string, body: ArmsBody) => send<Team>("PUT", `/teams/${part(teamId)}/arms`, body);
