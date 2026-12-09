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
import { createPhotoRequests, type PhotoRequests, type PhotoResult } from "@/lib/hc/photo-requests";
import { hcReducer, type HcAction } from "@/lib/hc/reducer";
import type { HcState } from "@/lib/hc/types";

export interface AssignRequest {
  assessmentId?: string;
  employeeId?: string;
}

/** Decodes the picked file in the browser; nothing is sent anywhere. */
function decodes(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth > 0 && img.naturalHeight > 0);
    img.onerror = () => resolve(false);
    img.src = url;
  });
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
  addEmployeeOpen: boolean;
  openAddEmployee: () => void;
  closeAddEmployee: () => void;
  addEmployeeReturnFocus: RefObject<HTMLElement | null>;
  /**
   * The one photo setter for both workspaces. A rejected file keeps the previous photo;
   * "stale" means a reset, removal or newer selection overtook it and nothing changed.
   */
  setEmployeePhoto: (employeeId: string, file: File) => Promise<PhotoResult>;
  removeEmployeePhoto: (employeeId: string) => void;
}

const HcContext = createContext<HcContextValue | null>(null);
const THEME_KEY = "khaliduo-preview-theme";

/** Holds the local preview records. Changes live in memory and reset on reload. */
export function HcProvider({ children }: { children: ReactNode }) {
  const [state, rawDispatch] = useReducer(hcReducer, undefined, createInitialState);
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

  const addEmployeeReturnFocus = useRef<HTMLElement | null>(null);
  const [addEmployeeOpen, setAddEmployeeOpen] = useState(false);
  const openAddEmployee = useCallback(() => {
    addEmployeeReturnFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setAddEmployeeOpen(true);
  }, []);
  const closeAddEmployee = useCallback(() => setAddEmployeeOpen(false), []);

  // Picked photos live as object URLs owned here, at provider lifetime, so they survive
  // route changes. They are held in memory only: never uploaded, stored or logged.
  const photoRequests = useRef<PhotoRequests | null>(null);
  photoRequests.current ??= createPhotoRequests({
    readHead: async (file) => new Uint8Array(await file.slice(0, 16).arrayBuffer()),
    createUrl: (file) => URL.createObjectURL(file),
    revokeUrl: (url) => URL.revokeObjectURL(url),
    decode: decodes,
    commit: (employeeId, photoUrl) => rawDispatch({ type: "setPhoto", employeeId, photoUrl }),
  });
  // Every state change goes through here, so a reset or a photo removal from any screen
  // voids photo work that is still decoding before the change itself is applied.
  const dispatch = useCallback<Dispatch<HcAction>>((action) => {
    if (action.type === "reset") photoRequests.current?.reset();
    else if (action.type === "setPhoto") photoRequests.current?.invalidate(action.employeeId);
    rawDispatch(action);
  }, []);
  const setEmployeePhoto = useCallback(
    (employeeId: string, file: File): Promise<PhotoResult> =>
      photoRequests.current?.select(employeeId, file) ?? Promise.resolve({ status: "stale" }),
    [],
  );
  const removeEmployeePhoto = useCallback(
    (employeeId: string) => dispatch({ type: "setPhoto", employeeId, photoUrl: null }),
    [dispatch],
  );
  // Revoke applied URLs that no employee shows any more: replaced or removed.
  useEffect(() => {
    photoRequests.current?.reconcile(new Set(state.employees.map((e) => e.photoUrl)));
  }, [state.employees]);
  // Unmount: void pending work and revoke everything still owned.
  useEffect(() => {
    const requests = photoRequests.current;
    return () => requests?.reset();
  }, []);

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
      addEmployeeOpen,
      openAddEmployee,
      closeAddEmployee,
      addEmployeeReturnFocus,
      setEmployeePhoto,
      removeEmployeePhoto,
    }),
    [
      state,
      dispatch,
      assignRequest,
      openAssign,
      closeAssign,
      theme,
      setTheme,
      addEmployeeOpen,
      openAddEmployee,
      closeAddEmployee,
      setEmployeePhoto,
      removeEmployeePhoto,
    ],
  );

  return <HcContext.Provider value={value}>{children}</HcContext.Provider>;
}

export function useHc(): HcContextValue {
  const ctx = useContext(HcContext);
  if (!ctx) throw new Error("useHc must be used inside HcProvider");
  return ctx;
}
