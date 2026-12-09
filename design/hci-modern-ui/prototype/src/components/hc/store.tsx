import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type ReactNode,
} from "react";

import { createInitialState } from "@/lib/hc/data";
import { hcReducer, type HcAction } from "@/lib/hc/reducer";
import type { HcState } from "@/lib/hc/types";

export interface AssignRequest {
  assessmentId?: string;
  employeeId?: string;
}

type Theme = "light" | "dark";

interface HcContextValue {
  state: HcState;
  dispatch: Dispatch<HcAction>;
  assignRequest: AssignRequest | null;
  openAssign: (request?: AssignRequest) => void;
  closeAssign: () => void;
  /** Element to return focus to when the assign drawer closes. */
  assignReturnFocus: RefObject<HTMLElement | null>;
  theme: Theme;
  setTheme: (theme: Theme) => void;
}

const HcContext = createContext<HcContextValue | null>(null);
const THEME_KEY = "khaliduo-preview-theme";

/** Holds the local preview records. Changes live in memory and reset on reload. */
export function HcProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(hcReducer, undefined, createInitialState);
  const [assignRequest, setAssignRequest] = useState<AssignRequest | null>(null);
  const [theme, setThemeState] = useState<Theme>("light");

  useEffect(() => {
    if (window.localStorage.getItem(THEME_KEY) === "dark") setThemeState("dark");
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

  const setTheme = useCallback((next: Theme) => {
    setThemeState(next);
    window.localStorage.setItem(THEME_KEY, next);
  }, []);

  const assignReturnFocus = useRef<HTMLElement | null>(null);
  const openAssign = useCallback((request: AssignRequest = {}) => {
    assignReturnFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setAssignRequest(request);
  }, []);
  const closeAssign = useCallback(() => setAssignRequest(null), []);

  const value = useMemo(
    () => ({
      state,
      dispatch,
      assignRequest,
      openAssign,
      closeAssign,
      assignReturnFocus,
      theme,
      setTheme,
    }),
    [state, assignRequest, openAssign, closeAssign, theme, setTheme],
  );

  return <HcContext.Provider value={value}>{children}</HcContext.Provider>;
}

export function useHc(): HcContextValue {
  const ctx = useContext(HcContext);
  if (!ctx) throw new Error("useHc must be used inside HcProvider");
  return ctx;
}
