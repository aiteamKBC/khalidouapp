// The exam device's screen language. Before an exam starts the person picks
// English or Arabic in the top line; the choice is kept for this browser tab
// (sessionStorage) so a reload on the device keeps it. During an exam the
// screen follows the attempt's language.
import { createContext, useCallback, useContext, useState } from "react";
import type { Language } from "../../model/contracts";
import { stationErrorOutcome } from "../../model/stationErrors";
import {
  CANDIDATE_CODE_AGAIN_MESSAGE,
  CANDIDATE_VOIDED_MESSAGE,
  initialStation,
  stationReducer,
} from "../../model/stationMachine";
import { stringsFor, type Strings } from "../../i18n";
import { en } from "../../i18n/en";

export const STATION_LANGUAGE_KEY = "xs-ui-language";

/** Shown on the pairing screen when the server forgot this device. */
export const DEVICE_GONE_NOTICE = en.station.error.deviceGone;

function readStored(): Language {
  try {
    return window.sessionStorage.getItem(STATION_LANGUAGE_KEY) === "ar" ? "ar" : "en";
  } catch {
    return "en";
  }
}

export type StationLanguage = {
  language: Language;
  setLanguage: (language: Language) => void;
  t: Strings;
};

/** State for the station root; everything below reads it from the context. */
export function useStationLanguageState(): StationLanguage {
  const [language, setState] = useState<Language>(readStored);
  const setLanguage = useCallback((next: Language) => {
    setState(next);
    try {
      window.sessionStorage.setItem(STATION_LANGUAGE_KEY, next);
    } catch {
      // Storage blocked: the choice still holds until the page reloads.
    }
  }, []);
  return { language, setLanguage, t: stringsFor(language) };
}

export const StationLanguageContext = createContext<StationLanguage>({
  language: "en",
  setLanguage: () => undefined,
  t: en,
});

export const useStationLanguage = () => useContext(StationLanguageContext);

type ErrorKey = keyof Strings["station"]["error"];
type Localise = (t: Strings) => string;

let englishKeys: Map<string, Localise> | null = null;

/**
 * English sentence → its translation. Built from the model's own outputs, so
 * it follows any change to the English wording in stationErrors.ts or the
 * station machine without copying those sentences here.
 */
function keysByEnglish() {
  if (englishKeys) return englishKeys;
  const map = new Map<string, Localise>();
  const error =
    (key: ErrorKey): Localise =>
    (t) =>
      t.station.error[key];
  const codes = Object.keys(en.station.error).filter((key) => /^[A-Z_]+$/.test(key));
  for (const code of codes)
    map.set(stationErrorOutcome(code, 400).message, error(code as ErrorKey));
  map.set(stationErrorOutcome(null, 0).message, error("offline"));
  map.set(stationErrorOutcome(null, 401, "signIn").message, error("wrongPassword"));
  map.set(stationErrorOutcome(null, 422, "pair").message, error("EXAM_PAIRING_INVALID"));
  map.set(stationErrorOutcome(null, 422, "code").message, error("EXAM_CODE_INVALID"));
  map.set(stationErrorOutcome(null, 429).message, error("RATE_LIMITED"));
  map.set(stationErrorOutcome(null, 500).message, (t) => t.station.failed);
  map.set(CANDIDATE_VOIDED_MESSAGE, error("candidateVoided"));
  map.set(CANDIDATE_CODE_AGAIN_MESSAGE, error("CANDIDATE_CODE_REQUIRED"));
  map.set(DEVICE_GONE_NOTICE, error("deviceGone"));
  map.set(en.station.expiredAway, (t) => t.station.expiredAway);
  map.set(en.station.expiredAwayList, (t) => t.station.expiredAwayList);
  const idle = stationReducer({ ...initialStation(), phase: "code" }, { type: "IDLE_TIMEOUT" });
  if (idle.notice) map.set(idle.notice, error("idle"));
  const ended = stationReducer({ ...initialStation(), phase: "code" }, { type: "SESSION_ENDED" });
  if (ended.notice) map.set(ended.notice, error("EXAM_SESSION_ENDED"));
  englishKeys = map;
  return map;
}

/**
 * A station message (English, from the model) in the screen language. An
 * English screen shows it unchanged; an Arabic screen shows the Arabic
 * sentence, or a plain "something went wrong" for anything unknown (the
 * server's own English wording is never shown on an Arabic screen).
 */
export function stationMessage(t: Strings, message: string | null | undefined): string {
  if (!message) return "";
  if (t.lang !== "ar") return message;
  return keysByEnglish().get(message)?.(t) ?? t.station.failed;
}
