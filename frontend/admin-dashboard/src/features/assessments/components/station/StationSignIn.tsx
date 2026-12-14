import { useEffect, useRef, useState, type FormEvent } from "react";
import type { StationSignedIn } from "../../api/station";
import { PORTAL_ENDED_MESSAGE } from "../../model/stationErrors";
import {
  stationOutcome,
  usePortalIdentity,
  usePortalSignIn,
  useStationSignIn,
} from "../../queries/station";
import { stationMessage, useStationLanguage } from "./useStationLanguage";

/**
 * Sign-in for employees and candidates alike: email and password. When this
 * browser tab is signed in to the Khaliduo portal, it offers "Continue as
 * <name>" first, with a way to use another account. Nothing here says whether
 * an email belongs to an employee or a candidate.
 */
export function StationSignIn({
  notice,
  onSignedIn,
}: {
  notice: string | null;
  onSignedIn: (result: StationSignedIn) => void;
}) {
  const { t } = useStationLanguage();
  const portal = usePortalIdentity();
  const portalSignIn = usePortalSignIn();
  const signIn = useStationSignIn();
  const [useForm, setUseForm] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  const portalName = portal.data?.name ?? null;
  const offerPortal = Boolean(portalName) && !useForm;
  // Opened from "Take the exam" in My assessments: sign in with this tab's
  // portal session straight away, once. The marker is removed from the address
  // so a reload or a later sign-out doesn't repeat it.
  const autoTried = useRef(false);
  const [fromPortal] = useState(hasContinueMarker);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!email.trim() || !password || signIn.isPending) return;
    setError(null);
    signIn.mutate(
      { email, password },
      {
        onSuccess: (result) => {
          setPassword("");
          onSignedIn(result);
        },
        onError: (failure) => {
          setPassword("");
          setError(stationOutcome(failure, "signIn").message);
        },
      },
    );
  };

  const continueAsPortal = () => {
    if (portalSignIn.isPending) return;
    setError(null);
    portalSignIn.mutate(undefined, {
      onSuccess: onSignedIn,
      onError: (failure) => {
        const outcome = stationOutcome(failure, "portal");
        // The portal sign-in can't be used for exams: fall back to the form.
        if (outcome.message === PORTAL_ENDED_MESSAGE) setUseForm(true);
        setError(outcome.message);
      },
    });
  };

  useEffect(() => {
    if (!fromPortal || autoTried.current || !offerPortal) return;
    autoTried.current = true;
    removeContinueMarker();
    continueAsPortal();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offerPortal]);

  const switchAccount = () => {
    setError(null);
    setUseForm(true);
  };

  return (
    <section className="xs-paper xs-narrow" aria-labelledby="xs-signin-title">
      <h1 id="xs-signin-title" className="xs-title">
        {t.station.signInTitle}
      </h1>
      {notice && (
        <p className="xs-notice" role="status">
          {stationMessage(t, notice)}
        </p>
      )}

      {portal.isPending ? (
        <p className="xs-quiet xs-inline-quiet" role="status">
          {t.station.oneMoment}
        </p>
      ) : offerPortal && portalName ? (
        <div className="xs-portal">
          <div className="xs-portal-who">
            <span className="xs-portal-mark" aria-hidden="true">
              {initialOf(portalName)}
            </span>
            <p className="xs-portal-text">
              <span className="xs-portal-name" dir="auto">
                {portalName}
              </span>
              <span className="xs-help">{t.station.portalLead}</span>
            </p>
          </div>
          {error && (
            <p className="xs-error" role="alert">
              {stationMessage(t, error)}
            </p>
          )}
          <button
            type="button"
            className="xs-primary xs-wide-button"
            autoFocus
            disabled={portalSignIn.isPending}
            onClick={continueAsPortal}
          >
            {portalSignIn.isPending ? t.station.signingIn : t.station.continueAs(portalName)}
          </button>
          <button type="button" className="xs-link" onClick={switchAccount}>
            {t.station.useAnotherAccount}
          </button>
        </div>
      ) : (
        <>
          <p className="xs-lead">{t.station.signInLead}</p>
          <form className="xs-form" onSubmit={submit} noValidate>
            <label className="xs-field">
              <span>{t.station.email}</span>
              <input
                type="email"
                dir="ltr"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                autoFocus
                required
              />
            </label>
            <label className="xs-field">
              <span>{t.station.password}</span>
              <input
                type="password"
                dir="ltr"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                // The computer may be shared: never offer to remember the password.
                autoComplete="new-password"
                required
              />
            </label>
            {error && (
              <p className="xs-error" role="alert">
                {stationMessage(t, error)}
              </p>
            )}
            <button
              type="submit"
              className="xs-primary"
              disabled={!email.trim() || !password || signIn.isPending}
            >
              {signIn.isPending ? t.station.signingIn : t.station.signIn}
            </button>
          </form>
          {portalName && (
            <button
              type="button"
              className="xs-link xs-portal-back"
              onClick={() => {
                setError(null);
                setUseForm(false);
              }}
            >
              {t.station.continueAsInstead(portalName)}
            </button>
          )}
        </>
      )}
    </section>
  );
}

/** First letter of the name for the small mark beside it. */
function initialOf(name: string) {
  return Array.from(name.trim())[0]?.toUpperCase() ?? "";
}

/** The address carries `continue=portal` (opened from "Take the exam"). */
function hasContinueMarker(): boolean {
  if (typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).get("continue") === "portal";
}

function removeContinueMarker() {
  const url = new URL(window.location.href);
  url.searchParams.delete("continue");
  window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
}
